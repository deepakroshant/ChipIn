import { supabase } from './supabase'

// Lock-screen alerts (027). The browser holds the subscription; the server keeps a copy for whoever is signed in.
const KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined
const reg = () => navigator.serviceWorker.getRegistration()

/** Off where the browser can't (iPhone Safari until ChipIn is on the Home Screen) or no key is set. */
export const pushSupported = () => !!KEY && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export async function pushOn() {
  return pushSupported() && Notification.permission === 'granted' && !!(await (await reg())?.pushManager.getSubscription())
}

async function save(sub: PushSubscription) {
  const keys = sub.toJSON().keys ?? {}
  const { error } = await supabase.rpc('save_push_subscription', { p_endpoint: sub.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth })
  if (error) throw new Error(error.message)
}

/** Call straight from the tap: iPhone only asks for permission inside one. */
export async function enablePush() {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Alerts are blocked. Allow notifications for ChipIn in your settings, then try again.')
  const r = await reg()
  if (!r) throw new Error('Reload ChipIn and try again.')
  const key = Uint8Array.from(atob(KEY!.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
  await save((await r.pushManager.getSubscription()) ?? (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })))
}

/** Before signing out too, so the next person on this phone doesn't get your alerts. */
export async function disablePush() {
  if (!pushSupported()) return
  const sub = await (await reg())?.pushManager.getSubscription()
  if (!sub) return
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  await sub.unsubscribe()
}

/** Browsers renew subscriptions now and then; keep the server's copy current. Once per sign-in. */
export async function syncPush() {
  const sub = pushSupported() && Notification.permission === 'granted' ? await (await reg())?.pushManager.getSubscription() : null
  if (sub) await save(sub)
}
