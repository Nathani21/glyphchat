import { describe, expect, it } from 'vitest'
import { isEmojiOnly } from './emoji'

describe('isEmojiOnly', () => {
  it.each([
    ['single emoji', '😀'],
    ['several emoji', '😀🎉🔥'],
    ['emoji with spaces', ' 😀 🎉 '],
    ['skin tone', '\u{1F44D}\u{1F3FD}'],
    ['family (ZWJ sequence)', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
    ['flag', '\u{1F1F3}\u{1F1EC}'],
    ['keycap', '1\uFE0F\u20E3'],
    ['red heart', '\u2764\uFE0F'],
  ])('accepts %s', (_label, text) => {
    expect(isEmojiOnly(text)).toBe(true)
  })

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['plain text', 'hello'],
    ['text with emoji', 'hi 😀'],
    ['bare digit', '1'],
    ['bare hash', '#'],
    ['punctuation', '!?'],
  ])('rejects %s', (_label, text) => {
    expect(isEmojiOnly(text)).toBe(false)
  })
})