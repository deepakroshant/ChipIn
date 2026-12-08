// Lock-screen alerts (027, 031), pulled into the generated service worker by vite.config.ts (workbox.importScripts).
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
