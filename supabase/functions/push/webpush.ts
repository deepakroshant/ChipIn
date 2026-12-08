// Web Push with WebCrypto only: aes128gcm payload encryption (RFC 8291) and VAPID (RFC 8292).
// Runs in Deno (the push function) and Node (webpush.test.ts checks it against the RFC's example).

const te = new TextEncoder()
type Bytes = Uint8Array<ArrayBuffer>
export const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) { out.set(p, i); i += p.length }
  return out
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8))
}

/** A P-256 private key from its base64url `d` and its 65-byte public key. */
export const ecKey = (d: string, pub: Bytes, alg: 'ECDH' | 'ECDSA') =>
  crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)) },
    { name: alg, namedCurve: 'P-256' }, false, alg === 'ECDH' ? ['deriveBits'] : ['sign'])

export type Sub = { endpoint: string; p256dh: string; auth: string }
export type Vapid = { subject: string; publicKey: string; privateKey: string }

/** salt | record size 4096 | 65 | sender key | AES-GCM(data | 0x02). `fixed` only for the RFC test. */
export async function encrypt(data: Bytes, sub: Pick<Sub, 'p256dh' | 'auth'>,
  fixed?: { asPrivate: CryptoKey; asPublic: Bytes; salt: Bytes }) {
  let asPrivate = fixed?.asPrivate, asPublic = fixed?.asPublic
  if (!asPrivate || !asPublic) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    asPrivate = pair.privateKey
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  }
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const uaPublic = unb64u(sub.p256dh)
  const ua = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: ua }, asPrivate, 256))
  const ikm = await hkdf(unb64u(sub.auth), ecdh, cat(te.encode('WebPush: info\0'), uaPublic, asPublic), 32)
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12)
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(data, new Uint8Array([2]))))
  const head = new Uint8Array(21)
  head.set(salt)
  new DataView(head.buffer).setUint32(16, 4096)
  head[20] = 65
  return cat(head, asPublic, sealed)
}

/** Authorization header: an ES256 JWT for the push service's origin, good for 12 hours. */
export async function vapidAuth(endpoint: string, v: Vapid, now = Date.now()) {
  const part = (o: object) => b64u(te.encode(JSON.stringify(o)))
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject })}`
  const key = await ecKey(v.privateKey, unb64u(v.publicKey), 'ECDSA')
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(unsigned)))
  return `vapid t=${unsigned}.${b64u(sig)}, k=${v.publicKey}`
}

/** One message to one browser. The caller reads the status: 404/410 mean the subscription is gone. */
export async function send(sub: Sub, message: object, v: Vapid) {
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuth(sub.endpoint, v), 'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high',
    },
    body: await encrypt(te.encode(JSON.stringify(message)), sub),
  })
}
