/**
 * End-to-end encryption for glyphchat, using only the browser's built-in Web Crypto.
 *
 * Each room has a random 256-bit key that lives only in the invite link's #fragment,
 * which browsers never send to any server. Messages are encrypted with AES-256-GCM
 * before they leave the browser, so the relay only ever sees ciphertext.
 */

export const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const VERSION = 'v1'
/** Room ids are this many hex characters (80 bits) of a hash of the key. */
export const ROOM_ID_LENGTH = 20

/** Bound into every message, so a v1 message can't be passed off as some other format. */
const MESSAGE_LABEL = 'glyphchat:v1'
const ROOM_LABEL = new TextEncoder().encode('glyphchat-room:')

export type DecryptResult = { ok: true; text: string } | { ok: false; error: string }

/** Bytes to URL-safe base64 without padding (A–Z a–z 0–9 - _). */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** URL-safe base64 back to bytes, or null if the text isn't valid. */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null
  const padded = text.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (text.length % 4)) % 4)
  try {
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

/** A new random room key from the browser's secure generator. */
export function generateKeyBytes(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(KEY_BYTES))
}

/** The key as it appears in an invite link. */
export function encodeKey(bytes: Uint8Array): string {
  return toBase64Url(bytes)
}

/**
 * Reads a key from an invite link. Returns null unless it is exactly 32 bytes in
 * canonical form, so two different-looking links can never mean the same key.
 */
export function parseKey(text: string): Uint8Array<ArrayBuffer> | null {
  const bytes = fromBase64Url(text)
  if (!bytes || bytes.length !== KEY_BYTES || toBase64Url(bytes) !== text) return null
  return bytes
}

/** Turns key bytes into a Web Crypto key that can encrypt and decrypt but never be exported. */
export async function importKey(bytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  // Web Crypto would quietly accept 16 or 24 bytes as AES-128/192; glyphchat is AES-256 only.
  // A wrong length is a programming mistake (links go through parseKey), so it throws.
  if (bytes.length !== KEY_BYTES) {
    throw new RangeError(`Room keys must be ${KEY_BYTES} bytes, got ${bytes.length}.`)
  }
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/**
 * The room id the relay sees: the first 80 bits of SHA-256("glyphchat-room:" + key), in hex.
 * Everyone with the link gets the same room; the relay can't work the key back out.
 */
export async function deriveRoomId(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const input = new Uint8Array(ROOM_LABEL.length + bytes.length)
  input.set(ROOM_LABEL)
  input.set(bytes, ROOM_LABEL.length)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
  return Array.from(digest.slice(0, ROOM_ID_LENGTH / 2), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Encrypts text as "<iv>.<ciphertext>", with a fresh random IV every time.
 * `label` isn't secret or sent, but opening fails unless it's exactly the same.
 */
export async function seal(key: CryptoKey, label: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const additionalData = new TextEncoder().encode(label)
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, new TextEncoder().encode(text)),
  )
  return `${toBase64Url(iv)}.${toBase64Url(ciphertext)}`
}

/** Opens what seal() made. Never throws: bad input, a wrong key or label, or tampering give { ok: false }. */
export async function open(key: CryptoKey, label: string, sealed: string): Promise<DecryptResult> {
  const parts = sealed.split('.')
  const iv = fromBase64Url(parts[0])
  const ciphertext = parts.length === 2 ? fromBase64Url(parts[1]) : null
  if (!iv || iv.length !== IV_BYTES || !ciphertext || ciphertext.length < TAG_BYTES) {
    return { ok: false, error: 'Damaged message.' }
  }
  try {
    const additionalData = new TextEncoder().encode(label)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, ciphertext)
    // ignoreBOM keeps a leading U+FEFF, so the text comes back exactly as it was sent.
    return { ok: true, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(plain) }
  } catch {
    return { ok: false, error: 'Could not decrypt (wrong key or tampered message).' }
  }
}

/** Encrypts one message as "v1.<iv>.<ciphertext>". */
export async function encryptText(key: CryptoKey, text: string): Promise<string> {
  return `${VERSION}.${await seal(key, MESSAGE_LABEL, text)}`
}

/** Decrypts one message. Never throws: bad input, a wrong key or tampering give { ok: false }. */
export async function decryptText(key: CryptoKey, envelope: string): Promise<DecryptResult> {
  const parts = envelope.split('.')
  if (parts.length !== 3 || parts[0] !== VERSION) {
    return { ok: false, error: 'Unknown message format.' }
  }
  return open(key, MESSAGE_LABEL, `${parts[1]}.${parts[2]}`)
}
