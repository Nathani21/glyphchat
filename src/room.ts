import { parseKey } from './cipher'

/**
 * Reads the room key from an invite link's hash (`#k=…`). Returns the key bytes, or
 * null if there's no key or it isn't a valid 32-byte key. Old `#room=` links (from
 * before encryption) have no key, so opening one starts a new encrypted room.
 */
export function keyFromHash(hash: string): Uint8Array<ArrayBuffer> | null {
  const text = new URLSearchParams(hash.replace(/^#/, '')).get('k')
  return text === null ? null : parseKey(text)
}