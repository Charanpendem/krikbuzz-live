import { buildPushHTTPRequest } from '@pushforge/builder'
import { subscriptions } from '../server/subscription.js'
import { Buffer } from 'node:buffer'

export async function notifications(store, contact) {
  let keys = JSON.parse(store.one("SELECT value FROM settings WHERE name='vapid'")?.value ?? 'null')
  if (!keys) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])
    keys = {
      privateJWK: await crypto.subtle.exportKey('jwk', pair.privateKey),
      publicKey: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString(
        'base64url'
      ),
    }
    store.run("INSERT INTO settings VALUES('vapid',?)", JSON.stringify(keys))
  }
  async function notify(b) {
    const payload = {
      title: 'Wicket! ' + b.team + ' ' + b.score.runs + '/' + b.score.wickets,
      body: b.bowler + ' bowls ' + b.batter + ' at ' + b.score.overs + ' overs.',
      seq: b.seq,
    }
    const rows = store.all('SELECT * FROM push ORDER BY rowid')
    for (let i = 0; i < rows.length; i += 4) {
      await Promise.allSettled(
        rows.slice(i, i + 4).map(async (row) => {
          const { endpoint, headers, body } = await buildPushHTTPRequest({
            privateJWK: keys.privateJWK,
            subscription: JSON.parse(row.payload),
            message: { payload, adminContact: contact, options: { ttl: 60, urgency: 'high' } },
          })
          const res = await fetch(endpoint, {
            method: 'POST',
            headers,
            body,
            redirect: 'manual',
            signal: AbortSignal.timeout(3600),
          })
          if ([404, 410].includes(res.status))
            store.run('DELETE FROM push WHERE endpoint=?', endpoint)
          await res.body?.cancel()
        })
      )
    }
  }
  return { key: keys.publicKey, subscribe: subscriptions(store), notify }
}
