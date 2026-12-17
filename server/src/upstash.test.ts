import { describe, expect, it } from 'vitest'
import { UpstashStore } from './upstash.ts'

describe('UpstashStore', () => {
  it('accepts an https URL', () => {
    expect(() => new UpstashStore('https://example.upstash.io', 'token')).not.toThrow()
  })

  it('refuses an http URL, so the token never travels unencrypted', () => {
    expect(() => new UpstashStore('http://example.upstash.io', 'token')).toThrow('https://')
  })

  it('refuses text that is not a URL', () => {
    expect(() => new UpstashStore('not-a-url', 'token')).toThrow()
  })
})