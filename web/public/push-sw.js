// Lock-screen alerts (027, 031) and shared receipts, pulled into the generated service worker by vite.config.ts (workbox.importScripts).
self.addEventListener('push', e => {
  const m = e.data ? e.data.json() : {}
  e.waitUntil(Promise.all([
    self.registration.showNotification(m.title || 'ChipIn', { body: m.body, tag: m.tag, icon: '/pwa-192.png', data: { url: m.url || '/' } }),
    // The number on the home-screen icon: unread notices (iPhone home-screen apps, installed Android apps).
    m.count != null && self.navigator.setAppBadge ? self.navigator.setAppBadge(m.count).catch(() => {}) : null,
  ]))
})

// Tap: bring ChipIn forward and let it move to that page itself (no reload), or open it there.
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const url = new URL(e.notification.data?.url || '/', self.location.origin)
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(([win]) =>
    win ? win.focus().then(w => w.postMessage({ go: url.pathname })) : self.clients.openWindow(url.href)))
})

// Android share sheet → ChipIn (manifest share_target): keep the photo, then open a new expense, which reads
// it once (takeSharedPhoto in ui.tsx) and scans it. Every other request goes on to Workbox's routes.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'POST' || new URL(e.request.url).pathname !== '/share-receipt') return
  e.respondWith((async () => {
    try {
      const file = (await e.request.formData()).get('receipt')
      if (file && typeof file !== 'string')
        await (await caches.open('share')).put('/shared-receipt', new Response(file, { headers: { 'content-type': file.type || 'image/jpeg' } }))
    } catch { return Response.redirect('/add', 303) } // an empty or odd share: just open Add expense
    return Response.redirect('/add?shared=1', 303)
  })())
})
