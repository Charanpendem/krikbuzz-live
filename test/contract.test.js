import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import WebSocket from 'ws'
import { createApp } from '../server/app.js'
import { refusal } from '../server/ai.js'

const admin = { email: 'admin@example.invalid', password: randomUUID() }
process.env.ADMIN_EMAIL = admin.email
process.env.ADMIN_PASSWORD = admin.password
process.env.PUSH_CONTACT = 'mailto:test@example.invalid'
const sign = {
  email: 'fan@example.invalid',
  password: randomUUID(),
  name: 'Fan One',
  role: 'admin',
}
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'krikbuzz-test-'))
  let app, root
  const sockets = []
  async function start() {
    app = await createApp({ dir, auto: false, redisUrl: '' })
    app.server.listen(0, '127.0.0.1')
    await once(app.server, 'listening')
    root = 'http://127.0.0.1:' + app.server.address().port
  }
  await start()
  async function api(path, status = 200, data, token) {
    const r = await fetch(
      root + '/api/' + (path.startsWith('.') ? 'matches/demo/' + path.slice(1) : path),
      {
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        method: data ? 'POST' : 'GET',
        body: data ? JSON.stringify(data) : undefined,
      }
    )
    const result = await r.json()
    assert.equal(r.status, status, path + ' ' + JSON.stringify(result.error))
    return result
  }
  async function connect(since) {
    const ws = new WebSocket(root.replace('http', 'ws') + '/ws?matchId=demo&since=' + since)
    sockets.push(ws)
    const seen = []
    ws.on('message', (raw) => seen.push(JSON.parse(raw)))
    await once(ws, 'open')
    return {
      ws,
      seen,
      until: async (predicate) => {
        while (!predicate(seen))
          await once(ws, 'message', { signal: AbortSignal.timeout(2500) }).catch(() =>
            assert.fail('Last messages: ' + JSON.stringify(seen.slice(-3)))
          )
      },
    }
  }
  t.after(async () => {
    sockets.forEach((s) => s.terminate())
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  return {
    api,
    connect,
    play: (r) => app.play(true, () => r),
    restart: async () => {
      await app.close()
      await start()
    },
  }
}
test('contract, authentication, persistence and admin-only simulation', async (t) => {
  const { api, play, restart } = await fixture(t)
  assert.deepEqual(await api('health'), { status: 'ok' })
  play(0.6)
  assert.equal((await api('matches')).matches[0].id, 'demo')
  await api('matches/bad/balls', 404)
  await api('.balls?since=-1', 400)
  const fan = await api('auth/signup', 200, sign)
  assert.equal(fan.user.role, 'fan')
  assert.ok(!fan.user.hash)
  await api('auth/signup', 409, sign)
  await api('auth/login', 401, { ...sign, password: randomUUID() })
  const login = await api('auth/login', 200, sign)
  assert.equal(login.user.id, fan.user.id)
  await api('.simulate', 401, {})
  await api('.simulate', 403, {}, login.token)
  const a = await api('auth/login', 200, admin)
  assert.equal(a.user.role, 'admin')
  assert.equal((await api('.simulate', 200, {}, a.token)).seq, 2)
  await api('.chat', 200, { text: 'Lovely shot!' }, login.token)
  await restart()
  assert.equal((await api('auth/me', 200, null, login.token)).user.name, sign.name)
  assert.equal((await api('.chat')).chat[0].text, 'Lovely shot!')
  assert.equal(play(0.2).seq, 3)
  assert.deepEqual(
    (await api('.balls?since=1')).balls.map((d) => d.seq),
    [2, 3]
  )
  await api('auth/logout', 200, {}, login.token)
  await api('auth/me', 401, null, login.token)
})
test('double submission races, lock at first wide, settle and broadcast leaderboard', async (t) => {
  const { api, play, connect, restart } = await fixture(t)
  const { token } = await api('auth/signup', 200, sign)
  const pick = { innings: 1, over: 2, bucket: '6-10' }
  play(0.5)
  await api('.predictions', 401, pick)
  await api('.predictions', 400, { ...pick, bucket: '9' }, token)
  await api('.predictions', 409, { ...pick, over: 1 }, token)
  await Promise.all([api('.predictions', 200, pick, token), api('.predictions', 409, pick, token)])
  await restart()
  assert.equal((await api('.predictions', 200, null, token)).predictions.length, 1)
  for (let i = 0; i < 5; i++) play(0.2)
  const client = await connect(6)
  play(0.01)
  await api('.predictions', 409, pick, token)
  for (let i = 0; i < 6; i++) play(0.5)
  await client.until((list) => list.some((e) => e.type === 'leaderboard'))
  assert.equal(client.seen.find((e) => e.type === 'leaderboard').leaderboard[0].points, 10)
  assert.equal((await api('.leaderboard')).leaderboard[0].exact, 1)
  const result = (await api('.predictions', 200, null, token)).predictions[0]
  assert.deepEqual([result.actual, result.points], [7, 10])
})
test('chat broadcast, HTTP 422, per-user rolling quota, grounded Q&A and push endpoint checks', async (t) => {
  const { api, play, connect } = await fixture(t)
  const { token } = await api('auth/signup', 200, sign)
  const client = await connect(0)
  play(0.9)
  play(0.5)
  await api('.chat', 401, { text: 'hello' })
  await api('.chat', 422, { text: 'you idiot' }, token)
  for (let i = 1; i <= 5; i++) await api('.chat', 200, { text: 'Hello ' + i }, token)
  await api('.chat', 429, { text: 'Hello 6' }, token)
  await client.until((ls) => ls.filter((m) => m.type === 'chat').length === 5)
  assert.equal(client.seen.filter((e) => e.type === 'chat')[0].text, 'Hello 1')
  const msg = await api('.ask', 200, { question: 'Who is the top scorer?' })
  assert.match(msg.answer, /Jaiswal.*5 runs/)
  const past = await api('.ask', 200, { question: 'Who was leading?', atSeq: 1 })
  assert.match(past.answer, /Jaiswal.*4 runs/)
  assert.equal(past.seq, 1)
  await api('.ask', 404, { question: 'Score?', atSeq: 1234 })
  assert.equal(
    (await api('.ask', 200, { question: 'What is my account balance?' })).answer,
    refusal
  )
  assert.ok((await api('.state')).pushKey)
  await api('.push', 400, { endpoint: 'https://example.invalid/invalid' })
})
test('multi-page since replay stays ordered across an innings and game boundary and live tail', async (t) => {
  const { api, play, connect } = await fixture(t)
  for (let i = 0; i < 286; i++) play(0.5)
  const client = await connect(17)
  for (let i = 0; i < 5; i++) play(0.9)
  await client.until((ls) => ls.at(-1)?.seq === 291)
  const log = (await api('.balls?since=17')).balls
  assert.equal(log.length, 274)
  assert.equal(log.at(-1).round, 2)
  assert.deepEqual(
    client.seen.filter((e) => e.type === 'ball'),
    log
  )
  assert.ok(log.every((b, i) => b.seq === 18 + i && !!b.commentary && !b.commentary.includes('\n')))
  assert.deepEqual((await api('.balls?since=291')).balls, [])
  assert.equal((await api('.state')).summaries[0].highlights.length, 3)
  client.ws.terminate()
  play(0.5)
  play(0.2)
  const resumed = await connect(291)
  play(0.99)
  await resumed.until((ls) => ls.some((e) => e.seq === 294))
  assert.deepEqual(
    resumed.seen.filter((e) => e.type === 'ball').map((b) => b.seq),
    [292, 293, 294]
  )
})
