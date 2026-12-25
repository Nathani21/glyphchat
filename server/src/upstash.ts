import { Redis } from '@upstash/redis'
import { STORE_TIMEOUT_MS, assertTtl, withTimeout, type Entry, type KeyValueStore } from './store.ts'

// Redis runs each script as one atomic step: nothing else can happen halfway through.
const TRANSFER_SCRIPT =
  "if redis.call('DEL', KEYS[1]) == 1 then redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[2]) return 1 end return 0"
const SET_PAIR_UNLESS_BLOCKED_SCRIPT =
  "if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end " +
  "if redis.call('SET', KEYS[2], ARGV[1], 'NX', 'EX', ARGV[2]) then " +
  "redis.call('SET', KEYS[3], ARGV[3], 'EX', ARGV[4]) return 1 end return 0"
const SET_IF_ABSENT_WHILE_EXISTS_SCRIPT =
  "if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end " +
  "if redis.call('SET', KEYS[2], ARGV[1], 'NX', 'EX', ARGV[2]) then return 1 end return 0"
const APPEND_WHILE_EXISTS_SCRIPT =
  "if redis.call('EXPIRE', KEYS[1], ARGV[3]) == 0 then return 0 end " +
  "redis.call('RPUSH', KEYS[2], ARGV[1]) " +
  "redis.call('LTRIM', KEYS[2], -tonumber(ARGV[2]), -1) " +
  "redis.call('EXPIRE', KEYS[2], ARGV[3]) return 1"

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

  async expire(key: string, ttlSeconds: number): Promise<boolean> {
    assertTtl(ttlSeconds)
    return (await this.#call('EXPIRE', this.#redis.expire(key, ttlSeconds))) === 1
  }

  async transfer(fromKey: string, toKey: string, value: string, ttlSeconds: number): Promise<boolean> {
    assertTtl(ttlSeconds)
    const result = await this.#call(
      'EVAL transfer',
      this.#redis.eval(TRANSFER_SCRIPT, [fromKey, toKey], [value, String(ttlSeconds)]),
    )
    return result === 1
  }

  async setPairUnlessBlocked(blockerKey: string, first: Entry, second: Entry): Promise<boolean> {
    assertTtl(first.ttlSeconds)
    assertTtl(second.ttlSeconds)
    const result = await this.#call(
      'EVAL set pair',
      this.#redis.eval(
        SET_PAIR_UNLESS_BLOCKED_SCRIPT,
        [blockerKey, first.key, second.key],
        [first.value, String(first.ttlSeconds), second.value, String(second.ttlSeconds)],
      ),
    )
    return result === 1
  }

  async setIfAbsentWhileExists(guardKey: string, entry: Entry): Promise<'stored' | 'taken' | 'missing'> {
    assertTtl(entry.ttlSeconds)
    const result = await this.#call(
      'EVAL set while exists',
      this.#redis.eval(SET_IF_ABSENT_WHILE_EXISTS_SCRIPT, [guardKey, entry.key], [entry.value, String(entry.ttlSeconds)]),
    )
    return result === 1 ? 'stored' : result === -1 ? 'missing' : 'taken'
  }

  async appendWhileExists(
    guardKey: string,
    listKey: string,
    value: string,
    maxLength: number,
    ttlSeconds: number,
  ): Promise<boolean> {
    assertTtl(ttlSeconds)
    const result = await this.#call(
      'EVAL append',
      this.#redis.eval(
        APPEND_WHILE_EXISTS_SCRIPT,
        [guardKey, listKey],
        [value, String(maxLength), String(ttlSeconds)],
      ),
    )
    return result === 1
  }

  async list(key: string): Promise<string[]> {
    return this.#call('LRANGE', this.#redis.lrange<string>(key, 0, -1))
  }

  async delete(...keys: string[]): Promise<void> {
    await this.#call('DEL', this.#redis.del(...keys))
  }
}