import { beforeAll, describe, expect, it } from 'vitest'
import {
  decryptText,
  deriveRoomId,
  encodeKey,
  encryptText,
  fromBase64Url,
  generateKeyBytes,
  importKey,
  parseKey,
  toBase64Url,
} from './cipher'
import { roomFromHash } from './room'

const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
const FLAG = '\u{1F1F3}\u{1F1EC}'

/**
 * Made with Python's `cryptography` library (AESGCM), not with our code:
 * key bytes 0–31, IV bytes 0–11, additional data "glyphchat:v1", plaintext "😀🎉".
 */
const PYTHON_KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'
const PYTHON_ENVELOPE = 'v1.AAECAwQFBgcICQoL.t51OmzV6TJItbx7QVdx4V86tX4nrzyEA'
/** SHA-256("glyphchat-room:" + 32 zero bytes), first 10 bytes in hex, also from Python. */
const ZERO_KEY_ROOM = '2fe92d331029bad77417'

/** Swaps one character for a different valid one, which changes the decoded bytes. */
function flipChar(text: string, index: number): string {
  const replacement = text[index] === 'A' ? 'B' : 'A'
  return text.slice(0, index) + replacement + text.slice(index + 1)
}

let key: CryptoKey

beforeAll(async () => {
  key = await importKey(generateKeyBytes())
})

describe('base64url', () => {
  it('round-trips every byte value and short lengths', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i)
    expect(fromBase64Url(toBase64Url(all))).toEqual(all)
    for (let length = 0; length <= 5; length++) {
      const bytes = all.slice(0, length)
      expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes)
    }
  })

  it('uses - and _ instead of + and /, with no padding', () => {
    expect(toBase64Url(new Uint8Array([0xfb, 0xff]))).toBe('-_8')
  })

  it.each([
    { label: 'a plus sign', text: 'ab+c' },
    { label: 'padding', text: 'ab==' },
    { label: 'an impossible length', text: 'abcde' },
    { label: 'a space', text: 'ab c' },
  ])('rejects text with $label', ({ text }) => {
    expect(fromBase64Url(text)).toBeNull()
  })
})

describe('parseKey', () => {
  it('accepts a 32-byte key', () => {
    const bytes = generateKeyBytes()
    expect(parseKey(encodeKey(bytes))).toEqual(bytes)
  })

  it('rejects a key of the wrong length', () => {
    expect(parseKey(encodeKey(new Uint8Array(31)))).toBeNull()
  })

  it('rejects a second spelling of the same key', () => {
    // The last character carries 2 unused bits; "B" decodes to the same bytes as "A".
    expect(parseKey('A'.repeat(43))).not.toBeNull()
    expect(parseKey('A'.repeat(42) + 'B')).toBeNull()
  })

  it('rejects garbage', () => {
    expect(parseKey('not a key!')).toBeNull()
  })
})

describe('importKey', () => {
  it.each([16, 24, 31, 33])('refuses a %i-byte key (AES-256 only)', async (length) => {
    await expect(importKey(new Uint8Array(length))).rejects.toThrow(RangeError)
  })
})

describe('deriveRoomId', () => {
  it('matches an independent SHA-256 calculation', async () => {
    expect(await deriveRoomId(new Uint8Array(32))).toBe(ZERO_KEY_ROOM)
  })

  it('gives a valid room id that is the same for the same key and different for another', async () => {
    const bytes = generateKeyBytes()
    const id = await deriveRoomId(bytes)
    expect(roomFromHash(`#room=${id}`)).toBe(id)
    expect(await deriveRoomId(bytes)).toBe(id)
    const other = bytes.slice()
    other[0] ^= 1
    expect(await deriveRoomId(other)).not.toBe(id)
  })
})

describe('encryptText and decryptText', () => {
  it.each([
    { label: 'an empty message', text: '' },
    { label: 'whitespace only', text: ' \t\n' },
    { label: 'a skin-tone emoji', text: '\u{1F44D}\u{1F3FD}' },
    { label: 'plain text mixed with emoji', text: 'hello \u{1F44D}\u{1F3FD}' },
    { label: 'multi-part emoji (family, flag, keycap)', text: `😀 ${FAMILY}${FLAG}1\uFE0F\u20E3` },
    { label: 'a leading byte-order mark', text: '\uFEFFhi 😀' },
  ])('round-trips $label exactly', async ({ text }) => {
    expect(await decryptText(key, await encryptText(key, text))).toEqual({ ok: true, text })
  })

  it('uses a fresh IV every time, so the same text never looks the same', async () => {
    const first = await encryptText(key, '🔥')
    const second = await encryptText(key, '🔥')
    expect(first).not.toBe(second)
    expect(first).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/)
  })

  it('decrypts a message made by an independent implementation (Python cryptography)', async () => {
    const pythonBytes = parseKey(PYTHON_KEY)
    expect(pythonBytes).not.toBeNull()
    const pythonKey = await importKey(pythonBytes!)
    expect(await decryptText(pythonKey, PYTHON_ENVELOPE)).toEqual({ ok: true, text: '😀🎉' })
  })

  it('refuses the wrong key', async () => {
    const envelope = await encryptText(key, '🔒')
    const otherKey = await importKey(generateKeyBytes())
    expect((await decryptText(otherKey, envelope)).ok).toBe(false)
  })

  it.each([
    { label: 'text that is not an envelope', mutate: () => 'hello' },
    { label: 'an unknown version', mutate: (envelope: string) => envelope.replace(/^v1/, 'v2') },
    {
      label: 'an IV of the wrong size',
      mutate: (envelope: string) => {
        const [version, , ciphertext] = envelope.split('.')
        return `${version}.${toBase64Url(new Uint8Array(8))}.${ciphertext}`
      },
    },
    {
      label: 'a truncated ciphertext',
      mutate: (envelope: string) => {
        const [version, iv, ciphertext] = envelope.split('.')
        return `${version}.${iv}.${ciphertext.slice(0, 10)}`
      },
    },
  ])('refuses $label without throwing', async ({ mutate }) => {
    const envelope = await encryptText(key, '😀')
    expect((await decryptText(key, mutate(envelope))).ok).toBe(false)
  })

  it('detects a tampered ciphertext', async () => {
    const [version, iv, ciphertext] = (await encryptText(key, '😀🎉🔥')).split('.')
    expect((await decryptText(key, `${version}.${iv}.${flipChar(ciphertext, 5)}`)).ok).toBe(false)
  })

  it('detects a tampered IV', async () => {
    const [version, iv, ciphertext] = (await encryptText(key, '😀🎉🔥')).split('.')
    expect((await decryptText(key, `${version}.${flipChar(iv, 5)}.${ciphertext}`)).ok).toBe(false)
  })
})