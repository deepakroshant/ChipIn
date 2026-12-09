// DEV ONLY (localhost/?mock): fake Supabase in the browser so every screen can be clicked through
// without a login or the live database. Never bundled in production (gated by import.meta.env.DEV).
// ponytail: answers only the queries this app makes; add a case when a new query shows up as "unmocked".

import type { AppUser, Expense } from './supabase'

const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ROOMIE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const MIHIR = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const G = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const users: AppUser[] = [
  { id: ME, name: 'Deepak', username: 'deepak', email: 'me@example.com', interac_contact: null },
  { id: ROOMIE, name: 'Anshul', username: 'anshul', email: 'anshul@example.com', interac_contact: 'anshul@example.com' },
  { id: MIHIR, name: 'Mihir', username: 'mihir', email: 'mihir@example.com', interac_contact: null },
]
const STRANGER: AppUser = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Priya', username: 'priya', email: 'priya@example.com', interac_contact: null, avatar_url: '/pwa-192.png' } // not anyone's friend yet
const groups: Record<string, unknown>[] = [{ id: G, name: 'Roommates', emoji: '🏠', colour: '#A594FF', created_by: ME, budget: 400 }]
const [X1, X2, X3, X4, X5] = [1, 2, 3, 4, 5].map(n => `00000000-0000-4000-8000-00000000000${n}`)
const day = (n: number) => new Date(Date.now() - n * 864e5).toLocaleDateString('en-CA')
const ts = (n: number) => new Date(Date.now() - n * 864e5).toISOString()
const expenses: Expense[] = [
  { id: X1, group_id: G, paid_by: ME, title: 'Uber to work', total_amount: 23.45, currency: 'CAD', cad_amount: 23.45, category: 'Travel', spent_on: day(0), created_at: ts(0.02) },
  { id: X2, group_id: G, paid_by: ROOMIE, title: 'Groceries', total_amount: 60, currency: 'CAD', cad_amount: 60, category: 'Food', spent_on: day(2), created_at: ts(2) },
  { id: X3, group_id: G, paid_by: ME, title: 'Internet', total_amount: 90, currency: 'CAD', cad_amount: 90, category: 'Utilities', spent_on: day(9), created_at: ts(9) },
  { id: X4, group_id: G, paid_by: MIHIR, title: 'Pizza night', total_amount: 45, currency: 'CAD', cad_amount: 45, category: 'Fun', spent_on: day(40), created_at: ts(40) },
  { id: X5, group_id: G, paid_by: ME, title: 'Rent top-up', total_amount: 150, currency: 'CAD', cad_amount: 150, category: 'Rent', spent_on: day(70), created_at: ts(70) },
]
// every split row (expense, person, share)
const splits: { expense_id: string; user_id: string; owed_amount: number; split_type?: string }[] = [
  [X1, ME, 11.73], [X1, ROOMIE, 11.72], [X2, ME, 20], [X2, ROOMIE, 20], [X2, MIHIR, 20], [X3, ME, 30], [X3, ROOMIE, 30], [X3, MIHIR, 30],
  [X4, ME, 15], [X4, ROOMIE, 15], [X4, MIHIR, 15], [X5, ME, 75], [X5, ROOMIE, 75],
].map(([expense_id, user_id, owed_amount]) => ({ expense_id, user_id, owed_amount } as { expense_id: string; user_id: string; owed_amount: number }))
const templates: Record<string, unknown>[] = [{ id: 't1', name: 'Uber to work', title: 'Uber to work', category: 'Travel', split_type: 'equal' }]
const comments = [{ id: 'c1', expense_id: X2, user_id: ROOMIE, body: 'Got the good bread this time 🍞', created_at: ts(1.5) }]
const reactions = [{ id: 'r1', expense_id: X2, user_id: ROOMIE, emoji: '🔥' }]
const notices = [
  { id: 'n2', type: 'comment', reference_id: X2, actor_id: ROOMIE, body: 'Anshul commented on “Groceries”: Got the good bread this time 🍞', is_read: false, created_at: ts(1.5) },
  { id: 'n1', type: 'expense_added', reference_id: X2, actor_id: ROOMIE, body: 'Anshul added “Groceries” · your share $20.00', is_read: false, created_at: ts(2) },
  { id: 'n3', type: 'payment', reference_id: null, actor_id: ROOMIE, body: 'Anshul recorded paying you $50.00', is_read: true, created_at: ts(5) },
]
const settlements = [{ id: 's1', from_user_id: ROOMIE, to_user_id: ME, amount: 50, group_id: G, method: 'interac', settled_at: ts(5) }]

export function installDevMock(supabaseUrl: string) {
  const ref = new URL(supabaseUrl).hostname.split('.')[0]
  localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({
    access_token: 'mock', refresh_token: 'mock', token_type: 'bearer', expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 365 * 864e2, user: { id: ME, email: 'me@example.com', aud: 'authenticated' },
  }))
  const real = window.fetch.bind(window)
  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))

  window.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.hostname === 'api.frankfurter.dev') return json({ amount: 1, base: url.searchParams.get('base'), rates: { CAD: 1.4 } })
    if (url.origin !== new URL(supabaseUrl).origin) return real(input, init)
    const path = url.pathname.replace(/^\/rest\/v1\//, '')
    const select = url.searchParams.get('select') ?? ''
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {} // photos upload as bytes
    const single = (new Headers(init?.headers).get('Accept') ?? '').includes('object') // .single()
    console.info('[mock]', init?.method ?? 'GET', path, Object.keys(body).length ? body : '')

    if (path === '/functions/v1/parse-receipt') return json({ merchant: 'Pizzeria Libretto', subtotal: 52, tax: 6.76, tip: 8, total: 66.76,
      items: [{ name: 'Margherita', price: 19 }, { name: 'Diavola', price: 21 }, { name: 'Caesar salad', price: 12 }] })
    if (path === '/functions/v1/push') return json({ sent: 0 })
    if (path === '/functions/v1/guest') {
      const u = { id: crypto.randomUUID(), name: body.name, username: null, email: 'guest@guest.invalid', interac_contact: null, is_guest: true, guest_of: body.groupId ? null : ME }
      users.push(u)
      return json(u)
    }
    if (path === '/functions/v1/delete-account') return json({ error: 'settle up first: you still owe or are owed money' }, 400) // the demo me isn't square
    if (path === 'rpc/join_group') return json(G)
    if (path === 'rpc/claim_guest') { users.splice(users.findIndex(u => u.id === body.p_guest), 1); return json(G) }
    if (path.startsWith('/storage/v1/object/sign/')) return json({ signedURL: '/object/sign/receipt.jpg?token=mock' })
    if (path.startsWith('/storage/v1/object/')) return json(init?.method === 'DELETE' ? [] : { Key: path })
    if (path === 'rpc/set_expense_receipt') { Object.assign(expenses.find(e => e.id === body.p_id) ?? {}, { receipt_url: body.p_path }); return json(null) }
    if (path === '/auth/v1/settings') return json({ external: { email: true, google: true } })
    if (path.startsWith('/auth/')) return json({ user: { id: ME } })
    if (path === 'rpc/get_balances') return json([{ user_id: ROOMIE, net: 43.45 }, { user_id: MIHIR, net: 0 }].filter(r => r.net))
    if (path === 'rpc/group_balances') return json([{ user_id: ME, net: 43.45 }, { user_id: ROOMIE, net: -43.45 }, { user_id: MIHIR, net: 0 }])
    if (path === 'rpc/search_users') { // whole email or @username only (035)
      const q = String(body.query).trim().toLowerCase()
      return json([...users, STRANGER].filter(u => u.id !== ME && !u.is_guest && (u.email === q || u.username === q.replace(/^@/, ''))).slice(0, 1))
    }
    if (path === 'rpc/guest_link') return json(crypto.randomUUID())
    if (path === 'rpc/peek_guest_link') return json([{ guest_name: 'Kim', sender_name: 'Anshul' }])
    if (path === 'rpc/claim_guest_link') return json(null)
    if (path === 'rpc/create_expense' || path === 'rpc/update_expense') {
      const id: string = body.p_id ?? crypto.randomUUID()
      const old = expenses.find(e => e.id === id)
      for (let i = splits.length - 1; i >= 0; i--) if (splits[i].expense_id === id) splits.splice(i, 1)
      for (const x of body.p_splits as { user_id: string; amount: string }[])
        splits.push({ expense_id: id, user_id: x.user_id, owed_amount: +x.amount, split_type: body.p_split_type })
      const row = { id, group_id: old?.group_id ?? body.p_group_id, paid_by: body.p_paid_by, title: body.p_title, total_amount: +body.p_amount,
        currency: body.p_currency ?? 'CAD', cad_amount: +(body.p_cad_amount ?? body.p_amount), category: body.p_category ?? 'Other', spent_on: body.p_spent_on, created_at: old?.created_at ?? new Date().toISOString(),
        is_recurring: old ? old.is_recurring : !!body.p_is_recurring, recurrence_interval: old ? old.recurrence_interval : body.p_recurrence_interval ?? null }
      if (old) Object.assign(old, row); else expenses.unshift(row)
      return json(row)
    }
    if (path === 'rpc/delete_settlement') { settlements.splice(settlements.findIndex(x => x.id === body.p_id), 1); return json(null) }
    if (path === 'rpc/set_expense_repeat') { Object.assign(expenses.find(e => e.id === body.p_id) ?? {}, { is_recurring: !!body.p_interval, recurrence_interval: body.p_interval || null }); return json(null) }
    if (path === 'rpc/delete_group') { groups.splice(groups.findIndex(x => x.id === body.p_id), 1); return json(null) }
    if (path.startsWith('rpc/')) return json({})
    if (path === 'group_members' && select.startsWith('groups')) return json(groups.map(g => ({ groups: g })))
    if (path === 'group_members' && select.startsWith('users')) return json(users.map(u => ({ users: u })))  // members + friends
    if (path === 'group_members' && init?.method === 'DELETE') return json([])
    if (path === 'expense_templates') {
      if (init?.method === 'POST') { templates.push({ id: crypto.randomUUID(), ...body }); return json([]) }
      if (init?.method === 'DELETE') { templates.splice(templates.findIndex(t => t.id === url.searchParams.get('id')?.slice(3)), 1); return json([]) }
      return json(templates)
    }
    if (path === 'group_members' || path === 'group_invites') return json(single ? { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' } : [])
    if (path === 'groups') {
      if (init?.method === 'POST') { const g = { ...body, id: crypto.randomUUID() }; groups.push(g); return json(g) }
      const id = url.searchParams.get('id')?.slice(3)
      if (init?.method === 'PATCH') { Object.assign(groups.find(x => x.id === id) ?? {}, body); return json([]) }
      const g = groups.find(x => x.id === id) ?? groups[0]
      return json(single ? g : groups)
    }
    if (path === 'users') {
      if (init?.method === 'PATCH') { Object.assign(users[0], body); return json([]) }
      const idq = url.searchParams.get('id') ?? ''
      const ids = idq.match(/^in\.\((.*)\)$/)?.[1].split(',') ?? (idq.startsWith('eq.') ? [idq.slice(3)] : null) // PostgREST id=in.(a,b) / id=eq.a
      const rows = ids ? users.filter(u => ids.includes(u.id)) : users
      return json(single ? rows[0] : rows)
    }
    if (path === 'expenses') {
      const id = url.searchParams.get('id')?.slice(3)
      if (init?.method === 'DELETE') {
        const i = expenses.findIndex(e => e.id === id)
        if (i >= 0) expenses.splice(i, 1)
        return json(i >= 0 ? [{ id }] : [])
      }
      if (id) { const e = expenses.find(x => x.id === id); return e ? json(e) : json({ message: 'JSON object requested, multiple (or no) rows returned', details: 'The result contains 0 rows' }, 406) }
      const g = url.searchParams.get('group_id')?.slice(3)
      const n = Number(url.searchParams.get('limit') ?? 1e9)
      const like = url.searchParams.get('title')?.replace(/^ilike\.%|%$/g, '').toLowerCase()
      return json(expenses.filter(e => (!g || e.group_id === g) && (!like || e.title.toLowerCase().includes(like))).slice(0, n))
    }
    if (path === 'expense_splits') {
      const u = url.searchParams.get('user_id')?.slice(3)
      const exq = url.searchParams.get('expense_id') ?? '' // expense_id=eq.a or =in.(a,b) (myShares)
      const ex = exq.match(/^in\.\((.*)\)$/)?.[1].split(',') ?? (exq ? [exq.slice(3)] : null)
      return json(splits.filter(x => (!u || x.user_id === u) && (!ex || ex.includes(x.expense_id))).map(x => {
        const e = expenses.find(y => y.id === x.expense_id)
        return { split_type: 'equal', ...x, expenses: e && { total_amount: e.total_amount, cad_amount: e.cad_amount } }
      }))
    }
    if (path === 'settlements') return json(settlements)
    if (path === 'push_subscriptions') return json([])
    if (path === 'notifications') {
      if (init?.method === 'HEAD') return Promise.resolve(new Response(null, { headers: { 'content-range': `*/${notices.filter(n => !n.is_read).length}` } }))
      if (init?.method === 'PATCH') { for (const n of notices) n.is_read = true; return json([]) }
      return json(notices)
    }
    if (path === 'comments' || path === 'reactions') {
      const rows: { id: string; expense_id: string }[] = path === 'comments' ? comments : reactions
      const id = url.searchParams.get('id')?.slice(3)
      if (init?.method === 'POST') { rows.push({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body }); return json([]) }
      if (init?.method === 'DELETE') { rows.splice(rows.findIndex(r => r.id === id), 1); return json([]) }
      const ex = url.searchParams.get('expense_id')?.slice(3)
      return json(rows.filter(r => r.expense_id === ex))
    }
    console.warn('[mock] unmocked', path)
    return json({ message: 'unmocked: ' + path }, 404)
  }
}
