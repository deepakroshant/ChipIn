import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import { VitePWA, type ManifestOptions } from 'vite-plugin-pwa'

// iOS 26/27's Add to Home Screen sheet often fails to download icons by URL and shows a plain letter
// instead, so the home-screen icons are written into the page and the manifest themselves.
const png = (f: string) => `data:image/png;base64,${readFileSync(`public/${f}`).toString('base64')}`

// The app manifest. Android gets it with linked icons instead (android-manifest below).
const manifest: Partial<ManifestOptions> = {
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
  // iOS 17.4+ reads the Home Screen icon from here before the apple-touch-icon tag (see png() above).
  icons: [
    { src: png('apple-touch-icon.png'), sizes: '180x180', type: 'image/png', purpose: 'any' },
    { src: png('pwa-192.png'), sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: png('pwa-512.png'), sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: png('pwa-maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
  // Android: share a receipt photo from Photos or Camera straight into a new expense (push-sw.js takes it).
  share_target: { action: '/share-receipt', method: 'POST', enctype: 'multipart/form-data', params: { files: [{ name: 'receipt', accept: ['image/*'] }] } },
  // Long-press the home-screen icon (Android, desktop).
  shortcuts: [
    { name: 'Add an expense', short_name: 'Add', url: '/add', icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }] },
    { name: 'Activity', url: '/activity', icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }] },
    { name: 'Groups', url: '/groups', icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }] },
  ],
}

export default defineConfig({
  plugins: [
    react(),
    { name: 'inline-apple-touch-icon', transformIndexHtml: html => html.replace('href="/apple-touch-icon.png"', `href="${png('apple-touch-icon.png')}"`) },
    // Android builds the installed app on Google's servers, which fetch the icons by address: embedded ones
    // left "Install" spinning forever (2026-12-09). So Android gets the same manifest with linked icons.
    {
      name: 'android-manifest',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'manifest-android.webmanifest', source: JSON.stringify({ ...manifest, icons: [
          { src: '/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ] }) })
      },
      transformIndexHtml: html => html.replace('</body>',
        `<script>if(/Android/i.test(navigator.userAgent)){var m=document.querySelector('link[rel=manifest]');if(m)m.href='/manifest-android.webmanifest'}</script></body>`),
    },
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer', // don't hold up the first paint (Lighthouse: ~300 ms)
      workbox: {
        importScripts: ['push-sw.js'],  // lock-screen alerts (027, 031) and shared receipts
        skipWaiting: true, clientsClaim: true, // a new version takes over at once (the plugin only sets these when injectRegister is 'auto')
        // Pages come from the network when online, so a phone never adds or shows an old version after a deploy;
        // the saved copy is the offline fallback. ponytail: a route never opened before won't load offline.
        navigateFallback: null,
        runtimeCaching: [
          { urlPattern: ({ request }) => request.mode === 'navigate', handler: 'NetworkFirst', options: { cacheName: 'pages', networkTimeoutSeconds: 4 } },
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
      includeAssets: ['favicon.png', 'apple-touch-icon.png', 'pwa-192.png', 'pwa-512.png', 'pwa-maskable-512.png', 'coin.mp3'],
      includeManifestIcons: false, // they're embedded in the manifest (png() above)
      manifest,
    }),
  ],
})

