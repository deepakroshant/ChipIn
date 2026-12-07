import { useState } from 'react'
import { formatCAD, simplifyDebts, type Transfer } from './money'
import { api, displayName, toCentsN, type AppUser } from './supabase'
import { Avatar, SettleSheet, back, go, useLoad } from './ui'

export default function GroupScreen({ me, groupId }: { me: string; groupId: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [group, members, expenses, nets] = await Promise.all([
      api.group(groupId), api.members(groupId), api.expenses(groupId), api.groupBalances(groupId),
    ])
    const myShares = await api.myShares(expenses.map(e => e.id), me)
    return { group, members, expenses, nets, myShares }
  }, [groupId, me])
  const [tab, setTab] = useState<'expenses' | 'balances'>('expenses')
  const [settle, setSettle] = useState<Transfer | null>(null)

  if (error) return <main className="app"><Top title="Group" /><p className="error">{error}</p></main>
  if (!data) return <main className="app"><Top title="" /><p className="muted">Loading…</p></main>

  const byId = Object.fromEntries(data.members.map(u => [u.id, u])) as Record<string, AppUser>
  const name = (id: string) => (id === me ? 'You' : displayName(byId[id]))
  const myNet = data.nets[me] ?? 0
  const spent = data.expenses.reduce((s, e) => s + toCentsN(e.cad_amount), 0)

  return (
    <main className="app">
      <Top title={`${data.group.emoji} ${data.group.name}`} />
      <p className="muted small" style={{ margin: '0 0 8px' }}>
        My balance <strong className={`num ${myNet > 0 ? 'pos' : myNet < 0 ? 'neg' : ''}`}>{formatCAD(myNet)}</strong>
        {'  ·  '}Total spent <strong className="num">{formatCAD(spent)}</strong>
      </p>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'expenses'} onClick={() => setTab('expenses')}>Expenses</button>
        <button role="tab" aria-selected={tab === 'balances'} onClick={() => setTab('balances')}>Balances</button>
      </div>

      {tab === 'expenses' ? (
        <ul className="list">
          {data.expenses.map(e => {
            const d = new Date(e.spent_on + 'T12:00:00')
            const total = toCentsN(e.cad_amount)
            const share = data.myShares[e.id] ?? 0
            const iPaid = e.paid_by === me
            const lent = iPaid ? total - share : 0
            return (
              <li key={e.id} className="row" style={{ cursor: 'default' }}>
                <span className="date">{d.toLocaleString('en-CA', { month: 'short' })}<b>{d.getDate()}</b></span>
                <span className="main">
                  <span className="title">{e.title}</span>
                  <span className="sub">{name(e.paid_by)} paid {formatCAD(total)}</span>
                </span>
                <span className="end num">
                  {iPaid && lent > 0 ? <span className="pos">you lent<strong>{formatCAD(lent)}</strong></span>
                    : !iPaid && share > 0 ? <span className="neg">you borrowed<strong>{formatCAD(share)}</strong></span>
                    : <span className="muted">not involved</span>}
                </span>
              </li>
            )
          })}
          {!data.expenses.length && <p className="muted">No expenses yet. Tap + to add the first one.</p>}
        </ul>
      ) : (
        <Balances me={me} groupId={groupId} members={data.members} nets={data.nets} name={name}
          onSettle={setSettle} onChanged={reload} />
      )}

      <button className="fab" aria-label="Add expense" onClick={() => go(`/add?group=${groupId}`)}>+</button>

      {settle && (
        <SettleSheet me={me} groupId={groupId} cents={settle.cents} from={byId[settle.from]} to={byId[settle.to]}
          onClose={() => setSettle(null)} onDone={() => { setSettle(null); reload() }} />
      )}
    </main>
  )
}

function Top({ title }: { title: string }) {
  return (
    <header className="top">
      <button className="icon-btn" aria-label="Back" onClick={() => back('/')}>←</button>
      <h1>{title}</h1>
    </header>
  )
}

function Balances({ me, groupId, members, nets, name, onSettle, onChanged }: {
  me: string; groupId: string; members: AppUser[]; nets: Record<string, number>
  name: (id: string) => string; onSettle: (t: Transfer) => void; onChanged: () => void
}) {
  const max = Math.max(1, ...members.map(m => Math.abs(nets[m.id] ?? 0)))
  const transfers = simplifyDebts(nets)
  return (
    <>
      {members.map(m => {
        const c = nets[m.id] ?? 0
        return (
          <div key={m.id} className="bar-row">
            <div className="who"><span>{name(m.id)}</span><span className={`num ${c > 0 ? 'pos' : c < 0 ? 'neg' : 'muted'}`}>{formatCAD(c)}</span></div>
            {c !== 0 && <div className={`bar ${c > 0 ? 'pos' : 'neg'}`} style={{ width: `${(Math.abs(c) / max) * 100}%` }} />}
          </div>
        )
      })}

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
    </>
  )
}

function Members({ me, groupId, onChanged }: { me: string; groupId: string; onChanged: () => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AppUser[]>([])
  const [msg, setMsg] = useState('')

  async function search(e: React.FormEvent) {
    e.preventDefault()
    setMsg('')
    try { setResults(await api.searchUsers(query.trim())) } catch (err) { setMsg((err as Error).message) }
  }
  async function add(u: AppUser) {
    try { await api.addMember(groupId, u.id); setResults([]); setQuery(''); onChanged() } catch (err) { setMsg((err as Error).message) }
  }
  async function invite() {
    try {
      const url = `${location.origin}/join/${await api.invite(groupId, me)}`
      if (navigator.share) await navigator.share({ title: 'Join my ChipIn group', url })
      else { await navigator.clipboard.writeText(url); setMsg('Invite link copied (valid 7 days).') }
    } catch (err) { if ((err as Error).name !== 'AbortError') setMsg((err as Error).message) }
  }

  return (
    <>
      <h2 className="section-title">Add people</h2>
      <button className="btn ghost block" onClick={invite}>Share invite link</button>
      <form onSubmit={search} style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input className="input" placeholder="Name, @username or exact email" value={query}
          onChange={e => setQuery(e.target.value)} aria-label="Search people" />
        <button className="btn ghost" disabled={query.trim().length < 2}>Find</button>
      </form>
      {msg && <p className="muted small">{msg}</p>}
      <ul className="list">
        {results.map(u => (
          <li key={u.id}>
            <button className="row" onClick={() => add(u)}>
              <Avatar user={u} />
              <span className="main"><span className="title">{displayName(u)}</span><span className="sub">{u.username ? `@${u.username}` : u.email}</span></span>
              <span className="btn small">Add</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}
