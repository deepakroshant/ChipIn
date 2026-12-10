// The tab screens beside Home: Activity, Groups, Insights, plus Profile. Ported from the iOS app's
// ActivityFeedView, GroupsView, InsightsView and ProfileView (minus avatars, sounds, widgets, Face ID).
import { useEffect, useState } from 'react'
import { CURRENCIES, formatCAD, matches, toCSV, when, whenAt, type Cents, type Filters } from './money'
import { api, displayName, supabase, toCentsN, type AppUser, type Expense, type Group, type Settlement } from './supabase'
import { Avatar, InstallSheet, NOTICE_ICON, Oops, PasswordForm, PaymentRow, PaymentSheet, Sheet, Skeleton, back, catEmoji, coin, go, groupLabel, noticeUrl, toJpegBase64, toast, useInstall, useLoad } from './ui'
import { ScoreCard } from './More'
import { disablePush, enablePush, pushOn, pushSupported } from './push'

const byId = (users: AppUser[]) => Object.fromEntries(users.map(u => [u.id, u])) as Record<string, AppUser>
const Title = ({ children, action }: { children: string; action?: React.ReactNode }) => (
  <header className="top"><h1>{children}</h1>{action}</header>
)
const vars = (i: number) => ({ '--i': i }) as React.CSSProperties
const groupNames = (groups: Group[]) => Object.fromEntries(groups.map(g => [g.id, g.name])) as Record<string, string>

/* ---------------- Activity ---------------- */

type Item = { id: string; at: string; e?: Expense; s?: Settlement }

export function Activity({ me }: { me: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [ex, st, groups, notices] = await Promise.all([api.allExpenses(35), api.settlements(me, 15), api.myGroups(me), api.notices(20)])
    // Seen now: clear the dot (they stay bold on this screen until it reloads).
    if (notices.some(n => !n.is_read)) api.markRead().then(() => dispatchEvent(new Event('chipin:badge')), () => {})
    const users = await api.users([...new Set([...ex.map(e => e.paid_by), ...st.flatMap(s => [s.from_user_id, s.to_user_id])])])
    const items: Item[] = [...ex.map(e => ({ id: e.id, at: e.created_at || e.spent_on, e })), ...st.map(s => ({ id: s.id, at: s.settled_at, s }))]
    return { items: items.sort((a, b) => b.at.localeCompare(a.at)), users: byId(users), groups: groupNames(groups), notices }
  }, [me])
  const [pay, setPay] = useState<Settlement | null>(null)
  const [more, setMore] = useState(false)
  const [filter, setFilter] = useState<'all' | 'expenses' | 'payments'>('all')
  const name = (id: string) => (id === me ? 'You' : displayName(data?.users[id]))
  const items = (data?.items ?? []).filter(i => filter === 'all' || (filter === 'expenses' ? i.e : i.s))

  return (
    <main className="app">
      <Title>Activity</Title>
      <button className="input search search-btn" onClick={() => go('/search')}>🔍  Search, or filter by date, person, group</button>
      <div className="pills" role="tablist">
        {(['all', 'expenses', 'payments'] as const).map(f => (
          <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</button>
        ))}
      </div>
      {error && <Oops error={error} retry={reload} />}
      {!data && !error && <Skeleton hero={false} rows={6} />}
      {data && !items.length && <div className="empty"><span style={{ fontSize: 40 }}>🌊</span><strong>Your feed is quiet</strong>
        <span className="muted">Add an expense or settle up with a friend and it shows up here.</span></div>}
      {filter === 'all' && !!data?.notices.length && <>
        <h2 className="section-title">For you</h2>
        <ul className="list">
          {data.notices.slice(0, more ? 20 : 5).map(n => (
            <li key={n.id}>
              <button className={`row notice${n.is_read ? '' : ' unread'}`} onClick={() => { const u = noticeUrl(n); if (u) go(u) }}>
                <span className="emoji">{NOTICE_ICON[n.type] ?? '🔔'}</span>
                <span className="main"><span className="title">{n.body ?? 'Something changed'}</span><span className="sub"><i className="when">{whenAt(n.created_at)}</i></span></span>
              </button>
            </li>
          ))}
        </ul>
        {!more && data.notices.length > 5 && <button className="link-btn" onClick={() => setMore(true)}>Show more</button>}
        <h2 className="section-title">Everything</h2>
      </>}
      <ul className="list" key={filter}>
        {items.map((i, n) => i.e ? (
          <li key={i.id} style={vars(n)}>
            <button className="row" onClick={() => go(`/e/${i.e!.id}`)}>
              <span className="emoji">{catEmoji(i.e.category)}</span>
              <span className="main">
                <span className="title">{name(i.e.paid_by)} added “{i.e.title}”</span>
                <span className="sub">{i.e.paid_by === me ? 'Paid by you · others owe their share' : "You're in this split"} · <i className="when">{when(i.e.spent_on, i.e.created_at)}</i></span>
              </span>
              <span className="end num"><strong>{formatCAD(toCentsN(i.e.cad_amount))}</strong></span>
            </button>
          </li>
        ) : (
          <PaymentRow key={i.id} me={me} s={i.s!} who={name} group={groupLabel(i.s!, data?.groups ?? {})} onOpen={() => setPay(i.s!)} style={vars(n)} />
        ))}
      </ul>
      {pay && <PaymentSheet me={me} s={pay} who={name} group={groupLabel(pay, data?.groups ?? {})}
        onClose={() => setPay(null)} onDone={() => { setPay(null); reload() }} />}
    </main>
  )
}

/* ---------------- Search ---------------- */

const ANY: Filters = { text: '', from: '', to: '', person: '', group: '' }

/** Expenses and payments, filtered by words, dates, person and group. Everything loads once and filters here. */
// ponytail: up to 1000 of each, filtered in the browser; a server-side search if anyone gets past that.
export function Search({ me }: { me: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [ex, st, splits, groups, people] = await Promise.all([api.allExpenses(), api.settlements(me), api.allSplits(), api.myGroups(me), api.friends(me)])
    const inIt: Record<string, string[]> = {}
    for (const s of splits) (inIt[s.expenseId] ??= []).push(s.userId)
    return { ex, st, inIt, groups, users: byId(people) }
  }, [me])
  const [f, setF] = useState<Filters>(ANY)
  const [pay, setPay] = useState<Settlement | null>(null)
  const set = (k: keyof Filters, v: string) => setF(x => ({ ...x, [k]: x[k] === v && (k === 'person' || k === 'group') ? '' : v }))
  const name = (id: string) => (id === me ? 'You' : displayName(data?.users[id]))
  const names = groupNames(data?.groups ?? [])

  const items: Item[] = !data ? [] : [
    ...data.ex.filter(e => matches({ title: e.title, day: e.spent_on, people: [e.paid_by, ...(data.inIt[e.id] ?? [])], group: e.group_id }, f))
      .map(e => ({ id: e.id, at: e.created_at || e.spent_on, e })),
    ...data.st.filter(s => matches({ title: `${name(s.from_user_id)} paid ${name(s.to_user_id)}`, day: new Date(s.settled_at).toLocaleDateString('en-CA'),
      people: [s.from_user_id, s.to_user_id], group: s.group_id }, f)).map(s => ({ id: s.id, at: s.settled_at, s })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  const spent = items.reduce((t, i) => t + (i.e ? toCentsN(i.e.cad_amount) : 0), 0)
  const filtered = JSON.stringify(f) !== JSON.stringify(ANY)

  return (
    <main className="app">
      <header className="top"><button className="icon-btn" aria-label="Back" onClick={() => back('/activity')}>←</button><h1>Search</h1>
        {filtered && <button className="link-btn" onClick={() => setF(ANY)}>Clear</button>}</header>
      <input className="input search" type="search" autoFocus placeholder="🔍  Words in the title or a name" value={f.text}
        onChange={e => set('text', e.target.value)} aria-label="Search words" />
      <div className="date-range">
        <label><span className="muted small">From</span><input className="input" type="date" value={f.from} max={f.to || undefined} onChange={e => set('from', e.target.value)} /></label>
        <label><span className="muted small">To</span><input className="input" type="date" value={f.to} min={f.from || undefined} onChange={e => set('to', e.target.value)} /></label>
      </div>
      {data && <>
        <div className="pick-rail" role="group" aria-label="Person">
          {Object.values(data.users).filter(u => u.id !== me).map(u => (
            <button key={u.id} type="button" className="pick" aria-pressed={f.person === u.id} onClick={() => set('person', u.id)}>
              <Avatar user={u} size={20} /> {displayName(u).split(' ')[0]}</button>
          ))}
        </div>
        <div className="pick-rail" role="group" aria-label="Group">
          <button type="button" className="pick group" aria-pressed={f.group === 'none'} onClick={() => set('group', 'none')}>👤 No group</button>
          {data.groups.map(g => <button key={g.id} type="button" className="pick group" aria-pressed={f.group === g.id} onClick={() => set('group', g.id)}>{g.emoji} {g.name}</button>)}
        </div>
      </>}
      {error && <Oops error={error} retry={reload} />}
      {!data && !error && <Skeleton hero={false} rows={6} />}
      {data && <p className="muted small">{items.length} result{items.length === 1 ? '' : 's'}{spent ? ` · ${formatCAD(spent)} in expenses` : ''}</p>}
      <ul className="list">
        {items.map((i, n) => i.e ? (
          <li key={i.id} style={vars(n)}>
            <button className="row" onClick={() => go(`/e/${i.e!.id}`)}>
              <span className="emoji">{catEmoji(i.e.category)}</span>
              <span className="main">
                <span className="title">{i.e.title}</span>
                <span className="sub">{name(i.e.paid_by)} paid · {i.e.group_id ? names[i.e.group_id] ?? 'A group' : 'No group'} · <i className="when">{when(i.e.spent_on, i.e.created_at)}</i></span>
              </span>
              <span className="end num"><strong>{formatCAD(toCentsN(i.e.cad_amount))}</strong></span>
            </button>
          </li>
        ) : (
          <PaymentRow key={i.id} me={me} s={i.s!} who={name} group={groupLabel(i.s!, names)} onOpen={() => setPay(i.s!)} style={vars(n)} />
        ))}
      </ul>
      {pay && <PaymentSheet me={me} s={pay} who={name} group={groupLabel(pay, names)}
        onClose={() => setPay(null)} onDone={() => { setPay(null); reload() }} />}
    </main>
  )
}

/* ---------------- Groups ---------------- */

const COLOURS = ['#A594FF', '#FF7A1A', '#4D9BFF', '#FFBF3C', '#FF4D6D']
const EMOJIS = ['🏠', '✈️', '🍕', '🚗', '🎉', '💼', '👥', '🏕️']

export function Groups({ me }: { me: string }) {
  const { data, error, reload } = useLoad(async () => {
    const groups = await api.myGroups(me)
    const nets = await Promise.all(groups.map(g => api.groupBalances(g.id).then(n => n[me] ?? 0)))
    return groups.map((g, i) => ({ ...g, net: nets[i] }))
  }, [me])
  const [creating, setCreating] = useState(false)

  return (
    <main className="app">
      <Title action={<button className="btn small" onClick={() => setCreating(true)}>＋ New</button>}>Groups</Title>
      {error && <Oops error={error} retry={reload} />}
      {!data && !error && <Skeleton hero={false} />}
      {data && !data.length && <div className="empty"><span style={{ fontSize: 40 }}>🏕️</span><strong>No groups yet</strong>
        <span className="muted">Make one for your apartment, a trip, or anything shared.</span>
        <button className="btn" onClick={() => setCreating(true)}>Create your first group</button></div>}
      <div className="album-grid">
        {data?.map((g, i) => (
          <button key={g.id} className="album" style={{ ...vars(i), '--c': g.colour || '#A594FF' } as React.CSSProperties} onClick={() => go(`/g/${g.id}`)}>
            <span className="album-art">{g.emoji}</span>
            <span className="album-meta">
              <span className="title">{g.name}</span>
              <span className={`small num ${g.net > 0 ? 'pos' : g.net < 0 ? 'neg' : 'muted'}`}>
                {g.net === 0 ? 'settled up' : `${g.net > 0 ? "you're owed" : 'you owe'} ${formatCAD(Math.abs(g.net))}`}
              </span>
            </span>
          </button>
        ))}
      </div>
      {creating && <NewGroup me={me} onClose={() => setCreating(false)} />}
    </main>
  )
}

/** New-group sheet. Used by the Groups tab (opens the group) and Add expense (picks it). */
export function NewGroup({ me, onClose, onCreated }: { me: string; onClose: () => void; onCreated?: (g: Group) => void }) {
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('🏠')
  const [colour, setColour] = useState(COLOURS[0])
  const [error, setError] = useState('')
  async function save(e: React.FormEvent) {
    e.preventDefault()
    try {
      const g = await api.createGroup(name.trim(), emoji, me, colour)
      if (onCreated) onCreated(g); else go(`/g/${g.id}`)
    } catch (err) { setError((err as Error).message) }
  }
  return (
    <Sheet onClose={onClose}>
      <form onSubmit={save} className="stack">
        <h2 style={{ margin: 0 }}>New group</h2>
        <input className="input" autoFocus required maxLength={40} placeholder="Group name, e.g. Roommates" value={name} onChange={e => setName(e.target.value)} aria-label="Group name" />
        <div className="chips" role="radiogroup" aria-label="Icon">
          {EMOJIS.map(x => <button type="button" key={x} role="radio" aria-checked={emoji === x} className="chip" onClick={() => setEmoji(x)}>{x}</button>)}
        </div>
        <div className="chips" role="radiogroup" aria-label="Colour">
          {COLOURS.map(c => <button type="button" key={c} role="radio" aria-checked={colour === c} aria-label={c} className="swatch" style={{ background: c }} onClick={() => setColour(c)} />)}
        </div>
        {error && <p className="error">{error}</p>}
        <button className="btn block" disabled={!name.trim()}>Create group</button>
      </form>
    </Sheet>
  )
}

/* ---------------- Insights ---------------- */

const PALETTE = ['#A594FF', '#FF7A1A', '#4D9BFF', '#FFBF3C', '#FF4D6D', '#8A8A8A']
const monthKey = (d: string) => d.slice(0, 7)
const monthName = (k: string) => new Date(k + '-15').toLocaleString('en-CA', { month: 'short' })

/** All Insights numbers, worked out once per load (not during render). */
async function loadInsights(me: string) {
  const [ex, splits, st, groups] = await Promise.all([api.allExpenses(), api.allSplits(), api.settlements(me, 20), api.myGroups(me)])
  const users = byId(await api.users([...new Set([...splits.map(s => s.userId), ...st.flatMap(s => [s.from_user_id, s.to_user_id])].filter(id => id !== me))]))
  const mine = new Map(splits.filter(s => s.userId === me).map(s => [s.expenseId, s.cents]))
  const share = (list: Expense[]) => list.reduce((s, e) => s + (mine.get(e.id) ?? 0), 0)
  const thisMonth = monthKey(new Date().toLocaleDateString('en-CA'))
  const inMonth = ex.filter(e => monthKey(e.spent_on) === thisMonth)
  const myMonth = share(inMonth)
  const totalMonth = inMonth.reduce((s, e) => s + toCentsN(e.cad_amount), 0)

  const catTotals: Record<string, Cents> = {}
  for (const e of inMonth) { const c = mine.get(e.id); if (c) catTotals[e.category] = (catTotals[e.category] ?? 0) + c }
  const cats = Object.entries(catTotals).sort((a, b) => b[1] - a[1])
  const stops: string[] = []
  cats.reduce((from, [, c], i) => { const to = from + (c / myMonth) * 100; stops.push(`${PALETTE[i % PALETTE.length]} ${from}% ${to}%`); return to }, 0)

  const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 5 + i); return monthKey(d.toLocaleDateString('en-CA')) })
  const perMonth = months.map(k => share(ex.filter(e => monthKey(e.spent_on) === k)))

  const counts: Record<string, number> = {}
  for (const s of splits) if (s.userId !== me && mine.has(s.expenseId)) counts[s.userId] = (counts[s.userId] ?? 0) + 1
  const together = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5)

  return { st, users, groups: groupNames(groups), myMonth, totalMonth, cats, donut: stops.join(', '), months, perMonth, maxMonth: Math.max(1, ...perMonth), together }
}

export function Insights({ me }: { me: string }) {
  const { data, error, reload } = useLoad(() => loadInsights(me), [me])
  const [pay, setPay] = useState<Settlement | null>(null)
  if (error) return <main className="app"><Title>Insights</Title><Oops error={error} retry={reload} /></main>
  if (!data) return <main className="app"><Title>Insights</Title><Skeleton /></main>
  const { myMonth, totalMonth, cats, donut, months, perMonth, maxMonth, together } = data
  const who = (id: string) => (id === me ? 'You' : displayName(data.users[id]))

  return (
    <main className="app">
      <Title>Insights</Title>
      <section className="hero-card">
        <div className="eyebrow">Your share this month</div>
        <div className="amount num" style={{ color: 'var(--violet)' }}>{formatCAD(myMonth)}</div>
        <div className="muted small">of {formatCAD(totalMonth)} spent across your groups</div>
      </section>

      <h2 className="section-title">You</h2>
      <ScoreCard me={me} />

      {!!cats.length && <>
        <h2 className="section-title">By category</h2>
        <div className="card donut-card">
          <div className="donut" style={{ background: `conic-gradient(${donut})` }} role="img" aria-label="Spending by category" />
          <ul className="legend">
            {cats.map(([cat, c], i) => (
              <li key={cat}><i style={{ background: PALETTE[i % PALETTE.length] }} />{catEmoji(cat)} {cat}<span className="num muted">{formatCAD(c)}</span></li>
            ))}
          </ul>
        </div>
      </>}

      <h2 className="section-title">Month by month</h2>
      <div className="card months">
        {months.map((k, i) => (
          <div key={k} className="month">
            <span className="num small muted">{perMonth[i] ? formatCAD(perMonth[i]).replace('.00', '') : ''}</span>
            <div className="month-bar" style={{ height: `${(perMonth[i] / maxMonth) * 100}%`, animationDelay: `${i * 50}ms` }} />
            <span className="small">{monthName(k)}</span>
          </div>
        ))}
      </div>

      {!!together.length && <>
        <h2 className="section-title">Who you split with most</h2>
        <ul className="list">
          {together.map(([id, n], i) => (
            <li key={id} style={vars(i)}>
              <button className="row" onClick={() => go(`/p/${id}`)}>
                <span className="main"><span className="title">{displayName(data.users[id])}</span></span>
                <span className="end muted">{n} expense{n === 1 ? '' : 's'} →</span>
              </button>
            </li>
          ))}
        </ul>
      </>}

      {!!data.st.length && <>
        <h2 className="section-title">Settlement history</h2>
        <ul className="list">
          {data.st.map((s, i) => (
            <PaymentRow key={s.id} me={me} s={s} who={who} group={groupLabel(s, data.groups)} onOpen={() => setPay(s)} style={vars(i)} />
          ))}
        </ul>
      </>}
      {pay && <PaymentSheet me={me} s={pay} who={who} group={groupLabel(pay, data.groups)}
        onClose={() => setPay(null)} onDone={() => { setPay(null); reload() }} />}
    </main>
  )
}

/* ---------------- Profile ---------------- */

/** Everything I can see, as one CSV: expenses (with my share) then payments. */
async function exportCSV(me: string) {
  const [ex, splits, st, groups] = await Promise.all([api.allExpenses(), api.allSplits(), api.settlements(me), api.myGroups(me)])
  const users = byId(await api.users([...new Set([...ex.map(e => e.paid_by), ...st.flatMap(s => [s.from_user_id, s.to_user_id])])]))
  const gName = groupNames(groups)
  const mine = new Map(splits.filter(s => s.userId === me).map(s => [s.expenseId, s.cents]))
  const who = (id: string) => (id === me ? 'You' : displayName(users[id]))
  const money = (c: Cents) => (c / 100).toFixed(2)
  const csv = toCSV([
    ['Type', 'Date', 'Description', 'Category', 'Group', 'Paid by / From', 'To', 'Amount (CAD)', 'Original amount', 'Currency', 'My share (CAD)'],
    ...ex.map(e => ['Expense', e.spent_on, e.title, e.category, e.group_id ? gName[e.group_id] ?? '' : '', who(e.paid_by), '',
      money(toCentsN(e.cad_amount)), String(e.total_amount), e.currency, money(mine.get(e.id) ?? 0)]),
    ...st.map(s => ['Payment', s.settled_at.slice(0, 10), `Settle up (${s.method})`, '', s.group_id ? gName[s.group_id] ?? '' : '',
      who(s.from_user_id), who(s.to_user_id), money(toCentsN(s.amount)), '', 'CAD', '']),
  ])
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })),
    download: `chipin-export-${new Date().toLocaleDateString('en-CA')}.csv`,
  })
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function Profile({ me }: { me: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [user, ex, groups] = await Promise.all([api.me(me), api.allExpenses(), api.myGroups(me)])
    return { user, expenses: ex.length, groups: groups.length }
  }, [me])
  const [hide, setHide] = useState(() => localStorage.getItem('hideBalances') === '1')
  const [msg, setMsg] = useState('')
  const [pwDone, setPwDone] = useState(false)
  const install = useInstall()
  const [howTo, setHowTo] = useState(false)
  const [bye, setBye] = useState(false)
  const [currency, setCurrency] = useState(() => localStorage.getItem('currency') || 'CAD')
  const [sound, setSound] = useState(() => localStorage.getItem('sound') !== 'off')
  const [popups, setPopups] = useState(() => localStorage.getItem('popups') !== 'off')
  const [mute, setMute] = useState<string[] | null>(null) // null: as saved
  const [photoBusy, setPhotoBusy] = useState(false)

  async function photo(file?: File) {
    if (!file) return
    setPhotoBusy(true); setMsg('')
    try { await api.setPhoto(me, await toJpegBase64(file, 512)); toast('Photo updated', { icon: '📷' }); reload() }
    catch (e) { setMsg((e as Error).message) }
    setPhotoBusy(false)
  }
  async function dropPhoto() {
    try { await api.removePhoto(me); reload() } catch (e) { setMsg((e as Error).message) }
  }
  function muteKinds(m: string[]) {
    setMute(m)
    api.updateMe(me, { push_mute: m }).catch((e: Error) => { setMute(null); setMsg(e.message) })
  }

  async function save(field: 'name' | 'username' | 'interac_contact', raw: string) {
    const value = field === 'username' ? raw.toLowerCase().replace(/[^a-z0-9_]/g, '') : raw.trim()
    if (!data || value === (data.user[field] ?? '')) return
    try { await api.updateMe(me, { [field]: value || null }); setMsg(''); toast('Saved', { icon: '✅' }); reload() } catch (e) { setMsg((e as Error).message) }
  }
  const field = (label: string, key: 'name' | 'username' | 'interac_contact', placeholder: string, hint?: string) => data && (
    <label className="field"><span>{label}</span>
      <input className="input" defaultValue={data.user[key] ?? ''} placeholder={placeholder} onBlur={e => save(key, e.target.value)} />
      {hint && <span className="muted small">{hint}</span>}
    </label>
  )

  return (
    <main className="app">
      <header className="top">
        <button className="icon-btn" aria-label="Back" onClick={() => back('/')}>←</button>
        <h1>Profile</h1>
      </header>
      {error && <Oops error={error} retry={reload} />}
      {!data && !error && <Skeleton />}
      {data && <>
        <section className="hero-card" style={{ textAlign: 'center' }}>
          <label className={`avatar-pick${photoBusy ? ' busy' : ''}`} aria-label="Change your photo">
            <Avatar user={data.user} size={76} />
            <span className="avatar-edit" aria-hidden>📷</span>
            <input type="file" accept="image/*" hidden disabled={photoBusy} onChange={e => photo(e.target.files?.[0])} />
          </label>
          <div className="title" style={{ fontSize: 20, fontWeight: 800 }}>{displayName(data.user)}</div>
          {data.user.username && <div className="small" style={{ color: 'var(--violet)' }}>@{data.user.username}</div>}
          <div className="muted small">{data.user.email}</div>
          {data.user.avatar_url && <button className="link-btn muted" onClick={dropPhoto}>Remove photo</button>}
          <div className="stats">
            <div><b className="num">{data.expenses}</b><span>expenses</span></div>
            <div><b className="num">{data.groups}</b><span>groups</span></div>
          </div>
        </section>

        <h2 className="section-title">You</h2>
        <div className="card" style={{ padding: '4px 16px' }}>
          {field('Name', 'name', 'Your name')}
          {field('Username', 'username', 'yourname', 'Friends can find you by @username')}
          {field('Interac e-Transfer contact', 'interac_contact', 'Email or phone', 'Shown to people settling up with you')}
          {msg && <p className="muted small">{msg}</p>}
        </div>

        <h2 className="section-title">Preferences</h2>
        <div className="card toggle-row">
          <span>Currency for new expenses<span className="muted small" style={{ display: 'block' }}>Balances always add up in CAD</span></span>
          <select className="input" style={{ width: 'auto' }} aria-label="Currency for new expenses" value={currency}
            onChange={e => { setCurrency(e.target.value); localStorage.setItem('currency', e.target.value) }}>
            {CURRENCIES.map(c => <option key={c}>{c}</option>)}
          </select>
        </div>
        <label className="card toggle-row" style={{ marginTop: 8 }}>
          <span>Coin sound<span className="muted small" style={{ display: 'block' }}>When money is added or paid while ChipIn is open</span></span>
          <input type="checkbox" role="switch" checked={sound} onChange={e => { setSound(e.target.checked); localStorage.setItem('sound', e.target.checked ? 'on' : 'off'); if (e.target.checked) coin() }} />
        </label>
        <label className="card toggle-row" style={{ marginTop: 8 }}>
          <span>Pop-ups inside the app<span className="muted small" style={{ display: 'block' }}>Screens update by themselves either way</span></span>
          <input type="checkbox" role="switch" checked={popups} onChange={e => { setPopups(e.target.checked); localStorage.setItem('popups', e.target.checked ? 'on' : 'off') }} />
        </label>

        <h2 className="section-title">Password</h2>
        <div className="card" style={{ padding: 16 }}>
          <PasswordForm cta="Change password" onDone={() => setPwDone(true)} />
          {pwDone && <p className="pos small" role="status" style={{ marginBottom: 0 }}>Password changed.</p>}
        </div>

        <Alerts iosBrowser={install.show && install.how === 'ios'} mute={mute ?? data.user.push_mute ?? []} onMute={muteKinds} />

        <h2 className="section-title">Privacy</h2>
        <label className="card toggle-row">
          <span>Hide balances on Home</span>
          <input type="checkbox" role="switch" checked={hide} onChange={e => { setHide(e.target.checked); localStorage.setItem('hideBalances', e.target.checked ? '1' : '0') }} />
        </label>

        <h2 className="section-title">Your data</h2>
        <div className="card" style={{ padding: 16 }}>
          <p className="muted small" style={{ marginTop: 0 }}>Every expense and payment you can see, with your share, as a spreadsheet (CSV). Works in Excel, Numbers, Google Sheets, or to hand to an AI assistant.</p>
          <button className="btn block" onClick={() => exportCSV(me).catch(e => setMsg((e as Error).message))}>Download my data (CSV)</button>
        </div>

        <h2 className="section-title">Tools</h2>
        <ul className="list">
          {install.show && <li><button className="row" onClick={() => (install.how ? setHowTo(true) : install.prompt())}><span className="emoji">📲</span><span className="main"><span className="title">Install the app</span><span className="sub">Home screen icon, opens full screen</span></span><span className="end muted">→</span></button></li>}
          <li><button className="row" onClick={() => go('/import')}><span className="emoji">📥</span><span className="main"><span className="title">Import from Splitwise</span><span className="sub">Start with your current balances</span></span><span className="end muted">→</span></button></li>
          <li><button className="row" onClick={() => go('/shortcut')}><span className="emoji">🚕</span><span className="main"><span className="title">Auto-add Uber rides</span><span className="sub">iPhone Shortcut, one tap to save</span></span><span className="end muted">→</span></button></li>
          <li><button className="row" onClick={() => go('/wrapped')}><span className="emoji">🎁</span><span className="main"><span className="title">Your Wrapped</span><span className="sub">Your year in splits</span></span><span className="end muted">→</span></button></li>
        </ul>
        <Templates me={me} />
        {howTo && install.how && <InstallSheet how={install.how} onClose={() => setHowTo(false)} />}

        <button className="btn ghost block" style={{ marginTop: 24, color: 'var(--neg)' }} onClick={async () => { await disablePush().catch(() => {}); go('/', true); supabase.auth.signOut() }}>Sign out</button>
        <button className="link-btn muted" style={{ display: 'block', margin: '12px auto 0' }} onClick={() => setBye(true)}>Delete my account</button>
        {bye && <DeleteAccount onClose={() => setBye(false)} />}
        <p className="muted small" style={{ textAlign: "center" }}>ChipIn for web</p>
      </>}
    </main>
  )
}

/** Delete my account (030): only once I'm square with everyone. The others keep our history as "Deleted user". */
function DeleteAccount({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run() {
    setBusy(true); setError('')
    try {
      await api.deleteAccount()
      await disablePush().catch(() => {})
      go('/', true)
      await supabase.auth.signOut()
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Sheet onClose={onClose}>
      <h2 style={{ margin: '0 0 6px' }}>Delete your account?</h2>
      <p className="muted" style={{ marginTop: 0 }}>You leave all your groups, and your name, username and Interac contact are wiped. Expenses you shared stay with the others, shown as “Deleted user”. You need to be settled up with everyone first. This can't be undone.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="stack">
        <button className="btn block danger-fill" disabled={busy} onClick={run}>{busy ? 'Deleting…' : 'Delete my account'}</button>
        <button className="btn ghost block" onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

/** "Notifications on this phone" (027). An iPhone only offers them once ChipIn is on the Home Screen. */
const KINDS = [
  ['expenses', 'Expenses', 'Added, changed or deleted'], ['payments', 'Payments', 'Recorded or removed'],
  ['comments', 'Comments', "On expenses you're in"], ['groups', 'Groups', 'People joining, groups deleted'],
] as const

function Alerts({ iosBrowser, mute, onMute }: { iosBrowser: boolean; mute: string[]; onMute: (m: string[]) => void }) {
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => { pushOn().then(setOn).catch(() => {}) }, [])
  if (!pushSupported() && !iosBrowser) return null
  async function flip(want: boolean) {
    setBusy(true); setMsg('')
    try { await (want ? enablePush() : disablePush()); setOn(want) } catch (e) { setMsg((e as Error).message) }
    setBusy(false)
  }
  return <>
    <h2 className="section-title">Alerts</h2>
    {pushSupported() ? (
      <label className="card toggle-row">
        <span>Notifications on this phone<span className="muted small" style={{ display: 'block' }}>New expenses, payments and comments</span></span>
        <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={e => flip(e.target.checked)} />
      </label>
    ) : <p className="card muted small" style={{ padding: 16, margin: 0 }}>Add ChipIn to your Home Screen first, then turn alerts on here.</p>}
    {on && (
      <div className="card" style={{ padding: '0 16px', marginTop: 8 }}>
        <p className="muted small" style={{ margin: '12px 0 0' }}>Which alerts you get, on every phone you use:</p>
        {KINDS.map(([k, label, sub]) => (
          <label key={k} className="toggle-row kind">
            <span>{label}<span className="muted small" style={{ display: 'block' }}>{sub}</span></span>
            <input type="checkbox" role="switch" checked={!mute.includes(k)} onChange={e => onMute(e.target.checked ? mute.filter(x => x !== k) : [...mute, k])} />
          </label>
        ))}
      </div>
    )}
    {msg && <p className="error small" role="alert">{msg}</p>}
  </>
}

/** Quick-add templates (expense_templates, migration 013): made from Add expense, removed here. */
function Templates({ me }: { me: string }) {
  const { data, reload } = useLoad(() => api.templates(me), [me])
  if (!data?.length) return null
  return (
    <>
      <h2 className="section-title">Quick-add templates</h2>
      <ul className="list">
        {data.map(t => (
          <li key={t.id} className="row" style={{ cursor: 'default' }}>
            <span className="emoji">{catEmoji(t.category)}</span>
            <span className="main"><span className="title">{t.title}</span><span className="sub">{t.category} · split {t.split_type === 'equal' ? 'equally' : t.split_type}</span></span>
            <button className="link-btn muted" aria-label={`Delete template ${t.title}`} onClick={() => api.deleteTemplate(t.id).then(reload)}>✕</button>
          </li>
        ))}
      </ul>
    </>
  )
}
