import { useState } from 'react'
import { formatCAD, formatMoney, nextDue } from './money'
import { api, displayName, NOT_FOUND, toCentsN, type AppUser } from './supabase'
import { Oops, Sheet, Skeleton, ago, back, catEmoji, go, toJpegBase64, toast, useLoad } from './ui'

// Must match the reactions.emoji check constraint (migration 011, same set as the iOS ReactionsBar).
const EMOJIS = ['👍', '🔥', '😂', '🙏', '💀']

/** One expense: who owes what, reactions, comments, and Edit / Duplicate / Delete. Port of ExpenseDetailView.swift. */
export default function ExpenseScreen({ me, id }: { me: string; id: string }) {
  const { data, error, reload } = useLoad(async () => {
    const [e, splits, comments, reactions] = await Promise.all([api.expense(id), api.splitsOf(id), api.comments(id), api.reactions(id)])
    const [group, users, photo] = await Promise.all([
      e.group_id ? api.group(e.group_id) : Promise.resolve(null),
      api.users([...new Set([e.paid_by, ...splits.map(s => s.userId), ...comments.map(c => c.user_id)])]),
      e.receipt_url ? api.receiptUrl(e.receipt_url).catch(() => '') : Promise.resolve(''),
    ])
    return { e, splits, comments, reactions, group, photo, users: Object.fromEntries(users.map(u => [u.id, u])) as Record<string, AppUser> }
  }, [id])
  const [confirm, setConfirm] = useState(false)
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)

  const top = (
    <header className="top">
      <button className="icon-btn" aria-label="Back" onClick={() => back('/')}>←</button>
      <h1>Expense</h1>
      {data && <button className="link-btn" onClick={() => go(`/edit/${id}`)}>Edit</button>}
    </header>
  )
  if (error) return <main className="app">{top}{error === NOT_FOUND ? <p className="muted">This expense was deleted.</p> : <Oops error={error} retry={reload} />}</main>
  if (!data) return <main className="app">{top}<Skeleton rows={3} /></main>

  const { e } = data
  const name = (uid: string) => (uid === me ? 'You' : displayName(data.users[uid]))
  const day = new Date(e.spent_on + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })
  const added = e.created_at && new Date(e.created_at)
  const date = added ? <>{day} · <i className="when">added {added.toLocaleDateString('en-CA') === e.spent_on ? '' : added.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) + ', '}{added.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} by {name(e.created_by ?? e.paid_by)}</i></> : day
  const mine = (emoji: string) => data.reactions.find(r => r.user_id === me && r.emoji === emoji)
  const run = async (fn: () => Promise<unknown>) => {
    setMsg('')
    try { await fn(); return true } catch (err) { setMsg((err as Error).message); return false }
  }

  async function remove() {
    setBusy(true)
    if (await run(() => api.deleteExpense(id))) { toast(`Deleted “${e.title}”`, { icon: '🗑️' }); back(e.group_id ? `/g/${e.group_id}` : '/') }
    else { setBusy(false); setConfirm(false) }
  }
  async function addPhoto(file?: File) {
    if (!file) return
    setAdding(true)
    if (await run(async () => api.uploadReceipt(id, await toJpegBase64(file)))) reload()
    setAdding(false)
  }
  async function send(ev: React.FormEvent) {
    ev.preventDefault()
    const body = text.trim()
    if (body && await run(() => api.addComment(id, me, body))) { setText(''); reload() }
  }

  return (
    <main className="app">
      {top}
      <section className="hero-card">
        <div className="expense-head">
          <span className="emoji big">{catEmoji(e.category)}</span>
          <div style={{ minWidth: 0 }}>
            <div className="expense-title">{e.title}</div>
            <div className="muted small">{e.category} · {date}</div>
          </div>
        </div>
        <div className="amount num">{formatMoney(toCentsN(e.total_amount), e.currency)}</div>
        <div className="muted small">
          {name(e.paid_by)} paid{data.group ? ` · ${data.group.emoji} ${data.group.name}` : ''}
          {e.currency !== 'CAD' && ` · ${formatCAD(toCentsN(e.cad_amount))} CAD`}
        </div>
        {e.is_recurring && e.recurrence_interval && (
          <div className="small" style={{ marginTop: 8, color: 'var(--gold)' }}>
            🔁 Repeats {e.recurrence_interval} · next {new Date(nextDue(e.spent_on, e.recurrence_interval) + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}{' '}
            <button className="link-btn" onClick={() => run(() => api.setRepeat(id, '')).then(reload)}>Stop</button>
          </div>
        )}
      </section>

      <div className="reactions" role="group" aria-label="Reactions">
        {EMOJIS.map(x => {
          const n = data.reactions.filter(r => r.emoji === x).length
          const r = mine(x)
          return (
            <button key={x} className="reaction" aria-pressed={!!r} aria-label={`React ${x}`}
              onClick={() => run(() => (r ? api.unreact(r.id) : api.react(id, me, x))).then(reload)}>
              {x}{n > 0 && <span className="num">{n}</span>}
            </button>
          )
        })}
      </div>

      <h2 className="section-title">Split</h2>
      <ul className="list">
        {data.splits.map((s, i) => (
          <li key={s.userId} className="row" style={{ cursor: 'default', '--i': i } as React.CSSProperties}>
            <span className="main">
              <span className="title">{name(s.userId)}</span>
              <span className="sub">{s.userId === e.paid_by ? 'paid, own share' : `owes ${e.paid_by === me ? 'you' : name(e.paid_by)}`}</span>
            </span>
            <span className="end num"><strong>{formatMoney(s.cents, e.currency)}</strong></span>
          </li>
        ))}
      </ul>

      <h2 className="section-title">Receipt</h2>
      {data.photo ? (
        <div className="card receipt-card">
          <a href={data.photo} target="_blank" rel="noreferrer"><img src={data.photo} alt={`Receipt for ${e.title}`} /></a>
          <button className="link-btn muted" onClick={() => run(() => api.removeReceipt(id)).then(reload)}>Remove photo</button>
        </div>
      ) : (
        <label className={`btn ghost small receipt-add${adding ? ' busy' : ''}`}>
          {adding ? 'Adding photo…' : e.receipt_url ? '📎 Photo unavailable · add again' : '📎 Add receipt photo'}
          <input type="file" accept="image/*" hidden disabled={adding} onChange={ev => addPhoto(ev.target.files?.[0])} />
        </label>
      )}

      <h2 className="section-title">Comments</h2>
      <ul className="list">
        {data.comments.map(c => (
          <li key={c.id} className="row" style={{ cursor: 'default' }}>
            <span className="main">
              <span className="title">{name(c.user_id)} <span className="muted small">· {ago(c.created_at)}</span></span>
              <span className="sub comment-body">{c.body}</span>
            </span>
            {c.user_id === me && (
              <button className="link-btn muted" aria-label="Delete comment" onClick={() => run(() => api.deleteComment(c.id)).then(reload)}>✕</button>
            )}
          </li>
        ))}
      </ul>
      {!data.comments.length && <p className="muted small" style={{ margin: '0 4px' }}>No comments yet. Say something about it.</p>}
      <form className="comment-form" onSubmit={send}>
        <input className="input" maxLength={500} placeholder="Add a comment…" value={text} onChange={ev => setText(ev.target.value)} aria-label="Comment" />
        <button className="btn" disabled={!text.trim()}>Send</button>
      </form>
      {msg && <p className="error" role="alert">{msg}</p>}

      <div className="expense-actions">
        <button className="btn ghost" onClick={() => go(`/edit/${id}`)}>✏️ Edit</button>
        <button className="btn ghost" onClick={() => go(`/add?dup=${id}`)}>⧉ Duplicate</button>
        {(e.paid_by === me || e.group_id) && <button className="btn ghost danger" onClick={() => setConfirm(true)}>🗑 Delete</button>}
      </div>

      {confirm && (
        <Sheet onClose={() => setConfirm(false)}>
          <h2 style={{ margin: '0 0 6px' }}>Delete “{e.title}”?</h2>
          <p className="muted" style={{ marginTop: 0 }}>It's removed for everyone in the split, with its comments, and balances update right away. This can't be undone.</p>
          <div className="stack">
            <button className="btn block danger-fill" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Delete expense'}</button>
            <button className="btn ghost block" onClick={() => setConfirm(false)}>Cancel</button>
          </div>
        </Sheet>
      )}
    </main>
  )
}
