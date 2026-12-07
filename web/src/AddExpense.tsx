import { useMemo, useState } from 'react'
import { equalSplit, formatCAD, fromCents, parseAddParams, toCents, type Cents } from './money'
import { api, displayName, type AppUser } from './supabase'
import { back, go, useLoad } from './ui'

/** Full-height add sheet. Also the target of the iOS Shortcut: /add?amount=&title=&group=&text= */
export default function AddExpense({ me, search }: { me: string; search: string }) {
  const prefill = useMemo(() => parseAddParams(search), [search])
  const fromShortcut = new URLSearchParams(search).has('text') || new URLSearchParams(search).has('amount')

  const [amount, setAmount] = useState(prefill.cents ? fromCents(prefill.cents) : '')
  const [title, setTitle] = useState(prefill.title ?? '')
  const [groupId, setGroupId] = useState(prefill.groupId ?? '')
  const [spentOn, setSpentOn] = useState(() => new Date().toLocaleDateString('en-CA'))
  const [paidBy, setPaidBy] = useState(me)
  const [mode, setMode] = useState<'equal' | 'exact'>('equal')
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [exact, setExact] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const groups = useLoad(() => api.myGroups(me), [me])
  // Default to the only group, so the roommate case is zero taps.
  const gid = groupId || (groups.data?.length === 1 ? groups.data[0].id : '')
  const members = useLoad(() => (gid ? api.members(gid) : Promise.resolve([] as AppUser[])), [gid])

  const total = toCents(amount) ?? 0
  const people = members.data ?? []
  const included = people.filter(p => !excluded.has(p.id)).map(p => p.id)
  const shares: { userId: string; cents: Cents }[] = mode === 'equal'
    ? equalSplit(total, included)
    : included.map(id => ({ userId: id, cents: toCents(exact[id] ?? '') ?? 0 }))
  const assigned = shares.reduce((s, x) => s + x.cents, 0)

  const problem =
    !total ? 'Enter an amount.' :
    !title.trim() ? 'Add a title.' :
    !gid ? 'Choose a group.' :
    !included.length ? 'Pick at least one person.' :
    mode === 'exact' && assigned !== total ? `Shares add up to ${formatCAD(assigned)}, not ${formatCAD(total)}.` : ''

  async function save() {
    if (problem) return setError(problem)
    setBusy(true); setError('')
    try {
      await api.createExpense({ title: title.trim(), cents: total, paidBy, groupId: gid, spentOn, splitType: mode, shares })
      go(`/g/${gid}`, true)
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }

  const name = (u: AppUser) => (u.id === me ? 'you' : displayName(u))

  return (
    <main className="app">
      <header className="top">
        <button className="icon-btn" aria-label="Cancel" onClick={() => back(gid ? `/g/${gid}` : '/')}>✕</button>
        <h1>Add expense</h1>
      </header>
      {fromShortcut && <p className="muted small">From your Shortcut. Check it and tap Save.</p>}

      <input className="amount-input num" inputMode="decimal" placeholder="$0.00" aria-label="Amount"
        autoFocus={!prefill.cents} value={amount} onChange={e => setAmount(e.target.value)} />
      <label className="field"><span>What was it?</span>
        <input className="input" maxLength={80} placeholder="Uber to work" value={title} onChange={e => setTitle(e.target.value)} />
      </label>
      <div style={{ display: 'flex', gap: 8 }}>
        <label className="field" style={{ flex: 1 }}><span>Group</span>
          <select className="input" value={gid} onChange={e => { setGroupId(e.target.value); setExcluded(new Set()) }}>
            <option value="" disabled>Choose…</option>
            {groups.data?.map(g => <option key={g.id} value={g.id}>{g.emoji} {g.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Date</span>
          <input className="input" type="date" value={spentOn} onChange={e => setSpentOn(e.target.value)} />
        </label>
      </div>

      {!!people.length && <>
        <p className="sentence">
          Paid by{' '}
          <select value={paidBy} onChange={e => setPaidBy(e.target.value)} aria-label="Paid by">
            {people.map(p => <option key={p.id} value={p.id}>{name(p)}</option>)}
          </select>
          {' '}and split{' '}
          <select value={mode} onChange={e => setMode(e.target.value as 'equal' | 'exact')} aria-label="Split type">
            <option value="equal">equally</option>
            <option value="exact">by exact amounts</option>
          </select>
        </p>

        <h2 className="section-title">For whom</h2>
        {people.map(p => {
          const on = !excluded.has(p.id)
          const share = shares.find(s => s.userId === p.id)?.cents ?? 0
          return (
            <label key={p.id} className="check">
              <input type="checkbox" checked={on} onChange={() => setExcluded(s => {
                const n = new Set(s); if (on) n.add(p.id); else n.delete(p.id); return n
              })} />
              <span className="main">{displayName(p)}{p.id === me && <span className="muted"> (you)</span>}</span>
              {on && (mode === 'equal'
                ? <span className="share num muted">{formatCAD(share)}</span>
                : <input className="input share num" inputMode="decimal" placeholder="0.00" aria-label={`${displayName(p)}'s share`}
                    value={exact[p.id] ?? ''} onChange={e => setExact(x => ({ ...x, [p.id]: e.target.value }))} />)}
            </label>
          )
        })}
        {mode === 'exact' && <p className={`small num ${assigned === total ? 'muted' : 'neg'}`}>{formatCAD(assigned)} of {formatCAD(total)} assigned</p>}
      </>}

      {(error || groups.error || members.error) && <p className="error">{error || groups.error || members.error}</p>}

      <div className="sticky-save">
        <button className="btn block" disabled={busy || !!problem} onClick={save}>{busy ? 'Saving…' : problem || 'Save'}</button>
      </div>
    </main>
  )
}
