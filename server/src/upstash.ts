import { Redis } from '@upstash/redis'
import { assertTtl, type KeyValueStore } from './store.ts'

/** KeyValueStore backed by Upstash Redis over its REST API. */
export class UpstashStore implements KeyValueStore {
  readonly #redis: Redis

  constructor(url: string, token: string) {
    // Values are stored and returned as plain strings, never parsed as JSON.
    this.#redis = new Redis({ url, token, automaticDeserialization: false })
  }

  async get(key: string): Promise<string | null> {
    return this.#redis.get<string>(key)
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    assertTtl(ttlSeconds)
    await this.#redis.set(key, value, { ex: ttlSeconds })
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    assertTtl(ttlSeconds)
    return (await this.#redis.set(key, value, { nx: true, ex: ttlSeconds })) === 'OK'
  }

  async getAndDelete(key: string): Promise<string | null> {
    return this.#redis.getdel<string>(key)
  }

  async delete(key: string): Promise<void> {
    await this.#redis.del(key)
  }
}