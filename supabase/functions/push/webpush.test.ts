// Run: node supabase/functions/push/webpush.test.ts
import assert from 'node:assert/strict'
import { b64u, ecKey, encrypt, unb64u, vapidAuth } from './webpush.ts'

// RFC 8291 §5 and Appendix A: their keys and salt must give their exact message body.
const asPublic = unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8')
const body = await encrypt(new TextEncoder().encode('When I grow up, I want to be a watermelon'),
  { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
  { asPrivate: await ecKey('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', asPublic, 'ECDH'), asPublic, salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw') })
assert.equal(b64u(body),
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
  'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')

// RFC 8292: header and claims as the push services expect, and the signature checks out with the public key.
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const publicKey = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
const privateKey = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d!
const header = await vapidAuth('https://fcm.googleapis.com/fcm/send/abc', { subject: 'https://example.com', publicKey, privateKey }, 1_700_000_000_000)
const m = header.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/)
assert.ok(m, header)
const json = (s: string) => JSON.parse(new TextDecoder().decode(unb64u(s)))
assert.deepEqual(json(m[1]), { typ: 'JWT', alg: 'ES256' })
assert.deepEqual(json(m[2]), { aud: 'https://fcm.googleapis.com', exp: 1_700_000_000 + 12 * 3600, sub: 'https://example.com' })
assert.equal(m[4], publicKey)
assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, unb64u(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`)))
console.log('webpush: ok')
