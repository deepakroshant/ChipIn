// Lock-screen alerts (027), pulled into the generated service worker by vite.config.ts (workbox.importScripts).
self.addEventListener('push', e => {
  const m = e.data ? e.data.json() : {}
  e.waitUntil(self.registration.showNotification(m.title || 'ChipIn', { body: m.body, tag: m.tag, icon: '/pwa-192.png', data: { url: m.url || '/' } }))
})

// Tap: bring ChipIn forward on that page, or open it there.
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(([win]) =>
    win ? win.focus().then(w => w.navigate(url)) : self.clients.openWindow(url)))
})
