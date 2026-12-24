/**
 * The relay's memory: a tiny key-value interface. Every value expires, so nothing is
 * kept forever. Upstash Redis implements it in production (upstash.ts); MemoryStore
 * is used in tests and for local development.
 */
export interface KeyValueStore {
  /** The value, or null if it's missing or expired. */
  get(key: string): Promise<string | null>
  /** Stores a value that disappears after `ttlSeconds`. */
  set(key: string, value: string, ttlSeconds: number): Promise<void>
  /** Stores only if the key doesn't exist yet. True if it was stored. */
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>
  /** Returns the value and deletes it in one step (null if missing), so it can be used only once. */
  getAndDelete(key: string): Promise<string | null>
  /** Deletes keys of any kind, all in one atomic step. */
  delete(...keys: string[]): Promise<void>
  /** Renews the expiry of a key that exists. False, and nothing stored, if it's missing. */
  expire(key: string, ttlSeconds: number): Promise<boolean>
  /**
   * In one atomic step: if `fromKey` exists, deletes it and stores `toKey`.
   * False if `fromKey` was missing. Swaps a one-time invite for a seat.
   */
  transfer(fromKey: string, toKey: string, value: string, ttlSeconds: number): Promise<boolean>
  /**
   * In one atomic step: if neither `blockerKey` nor `first.key` exists, stores both entries.
   * False (nothing stored) otherwise. Creates a room with its first seat, unless that
   * room was ended.
   */
  setPairUnlessBlocked(blockerKey: string, first: Entry, second: Entry): Promise<boolean>
  /**
   * In one atomic step: if `guardKey` exists and `entry.key` doesn't, stores the entry.
   * 'missing' if the guard key is gone, 'taken' if the entry's key already exists.
   * Adds an invite only while its room is open.
   */
  setIfAbsentWhileExists(guardKey: string, entry: Entry): Promise<'stored' | 'taken' | 'missing'>
  /**
   * In one atomic step: if `guardKey` exists, adds `value` to the end of a list, keeps only
   * the newest `maxLength`, and renews both expiries. False (nothing stored) if the guard is
   * gone. Saves a message only while its room is open.
   */
  appendWhileExists(
    guardKey: string,
    listKey: string,
    value: string,
    maxLength: number,
    ttlSeconds: number,
  ): Promise<boolean>
  /** Everything in a list, oldest first. Empty if it's missing. */
  list(key: string): Promise<string[]>
}

/** One key to store, with its value and expiry. */
export type Entry = { key: string; value: string; ttlSeconds: number }

/** Longest expiry the relay ever uses: one year. Keeps deadlines finite and within Redis's range. */
export const MAX_TTL_SECONDS = 365 * 24 * 60 * 60

/** How long one storage request may take before it counts as failed. */
export const STORE_TIMEOUT_MS = 3000

/** Expiry times must be whole seconds, from 1 up to MAX_TTL_SECONDS (Redis's EX option). */
export function assertTtl(ttlSeconds: number): void {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > MAX_TTL_SECONDS) {
    throw new RangeError(`Expiry must be a whole number of seconds from 1 to ${MAX_TTL_SECONDS}, got ${ttlSeconds}.`)
  }
}

/**
 * Rejects if `promise` hasn't settled within `ms`, so a stalled network request can't
 * hang the relay. (The request itself isn't cancelled; its late result is ignored.)
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * In-memory store with the same behaviour as Redis for these commands. Forgets
 * everything on restart. The clock is passed in so tests can be exact.
 */
export class MemoryStore implements KeyValueStore {
  readonly #entries = new Map<string, { value: string; expiresAt: number }>()
  readonly #lists = new Map<string, { values: string[]; expiresAt: number }>()
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  #read(key: string): string | null {
    const entry = this.#entries.get(key)
    if (!entry) return null
    if (entry.expiresAt <= this.#now()) {
      this.#entries.delete(key)
      return null
    }
    return entry.value
  }

  async get(key: string): Promise<string | null> {
    return this.#read(key)
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    assertTtl(ttlSeconds)
    this.#entries.set(key, { value, expiresAt: this.#now() + ttlSeconds * 1000 })
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    assertTtl(ttlSeconds)
    if (this.#read(key) !== null) return false
    this.#entries.set(key, { value, expiresAt: this.#now() + ttlSeconds * 1000 })
    return true
  }

  async getAndDelete(key: string): Promise<string | null> {
    const value = this.#read(key)
    this.#entries.delete(key)
    return value
  }

  // The methods below run without any await in between their steps, so in
  // single-threaded JavaScript they're atomic, like the Redis scripts in upstash.ts.

  async expire(key: string, ttlSeconds: number): Promise<boolean> {
    assertTtl(ttlSeconds)
    const value = this.#read(key)
    if (value === null) return false
    this.#entries.set(key, { value, expiresAt: this.#now() + ttlSeconds * 1000 })
    return true
  }

  async transfer(fromKey: string, toKey: string, value: string, ttlSeconds: number): Promise<boolean> {
    assertTtl(ttlSeconds)
    if (this.#read(fromKey) === null) return false
    this.#entries.delete(fromKey)
    this.#entries.set(toKey, { value, expiresAt: this.#now() + ttlSeconds * 1000 })
    return true
  }

  async setPairUnlessBlocked(blockerKey: string, first: Entry, second: Entry): Promise<boolean> {
    assertTtl(first.ttlSeconds)
    assertTtl(second.ttlSeconds)
    if (this.#read(blockerKey) !== null || this.#read(first.key) !== null) return false
    this.#entries.set(first.key, { value: first.value, expiresAt: this.#now() + first.ttlSeconds * 1000 })
    this.#entries.set(second.key, { value: second.value, expiresAt: this.#now() + second.ttlSeconds * 1000 })
    return true
  }

  async setIfAbsentWhileExists(guardKey: string, entry: Entry): Promise<'stored' | 'taken' | 'missing'> {
    assertTtl(entry.ttlSeconds)
    if (this.#read(guardKey) === null) return 'missing'
    if (this.#read(entry.key) !== null) return 'taken'
    this.#entries.set(entry.key, { value: entry.value, expiresAt: this.#now() + entry.ttlSeconds * 1000 })
    return 'stored'
  }

  async appendWhileExists(
    guardKey: string,
    listKey: string,
    value: string,
    maxLength: number,
    ttlSeconds: number,
  ): Promise<boolean> {
    assertTtl(ttlSeconds)
    const guard = this.#read(guardKey)
    if (guard === null) return false
    const expiresAt = this.#now() + ttlSeconds * 1000
    this.#entries.set(guardKey, { value: guard, expiresAt })
    this.#lists.set(listKey, { values: [...this.#readList(listKey), value].slice(-maxLength), expiresAt })
    return true
  }

  #readList(key: string): string[] {
    const list = this.#lists.get(key)
    if (!list) return []
    if (list.expiresAt <= this.#now()) {
      this.#lists.delete(key)
      return []
    }
    return list.values
  }

  async list(key: string): Promise<string[]> {
    return [...this.#readList(key)]
  }

  async delete(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.#entries.delete(key)
      this.#lists.delete(key)
    }
  }
}