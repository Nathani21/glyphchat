import { describe, expect, it } from 'vitest'
import { generateRoomId, roomFromHash } from './room'

describe('roomFromHash', () => {
  it.each([
    { label: 'a normal link', hash: '#room=k3x9abcd', expected: 'k3x9abcd' },
    { label: 'other values too', hash: '#other=1&room=abcd1', expected: 'abcd1' },
    { label: 'no hash', hash: '', expected: null },
    { label: 'an empty room', hash: '#room=', expected: null },
    { label: 'capital letters', hash: '#room=ABCD', expected: null },
    { label: 'a path trick', hash: '#room=../x', expected: null },
  ])('handles $label', ({ hash, expected }) => {
    expect(roomFromHash(hash)).toBe(expected)
  })
})

describe('generateRoomId', () => {
  it('uses the first character for the lowest random number', () => {
    expect(generateRoomId(() => 0)).toBe('aaaaaaaaaa')
  })

  it('uses the last character for the highest random number', () => {
    expect(generateRoomId(() => 0.9999)).toBe('9999999999')
  })

  it('always makes an id that roomFromHash accepts', () => {
    const id = generateRoomId(Math.random)
    expect(roomFromHash(`#room=${id}`)).toBe(id)
  })
})