import { createClient } from '@supabase/supabase-js'
import { fromCents, type Cents } from './money'

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)

export type AppUser = { id: string; name: string; username: string | null; email: string; interac_contact: string | null }
export type Group = { id: string; name: string; emoji: string; colour: string; created_by: string }
export type Expense = {
  id: string; group_id: string | null; paid_by: string; title: string
  total_amount: number; currency: string; cad_amount: number; category: string; spent_on: string; created_at: string
}
type Net = { user_id: string; net: number }

const USER_COLS = 'id,name,username,email,interac_contact'
export const toCentsN = (n: number): Cents => Math.round(n * 100)

export function displayName(u?: AppUser): string {
  if (!u) return 'Someone'
  const n = u.name?.trim()
  if (n && !['user', 'guest', 'apple user'].includes(n.toLowerCase())) return n
  return u.username || u.email.split('@')[0] || 'ChipIn member'
}

/** Supabase calls return {data, error}; turn that into a value or a thrown Error. */
async function q<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(error.message)
  return data as T
}

const toMap = (rows: Net[]) => Object.fromEntries(rows.map(r => [r.user_id, toCentsN(r.net)])) as Record<string, Cents>

export const api = {
  myGroups: async (me: string) =>
    (await q<{ groups: Group }[]>(supabase.from('group_members').select('groups(*)').eq('user_id', me))).map(r => r.groups),
  group: (id: string) => q<Group>(supabase.from('groups').select('*').eq('id', id).single()),
  createGroup: async (name: string, emoji: string, me: string) => {
    const g = await q<Group>(supabase.from('groups').insert({ name, emoji, created_by: me }).select().single())
    await q(supabase.from('group_members').insert({ group_id: g.id, user_id: me, role: 'admin' }))
    return g
  },
  members: async (groupId: string) =>
    (await q<{ users: AppUser }[]>(supabase.from('group_members').select(`users(${USER_COLS})`).eq('group_id', groupId))).map(r => r.users),
  users: (ids: string[]) =>
    ids.length ? q<AppUser[]>(supabase.from('users').select(USER_COLS).in('id', ids)) : Promise.resolve([]),
  searchUsers: (query: string) => q<AppUser[]>(supabase.rpc('search_users', { query })),
  addMember: (groupId: string, userId: string) =>
    q(supabase.from('group_members').insert({ group_id: groupId, user_id: userId, role: 'member' })),
  invite: async (groupId: string, me: string) =>
    (await q<{ id: string }>(supabase.from('group_invites').insert({ group_id: groupId, created_by: me }).select('id').single())).id,
  join: (invite: string) => q<string>(supabase.rpc('join_group', { p_invite: invite })),

  /** + = that person owes me (CAD cents) */
  balances: async () => toMap(await q<Net[]>(supabase.rpc('get_balances'))),
  /** + = member is owed within the group (CAD cents) */
  groupBalances: async (groupId: string) => toMap(await q<Net[]>(supabase.rpc('group_balances', { p_group: groupId }))),

  expenses: (groupId: string) =>
    q<Expense[]>(supabase.from('expenses').select('*').eq('group_id', groupId)
      .order('spent_on', { ascending: false }).order('created_at', { ascending: false })),
  /** my share (cents) per expense id */
  myShares: async (expenseIds: string[], me: string) => {
    if (!expenseIds.length) return {} as Record<string, Cents>
    const rows = await q<{ expense_id: string; owed_amount: number }[]>(
      supabase.from('expense_splits').select('expense_id,owed_amount').eq('user_id', me).in('expense_id', expenseIds))
    return Object.fromEntries(rows.map(r => [r.expense_id, toCentsN(r.owed_amount)])) as Record<string, Cents>
  },
  createExpense: (e: {
    title: string; cents: Cents; paidBy: string; groupId: string; spentOn: string
    splitType: 'equal' | 'exact'; shares: { userId: string; cents: Cents }[]
  }) => q(supabase.rpc('create_expense', {
    p_title: e.title, p_amount: fromCents(e.cents), p_paid_by: e.paidBy, p_group_id: e.groupId,
    p_split_type: e.splitType, p_spent_on: e.spentOn,
    p_splits: e.shares.map(s => ({ user_id: s.userId, amount: fromCents(s.cents) })),
  })),
  settle: (from: string, to: string, cents: Cents, groupId?: string) =>
    q(supabase.rpc('settle_up', { p_from: from, p_to: to, p_amount: fromCents(cents), p_group_id: groupId ?? null })),
}
