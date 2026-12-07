import { useState } from 'react'
import { formatCAD, type Cents } from './money'
import { api, displayName, supabase, type AppUser } from './supabase'
import { Avatar, Balance, SettleSheet, go, useLoad } from './ui'

export default function Home({ me }: { me: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [groups, nets] = await Promise.all([api.myGroups(me), api.balances()])
    const [groupNets, people] = await Promise.all([
      Promise.all(groups.map(g => api.groupBalances(g.id).then(n => n[me] ?? 0))),
      api.users(Object.keys(nets)),
    ])
    return { groups: groups.map((g, i) => ({ ...g, net: groupNets[i] })), nets, people: people.filter(p => nets[p.id]) }
  }, [me])
  const [creating, setCreating] = useState(false)
  const [settle, setSettle] = useState<{ other: AppUser; cents: Cents } | null>(null)

  const total = data ? Object.values(data.nets).reduce((s, c) => s + c, 0) : 0
  const meUser = { id: me, name: 'You', username: null, email: '', interac_contact: null }

  return (
    <main className="app">
      <header className="top">
        <h1>ChipIn</h1>
        <button className="btn ghost small" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </header>

      <section className="hero">
        <div className="label">{total > 0 ? 'Overall, you are owed' : total < 0 ? 'Overall, you owe' : 'Overall'}</div>
        <div className={`amount num ${total > 0 ? 'pos' : total < 0 ? 'neg' : ''}`}>
          {data ? (total === 0 ? 'All settled' : formatCAD(Math.abs(total))) : '—'}
        </div>
      </section>

      {error && <p className="error">{error}</p>}

      <div className="top">
        <h2 className="section-title" style={{ flex: 1 }}>Groups</h2>
        <button className="btn ghost small" onClick={() => setCreating(true)}>New group</button>
      </div>
      {creating && <NewGroup me={me} onDone={id => { setCreating(false); go(`/g/${id}`) }} onCancel={() => setCreating(false)} />}
      <ul className="list">
        {data?.groups.map(g => (
          <li key={g.id}>
            <button className="row" onClick={() => go(`/g/${g.id}`)}>
              <span className="emoji">{g.emoji}</span>
              <span className="main"><span className="title">{g.name}</span></span>
              <span className="end">{g.net === 0 ? <span className="muted">settled up</span> :
                <span className={g.net > 0 ? 'pos' : 'neg'}>{g.net > 0 ? 'you are owed' : 'you owe'}<strong className="num">{formatCAD(Math.abs(g.net))}</strong></span>}
              </span>
            </button>
          </li>
        ))}
        {data && !data.groups.length && !creating && <p className="muted">No groups yet. Make one for your roommates.</p>}
      </ul>

      {!!data?.people.length && <>
        <h2 className="section-title">People</h2>
        <ul className="list">
          {data.people.map(p => (
            <li key={p.id}>
              <button className="row" onClick={() => setSettle({ other: p, cents: data.nets[p.id] })}>
                <Avatar user={p} />
                <span className="main"><span className="title">{displayName(p)}</span></span>
                <span className="end"><Balance cents={data.nets[p.id]} /></span>
              </button>
            </li>
          ))}
        </ul>
      </>}

      <button className="fab" aria-label="Add expense" onClick={() => go('/add')}>+</button>

      {settle && (
        <SettleSheet me={me} cents={Math.abs(settle.cents)}
          from={settle.cents > 0 ? settle.other : meUser} to={settle.cents > 0 ? meUser : settle.other}
          onClose={() => setSettle(null)} onDone={() => { setSettle(null); reload() }} />
      )}
    </main>
  )
}

function NewGroup({ me, onDone, onCancel }: { me: string; onDone: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('🏠')
  const [error, setError] = useState('')
  async function save(e: React.FormEvent) {
    e.preventDefault()
    try { onDone((await api.createGroup(name.trim(), emoji, me)).id) } catch (err) { setError((err as Error).message) }
  }
  return (
    <form onSubmit={save} className="stack" style={{ margin: '8px 0 16px' }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <select className="input" style={{ width: 72 }} value={emoji} onChange={e => setEmoji(e.target.value)} aria-label="Icon">
          {['🏠', '✈️', '🍕', '🚗', '🎉', '💼', '👥'].map(x => <option key={x}>{x}</option>)}
        </select>
        <input className="input" autoFocus required maxLength={40} placeholder="Group name, e.g. Roommates"
          value={name} onChange={e => setName(e.target.value)} aria-label="Group name" />
      </div>
      {error && <p className="error">{error}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
        <button className="btn" style={{ flex: 1 }} disabled={!name.trim()}>Create group</button>
      </div>
    </form>
  )
}
