// Adds someone who doesn't have ChipIn yet (030): a login nobody can use (no password, an address that
// can't get mail), under the name typed. In a group they claim it when they join (claim_guest); with no
// groupId (035) they're the caller's guest for expenses outside groups, claimed by link (claim_guest_link).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const env = (k: string) => Deno.env.get(k) ?? ''
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const fail = (error: string, status: number) => Response.json({ error }, { status, headers: cors })

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''
  const { data } = await admin.auth.getUser(jwt)
  if (!data.user) return fail('sign in required', 401)
  const { groupId, name } = (await req.json().catch(() => null)) ?? {}
  const clean = typeof name === 'string' ? name.trim().slice(0, 40) : ''
  if (!clean || (groupId != null && typeof groupId !== 'string')) return fail('Type their name.', 400)
  // Added as the caller: the group's rules check they're a member, and the notices say who added whom.
  const asCaller = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'),
    { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } })
  if (groupId) {
    const { data: mine } = await asCaller.from('group_members').select('user_id').eq('group_id', groupId).eq('user_id', data.user.id)
    if (!mine?.length) return fail('You can only add people to your own groups.', 403)  // before making a login
    const { count } = await admin.from('group_members').select('users!inner(is_guest)', { count: 'exact', head: true })
      .eq('group_id', groupId).eq('users.is_guest', true)
    if ((count ?? 0) >= 20) return fail('This group already has 20 people without the app. Send them a link instead.', 400)
  } else {
    const { count } = await admin.from('users').select('id', { count: 'exact', head: true }).eq('guest_of', data.user.id)
    if ((count ?? 0) >= 20) return fail("You've added 20 people without the app. Send them a link instead.", 400)
  }

  const { data: made, error } = await admin.auth.admin.createUser({
    email: `guest-${crypto.randomUUID()}@guest.invalid`, email_confirm: true, user_metadata: { name: clean },
  })
  if (error || !made.user) return fail("Couldn't add them. Try again.", 500)
  const id = made.user.id
  const { data: guest } = await admin.from('users').update({ is_guest: true, guest_of: groupId ? null : data.user.id }).eq('id', id)
    .select('id,name,username,email,interac_contact,is_guest,guest_of').single()
  const { error: joined } = groupId
    ? await asCaller.from('group_members').insert({ group_id: groupId, user_id: id, role: 'member' })
    : { error: null }
  if (!guest || joined) {
    await admin.auth.admin.deleteUser(id)  // nothing points at it yet
    return fail(joined ? 'You can only add people to your own groups.' : "Couldn't add them. Try again.", joined ? 403 : 500)
  }
  return Response.json(guest, { headers: cors })
})
