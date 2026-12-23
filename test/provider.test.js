import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'

test('a delayed model cannot stall balls or inject facts and can moderate and edit', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'krikbuzz-model-'))
  let release
  const hold = new Promise((resolve) => {
    release = resolve
  })
  const calls = []
  const provider = createServer(async (req, res) => {
    let data = ''
    for await (const part of req) data += part
    const { messages } = JSON.parse(data)
    const task = messages[0].content
    const facts = JSON.parse(messages[1].content)
    calls.push(facts)
    let content = 'Invented player made 999 runs'
    if (task.includes('commentary')) {
      await hold
      content = 'B'
    }
    if (task.includes('Moderate')) content = 'BLOCK'
    if (task.includes('summary')) content = 'A'
    if (facts.question === 'Who is the top scorer?') content = 'CONTEXT'
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  provider.listen(0, '127.0.0.1')
  await once(provider, 'listening')
  process.env.LLM_API_KEY = randomUUID()
  process.env.LLM_MODEL = 'test'
  process.env.LLM_BASE_URL = 'http://127.0.0.1:' + provider.address().port
  const { createApp } = await import('../server/app.js')
  const ai = await import('../server/ai.js')
  const app = await createApp({ dir, auto: false, redisUrl: '' })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const ws = new WebSocket(
    'ws://127.0.0.1:' + app.server.address().port + '/ws?matchId=demo&since=0'
  )
  const seen = []
  ws.on('message', (raw) => seen.push(JSON.parse(raw)))
  t.after(async () => {
    release()
    ws.terminate()
    await app.close()
    provider.close()
    await rm(dir, { force: true, recursive: true })
  })
  const wait = async (ok) => {
    const signal = AbortSignal.timeout(2200)
    while (!ok()) {
      signal.throwIfAborted()
      await new Promise((r) => setTimeout(r, 10))
    }
  }
  await once(ws, 'open')
  app.play(true, () => 0.92)
  await wait(() => calls.length === 1)
  app.play(true, () => 0.5)
  await wait(() => seen.filter((m) => m.type === 'ball').length === 2)
  assert.ok(!calls[0].score && !calls[0].history && !calls[0].question)
  release()
  await wait(() => seen.filter((m) => m.type === 'commentary').length === 2)
  assert.equal(app.store.last().source, 'model')
  assert.equal(await ai.moderate('unusual context'), 'blocked')
  const history = app.store.history()
  const modeled = await ai.answer('Who is the top scorer?', history)
  assert.equal(modeled.source, 'model')
  assert.match(modeled.answer, /5 runs/)
  const invalid = await ai.answer('What is the score?', history)
  assert.match(invalid.answer, /5\/0/)
  assert.doesNotMatch(invalid.answer, /999/)
  assert.equal(invalid.source, 'local')
  const summary = await ai.recap(ai.highlights(history))
  assert.equal(summary.highlights.length, 3)
  assert.equal(summary.source, 'model')
})
