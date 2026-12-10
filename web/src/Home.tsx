import { useState } from 'react'
import { formatCAD, type Cents } from './money'
import { api, displayName, toCentsN, type AppUser } from './supabase'
import { Avatar, InstallSheet, Mascot, Oops, SettleSheet, Sheet, Skeleton, balancesHidden, catEmoji, go, useCountUp, useInstall, useLoad } from './ui'

function greeting(h = new Date().getHours()) {
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : h >= 17 && h < 21 ? 'Good evening' : 'Good night'
}

/** Home, ported from HomeView.swift: greeting, net-balance hero with Chip, people rail, quick stats, recent activity. */
export default function Home({ me }: { me: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [user, nets, recent] = await Promise.all([api.me(me), api.balances(), api.allExpenses(3)])
    const people = await api.users([...new Set([...Object.keys(nets), ...recent.map(e => e.paid_by)])])
    return { user, nets, recent, people: Object.fromEntries(people.map(p => [p.id, p])) as Record<string, AppUser> }
  }, [me])
  const [settle, setSettle] = useState<{ other: AppUser; cents: Cents } | null>(null)
  const [picker, setPicker] = useState<'settle' | 'request' | null>(null)
  const install = useInstall()
  const [installOff, setInstallOff] = useState(() => localStorage.getItem('installDismissed') === '1')
  const [howTo, setHowTo] = useState(false)

  const hide = balancesHidden()
  const nets = data?.nets ?? {}
  const owedToMe = Object.values(nets).filter(c => c > 0).reduce((s, c) => s + c, 0)
  const iOwe = Object.values(nets).filter(c => c < 0).reduce((s, c) => s - c, 0)
  const net = owedToMe - iOwe
  const shown = useCountUp(net)
  const money = (c: Cents) => (hide ? '••••' : formatCAD(c))
  const people = Object.entries(nets).filter(([, c]) => c !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  const meUser: AppUser = { id: me, name: 'You', username: null, email: '', interac_contact: null }
  const first = data ? displayName(data.user).split(' ')[0].slice(0, 12) : ''

  return (
    <main className="app glow-top">
      <header className="top">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="muted small">{greeting()}</div>
          <h1 className="hello">{data ? `Hey, ${first} 👋` : 'ChipIn'}</h1>
        </div>
        <button className="round-btn" aria-label="Profile" onClick={() => go('/profile')}>
          {data?.user ? <Avatar user={data.user} size={38} />
            : <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden><circle cx="12" cy="8" r="4" /><path d="M4 21c.6-4.4 3.8-7 8-7s7.4 2.6 8 7z" /></svg>}
        </button>
      </header>

      <section className={`hero-card${net < 0 ? ' is-neg' : ''}`}>
        <div className="hero-row">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Net balance</div>
            <div className={`amount num ${net < 0 ? 'neg' : 'pos'}`}>
              {!data ? '—' : hide ? '••••••' : `${shown < 0 ? '−' : '+'}${formatCAD(Math.abs(shown))}`}
            </div>
            <div className="muted small">{!data ? '\u00a0' : net < 0 ? 'you owe money ↓' : net > 0 ? "you're owed money ↑" : 'all settled up'}</div>
          </div>
          <Mascot cents={net} size={64} explain={!balancesHidden()} />
        </div>
        <div className="hero-actions">
          <button className="btn" onClick={() => go('/add')}>💸 Split</button>
          <button className="btn ghost" onClick={() => setPicker('request')} disabled={!owedToMe}>📥 Request</button>
          <button className="btn ghost" onClick={() => setPicker('settle')} disabled={!people.length}>✅ Settle</button>
        </div>
      </section>

      {error && <Oops error={error} retry={reload} />}
      {!data && !error && <Skeleton hero={false} rows={3} />}

      {!!people.length && data && <>
        <h2 className="section-title">People</h2>
        <div className="rail">
          {people.map(([id, c], i) => (
            <button key={id} className="rail-card" style={{ '--i': i } as React.CSSProperties}
              onClick={() => go(`/p/${id}`)}>
              <Avatar user={data.people[id]} size={30} />
              <span className="rail-name">{displayName(data.people[id]).split(' ')[0]}</span>
              <span className={`rail-amt num ${c > 0 ? 'pos' : 'neg'}`}>{c > 0 ? '↑' : '↓'} {money(Math.abs(c))}</span>
              <span className="muted small">{c > 0 ? 'owes you' : 'you owe'}</span>
            </button>
          ))}
        </div>
      </>}

      {data && <div className="tiles">
        <div className="tile">
          <div className="eyebrow">Owed to you</div>
          <div className="tile-value num pos">{money(owedToMe)}</div>
          <div className="muted small">{owedToMe ? 'from friends' : 'all clear'}</div>
        </div>
        <div className="tile">
          <div className="eyebrow">You owe</div>
          <div className={`tile-value num ${iOwe > 5000 ? 'neg' : 'pos'}`}>{money(iOwe)}</div>
          <div className="muted small">{iOwe ? 'to friends' : 'nothing owed'}</div>
        </div>
      </div>}

      {install.show && !installOff && (
        <ul className="list" style={{ marginTop: 12 }}>
          <li className="row" style={{ cursor: 'default' }}>
            <span className="emoji">📲</span>
            <span className="main"><span className="title">Put ChipIn on your home screen</span><span className="sub">Opens full screen, like an app</span></span>
            <button className="btn small" onClick={() => (install.how ? setHowTo(true) : install.prompt())}>{install.how ? 'How' : 'Install'}</button>
            <button className="link-btn muted" aria-label="Hide this" onClick={() => { localStorage.setItem('installDismissed', '1'); setInstallOff(true) }}>✕</button>
          </li>
        </ul>
      )}
      {howTo && install.how && <InstallSheet how={install.how} onClose={() => setHowTo(false)} />}

      {data && (data.recent.length ? <>
        <div className="top">
          <h2 className="section-title" style={{ flex: 1 }}>Recent activity</h2>
          <button className="link-btn" onClick={() => go('/activity', true, 'tab')}>See all →</button>
        </div>
        <ul className="list">
          {data.recent.map((e, i) => (
            <li key={e.id} style={{ '--i': i } as React.CSSProperties}>
              <button className="row" onClick={() => go(`/e/${e.id}`)}>
                <span className="emoji">{catEmoji(e.category)}</span>
                <span className="main">
                  <span className="title">{e.title}</span>
                  <span className="sub">{e.paid_by === me ? 'You' : displayName(data.people[e.paid_by])} paid</span>
                </span>
                <span className="end num"><strong>{formatCAD(toCentsN(e.cad_amount))}</strong></span>
              </button>
            </li>
          ))}
        </ul>
      </> : !people.length && (
        <div className="empty">
          <Mascot cents={0} size={72} />
          <strong>You're all clear!</strong>
          <span className="muted">Tap + to split your first expense</span>
        </div>
      ))}

      {picker && data && (
        <Sheet onClose={() => setPicker(null)}>
          <h2 style={{ margin: '0 0 12px' }}>{picker === 'settle' ? 'Settle up with…' : 'Remind someone'}</h2>
          <ul className="list" style={{ background: 'var(--elevated)' }}>
            {people.filter(([, c]) => picker === 'settle' || c > 0).map(([id, c]) => {
              const who = data.people[id]
              const remind = async () => {
                const text = `Hey ${displayName(who).split(' ')[0]}, quick reminder: you owe me ${formatCAD(c)} on ChipIn.`
                try { if (navigator.share) await navigator.share({ text }); else await navigator.clipboard.writeText(text) } catch { /* share cancelled */ }
                setPicker(null)
              }
              return (
                <li key={id}>
                  <button className="row" onClick={picker === 'settle' ? () => { setPicker(null); setSettle({ other: who, cents: c }) } : remind}>
                    <span className="main"><span className="title">{displayName(who)}</span></span>
                    <span className={`end num ${c > 0 ? 'pos' : 'neg'}`}>{c > 0 ? 'owes you' : 'you owe'}<strong>{formatCAD(Math.abs(c))}</strong></span>
                  </button>
                </li>
              )
            })}
          </ul>
        </Sheet>
      )}

      {settle && (
        <SettleSheet me={me} cents={Math.abs(settle.cents)}
          from={settle.cents > 0 ? settle.other : meUser} to={settle.cents > 0 ? meUser : settle.other}
          onClose={() => setSettle(null)} onDone={() => { setSettle(null); reload() }} />
      )}
    </main>
  )
}
