import { WebSocketServer, WebSocket } from 'ws'
import { randomUUID } from 'node:crypto'
import { requireThat } from './store.js'

export function cursor(url, defaultValue = 0) {
  const raw = url.searchParams.get('since') ?? String(defaultValue)
  requireThat(/^\d+$/.test(raw) && Number.isSafeInteger(+raw), 400, 'Invalid cursor.')
  return Number(raw)
}

export function hub(server, store, redisUrl) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false })
  const instance = randomUUID(),
    channel = 'krikbuzz:demo:v1'
  let publisher,
    subscriber,
    relayed = 0
  let head = store.head()
  // The socket cursor is the last ball queued to this connection. Never send a
  // newer live ball directly while older pages are still draining.
  function drain(ws) {
    if (ws.readyState !== WebSocket.OPEN) return
    if (ws.seq >= head) {
      ws.pumping = false
      return
    }
    ws.pumping = true
    if (ws.bufferedAmount > 512 * 1024) {
      if (Date.now() - ws.progress > 30000) return ws.close(1013, 'Resume with since')
      return setTimeout(() => drain(ws), 25)
    }
    const page = store.after(ws.seq, head, 96)
    if (!page.length) return ws.close(1011, 'Missing history')
    for (const row of page) {
      if (row.seq !== ws.seq + 1) return ws.close(1011, 'Gap')
      ws.send(row.payload)
      ws.seq = row.seq
    }
    ws.progress = Date.now()
    if (ws.seq < head) setImmediate(() => drain(ws))
    else ws.pumping = false
  }
  function advance(seq, ball) {
    if (seq <= head) return
    head = seq
    const raw = ball && JSON.stringify(ball)
    for (const ws of wss.clients) {
      if (ws.readyState !== WebSocket.OPEN || ws.seq >= seq || ws.pumping) continue
      if (raw && ws.seq === seq - 1 && ws.bufferedAmount < 512 * 1024) {
        ws.send(raw)
        ws.seq = seq
        ws.progress = Date.now()
      } else drain(ws)
    }
  }
  function local(event) {
    if (event.type === 'ball') return advance(event.seq, event)
    const raw = JSON.stringify(event)
    for (const ws of wss.clients) {
      if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 512 * 1024) ws.send(raw)
    }
  }
  function publish(event) {
    local(event)
    if (publisher?.isReady)
      publisher.publish(channel, JSON.stringify({ instance, event })).catch(() => {})
  }
  if (redisUrl) {
    import('redis')
      .then(async ({ createClient }) => {
        publisher = createClient({ url: redisUrl, disableOfflineQueue: true })
        subscriber = publisher.duplicate()
        for (const c of [publisher, subscriber]) c.on('error', () => {})
        await Promise.all([publisher.connect(), subscriber.connect()])
        await subscriber.subscribe(channel, (raw) => {
          const msg = JSON.parse(raw)
          if (msg.instance !== instance) {
            relayed++
            local(msg.event)
          }
        })
      })
      .catch(() => console.warn('Redis unavailable, using durable ball polling.'))
  }
  // Recover after missed pub/sub hints, even if the writer dies after commit.
  const repair = setInterval(() => advance(store.head()), 250)
  const pulse = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate()
      else {
        ws.alive = false
        ws.ping()
      }
    }
  }, 20000)
  server.on('upgrade', (req, socket, buf) => {
    socket.on('error', () => socket.destroy())
    try {
      const url = new URL(req.url, 'http://app')
      requireThat(
        url.pathname === '/ws' && url.searchParams.get('matchId') === 'demo',
        404,
        'Match not found.'
      )
      advance(store.head())
      const start = cursor(url, head)
      wss.handleUpgrade(req, socket, buf, (ws) => {
        ws.seq = start
        ws.alive = true
        ws.progress = Date.now()
        ws.on('pong', () => {
          ws.alive = true
        })
        ws.on('error', () => ws.terminate())
        ws.on('message', () => ws.close(1008, 'Read-only feed'))
        drain(ws)
      })
    } catch {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
    }
  })
  function close() {
    clearInterval(pulse)
    clearInterval(repair)
    wss.clients.forEach((ws) => ws.terminate())
    wss.close()
    for (const client of [subscriber, publisher]) if (client?.isOpen) client.destroy()
  }
  return {
    publish,
    close,
    status: () => ({ connected: !!subscriber?.isReady && !!publisher?.isReady, relayed }),
  }
}
