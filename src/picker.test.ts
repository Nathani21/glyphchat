import { describe, expect, it } from 'vitest'
import { isEmojiOnly } from './emoji'
import { countEmoji } from './messages'
import { EMOJI_GROUPS, insertEmoji } from './picker'

const ALL = EMOJI_GROUPS.flatMap((group) => group.emoji)

describe('EMOJI_GROUPS', () => {
  it.each(EMOJI_GROUPS.map((group) => ({ label: group.name, emoji: group.emoji })))(
    '$label: every entry is exactly one valid emoji',
    ({ emoji }) => {
      for (const { char } of emoji) {
        expect(isEmojiOnly(char), char).toBe(true)
        expect(countEmoji(char), char).toBe(1)
      }
    },
  )

  it('has no duplicate emoji', () => {
    const chars = ALL.map((entry) => entry.char)
    expect(new Set(chars).size).toBe(chars.length)
  })

  it('gives every emoji a unique, non-empty name', () => {
    const names = ALL.map((entry) => entry.name)
    expect(names.every((name) => name.trim() !== '')).toBe(true)
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('insertEmoji', () => {
  it('fills an empty box', () => {
    expect(insertEmoji('', 0, 0, '😀')).toEqual({ value: '😀', caret: 2 })
  })

  it('adds at the end when the cursor position is unknown', () => {
    expect(insertEmoji('🎉', null, null, '😀')).toEqual({ value: '🎉😀', caret: 4 })
  })

  it('inserts at the cursor', () => {
    expect(insertEmoji('🎉🔥', 2, 2, '😀')).toEqual({ value: '🎉😀🔥', caret: 4 })
  })

  it('replaces selected text', () => {
    expect(insertEmoji('🎉🔥', 0, 2, '😀')).toEqual({ value: '😀🔥', caret: 2 })
  })

  it('clamps positions that are out of range', () => {
    expect(insertEmoji('🎉', 99, 5, '😀')).toEqual({ value: '🎉😀', caret: 4 })
  })

  // Positions are UTF-16 code units: 👍🏽 and 🇳🇬 are 4 long, the family is 8, the keycap is 3.
  const SKIN_TONE = '\u{1F44D}\u{1F3FD}'
  const FLAG = '\u{1F1F3}\u{1F1EC}'
  const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
  const KEYCAP = '1\uFE0F\u20E3'

  it.each([
    { label: 'between spaces', value: ' 🎉 ', start: 1, end: 1, emoji: '😀', expected: ' 😀🎉 ', caret: 3 },
    { label: 'after plain text', value: 'hi 🎉', start: 3, end: 3, emoji: '😀', expected: 'hi 😀🎉', caret: 5 },
    { label: 'after a skin-tone emoji', value: SKIN_TONE, start: 4, end: 4, emoji: '😀', expected: `${SKIN_TONE}😀`, caret: 6 },
    { label: 'after a flag', value: FLAG, start: 4, end: 4, emoji: '😀', expected: `${FLAG}😀`, caret: 6 },
    { label: 'a family (ZWJ sequence)', value: '🎉', start: 2, end: 2, emoji: FAMILY, expected: `🎉${FAMILY}`, caret: 10 },
    {
      label: 'a keycap over a selected skin-tone emoji',
      value: `${SKIN_TONE}🔥`,
      start: 0,
      end: 4,
      emoji: KEYCAP,
      expected: `${KEYCAP}🔥`,
      caret: 3,
    },
  ])('inserts $label', ({ value, start, end, emoji, expected, caret }) => {
    expect(insertEmoji(value, start, end, emoji)).toEqual({ value: expected, caret })
  })
})