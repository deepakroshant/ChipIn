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

const cad = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' })
export const formatCAD = (c: Cents) => cad.format(c / 100)

/** Split evenly; leftover cents go one each to the first people, so parts always sum to total. */
export function equalSplit(total: Cents, userIds: string[]): { userId: string; cents: Cents }[] {
  if (!userIds.length) return []
  const base = Math.floor(total / userIds.length)
  const extra = total - base * userIds.length
  return userIds.map((userId, i) => ({ userId, cents: base + (i < extra ? 1 : 0) }))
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
