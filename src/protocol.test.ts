import { describe, expect, it } from 'vitest'
import { MAX_ENVELOPE_LENGTH, MAX_HISTORY, REFUSAL_REASONS, parseServerMessage, reconnectDelay } from './protocol'

const SENT_AT = '2026-12-05T12:00:00.000Z'
const ENVELOPE = 'v1.AAECAwQFBgcICQoL.t51OmzV6TJItbx7QVdx4V86tX4nrzyEA'

describe('parseServerMessage', () => {
  it('reads an encrypted message', () => {
    const raw = JSON.stringify({ type: 'message', id: 'm1', text: ENVELOPE, sentAt: SENT_AT })
    expect(parseServerMessage(raw)).toEqual({
      type: 'message',
      id: 'm1',
      envelope: ENVELOPE,
      sentAt: new Date(SENT_AT),
      mine: false,
    })
  })

  it('reads a live message sent from another tab of this browser', () => {
    const raw = JSON.stringify({ type: 'message', id: 'm1', text: ENVELOPE, sentAt: SENT_AT, mine: true })
    expect(parseServerMessage(raw)).toEqual({
      type: 'message',
      id: 'm1',
      envelope: ENVELOPE,
      sentAt: new Date(SENT_AT),
      mine: true,
    })
  })

  it('reads an empty list of saved messages', () => {
    expect(parseServerMessage('{"type":"history","messages":[]}')).toEqual({ type: 'history', messages: [] })
  })

  it('reads a failure to load saved messages', () => {
    expect(parseServerMessage('{"type":"history-failed"}')).toEqual({ type: 'history-failed' })
  })

  it('reads saved messages, skipping broken ones', () => {
    const good = { id: 'm1', text: ENVELOPE, sentAt: SENT_AT, mine: true }
    const messages = [good, null, 'x', { ...good, id: 7 }, { ...good, sentAt: 'then' }, { ...good, id: 'm2', mine: 'yes' }]
    expect(parseServerMessage(JSON.stringify({ type: 'history', messages }))).toEqual({
      type: 'history',
      messages: [
        { id: 'm1', envelope: ENVELOPE, sentAt: new Date(SENT_AT), mine: true },
        { id: 'm2', envelope: ENVELOPE, sentAt: new Date(SENT_AT), mine: false },
      ],
    })
  })

  it('reads at most the newest MAX_HISTORY saved messages', () => {
    const messages = Array.from({ length: MAX_HISTORY + 1 }, (_, n) => ({ id: `m${n}`, text: ENVELOPE, sentAt: SENT_AT }))
    const result = parseServerMessage(JSON.stringify({ type: 'history', messages }))
    expect(result?.type === 'history' && result.messages.length).toBe(MAX_HISTORY)
    expect(result?.type === 'history' && result.messages[0]?.id).toBe('m1')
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

  it('reads a joined message', () => {
    expect(parseServerMessage('{"type":"joined"}')).toEqual({ type: 'joined' })
  })

  it('reads an invite confirmation', () => {
    const token = 'a'.repeat(22)
    expect(parseServerMessage(JSON.stringify({ type: 'invited', token }))).toEqual({ type: 'invited', token })
  })

  it.each([...REFUSAL_REASONS])('reads a refusal because of %s', (reason) => {
    expect(parseServerMessage(JSON.stringify({ type: 'refused', reason }))).toEqual({ type: 'refused', reason })
  })

  it.each([
    { label: 'not JSON', raw: 'hello' },
    { label: 'an array', raw: '[]' },
    { label: 'an unknown type', raw: '{"type":"shout"}' },
    {
      label: 'a message longer than the relay allows',
      raw: JSON.stringify({ type: 'message', id: 'm1', text: 'a'.repeat(MAX_ENVELOPE_LENGTH + 1), sentAt: SENT_AT }),
    },
    {
      label: 'a message with a bad date',
      raw: JSON.stringify({ type: 'message', id: 'm1', text: ENVELOPE, sentAt: 'yesterday' }),
    },
    {
      label: 'a message without an id',
      raw: JSON.stringify({ type: 'message', text: ENVELOPE, sentAt: SENT_AT }),
    },
    { label: 'saved messages that are not a list', raw: '{"type":"history","messages":{}}' },
    { label: 'a negative presence count', raw: '{"type":"presence","count":-1}' },
    { label: 'a presence count that is a string', raw: '{"type":"presence","count":"2"}' },
    { label: 'an error without text', raw: '{"type":"error"}' },
    { label: 'an invite confirmation with a bad token', raw: '{"type":"invited","token":"short"}' },
    { label: 'a refusal with an unknown reason', raw: '{"type":"refused","reason":"because"}' },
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