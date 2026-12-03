import { describe, expect, it } from 'vitest'
import { MAX_EMOJI, countEmoji, prepareMessage } from './messages'

const NOW = new Date('2026-12-03T12:00:00Z')

describe('countEmoji', () => {
  it.each([
    { label: 'nothing', text: '', expected: 0 },
    { label: 'two emoji', text: '😀🎉', expected: 2 },
    { label: 'spaces are not counted', text: ' 😀 🎉 ', expected: 2 },
    { label: 'family counts as one', text: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', expected: 1 },
  ])('$label', ({ text, expected }) => {
    expect(countEmoji(text)).toBe(expected)
  })
})

describe('prepareMessage', () => {
  it('accepts emoji and trims spaces', () => {
    expect(prepareMessage(' 😀🎉 ', 'id-1', NOW)).toEqual({
      ok: true,
      message: { id: 'id-1', text: '😀🎉', sentAt: NOW },
    })
  })

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
  ])('asks for an emoji when input is %s', (_label, input) => {
    expect(prepareMessage(input, 'id', NOW)).toEqual({
      ok: false,
      error: 'Type at least one emoji.',
    })
  })

  it.each([
    ['plain text', 'hello'],
    ['text with emoji', 'hi 😀'],
  ])('rejects %s', (_label, input) => {
    expect(prepareMessage(input, 'id', NOW)).toEqual({
      ok: false,
      error: expect.stringContaining('Emoji only'),
    })
  })

  it('accepts exactly the maximum', () => {
    expect(prepareMessage('😀'.repeat(MAX_EMOJI), 'id', NOW).ok).toBe(true)
  })

  it('rejects one over the maximum', () => {
    expect(prepareMessage('😀'.repeat(MAX_EMOJI + 1), 'id', NOW)).toEqual({
      ok: false,
      error: `Too long: ${MAX_EMOJI} emoji max.`,
    })
  })
})