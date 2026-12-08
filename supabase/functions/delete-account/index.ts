// Deletes the caller's account (030). prepare_account_deletion runs as them (square with everyone, leave
// groups, wipe the profile); then the login is soft-deleted: auth.users keeps the row, so the expenses and
// payments others still have keep pointing at "Deleted user". Safe to retry: both steps can run again.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const env = (k: string) => Deno.env.get(k) ?? ''
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''
  const { data } = await admin.auth.getUser(jwt)
  if (!data.user) return Response.json({ error: 'sign in required' }, { status: 401, headers: cors })

  const asCaller = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'),
    { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } })
  const { error } = await asCaller.rpc('prepare_account_deletion')
  if (error) return Response.json({ error: error.message }, { status: 400, headers: cors })
  await admin.storage.from('avatars').remove([`${data.user.id}/avatar.jpg`]) // their photo goes too (public bucket)
  const { error: gone } = await admin.auth.admin.deleteUser(data.user.id, true)
  if (gone) return Response.json({ error: "Couldn't delete the login. Try again." }, { status: 500, headers: cors })
  return Response.json({ deleted: true }, { headers: cors })
})
