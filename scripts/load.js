import WebSocket from 'ws'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'

export async function measure(origins, clients = 60, deliveries = 10) {
  assert.ok(Number.isInteger(clients) && clients >= 1 && clients <= 500)
  assert.ok(Number.isInteger(deliveries) && deliveries >= 2)
  const root = origins[0]
  const get = async (path) => {
    const res = await fetch(root + path, { signal: AbortSignal.timeout(10000) })
    assert.equal(res.status, 200)
    return res.json()
  }
  const start = (await get('/api/matches')).matches.find((m) => m.id === 'demo').seq
  const sockets = [],
    series = [],
    times = []
  let failure
  const timeout = AbortSignal.timeout(15000 + deliveries * 3500)
  const wait = async (condition) => {
    while (!condition()) {
      if (failure) throw failure
      timeout.throwIfAborted()
      await new Promise((r) => setTimeout(r, 10))
    }
  }
  const connect = (base, since) => {
    const log = []
    const socket = new WebSocket(base.replace(/^http/, 'ws') + '/ws?matchId=demo&since=' + since)
    sockets.push(socket)
    socket.on('message', (raw) => {
      const m = JSON.parse(raw)
      if (m.type !== 'ball') return
      if (m.seq !== since + log.length + 1)
        failure = Error('Duplicate, reordered or missing ball at ' + m.seq)
      log.push({ seq: m.seq, latency: Date.now() - m.createdAt, createdAt: m.createdAt })
    })
    socket.on('error', (e) => (failure = e))
    return { socket, log }
  }
  try {
    for (let i = 0; i < clients; i++) series.push(connect(origins[i % origins.length], start))
    await Promise.all(sockets.map((s) => once(s, 'open', { signal: timeout })))
    // Exclude handshake backlog from latency but check all its sequences.
    const baseline = (await get('/api/matches')).matches[0].seq
    const skip = baseline - start
    await wait(() => series.every((c) => c.log.length >= skip + deliveries))
    const stamps = series[0].log.slice(skip, skip + deliveries).map((m) => m.createdAt)
    const gaps = stamps.slice(1).map((t, i) => t - stamps[i])
    for (const c of series) {
      const sample = c.log.slice(skip, skip + deliveries)
      assert.deepEqual(
        sample.map((m) => m.createdAt),
        stamps
      )
      for (const m of sample) times.push(m.latency)
    }
    const end = baseline + deliveries
    const retry = connect(origins.at(-1), end - 3)
    // Also require a fresh live ball after replay.
    await wait(() => retry.log.at(-1)?.seq >= end + 1)
    const expected = (await get('/api/matches/demo/balls?since=' + (end - 3))).balls
    await wait(() => retry.log.length >= expected.length)
    assert.deepEqual(
      retry.log.slice(0, expected.length).map((m) => m.seq),
      expected.map((b) => b.seq)
    )
    if (failure) throw failure
    times.sort((a, b) => a - b)
    const result = {
      clients,
      deliveries,
      received: times.length,
      first: baseline + 1,
      last: end,
      minMs: times[0],
      p95Ms: times[Math.ceil(times.length * 0.95) - 1],
      maxMs: times.at(-1),
      maxIntervalMs: Math.max(...gaps),
      replayAndLive: 'ordered',
    }
    console.log(JSON.stringify(result, null, 2))
    assert.ok(result.minMs >= -30, 'Clock skew. Synchronize test and server clocks.')
    assert.ok(
      result.maxMs < 1000,
      '1 second latency budget exceeded. Check clock sync and network.'
    )
    assert.ok(result.maxIntervalMs <= 3000, 'Simulator too slow')
    return result
  } finally {
    for (const s of sockets) s.terminate()
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '')
  await measure([base], Number(process.argv[3] || 60), Number(process.argv[4] || 10))
}
