import { describe, expect, it } from 'vitest'
import { MemoryStore } from './store.ts'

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

  it.each([0, -1, 1.5, Number.NaN])('refuses an expiry of %s seconds', async (ttl) => {
    const { store } = storeWithClock()
    await expect(store.set('k', 'v', ttl)).rejects.toThrow(RangeError)
  })
})