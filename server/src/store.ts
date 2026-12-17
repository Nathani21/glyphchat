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
  delete(key: string): Promise<void>
}

/** Expiry times must be whole, positive seconds (Redis's EX option). */
export function assertTtl(ttlSeconds: number): void {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new RangeError(`Expiry must be a whole number of seconds above 0, got ${ttlSeconds}.`)
  }
}

/**
 * In-memory store with the same behaviour as Redis for these commands. Forgets
 * everything on restart. The clock is passed in so tests can be exact.
 */
export class MemoryStore implements KeyValueStore {
  readonly #entries = new Map<string, { value: string; expiresAt: number }>()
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

  async delete(key: string): Promise<void> {
    this.#entries.delete(key)
  }
}