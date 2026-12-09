// Sends new notices (025) to phones as Web Push. The database pokes this after every change that tells
// someone (031, pg_net), so only a caller holding the hook key gets in. It claims every unsent notice
// from the last 10 minutes, so each goes out once even when two pokes cross.
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PUSH_HOOK_KEY.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { send, type Sub } from './webpush.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
const vapid = { subject: env('VAPID_SUBJECT') || env('SUPABASE_URL'), publicKey: env('VAPID_PUBLIC_KEY'), privateKey: env('VAPID_PRIVATE_KEY') }
type Note = { id: string; user_id: string; type: string; reference_id: string | null; actor_id: string | null; body: string | null }

// Where a tap goes: the same places the Activity list opens (noticeUrl in web/src/ui.tsx).
const urlFor = (n: Note) => n.reference_id ? `/${n.type.startsWith('member_') ? 'g' : 'e'}/${n.reference_id}` : n.actor_id ? `/p/${n.actor_id}` : '/activity'
// The switches in Profile → Alerts (users.push_mute).
const kind = (t: string) => t.startsWith('expense_') ? 'expenses' : t.startsWith('payment') ? 'payments' : t === 'comment' ? 'comments' : 'groups'
// Compare digests, not the strings, so the response time says nothing about the key.
const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).join()

Deno.serve(async req => {
  const key = env('PUSH_HOOK_KEY')
  if (!key || await digest(req.headers.get('x-push-key') ?? '') !== await digest(key)) return Response.json({ error: 'not allowed' }, { status: 401 })
  if (!vapid.privateKey) return Response.json({ sent: 0, error: 'push not configured' })

  const { data: claimed } = await db.from('notifications').update({ pushed_at: new Date().toISOString() })
    .is('pushed_at', null).gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
    .select('id,user_id,type,reference_id,actor_id,body')
  const notes = (claimed ?? []) as Note[]
  if (!notes.length) return Response.json({ sent: 0 })
  const who = [...new Set(notes.map(n => n.user_id))]
  const [{ data: rows }, { data: prefs }, ...unread] = await Promise.all([
    db.from('push_subscriptions').select('endpoint,p256dh,auth,user_id').in('user_id', who),
    db.from('users').select('id,push_mute').in('id', who),
    // one exact count each (a row read stops at 1000); a failed count sends no badge rather than 0
    ...who.map(u => db.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', u).eq('is_read', false)),
  ])
  const subs = (rows ?? []) as (Sub & { user_id: string })[]
  const muted = new Map((prefs ?? []).map(u => [u.id as string, (u.push_mute ?? []) as string[]]))
  const counts = new Map(who.map((u, i) => [u, unread[i].count ?? undefined]))
  const count = (u: string) => counts.get(u)

  let sent = 0
  await Promise.all(notes.filter(n => !muted.get(n.user_id)?.includes(kind(n.type))).flatMap(n => subs.filter(s => s.user_id === n.user_id).map(async s => {
    const r = await send(s, { title: 'ChipIn', body: n.body ?? 'Something changed', url: urlFor(n), tag: n.id, count: count(n.user_id) }, vapid).catch(() => null)
    await r?.body?.cancel()
    if (r?.ok) sent++
    else if (r?.status === 404 || r?.status === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint)
    else console.error('push failed', r?.status ?? 'network', new URL(s.endpoint).host)
  })))
  return Response.json({ sent })
})
