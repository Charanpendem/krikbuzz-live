import { DurableObject } from 'cloudflare:workers'
import { auth } from '../server/auth.js'
import { routes, cursor } from '../server/routes.js'
import { requireThat } from '../server/match-store.js'
import { recap } from '../server/ai.js'
import { editor } from './model.js'
import { openEdge } from './storage.js'
import { notifications } from './notifications.js'

const PERIOD = 2400
const headers = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}
const send = (value, status = 200) => Response.json(value, { status, headers })
async function body(request) {
  const reader = request.body?.getReader()
  const decoder = new TextDecoder()
  let n = 0,
    raw = ''
  while (reader) {
    const { value, done } = await reader.read()
    if (done) break
    n += value.byteLength
    requireThat(n <= 8192, 413, 'Request too large.')
    raw += decoder.decode(value, { stream: true })
  }
  let data
  try {
    data = JSON.parse(raw + decoder.decode() || '{}')
  } catch {}
  requireThat(
    data && typeof data === 'object' && !Array.isArray(data),
    400,
    'Expected a JSON object.'
  )
  return data
}

function streamHistory(store, since) {
  const end = store.head()
  const encoder = new TextEncoder()
  let sep = ''
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('{"balls":['))
      },
      pull(controller) {
        if (since >= end) {
          controller.enqueue(encoder.encode(']}'))
          controller.close()
          return
        }
        const page = store.after(since, end)
        controller.enqueue(encoder.encode(sep + JSON.stringify(page).slice(1, -1)))
        sep = ','
        since = page.at(-1).seq
      },
    }),
    { headers: { ...headers, 'content-type': 'application/json' } }
  )
}

export class LiveMatch extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.clients = new Set()
    this.model = editor(env.AI)
    this.store = openEdge(ctx.storage, this.model.cached)
    this.lastTime = this.store.last()?.createdAt ?? 0
    this.head = this.store.head()
    ctx.blockConcurrencyWhile(async () => {
      const accounts = await auth(this.store, env)
      this.push = await notifications(
        this.store,
        env.PUSH_CONTACT || 'https://github.com/Charanpendem/krikbuzz-live'
      )
      this.api = routes({
        store: this.store,
        accounts,
        push: this.push,
        play: () => this.play(true),
        auto: true,
        live: {
          publish: (e) => this.broadcast(e),
          status: () => ({ connected: false, transport: 'durable-object' }),
        },
        aiStatus: this.model.status,
        select: this.model.choose,
      })
    })
  }
  // A persisted alarm drives unattended play. An active viewer also gets a
  // timer in case of scheduler jitter. Both paths check the same committed time.
  async alarm() {
    try {
      this.play()
    } finally {
      await this.arm()
    }
  }
  arm() {
    return this.ctx.storage.setAlarm(Math.max(Date.now() + 50, this.lastTime + PERIOD))
  }
  async ensure() {
    this.play()
    const scheduled = await this.ctx.storage.getAlarm()
    if (scheduled === null || scheduled < Date.now() - 1000) await this.arm()
  }
  play(force = false) {
    if (!force && Date.now() - this.lastTime < PERIOD) return
    const result = this.store.tick(PERIOD, force)
    if (!result) return
    const { b, summary } = result
    this.head = b.seq
    this.lastTime = b.createdAt
    this.broadcast(b)
    if (b.overEnd || b.inningsEnd)
      this.broadcast({ type: 'leaderboard', leaderboard: this.store.top() })
    if (summary) this.broadcast({ type: 'summary', summaries: this.store.summaries() })
    this.ctx.waitUntil(
      this.update(b, summary).catch(() => console.warn('Optional updates unavailable'))
    )
    return b
  }
  async update(b, summary) {
    const tasks = [
      this.model.revise(b).then((update) => {
        if (!update) return
        this.store.editLine(b, update)
        this.broadcast({ type: 'commentary', seq: b.seq, ...update })
      }),
    ]
    if (b.wicket) tasks.push(this.push.notify(b))
    if (summary)
      tasks.push(
        recap(summary, this.model.choose).then((result) => {
          if (!result) return
          this.store.saveSummary(result)
          this.broadcast({ type: 'summary', summaries: this.store.summaries() })
        })
      )
    await Promise.all(tasks)
  }
  broadcast(event) {
    const raw = JSON.stringify(event)
    for (const c of this.clients) {
      try {
        if (event.type !== 'ball') {
          if (!c.replaying) c.ws.send(raw)
        } else if (!c.replaying && c.seq < event.seq) {
          if (c.seq + 1 === event.seq) {
            c.ws.send(raw)
            c.seq = event.seq
          } else this.drain(c)
        }
      } catch {
        this.remove(c)
      }
    }
  }
  remove(c) {
    this.clients.delete(c)
    if (!this.clients.size) {
      clearInterval(this.timer)
      this.timer = undefined
    }
    try {
      c.ws.close(1000, 'Reconnect with since')
    } catch {}
  }
  drain(c) {
    if (!this.clients.has(c)) return
    c.replaying = true
    try {
      if (c.seq < this.head) {
        const page = this.store.after(c.seq, this.head)
        for (const b of page) {
          if (b.seq !== c.seq + 1) throw Error('Gap')
          c.ws.send(JSON.stringify(b))
          c.seq = b.seq
        }
      }
      // While yielding between games, live sends are held for this client only.
      // Recheck the moving head before switching to direct broadcast.
      if (c.seq < this.head) setTimeout(() => this.drain(c), 12)
      else c.replaying = false
    } catch {
      this.remove(c)
    }
  }
  socket(request, url) {
    requireThat(url.searchParams.get('matchId') === 'demo', 404, 'Match not found.')
    requireThat(
      request.headers.get('upgrade')?.toLowerCase() === 'websocket',
      426,
      'Use WebSocket.'
    )
    const since = cursor(url, this.head)
    const [client, ws] = Object.values(new WebSocketPair())
    ws.accept()
    const c = { ws, seq: since, replaying: true }
    this.clients.add(c)
    ws.addEventListener('close', () => this.remove(c))
    ws.addEventListener('error', () => this.remove(c))
    ws.addEventListener('message', () => this.remove(c))
    this.timer ??= setInterval(() => this.play(), 120)
    this.drain(c)
    return new Response(null, { status: 101, webSocket: client })
  }
  async fetch(request) {
    try {
      const url = new URL(request.url)
      await this.ensure()
      if (url.pathname === '/ws') return this.socket(request, url)
      const req = {
        method: request.method,
        headers: { authorization: request.headers.get('authorization') || '' },
      }
      return await this.api({
        req,
        url,
        ip: request.headers.get('cf-connecting-ip') || 'local',
        send,
        body: () => body(request),
        streamBalls: (since) => streamHistory(this.store, since),
      })
    } catch (e) {
      if (!e.status) console.error('Request error', e.name)
      return send({ error: e.status ? e.message : 'Please try again.' }, e.status || 500)
    }
  }
}

function match(env) {
  return env.MATCH.get(env.MATCH.idFromName('demo'), { locationHint: 'apac' })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/') {
      url.pathname = '/index.html'
      const page = await env.ASSETS.fetch(new Request(url, request))
      const response = new Response(page.body, page)
      response.headers.set(
        'content-security-policy',
        "default-src 'self'; connect-src 'self' ws: wss:; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
      )
      return response
    }
    if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return match(env).fetch(request)
    return env.ASSETS.fetch(request)
  },
  async scheduled(_event, env) {
    // Bootstrap the match after deployment and restart a lost alarm after an outage.
    const res = await match(env).fetch('https://krikbuzz.internal/api/health')
    if (!res.ok) throw Error('Match watchdog failed')
    await res.body?.cancel()
  },
}
