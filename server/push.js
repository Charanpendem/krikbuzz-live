import * as webpush from 'web-push'
import { requireThat } from './store.js'

export function pushService(store) {
  const raw = process.env.PUSH_CONTACT?.trim() || ''
  const contact = raw.includes('@') && !raw.startsWith('mailto:') ? 'mailto:' + raw : raw
  if (!contact)
    return {
      key: null,
      notify: async () => {},
      subscribe: () => requireThat(false, 503, 'Push disabled.'),
    }
  const keys = store.atomic(() => {
    const saved = store.one("SELECT value FROM settings WHERE name='vapid'")
    if (saved) return JSON.parse(saved.value)
    const pair = webpush.generateVAPIDKeys()
    store.run("INSERT INTO settings VALUES('vapid',?)", JSON.stringify(pair))
    return pair
  })
  try {
    webpush.setVapidDetails(contact, keys.publicKey, keys.privateKey)
  } catch {
    console.warn('Check PUSH_CONTACT. Background push is disabled.')
    return {
      key: null,
      notify: async () => {},
      subscribe: () => requireThat(false, 503, 'Push disabled.'),
    }
  }
  function subscribe(sub, remove) {
    let url
    try {
      url = new URL(sub.endpoint)
    } catch {}
    requireThat(
      url &&
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        url.href.length < 2048 &&
        /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(
          url.hostname
        ),
      400,
      'Unknown push service.'
    )
    if (remove) store.run('DELETE FROM push WHERE endpoint=?', url.href)
    else {
      requireThat(
        /^[\w-]{87}$/.test(sub.keys?.p256dh ?? '') && /^[\w-]{22}$/.test(sub.keys?.auth ?? ''),
        400,
        'Invalid push keys.'
      )
      const value = { endpoint: url.href, keys: sub.keys }
      store.run('INSERT OR REPLACE INTO push VALUES(?,?)', url.href, JSON.stringify(value))
    }
    return { ok: true }
  }
  async function notify(b) {
    const payload = JSON.stringify({
      title: 'Wicket! ' + b.team + ' ' + b.score.runs + '/' + b.score.wickets,
      body: b.bowler + ' bowls ' + b.batter + ' at ' + b.score.overs + ' overs.',
      seq: b.seq,
    })
    const rows = store.all('SELECT * FROM push')
    for (let i = 0; i < rows.length; i += 8) {
      await Promise.all(
        rows.slice(i, i + 8).map(async (row) => {
          try {
            await webpush.sendNotification(JSON.parse(row.payload), payload, {
              TTL: 60,
              timeout: 5000,
            })
          } catch (e) {
            if ([404, 410].includes(e.statusCode))
              store.run('DELETE FROM push WHERE endpoint=?', row.endpoint)
          }
        })
      )
    }
  }
  return { key: keys.publicKey, notify, subscribe }
}
