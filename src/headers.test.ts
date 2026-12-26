import { describe, expect, it } from 'vitest'
import page from '../index.html?raw'
import config from '../vercel.json'

const headers = new Map(config.headers[0]?.headers.map(({ key, value }) => [key, value]))
const policy = new Map(
  (headers.get('Content-Security-Policy') ?? '').split('; ').map((rule) => {
    const [name = '', ...sources] = rule.split(' ')
    return [name, sources.join(' ')]
  }),
)

describe('security headers', () => {
  it('apply to every page', () => {
    expect(config.headers.map(({ source }) => source)).toEqual(['/(.*)'])
  })

  it('block everything that is not listed', () => {
    expect(policy.get('default-src')).toBe("'none'")
  })

  it("run only the site's own scripts and styles", () => {
    expect(policy.get('script-src')).toBe("'self'")
    expect(policy.get('style-src')).toBe("'self'")
  })

  it('let the page talk only to the relay, over an encrypted connection', () => {
    expect(policy.get('connect-src')).toBe('wss://glyphchat-relay.onrender.com')
  })

  it('stop other sites from putting the chat in a frame', () => {
    expect(policy.get('frame-ancestors')).toBe("'none'")
  })
})

describe('index.html', () => {
  it('has no inline scripts, styles or handlers, which the policy would block', () => {
    expect(page).not.toMatch(/<script(?![^>]*\ssrc=)/i)
    expect(page).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i)
  })
})
