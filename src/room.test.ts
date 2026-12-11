import { describe, expect, it } from 'vitest'
import { encodeKey, generateKeyBytes } from './cipher'
import { keyFromHash } from './room'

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
  ])('returns null for $label', ({ hash }) => {
    expect(keyFromHash(hash)).toBeNull()
  })
})