import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { measure } from '../scripts/load.js'
import { editor } from './model.js'
import { lines, moderate, answer } from '../server/ai.js'

async function instance(t) {
  const dir = await mkdtemp(join(tmpdir(), 'krikbuzz-edge-'))
  const admin = { email: 'admin@example.invalid', password: randomUUID() }
  const config = convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: 'dist/worker.js',
    compatibilityDate: '2026-10-01',
    compatibilityFlags: ['nodejs_compat'],
    bindings: { ADMIN_EMAIL: admin.email, ADMIN_PASSWORD: admin.password },
    durableObjects: { MATCH: { className: 'LiveMatch', useSQLite: true } },
    name: 'krikbuzz-live',
  })
  let mf, root
  const restart = async () => {
    await mf?.dispose()
    mf = new Miniflare({ ...config, resourcePersistencePath: dir })
    root = (await mf.ready).origin
  }
  t.after(async () => {
    await mf?.dispose()
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  })
  await restart()
  async function api(suffix, status = 200, data, token) {
    const path = suffix.startsWith('.') ? 'matches/demo/' + suffix.slice(1) : suffix
    const r = await fetch(root + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    })
    const text = await r.text()
    assert.equal(r.status, status, path + ' ' + text.slice(0, 90))
    return JSON.parse(text)
  }
  return { api, admin, restart, root }
}

test('Cloudflare SQLite, roles, duplicate picks, chat limits, replay, restart and wickets', async (t) => {
  const { api, admin, restart } = await instance(t)
  assert.deepEqual(await api('health'), { status: 'ok' })
  const profile = {
    name: 'Fan',
    email: 'fan@example.invalid',
    password: randomUUID(),
    role: 'admin',
  }
  const fan = await api('auth/signup', 200, profile)
  assert.equal(fan.user.role, 'fan')
  const { token } = fan
  await api('auth/login', 401, { ...profile, password: 'NotThePassword' })
  await api('auth/login', 200, profile)
  await api('.simulate', 401, {})
  await api('.simulate', 403, {}, token)
  const owner = await api('auth/login', 200, admin)
  const target = { ...(await api('matches')).matches[0].nextPrediction, bucket: '6-10' }
  await api('.predictions', 200, target, token)
  await api('.predictions', 409, target, token)
  await api('.chat', 422, { text: 'you idiot' }, token)
  for (let i = 0; i < 5; i++) await api('.chat', 200, { text: 'Great shot ' + i }, token)
  await api('.chat', 429, { text: 'Another one' }, token)
  const first = await api('.state')
  assert.equal(first.pushKey.length, 87)
  await api('.push', 400, { endpoint: 'https://example.invalid/' })
  const initial = first.balls.at(-1)
  await api('.balls?since=-1', 400)
  const ask = await api('.ask', 200, { question: 'Score?', atSeq: initial.seq })
  assert.ok(ask.answer.includes(initial.score.runs + '/' + initial.score.wickets))
  await api('.ask', 404, { question: 'Score?', atSeq: 9000000 })
  const refusal = await api('.ask', 200, { question: 'What is the weather?' })
  assert.match(refusal.answer, /can’t answer/)
  const sim = () => api('.simulate', 200, {}, owner.token)
  for (let i = 0; i < 18; i++) await sim()
  assert.equal((await api('.leaderboard')).leaderboard[0].played, 1)
  await restart()
  assert.equal((await api('auth/me', 200, null, token)).user.name, 'Fan')
  assert.equal((await api('.chat')).chat.length, 5)
  assert.equal((await api('.state')).pushKey, first.pushKey)
  for (let i = 0; i < 255; i++) await sim()
  const events = (await api('.balls?since=2')).balls
  assert.ok(events.at(-1).round > 1)
  assert.ok(events.every((b, i) => b.seq === i + 3 && b.commentary))
  assert.equal((await api('.state')).summaries[0].highlights.length, 3)
  assert.deepEqual(
    (await api('.ask', 200, { question: 'Score?', atSeq: initial.seq })).answer,
    ask.answer
  )
  await api('auth/logout', 200, {}, token)
  await api('auth/me', 401, null, token)
})
test('alarms without an audience, 60 fans and ordered live reconnect', async (t) => {
  const { api, root } = await instance(t)
  const start = (await api('matches')).matches[0].seq
  await new Promise((r) => setTimeout(r, 5550))
  assert.ok((await api('matches')).matches[0].seq >= start + 2)
  await measure([root], 60, 10)
})
test('invalid model output is ignored, valid keys select only stored facts', async () => {
  const b = {
    runs: 4,
    shot: 'cover',
    legal: true,
    innings: 1,
    seq: 1,
    score: { runs: 4, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 24 },
  }
  let response = '12345'
  const binding = { run: async () => ({ response }) }
  assert.equal(await editor(binding).revise(b), null)
  const ai = editor(binding)
  response = 'B'
  const update = await ai.revise(b)
  assert.equal(update.commentary, lines(b)[1])
  assert.deepEqual(ai.cached(b), update)
  assert.equal(ai.cached({ ...b, shot: 'fine leg' }), null)
  response = 'BLOCK'
  assert.equal(await moderate('Example', ai.choose), 'blocked')
  response = 'invent 999 runs'
  assert.equal((await answer('Score?', [b], ai.choose)).answer, 'India are 4/0 after 0.1 overs.')
})

test('capability failure routes to backup, redacts errors and caches validated output', async () => {
  const calls = []
  const ai = editor({
    run: async (id, input) => {
      calls.push(id)
      if (id.includes('granite')) throw Error('3040: Capacity temporarily exceeded SECRET_INPUT')
      assert.equal(input.chat_template_kwargs.enable_thinking, false)
      return { choices: [{ message: { content: 'B' } }] }
    },
  })
  const b = { runs: 6, shot: 'point', legal: true }
  assert.equal((await ai.revise(b)).commentary, lines(b)[1])
  assert.equal(ai.cached(b).source, 'model')
  assert.equal(ai.status().models[0].lastError.kind, 'capacity')
  assert.equal(ai.status().coolingDown, false)
  assert.ok(ai.status().lastSuccess)
  assert.ok(!JSON.stringify(ai.status()).includes('SECRET_INPUT'))
  await ai.revise({ ...b, shot: 'cover' })
  assert.equal(calls.length, 3)
  assert.equal(calls[1], calls[2])
})
test('quota applies across models, no false AI success and no invented claims', async () => {
  let calls = 0
  const ai = editor({
    run: async () => {
      calls++
      throw Error('3036: quota exhausted')
    },
  })
  assert.equal(await ai.revise({ runs: 1, legal: true, shot: 'cover' }), null)
  assert.equal(await moderate('Good line!', ai.choose), 'local')
  assert.equal(calls, 1)
  assert.equal(ai.status().models[0].lastError.kind, 'daily_quota')
  assert.equal(ai.status().lastSuccess, null)
  assert.equal(ai.status().coolingDown, true)
})
test('slow call times out once, backup may serve the next request', async () => {
  const ai = editor({
    run: async (id) =>
      id.includes('granite')
        ? new Promise(() => {})
        : { choices: [{ message: { content: 'ALLOW' } }] },
  })
  assert.equal(await ai.choose('Moderate', {}, ['BLOCK', 'ALLOW'], 130), null)
  assert.equal(ai.status().models[0].lastError.kind, 'timeout')
  assert.equal(await moderate('Lovely shot!', ai.choose), 'model')
})

const scoreBall = {
  innings: 1,
  seq: 569,
  runs: 4,
  legal: true,
  shot: 'cover',
  score: { runs: 4, wickets: 0, overs: '0.1', legalBalls: 1, runRate: 24 },
}
test('a slow Granite answer can finish after the old deadline', async () => {
  const calls = []
  const ai = editor({
    run: async (id) => {
      calls.push(id)
      await new Promise((resolve) => setTimeout(resolve, 2400))
      return { response: 'DIRECT' }
    },
  })
  const result = await answer('What is the score?', [scoreBall], ai.choose)
  assert.equal(result.source, 'model')
  assert.equal(result.seq, scoreBall.seq)
  assert.equal(result.answer, 'India are 4/0 after 0.1 overs.')
  assert.equal(calls.length, 1)
})
test('a stalled primary leaves time for GLM on this same question', async () => {
  const calls = []
  const ai = editor({
    run: async (id, input, options) => {
      calls.push({ id, input, options })
      if (id.includes('granite')) return new Promise(() => {})
      return { choices: [{ message: { content: 'CONTEXT' } }] }
    },
  })
  const result = await answer('What is the score?', [scoreBall], ai.choose)
  assert.equal(calls.length, 2)
  assert(calls[0].options.signal.aborted)
  assert.match(calls[1].id, /glm/)
  assert.deepEqual(calls[0].input.messages, calls[1].input.messages)
  assert.equal(result.seq, scoreBall.seq)
  assert.equal(result.source, 'model')
  assert.match(result.answer, /4\/0 after 0.1 overs/)
  assert.match(result.answer, /24\.00 per over/)
  assert.equal(ai.status().models[0].lastError.operation, 'ask')
  assert.equal(ai.status().models[0].lastError.kind, 'timeout')
  assert.equal(ai.status().lastModel, calls[1].id)
})
test('two stalled models fall back to the recorded ball before the UI deadline', async () => {
  const calls = []
  const ai = editor({
    run: async (id, input, options) => {
      calls.push(options.signal)
      return new Promise(() => {})
    },
  })
  const start = Date.now()
  const result = await answer('Score?', [scoreBall], ai.choose)
  assert(Date.now() - start < 10000)
  assert.equal(calls.length, 2)
  assert(calls.every((s) => s.aborted))
  assert.deepEqual(result, { source: 'local', seq: 569, answer: 'India are 4/0 after 0.1 overs.' })
  assert.equal(ai.status().lastSuccess, null)
  assert(ai.status().coolingDown)
})
