import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: { importScripts: ['push-sw.js'] },  // lock-screen alerts (027)
      includeAssets: ['favicon.png', 'apple-touch-icon.png'],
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
        // Opening a shortcut or link while ChipIn is already open reuses that window.
        launch_handler: { client_mode: ['navigate-existing', 'auto'] },
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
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
