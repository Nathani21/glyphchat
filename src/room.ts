import { parseKey, toBase64Url } from './cipher'

/** Invite and seat tokens: 16 random bytes in base64url, 22 characters (matches the relay). */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/

/** The one-time invite in a link (`#k=…&i=…`), or null if there isn't a valid one. */
export function inviteFromHash(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('i')
  return token !== null && TOKEN_PATTERN.test(token) ? token : null
}

/** A new random token, for invites and for this device's seat. */
export function makeToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
}

/** The link for one invited person: the room key plus their one-time invite. */
export function inviteLink(pageUrl: string, keyText: string, token: string): string {
  return `${pageUrl}#k=${keyText}&i=${token}`
}

/**
 * Reads the room key from an invite link's hash (`#k=…`). Returns the key bytes, or
 * null if there's no key or it isn't a valid 32-byte key. Old `#room=` links (from
 * before encryption) have no key, so opening one starts a new encrypted room.
 */
export function keyFromHash(hash: string): Uint8Array<ArrayBuffer> | null {
  const text = new URLSearchParams(hash.replace(/^#/, '')).get('k')
  return text === null ? null : parseKey(text)
}