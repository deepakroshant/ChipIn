import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { formatCAD, fromCents, toCents, whenAt, type Cents } from './money'
import { api, displayName, supabase, toCentsN, type AppUser, type Notice, type Settlement } from './supabase'

// ponytail: 20-line router; swap for react-router if routes grow past a handful
type Nav = 'forward' | 'back' | 'tab'
let nav: Nav = 'back' // go() = forward (or tab); browser/back() popstate = back
export function go(to: string, replace = false, kind: Nav = 'forward') {
  nav = kind
  history[replace ? 'replaceState' : 'pushState'](null, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}
export function useLocation() {
  const [loc, setLoc] = useState({ path: location.pathname, search: location.search })
  useEffect(() => {
    const on = () => {
      const update = () => flushSync(() => setLoc({ path: location.pathname, search: location.search }))
      document.documentElement.dataset.nav = nav
      nav = 'back'
      // Native-feeling slide between screens where the browser supports it (Safari 18+, Chrome 111+).
      if (document.startViewTransition) document.startViewTransition(update); else update()
    }
    addEventListener('popstate', on)
    return () => removeEventListener('popstate', on)
  }, [])
  return loc
}
const CAT_EMOJI: Record<string, string> = { Food: '🍔', Travel: '✈️', Rent: '🏠', Fun: '🎉', Utilities: '💡', Other: '📦' }
export const CATEGORIES = Object.keys(CAT_EMOJI)
export const catEmoji = (c: string) => CAT_EMOJI[c] ?? '📦'

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
/** "3 days ago", "just now" */
export function ago(iso: string) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000
  for (const [unit, n] of [['year', 31536e3], ['month', 2592e3], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]] as const)
    if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), unit)
  return 'just now'
}

export const back = (fallback = '/') => (history.length > 1 ? history.back() : go(fallback, true))

// A tapped lock-screen alert while ChipIn is open: the service worker (push-sw.js) says where to go.
navigator.serviceWorker?.addEventListener('message', e => typeof e.data?.go === 'string' && go(e.data.go))

export const NOTICE_ICON: Record<string, string> = {
  expense_added: '🧾', expense_edited: '✏️', expense_deleted: '🗑️', comment: '💬', payment: '💸',
  payment_deleted: '↩️', group_deleted: '🗑️', member_added: '👋', member_joined: '👋',
}
/** Where a notice opens: expense notices the expense, group ones the group, the rest the person who did it.
 *  (The push function's urlFor is the same rule.) */
export const noticeUrl = (n: Pick<Notice, 'type' | 'reference_id' | 'actor_id'>) =>
  n.reference_id ? `/${n.type.startsWith('member_') ? 'g' : 'e'}/${n.reference_id}` : n.actor_id ? `/p/${n.actor_id}` : null

/** A tiny tap you can feel. Android only: iPhone Safari doesn't let websites vibrate. */
export const buzz = () => navigator.vibrate?.(12)

/** The coin sound (public/coin.mp3, "Coin Drop" by Universfield, Pixabay licence) when money moves.
 *  iPhone only allows sound after a tap, so the player starts on the first tap. Off in Profile → Preferences. */
let audio: AudioContext | undefined
let coinSound: Promise<AudioBuffer> | undefined
addEventListener('pointerdown', () => {
  audio = new AudioContext()
  coinSound = fetch(new URL('/coin.mp3', location.href)).then(r => r.arrayBuffer()).then(b => audio!.decodeAudioData(b))
}, { once: true })
export async function coin() {
  if (!audio || localStorage.getItem('sound') === 'off') return
  try {
    await audio.resume()
    const s = audio.createBufferSource(); s.buffer = await coinSound!; s.connect(audio.destination); s.start()
  } catch { /* no sound is fine */ }
}

type Toast = { id: number; text: string; icon?: string; url?: string | null; out?: boolean }
let toastId = 0
/** A short pop-up at the top: "Payment recorded", or a new notice while ChipIn is open. Tap opens `url`. */
/** Send a guest I added outside groups their one-use link (035): whoever opens it takes their place. */
export async function shareGuestLink(u: AppUser) {
  try {
    const url = `${location.origin}/claim/${await api.guestLink(u.id)}`
    const text = `I added you to ChipIn as ${displayName(u)}. Open this to see what we split and make it yours.`
    if (navigator.share) await navigator.share({ title: `ChipIn link for ${displayName(u)}`, text, url })
    else { await navigator.clipboard.writeText(`${text} ${url}`); toast(`Link for ${displayName(u)} copied · works once, for 30 days`, { icon: '🔗' }) }
  } catch (err) { if ((err as Error).name !== 'AbortError') toast((err as Error).message, { icon: '⚠️' }) }
}

export function toast(text: string, opts: { icon?: string; url?: string | null; money?: boolean } = {}) {
  dispatchEvent(new CustomEvent('chipin:toast', { detail: { id: ++toastId, text, ...opts } }))
  buzz()
  if (opts.money) coin()
}
export function Toasts() {
  const [list, setList] = useState<Toast[]>([])
  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail
      setList(l => [...l.slice(-2), t])
      setTimeout(() => setList(l => l.map(x => (x.id === t.id ? { ...x, out: true } : x))), 3700)
      setTimeout(() => setList(l => l.filter(x => x.id !== t.id)), 4000)
    }
    addEventListener('chipin:toast', on)
    return () => removeEventListener('chipin:toast', on)
  }, [])
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map(t => (
        <button key={t.id} className={`toast${t.out ? ' out' : ''}`} onClick={() => { setList(l => l.filter(x => x.id !== t.id)); if (t.url) go(t.url) }}>
          {t.icon && <span aria-hidden>{t.icon}</span>}<span>{t.text}</span>
        </button>
      ))}
    </div>
  )
}

/** Grey shapes that shimmer where a screen's content will land. */
export function Skeleton({ rows = 4, hero = true }: { rows?: number; hero?: boolean }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {hero && <i className="sk sk-hero" />}
      <div className="sk-list">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="sk-row"><i className="sk sk-dot" /><span><i className="sk sk-line" /><i className="sk sk-line short" /></span></div>
        ))}
      </div>
    </div>
  )
}

/** A load that failed with nothing saved to show: say so, and offer another go. */
export function Oops({ error, retry }: { error: string; retry: () => void }) {
  const offline = !navigator.onLine || /fetch|network|load failed/i.test(error)
  return (
    <div className="empty" role="alert">
      <span style={{ fontSize: 36 }}>{offline ? '📡' : '😕'}</span>
      <strong>{offline ? "You're offline" : "Couldn't load this"}</strong>
      <span className="muted small">{offline ? 'No connection. Check your internet and try again.' : error}</span>
      <button className="btn small" onClick={retry}>Try again</button>
    </div>
  )
}

/** Pull down at the top of any screen to reload it. Not inside sheets or while scrolled. */
export function PullToRefresh() {
  const [pull, setPull] = useState(0)  // px dragged, 0 = hidden
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let y0: number | null = null, d = 0
    const start = (e: TouchEvent) => {
      y0 = scrollY <= 0 && !(e.target as Element).closest('.sheet, input, textarea, select') ? e.touches[0].clientY : null
    }
    const move = (e: TouchEvent) => { if (y0 === null) return; d = Math.max(0, e.touches[0].clientY - y0); setPull(Math.min(d, 110)) }
    const end = () => {
      if (y0 !== null && d > 70) { setBusy(true); refresh(); setTimeout(() => { setBusy(false); setPull(0) }, 700) } else setPull(0)
      y0 = null; d = 0
    }
    addEventListener('touchstart', start, { passive: true }); addEventListener('touchmove', move, { passive: true }); addEventListener('touchend', end); addEventListener('touchcancel', end)
    return () => { removeEventListener('touchstart', start); removeEventListener('touchmove', move); removeEventListener('touchend', end); removeEventListener('touchcancel', end) }
  }, [])
  if (!pull && !busy) return null
  return <div className={`ptr${busy ? ' busy' : ''}`} role="status" aria-label={busy ? 'Refreshing' : 'Pull to refresh'}
    style={{ '--p': Math.min(pull / 70, 1) } as React.CSSProperties}>↻</div>
}

/** A pill just above the tab bar while there's no connection. Screens keep showing what was saved (service worker). */
export function OfflineBar() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => { setOnline(navigator.onLine); if (navigator.onLine) refresh() }
    addEventListener('online', on); addEventListener('offline', on)
    return () => { removeEventListener('online', on); removeEventListener('offline', on) }
  }, [])
  return online ? null : <div className="offline" role="status">📡 Offline · showing what was saved</div>
}

// [name, opens the app, website]. The app addresses come from each bank's own apple-app-site-association file
// (checked 2026-12-09): tapping one opens the bank's app when it's installed, its website when not. Only
// Scotiabank uses an app scheme (confirmed on an iPhone); a wrong scheme makes Safari show an error, so banks
// with no published app address just open their website.
export const BANKS = [
  ['TD', 'https://www.td.com/ul/mb/home', 'https://www.td.com/ca/en/personal-banking'],
  ['RBC', 'https://www.rbcroyalbank.com/ways-to-bank/online-banking/', 'https://www.rbcroyalbank.com/ways-to-bank/online-banking/'],
  ['Scotiabank', 'scotiabank://', 'https://www.scotiabank.com/ca/en/personal.html'],
  ['BMO', 'https://www1.bmo.com/launch-app', 'https://www.bmo.com/en-ca/main/personal/online-banking/'],
  ['CIBC', 'https://www.cibconline.cibc.com/ebm-resources/online-banking/client/index.html', 'https://www.cibc.com/en/personal-banking/ways-to-bank/online-banking.html'],
  ['Tangerine', 'https://www.tangerine.ca/applink', 'https://www.tangerine.ca/en/'],
  ['EQ Bank', 'https://www.eqbank.ca/', 'https://www.eqbank.ca/'],
  ['Wealthsimple', 'https://app.wealthsimple.com/74rd/', 'https://www.wealthsimple.com/en-ca'],
] as const

/** A real link to my bank's app (web app links only open the app from a real tap, not from a script).
 *  Tapping copies their Interac contact first, to paste in the app, and remembers the bank. */
export function BankLink({ name, contact, className, children }: { name: string; contact?: string; className?: string; children?: ReactNode }) {
  const b = BANKS.find(x => x[0] === name); if (!b) return null
  const scheme = !b[1].startsWith('https:')
  return (
    <a className={className} href={b[1]} target={scheme ? undefined : '_blank'} rel="noreferrer" onClick={() => {
      localStorage.setItem('bank', name)
      if (contact) navigator.clipboard?.writeText(contact).then(() => toast(`Copied ${contact} · paste it in ${name}`, { icon: '📋' }), () => {})
    }}>{children ?? name}</a>
  )
}

/** Copy a value with a toast; for the Interac email and amount. */
export function copy(text: string, what: string) {
  navigator.clipboard?.writeText(text).then(() => toast(`Copied ${what}`, { icon: '📋' }), () => toast("Couldn't copy. Long-press to copy instead.", { icon: '⚠️' }))
}

/** Something changed (a notice arrived, a payment was deleted): every loaded screen fetches again. */
let refreshTimer = 0
export const refresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => dispatchEvent(new Event('chipin:refresh')), 300) } // a burst of notices: one refetch

/** Load data with loading + error state; `reload` re-runs it. Also re-runs on refresh() and when the app
 *  comes back to the front. A failed re-run keeps what's on screen; errors show only when there's nothing yet. */
// What each screen last loaded, so going back to it shows that at once while the fresh copy loads.
// ponytail: keyed by the loader's source + deps, in memory only; cleared when someone else signs in.
const loaded = new Map<string, unknown>()
export const clearLoaded = () => loaded.clear()
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const key = fn.toString() + JSON.stringify(deps)
  const [state, setState] = useState<{ data?: T; error?: string; n: number }>(() => ({ n: 0, data: loaded.get(key) as T | undefined }))
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && setState(s => ({ ...s, n: s.n + 1 }))
    addEventListener('chipin:refresh', again)
    document.addEventListener('visibilitychange', again)
    return () => { removeEventListener('chipin:refresh', again); document.removeEventListener('visibilitychange', again) }
  }, [])
  useEffect(() => {
    let live = true
    fn().then(data => { loaded.set(key, data); if (live) setState(s => ({ ...s, data, error: undefined })) })
      .catch((e: Error) => live && setState(s => (s.data === undefined ? { ...s, error: e.message } : s)))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, state.n])
  return { ...state, reload: () => setState(s => ({ ...s, n: s.n + 1 })) }
}

/** Animate a cents value from its last value to `target` (ease-out), for the big balance numbers. */
export function useCountUp(target: Cents, ms = 700) {
  const [value, setValue] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    const start = from.current, t0 = performance.now()
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    const tick = (t: number) => {
      const k = still ? 1 : Math.min(1, (t - t0) / ms)
      const v = Math.round(start + (target - start) * (1 - (1 - k) ** 3))
      from.current = v
      setValue(v)
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return value
}

/** Someone's photo, or their initials on violet (the people colour) when there's none or it won't load. */
export function Avatar({ user, size = 40 }: { user?: AppUser; size?: number }) {
  const [broken, setBroken] = useState(false)
  if (user?.avatar_url && !broken)
    return <img className="avatar" src={user.avatar_url} alt="" crossOrigin="anonymous" width={size} height={size} loading="lazy" onError={() => setBroken(true)} />
  const initials = displayName(user).split(/\s+/).map(w => Array.from(w)[0] ?? '').join('').slice(0, 2).toUpperCase()
  return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>{initials}</span>
}

/** "+ = owed to you" amount with words, Splitwise-style. */
export function Balance({ cents, zero = 'settled up' }: { cents: Cents; zero?: string }) {
  if (cents === 0) return <span className="muted small">{zero}</span>
  return (
    <span className={`num ${cents > 0 ? 'pos' : 'neg'}`}>
      <span className="small">{cents > 0 ? 'owes you' : 'you owe'}</span>
      <strong>{formatCAD(Math.abs(cents))}</strong>
    </span>
  )
}

/** Bottom sheet on the native <dialog>: Esc, focus trapping and screen-reader modal come from the browser. */
export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className="sheet" onClose={onClose} onClick={e => e.target === ref.current && onClose()}>
      <div className="sheet-body">{children}</div>
    </dialog>
  )
}

/** A photo shared into ChipIn from another app (Android share sheet → push-sw.js). Read once. */
export async function takeSharedPhoto() {
  const c = await caches.open('share')
  const r = await c.match('/shared-receipt')
  if (!r) return null
  await c.delete('/shared-receipt')
  const b = await r.blob()
  return new File([b], 'receipt.jpg', { type: b.type || 'image/jpeg' })
}

/** Phone photo → small JPEG (base64): fast to upload, under the receipt function's and bucket's limits. */
export async function toJpegBase64(file: File, max = 1600) {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) })
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.8).split(',')[1]
}

type InstallEvent = Event & { prompt: () => Promise<void> }
// Chrome, Edge and Android fire this once, early: keep it for our own Install button.
let installEvent: InstallEvent | null = null
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e as InstallEvent; dispatchEvent(new Event('chipin:install')) })
// Chrome stops offering the prompt once it's installed: remember, so the steps aren't shown again in a tab.
addEventListener('appinstalled', () => { localStorage.setItem('installed', '1'); installEvent = null; dispatchEvent(new Event('chipin:install')) })
// iPadOS Safari says "Macintosh"; touch points tell it from a Mac.
const UA = navigator.userAgent
export const platform = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(UA) ? 'android' : 'other'
type How = 'ios' | 'android'

/** "Install app": the browser's own prompt where there is one (Chrome on Android, desktop), otherwise
 *  `how` says which steps to show: iPhone never has a prompt, and on Android it may be used up or missing. */
export function useInstall() {
  const [, bump] = useState(0)
  useEffect(() => {
    const on = () => bump(n => n + 1)
    addEventListener('chipin:install', on)
    return () => removeEventListener('chipin:install', on)
  }, [])
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  const how: How | null = installEvent || platform === 'other' ? null : platform
  return {
    show: !standalone && !localStorage.getItem('installed') && (!!installEvent || !!how),
    how,
    prompt: async () => { if (installEvent) { await installEvent.prompt(); installEvent = null; bump(n => n + 1) } },
  }
}

export function InstallSheet({ how, onClose }: { how: How; onClose: () => void }) {
  return (
    <Sheet onClose={onClose}>
      <h2 style={{ margin: '0 0 6px' }}>📲 Add ChipIn to your home screen</h2>
      <ol className="steps">
        {how === 'ios' ? <>
          <li>Tap <b>Share</b> (the square with an arrow pointing up).</li>
          <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
          <li>Tap <b>Add</b>. ChipIn now opens full screen, like an app.</li>
        </> : <>
          <li>In Chrome, tap <b>⋮</b> at the top right.</li>
          <li>Tap <b>Install app</b> (or <b>Add to home screen</b>), not <b>Create shortcut</b>.</li>
          <li>Tap <b>Install</b> and give it up to a minute. ChipIn then sits with your other apps and opens full screen.</li>
          <li>Not on your home screen? Swipe up to your apps and drag ChipIn out.</li>
        </>}
      </ol>
      <button className="btn block" onClick={onClose}>Got it</button>
    </Sheet>
  )
}

/** "Hide balances" from Profile: amounts show as dots on Home. */
export const balancesHidden = () => localStorage.getItem('hideBalances') === '1'

/** Chip, the ChipIn mascot (port of ChipMascotView.swift): mood follows your balance. Tap to bounce. */
export function Mascot({ cents, size = 64, explain }: { cents: Cents; size?: number; explain?: boolean }) {
  const id = useId()
  const [bounce, setBounce] = useState(false)
  const mood = cents > 5000 ? 'happy' : cents < -5000 ? 'stressed' : 'neutral'
  const c = mood === 'happy' ? '#FFBF3C' : mood === 'stressed' ? '#FF4D6D' : '#FF7A1A'
  const ink = 'rgb(0 0 0 / .75)'
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={`Chip looks ${mood}`}
      className={`mascot${bounce ? ' bounce' : ''}`} style={{ '--glow': c } as React.CSSProperties}
      onClick={() => {
        setBounce(true)
        if (!explain) return
        const why = mood === 'stressed' ? `You owe ${formatCAD(-cents)} overall, so Chip is stressed`
          : mood === 'happy' ? `You're owed ${formatCAD(cents)} overall, so Chip is happy` : 'Within $50 either way, so Chip is calm'
        toast(`${why}. Owe over $50: stressed · within $50: calm · owed over $50: happy.`, { icon: '🟠' })
      }} onAnimationEnd={e => e.animationName === 'bounce' && setBounce(false)}>
      <defs>
        <radialGradient id={`${id}b`} cx=".35" cy=".28" r=".75">
          <stop offset="0" stopColor={c} stopOpacity=".95" /><stop offset=".55" stopColor={c} /><stop offset="1" stopColor={c} stopOpacity=".65" />
        </radialGradient>
        <radialGradient id={`${id}s`} cx=".3" cy=".22" r=".4">
          <stop offset="0" stopColor="#fff" stopOpacity=".45" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${id}c`}><circle cx="50" cy="50" r="48" /></clipPath>
      </defs>
      <g clipPath={`url(#${id}c)`}>
        <circle cx="50" cy="50" r="48" fill={`url(#${id}b)`} />
        <circle cx="50" cy="50" r="48" fill={`url(#${id}s)`} />
        {mood === 'happy' && <g fill="#FF5FA0" fillOpacity=".28"><ellipse cx="31" cy="64" rx="9" ry="7" /><ellipse cx="69" cy="64" rx="9" ry="7" /></g>}
        {mood === 'happy'
          ? <g fill="none" stroke={ink} strokeWidth="3.6" strokeLinecap="round"><path d="M29 48q5-7 10 0" /><path d="M61 48q5-7 10 0" /></g>
          : mood === 'stressed'
            ? <g fill={ink}><ellipse cx="34" cy="44" rx="6.5" ry="5" /><ellipse cx="66" cy="44" rx="6.5" ry="5" /></g>
            : <g fill={ink}><circle cx="34" cy="46" r="5" /><circle cx="66" cy="46" r="5" /></g>}
        <path fill="none" stroke={ink} strokeLinecap="round" strokeWidth={mood === 'neutral' ? 3.2 : 4.2}
          d={mood === 'happy' ? 'M34 58q16 18 32 0' : mood === 'stressed' ? 'M36 74q14-12 28 0' : 'M40 63q10 7 20 0'} />
        <circle cx="78" cy="76" r="11" fill="rgb(0 0 0 / .25)" />
        <text x="78" y="80.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="rgb(255 255 255 / .75)">¢</text>
      </g>
    </svg>
  )
}

const ICONS: Record<string, ReactNode> = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  bell: <path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" />,
  groups: <><circle cx="9" cy="8" r="3.5" /><circle cx="17" cy="9" r="2.5" /><path d="M2.5 20c.5-4 3.2-6 6.5-6s6 2 6.5 6zM16 14c3 0 5 1.6 5.5 5" /></>,
  chart: <path d="M4 20V11M10 20V5M16 20v-7M21 20H3" />,
}
const TABS = [['/', 'Home', 'home'], ['/activity', 'Activity', 'bell'], ['/groups', 'Groups', 'groups'], ['/insights', 'Insights', 'chart']] as const

/** iOS-style bottom tab bar with the raised + in the middle (port of CITabBar in ContentView.swift).
 *  An orange dot on Activity (and the home-screen icon badge) while there are unread notices. */
export function TabBar({ path }: { path: string }) {
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    const check = () => api.unread().then(n => {
      setUnread(n)
      if ('setAppBadge' in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {})
    }, () => {})
    check()
    for (const ev of ['chipin:refresh', 'chipin:badge']) addEventListener(ev, check)
    document.addEventListener('visibilitychange', check)
    return () => {
      for (const ev of ['chipin:refresh', 'chipin:badge']) removeEventListener(ev, check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  const tab = ([to, label, icon]: (typeof TABS)[number]) => (
    <button key={to} className="tab" aria-current={path === to ? 'page' : undefined} onClick={() => path !== to && go(to, true, 'tab')}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill={path === to ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden>{ICONS[icon]}</svg>
      <span>{label}</span>
      {to === '/activity' && unread > 0 && <i className="tab-dot" aria-label={`${unread} new`} />}
    </button>
  )
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.slice(0, 2).map(tab)}
      <button className="tab-fab" aria-label="Add expense" onClick={() => go('/add')}>+</button>
      {TABS.slice(2).map(tab)}
    </nav>
  )
}

/** Where a payment counted: its group's name, or outside groups (024 spreads those over group debts). */
export const groupLabel = (s: Settlement, names: Record<string, string>) =>
  s.group_id ? names[s.group_id] ?? 'A group' : 'Outside groups'

/** A payment in any list: who paid whom, where, when. Tap to see or delete it. */
export function PaymentRow({ me, s, who, group, onOpen, style }: {
  me: string; s: Settlement; who: (id: string) => string; group: string; onOpen: () => void; style?: React.CSSProperties
}) {
  return (
    <li style={style}>
      <button className="row" onClick={onOpen}>
        <span className="emoji">💸</span>
        <span className="main">
          <span className="title">{who(s.from_user_id)} paid {s.to_user_id === me ? 'you' : who(s.to_user_id)}</span>
          <span className="sub">{group} · <i className="when">{whenAt(s.settled_at)}</i></span>
        </span>
        <span className="end num pos"><strong>{formatCAD(toCentsN(s.amount))}</strong></span>
      </button>
    </li>
  )
}

/** One recorded payment. Either person can delete it if it was a mistake (delete_settlement, 024). */
export function PaymentSheet({ me, s, who, group, onClose, onDone }: {
  me: string; s: Settlement; who: (id: string) => string; group: string; onClose: () => void; onDone: () => void
}) {
  const [ask, setAsk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function remove() {
    setBusy(true); setError('')
    try { await api.deleteSettlement(s.id); toast('Payment deleted', { icon: '↩️' }); onDone() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Sheet onClose={onClose}>
      <h2 style={{ margin: '0 0 6px' }}>{ask ? 'Delete this payment?' : `💸 ${formatCAD(toCentsN(s.amount))}`}</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        {ask ? "Balances go back to how they were before this payment. This can't be undone." : <>
          {who(s.from_user_id)} paid {s.to_user_id === me ? 'you' : who(s.to_user_id)}<br />
          {new Date(s.settled_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })} · {group}</>}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="stack">
        {ask ? <>
          <button className="btn block danger-fill" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Delete payment'}</button>
          <button className="btn ghost block" onClick={() => setAsk(false)}>Cancel</button>
        </> : <button className="btn ghost block danger" onClick={() => setAsk(true)}>🗑 Delete payment</button>}
      </div>
    </Sheet>
  )
}

/** New password, typed twice. Used by the reset-link screen and Profile → Password. */
export function PasswordForm({ cta, onDone }: { cta: string; onDone: () => void }) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (a !== b) return setError("The two passwords don't match.")
    setBusy(true); setError('')
    const { error } = await supabase.auth.updateUser({ password: a })
    setBusy(false)
    if (error) return setError(error.message)
    setA(''); setB(''); onDone()
  }
  const box = (value: string, set: (v: string) => void, label: string) => (
    <input className="input" type="password" required minLength={6} autoComplete="new-password" placeholder={label} aria-label={label}
      value={value} onChange={e => { set(e.target.value); setError('') }} />
  )
  return (
    <form className="stack" onSubmit={save}>
      {box(a, setA, 'New password (6+ characters)')}
      {box(b, setB, 'Type it again')}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn block" disabled={busy}>{busy ? 'Saving…' : cta}</button>
    </form>
  )
}

/** Record a payment between two people; payer can also open a pre-filled Interac email. */
export function SettleSheet({ me, from, to, cents, groupId, onClose, onDone }: {
  me: string; from?: AppUser; to?: AppUser; cents: Cents; groupId?: string; onClose: () => void; onDone: () => void
}) {
  const [amount, setAmount] = useState(fromCents(cents))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const value = toCents(amount)
  const iPay = from?.id === me
  const interacTo = to?.interac_contact || (to?.email?.endsWith('.invalid') ? undefined : to?.email) // not a guest's or deleted user's stand-in
  const [bank, setBank] = useState(() => localStorage.getItem('bank') ?? '')
  const [pickBank, setPickBank] = useState(false)
  const mailto = iPay && interacTo && value
    ? `mailto:${interacTo}?subject=${encodeURIComponent(`Interac e-Transfer: ${formatCAD(value)}`)}&body=${encodeURIComponent(
      `Hi ${displayName(to)},\n\nI'm sending ${formatCAD(value)} by Interac e-Transfer to settle up on ChipIn.\n`)}`
    : undefined

  async function record() {
    if (!from || !to || !value) return
    setBusy(true); setError('')
    try { await api.settle(from.id, to.id, value, groupId); toast(`${formatCAD(value)} payment recorded`, { icon: '💸', money: true }); onDone() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Sheet onClose={onClose}>
      <h2 style={{ margin: '0 0 4px' }}>Settle up</h2>
      <p className="muted" style={{ marginTop: 0 }}>{iPay ? 'You pay' : `${displayName(from)} pays`} {to?.id === me ? 'you' : displayName(to)}</p>
      <label className="field"><span>Amount (CAD)</span>
        <input className="input num" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      {iPay && !!value && <>
        <p className="muted small" style={{ margin: '4px 0 8px' }}>
          {interacTo ? <>Send <b style={{ color: 'var(--text)' }}>{formatCAD(value)}</b> by Interac to <b style={{ color: 'var(--text)' }}>{interacTo}</b>, then record it below.</> : <>{displayName(to)} hasn't added an Interac email. Ask them for it.</>}
        </p>
        <div className="pills" style={{ marginBottom: 8 }}>
          {interacTo && <button type="button" onClick={() => copy(interacTo, interacTo)}>📋 Copy email</button>}
          <button type="button" onClick={() => copy(fromCents(value), formatCAD(value))}>📋 Copy amount</button>
        </div>
        {bank && !pickBank
          ? <div className="stack" style={{ marginBottom: 8 }}>
              <BankLink name={bank} contact={interacTo} className="btn block">🏦 Pay {formatCAD(value)} in {bank}</BankLink>
              <button className="link-btn" onClick={() => setPickBank(true)}>Use a different bank</button>
            </div>
          : <div className="bank-grid" style={{ marginBottom: 10 }} onClick={e => { const n = (e.target as Element).closest('a')?.textContent; if (n) { setBank(n); setPickBank(false) } }}>
              {BANKS.map(([name]) => <BankLink key={name} name={name} contact={interacTo} className="bank pick-bank" />)}
            </div>}
      </>}
      <div className="stack">
        {mailto && <a className="btn ghost block" href={mailto}>Send Interac e-Transfer email</a>}
        <button className="btn block" disabled={!value || busy} onClick={record}>
          {busy ? 'Saving…' : `Record ${value ? formatCAD(value) : ''} payment`}
        </button>
      </div>
    </Sheet>
  )
}
