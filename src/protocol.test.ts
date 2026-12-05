import { describe, expect, it } from 'vitest'
import { MAX_EMOJI } from './messages'
import { parseServerMessage, reconnectDelay } from './protocol'

const SENT_AT = '2026-12-05T12:00:00.000Z'

describe('parseServerMessage', () => {
  it('reads an emoji message', () => {
    const raw = JSON.stringify({ type: 'message', id: 'm1', text: '😀🎉', sentAt: SENT_AT })
    expect(parseServerMessage(raw)).toEqual({
      type: 'message',
      id: 'm1',
      text: '😀🎉',
      sentAt: new Date(SENT_AT),
    })
  })

  it('reads a presence count', () => {
    expect(parseServerMessage('{"type":"presence","count":2}')).toEqual({ type: 'presence', count: 2 })
  })

  it('reads an error', () => {
    expect(parseServerMessage('{"type":"error","error":"Slow down a little."}')).toEqual({
      type: 'error',
      error: 'Slow down a little.',
    })
  })

  it.each([
    { label: 'not JSON', raw: 'hello' },
    { label: 'an array', raw: '[]' },
    { label: 'an unknown type', raw: '{"type":"shout"}' },
    {
      label: 'a message containing text',
      raw: JSON.stringify({ type: 'message', id: 'm1', text: 'hi 😀', sentAt: SENT_AT }),
    },
    {
      label: 'a message over the emoji limit',
      raw: JSON.stringify({ type: 'message', id: 'm1', text: '😀'.repeat(MAX_EMOJI + 1), sentAt: SENT_AT }),
    },
    {
      label: 'a message with a bad date',
      raw: JSON.stringify({ type: 'message', id: 'm1', text: '😀', sentAt: 'yesterday' }),
    },
    {
      label: 'a message without an id',
      raw: JSON.stringify({ type: 'message', text: '😀', sentAt: SENT_AT }),
    },
    { label: 'a negative presence count', raw: '{"type":"presence","count":-1}' },
    { label: 'a presence count that is a string', raw: '{"type":"presence","count":"2"}' },
    { label: 'an error without text', raw: '{"type":"error"}' },
  ])('ignores $label', ({ raw }) => {
    expect(parseServerMessage(raw)).toBeNull()
  })
})

describe('reconnectDelay', () => {
  it.each([
    { attempt: 0, expected: 1000 },
    { attempt: 1, expected: 2000 },
    { attempt: 2, expected: 4000 },
    { attempt: 3, expected: 8000 },
    { attempt: 4, expected: 10_000 },
    { attempt: 10, expected: 10_000 },
  ])('waits $expected ms before attempt $attempt', ({ attempt, expected }) => {
    expect(reconnectDelay(attempt)).toBe(expected)
  })
})