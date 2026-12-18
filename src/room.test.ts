import { describe, expect, it } from 'vitest'
import { encodeKey, generateKeyBytes } from './cipher'
import { TOKEN_PATTERN, inviteFromHash, inviteLink, keyFromHash, makeInviteToken } from './room'

describe('keyFromHash', () => {
  it('reads the key from an invite link', () => {
    const bytes = generateKeyBytes()
    expect(keyFromHash(`#k=${encodeKey(bytes)}`)).toEqual(bytes)
  })

  it('finds the key among other values', () => {
    const bytes = generateKeyBytes()
    expect(keyFromHash(`#x=1&k=${encodeKey(bytes)}`)).toEqual(bytes)
  })

  it.each([
    { label: 'no hash', hash: '' },
    { label: 'an old room link without a key', hash: '#room=k3x9abcd' },
    { label: 'a key that is too short', hash: '#k=abc' },
    { label: 'a second spelling of a key', hash: `#k=${'A'.repeat(42)}B` },
    { label: 'an empty key', hash: '#k=' },
    { label: 'only spaces', hash: '#k=%20%20' },
    { label: 'a valid key with a space added', hash: `#k=${'A'.repeat(43)}%20` },
    { label: 'a skin-tone emoji', hash: '#k=\u{1F44D}\u{1F3FD}' },
    { label: 'a flag', hash: '#k=\u{1F1F3}\u{1F1EC}' },
    { label: 'a ZWJ family', hash: '#k=\u{1F468}\u200D\u{1F469}\u200D\u{1F467}' },
    { label: 'a keycap', hash: '#k=1\uFE0F\u20E3' },
    { label: 'plain text mixed with emoji', hash: '#k=hello\u{1F600}' },
  ])('returns null for $label', ({ hash }) => {
    expect(keyFromHash(hash)).toBeNull()
  })
})


describe('inviteFromHash', () => {
  it('reads the invite from an invite link', () => {
    const token = 'a'.repeat(22)
    expect(inviteFromHash(`#k=abc&i=${token}`)).toBe(token)
  })

  it.each([
    { label: 'no invite', hash: '#k=abc' },
    { label: 'an invite that is too short', hash: '#k=abc&i=short' },
    { label: 'an invite with a space', hash: `#i=${'a'.repeat(21)}%20` },
  ])('returns null for $label', ({ hash }) => {
    expect(inviteFromHash(hash)).toBeNull()
  })
})

describe('makeInviteToken', () => {
  it('makes a 22-character token, different every time', () => {
    const first = makeInviteToken()
    expect(first).toMatch(TOKEN_PATTERN)
    expect(makeInviteToken()).not.toBe(first)
  })
})

describe('inviteLink', () => {
  it('builds a link that gives back the same key and invite', () => {
    const bytes = generateKeyBytes()
    const token = makeInviteToken()
    const hash = new URL(inviteLink('https://glyphchat-nathani.vercel.app/', encodeKey(bytes), token)).hash
    expect(keyFromHash(hash)).toEqual(bytes)
    expect(inviteFromHash(hash)).toBe(token)
  })
})