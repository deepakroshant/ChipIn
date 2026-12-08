import { useState } from 'react'
import { formatCAD, type Cents } from './money'
import { api, displayName, toCentsN, type AppUser, type Settlement } from './supabase'
import { Avatar, Oops, PaymentRow, PaymentSheet, SettleSheet, Skeleton, back, catEmoji, go, groupLabel, toast, useCountUp, useLoad } from './ui'

// Same list as the iOS BankApp (Services/SettlementService.swift): app link + website fallback.
const BANKS = [
  ['TD', 'tdct://', 'https://www.td.com/ca/en/personal-banking'],
  ['RBC', 'rbcmobile://', 'https://www.rbcroyalbank.com/ways-to-bank/online-banking/'],
  ['Scotiabank', 'scotiabank://', 'https://www.scotiabank.com/ca/en/personal.html'],
  ['BMO', 'bmo://', 'https://www.bmo.com/en-ca/main/personal/online-banking/'],
  ['CIBC', 'cibc://', 'https://www.cibc.com/en/personal-banking/ways-to-bank/online-banking.html'],
  ['Tangerine', 'tangerine://', 'https://www.tangerine.ca/en/'],
  ['EQ Bank', 'eqbank://', 'https://www.eqbank.ca/'],
  ['Wealthsimple', 'wealthsimple://', 'https://www.wealthsimple.com/en-ca'],
] as const

/** You and one friend: the balance, every shared expense and payment, settle / remind / pay. Port of PersonDetailView.swift. */
export default function Person({ me, id }: { me: string; id: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [[user], nets, ex, splits, st, groups] = await Promise.all([api.users([id]), api.balances(), api.allExpenses(), api.allSplits(), api.settlements(me), api.myGroups(me)])
    const share = (eid: string, uid: string) => splits.find(s => s.expenseId === eid && s.userId === uid)?.cents
    const rows = ex.flatMap(e => {
      // + = they owe me for this one
      if (e.paid_by === me && share(e.id, id) !== undefined) return [{ e, delta: share(e.id, id)! }]
      if (e.paid_by === id && share(e.id, me) !== undefined) return [{ e, delta: -share(e.id, me)! }]
      return []
    })
    const pays = st.filter(s => (s.from_user_id === id && s.to_user_id === me) || (s.from_user_id === me && s.to_user_id === id))
    return { user: user as AppUser | undefined, net: nets[id] ?? 0, rows, pays, groups: Object.fromEntries(groups.map(g => [g.id, g.name])) as Record<string, string> }
  }, [me, id])
  const [settle, setSettle] = useState(false)
  const [pay, setPay] = useState<Settlement | null>(null)
  const shown = useCountUp(data?.net ?? 0)

  if (error) return <main className="app"><Top title="Friend" /><Oops error={error} retry={reload} /></main>
  if (!data) return <main className="app"><Top title="" /><Skeleton /></main>
  const { user, net } = data
  const first = displayName(user).split(' ')[0]
  const meUser: AppUser = { id: me, name: 'You', username: null, email: '', interac_contact: null }
  const who = (uid: string) => (uid === me ? 'You' : first)

  async function remind() {
    const text = `Hey ${first}, quick reminder: you owe me ${formatCAD(net)} on ChipIn.`
    try {
      if (navigator.share) await navigator.share({ text })
      else { await navigator.clipboard.writeText(text); toast('Reminder copied. Paste it in your chat.', { icon: '📋' }) }
    } catch { /* share sheet closed */ }
  }

  return (
    <main className="app">
      <Top title={displayName(user)} user={user} />
      <section className={`hero-card${net < 0 ? ' is-neg' : ''}`}>
        <div className="eyebrow">{net > 0 ? `${first} owes you` : net < 0 ? `You owe ${first}` : 'Balance'}</div>
        <div className={`amount num ${net > 0 ? 'pos' : net < 0 ? 'neg' : ''}`}>{net === 0 ? 'All square ✨' : formatCAD(Math.abs(shown))}</div>
        {user?.username && <div className="muted small">@{user.username}</div>}
        <div className="hero-actions" style={{ marginTop: 14, gridTemplateColumns: net > 0 ? '1fr 1fr' : '1fr' }}>
          <button className="btn" disabled={!net} onClick={() => setSettle(true)}>✅ Settle up</button>
          {net > 0 && <button className="btn ghost" onClick={remind}>📣 Remind</button>}
        </div>
      </section>

      {net < 0 && <>
        <h2 className="section-title">Pay {first} by e-Transfer</h2>
        <div className="card" style={{ padding: 14 }}>
          <p className="muted small" style={{ marginTop: 0 }}>
            {user?.interac_contact ? <>Send {formatCAD(-net)} to <b style={{ color: 'var(--text)' }}>{user.interac_contact}</b>, then tap Settle up to record it.</>
              : <>{first} hasn't added an Interac contact yet. Ask them for it, or use their email.</>}
          </p>
          <div className="bank-grid">
            {BANKS.map(([name, app, web]) => (
              <span key={name} className="bank">
                <a href={app}>{name}</a>
                <a className="muted small" href={web} target="_blank" rel="noreferrer">website</a>
              </span>
            ))}
          </div>
        </div>
      </>}

      <h2 className="section-title">Between you two</h2>
      <ul className="list">
        {data.rows.map(({ e, delta }, i) => (
          <li key={e.id} style={{ '--i': i } as React.CSSProperties}>
            <button className="row" onClick={() => go(`/e/${e.id}`)}>
              <span className="emoji">{catEmoji(e.category)}</span>
              <span className="main">
                <span className="title">{e.title}</span>
                <span className="sub">{e.paid_by === me ? 'You paid' : `${first} paid`} {formatCAD(toCentsN(e.cad_amount))} · {new Date(e.spent_on + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</span>
              </span>
              <Delta cents={delta} who={first} />
            </button>
          </li>
        ))}
        {data.pays.map(s => (
          <PaymentRow key={s.id} me={me} s={s} who={who} group={groupLabel(s, data.groups)} onOpen={() => setPay(s)} />
        ))}
      </ul>
      {!data.rows.length && !data.pays.length && <p className="muted">Nothing shared with {first} yet.</p>}

      {settle && user && (
        <SettleSheet me={me} cents={Math.abs(net)} from={net > 0 ? user : meUser} to={net > 0 ? meUser : user}
          onClose={() => setSettle(false)} onDone={() => { setSettle(false); reload() }} />
      )}
      {pay && <PaymentSheet me={me} s={pay} who={who} group={groupLabel(pay, data.groups)}
        onClose={() => setPay(null)} onDone={() => { setPay(null); reload() }} />}
    </main>
  )
}

function Delta({ cents, who }: { cents: Cents; who: string }) {
  if (!cents) return <span className="end muted">not involved</span>
  return (
    <span className={`end num ${cents > 0 ? 'pos' : 'neg'}`}>
      {cents > 0 ? `${who} owes` : 'you owe'}<strong>{formatCAD(Math.abs(cents))}</strong>
    </span>
  )
}

function Top({ title, user }: { title: string; user?: AppUser }) {
  return (
    <header className="top">
      <button className="icon-btn" aria-label="Back" onClick={() => back('/')}>←</button>
      {user && <Avatar user={user} size={36} />}
      <h1>{title}</h1>
    </header>
  )
}
