// DEV ONLY (localhost/?mock): fake Supabase in the browser so every screen can be clicked through
// without a login or the live database. Never bundled in production (gated by import.meta.env.DEV).
// ponytail: answers only the queries this app makes; add a case when a new query shows up as "unmocked".

const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ROOMIE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const MIHIR = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const G = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const users = [
  { id: ME, name: 'Deepak', username: 'deepak', email: 'me@example.com', interac_contact: null },
  { id: ROOMIE, name: 'Anshul', username: 'anshul', email: 'anshul@example.com', interac_contact: 'anshul@example.com' },
  { id: MIHIR, name: 'Mihir', username: 'mihir', email: 'mihir@example.com', interac_contact: null },
]
const group = { id: G, name: 'Roommates', emoji: '🏠', colour: '#15803d', created_by: ME }
const day = (n: number) => new Date(Date.now() - n * 864e5).toLocaleDateString('en-CA')
const expenses = [
  { id: 'x1', group_id: G, paid_by: ME, title: 'Uber to work', total_amount: 23.45, currency: 'CAD', cad_amount: 23.45, category: 'Travel', spent_on: day(0), created_at: '' },
  { id: 'x2', group_id: G, paid_by: ROOMIE, title: 'Groceries', total_amount: 60, currency: 'CAD', cad_amount: 60, category: 'Food', spent_on: day(2), created_at: '' },
  { id: 'x3', group_id: G, paid_by: ME, title: 'Internet', total_amount: 90, currency: 'CAD', cad_amount: 90, category: 'Utilities', spent_on: day(9), created_at: '' },
]
const shares: Record<string, number> = { x1: 11.73, x2: 20, x3: 30 }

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
    if (url.origin !== new URL(supabaseUrl).origin) return real(input, init)
    const path = url.pathname.replace(/^\/rest\/v1\//, '')
    const select = url.searchParams.get('select') ?? ''
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    const single = (new Headers(init?.headers).get('Accept') ?? '').includes('object') // .single()
    console.info('[mock]', init?.method ?? 'GET', path, Object.keys(body).length ? body : '')

    if (path.startsWith('/auth/')) return json({ user: { id: ME } })
    if (path === 'rpc/get_balances') return json([{ user_id: ROOMIE, net: 43.45 }, { user_id: MIHIR, net: 0 }].filter(r => r.net))
    if (path === 'rpc/group_balances') return json([{ user_id: ME, net: 43.45 }, { user_id: ROOMIE, net: -43.45 }, { user_id: MIHIR, net: 0 }])
    if (path === 'rpc/search_users') return json(users.filter(u => u.id !== ME && u.name.toLowerCase().includes(String(body.query).toLowerCase())))
    if (path === 'rpc/create_expense') {
      const id = 'x' + Date.now()
      const mine = (body.p_splits as { user_id: string; amount: string }[]).find(x => x.user_id === ME)
      if (mine) shares[id] = +mine.amount
      expenses.unshift({ id, group_id: body.p_group_id, paid_by: body.p_paid_by, title: body.p_title,
        total_amount: +body.p_amount, currency: 'CAD', cad_amount: +body.p_amount, category: 'Other', spent_on: body.p_spent_on, created_at: '' })
      return json({})
    }
    if (path.startsWith('rpc/')) return json({})
    if (path === 'group_members' && select.startsWith('groups')) return json([{ groups: group }])
    if (path === 'group_members' && select.startsWith('users')) return json(users.map(u => ({ users: u })))
    if (path === 'group_members' || path === 'group_invites') return json(single ? { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' } : [])
    if (path === 'groups') return json(single ? group : [group])
    if (path === 'users') {
      const ids = url.searchParams.get('id')?.match(/^in\.\((.*)\)$/)?.[1].split(',') // PostgREST id=in.(a,b)
      return json(ids ? users.filter(u => ids.includes(u.id)) : users)
    }
    if (path === 'expenses') return json(expenses)
    if (path === 'expense_splits') return json(Object.entries(shares).map(([expense_id, owed_amount]) => ({ expense_id, owed_amount })))
    console.warn('[mock] unmocked', path)
    return json({ message: 'unmocked: ' + path }, 404)
  }
}
