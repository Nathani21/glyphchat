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