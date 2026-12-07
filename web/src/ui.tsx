import { useEffect, useState, type ReactNode } from 'react'
import { formatCAD, fromCents, toCents, type Cents } from './money'
import { api, displayName, type AppUser } from './supabase'

// ponytail: 20-line router; swap for react-router if routes grow past a handful
export function go(to: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}
export function useLocation() {
  const [loc, setLoc] = useState({ path: location.pathname, search: location.search })
  useEffect(() => {
    const on = () => setLoc({ path: location.pathname, search: location.search })
    addEventListener('popstate', on)
    return () => removeEventListener('popstate', on)
  }, [])
  return loc
}
export const back = (fallback = '/') => (history.length > 1 ? history.back() : go(fallback, true))

/** Load data with loading + error state; `reload` re-runs it. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; n: number }>({ n: 0 })
  useEffect(() => {
    let live = true
    fn().then(data => live && setState(s => ({ ...s, data, error: undefined })))
      .catch((e: Error) => live && setState(s => ({ ...s, error: e.message })))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, state.n])
  return { ...state, reload: () => setState(s => ({ ...s, n: s.n + 1 })) }
}

const COLORS = ['#2563eb', '#db2777', '#ea580c', '#0d9488', '#7c3aed', '#ca8a04', '#0891b2', '#be123c']
export function Avatar({ user }: { user?: AppUser }) {
  const id = user?.id ?? ''
  const color = COLORS[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length]
  return <span className="avatar" style={{ background: color }} aria-hidden>{displayName(user).slice(0, 1).toUpperCase()}</span>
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

export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal onClick={e => e.stopPropagation()}>{children}</div>
    </div>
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
  const interacTo = to?.interac_contact || to?.email
  const mailto = iPay && interacTo && value
    ? `mailto:${interacTo}?subject=${encodeURIComponent(`Interac e-Transfer: ${formatCAD(value)}`)}&body=${encodeURIComponent(
      `Hi ${displayName(to)},\n\nI'm sending ${formatCAD(value)} by Interac e-Transfer to settle up on ChipIn.\n`)}`
    : undefined

  async function record() {
    if (!from || !to || !value) return
    setBusy(true); setError('')
    try { await api.settle(from.id, to.id, value, groupId); onDone() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Sheet onClose={onClose}>
      <h2 style={{ margin: '0 0 4px' }}>Settle up</h2>
      <p className="muted" style={{ marginTop: 0 }}>{iPay ? 'You pay' : `${displayName(from)} pays`} {to?.id === me ? 'you' : displayName(to)}</p>
      <label className="field"><span>Amount (CAD)</span>
        <input className="input num" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="stack">
        {mailto && <a className="btn ghost block" href={mailto}>Send Interac e-Transfer email</a>}
        <button className="btn block" disabled={!value || busy} onClick={record}>
          {busy ? 'Saving…' : `Record ${value ? formatCAD(value) : ''} payment`}
        </button>
      </div>
    </Sheet>
  )
}
