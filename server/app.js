import http from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { extname } from 'node:path'
import { once } from 'node:events'
import { openStore, requireThat } from './store.js'
import { routes } from './routes.js'
import { auth } from './auth.js'
import { hub } from './hub.js'
import { aiStatus, commentary, recap } from './ai.js'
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

  const api = routes({ store, accounts, live, play, push, auto, aiStatus })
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
      if (get && assets.has(path)) {
        res.setHeader('Content-Type', mime[extname(path)])
        res.setHeader('Cache-Control', 'no-cache')
        return res.end(assets.get(path))
      }
      const ip =
        process.env.RENDER === 'true'
          ? req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress
          : req.socket.remoteAddress
      return await api({
        req,
        ip,
        url,
        body,
        send,
        streamBalls: (since) => streamBalls(res, store, since),
      })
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
