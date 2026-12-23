import { nextPrediction } from '../public/cricket.js'
import { clean, limiter } from './auth.js'
import { answer, moderate, abusive } from './ai.js'
import { requireThat } from './match-store.js'

export function cursor(url, defaultValue = 0) {
  const raw = url.searchParams.get('since') ?? String(defaultValue)
  requireThat(/^\d+$/.test(raw) && Number.isSafeInteger(+raw), 400, 'Invalid cursor.')
  return Number(raw)
}

export function routes({ store, accounts, live, play, push, auto, aiStatus, select }) {
  const loginLimit = limiter(40, 60000),
    askLimit = limiter(45, 60000),
    pushLimit = limiter(30, 60000)
  return async ({ req, ip, url, body, send, streamBalls }) => {
    const path = url.pathname
    const method = req.method
    const get = method === 'GET' || method === 'HEAD'
    const post = method === 'POST'
    if (get && path === '/api/health') {
      const last = store.last()
      requireThat(!auto || (last && Date.now() - last.createdAt < 10000), 503, 'Simulator stalled.')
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
    if (get && route === 'balls') return await streamBalls(cursor(url))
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
      const source = await moderate(text, select)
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
        const balls = store.through(data.atSeq)
        requireThat(balls.at(-1)?.seq === data.atSeq, 404, 'This delivery was not recorded.')
        return send(await answer(question, balls, select))
      }
      return send(await answer(question, store.history(), select))
    }
    if (post && route === 'simulate') {
      requireThat(accounts.user(req).role === 'admin', 403, 'Admin role required.')
      return send(play(true))
    }
    if ((post || method === 'DELETE') && route === 'push') {
      pushLimit(ip)
      return send(push.subscribe(await body(req), !post))
    }
    return send({ error: 'Not found.' }, 404)
  }
}
