// Extra screens: Wrapped (year recap + ChipIn Score + personality), Splitwise import, Uber Shortcut guide, first-run onboarding.
import { useState } from 'react'
import { chipScore, formatCAD, personality, simplifyDebts, splitwiseBalances, type Cents } from './money'
import { api, displayName, toCentsN, type AppUser } from './supabase'
import { Mascot, back, catEmoji, go, useLoad } from './ui'

const today = () => new Date().toLocaleDateString('en-CA')

/** Everything the score, personality and Wrapped need, from data I can already see. */
export async function loadYou(me: string) {
  const [ex, splits, st, groups, nets] = await Promise.all([api.allExpenses(), api.allSplits(), api.settlements(me), api.myGroups(me), api.balances()])
  const mine = new Map(splits.filter(s => s.userId === me).map(s => [s.expenseId, s.cents]))
  const involved = ex.filter(e => e.paid_by === me || mine.has(e.id))
  const iOwe = Object.values(nets).filter(c => c < 0).reduce((s, c) => s - c, 0)
  const age = (d: string) => (Date.now() - new Date(d + 'T12:00:00').getTime()) / 864e5
  const myPays = st.filter(s => s.from_user_id === me).map(s => s.settled_at.slice(0, 10)).sort()
  const lastPay = myPays.at(-1) ?? '0000'
  // oldest thing someone else paid for me since my last payment (rough "how long have I owed")
  const debts = ex.filter(e => e.paid_by !== me && mine.has(e.id) && e.spent_on > lastPay).map(e => age(e.spent_on))
  const score = chipScore({
    iOwe, owedEver: ex.filter(e => e.paid_by !== me).reduce((s, e) => s + (mine.get(e.id) ?? 0), 0),
    paymentsMade: myPays.length, recentExpenses: involved.filter(e => age(e.spent_on) <= 30).length, groups: groups.length,
  })
  const persona = personality({ paidCats: ex.filter(e => e.paid_by === me).map(e => e.category), involved: involved.length, oldestDebtDays: iOwe > 0 ? Math.max(0, ...debts) : 0 })

  const year = today().slice(0, 4)
  const yr = involved.filter(e => e.spent_on.startsWith(year))
  const yrShare = yr.reduce((s, e) => s + (mine.get(e.id) ?? 0), 0)
  const cats: Record<string, Cents> = {}
  for (const e of yr) cats[e.category] = (cats[e.category] ?? 0) + (mine.get(e.id) ?? 0)
  const topCat = Object.entries(cats).sort((a, b) => b[1] - a[1])[0]
  const biggest = [...yr].sort((a, b) => b.cad_amount - a.cad_amount)[0]
  const yrIds = new Set(yr.map(e => e.id))
  const buddies: Record<string, number> = {}
  for (const s of splits) if (s.userId !== me && yrIds.has(s.expenseId)) buddies[s.userId] = (buddies[s.userId] ?? 0) + 1
  const [buddyId, buddyN] = Object.entries(buddies).sort((a, b) => b[1] - a[1])[0] ?? []
  const buddy = buddyId ? (await api.users([buddyId]))[0] as AppUser | undefined : undefined
  return { score, persona, year, count: yr.length, yrShare, topCat, biggest, buddy, buddyN: buddyN ?? 0, settles: st.filter(s => s.settled_at.startsWith(year)).length, iOwe }
}

export function ScoreCard({ me }: { me: string }) {
  const { data } = useLoad(() => loadYou(me), [me])
  if (!data) return null
  const { score, persona } = data
  const colour = score.tier === 'Needs work' ? 'var(--neg)' : 'var(--gold)'
  return (
    <>
      <div className="score-row">
        <div className="card score-card" style={{ '--c': colour } as React.CSSProperties}>
          <div className="eyebrow">ChipIn Score</div>
          <div className="score num">{score.score}</div>
          <div className="small" style={{ color: colour, fontWeight: 700 }}>{score.tier}</div>
        </div>
        <div className="card score-card">
          <div className="eyebrow">You are</div>
          <div style={{ fontSize: 30 }}>{persona.emoji}</div>
          <div className="small" style={{ fontWeight: 700 }}>{persona.name}</div>
        </div>
      </div>
      <div className="card" style={{ padding: '6px 16px', marginTop: 10 }}>
        {score.factors.map(f => (
          <div key={f.key} className="factor">
            <span className="small">{f.label}</span>
            <div className="budget-track"><div className="budget-fill" style={{ width: `${Math.round(f.v * 100)}%`, background: colour }} /></div>
            <span className="small muted num">{Math.round(f.v * 100)}%</span>
          </div>
        ))}
        <p className="muted small">{persona.line}</p>
      </div>
      <button className="btn block wrapped-btn" onClick={() => go('/wrapped')}>🎁 Your {data.year} Wrapped</button>
    </>
  )
}

/* ---------------- Wrapped (WrappedView.swift / MonthRecapView.swift) ---------------- */

export function Wrapped({ me }: { me: string }) {
  const { data, error } = useLoad(() => loadYou(me), [me])
  const [i, setI] = useState(0)
  if (error) return <main className="app"><p className="error">{error}</p></main>
  if (!data) return <main className="wrapped"><p className="muted">Wrapping up your year…</p></main>
  const d = data
  const slides: { bg: string; body: React.ReactNode }[] = [
    { bg: '#FF7A1A', body: <><div className="w-kicker">ChipIn Wrapped</div><div className="w-big">{d.year}</div><div className="w-line">Let's see how you split it.</div></> },
    { bg: '#4D9BFF', body: <><div className="w-kicker">Your share this year</div><div className="w-big num">{formatCAD(d.yrShare)}</div><div className="w-line">across {d.count} expense{d.count === 1 ? '' : 's'}</div></> },
    ...(d.topCat ? [{ bg: '#A594FF', body: <><div className="w-kicker">Top category</div><div className="w-big">{catEmoji(d.topCat[0])}</div><div className="w-line">{d.topCat[0]}: {formatCAD(d.topCat[1])} was yours</div></> }] : []),
    ...(d.biggest ? [{ bg: '#FF7A1A', body: <><div className="w-kicker">Biggest bill</div><div className="w-big num">{formatCAD(toCentsN(d.biggest.cad_amount))}</div><div className="w-line">“{d.biggest.title}”</div></> }] : []),
    ...(d.buddy ? [{ bg: '#FFBF3C', body: <><div className="w-kicker">Split partner of the year</div><div className="w-big">🤝</div><div className="w-line">{displayName(d.buddy)}, {d.buddyN} shared expense{d.buddyN === 1 ? '' : 's'}</div></> }] : []),
    { bg: '#A594FF', body: <><div className="w-kicker">Your personality</div><div className="w-big">{d.persona.emoji}</div><div className="w-line"><b>{d.persona.name}</b><br />{d.persona.line}</div></> },
    { bg: '#FFBF3C', body: <><div className="w-kicker">ChipIn Score</div><div className="w-big num">{d.score.score}</div><div className="w-line">{d.score.tier}. {d.settles} payment{d.settles === 1 ? '' : 's'} settled this year.</div><Mascot cents={-d.iOwe || 6000} size={80} /></> },
  ]
  const s = slides[i]
  return (
    <main className="wrapped" style={{ '--bg': s.bg } as React.CSSProperties}
      onClick={() => (i < slides.length - 1 ? setI(i + 1) : back('/insights'))}>
      <div className="w-bars">{slides.map((_, n) => <span key={n} className={n <= i ? 'on' : ''} />)}</div>
      <button className="w-close" aria-label="Close" onClick={e => { e.stopPropagation(); back('/insights') }}>✕</button>
      <div className="w-slide" key={i}>{s.body}</div>
      <div className="w-hint">{i < slides.length - 1 ? 'Tap to continue' : 'Tap to finish'}</div>
    </main>
  )
}

/* ---------------- Import from Splitwise (starting balances) ---------------- */

export function ImportSplitwise({ me }: { me: string }) {
  const groups = useLoad(() => api.myGroups(me), [me])
  const [gid, setGid] = useState('')
  const members = useLoad(() => (gid ? api.members(gid) : Promise.resolve([] as AppUser[])), [gid])
  const [bal, setBal] = useState<Record<string, Cents> | null>(null)
  const [map, setMap] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const people = members.data ?? []

  async function onFile(f?: File) {
    setMsg('')
    if (!f) return
    const b = splitwiseBalances(await f.text())
    if (!b) return setMsg("That doesn't look like a Splitwise export. In Splitwise: open the group → ⚙ → Export as spreadsheet.")
    setBal(b)
    // guess the mapping by first name
    setMap(Object.fromEntries(Object.keys(b).map(n => [n, people.find(p => displayName(p).split(' ')[0].toLowerCase() === n.split(' ')[0].toLowerCase())?.id ?? ''])))
  }

  const nets: Record<string, Cents> = {}
  for (const [n, c] of Object.entries(bal ?? {})) if (map[n]) nets[map[n]] = (nets[map[n]] ?? 0) + c
  const transfers = simplifyDebts(nets)
  const mineT = transfers.filter(t => t.from === me || t.to === me)
  const name = (id: string) => (id === me ? 'you' : displayName(people.find(p => p.id === id)))

  async function run() {
    setBusy(true); setMsg('')
    try {
      for (const t of mineT) {
        await api.createExpense({ title: 'Opening balance from Splitwise', cents: t.cents, paidBy: t.to, groupId: gid, spentOn: today(),
          category: 'Other', splitType: 'exact', shares: [{ userId: t.from, cents: t.cents }] })
      }
      go(`/g/${gid}`, true)
    } catch (e) { setMsg((e as Error).message); setBusy(false) }
  }

  return (
    <main className="app">
      <header className="top"><button className="icon-btn" aria-label="Back" onClick={() => back('/profile')}>←</button><h1>Import from Splitwise</h1></header>
      <ol className="muted small steps">
        <li>In Splitwise, open the group → ⚙ Settings → <b>Export as spreadsheet</b>.</li>
        <li>Pick the ChipIn group it belongs to, then choose that CSV file.</li>
        <li>Match each Splitwise name to a person. ChipIn adds one “Opening balance” per debt so you start where you left off.</li>
      </ol>
      <div className="field"><span>ChipIn group</span>
        <div className="pick-rail" role="radiogroup" aria-label="Group">
          {groups.data?.map(g => <button key={g.id} type="button" role="radio" aria-checked={gid === g.id} className="pick" onClick={() => { setGid(g.id); setBal(null) }}>{g.emoji} {g.name}</button>)}
        </div>
      </div>
      {gid && <label className="btn ghost block" style={{ cursor: 'pointer' }}>📄 Choose Splitwise CSV<input type="file" accept=".csv,text/csv" hidden onChange={e => onFile(e.target.files?.[0])} /></label>}
      {bal && <>
        <h2 className="section-title">Who's who</h2>
        <div className="card" style={{ padding: '4px 16px' }}>
          {Object.entries(bal).map(([n, c]) => (
            <label key={n} className="check">
              <span className="main">{n} <span className={`small num ${c >= 0 ? 'pos' : 'neg'}`}>{c >= 0 ? 'is owed' : 'owes'} {formatCAD(Math.abs(c))}</span></span>
              <select className="input" style={{ width: 140 }} value={map[n] ?? ''} onChange={e => setMap(m => ({ ...m, [n]: e.target.value }))}>
                <option value="">Skip</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.id === me ? 'Me' : displayName(p)}</option>)}
              </select>
            </label>
          ))}
        </div>
        <h2 className="section-title">Will add</h2>
        <ul className="list">
          {mineT.map(t => <li key={t.from + t.to} className="row" style={{ cursor: 'default' }}><span className="main">{name(t.from)} owe{t.from === me ? '' : 's'} {name(t.to)}</span><span className="end num"><strong>{formatCAD(t.cents)}</strong></span></li>)}
        </ul>
        {!mineT.length && <p className="muted small">Nothing between you and the others. Make sure “Me” is matched.</p>}
        {transfers.length > mineT.length && <p className="muted small">Debts between other people aren't added. They can import them from their own account.</p>}
        <button className="btn block" style={{ marginTop: 16 }} disabled={busy || !mineT.length} onClick={run}>{busy ? 'Importing…' : `Add ${mineT.length} opening balance${mineT.length === 1 ? '' : 's'}`}</button>
      </>}
      {msg && <p className="error">{msg}</p>}
    </main>
  )
}

/* ---------------- Uber → roommate split, via iOS Shortcuts ---------------- */

export function ShortcutGuide({ me }: { me: string }) {
  const groups = useLoad(() => api.myGroups(me), [me])
  const [copied, setCopied] = useState('')
  const link = (gid: string) => `${location.origin}/add?amount=[Total]&title=Uber&group=${gid}`
  return (
    <main className="app">
      <header className="top"><button className="icon-btn" aria-label="Back" onClick={() => back('/profile')}>←</button><h1>Auto-add Uber rides</h1></header>
      <p className="muted">Your iPhone can open ChipIn pre-filled every time an Uber receipt lands. You just tap Save.</p>
      <ol className="steps">
        <li>Open <b>Shortcuts</b> → Automation → <b>New</b> → <b>Email</b>. Sender contains <code>uber.com</code>, subject contains <code>trip</code>.</li>
        <li>Add <b>Match Text</b> on the email body with this pattern:<br /><code>(?:Total|CA\$)\s*CA?\$?\s?(\d+\.\d{'{2}'})</code></li>
        <li>Add <b>Get Group from Matched Text</b> (group 1). That's the total.</li>
        <li>Add <b>Open URLs</b> with your group's link below, replacing <code>[Total]</code> with the matched group.</li>
        <li>Set it to <b>Run Immediately</b> if iOS offers it.</li>
      </ol>
      <h2 className="section-title">Your links</h2>
      <ul className="list">
        {groups.data?.map(g => (
          <li key={g.id}>
            <button className="row" onClick={() => navigator.clipboard.writeText(link(g.id)).then(() => setCopied(g.id))}>
              <span className="main"><span className="title">{g.emoji} {g.name}</span><span className="sub" style={{ wordBreak: 'break-all' }}>{link(g.id)}</span></span>
              <span className="end small" style={{ color: 'var(--accent)' }}>{copied === g.id ? 'Copied ✓' : 'Copy'}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">Android: MacroDroid or Tasker can do the same with a notification trigger.</p>
    </main>
  )
}

/* ---------------- First run (OnboardingView.swift) ---------------- */

const STEPS = [
  { emoji: '💸', title: 'Split anything', text: 'Rent, groceries, Ubers. Equally, by amount, by %, by shares, or item by item from a receipt photo.' },
  { emoji: '⚡', title: 'Always know who owes who', text: 'Balances update the moment anyone adds an expense. ChipIn works out the fewest payments to square up.' },
  { emoji: '🏦', title: 'Settle with Interac', text: 'Tap Settle to send an e-Transfer from your bank app, then record it. Free forever, no ads, no limits.' },
  { emoji: '📲', title: 'Put it on your home screen', text: 'iPhone: Share ⎋ → Add to Home Screen. Android: ⋮ → Install app. It opens like a real app.' },
]

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0)
  const s = STEPS[i]
  return (
    <main className="app login glow-top">
      <div className="onboard" key={i}>
        <div className="onboard-emoji">{s.emoji}</div>
        <h1>{s.title}</h1>
        <p className="muted">{s.text}</p>
      </div>
      <div className="w-bars dots">{STEPS.map((_, n) => <span key={n} className={n <= i ? 'on' : ''} />)}</div>
      <button className="btn block" onClick={() => (i < STEPS.length - 1 ? setI(i + 1) : onDone())}>{i < STEPS.length - 1 ? 'Next' : "Let's go"}</button>
      {i < STEPS.length - 1 && <button className="link-btn muted" style={{ justifySelf: 'center', marginTop: 8 }} onClick={onDone}>Skip</button>}
    </main>
  )
}
