import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_TTL_SECONDS, MemoryStore, withTimeout } from './store.ts'

/** A store with a clock the test moves by hand. */
function storeWithClock() {
  let now = 1_000_000
  const store = new MemoryStore(() => now)
  return { store, advance: (seconds: number) => (now += seconds * 1000) }
}

describe('MemoryStore', () => {
  it('returns null for a missing key', async () => {
    const { store } = storeWithClock()
    expect(await store.get('nope')).toBeNull()
  })

  it('returns what was stored until it expires, then null', async () => {
    const { store, advance } = storeWithClock()
    await store.set('k', 'v', 60)
    advance(59)
    expect(await store.get('k')).toBe('v')
    advance(1)
    expect(await store.get('k')).toBeNull()
  })

  it('stores with setIfAbsent only the first time', async () => {
    const { store } = storeWithClock()
    expect(await store.setIfAbsent('k', 'first', 60)).toBe(true)
    expect(await store.setIfAbsent('k', 'second', 60)).toBe(false)
    expect(await store.get('k')).toBe('first')
  })

  it('lets setIfAbsent store again once the old value has expired', async () => {
    const { store, advance } = storeWithClock()
    await store.setIfAbsent('k', 'old', 10)
    advance(10)
    expect(await store.setIfAbsent('k', 'new', 10)).toBe(true)
    expect(await store.get('k')).toBe('new')
  })

  it('hands a value out once with getAndDelete', async () => {
    const { store } = storeWithClock()
    await store.set('invite', 'room1', 60)
    expect(await store.getAndDelete('invite')).toBe('room1')
    expect(await store.getAndDelete('invite')).toBeNull()
  })

  it('does not hand out an expired value', async () => {
    const { store, advance } = storeWithClock()
    await store.set('invite', 'room1', 60)
    advance(60)
    expect(await store.getAndDelete('invite')).toBeNull()
  })

  it('deletes', async () => {
    const { store } = storeWithClock()
    await store.set('k', 'v', 60)
    await store.delete('k')
    expect(await store.get('k')).toBeNull()
  })

  it('accepts the longest allowed expiry', async () => {
    const { store } = storeWithClock()
    await store.set('k', 'v', MAX_TTL_SECONDS)
    expect(await store.get('k')).toBe('v')
  })

  it.each([0, -1, 1.5, Number.NaN, MAX_TTL_SECONDS + 1, Number.MAX_VALUE])('refuses an expiry of %s seconds', async (ttl) => {
    const { store } = storeWithClock()
    await expect(store.set('k', 'v', ttl)).rejects.toThrow(RangeError)
  })
})


describe('withTimeout', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('passes the result through when the promise settles in time', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 1000, 'Test')).resolves.toBe('ok')
  })

  it('rejects when the promise takes too long', async () => {
    vi.useFakeTimers()
    const stalled = new Promise<string>(() => {})
    const assertion = expect(withTimeout(stalled, 1000, 'Storage check')).rejects.toThrow(
      'Storage check timed out after 1000 ms',
    )
    vi.advanceTimersByTime(1000)
    await assertion
  })
})


describe('MemoryStore atomic steps', () => {
  it('expire renews a key that exists', async () => {
    const { store, advance } = storeWithClock()
    await store.set('k', 'v', 10)
    advance(5)
    expect(await store.expire('k', 10)).toBe(true)
    advance(9)
    expect(await store.get('k')).toBe('v')
  })

  it('expire never creates a missing key', async () => {
    const { store } = storeWithClock()
    expect(await store.expire('k', 10)).toBe(false)
    expect(await store.get('k')).toBeNull()
  })

  it('transfer swaps one key for another exactly once', async () => {
    const { store } = storeWithClock()
    await store.set('invite', '1', 60)
    expect(await store.transfer('invite', 'seat', '1', 60)).toBe(true)
    expect(await store.get('invite')).toBeNull()
    expect(await store.get('seat')).toBe('1')
    expect(await store.transfer('invite', 'seat2', '1', 60)).toBe(false)
    expect(await store.get('seat2')).toBeNull()
  })

  it('setPairUnlessBlocked stores both keys the first time only', async () => {
    const { store } = storeWithClock()
    const room = { key: 'room', value: 'open', ttlSeconds: 60 }
    expect(await store.setPairUnlessBlocked('ended', room, { key: 'seat1', value: '1', ttlSeconds: 60 })).toBe(true)
    expect(await store.get('seat1')).toBe('1')
    expect(await store.setPairUnlessBlocked('ended', room, { key: 'seat2', value: '1', ttlSeconds: 60 })).toBe(false)
    expect(await store.get('seat2')).toBeNull()
  })

  it('setPairUnlessBlocked stores nothing while the blocker exists', async () => {
    const { store } = storeWithClock()
    await store.set('ended', '1', 60)
    const room = { key: 'room', value: 'open', ttlSeconds: 60 }
    expect(await store.setPairUnlessBlocked('ended', room, { key: 'seat', value: '1', ttlSeconds: 60 })).toBe(false)
    expect(await store.get('room')).toBeNull()
    expect(await store.get('seat')).toBeNull()
  })

  it('appendWhileExists stores nothing without the guard key', async () => {
    const { store } = storeWithClock()
    expect(await store.appendWhileExists('room', 'list', 'a', 3, 60)).toBe(false)
    expect(await store.list('list')).toEqual([])
  })

  it('appendWhileExists keeps the newest values in order and renews both keys', async () => {
    const { store, advance } = storeWithClock()
    await store.set('room', 'open', 60)
    for (const value of ['a', 'b', 'c', 'd']) await store.appendWhileExists('room', 'list', value, 3, 60)
    expect(await store.list('list')).toEqual(['b', 'c', 'd'])
    advance(50)
    await store.appendWhileExists('room', 'list', 'e', 3, 60)
    advance(50)
    expect(await store.get('room')).toBe('open')
    expect(await store.list('list')).toEqual(['c', 'd', 'e'])
    advance(10)
    expect(await store.get('room')).toBeNull()
    expect(await store.list('list')).toEqual([])
  })

  it('treats text and lists as one set of keys, like Redis', async () => {
    const { store } = storeWithClock()
    await store.set('room', 'open', 60)
    await store.appendWhileExists('room', 'list', 'a', 3, 60)
    expect(await store.setIfAbsent('list', 'x', 60)).toBe(false)
    await expect(store.get('list')).rejects.toThrow('WRONGTYPE')
    await expect(store.list('room')).rejects.toThrow('WRONGTYPE')
    await store.set('list', 'x', 60)
    expect(await store.get('list')).toBe('x')
  })

  it('delete removes several keys at once, including lists', async () => {
    const { store } = storeWithClock()
    await store.set('room', 'open', 60)
    await store.appendWhileExists('room', 'list', 'a', 3, 60)
    await store.delete('room', 'list')
    expect(await store.get('room')).toBeNull()
    expect(await store.list('list')).toEqual([])
  })

  it('setIfAbsentWhileExists stores only while the guard key exists, and only once', async () => {
    const { store } = storeWithClock()
    const invite = { key: 'invite', value: '1', ttlSeconds: 60 }
    expect(await store.setIfAbsentWhileExists('room', invite)).toBe('missing')
    expect(await store.get('invite')).toBeNull()
    await store.set('room', 'open', 60)
    expect(await store.setIfAbsentWhileExists('room', invite)).toBe('stored')
    expect(await store.setIfAbsentWhileExists('room', invite)).toBe('taken')
  })

  it('refuses bad expiry times in the atomic steps too', async () => {
    const { store } = storeWithClock()
    await expect(store.transfer('a', 'b', '1', 0)).rejects.toThrow(RangeError)
    await expect(
      store.setPairUnlessBlocked('ended', { key: 'a', value: '1', ttlSeconds: 60 }, { key: 'b', value: '1', ttlSeconds: -1 }),
    ).rejects.toThrow(RangeError)
  })
})