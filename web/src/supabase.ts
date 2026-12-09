import { createClient } from '@supabase/supabase-js'
import { fromCents, type Cents } from './money'

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)

export type AppUser = {
  id: string; name: string; username: string | null; email: string; interac_contact: string | null; is_guest?: boolean; guest_of?: string | null // guest_of: who added this guest outside groups (035)
  avatar_url?: string | null; push_mute?: string[] // push_mute: alert kinds turned off (031), only loaded by api.me
}
export type Group = { id: string; name: string; emoji: string; colour: string; created_by: string; budget?: number | null }
export type Expense = {
  id: string; group_id: string | null; paid_by: string; title: string
  total_amount: number; currency: string; cad_amount: number; category: string; spent_on: string; created_at: string
  created_by?: string | null; is_recurring?: boolean; recurrence_interval?: string | null; receipt_url?: string | null
}
export type Comment = { id: string; expense_id: string; user_id: string; body: string; created_at: string }
export type Template = { id: string; name: string; title: string; category: string; split_type: string }
export type Reaction = { id: string; expense_id: string; user_id: string; emoji: string }
export type SplitType = 'equal' | 'exact' | 'percent' | 'shares' | 'byItem'
export type Repeat = '' | 'weekly' | 'monthly' | 'yearly'
export type ExpenseInput = {
  title: string; cents: Cents; paidBy: string; groupId: string | null; spentOn: string; category: string
  splitType: SplitType; shares: { userId: string; cents: Cents }[]
  items?: { name: string; cents: Cents; userId: string }[]
  repeat?: Repeat
  currency?: string; cadCents?: Cents // amounts are in `currency`; cadCents is the CAD total (029)
}
export type Scan = { items: { name: string; price: number }[]; subtotal: number; tax: number; tip: number; total: number; merchant: string }
export type Notice = { id: string; type: string; reference_id: string | null; actor_id: string | null; body: string | null; is_read: boolean; created_at: string }
export type Settlement = { id: string; from_user_id: string; to_user_id: string; amount: number; group_id: string | null; method: string; settled_at: string }
type Net = { user_id: string; net: number }

const USER_COLS = 'id,name,username,email,interac_contact,is_guest,guest_of,avatar_url'
export const toCentsN = (n: number): Cents => Math.round(n * 100)
/** A share in CAD cents: shares are stored in the expense's currency (owed × cad_amount / total_amount). */
type Totals = { total_amount: number; cad_amount: number } | null
const shareCad = (owed: number, t: Totals) => toCentsN(t?.total_amount ? (owed * t.cad_amount) / t.total_amount : owed)
const inCurrency = (e: ExpenseInput) => ({
  p_currency: e.currency ?? 'CAD', p_cad_amount: e.currency && e.currency !== 'CAD' ? fromCents(e.cadCents ?? 0) : null,
})

export function displayName(u?: AppUser): string {
  if (!u) return 'Someone'
  const n = u.name?.trim()
  if (n && !['user', 'guest', 'apple user'].includes(n.toLowerCase())) return n
  return u.username || u.email.split('@')[0] || 'ChipIn member'
}

export const NOT_FOUND = 'Not found'
/** Supabase calls return {data, error}; turn that into a value or a thrown Error. */
async function q<T>(p: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(error.code === 'PGRST116' ? NOT_FOUND : error.message) // .single() found nothing
  return data as T
}

/** An Edge Function call. A function answers errors as { error }; that text becomes the thrown Error. */
async function fn<T>(name: string, body?: object): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, body && { body })
  if (error) throw new Error((await error.context?.json?.().catch(() => null))?.error ?? 'Something went wrong. Try again.')
  return data as T
}

const toMap = (rows: Net[]) => Object.fromEntries(rows.map(r => [r.user_id, toCentsN(r.net)])) as Record<string, Cents>

export const api = {
  me: (me: string) => q<AppUser>(supabase.from('users').select(`${USER_COLS},push_mute`).eq('id', me).single()),
  updateMe: (me: string, patch: Partial<Pick<AppUser, 'name' | 'username' | 'interac_contact' | 'avatar_url' | 'push_mute'>>) =>
    q(supabase.from('users').update(patch).eq('id', me)),
  /** Profile photo: public bucket 'avatars' at <me>/avatar.jpg (015–017, where the iOS app puts it too).
   *  ?v= gives each new photo a new URL, so no phone (or offline copy) keeps showing the old one. */
  setPhoto: async (me: string, jpegBase64: string) => {
    const path = `${me}/avatar.jpg`
    const { error } = await supabase.storage.from('avatars')
      .upload(path, Uint8Array.from(atob(jpegBase64), c => c.charCodeAt(0)), { contentType: 'image/jpeg', upsert: true })
    if (error) throw new Error("Couldn't upload the photo. Try again.")
    await q(supabase.from('users').update({ avatar_url: `${supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl}?v=${Date.now()}` }).eq('id', me))
  },
  removePhoto: async (me: string) => {
    await q(supabase.from('users').update({ avatar_url: null }).eq('id', me))
    await supabase.storage.from('avatars').remove([`${me}/avatar.jpg`])
  },
  /** Which social sign-ins are switched on in Supabase (public endpoint). */
  googleEnabled: async () => {
    const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY } })
    return r.ok ? Boolean((await r.json()).external?.google) : false
  },
  /** Every expense I can see (RLS: my groups + splits I'm in), newest first. */
  allExpenses: (limit = 1000) =>
    q<Expense[]>(supabase.from('expenses').select('*').order('spent_on', { ascending: false }).order('created_at', { ascending: false }).limit(limit)),
  settlements: (me: string, limit = 1000) =>
    q<Settlement[]>(supabase.from('settlements').select('*').or(`from_user_id.eq.${me},to_user_id.eq.${me}`).order('settled_at', { ascending: false }).limit(limit)),
  /** Every split row I can see (RLS), in CAD cents: my shares + who I split with. One query, no id list in the URL. */
  allSplits: async () =>
    (await q<{ expense_id: string; user_id: string; owed_amount: number; expenses: Totals }[]>(
      supabase.from('expense_splits').select('expense_id,user_id,owed_amount,expenses(total_amount,cad_amount)').limit(5000)))
      .map(r => ({ expenseId: r.expense_id, userId: r.user_id, cents: shareCad(r.owed_amount, r.expenses) })),
  myGroups: async (me: string) =>
    (await q<{ groups: Group }[]>(supabase.from('group_members').select('groups(*)').eq('user_id', me))).map(r => r.groups),
  group: (id: string) => q<Group>(supabase.from('groups').select('*').eq('id', id).single()),
  createGroup: async (name: string, emoji: string, me: string, colour = '#A594FF') => {
    const g = await q<Group>(supabase.from('groups').insert({ name, emoji, colour, created_by: me }).select().single())
    await q(supabase.from('group_members').insert({ group_id: g.id, user_id: me, role: 'admin' }))
    return g
  },
  updateGroup: (id: string, patch: Partial<Pick<Group, 'name' | 'emoji' | 'colour' | 'budget'>>) =>
    q(supabase.from('groups').update(patch).eq('id', id)),
  /** Leave a group, or remove someone from it (RLS: yourself, or any member of the group). */
  removeMember: (groupId: string, userId: string) =>
    q(supabase.from('group_members').delete().eq('group_id', groupId).eq('user_id', userId)),
  /** Title search over every expense I can see. % and _ are escaped so they match literally. */
  searchExpenses: (text: string) =>
    q<Expense[]>(supabase.from('expenses').select('*').ilike('title', `%${text.replace(/[\\%_]/g, m => '\\' + m)}%`)
      .order('spent_on', { ascending: false }).limit(50)),
  members: async (groupId: string) =>
    (await q<{ users: AppUser }[]>(supabase.from('group_members').select(`users(${USER_COLS})`).eq('group_id', groupId))).map(r => r.users),
  /** Me + everyone I share a group or a balance with: who an expense outside groups can include. */
  friends: async (me: string, also: string[] = []) => { // also: people already in the expense being edited
    const [rows, nets] = await Promise.all([q<{ users: AppUser }[]>(supabase.from('group_members').select(`users(${USER_COLS})`)), api.balances()])
    const byId = new Map(rows.map(r => [r.users.id, r.users]))
    for (const u of await api.users([...new Set([me, ...Object.keys(nets), ...also])].filter(id => !byId.has(id)))) byId.set(u.id, u)
    return [...byId.values()].sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : displayName(a).localeCompare(displayName(b))))
  },
  users: (ids: string[]) =>
    ids.length ? q<AppUser[]>(supabase.from('users').select(USER_COLS).in('id', ids)) : Promise.resolve([]),
  searchUsers: (query: string) => q<AppUser[]>(supabase.rpc('search_users', { query })),
  addMember: (groupId: string, userId: string) =>
    q(supabase.from('group_members').insert({ group_id: groupId, user_id: userId, role: 'member' })),
  /** guestId: a link only that guest's real person can use to take their place (033). */
  invite: async (groupId: string, me: string, guestId?: string) =>
    (await q<{ id: string }>(supabase.from('group_invites').insert({ group_id: groupId, created_by: me, guest_id: guestId ?? null }).select('id').single())).id,
  /** Which guest an invite was made for, if any (read after joining: members can read the group's invites). */
  inviteGuest: async (invite: string) =>
    (await q<{ guest_id: string | null }>(supabase.from('group_invites').select('guest_id').eq('id', invite).single())).guest_id,
  join: (invite: string) => q<string>(supabase.rpc('join_group', { p_invite: invite })),
  /** Someone without the app yet, added by name (030, guest function): to a group, or with no group as my guest (035). */
  addGuest: (groupId: string | null, name: string) => fn<AppUser>('guest', { groupId, name }),
  /** A one-use link for a guest I added outside groups; whoever opens it can take their place (035). */
  guestLink: (guest: string) => q<string>(supabase.rpc('guest_link', { p_guest: guest })),
  peekGuestLink: async (link: string) =>
    (await q<{ guest_name: string; sender_name: string }[]>(supabase.rpc('peek_guest_link', { p_link: link })))[0] ?? null,
  claimGuestLink: (link: string) => q<null>(supabase.rpc('claim_guest_link', { p_link: link })),
  /** "That's me": the guest this invite was made for becomes me (030, 033: the link is theirs, used once). Returns the group id. */
  claimGuest: (invite: string, guest: string) => q<string>(supabase.rpc('claim_guest', { p_invite: invite, p_guest: guest })),
  /** Only once square with everyone (030): leaves my groups, wipes my profile, removes the login. */
  deleteAccount: () => fn<{ deleted: boolean }>('delete-account'),

  /** + = that person owes me (CAD cents) */
  balances: async () => toMap(await q<Net[]>(supabase.rpc('get_balances', {}, { get: true }))), // GET: kept for offline (sw)
  /** + = member is owed within the group (CAD cents) */
  groupBalances: async (groupId: string) => toMap(await q<Net[]>(supabase.rpc('group_balances', { p_group: groupId }, { get: true }))),

  expenses: (groupId: string) =>
    q<Expense[]>(supabase.from('expenses').select('*').eq('group_id', groupId)
      .order('spent_on', { ascending: false }).order('created_at', { ascending: false })),
  /** my share (CAD cents) per expense id */
  myShares: async (expenseIds: string[], me: string) => {
    if (!expenseIds.length) return {} as Record<string, Cents>
    const rows = await q<{ expense_id: string; owed_amount: number; expenses: Totals }[]>(
      supabase.from('expense_splits').select('expense_id,owed_amount,expenses(total_amount,cad_amount)').eq('user_id', me).in('expense_id', expenseIds))
    return Object.fromEntries(rows.map(r => [r.expense_id, shareCad(r.owed_amount, r.expenses)])) as Record<string, Cents>
  },
  createExpense: (e: ExpenseInput) => q<Expense>(supabase.rpc('create_expense', {
    p_title: e.title, p_amount: fromCents(e.cents), p_paid_by: e.paidBy, p_group_id: e.groupId,
    p_split_type: e.splitType, p_spent_on: e.spentOn, p_category: e.category,
    p_splits: e.shares.map(s => ({ user_id: s.userId, amount: fromCents(s.cents) })),
    p_items: (e.items ?? []).map(i => ({ name: i.name, price: fromCents(i.cents), tax_portion: 0, assigned_to: i.userId })),
    p_is_recurring: !!e.repeat, p_recurrence_interval: e.repeat || null, ...inCurrency(e),
  })),
  /** Turn repeating on ('weekly' | 'monthly' | 'yearly') or off ('') (026). */
  setRepeat: (id: string, every: Repeat) => q<void>(supabase.rpc('set_expense_repeat', { p_id: id, p_interval: every })),
  /** Receipt photo (JPEG base64) → items via the parse-receipt Edge Function (Gemini). */
  scanReceipt: async (imageBase64: string) => {
    const { data, error } = await supabase.functions.invoke('parse-receipt', { body: { imageBase64 } })
    if (error) throw new Error("Couldn't read that receipt. Try a sharper, flatter photo.")
    return data as Scan
  },
  /** CAD for 1 unit of `from`: today's European Central Bank rate (Frankfurter, free, no key). */
  rate: async (from: string) => {
    const r = await fetch(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=CAD`).catch(() => null)
    const cad = r?.ok ? (await r.json()).rates?.CAD : undefined
    if (typeof cad !== 'number') throw new Error("Couldn't get today's rate. Type it in.")
    return cad
  },
  /** Edit in one transaction (022, 029): row + splits swapped together, in any currency. Group can't change. */
  updateExpense: (id: string, e: ExpenseInput) => q<Expense>(supabase.rpc('update_expense', {
    p_id: id, p_title: e.title, p_amount: fromCents(e.cents), p_paid_by: e.paidBy,
    p_split_type: e.splitType, p_spent_on: e.spentOn, p_category: e.category,
    p_splits: e.shares.map(s => ({ user_id: s.userId, amount: fromCents(s.cents) })), ...inCurrency(e),
  })),
  /** Splits, items, comments and reactions go with it (on delete cascade); its receipt photo first. */
  deleteExpense: async (id: string) => {
    await supabase.storage.from('receipts').remove([`${id}/receipt.jpg`]) // no photo: removes nothing
    const rows = await q<{ id: string }[]>(supabase.from('expenses').delete().eq('id', id).select('id'))
    if (!rows.length) throw new Error("You can't delete this expense.")
  },
  expense: (id: string) => q<Expense>(supabase.from('expenses').select('*').eq('id', id).single()),
  splitsOf: async (expenseId: string) =>
    (await q<{ user_id: string; owed_amount: number; split_type: string }[]>(
      supabase.from('expense_splits').select('user_id,owed_amount,split_type').eq('expense_id', expenseId)))
      .map(r => ({ userId: r.user_id, cents: toCentsN(r.owed_amount), type: r.split_type })),
  comments: (expenseId: string) =>
    q<Comment[]>(supabase.from('comments').select('*').eq('expense_id', expenseId).order('created_at')),
  addComment: (expenseId: string, me: string, body: string) =>
    q(supabase.from('comments').insert({ expense_id: expenseId, user_id: me, body })),
  deleteComment: (id: string) => q(supabase.from('comments').delete().eq('id', id)),
  reactions: (expenseId: string) =>
    q<Reaction[]>(supabase.from('reactions').select('id,expense_id,user_id,emoji').eq('expense_id', expenseId)),
  react: (expenseId: string, me: string, emoji: string) =>
    q(supabase.from('reactions').insert({ expense_id: expenseId, user_id: me, emoji })),
  templates: (me: string) =>
    q<Template[]>(supabase.from('expense_templates').select('id,name,title,category,split_type').eq('user_id', me).order('created_at')),
  saveTemplate: (me: string, t: Omit<Template, 'id'>) => q(supabase.from('expense_templates').insert({ user_id: me, ...t })),
  deleteTemplate: (id: string) => q(supabase.from('expense_templates').delete().eq('id', id)),
  unreact: (id: string) => q(supabase.from('reactions').delete().eq('id', id)),
  settle: (from: string, to: string, cents: Cents, groupId?: string) =>
    q(supabase.rpc('settle_up', { p_from: from, p_to: to, p_amount: fromCents(cents), p_group_id: groupId ?? null })),
  /** What happened to me, newest first (025: written by database triggers; own rows only). */
  notices: (limit = 20) => q<Notice[]>(supabase.from('notifications').select('id,type,reference_id,actor_id,body,is_read,created_at')
    .order('created_at', { ascending: false }).limit(limit)),
  unread: async () => {
    const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('is_read', false)
    if (error) throw new Error(error.message)
    return count ?? 0
  },
  markRead: () => q<void>(supabase.from('notifications').update({ is_read: true }).eq('is_read', false)),
  /** Receipt photo (028): private bucket, one per expense; anyone who can see the expense. */
  uploadReceipt: async (expenseId: string, jpegBase64: string) => {
    const path = `${expenseId}/receipt.jpg`
    const { error } = await supabase.storage.from('receipts')
      .upload(path, Uint8Array.from(atob(jpegBase64), c => c.charCodeAt(0)), { contentType: 'image/jpeg', upsert: true })
    if (error) throw new Error("Couldn't upload the photo. Try again.")
    await q(supabase.rpc('set_expense_receipt', { p_id: expenseId, p_path: path }))
  },
  removeReceipt: async (expenseId: string) => {
    await q(supabase.rpc('set_expense_receipt', { p_id: expenseId, p_path: null }))
    await supabase.storage.from('receipts').remove([`${expenseId}/receipt.jpg`])
  },
  /** A link to the photo that works for an hour. */
  receiptUrl: async (path: string) => {
    const { data, error } = await supabase.storage.from('receipts').createSignedUrl(path, 3600)
    if (error) throw new Error(error.message)
    return data.signedUrl
  },
  /** Payer or receiver removes a payment (024); balances go back to before it. */
  deleteSettlement: (id: string) => q<void>(supabase.rpc('delete_settlement', { p_id: id })),
  /** Any member, once everyone in the group is square (024). Takes its expenses and payments with it. */
  deleteGroup: (id: string) => q<void>(supabase.rpc('delete_group', { p_id: id })),
}
