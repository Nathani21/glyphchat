import { describe, expect, it } from 'vitest'
import html from '../index.html?raw'
import { STORAGE_KEY, THEMES, THEME_COLORS, nextTheme, parseTheme, resolveTheme, type Theme } from './theme'

describe('parseTheme', () => {
  it.each([...THEMES])('accepts %s', (theme) => {
    expect(parseTheme(theme)).toBe(theme)
  })

  it.each([
    { label: 'null', value: null },
    { label: 'an unknown name', value: 'neon' },
    { label: 'a number', value: 3 },
    { label: 'different capitals', value: 'Ghost' },
  ])('rejects $label', ({ value }) => {
    expect(parseTheme(value)).toBeNull()
  })
})

describe('resolveTheme', () => {
  it('uses a saved theme first', () => {
    expect(resolveTheme('sticker', true)).toBe('sticker')
  })

  it('falls back to ghost on dark systems', () => {
    expect(resolveTheme(null, true)).toBe('ghost')
  })

  it('falls back to sticker on light systems', () => {
    expect(resolveTheme(null, false)).toBe('sticker')
  })

  it('ignores a corrupt saved value', () => {
    expect(resolveTheme('neon', false)).toBe('sticker')
  })
})

describe('nextTheme', () => {
  it('visits every theme once, then wraps round', () => {
    let theme: Theme = THEMES[0]
    const seen: Theme[] = [theme]
    for (let i = 1; i < THEMES.length; i++) {
      theme = nextTheme(theme)
      seen.push(theme)
    }
    expect(seen).toEqual([...THEMES])
    expect(nextTheme(theme)).toBe(THEMES[0])
  })
})

describe('index.html theme script', () => {
  it('reads the same storage key', () => {
    expect(html).toContain(`'${STORAGE_KEY}'`)
  })

  it.each([...THEMES])('knows the %s theme', (theme) => {
    expect(html).toContain(`'${theme}'`)
  })

  it('starts with the ghost toolbar colour', () => {
    expect(html).toContain(THEME_COLORS.ghost)
  })
})