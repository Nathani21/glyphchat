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

/** True if the HTML has an inline script, style or event handler. HTML allows spaces around the "=". */
function hasInline(html: string): boolean {
  return /<script(?![^>]*\ssrc\s*=)/i.test(html) || /<style|\sstyle\s*=|\son[a-z]+\s*=/i.test(html)
}

describe('index.html', () => {
  it('has nothing inline, because the policy would block it', () => {
    expect(hasInline(page)).toBe(false)
  })

  it.each([
    { html: '<script>go()</script>' },
    { html: '<style>p { color: red }</style>' },
    { html: '<p style = "color: red">' },
    { html: '<button onclick = "go()">' },
  ])('would notice $html', ({ html }) => {
    expect(hasInline(html)).toBe(true)
  })

  it('accepts a script loaded from a file', () => {
    expect(hasInline('<script type="module" src = "/app.js"></script>')).toBe(false)
  })
})