const cacheName = 'krikbuzz-shell-v3'
const shell = [
  '/',
  '/index.html',
  '/style.css',
  '/app.js',
  '/view.js',
  '/dialogs.js',
  '/cricket.js',
  '/app.webmanifest',
  '/stadium.webp',
  '/logo.svg',
  '/icons.svg',
  '/ind.svg',
  '/aus.svg',
  '/target.svg',
  '/sans.woff2',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
]
self.addEventListener('install', (e) =>
  e.waitUntil(
    caches
      .open(cacheName)
      .then((c) => c.addAll(shell))
      .then(() => self.skipWaiting())
  )
)
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys())
        if (k.startsWith('krikbuzz-') && k !== cacheName) await caches.delete(k)
      await self.clients.claim()
    })()
  )
)
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || !shell.includes(url.pathname))
    return
  e.respondWith(
    (async () => {
      const c = await caches.open(cacheName)
      try {
        const res = await fetch(e.request)
        if (res.ok) await c.put(url.pathname, res.clone())
        return res
      } catch {
        return (await c.match(url.pathname)) || Response.error()
      }
    })()
  )
})
self.addEventListener('push', (e) => {
  const { title, body, seq } = e.data.json()
  e.waitUntil(
    self.registration.showNotification(title, { body, icon: '/icon-192.png', tag: 'wicket-' + seq })
  )
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.openWindow('/'))
})
