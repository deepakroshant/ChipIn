import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, api } from './supabase'
import { go, useLocation } from './ui'
import Home from './Home'
import GroupScreen from './Group'
import AddExpense from './AddExpense'

const ID = '([0-9a-f-]{36})'

export default function App() {
  const loc = useLocation()
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (session === undefined) return <div className="app center muted">Loading…</div>
  if (!session) return <Login />

  const me = session.user.id
  let m: RegExpMatchArray | null
  if ((m = loc.path.match(new RegExp(`^/g/${ID}$`)))) return <GroupScreen key={m[1]} me={me} groupId={m[1]} />
  if ((m = loc.path.match(new RegExp(`^/join/${ID}$`)))) return <Join inviteId={m[1]} />
  if (loc.path === '/add') return <AddExpense me={me} search={loc.search} />
  return <Home me={me} />
}

function Login() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  // Come back to the same URL after sign-in, so /add?... and /join/... links survive the login.
  const redirectTo = location.href

  async function sendLink(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: redirectTo } })
    if (error) setError(error.message); else setSent(true)
  }
  async function google() {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } })
    if (error) setError(error.message)
  }

  return (
    <main className="app">
      <div className="center" style={{ minHeight: '80dvh' }}>
        <div style={{ width: '100%', maxWidth: 360 }}>
          <img src="/favicon.svg" alt="" width={56} height={56} />
          <h1 style={{ margin: '12px 0 4px' }}>ChipIn</h1>
          <p className="muted" style={{ marginTop: 0 }}>Split bills with friends. Free, no ads, no limits.</p>
          {sent ? (
            <p>Check <strong>{email}</strong> for a sign-in link.</p>
          ) : (
            <form className="stack" onSubmit={sendLink}>
              <input className="input" type="email" required autoComplete="email" placeholder="you@email.com"
                value={email} onChange={e => setEmail(e.target.value)} aria-label="Email" />
              <button className="btn block">Email me a sign-in link</button>
              <button type="button" className="btn ghost block" onClick={google}>Continue with Google</button>
            </form>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      </div>
    </main>
  )
}

function Join({ inviteId }: { inviteId: string }) {
  const [error, setError] = useState('')
  useEffect(() => {
    api.join(inviteId).then(gid => go(`/g/${gid}`, true)).catch((e: Error) => setError(e.message))
  }, [inviteId])
  return (
    <main className="app center">
      {error ? <><p className="error">{error}</p><button className="btn" onClick={() => go('/', true)}>Go home</button></> : <p className="muted">Joining group…</p>}
    </main>
  )
}
