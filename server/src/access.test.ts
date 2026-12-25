import { describe, expect, it } from 'vitest'
import { HISTORY_LIMIT, ROOM_TTL_SECONDS, RoomAccess, hashToken } from './access.ts'
import { MemoryStore, type KeyValueStore } from './store.ts'

const ROOM = 'a1b2c3d4e5f6a7b8c9d0'
const OTHER_ROOM = 'ffffffffffffffffffff'
const INVITE = 'invite'.padEnd(22, '0')
const ALICE = 'alice'.padEnd(22, '0')
const BOB = 'bob'.padEnd(22, '0')
const CAROL = 'carol'.padEnd(22, '0')

const HELLO = { id: 'm1', text: 'v1.iv.ciphertext', sentAt: '2026-12-24T12:00:00.000Z' }

const creating = (seat: string) => ({ seat, invite: null, create: true })
const seated = (seat: string) => ({ seat, invite: null, create: false })
const invited = (seat: string, invite: string) => ({ seat, invite, create: false })

function setup() {
  let now = 1_000_000
  const access = new RoomAccess(new MemoryStore(() => now))
  return { access, advance: (seconds: number) => (now += seconds * 1000) }
}

describe('RoomAccess', () => {
  it('lets the creator of a new room in', async () => {
    const { access } = setup()
    expect(await access.join(ROOM, creating(ALICE))).toEqual({ ok: true })
  })

  it('refuses to "create" a room that already exists', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    expect(await access.join(ROOM, creating(BOB))).toEqual({ ok: false, reason: 'not-invited' })
  })

  it('lets the creator retry when the first answer was lost', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    expect(await access.join(ROOM, creating(ALICE))).toEqual({ ok: true })
  })

  it('lets a seat back in', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    expect(await access.join(ROOM, seated(ALICE))).toEqual({ ok: true })
  })

  it('refuses a seat it has never seen', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    expect(await access.join(ROOM, seated(BOB))).toEqual({ ok: false, reason: 'not-invited' })
  })

  it('lets an invite in exactly once', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.addInvite(ROOM, INVITE)
    expect(await access.join(ROOM, invited(BOB, INVITE))).toEqual({ ok: true })
    expect(await access.join(ROOM, invited(CAROL, INVITE))).toEqual({ ok: false, reason: 'invite-used' })
  })

  it('lets an invited person retry when the first answer was lost', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.addInvite(ROOM, INVITE)
    await access.join(ROOM, invited(BOB, INVITE))
    expect(await access.join(ROOM, invited(BOB, INVITE))).toEqual({ ok: true })
  })

  it('lets two tabs with the same seat use one invite at the same moment', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.addInvite(ROOM, INVITE)
    const both = await Promise.all([access.join(ROOM, invited(BOB, INVITE)), access.join(ROOM, invited(BOB, INVITE))])
    expect(both).toEqual([{ ok: true }, { ok: true }])
  })

  it('still refuses a used invite to a different seat at the same moment', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.addInvite(ROOM, INVITE)
    const both = await Promise.all([access.join(ROOM, invited(BOB, INVITE)), access.join(ROOM, invited(CAROL, INVITE))])
    expect(both).toContainEqual({ ok: true })
    expect(both).toContainEqual({ ok: false, reason: 'invite-used' })
  })

  it('lets two tabs with the same seat create the room at the same moment', async () => {
    const { access } = setup()
    const both = await Promise.all([access.join(ROOM, creating(ALICE)), access.join(ROOM, creating(ALICE))])
    expect(both).toEqual([{ ok: true }, { ok: true }])
  })

  it('refuses an invite made for another room', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.join(OTHER_ROOM, creating(ALICE))
    await access.addInvite(ROOM, INVITE)
    expect(await access.join(OTHER_ROOM, invited(BOB, INVITE))).toEqual({ ok: false, reason: 'invite-used' })
  })

  it('refuses to register the same invite twice', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    expect(await access.addInvite(ROOM, INVITE)).toBe('added')
    expect(await access.addInvite(ROOM, INVITE)).toBe('failed')
  })

  it('refuses invites for a chat that does not exist or has ended', async () => {
    const { access, advance } = setup()
    expect(await access.addInvite(ROOM, INVITE)).toBe('ended')
    await access.join(ROOM, creating(ALICE))
    advance(ROOM_TTL_SECONDS)
    expect(await access.addInvite(ROOM, INVITE)).toBe('ended')
  })

  it('says the chat has ended once a week passes without messages', async () => {
    const { access, advance } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.addInvite(ROOM, INVITE)
    advance(ROOM_TTL_SECONDS)
    expect(await access.join(ROOM, seated(ALICE))).toEqual({ ok: false, reason: 'no-room' })
    expect(await access.join(ROOM, invited(BOB, INVITE))).toEqual({ ok: false, reason: 'no-room' })
  })

  it('keeps a chat open while people keep talking', async () => {
    const { access, advance } = setup()
    await access.join(ROOM, creating(ALICE))
    advance(ROOM_TTL_SECONDS - 10)
    expect(await access.saveMessage(ROOM, ALICE, HELLO)).toBe('open')
    advance(20)
    expect(await access.join(ROOM, seated(ALICE))).toEqual({ ok: true })
  })

  it('never reopens a chat that has ended', async () => {
    const { access, advance } = setup()
    await access.join(ROOM, creating(ALICE))
    advance(ROOM_TTL_SECONDS)
    expect(await access.saveMessage(ROOM, ALICE, HELLO)).toBe('ended')
    expect(await access.join(ROOM, seated(ALICE))).toEqual({ ok: false, reason: 'no-room' })
  })

  it('ends a chat for everyone: seats, invites, new invites and messages all stop', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.addInvite(ROOM, INVITE)
    expect(await access.end(ROOM)).toBe(true)
    expect(await access.join(ROOM, seated(ALICE))).toEqual({ ok: false, reason: 'no-room' })
    expect(await access.join(ROOM, invited(BOB, INVITE))).toEqual({ ok: false, reason: 'no-room' })
    expect(await access.addInvite(ROOM, 'another'.padEnd(22, '0'))).toBe('ended')
    expect(await access.saveMessage(ROOM, ALICE, HELLO)).toBe('ended')
  })

  it('never lets anyone create an ended chat again', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.end(ROOM)
    expect(await access.join(ROOM, creating(ALICE))).toEqual({ ok: false, reason: 'no-room' })
    expect(await access.join(ROOM, creating(CAROL))).toEqual({ ok: false, reason: 'no-room' })
  })

  it('never leaves a room behind when someone creates it at the moment it ends', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await Promise.all([access.end(ROOM), access.join(ROOM, creating(CAROL)), access.join(ROOM, creating(BOB))])
    expect(await access.saveMessage(ROOM, ALICE, HELLO)).toBe('ended')
    expect(await access.join(ROOM, creating(CAROL))).toEqual({ ok: false, reason: 'no-room' })
  })

  it('can end a chat twice, and leaves other chats alone', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.join(OTHER_ROOM, creating(BOB))
    expect(await access.end(ROOM)).toBe(true)
    expect(await access.end(ROOM)).toBe(true)
    expect(await access.join(OTHER_ROOM, seated(BOB))).toEqual({ ok: true })
  })

  it('gives back saved messages in order, marking your own', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    const reply = { ...HELLO, id: 'm2' }
    await access.saveMessage(ROOM, ALICE, HELLO)
    await access.saveMessage(ROOM, BOB, reply)
    expect(await access.history(ROOM, ALICE)).toEqual([{ ...HELLO, mine: true }, { ...reply, mine: false }])
    expect(await access.history(ROOM, BOB)).toEqual([{ ...HELLO, mine: false }, { ...reply, mine: true }])
    expect(await access.history(OTHER_ROOM, ALICE)).toEqual([])
  })

  it('keeps only the newest messages', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    for (let n = 0; n < HISTORY_LIMIT + 5; n++) await access.saveMessage(ROOM, ALICE, { ...HELLO, id: `m${n}` })
    const history = await access.history(ROOM, ALICE)
    expect(history?.length).toBe(HISTORY_LIMIT)
    expect(history?.[0]?.id).toBe('m5')
    expect(history?.at(-1)?.id).toBe(`m${HISTORY_LIMIT + 4}`)
  })

  it('deletes the messages when a chat ends, and saves none afterwards', async () => {
    const { access } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.saveMessage(ROOM, ALICE, HELLO)
    await access.end(ROOM)
    expect(await access.saveMessage(ROOM, ALICE, HELLO)).toBe('ended')
    expect(await access.history(ROOM, ALICE)).toEqual([])
  })

  it('forgets the messages when a chat expires', async () => {
    const { access, advance } = setup()
    await access.join(ROOM, creating(ALICE))
    await access.saveMessage(ROOM, ALICE, HELLO)
    advance(ROOM_TTL_SECONDS)
    expect(await access.history(ROOM, ALICE)).toEqual([])
  })

  it('reports storage trouble instead of throwing', async () => {
    const down = () => Promise.reject(new Error('down'))
    const broken: KeyValueStore = {
      get: down,
      set: down,
      setIfAbsent: down,
      getAndDelete: down,
      delete: down,
      expire: down,
      transfer: down,
      setPairUnlessBlocked: down,
      setIfAbsentWhileExists: down,
      appendWhileExists: down,
      list: down,
    }
    const access = new RoomAccess(broken)
    expect(await access.join(ROOM, creating(ALICE))).toEqual({ ok: false, reason: 'unavailable' })
    expect(await access.addInvite(ROOM, INVITE)).toBe('failed')
    expect(await access.saveMessage(ROOM, ALICE, HELLO)).toBe('unknown')
    expect(await access.history(ROOM, ALICE)).toBeNull()
    expect(await access.end(ROOM)).toBe(false)
  })

  it('stores only hashes of seats and invites, never the tokens', async () => {
    // Every key written, and every saved message.
    const keys: string[] = []
    const memory = new MemoryStore()
    const recording: KeyValueStore = {
      get: (key) => memory.get(key),
      set: (key, value, ttl) => (keys.push(key), memory.set(key, value, ttl)),
      setIfAbsent: (key, value, ttl) => (keys.push(key), memory.setIfAbsent(key, value, ttl)),
      getAndDelete: (key) => memory.getAndDelete(key),
      delete: (...gone) => memory.delete(...gone),
      expire: (key, ttl) => memory.expire(key, ttl),
      transfer: (from, to, value, ttl) => (keys.push(from, to), memory.transfer(from, to, value, ttl)),
      setPairUnlessBlocked: (blocker, first, second) => (
        keys.push(first.key, second.key), memory.setPairUnlessBlocked(blocker, first, second)
      ),
      setIfAbsentWhileExists: (guard, entry) => (keys.push(entry.key), memory.setIfAbsentWhileExists(guard, entry)),
      appendWhileExists: (guard, key, value, max, ttl) => (
        keys.push(key, value), memory.appendWhileExists(guard, key, value, max, ttl)
      ),
      list: (key) => memory.list(key),
    }
    const access = new RoomAccess(recording)
    await access.join(ROOM, creating(ALICE))
    await access.addInvite(ROOM, INVITE)
    await access.join(ROOM, invited(BOB, INVITE))
    await access.saveMessage(ROOM, BOB, HELLO)
    const all = keys.join(' ')
    for (const token of [ALICE, BOB, INVITE]) expect(all).not.toContain(token)
    expect(all).toContain(hashToken(INVITE))
  })
})