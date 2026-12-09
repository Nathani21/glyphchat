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
})