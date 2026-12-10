import { useState } from 'react'
import { formatCAD, simplifyDebts, toCents, when, type Transfer } from './money'
import { api, displayName, toCentsN, type AppUser, type Group } from './supabase'
import { Avatar, Oops, SettleSheet, Sheet, Skeleton, back, go, toast, useCountUp, useLoad } from './ui'

export default function GroupScreen({ me, groupId }: { me: string; groupId: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [group, members, expenses, nets] = await Promise.all([
      api.group(groupId), api.members(groupId), api.expenses(groupId), api.groupBalances(groupId),
    ])
    const myShares = await api.myShares(expenses.map(e => e.id), me)
    const month = new Date().toLocaleDateString('en-CA').slice(0, 7)
    const monthSpent = expenses.filter(e => e.spent_on.startsWith(month)).reduce((s, e) => s + toCentsN(e.cad_amount), 0)
    // Leaderboard (GroupLeaderboardView.swift): who paid the most, and how often
    const paid: Record<string, { cents: number; n: number }> = {}
    for (const e of expenses) { const p = (paid[e.paid_by] ??= { cents: 0, n: 0 }); p.cents += toCentsN(e.cad_amount); p.n++ }
    const board = members.map(m => ({ id: m.id, ...(paid[m.id] ?? { cents: 0, n: 0 }) })).sort((a, b) => b.cents - a.cents)
    return { group, members, expenses, nets, myShares, monthSpent, board }
  }, [groupId, me])
  const [tab, setTab] = useState<'expenses' | 'balances' | 'stats'>('expenses')
  const [settings, setSettings] = useState(false)
  const [settle, setSettle] = useState<Transfer | null>(null)
  const shownNet = useCountUp(data?.nets[me] ?? 0)

  if (error) return <main className="app"><Top title="Group" /><Oops error={error} retry={reload} /></main>
  if (!data) return <main className="app"><Top title="" /><Skeleton /></main>

  const byId = Object.fromEntries(data.members.map(u => [u.id, u])) as Record<string, AppUser>
  const name = (id: string) => (id === me ? 'You' : displayName(byId[id]))
  const myNet = data.nets[me] ?? 0
  const spent = data.expenses.reduce((s, e) => s + toCentsN(e.cad_amount), 0)

  return (
    <main className="app">
      <Top title={`${data.group.emoji} ${data.group.name}`}
        action={<button className="round-btn" aria-label="Group settings" onClick={() => setSettings(true)}>⋯</button>} />
      <section className="hero">
        <div className="label">{myNet > 0 ? 'You are owed' : myNet < 0 ? 'You owe' : 'My balance'}</div>
        <div className={`amount num ${myNet > 0 ? 'pos' : myNet < 0 ? 'neg' : ''}`}>{myNet === 0 ? 'All settled' : formatCAD(Math.abs(shownNet))}</div>
        <div className="muted small">Total spent <strong className="num">{formatCAD(spent)}</strong></div>
        {!!data.group.budget && (() => {
          const budget = toCentsN(data.group.budget), used = data.monthSpent / budget
          return (
            <div className="budget">
              <div className="small"><span className="muted">This month </span><b className="num">{formatCAD(data.monthSpent)}</b><span className="muted"> of {formatCAD(budget)} budget</span></div>
              <div className="budget-track"><div className={`budget-fill${used > 1 ? ' over' : ''}`} style={{ width: `${Math.min(100, used * 100)}%` }} /></div>
              {used > 1 && <div className="neg small">Over budget by {formatCAD(data.monthSpent - budget)}</div>}
            </div>
          )
        })()}
      </section>

      <div className="tabs" role="tablist" style={{ '--n': 3, '--t': ['expenses', 'balances', 'stats'].indexOf(tab) } as React.CSSProperties}>
        <button role="tab" aria-selected={tab === 'expenses'} onClick={() => setTab('expenses')}>Expenses</button>
        <button role="tab" aria-selected={tab === 'balances'} onClick={() => setTab('balances')}>Balances</button>
        <button role="tab" aria-selected={tab === 'stats'} onClick={() => setTab('stats')}>Stats</button>
      </div>

      <div className="tab-panel" key={tab}>
      {tab === 'stats' ? (
        <ul className="list">
          {data.board.map((b, i) => (
            <li key={b.id} className="row" style={{ cursor: 'default', '--i': i } as React.CSSProperties}>
              <span className="emoji">{['👑', '🥈', '🥉'][i] ?? '🙂'}</span>
              <span className="main">
                <span className="title">{name(b.id)}</span>
                <span className="sub">paid for {b.n} expense{b.n === 1 ? '' : 's'}</span>
              </span>
              <span className="end num"><strong>{formatCAD(b.cents)}</strong>{spent ? `${Math.round((b.cents / spent) * 100)}% of all` : ''}</span>
            </li>
          ))}
        </ul>
      ) : tab === 'expenses' ? (
        <ul className="list">
          {data.expenses.map((e, i) => {
            const d = new Date(e.spent_on + 'T12:00:00')
            const total = toCentsN(e.cad_amount)
            const share = data.myShares[e.id] ?? 0
            const iPaid = e.paid_by === me
            const lent = iPaid ? total - share : 0
            return (
              <li key={e.id} style={{ '--i': i } as React.CSSProperties}>
                <button className="row" onClick={() => go(`/e/${e.id}`)}>
                <span className="date">{d.toLocaleString('en-CA', { month: 'short' })}<b>{d.getDate()}</b></span>
                <span className="main">
                  <span className="title">{e.title}</span>
                  <span className="sub">{name(e.paid_by)} paid {formatCAD(total)} · <i className="when">{when(e.spent_on, e.created_at)}</i></span>
                </span>
                <span className="end num">
                  {iPaid && lent > 0 ? <span className="pos">you lent<strong>{formatCAD(lent)}</strong></span>
                    : !iPaid && share > 0 ? <span className="neg">you borrowed<strong>{formatCAD(share)}</strong></span>
                    : <span className="muted">not involved</span>}
                </span>
                </button>
              </li>
            )
          })}
          {!data.expenses.length && <p className="muted">No expenses yet. Tap + to add the first one.</p>}
        </ul>
      ) : (
        <Balances me={me} groupId={groupId} members={data.members} nets={data.nets} name={name}
          onSettle={setSettle} onChanged={reload} />
      )}
      </div>

      <button className="fab" aria-label="Add expense" onClick={() => go(`/add?group=${groupId}`)}>+</button>

      {settle && (
        <SettleSheet me={me} groupId={groupId} cents={settle.cents} from={byId[settle.from]} to={byId[settle.to]}
          onClose={() => setSettle(null)} onDone={() => { setSettle(null); reload() }} />
      )}
      {settings && <GroupSettings me={me} group={data.group} myNet={myNet} square={Object.values(data.nets).every(n => n === 0)} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); reload() }} />}
    </main>
  )
}

function Top({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <header className="top">
      <button className="icon-btn" aria-label="Back" onClick={() => back('/')}>←</button>
      <h1>{title}</h1>
      {action}
    </header>
  )
}

const EMOJIS = ['🏠', '✈️', '🍕', '🚗', '🎉', '💼', '👥', '🏕️']

/** Rename, change icon, set a monthly budget (GroupBudgetView.swift), leave, or delete the group. */
function GroupSettings({ me, group, myNet, square, onClose, onSaved }: {
  me: string; group: Group; myNet: number; square: boolean; onClose: () => void; onSaved: () => void
}) {
  const [name, setName] = useState(group.name)
  const [emoji, setEmoji] = useState(group.emoji)
  const [budget, setBudget] = useState(group.budget ? String(group.budget) : '')
  const [error, setError] = useState('')
  const [ask, setAsk] = useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    const b = budget.trim() ? toCents(budget) : null
    if (budget.trim() && !b) return setError('Budget must be an amount, like 600.')
    try { await api.updateGroup(group.id, { name: name.trim(), emoji, budget: b ? b / 100 : null }); onSaved() } catch (err) { setError((err as Error).message) }
  }
  async function leave() {
    try { await api.removeMember(group.id, me); toast(`You left “${group.name}”`, { icon: '👋' }); go('/groups', true, 'tab') } catch (err) { setError((err as Error).message) }
  }
  async function remove() {
    try { await api.deleteGroup(group.id); toast(`Deleted “${group.name}”`, { icon: '🗑️' }); go('/groups', true, 'tab') } catch (err) { setError((err as Error).message) }
  }
  if (ask) return (
    <Sheet onClose={onClose}>
      <h2 style={{ margin: '0 0 6px' }}>Delete “{group.name}”?</h2>
      <p className="muted" style={{ marginTop: 0 }}>Its expenses and payments are removed for everyone in it. This can't be undone.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="stack">
        <button className="btn block danger-fill" onClick={remove}>Delete group</button>
        <button className="btn ghost block" onClick={() => setAsk(false)}>Cancel</button>
      </div>
    </Sheet>
  )
  return (
    <Sheet onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <h2 style={{ margin: 0 }}>Group settings</h2>
        <input className="input" required maxLength={40} value={name} onChange={e => setName(e.target.value)} aria-label="Group name" />
        <div className="chips" role="radiogroup" aria-label="Icon">
          {EMOJIS.map(x => <button type="button" key={x} role="radio" aria-checked={emoji === x} className="chip" onClick={() => setEmoji(x)}>{x}</button>)}
        </div>
        <label className="field" style={{ margin: 0 }}><span>Monthly budget (optional)</span>
          <input className="input num" inputMode="decimal" placeholder="e.g. 600" value={budget} onChange={e => setBudget(e.target.value)} />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn block" disabled={!name.trim()}>Save</button>
        <button type="button" className="btn ghost block danger" disabled={myNet !== 0} onClick={leave}>Leave group</button>
        {myNet !== 0 && <p className="muted small" style={{ margin: 0 }}>You can leave once your balance here is settled.</p>}
        <button type="button" className="btn ghost block danger" disabled={!square} onClick={() => setAsk(true)}>Delete group</button>
        {!square && <p className="muted small" style={{ margin: 0 }}>You can delete the group once everyone in it is settled up.</p>}
      </form>
    </Sheet>
  )
}

function Balances({ me, groupId, members, nets, name, onSettle, onChanged }: {
  me: string; groupId: string; members: AppUser[]; nets: Record<string, number>
  name: (id: string) => string; onSettle: (t: Transfer) => void; onChanged: () => void
}) {
  const max = Math.max(1, ...members.map(m => Math.abs(nets[m.id] ?? 0)))
  const transfers = simplifyDebts(nets)
  const [removing, setRemoving] = useState<AppUser | null>(null)
  const [error, setError] = useState('')
  const remove = (m: AppUser) => api.removeMember(groupId, m.id)
    .then(() => { toast(`Removed ${displayName(m)}`); setRemoving(null); onChanged() }, (e: Error) => setError(e.message))
  // A link only this guest's real person can use to take their place (033).
  async function sendLink(m: AppUser) {
    try {
      const url = `${location.origin}/join/${await api.invite(groupId, me, m.id)}`
      const text = `This ChipIn link is for ${displayName(m)}: open it to see what you owe and take over your spot.`
      if (navigator.share) await navigator.share({ title: `ChipIn link for ${displayName(m)}`, text, url })
      else { await navigator.clipboard.writeText(`${text} ${url}`); toast(`Link for ${displayName(m)} copied · works once, for 7 days`, { icon: '🔗' }) }
    } catch (err) { if ((err as Error).name !== 'AbortError') setError((err as Error).message) }
  }
  return (
    <>
      <div className="list" style={{ padding: '6px 16px' }}>
      {members.map(m => {
        const c = nets[m.id] ?? 0
        return (
          <div key={m.id} className="bar-row">
            <div className="who">
              <span className="who-name"><Avatar user={m} size={22} />{name(m.id)}{m.is_guest && <><span className="tag">guest</span>
                <button className="link-btn" onClick={() => sendLink(m)}>Send link</button></>}{c === 0 && m.id !== me && (
                <button className="link-btn muted" onClick={() => { setError(''); setRemoving(m) }}>Remove</button>)}</span>
              <span className={`num ${c > 0 ? 'pos' : c < 0 ? 'neg' : 'muted'}`}>{formatCAD(c)}</span>
            </div>
            {c !== 0 && <div className={`bar ${c > 0 ? 'pos' : 'neg'}`} style={{ width: `${(Math.abs(c) / max) * 100}%` }} />}
          </div>
        )
      })}
      </div>

      <h2 className="section-title">How to settle</h2>
      <ul className="list">
        {transfers.map(t => (
          <li key={t.from + t.to} className="row" style={{ cursor: 'default' }}>
            <span className="main">{name(t.from)} → {name(t.to)}<span className="sub num" style={{ display: 'block' }}>{formatCAD(t.cents)}</span></span>
            {(t.from === me || t.to === me) && <button className="btn small" onClick={() => onSettle(t)}>Settle</button>}
          </li>
        ))}
        {!transfers.length && <p className="muted">Everyone is square.</p>}
      </ul>

      <Members me={me} groupId={groupId} onChanged={onChanged} />
      {removing && (
        <Sheet onClose={() => setRemoving(null)}>
          <h2 style={{ margin: '0 0 6px' }}>Remove {displayName(removing)}?</h2>
          <p className="muted" style={{ marginTop: 0 }}>Their past expenses here stay as they are. You can add them again any time.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="stack">
            <button className="btn block danger-fill" onClick={() => remove(removing)}>Remove from group</button>
            <button className="btn ghost block" onClick={() => setRemoving(null)}>Cancel</button>
          </div>
        </Sheet>
      )}
    </>
  )
}

function Members({ me, groupId, onChanged }: { me: string; groupId: string; onChanged: () => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AppUser[]>([])
  const [msg, setMsg] = useState('')
  const [guest, setGuest] = useState('')
  const [adding, setAdding] = useState(false)

  async function search(e: React.FormEvent) {
    e.preventDefault()
    setMsg('')
    try {
      const found = await api.searchUsers(query.trim())
      setResults(found)
      if (!found.length) setMsg('No ChipIn account has that email or @username. Add them by name below, or share the invite link.')
    } catch (err) { setMsg((err as Error).message) }
  }
  async function add(u: AppUser) {
    try { await api.addMember(groupId, u.id); toast(`Added ${displayName(u)}`, { icon: '👋' }); setResults([]); setQuery(''); onChanged() } catch (err) { setMsg((err as Error).message) }
  }
  async function addGuest(e: React.FormEvent) {
    e.preventDefault()
    setMsg(''); setAdding(true)
    try { await api.addGuest(groupId, guest.trim()); toast(`Added ${guest.trim()}`, { icon: '👋' }); setGuest(''); onChanged() } catch (err) { setMsg((err as Error).message) }
    setAdding(false)
  }
  // Android Chrome's contact picker: each name picked becomes a guest.
  const contacts = (navigator as Navigator & { contacts?: { select(p: string[], o: { multiple: boolean }): Promise<{ name?: string[] }[]> } }).contacts
  async function fromContacts() {
    if (adding) return
    setMsg('')
    const added: string[] = []
    try {
      const names = (await contacts!.select(['name'], { multiple: true })).map(c => c.name?.[0]?.trim().slice(0, 40)).filter((n): n is string => !!n)
      setAdding(true)
      for (const n of names) { await api.addGuest(groupId, n); added.push(n) }
    } catch (err) { if ((err as Error).name !== 'AbortError') setMsg((err as Error).message) }
    finally { // whoever got added shows up, even if a later one failed
      setAdding(false)
      if (added.length) { toast(`Added ${added.join(', ')}`, { icon: '👋' }); onChanged() }
    }
  }
  async function invite() {
    try {
      const url = `${location.origin}/join/${await api.invite(groupId, me)}`
      if (navigator.share) await navigator.share({ title: 'Join my ChipIn group', url })
      else { await navigator.clipboard.writeText(url); toast('Invite link copied · works for 7 days', { icon: '🔗' }) }
    } catch (err) { if ((err as Error).name !== 'AbortError') setMsg((err as Error).message) }
  }

  return (
    <>
      <h2 className="section-title">Add people</h2>
      <button className="btn ghost block" onClick={invite}>Share invite link</button>
      <form onSubmit={search} style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input className="input" placeholder="Their whole email or @username" autoCapitalize="none" autoCorrect="off" value={query}
          onChange={e => setQuery(e.target.value)} aria-label="Search people" />
        <button className="btn ghost" disabled={query.trim().length < 2}>Find</button>
      </form>
      <form onSubmit={addGuest} style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input className="input" placeholder="Or add by name (no app yet)" maxLength={40} value={guest}
          onChange={e => setGuest(e.target.value)} aria-label="Name of someone without the app" />
        <button className="btn ghost" disabled={!guest.trim() || adding}>{adding ? '…' : 'Add'}</button>
        {contacts && <button type="button" className="btn ghost" aria-label="Add from your contacts" disabled={adding} onClick={fromContacts}>📇</button>}
      </form>
      <p className="muted small" style={{ margin: '6px 4px 0' }}>Split with them now. Tap “Send link” next to their name in Balances: when they open it, it all becomes theirs.</p>
      {msg && <p className="muted small">{msg}</p>}
      <ul className="list">
        {results.map(u => (
          <li key={u.id}>
            <button className="row" onClick={() => add(u)}>
              <Avatar user={u} size={28} />
              <span className="main"><span className="title">{displayName(u)}</span><span className="sub">{u.username ? `@${u.username}` : u.email}</span></span>
              <span className="btn small">Add</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}
