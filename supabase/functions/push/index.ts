// Sends new notices (025) to phones as Web Push. The app calls this right after a change that tells
// someone. It claims every unsent notice from the last 10 minutes (anyone's), so each goes out once
// even when two people save at the same moment. Needs secrets VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { send, type Sub } from './webpush.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
const vapid = { subject: env('VAPID_SUBJECT') || env('SUPABASE_URL'), publicKey: env('VAPID_PUBLIC_KEY'), privateKey: env('VAPID_PRIVATE_KEY') }
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
type Note = { id: string; user_id: string; type: string; reference_id: string | null; actor_id: string | null; body: string | null }

// Where a tap goes: the same places the Activity list opens.
const urlFor = (n: Note) => n.reference_id ? `/${n.type.startsWith('member_') ? 'g' : 'e'}/${n.reference_id}` : n.actor_id ? `/p/${n.actor_id}` : '/activity'

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const { data } = await db.auth.getUser(req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '')
  if (!data.user) return Response.json({ error: 'sign in required' }, { status: 401, headers: cors })
  if (!vapid.privateKey) return Response.json({ sent: 0, error: 'push not configured' }, { headers: cors })

  const { data: claimed } = await db.from('notifications').update({ pushed_at: new Date().toISOString() })
    .is('pushed_at', null).gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
    .select('id,user_id,type,reference_id,actor_id,body')
  const notes = (claimed ?? []) as Note[]
  if (!notes.length) return Response.json({ sent: 0 }, { headers: cors })
  const { data: rows } = await db.from('push_subscriptions').select('endpoint,p256dh,auth,user_id')
    .in('user_id', [...new Set(notes.map(n => n.user_id))])
  const subs = (rows ?? []) as (Sub & { user_id: string })[]

  let sent = 0
  await Promise.all(notes.flatMap(n => subs.filter(s => s.user_id === n.user_id).map(async s => {
    const r = await send(s, { title: 'ChipIn', body: n.body ?? 'Something changed', url: urlFor(n), tag: n.id }, vapid).catch(() => null)
    await r?.body?.cancel()
    if (r?.ok) sent++
    else if (r?.status === 404 || r?.status === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint)
    else console.error('push failed', r?.status ?? 'network', new URL(s.endpoint).host)
  })))
  return Response.json({ sent }, { headers: cors })
})
