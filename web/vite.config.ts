import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    // iOS 26/27's Add to Home Screen sheet often fails to download the icon from its URL and shows a
    // plain letter instead, so the 180x180 icon is written into the page itself (adds ~21 KB of text).
    {
      name: 'inline-apple-touch-icon',
      transformIndexHtml: html => html.replace('href="/apple-touch-icon.png"',
        `href="data:image/png;base64,${readFileSync('public/apple-touch-icon.png').toString('base64')}"`),
    },
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer', // don't hold up the first paint (Lighthouse: ~300 ms)
      workbox: {
        importScripts: ['push-sw.js'],  // lock-screen alerts (027, 031) and shared receipts
        skipWaiting: true, clientsClaim: true, // a new version takes over at once (the plugin only sets these when injectRegister is 'auto')
        runtimeCaching: [
          // Offline copy of what you last saw: used only when the network fails, never just because it's slow
          // (a slow answer showing week-old balances could get a debt paid twice).
          // ponytail: URL-keyed, so App.tsx drops it whenever a different person signs in on this phone.
          {
            urlPattern: ({ url, request }) => request.method === 'GET' && url.pathname.startsWith('/rest/v1/'),
            handler: 'NetworkFirst',
            options: { cacheName: 'api', expiration: { maxEntries: 300, maxAgeSeconds: 7 * 86400 }, cacheableResponse: { statuses: [200] } },
          },
          // Profile photos (public bucket). A new photo gets a new URL (?v=), so a saved copy is never stale.
          {
            urlPattern: ({ url }) => url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/storage/v1/object/public/'),
            handler: 'CacheFirst', // <img crossOrigin> (ui.tsx Avatar): real 200s only, no opaque entries
            options: { cacheName: 'img', expiration: { maxEntries: 60, maxAgeSeconds: 30 * 86400 }, cacheableResponse: { statuses: [200] } },
          },
        ],
      },
      includeAssets: ['favicon.png', 'apple-touch-icon.png', 'coin.mp3'],
      manifest: {
        id: '/',
        name: 'ChipIn',
        short_name: 'ChipIn',
        description: 'Split bills with friends and roommates.',
        start_url: '/',
        scope: '/',
        lang: 'en-CA',
        display: 'standalone',
        orientation: 'portrait',
        categories: ['finance'],
        background_color: '#0c0c0c',
        theme_color: '#0c0c0c',
        // iOS 17.4+ takes the Home Screen icon from here (not the apple-touch-icon tag) and shows a plain
        // letter when nothing fits, so the 180x180 one is listed too, all marked 'any'.
        icons: [
          { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
          { src: '/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Android: share a receipt photo from Photos or Camera straight into a new expense (push-sw.js takes it).
        share_target: { action: '/share-receipt', method: 'POST', enctype: 'multipart/form-data', params: { files: [{ name: 'receipt', accept: ['image/*'] }] } },
        // Long-press the home-screen icon (Android, desktop).
        shortcuts: [
          { name: 'Add an expense', short_name: 'Add', url: '/add', icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Activity', url: '/activity', icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Groups', url: '/groups', icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }] },
        ],
      },
    }),
  ],
})
