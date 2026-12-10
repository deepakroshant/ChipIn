// Pure money helpers. All amounts are integer cents to avoid float drift.

export type Cents = number
export type Transfer = { from: string; to: string; cents: Cents }

const MAX_CENTS = 10_000_000 // $100k: anything bigger in a prefill is a typo or junk

/** "23.45" | "19,99" | "1,234.50" -> cents; null if not a positive amount. */
export function toCents(input: string): Cents | null {
  if (input.trim().startsWith('-')) return null
  let s = input.replace(/[^\d.,]/g, '')
  if (!s) return null
  // "19,99" (comma decimal) vs "1,234.50" (comma thousands)
  s = /,\d{2}$/.test(s) && !s.includes('.') ? s.replace(',', '.') : s.replace(/,/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  const [whole, frac = ''] = s.split('.')
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'))
  return cents > 0 ? cents : null
}

export const fromCents = (c: Cents) => (c / 100).toFixed(2)

const formats: Record<string, Intl.NumberFormat> = {}
/** $12.50 for CAD; US$12.50, €12.50, JP¥1,250 for the others (Canadian English style). */
export const formatMoney = (c: Cents, currency = 'CAD') =>
  (formats[currency] ??= new Intl.NumberFormat('en-CA', { style: 'currency', currency })).format(c / 100)
export const formatCAD = (c: Cents) => formatMoney(c)
/** An amount in another currency, in CAD cents, at `rate` CAD for 1 unit. */
export const toCadCents = (c: Cents, rate: number): Cents => Math.round(c * rate)

/** Split evenly; leftover cents go one each to the first people, so parts always sum to total. */
export function equalSplit(total: Cents, userIds: string[]): { userId: string; cents: Cents }[] {
  if (!userIds.length) return []
  const base = Math.floor(total / userIds.length)
  const extra = total - base * userIds.length
  return userIds.map((userId, i) => ({ userId, cents: base + (i < extra ? 1 : 0) }))
}

/** Split by weights (shares 2:1:1, or percents 50/25/25). Largest remainder, so parts always sum to total. */
export function weightedSplit(total: Cents, weights: { userId: string; w: number }[]): { userId: string; cents: Cents }[] {
  const sum = weights.reduce((s, x) => s + Math.max(0, x.w), 0)
  if (!sum) return weights.map(x => ({ userId: x.userId, cents: 0 }))
  const raw = weights.map(x => (total * Math.max(0, x.w)) / sum)
  const out = raw.map((r, i) => ({ userId: weights[i].userId, cents: Math.floor(r) }))
  let left = total - out.reduce((s, x) => s + x.cents, 0)
  for (const i of raw.map((_, i) => i).sort((a, b) => (raw[b] % 1) - (raw[a] % 1))) { if (!left) break; out[i].cents++; left-- }
  return out
}

/** Fewest payments that square everyone. nets: + = is owed, - = owes. Greedy, largest first. */
export function simplifyDebts(nets: Record<string, Cents>): Transfer[] {
  const creditors = Object.entries(nets).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1])
  const debtors = Object.entries(nets).filter(([, c]) => c < 0).map(([id, c]) => [id, -c] as [string, number])
    .sort((a, b) => b[1] - a[1])
  const out: Transfer[] = []
  let i = 0, j = 0
  while (i < creditors.length && j < debtors.length) {
    const pay = Math.min(creditors[i][1], debtors[j][1])
    out.push({ from: debtors[j][0], to: creditors[i][0], cents: pay })
    creditors[i][1] -= pay
    debtors[j][1] -= pay
    if (creditors[i][1] === 0) i++
    if (debtors[j][1] === 0) j++
  }
  return out
}

/** Total from receipt/email text (Uber etc). First "Total" line that isn't "Subtotal". */
export function parseReceiptTotal(text: string): Cents | null {
  // ponytail: regex on plain text; verify against real Uber emails, add per-merchant rules if they drift
  const re = /(?<!sub)total\b[^\d\n]{0,12}?(\d{1,3}(?:,\d{3})*(?:\.\d{2}))/gi
  for (const m of text.matchAll(re)) {
    const c = toCents(m[1])
    if (c && c <= MAX_CENTS) return c
  }
  return null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type AddPrefill = { cents?: Cents; title?: string; groupId?: string }

/** /add?amount=&title=&group=&text=  (from the iOS Shortcut). Untrusted: validate everything. */
export function parseAddParams(search: string): AddPrefill {
  const q = new URLSearchParams(search)
  const out: AddPrefill = {}
  const amount = q.get('amount')
  const text = q.get('text')
  const cents = amount ? toCents(amount) : text ? parseReceiptTotal(text) : null
  if (cents && cents <= MAX_CENTS) out.cents = cents
  const title = q.get('title')?.trim()
  if (title) out.title = title.slice(0, 80)
  const group = q.get('group')
  if (group && UUID.test(group)) out.groupId = group
  return out
}

/** RFC 4180 CSV: quote every field that has a comma, quote or newline; double inner quotes.
 *  Also neutralises spreadsheet formulas (=, +, -, @ at the start) so a title like "=HYPERLINK(...)" can't run in Excel. */
export function toCSV(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v == null ? '' : String(v)
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

/**
 * Receipt split: each item is shared evenly by the people who had it; tax + tip are spread in
 * proportion to what each person's items cost. Parts always sum to items + extra.
 */
export function itemSplit(items: { cents: Cents; who: string[] }[], extra: Cents): { userId: string; cents: Cents }[] {
  const sub: Record<string, Cents> = {}
  for (const it of items) for (const s of equalSplit(it.cents, it.who)) sub[s.userId] = (sub[s.userId] ?? 0) + s.cents
  const ids = Object.keys(sub)
  const add = weightedSplit(extra, ids.map(id => ({ userId: id, w: sub[id] })))
  return ids.map((id, i) => ({ userId: id, cents: sub[id] + add[i].cents }))
}

/** Minimal RFC 4180 reader (quoted fields, "" escapes, CRLF). Enough for a Splitwise export. */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some(x => x !== '')) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.some(x => x !== '')) rows.push(row)
  return rows
}

/**
 * Splitwise "Export as spreadsheet": header `Date,Description,Category,Cost,Currency,<member>...`
 * and a final "Total balance" row. Returns each member's balance in cents (+ = is owed).
 */
export function splitwiseBalances(csv: string): Record<string, Cents> | null {
  // ponytail: format from Splitwise's export as documented; re-check against a real file if it fails
  const rows = parseCSV(csv.replace(/^﻿/, ''))
  const head = rows[0]
  if (!head || head.length < 6 || !/^date$/i.test(head[0].trim())) return null
  const last = [...rows].reverse().find(r => /total balance/i.test(r.join(' ')))
  if (!last) return null
  const out: Record<string, Cents> = {}
  head.slice(5).forEach((name, i) => {
    const raw = (last[5 + i] ?? '').trim()
    const neg = raw.startsWith('-')
    const c = toCents(raw.replace('-', '')) ?? 0
    if (name.trim()) out[name.trim()] = neg ? -c : c
  })
  return out
}

/**
 * ChipIn Score, 300–850 (ChipInScore.swift's scale and tiers). iOS shipped it with sample numbers;
 * here every factor comes from real data. Each factor is 0..1.
 */
export function chipScore(f: { iOwe: Cents; owedEver: Cents; paymentsMade: number; recentExpenses: number; groups: number }) {
  const factors = [
    { key: 'settled', label: 'Pays back', weight: 0.35, v: f.owedEver ? Math.max(0, 1 - f.iOwe / f.owedEver) : 1 },
    { key: 'debt', label: 'Low debt', weight: 0.2, v: Math.max(0, 1 - f.iOwe / 20000) },
    { key: 'payments', label: 'Settles up', weight: 0.15, v: Math.min(f.paymentsMade / 5, 1) },
    { key: 'active', label: 'Active', weight: 0.15, v: Math.min(f.recentExpenses / 10, 1) },
    { key: 'groups', label: 'Groups', weight: 0.15, v: Math.min(f.groups / 6, 1) },
  ]
  const score = Math.round(300 + factors.reduce((s, x) => s + x.v * x.weight, 0) * 550)
  const tier = score >= 750 ? 'Excellent' : score >= 650 ? 'Good' : score >= 550 ? 'Fair' : 'Needs work'
  return { score, tier, factors }
}

/** Spending personality, same rules as SpendingPersonalityView.swift. */
export function personality(f: { paidCats: string[]; involved: number; oldestDebtDays: number }) {
  if (f.oldestDebtDays > 21) return { name: 'The Ghost', emoji: '👻', line: 'Your debts are ageing. Time to settle up 👀' }
  const counts: Record<string, number> = {}
  for (const c of f.paidCats) counts[c] = (counts[c] ?? 0) + 1
  const top = Math.max(0, ...Object.values(counts))
  if (f.paidCats.length / Math.max(1, f.involved) > 0.6) return { name: 'The Banker', emoji: '🏦', line: "You're always the one who covers the group." }
  if (Object.keys(counts).length >= 4) return { name: 'The Wild Card', emoji: '🎲', line: 'You spend across every category. Adventurous.' }
  if (f.paidCats.length && top / f.paidCats.length > 0.7) return { name: 'The Regular', emoji: '🍕', line: "Creature of habit, and there's nothing wrong with that." }
  return { name: 'The Fair One', emoji: '⚖️', line: 'You settle fast. Your friends love you for it.' }
}

/** Next date of a repeating expense, same rule as next_due() in migration 026 (month steps clamp: Jan 31 → Feb 28). */
export function nextDue(iso: string, every: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  const months = every === 'monthly' ? 1 : every === 'yearly' ? 12 : 0
  if (months) { t.setUTCMonth(t.getUTCMonth() + months); if (t.getUTCDate() !== d) t.setUTCDate(0) }
  else t.setUTCDate(t.getUTCDate() + (every === 'weekly' ? 7 : every === 'biweekly' ? 14 : 1))
  return t.toISOString().slice(0, 10)
}

/** Currencies the Add expense picker offers. Balances always add up in CAD. */
export const CURRENCIES = ['CAD', 'USD', 'EUR', 'GBP', 'INR', 'MXN', 'JPY', 'AUD', 'CHF', 'CNY']

/**
 * When something happened, short: "5m ago", "Yesterday 9:10 PM", "Tue 7:05 PM", "Dec 2", "Dec 2, 2025".
 * `day` is the date it's for (YYYY-MM-DD); `at` is when it was added. The time shows only when it was added
 * on that same day, so a back-dated expense never shows a misleading time. Time follows the phone's locale.
 */
export function when(day: string, at?: string | null, now = new Date()): string {
  const local = (d: Date) => d.toLocaleDateString('en-CA')
  const back = Math.round((Date.parse(local(now) + 'T12:00:00') - Date.parse(day + 'T12:00:00')) / 864e5)
  const t = at ? new Date(at) : null
  const timed = t && local(t) === day ? t : null
  const time = timed ? ' ' + timed.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''
  const d = new Date(day + 'T12:00:00')
  if (back === 0) {
    if (!timed) return 'Today'
    const m = Math.max(0, Math.round((now.getTime() - timed.getTime()) / 6e4))
    return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`
  }
  if (back === 1) return 'Yesterday' + time
  if (back > 1 && back < 7) return d.toLocaleDateString('en-CA', { weekday: 'short' }) + time
  return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
}
/** when() for something that has only a timestamp (a payment). */
export const whenAt = (at: string, now = new Date()) => when(new Date(at).toLocaleDateString('en-CA'), at, now)

/** Search filters: '' means any. group 'none' = outside groups. Dates are YYYY-MM-DD, inclusive. */
export type Filters = { text: string; from: string; to: string; person: string; group: string }
export type Findable = { title: string; day: string; people: string[]; group: string | null }
export function matches(r: Findable, f: Filters): boolean {
  const t = f.text.trim().toLowerCase()
  return (!t || r.title.toLowerCase().includes(t)) && (!f.from || r.day >= f.from) && (!f.to || r.day <= f.to)
    && (!f.person || r.people.includes(f.person)) && (!f.group || (f.group === 'none' ? !r.group : r.group === f.group))
}
