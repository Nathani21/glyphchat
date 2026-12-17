import { Redis } from '@upstash/redis'
import { STORE_TIMEOUT_MS, assertTtl, withTimeout, type KeyValueStore } from './store.ts'

/** KeyValueStore backed by Upstash Redis over its REST API. Every request has a deadline. */
export class UpstashStore implements KeyValueStore {
  readonly #redis: Redis

  /** Throws if the URL or token can't be used (index.ts catches this). */
  constructor(url: string, token: string) {
    // The token goes in every request's header, so it must only ever travel over HTTPS.
    if (new URL(url).protocol !== 'https:') {
      throw new Error('Upstash URL must start with https:// (otherwise the token would travel unencrypted).')
    }
    // Values are stored and returned as plain strings, never parsed as JSON.
    this.#redis = new Redis({ url, token, automaticDeserialization: false })
  }

  #call<T>(command: string, request: Promise<T>): Promise<T> {
    return withTimeout(request, STORE_TIMEOUT_MS, `Redis ${command}`)
  }

  async get(key: string): Promise<string | null> {
    return this.#call('GET', this.#redis.get<string>(key))
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    assertTtl(ttlSeconds)
    await this.#call('SET', this.#redis.set(key, value, { ex: ttlSeconds }))
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    assertTtl(ttlSeconds)
    return (await this.#call('SET NX', this.#redis.set(key, value, { nx: true, ex: ttlSeconds }))) === 'OK'
  }

  async getAndDelete(key: string): Promise<string | null> {
    return this.#call('GETDEL', this.#redis.getdel<string>(key))
  }

  async delete(key: string): Promise<void> {
    await this.#call('DEL', this.#redis.del(key))
  }
}