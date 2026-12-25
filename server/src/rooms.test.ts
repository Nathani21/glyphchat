import { describe, expect, it } from 'vitest'
import {
  HEARTBEAT_MS,
  Heartbeat,
  MAX_TEXT_LENGTH,
  RoomRegistry,
  createRateLimiter,
  isValidRoomId,
  parseClientMessage,
  roomIdFromUrl,
} from './rooms.ts'

describe('isValidRoomId', () => {
  it.each(['k3x9', 'abcd1234', 'a'.repeat(32)])('accepts %s', (id) => {
    expect(isValidRoomId(id)).toBe(true)
  })

  it.each(['', 'abc', 'ABCD', 'ab cd', '../room', 'a'.repeat(33)])('rejects "%s"', (id) => {
    expect(isValidRoomId(id)).toBe(false)
  })
})

describe('roomIdFromUrl', () => {
  it.each([
    { label: 'a normal URL', url: '/?room=abcd', expected: 'abcd' },
    { label: 'no room', url: '/', expected: '' },
    { label: 'no URL', url: undefined, expected: '' },
    { label: 'a URL that cannot be parsed', url: '//?room=abcd', expected: '' },
  ])('handles $label', ({ url, expected }) => {
    expect(roomIdFromUrl(url)).toBe(expected)
  })
})

describe('parseClientMessage', () => {
  it('accepts a send message', () => {
    expect(parseClientMessage('{"type":"send","text":"😀"}')).toEqual({
      ok: true,
      message: { type: 'send', id: null, text: '😀' },
    })
  })

  it('keeps a valid message id', () => {
    const id = '0b9e7d5c-3f1a-4c2e-8d6b-1a2b3c4d5e6f'
    expect(parseClientMessage(JSON.stringify({ type: 'send', id, text: '😀' }))).toEqual({
      ok: true,
      message: { type: 'send', id, text: '😀' },
    })
  })

  it.each([{ id: 'short' }, { id: 7 }, { id: '' }])('rejects the message id $id', ({ id }) => {
    expect(parseClientMessage(JSON.stringify({ type: 'send', id, text: '😀' }))).toEqual({
      ok: false,
      error: 'Bad message id.',
    })
  })

  it('accepts text at exactly the maximum length', () => {
    const raw = JSON.stringify({ type: 'send', text: 'a'.repeat(MAX_TEXT_LENGTH) })
    expect(parseClientMessage(raw).ok).toBe(true)
  })

  it.each([
    { label: 'not JSON', raw: 'hello', error: 'Messages must be JSON.' },
    { label: 'null', raw: 'null', error: 'Messages must be JSON objects.' },
    { label: 'an array', raw: '[]', error: 'Messages must be JSON objects.' },
    { label: 'an unknown type', raw: '{"type":"shout","text":"😀"}', error: 'Unknown message type.' },
    { label: 'missing text', raw: '{"type":"send"}', error: 'Message text is missing.' },
    { label: 'blank text', raw: '{"type":"send","text":"  "}', error: 'Message text is missing.' },
    { label: 'text that is not a string', raw: '{"type":"send","text":42}', error: 'Message text is missing.' },
    {
      label: 'text one over the maximum',
      raw: JSON.stringify({ type: 'send', text: 'a'.repeat(MAX_TEXT_LENGTH + 1) }),
      error: 'Message is too long.',
    },
  ])('rejects $label', ({ raw, error }) => {
    expect(parseClientMessage(raw)).toEqual({ ok: false, error })
  })
})

describe('parseClientMessage: joining and invites', () => {
  const SEAT = 'a'.repeat(22)
  const INVITE = 'b'.repeat(22)

  it('accepts a join with a seat', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'join', seat: SEAT }))).toEqual({
      ok: true,
      message: { type: 'join', seat: SEAT, invite: null, create: false },
    })
  })

  it('accepts a join with an invite', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'join', seat: SEAT, invite: INVITE }))).toEqual({
      ok: true,
      message: { type: 'join', seat: SEAT, invite: INVITE, create: false },
    })
  })

  it('accepts a request to create the room', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'join', seat: SEAT, create: true }))).toEqual({
      ok: true,
      message: { type: 'join', seat: SEAT, invite: null, create: true },
    })
  })

  it.each([
    { label: 'a seat that is not a token', raw: JSON.stringify({ type: 'join', seat: 'short' }) },
    { label: 'create that is not true or false', raw: JSON.stringify({ type: 'join', seat: SEAT, create: 'yes' }) },
    { label: 'no seat', raw: JSON.stringify({ type: 'join', invite: INVITE }) },
  ])('rejects a join with $label', ({ raw }) => {
    expect(parseClientMessage(raw)).toEqual({ ok: false, error: 'Bad join request.' })
  })

  it('accepts a request to end the chat, ignoring anything extra', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'end', room: 'someone-elses-room' }))).toEqual({
      ok: true,
      message: { type: 'end' },
    })
  })

  it('accepts an invite token', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'invite', token: INVITE }))).toEqual({
      ok: true,
      message: { type: 'invite', token: INVITE },
    })
  })

  it('rejects an invite that is not a token', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'invite', token: 'nope' }))).toEqual({
      ok: false,
      error: 'Bad invite.',
    })
  })
})

describe('createRateLimiter', () => {
  it('allows up to the limit within the window, then blocks', () => {
    const allow = createRateLimiter(3, 1000)
    expect([allow(0), allow(100), allow(200), allow(300)]).toEqual([true, true, true, false])
  })

  it('allows again once old messages leave the window', () => {
    const allow = createRateLimiter(2, 1000)
    allow(0)
    allow(100)
    expect(allow(999)).toBe(false)
    expect(allow(1000)).toBe(true)
  })
})

describe('RoomRegistry', () => {
  it('tracks members and finds the others in a room', () => {
    const rooms = new RoomRegistry<string>(10)
    rooms.join('room1', 'ada')
    rooms.join('room1', 'bo')
    rooms.join('room2', 'cy')
    expect(rooms.size('room1')).toBe(2)
    expect(rooms.others('room1', 'ada')).toEqual(['bo'])
    expect(rooms.members('room2')).toEqual(['cy'])
  })

  it('refuses to join a full room', () => {
    const rooms = new RoomRegistry<string>(2)
    expect(rooms.join('room1', 'ada')).toBe(true)
    expect(rooms.join('room1', 'bo')).toBe(true)
    expect(rooms.join('room1', 'cy')).toBe(false)
    expect(rooms.size('room1')).toBe(2)
  })

  it('says when a room is full', () => {
    const rooms = new RoomRegistry<string>(2)
    rooms.join('room1', 'ada')
    expect(rooms.isFull('room1')).toBe(false)
    rooms.join('room1', 'bo')
    expect(rooms.isFull('room1')).toBe(true)
  })

  it('counts a held place as taken until it is released', () => {
    const rooms = new RoomRegistry<string>(2)
    rooms.join('room1', 'ada')
    const place = rooms.reserve('room1')
    expect(place).toEqual({ roomId: 'room1', cancelled: false })
    expect(rooms.isFull('room1')).toBe(true)
    expect(rooms.reserve('room1')).toBeNull()
    if (place) rooms.release(place)
    expect(rooms.isFull('room1')).toBe(false)
  })

  it('cancels only the joins still being checked in the chat that ended', () => {
    const rooms = new RoomRegistry<string>(10)
    const first = rooms.reserve('room1')
    const second = rooms.reserve('room1')
    const elsewhere = rooms.reserve('room2')
    rooms.cancelReservations('room1')
    expect([first?.cancelled, second?.cancelled, elsewhere?.cancelled]).toEqual([true, true, false])
    // A join that starts afterwards asks storage itself, so it begins uncancelled.
    expect(rooms.reserve('room1')?.cancelled).toBe(false)
  })

  it('forgets a room once everyone has left', () => {
    const rooms = new RoomRegistry<string>(10)
    rooms.join('room1', 'ada')
    rooms.leave('room1', 'ada')
    expect(rooms.size('room1')).toBe(0)
    expect(rooms.roomCount).toBe(0)
  })

  it('ignores leaving a room that does not exist', () => {
    const rooms = new RoomRegistry<string>(10)
    expect(() => rooms.leave('nowhere', 'ada')).not.toThrow()
  })
})


describe('HEARTBEAT_MS', () => {
  it('clears a ghost connection within a minute without pinging wastefully often', () => {
    // A ghost misses one ping and is dropped at the next, so it lasts at most two beats.
    expect(HEARTBEAT_MS * 2).toBeLessThanOrEqual(60_000)
    // Much more often than every 10 seconds would keep phones' radios busy for nothing.
    expect(HEARTBEAT_MS).toBeGreaterThanOrEqual(10_000)
  })
})


describe('Heartbeat', () => {
  it('pings a new connection on the first beat', () => {
    const heartbeat = new Heartbeat<{ id: string }>()
    const phone = { id: 'phone' }
    heartbeat.markAlive(phone)
    expect(heartbeat.beat([phone])).toEqual({ drop: [], ping: [phone] })
  })

  it('drops a connection that never answers, on the second beat', () => {
    const heartbeat = new Heartbeat<{ id: string }>()
    const phone = { id: 'phone' }
    heartbeat.markAlive(phone)
    heartbeat.beat([phone]) // pinged, but no answer comes
    expect(heartbeat.beat([phone])).toEqual({ drop: [phone], ping: [] })
  })

  it('keeps a connection that answers every ping', () => {
    const heartbeat = new Heartbeat<{ id: string }>()
    const laptop = { id: 'laptop' }
    heartbeat.markAlive(laptop)
    for (let beat = 0; beat < 5; beat++) {
      expect(heartbeat.beat([laptop])).toEqual({ drop: [], ping: [laptop] })
      heartbeat.markAlive(laptop) // the pong
    }
  })

  it('drops only the silent one when one answers and one does not', () => {
    const heartbeat = new Heartbeat<{ id: string }>()
    const laptop = { id: 'laptop' }
    const phone = { id: 'phone' }
    heartbeat.markAlive(laptop)
    heartbeat.markAlive(phone)
    heartbeat.beat([laptop, phone])
    heartbeat.markAlive(laptop) // only the laptop answers
    expect(heartbeat.beat([laptop, phone])).toEqual({ drop: [phone], ping: [laptop] })
  })
})