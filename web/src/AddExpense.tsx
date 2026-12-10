import { useEffect, useRef, useState } from 'react'
import { CURRENCIES, equalSplit, formatCAD, formatMoney, fromCents, itemSplit, parseAddParams, toCadCents, toCents, weightedSplit, type Cents } from './money'
import { api, displayName, toCentsN, type AppUser, type Repeat, type SplitType } from './supabase'
import { NewGroup } from './Tabs'
import { Avatar, CATEGORIES, Oops, Skeleton, back, catEmoji, go, shareGuestLink, takeSharedPhoto, toJpegBase64, toast, useLoad } from './ui'

type Initial = {
  amount: string; title: string; groupId: string; spentOn: string; paidBy: string; category: string
  mode: SplitType; picked: string[] | null; exact: Record<string, string>; repeat: Repeat
  currency: string; rate: string // rate: CAD for 1 unit of currency
}
const REPEATS: [Repeat, string][] = [['', 'Never'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']]
const today = () => new Date().toLocaleDateString('en-CA')
const NONE = 'none' // "No group": split with friends directly
const PICK = 'pick' // "A group" tapped, none chosen yet
type Item = { name: string; cents: Cents; who: string[] | null } // who null = everyone in the split

/**
 * Add, edit (/edit/:id) or duplicate (/add?dup=:id) an expense.
 * Also the target of the iOS Shortcut: /add?amount=&title=&group=&text=
 */
export default function AddExpense({ me, search, editId }: { me: string; search: string; editId?: string }) {
  const params = new URLSearchParams(search)
  const srcId = editId ?? params.get('dup')
  const src = useLoad(async () => {
    if (!srcId) return null
    const [e, splits] = await Promise.all([api.expense(srcId), api.splitsOf(srcId)])
    return { e, splits }
  }, [srcId])

  if (src.error) return <main className="app"><Header title="Expense" onCancel={() => back('/')} /><Oops error={src.error} retry={src.reload} /></main>
  if (srcId && !src.data) return <main className="app"><Header title="Expense" onCancel={() => back('/')} /><Skeleton hero={false} /></main>

  let initial: Initial
  if (src.data) {
    const { e, splits } = src.data
    const equal = splits.every(s => s.type === 'equal')
    initial = {
      amount: fromCents(toCentsN(e.total_amount)), title: e.title, groupId: e.group_id ?? NONE,
      spentOn: editId ? e.spent_on : today(), paidBy: e.paid_by, category: e.category || 'Other',
      // ponytail: percent/shares aren't stored, only the amounts, so those edits open as exact amounts
      mode: equal ? 'equal' : 'exact', picked: splits.map(s => s.userId),
      exact: equal ? {} : Object.fromEntries(splits.map(s => [s.userId, fromCents(s.cents)])),
      repeat: editId && e.is_recurring ? (e.recurrence_interval ?? '') as Repeat : '',
      currency: e.currency || 'CAD', rate: e.currency && e.currency !== 'CAD' ? String(+(e.cad_amount / e.total_amount).toFixed(6)) : '1',
    }
  } else {
    const p = parseAddParams(search)
    const cur = localStorage.getItem('currency') || 'CAD' // Profile → Preferences
    initial = {
      amount: p.cents ? fromCents(p.cents) : '', title: p.title ?? '', groupId: p.groupId ?? '', spentOn: today(),
      paidBy: me, category: 'Other', mode: 'equal', picked: null, exact: {}, repeat: '', currency: cur, rate: cur === 'CAD' ? '1' : '',
    }
  }
  return <ExpenseForm key={srcId ?? 'new'} me={me} initial={initial} editId={editId} shared={params.has('shared')}
    fromShortcut={params.has('text') || params.has('amount')} duplicate={!editId && !!srcId} />
}

function Header({ title, onCancel }: { title: string; onCancel: () => void }) {
  return (
    <header className="top">
      <button className="icon-btn" aria-label="Cancel" onClick={onCancel}>✕</button>
      <h1>{title}</h1>
    </header>
  )
}

function ExpenseForm({ me, initial, editId, fromShortcut, duplicate, shared }: {
  me: string; initial: Initial; editId?: string; fromShortcut: boolean; duplicate: boolean; shared: boolean
}) {
  const [amount, setAmount] = useState(initial.amount)
  const [title, setTitle] = useState(initial.title)
  const [groupId, setGroupId] = useState(initial.groupId)
  const [spentOn, setSpentOn] = useState(initial.spentOn)
  const [paidBy, setPaidBy] = useState(initial.paidBy)
  const [category, setCategory] = useState(initial.category)
  const [mode, setMode] = useState<SplitType>(initial.mode)
  const [picked, setPicked] = useState<string[] | null>(initial.picked) // null = everyone in the group
  const [exact, setExact] = useState(initial.exact)
  const [repeat, setRepeat] = useState<Repeat>(initial.repeat)
  const [currency, setCurrency] = useState(initial.currency)
  const [rate, setRate] = useState(initial.rate)
  const picking = useRef(initial.currency) // the latest pick wins if two rate lookups cross
  const [pct, setPct] = useState<Record<string, string>>({})
  const [shr, setShr] = useState<Record<string, string>>({})
  const [items, setItems] = useState<Item[] | null>(null)
  const [extra, setExtra] = useState<Cents>(0) // receipt tax + tip
  const [scanning, setScanning] = useState(false)
  const [photo, setPhoto] = useState('') // the scanned receipt (JPEG base64), kept with the expense once saved
  const [newGroup, setNewGroup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [days] = useState(() => Array.from({ length: 14 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() - i)
    return { iso: d.toLocaleDateString('en-CA'), wd: i === 0 ? 'Today' : i === 1 ? 'Yest.' : d.toLocaleDateString('en-CA', { weekday: 'short' }), n: d.getDate() }
  }))
  const dateInput = useRef<HTMLInputElement>(null)

  const groups = useLoad(() => api.myGroups(me), [me])
  const templates = useLoad(() => api.templates(me), [me])
  const [saved, setSaved] = useState(false)
  // Default to the only group, so the roommate case is zero taps.
  // Friends (no group) when you have no groups; your only group when you have one.
  const gid = groupId === PICK ? '' : groupId || (groups.data?.length === 0 ? NONE : groups.data?.length === 1 ? groups.data[0].id : '')
  const [groupQuery, setGroupQuery] = useState('')
  // Outside groups: friends, plus whoever was in the expense being edited or duplicated.
  const members = useLoad(() => (gid === NONE ? api.friends(me, [...(initial.picked ?? []), initial.paidBy]) : gid ? api.members(gid) : Promise.resolve([] as AppUser[])), [gid])

  const total = toCents(amount) ?? 0 // in `currency`; shares too
  const rateN = currency === 'CAD' ? 1 : Number(rate.replace(',', '.'))
  const cadTotal = toCadCents(total, rateN)
  const fmt = (c: Cents) => formatMoney(c, currency)
  const whoFor = (it: Item) => (it.who ?? included).filter(id => included.includes(id))
  function itemsFor() { return (items ?? []).map(it => ({ cents: it.cents, who: whoFor(it) })) }
  const [added, setAdded] = useState<AppUser[]>([]) // found or made with Add someone (outside groups only)
  const people = [...(members.data ?? []), ...(gid === NONE ? added.filter(a => !members.data?.some(p => p.id === a.id)) : [])]
  const sel = picked ?? (gid === NONE ? [me] : null) // with friends, start with just you; in a group, everyone
  const included = people.filter(p => !sel || sel.includes(p.id)).map(p => p.id)
  const num = (s: string | undefined, d: number) => (s === undefined || s === '' ? d : Number(s) || 0)
  // a blank % box means the even share shown as its placeholder
  const even = included.length ? +(100 / included.length).toFixed(2) : 0
  const pctSum = included.reduce((s, id) => s + num(pct[id], even), 0)
  const shares: { userId: string; cents: Cents }[] =
    mode === 'equal' ? equalSplit(total, included)
    : mode === 'exact' ? included.map(id => ({ userId: id, cents: toCents(exact[id] ?? '') ?? 0 }))
    : mode === 'percent' ? weightedSplit(total, included.map(id => ({ userId: id, w: num(pct[id], even) })))
    : mode === 'shares' ? weightedSplit(total, included.map(id => ({ userId: id, w: num(shr[id], 1) })))
    : itemSplit(itemsFor(), extra)
  const assigned = shares.reduce((s, x) => s + x.cents, 0)

  const problem =
    !total ? 'Enter an amount.' :
    !(rateN > 0) ? `Enter how many CAD 1 ${currency} is.` :
    !title.trim() ? 'Add a title.' :
    !gid ? 'Choose a group.' :
    !included.length ? 'Pick at least one person.' :
    editId && gid === initial.groupId && members.data && [...(initial.picked ?? []), initial.paidBy].some(id => !people.some(p => p.id === id))
      ? 'Someone in this expense has left the group, so it can\'t be edited.' :
    gid === NONE && !included.some(id => id !== me) ? 'Pick who you split with.' :
    mode === 'byItem' && items?.some(it => !whoFor(it).length) ? 'Every item needs someone.' :
    (mode === 'exact' || mode === 'byItem') && assigned !== total ? `Shares add up to ${fmt(assigned)}, not ${fmt(total)}.` :
    mode === 'percent' && Math.abs(pctSum - 100) > 0.01 ? `Percents add up to ${+pctSum.toFixed(2)}%, not 100%.` :
    mode === 'shares' && !assigned ? 'Give someone at least 1 share.' : ''

  async function save() {
    if (problem) return setError(problem)
    setBusy(true); setError('')
    const input = {
      title: title.trim(), cents: total, paidBy, groupId: gid === NONE ? null : gid, spentOn, category, splitType: mode, shares, repeat,
      currency, cadCents: cadTotal,
      items: mode === 'byItem' ? (items ?? []).flatMap(it => equalSplit(it.cents, whoFor(it)).map(s => ({ name: it.name, cents: s.cents, userId: s.userId }))) : [],
    }
    try {
      if (editId) {
        // Stop repeating before the edit (a repeating one can't move back in time), start after it (033).
        if (repeat !== initial.repeat && !repeat) await api.setRepeat(editId, repeat)
        await api.updateExpense(editId, input)
        if (repeat !== initial.repeat && repeat) await api.setRepeat(editId, repeat)
        toast('Changes saved', { icon: '✅' })
        back(`/e/${editId}`)
      }
      else {
        const row = await api.createExpense(input)
        if (photo) await api.uploadReceipt(row.id, photo).catch(() => toast('Saved, but the photo didn\'t upload. Add it again from the expense.', { icon: '⚠️' }))
        const others = included.filter(id => id !== me)
        toast(`Saved “${input.title}” · ${fmt(total)}`, { icon: '✅', money: true })
        go(gid !== NONE ? `/g/${gid}` : others.length === 1 ? `/p/${others[0]}` : '/', true)
      }
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }

  async function scan(file?: File) {
    if (!file) return
    setScanning(true); setError('')
    try {
      const jpeg = await toJpegBase64(file)
      setPhoto(jpeg)
      const r = await api.scanReceipt(jpeg)
      const list = r.items.map(i => ({ name: i.name, cents: Math.round(i.price * 100), who: null }))
      if (!list.length) throw new Error('No items found on that receipt.')
      const ex = Math.round((r.tax + r.tip) * 100)
      setItems(list); setExtra(ex); setMode('byItem')
      setAmount(fromCents(list.reduce((s, i) => s + i.cents, 0) + ex))
      if (r.merchant && !title.trim()) setTitle(r.merchant.slice(0, 80))
      if (category === 'Other') setCategory('Food')
    } catch (e) { setError((e as Error).message) } finally { setScanning(false) }
  }
  async function loadRate(c: string) {
    picking.current = c
    if (c === 'CAD') return
    try { const r = await api.rate(c); if (picking.current === c) setRate(String(r)) }
    catch (e) { if (picking.current === c) setError((e as Error).message) }
  }
  function pickCurrency(c: string) { setCurrency(c); setRate(c === 'CAD' ? '1' : ''); loadRate(c) }
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- loadRate only sets state after its fetch returns
    if (currency !== 'CAD' && !rate) loadRate(currency) // a default currency other than CAD: today's rate
    if (shared) takeSharedPhoto().then(f => f && scan(f), () => {}) // a receipt shared from another app (Android)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const toggleItem = (n: number, id: string) => setItems(list => list && list.map((it, i) => {
    if (i !== n) return it
    const who = whoFor(it)
    return { ...it, who: who.includes(id) ? who.filter(x => x !== id) : [...who, id] }
  }))

  const toggle = (id: string) => setPicked(included.includes(id) ? included.filter(x => x !== id) : [...included, id])
  const name = (u: AppUser) => (u.id === me ? 'you' : displayName(u))
  const older = !days.some(d => d.iso === spentOn)

  return (
    <main className="app">
      <Header title={editId ? 'Edit expense' : duplicate ? 'Copy expense' : 'Add expense'} onCancel={() => back(editId ? `/e/${editId}` : gid && gid !== NONE ? `/g/${gid}` : '/')} />
      {fromShortcut && <p className="muted small">From your Shortcut. Check it and tap Save.</p>}

      {!editId && !!templates.data?.length && (
        <div className="pick-rail" aria-label="Quick add">
          {templates.data.map(t => (
            <button key={t.id} type="button" className="pick" onClick={() => {
              setTitle(t.title); setCategory(CATEGORIES.includes(t.category) ? t.category : 'Other')
              if (['equal', 'exact', 'percent', 'shares'].includes(t.split_type)) setMode(t.split_type as SplitType)
            }}>⚡ {t.title}</button>
          ))}
        </div>
      )}
      <input className="amount-input num" inputMode="decimal" placeholder={currency === 'CAD' ? '$0.00' : `0.00 ${currency}`} aria-label={`Amount in ${currency}`}
        autoFocus={!initial.amount} value={amount} onChange={e => setAmount(e.target.value)} />
      <div className="currency-row">
        <select aria-label="Currency" value={currency} onChange={e => pickCurrency(e.target.value)}>
          {[...new Set([initial.currency, ...CURRENCIES])].map(c => <option key={c}>{c}</option>)}
        </select>
        {currency !== 'CAD' && <>
          <span>1 {currency} =</span>
          <input className="input rate num" inputMode="decimal" aria-label={`CAD for 1 ${currency}`} placeholder="rate" value={rate} onChange={e => setRate(e.target.value)} />
          <span>CAD{total > 0 && rateN > 0 && <> · <b className="num">{formatCAD(cadTotal)}</b></>}</span>
        </>}
      </div>
      {!editId && (
        <label className={`btn ghost small scan-btn${scanning ? ' busy' : ''}`}>
          {scanning ? 'Reading receipt…' : '📷 Scan a receipt'}
          <input type="file" accept="image/*" capture="environment" hidden disabled={scanning} onChange={e => scan(e.target.files?.[0])} />
        </label>
      )}
      {photo && !scanning && <p className="muted small" style={{ textAlign: 'center', margin: '0 0 8px' }}>📎 The receipt photo is saved with this expense.</p>}
      <label className="field"><span>What was it?{title.trim() && !editId && !templates.data?.some(t => t.title === title.trim()) && (
          <button type="button" className="link-btn" style={{ float: 'right', padding: 0 }} disabled={saved} onClick={() =>
            api.saveTemplate(me, { name: title.trim(), title: title.trim(), category, split_type: mode === 'byItem' ? 'equal' : mode })
              .then(() => { setSaved(true); templates.reload() }, (e: Error) => setError(e.message))}>{saved ? 'Saved ✓' : '☆ Save as quick-add'}</button>)}</span>
        <input className="input" maxLength={80} placeholder="Uber to work" value={title} onChange={e => { setTitle(e.target.value); setSaved(false) }} />
      </label>

      <div className="field"><span>Category</span>
        <div className="pick-rail" role="radiogroup" aria-label="Category">
          {CATEGORIES.map(c => (
            <button key={c} type="button" role="radio" aria-checked={category === c} className="pick" onClick={() => setCategory(c)}>{catEmoji(c)} {c}</button>
          ))}
        </div>
      </div>

      <div className="field"><span>Split with{editId && ' (can’t change when editing)'}</span>
        <div className="pills" role="radiogroup" aria-label="Split with">
          <button type="button" role="radio" aria-checked={gid === NONE} disabled={!!editId}
            onClick={() => { setGroupId(NONE); setPicked([me]) }}>👤 Friends</button>
          <button type="button" role="radio" aria-checked={gid !== NONE} disabled={!!editId}
            onClick={() => { if (gid === NONE) { setGroupId(groups.data?.length === 1 ? groups.data[0].id : PICK); setPicked(null) } }}>👥 A group</button>
        </div>
        {gid !== NONE && <>
          {!editId && (groups.data?.length ?? 0) > 5 && <input className="input search" type="search" placeholder="🔍  Find a group" value={groupQuery}
            onChange={e => setGroupQuery(e.target.value)} aria-label="Find a group" style={{ marginTop: 8 }} />}
          <div className="pick-rail" role="radiogroup" aria-label="Group" style={{ marginTop: 8 }}>
            {groups.data?.filter(g => (editId ? g.id === gid : g.name.toLowerCase().includes(groupQuery.trim().toLowerCase()))).map(g => (
              <button key={g.id} type="button" role="radio" aria-checked={gid === g.id} className="pick group" disabled={!!editId}
                onClick={() => { setGroupId(g.id); setPicked(null) }}>{g.emoji} {g.name}</button>
            ))}
            {!editId && <button type="button" className="pick add" onClick={() => setNewGroup(true)}>＋ New group</button>}
          </div>
        </>}
      </div>

      <div className="field"><span>When</span>
        <div className="pick-rail" role="radiogroup" aria-label="Date">
          {days.map(d => (
            <button key={d.iso} type="button" role="radio" aria-checked={spentOn === d.iso} aria-label={d.iso} className="pick day" onClick={() => setSpentOn(d.iso)}>
              <small>{d.wd}</small><b>{d.n}</b>
            </button>
          ))}
          <button type="button" role="radio" aria-checked={older} className="pick day other"
            onClick={() => { const el = dateInput.current; if (el) { try { el.showPicker() } catch { el.focus() } } }}>
            <small>{older ? new Date(spentOn + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short' }) : 'Older'}</small>
            <b>{older ? new Date(spentOn + 'T12:00:00').getDate() : '📅'}</b>
          </button>
          <input ref={dateInput} type="date" className="hidden-date" tabIndex={-1} aria-hidden max={days[0].iso} value={spentOn}
            onChange={e => e.target.value && setSpentOn(e.target.value)} />
        </div>
      </div>

      <div className="field"><span>Repeats</span>
        <div className="pills" role="radiogroup" aria-label="Repeats">
          {REPEATS.map(([r, label]) => <button key={r} type="button" role="radio" aria-checked={repeat === r} onClick={() => setRepeat(r)}>{label}</button>)}
        </div>
      </div>

      {!!people.length && <>
        <p className="sentence">
          Paid by{' '}
          <select value={paidBy} onChange={e => setPaidBy(e.target.value)} aria-label="Paid by">
            {people.map(p => <option key={p.id} value={p.id}>{name(p)}</option>)}
          </select>
        </p>
        <div className="pills split" role="tablist" aria-label="How to split">
          {([['equal', 'Equally'], ['exact', 'Exact $'], ['percent', 'By %'], ['shares', 'Shares'], ...(items ? [['byItem', 'Items']] : [])] as [SplitType, string][]).map(([m, label]) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>{label}</button>
          ))}
        </div>

        {mode === 'byItem' && items && (
          <div className="card items-card">
            {items.map((it, n) => (
              <div key={n} className="item-row">
                <div className="item-head"><span>{it.name}</span><span className="num">{fmt(it.cents)}</span></div>
                <div className="who-chips">
                  {people.filter(p => included.includes(p.id)).map(p => (
                    <button key={p.id} type="button" className="who" aria-pressed={whoFor(it).includes(p.id)} onClick={() => toggleItem(n, p.id)}>
                      {p.id === me ? 'You' : displayName(p).split(' ')[0]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {!!extra && <div className="item-head muted small"><span>Tax + tip, shared by item cost</span><span className="num">{fmt(extra)}</span></div>}
          </div>
        )}
        {people.map(p => {
          const on = included.includes(p.id)
          const share = shares.find(s => s.userId === p.id)?.cents ?? 0
          return (
            <label key={p.id} className="check">
              <input type="checkbox" checked={on} onChange={() => toggle(p.id)} />
              <Avatar user={p} size={28} />
              <span className="main">{displayName(p)}{p.id === me && <span className="muted"> (you)</span>}</span>
              {on && (mode === 'equal' || mode === 'byItem') && <span className="share num muted">{fmt(share)}</span>}
              {on && mode === 'exact' && <input className="input share num" inputMode="decimal" placeholder="0.00" aria-label={`${displayName(p)}'s share`}
                value={exact[p.id] ?? ''} onChange={e => setExact(x => ({ ...x, [p.id]: e.target.value }))} />}
              {on && (mode === 'percent' || mode === 'shares') && <>
                <span className="num muted small">{fmt(share)}</span>
                <span className="unit-input">
                  <input className="input num" inputMode="decimal" aria-label={`${displayName(p)}'s ${mode === 'percent' ? 'percent' : 'shares'}`}
                    placeholder={mode === 'percent' ? String(even) : '1'}
                    value={(mode === 'percent' ? pct : shr)[p.id] ?? ''}
                    onChange={e => (mode === 'percent' ? setPct : setShr)(x => ({ ...x, [p.id]: e.target.value }))} />
                  <i>{mode === 'percent' ? '%' : '×'}</i>
                </span>
              </>}
            </label>
          )
        })}
        {gid === NONE
          ? <AddSomeone onAdd={u => { setAdded(a => [...a, u]); setPicked([...included, u.id]) }} />
          : people.length === 1 && <p className="muted small">Only you are in this group so far.{' '}
            <button type="button" className="link-btn" onClick={() => go(`/g/${gid}`)}>Invite people →</button></p>}
        {mode === 'exact' && <p className={`small num ${assigned === total ? 'muted' : 'neg'}`}>{fmt(assigned)} of {fmt(total)} assigned</p>}
        {mode === 'percent' && <p className={`small num ${Math.abs(pctSum - 100) <= 0.01 ? 'muted' : 'neg'}`}>{+pctSum.toFixed(2)}% of 100%</p>}
      </>}

      {(error || groups.error || members.error) && <p className="error">{error || groups.error || members.error}</p>}

      <div className="sticky-save">
        <button className="btn block" disabled={busy || !!problem} onClick={save}>{busy ? 'Saving…' : problem || (editId ? 'Save changes' : 'Save')}</button>
      </div>

      {newGroup && <NewGroup me={me} onClose={() => setNewGroup(false)}
        onCreated={g => { setNewGroup(false); setGroupId(g.id); setPicked(null); groups.reload() }} />}
    </main>
  )
}

/**
 * Outside groups: add someone by their whole email or @username (no partial matches, 035), or if nobody
 * has that, invite them to ChipIn or add them by name as your guest and send them their link.
 */
function AddSomeone({ onAdd }: { onAdd: (u: AppUser) => void }) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<AppUser | null>()  // undefined: not looked yet; null: nobody has that
  const [guestName, setGuestName] = useState('')
  const [guest, setGuest] = useState<AppUser | null>(null)  // just added: offer their link
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const q = query.trim()
  const isEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q)

  async function find(e: React.FormEvent) {
    e.preventDefault()
    setMsg(''); setGuest(null); setBusy(true)
    try {
      const u = (await api.searchUsers(q))[0] ?? null
      setFound(u)
      if (!u) setGuestName(isEmail || q.startsWith('@') ? '' : q)
    } catch (err) { setMsg((err as Error).message) }
    setBusy(false)
  }
  function reset() { setQuery(''); setFound(undefined); setGuestName('') }
  function add(u: AppUser) { onAdd(u); toast(`Added ${displayName(u)}`, { icon: '👋' }); reset() }
  async function addGuest() {
    setMsg(''); setBusy(true)
    try { const u = await api.addGuest(null, guestName.trim()); onAdd(u); setGuest(u); reset() } catch (err) { setMsg((err as Error).message) }
    setBusy(false)
  }
  async function invite() {
    const text = "I'm splitting costs on ChipIn. Join me here:"
    try {
      if (navigator.share) await navigator.share({ title: 'Join me on ChipIn', text, url: location.origin })
      else if (isEmail) location.href = `mailto:${encodeURIComponent(q)}?subject=${encodeURIComponent('Join me on ChipIn')}&body=${encodeURIComponent(`${text} ${location.origin}`)}`
      else { await navigator.clipboard.writeText(`${text} ${location.origin}`); toast('Invite copied. Paste it in your chat.', { icon: '📋' }) }
    } catch { /* share sheet closed */ }
  }

  return (
    <div className="card" style={{ padding: 12, marginTop: 8 }}>
      <form onSubmit={find} style={{ display: 'flex', gap: 8 }}>
        <input className="input" placeholder="Add someone: email or @username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          value={query} onChange={e => { setQuery(e.target.value); setFound(undefined) }} aria-label="Their whole email or @username" />
        <button className="btn ghost" disabled={q.length < 2 || busy}>{busy && found === undefined ? '…' : 'Find'}</button>
      </form>
      {found === undefined && !guest && <p className="muted small" style={{ margin: '6px 2px 0' }}>Type their whole email or @username.</p>}
      {found && (
        <button type="button" className="row" onClick={() => add(found)}>
          <Avatar user={found} size={28} />
          <span className="main"><span className="title">{displayName(found)}</span><span className="sub">{found.username ? `@${found.username}` : found.email}</span></span>
          <span className="btn small">Add</span>
        </button>
      )}
      {found === null && <>
        <p className="muted small" style={{ margin: '8px 2px' }}>No ChipIn account has that {isEmail ? 'email' : 'email or @username'}.</p>
        <button type="button" className="btn ghost block" onClick={invite}>Invite them to ChipIn</button>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input className="input" placeholder="Or add them by name" maxLength={40} value={guestName}
            onChange={e => setGuestName(e.target.value)} aria-label="Their name, to add them without an account" />
          <button type="button" className="btn ghost" disabled={!guestName.trim() || busy} onClick={addGuest}>{busy ? '…' : 'Add'}</button>
        </div>
      </>}
      {guest && <>
        <p className="muted small" style={{ margin: '8px 2px' }}>Added {displayName(guest)}. Send them their link: when they open it, what you split becomes theirs.</p>
        <button type="button" className="btn ghost block" onClick={() => shareGuestLink(guest)}>Send {displayName(guest).split(' ')[0]} their link</button>
      </>}
      {msg && <p className="error small" role="alert">{msg}</p>}
    </div>
  )
}
