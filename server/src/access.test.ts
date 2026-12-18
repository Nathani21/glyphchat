import { describe, expect, it } from 'vitest'
import { ROOM_TTL_SECONDS, RoomAccess, hashToken } from './access.ts'
import { MemoryStore, type KeyValueStore } from './store.ts'

const ROOM = 'a1b2c3d4e5f6a7b8c9d0'
const OTHER_ROOM = 'ffffffffffffffffffff'
const INVITE = 'invite-token-000000000'
const FAKE_SEAT = 'fake-seat-000000000000'
const NOBODY = { seat: null, invite: null, create: false }

function setup() {
  let now = 1_000_000
  let count = 0
  const store = new MemoryStore(() => now)
  const access = new RoomAccess(store, () => `seat-${String(++count).padStart(17, '0')}`)
  return { access, advance: (seconds: number) => (now += seconds * 1000) }
}

async function createRoom(access: RoomAccess, roomId = ROOM): Promise<string> {
  const result = await access.join(roomId, { ...NOBODY, create: true })
  if (!result.ok) throw new Error(`could not create room: ${result.reason}`)
  return result.seat
}

describe('RoomAccess', () => {
  it('gives a seat to whoever creates a new room', async () => {
    const { access } = setup()
    expect(await access.join(ROOM, { ...NOBODY, create: true })).toEqual({
      ok: true,
      seat: expect.stringMatching(/^seat-/),
    })
  })

  it('refuses to "create" a room that already exists', async () => {
    const { access } = setup()
    await createRoom(access)
    expect(await access.join(ROOM, { ...NOBODY, create: true })).toEqual({ ok: false, reason: 'not-invited' })
  })

  it('lets a seat back in', async () => {
    const { access } = setup()
    const seat = await createRoom(access)
    expect(await access.join(ROOM, { ...NOBODY, seat })).toEqual({ ok: true, seat })
  })

  it('refuses someone with no seat and no invite', async () => {
    const { access } = setup()
    await createRoom(access)
    expect(await access.join(ROOM, NOBODY)).toEqual({ ok: false, reason: 'not-invited' })
  })

  it('refuses a made-up seat', async () => {
    const { access } = setup()
    await createRoom(access)
    expect(await access.join(ROOM, { ...NOBODY, seat: FAKE_SEAT })).toEqual({ ok: false, reason: 'not-invited' })
  })

  it('lets an invite in exactly once', async () => {
    const { access } = setup()
    await createRoom(access)
    expect(await access.addInvite(ROOM, INVITE)).toBe(true)
    expect((await access.join(ROOM, { ...NOBODY, invite: INVITE })).ok).toBe(true)
    expect(await access.join(ROOM, { ...NOBODY, invite: INVITE })).toEqual({ ok: false, reason: 'invite-used' })
  })

  it('refuses an invite made for another room', async () => {
    const { access } = setup()
    await createRoom(access)
    await createRoom(access, OTHER_ROOM)
    await access.addInvite(ROOM, INVITE)
    expect(await access.join(OTHER_ROOM, { ...NOBODY, invite: INVITE })).toEqual({ ok: false, reason: 'invite-used' })
  })

  it('refuses to register the same invite twice', async () => {
    const { access } = setup()
    await createRoom(access)
    expect(await access.addInvite(ROOM, INVITE)).toBe(true)
    expect(await access.addInvite(ROOM, INVITE)).toBe(false)
  })

  it('falls back to the invite when the seat is unknown', async () => {
    const { access } = setup()
    await createRoom(access)
    await access.addInvite(ROOM, INVITE)
    const result = await access.join(ROOM, { ...NOBODY, seat: FAKE_SEAT, invite: INVITE })
    expect(result.ok && result.seat !== FAKE_SEAT).toBe(true)
  })

  it('says the chat has ended once a week passes without messages', async () => {
    const { access, advance } = setup()
    const seat = await createRoom(access)
    advance(ROOM_TTL_SECONDS)
    expect(await access.join(ROOM, { ...NOBODY, seat })).toEqual({ ok: false, reason: 'no-room' })
  })

  it('keeps a chat open while people keep talking', async () => {
    const { access, advance } = setup()
    const seat = await createRoom(access)
    advance(ROOM_TTL_SECONDS - 10)
    await access.touch(ROOM)
    advance(20)
    expect(await access.join(ROOM, { ...NOBODY, seat })).toEqual({ ok: true, seat })
  })

  it('reports storage trouble as unavailable instead of throwing', async () => {
    const down = () => Promise.reject(new Error('down'))
    const broken: KeyValueStore = { get: down, set: down, setIfAbsent: down, getAndDelete: down, delete: down }
    const access = new RoomAccess(broken, () => 'x'.repeat(22))
    expect(await access.join(ROOM, { ...NOBODY, create: true })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await access.addInvite(ROOM, INVITE)).toBe(false)
    await expect(access.touch(ROOM)).resolves.toBeUndefined()
  })

  it('stores only hashes of seats and invites, never the tokens', async () => {
    const keys: string[] = []
    const memory = new MemoryStore()
    const recording: KeyValueStore = {
      get: (key) => memory.get(key),
      set: (key, value, ttl) => (keys.push(key), memory.set(key, value, ttl)),
      setIfAbsent: (key, value, ttl) => (keys.push(key), memory.setIfAbsent(key, value, ttl)),
      getAndDelete: (key) => memory.getAndDelete(key),
      delete: (key) => memory.delete(key),
    }
    const access = new RoomAccess(recording, () => 'seat-token-00000000000')
    await createRoom(access)
    await access.addInvite(ROOM, INVITE)
    const all = keys.join(' ')
    expect(all).not.toContain('seat-token-00000000000')
    expect(all).not.toContain(INVITE)
    expect(all).toContain(hashToken(INVITE))
  })
})