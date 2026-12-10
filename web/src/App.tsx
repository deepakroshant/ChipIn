import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, api, displayName, type AppUser, type Notice } from './supabase'
import { pushOn, syncPush } from './push'
import { NOTICE_ICON, OfflineBar, PasswordForm, PullToRefresh, TabBar, Toasts, clearLoaded, coin, go, noticeUrl, refresh, toast, useLocation } from './ui'
import Home from './Home'
import GroupScreen from './Group'
import AddExpense from './AddExpense'
import ExpenseScreen from './Expense'
import Person from './Person'
import { ImportSplitwise, Onboarding, ShortcutGuide, Wrapped } from './More'
import { Activity, Groups, Insights, Profile, Search } from './Tabs'

const ID = '([0-9a-f-]{36})'
// Read before supabase-js swaps the reset link's #access_token…&type=recovery for a session.
const RESET_LINK = location.hash.includes('type=recovery')
const DEMO = import.meta.env.DEV && sessionStorage.getItem('mock') === '1'
const TAB_SCREENS: Record<string, (p: { me: string }) => React.ReactElement> = { '/': Home, '/activity': Activity, '/groups': Groups, '/insights': Insights }

export default function App() {
  return <><PullToRefresh /><Screens /><Toasts /><OfflineBar /></>
}

/** A new notice while ChipIn is open pops up (unless turned off in Profile, or this phone shows it as an alert already). */
const popUp = (n: Notice) => { if (n.type === 'expense_added' || n.type === 'payment') coin(); if (localStorage.getItem('popups') === 'off') return; pushOn().then(on => on || toast(n.body ?? 'Something changed', { icon: NOTICE_ICON[n.type] ?? '🔔', url: noticeUrl(n) }), () => {}) }

function Screens() {
  const loc = useLocation()
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem('onboarded') === '1')
  const [resetting, setResetting] = useState(RESET_LINK)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((e, s) => {
      setSession(s)
      if (e === 'PASSWORD_RECOVERY') setResetting(true)
      // The offline copy (service worker cache 'api') belongs to whoever was signed in: drop it when that changes.
      const who = s?.user.id ?? ''
      if (localStorage.getItem('cacheOwner') !== who) { clearLoaded(); for (const c of ['api', 'share']) window.caches?.delete(c).catch(() => {}); localStorage.setItem('cacheOwner', who) }
    })
    return () => data.subscription.unsubscribe()
  }, [])
  // A new notice for me (025) → every open screen reloads, the Activity dot updates, and it pops up.
  const uid = session?.user.id
  useEffect(() => {
    if (!uid || DEMO) return
    syncPush().catch(() => {})  // lock-screen alerts (027) follow whoever is signed in here
    navigator.storage?.persist?.().catch(() => {})  // ask the browser not to clear ChipIn's saved data when space runs low
    // A fresh topic each time: removeChannel finishes later, and reusing the name would hand back the dying channel.
    const listen = () => supabase.channel(`notices-${uid}-${Date.now()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` }, p => { last = (p.new as Notice).id; refresh(); popUp(p.new as Notice) })
      .subscribe()
    let ch = listen()
    // iPhone pauses the live connection in the background and it doesn't replay what it missed. So while
    // ChipIn is on screen, look at the newest notice id every 15 s (one tiny row) and reload only if it changed.
    // ponytail: changes that notify nobody (mine, from another phone) show on the next open; a per-user change counter if that matters.
    let last: string | undefined
    let alive = true
    const check = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      const seen = last
      const { data } = await supabase.from('notifications').select('id').order('created_at', { ascending: false }).limit(1)
      if (last !== seen || !alive) return  // a live notice arrived meanwhile (already refreshed), or we're gone
      const id = (data as { id: string }[] | null)?.[0]?.id ?? ''
      if (last !== undefined && id !== last) refresh()
      last = id
    }
    const back = () => {
      if (document.visibilityState !== 'visible') return
      if (ch.state !== 'joined') { supabase.removeChannel(ch); ch = listen() }  // reconnect after the background
      check()
    }
    check()
    const timer = setInterval(check, 15_000)
    document.addEventListener('visibilitychange', back); addEventListener('pageshow', back); addEventListener('online', back)
    return () => {
      alive = false; clearInterval(timer); supabase.removeChannel(ch)
      document.removeEventListener('visibilitychange', back); removeEventListener('pageshow', back); removeEventListener('online', back)
    }
  }, [uid])

  if (session === undefined) return null // a moment: the saved sign-in is read from this phone
  if (!session) return <Login />
  if (resetting) return (
    <main className="app login glow-top">
      <div className="login-hero"><img className="logo big" src="/pwa-192.png" alt="" /><h1>Set a new password</h1></div>
      <div className="card login-card"><PasswordForm cta="Save password" onDone={() => setResetting(false)} /></div>
    </main>
  )

  if (!onboarded) return <Onboarding onDone={() => { localStorage.setItem('onboarded', '1'); setOnboarded(true) }} />

  const me = session.user.id
  const Tab = TAB_SCREENS[loc.path]
  if (Tab) return <><Tab key={loc.path} me={me} /><TabBar path={loc.path} /></>
  let m: RegExpMatchArray | null
  if ((m = loc.path.match(new RegExp(`^/g/${ID}$`)))) return <GroupScreen key={m[1]} me={me} groupId={m[1]} />
  if ((m = loc.path.match(new RegExp(`^/join/${ID}$`)))) return <Join inviteId={m[1]} />
  if ((m = loc.path.match(new RegExp(`^/claim/${ID}$`)))) return <Claim link={m[1]} />
  if ((m = loc.path.match(new RegExp(`^/p/${ID}$`)))) return <Person key={m[1]} me={me} id={m[1]} />
  if ((m = loc.path.match(new RegExp(`^/e/${ID}$`)))) return <ExpenseScreen key={m[1]} me={me} id={m[1]} />
  if ((m = loc.path.match(new RegExp(`^/edit/${ID}$`)))) return <AddExpense key={m[1]} me={me} search="" editId={m[1]} />
  if (loc.path === '/add') return <AddExpense key={loc.search} me={me} search={loc.search} />
  if (loc.path === '/profile') return <Profile me={me} />
  if (loc.path === '/search') return <Search me={me} />
  if (loc.path === '/wrapped') return <Wrapped me={me} />
  if (loc.path === '/import') return <ImportSplitwise me={me} />
  if (loc.path === '/shortcut') return <ShortcutGuide me={me} />
  return <><Home me={me} /><TabBar path="/" /></>
}

/** Supabase auth errors → plain English (same mapping as the iOS AuthView). */
function friendly(raw: string) {
  const s = raw.toLowerCase()
  if (s.includes('already registered') || s.includes('already been registered')) return 'That email already has an account. Sign in instead.'
  if (s.includes('invalid login credentials')) return 'Wrong email or password. Check them and try again.'
  if (s.includes('email not confirmed')) return 'Confirm your email first, then sign in.'
  if (s.includes('password should be at least')) return 'Password needs at least 6 characters.'
  if (s.includes('rate limit') || s.includes('too many')) return 'Too many tries. Wait a minute and try again.'
  if (s.includes('not authorized')) return "We can't send email to that address yet."
  if (s.includes('fetch') || s.includes('network')) return 'No connection. Check your internet and retry.'
  return raw
}

function Login() {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [google, setGoogle] = useState(false)
  useEffect(() => { api.googleEnabled().then(setGoogle).catch(() => {}) }, [])
  // Come back to the same URL after a link/Google sign-in, so /add?... and /join/... links survive the login.
  const redirectTo = location.href

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(''); setNote('')
    const { error } = mode === 'in'
      ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
      : await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: name.trim() } } })
    setBusy(false)
    if (error) setError(friendly(error.message))
  }
  async function magicLink() {
    if (!email.trim()) return setError('Type your email first.')
    setError(''); setNote('')
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: redirectTo, shouldCreateUser: false } })
    if (error) setError(friendly(error.message)); else setNote(`Sign-in link sent to ${email.trim()}.`)
  }
  async function forgot() {
    if (!email.trim()) return setError('Type your email first.')
    setError(''); setNote('')
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + '/' })
    if (error) setError(friendly(error.message)); else setNote('Check your email for a reset link.')
  }
  async function withGoogle() {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } })
    if (error) setError(friendly(error.message))
  }

  return (
    <main className="app login glow-top">
      <div className="login-hero">
        <img className="logo big" src="/pwa-192.png" alt="" />
        <h1 className="wordmark">ChipIn</h1>
        <p className="muted">{mode === 'in' ? 'Welcome back' : 'Create your account'}</p>
      </div>

      <form className="card login-card stack" onSubmit={submit}>
        {mode === 'up' && <input className="input" required autoComplete="name" placeholder="Your name" value={name} onChange={e => setName(e.target.value)} aria-label="Your name" />}
        <input className="input" type="email" required autoComplete="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} aria-label="Email" />
        <input className="input" type="password" required minLength={6} autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          placeholder={mode === 'in' ? 'Password' : 'Password (6+ characters)'} value={password} onChange={e => setPassword(e.target.value)} aria-label="Password" />
        {error && <p className="error" role="alert">{error}</p>}
        {note && <p className="pos small" role="status">{note}</p>}
        <button className="btn block" disabled={busy}>{busy ? '…' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="link-btn" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setError(''); setNote('') }}>
          {mode === 'in' ? <>New here? <b>Create account</b></> : <>Already have an account? <b>Sign in</b></>}
        </button>
      </form>

      {(google || mode === 'in') && <div className="or"><span>or</span></div>}
      <div className="stack login-alt">
        {google && (
          <button className="google-btn" onClick={withGoogle}>
            <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden>
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            Continue with Google
          </button>
        )}
        {mode === 'in' && <button type="button" className="link-btn muted" onClick={magicLink}>Email me a sign-in link instead</button>}
        {mode === 'in' && <button type="button" className="link-btn muted" onClick={forgot}>Forgot password?</button>}
      </div>
    </main>
  )
}

/** A link for a guest added outside groups (035): "Are you Kim?", then what was split with Kim is mine. */
function Claim({ link }: { link: string }) {
  const [error, setError] = useState('')
  const [peek, setPeek] = useState<{ guest_name: string; sender_name: string } | null>()
  useEffect(() => { api.peekGuestLink(link).then(setPeek, (e: Error) => setError(e.message)) }, [link])
  const claim = () => api.claimGuestLink(link).then(() => { toast("It's yours now", { icon: '👋' }); go('/', true) }, (e: Error) => setError(e.message))
  if (peek === undefined && !error) return <main className="app center"><p className="muted">Opening your link…</p></main>
  if (!peek) return (
    <main className="app center">
      <p className="error">{error || 'This link has expired or was already used.'}</p>
      <button className="btn" onClick={() => go('/', true)}>Go home</button>
    </main>
  )
  return (
    <main className="app">
      <header className="top"><h1>Are you {peek.guest_name}?</h1></header>
      <p className="muted">{peek.sender_name} added {peek.guest_name} to ChipIn before they had it. If that's you, what you split and any payments become yours.</p>
      <button className="btn block" onClick={claim}>That's me</button>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => go('/', true)}>No, that's not me</button>
    </main>
  )
}

/** An invite link: join, then "Are you Sam?" when the link was made for a guest (030, 033). */
function Join({ inviteId }: { inviteId: string }) {
  const [error, setError] = useState('')
  const [ask, setAsk] = useState<{ gid: string; guests: AppUser[] } | null>(null)
  useEffect(() => {
    api.join(inviteId).then(async gid => {
      const guest = await api.inviteGuest(inviteId).catch(() => null)
      const guests = guest ? await api.users([guest]) : []
      if (guests.length) setAsk({ gid, guests }); else go(`/g/${gid}`, true)
    }).catch((e: Error) => setError(e.message))
  }, [inviteId])
  const claim = (guest: string) => api.claimGuest(inviteId, guest).then(gid => go(`/g/${gid}`, true), (e: Error) => setError(e.message))
  if (!ask) return (
    <main className="app center">
      {error ? <><p className="error">{error}</p><button className="btn" onClick={() => go('/', true)}>Go home</button></> : <p className="muted">Joining group…</p>}
    </main>
  )
  return (
    <main className="app">
      <header className="top"><h1>Are you {displayName(ask.guests[0])}?</h1></header>
      <p className="muted">This link was sent for {displayName(ask.guests[0])}, added before they had ChipIn. If that's you, their expenses and payments become yours.</p>
      <ul className="list">
        {ask.guests.map(u => (
          <li key={u.id}>
            <button className="row" onClick={() => claim(u.id)}>
              <span className="main"><span className="title">{displayName(u)}</span></span><span className="btn small">That's me</span>
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn ghost block" onClick={() => go(`/g/${ask.gid}`, true)}>No, I'm new here</button>
    </main>
  )
}
