import { requireThat } from './match-store.js'

export function subscriptions(store) {
  return function subscribe(sub, remove) {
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
}
