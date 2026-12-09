import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

// Dev-only demo data: open http://localhost:5173/?mock (stays on until the tab closes).
if (import.meta.env.DEV && (location.search.includes('mock') || sessionStorage.getItem('mock'))) {
  sessionStorage.setItem('mock', '1')
  const { installDevMock } = await import('./devMock')
  installDevMock(import.meta.env.VITE_SUPABASE_URL)
}

// iPhone ignores "no zoom" in the viewport tag for pinches; this stops them (like a native app).
// iPhone Safari only shows :active (the press-down shrink) when the page listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true })
for (const g of ['gesturestart', 'gesturechange']) document.addEventListener(g, e => e.preventDefault(), { passive: false })

// Import after the mock (if any) so the Supabase client picks up the patched fetch.
const { default: App } = await import('./App.tsx')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
