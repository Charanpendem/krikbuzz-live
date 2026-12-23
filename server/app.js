import http from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { extname } from 'node:path'
import { once } from 'node:events'
import { openStore, requireThat } from './store.js'
import { nextPrediction } from '../public/cricket.js'
import { auth, limiter, clean } from './auth.js'
import { hub, cursor } from './hub.js'
import { aiStatus, answer, commentary, moderate, recap, abusive } from './ai.js'
import { pushService } from './push.js'

const mime = {
  '.js': 'text/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
}
const assets = new Map()
const root = new URL('../public/', import.meta.url)
for (const file of readdirSync(root)) {
  if (mime[extname(file)]) assets.set('/' + file, readFileSync(new URL(file, root)))
}

async function body(req) {
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    raw += chunk
    requireThat(raw.length <= 8192, 413, 'Request too large.')
  }
  let data
  try {
    data = JSON.parse(raw || '{}')
  } catch {}
  requireThat(
    data && typeof data === 'object' && !Array.isArray(data),
    400,
    'Expected a JSON object.'
  )
  return data
}

// A fixed high-water mark and short pages avoid loading a month of balls into RAM.
async function streamBalls(res, store, since) {
  const end = store.head()
  res.write('{"balls":[')
  let comma = ''
  while (since < end && !res.destroyed) {
    const rows = store.after(since, end)
    if (!rows.length) throw Error('Gap in storage')
    const ok = res.write(comma + rows.map((r) => r.payload).join(','))
    comma = ','
    since = rows.at(-1).seq
    if (!ok) {
      const ac = new AbortController()
      const stop = () => ac.abort()
      res.once('close', stop)
      try {
        await once(res, 'drain', { signal: ac.signal })
      } finally {
        res.off('close', stop)
      }
    }
    await new Promise((resolve) => setImmediate(resolve))
  }
  res.end(']}')
}

export async function createApp({
  dir = process.env.DATA_DIR || 'data',
  interval = 2400,
  auto = true,
  redisUrl = process.env.REDIS_URL,
} = {}) {
  const store = openStore(dir)
  const accounts = await auth(store)
  const push = pushService(store)
  const loginLimit = limiter(40, 60000),
    askLimit = limiter(45, 60000),
    pushLimit = limiter(30, 60000)
  const server = http.createServer(route)
  const live = hub(server, store, redisUrl)
  let stopped = false
  function asyncJob(task) {
    setImmediate(() => {
      if (!stopped) task().catch(() => console.warn('Background job failed.'))
    })
  }
  function play(force = false, random) {
    const event = store.tick(interval, force, random)
    if (!event) return
    const { b, summary } = event
    live.publish(b)
    if (b.overEnd || b.inningsEnd) live.publish({ type: 'leaderboard', leaderboard: store.top() })
    if (b.wicket) asyncJob(() => push.notify(b))
    asyncJob(async () => {
      const update = await commentary(b)
      if (!update || stopped) return
      store.run(
        'UPDATE balls SET payload=? WHERE seq=?',
        JSON.stringify({ ...b, ...update }),
        b.seq
      )
      live.publish({ type: 'commentary', seq: b.seq, ...update })
    })
    if (summary) {
      live.publish({ type: 'summary', summaries: store.summaries() })
      asyncJob(async () => {
        const result = await recap(summary)
        if (!result || stopped) return
        store.saveSummary(result)
        live.publish({ type: 'summary', summaries: store.summaries() })
      })
    }
    return b
  }
  function scheduled() {
    try {
      play()
    } catch (e) {
      console.error('Simulator tick failed', e.code || 'error')
    }
  }
  if (auto) scheduled()
  const timer = auto ? setInterval(scheduled, 80) : null

  async function route(req, res) {
    const send = (obj, status = 200) => {
      res.statusCode = status
      res.end(JSON.stringify(obj))
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self' ws: wss:; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    )
    try {
      const url = new URL(req.url, 'http://app')
      const path = url.pathname === '/' ? '/index.html' : url.pathname
      const method = req.method
      const get = method === 'GET' || method === 'HEAD'
      const post = method === 'POST'
      if (get && assets.has(path)) {
        res.setHeader('Content-Type', mime[extname(path)])
        res.setHeader('Cache-Control', 'no-cache')
        return res.end(assets.get(path))
      }
      const ip =
        process.env.RENDER === 'true'
          ? req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress
          : req.socket.remoteAddress
      if (get && path === '/api/health') {
        const last = store.last()
        requireThat(
          !auto || (last && Date.now() - last.createdAt < 10000),
          503,
          'Simulator stalled.'
        )
        return send({ status: 'ok' })
      }
      if (get && path === '/api/status')
        return send({ ai: aiStatus(), redis: live.status(), push: !!push.key, seq: store.head() })
      if (post && ['/api/auth/signup', '/api/auth/login'].includes(path)) {
        loginLimit(ip)
        const data = await body(req)
        if (path.endsWith('signup'))
          requireThat(!abusive(clean(data.name, 40)), 422, 'Choose a different display name.')
        return send(await accounts.login(data, path.endsWith('signup')))
      }
      if (post && path === '/api/auth/logout') return send(accounts.logout(req))
      if (get && path === '/api/auth/me') return send({ user: accounts.user(req) })
      if (get && path === '/api/matches') {
        const last = store.last()
        return send({
          matches: [
            {
              id: 'demo',
              teams: ['India', 'Australia'],
              status: 'live',
              format: 'T20',
              round: last?.round ?? 1,
              innings: last?.innings ?? 1,
              over: last?.over ?? 1,
              seq: last?.seq ?? 0,
              score: last?.score ?? null,
              nextPrediction: nextPrediction(last),
            },
          ],
        })
      }
      const route = /^\/api\/matches\/demo\/([a-z-]+)$/.exec(path)?.[1]
      if (get && route === 'state')
        return send({ ...store.snapshot(), pushKey: push.key, ai: aiStatus() })
      if (get && route === 'balls') return await streamBalls(res, store, cursor(url))
      if (get && route === 'leaderboard') return send({ leaderboard: store.top() })
      if (get && route === 'chat') return send({ chat: store.chats() })
      if (get && route === 'predictions')
        return send({
          predictions: store.myPicks(accounts.user(req).id),
          nextPrediction: nextPrediction(store.last()),
        })
      if (post && route === 'predictions') {
        const fan = accounts.user(req)
        const pick = store.predict(fan.id, await body(req))
        live.publish({ type: 'leaderboard', leaderboard: store.top() })
        return send(pick)
      }
      if (post && route === 'chat') {
        const fan = accounts.user(req)
        const text = clean((await body(req)).text, 280)
        requireThat(!abusive(text), 422, 'Please keep the chat respectful.')
        const release = store.reserveChat(fan.id)
        const source = await moderate(text)
        if (source === 'blocked') {
          release()
          return send({ error: 'Please keep the chat respectful.' }, 422)
        }
        const createdAt = Date.now()
        const { lastInsertRowid: id } = store.run(
          'INSERT INTO chat(userId,text,createdAt,source) VALUES(?,?,?,?)',
          fan.id,
          text,
          createdAt,
          source
        )
        const msg = { type: 'chat', id, userId: fan.id, name: fan.name, text, createdAt, source }
        live.publish(msg)
        return send(msg)
      }
      if (post && route === 'ask') {
        askLimit(ip)
        const data = await body(req)
        const question = clean(data.question, 250)
        if (data.atSeq !== undefined) {
          requireThat(Number.isSafeInteger(data.atSeq) && data.atSeq > 0, 400, 'Invalid delivery.')
          const row = store.one('SELECT round FROM balls WHERE seq=?', data.atSeq)
          requireThat(row, 404, 'This delivery was not recorded.')
          return send(
            await answer(
              question,
              store.history(row.round).filter((b) => b.seq <= data.atSeq)
            )
          )
        }
        return send(await answer(question, store.history()))
      }
      if (post && route === 'simulate') {
        requireThat(accounts.user(req).role === 'admin', 403, 'Admin role required.')
        return send(play(true))
      }
      if ((post || method === 'DELETE') && route === 'push') {
        pushLimit(ip)
        return send(push.subscribe(await body(req), !post))
      }
      send({ error: 'Not found.' }, 404)
    } catch (e) {
      if (res.headersSent) return res.destroy()
      if (!e.status) console.error('Request failed', e.code || e.name)
      send({ error: e.status ? e.message : 'Something went wrong. Please retry.' }, e.status || 500)
    }
  }
  return {
    server,
    store,
    play,
    live,
    close: async () => {
      stopped = true
      clearInterval(timer)
      live.close()
      if (server.listening) await new Promise((resolve) => server.close(resolve))
      store.db.close()
    },
  }
}
