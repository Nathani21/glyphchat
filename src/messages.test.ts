import { describe, expect, it } from 'vitest'
import { MAX_EMOJI, MAX_MESSAGE_LENGTH, checkMessageText, countEmoji, isBigEmoji, prepareMessage } from './messages'

const NOW = new Date('2026-12-03T12:00:00Z')

describe('countEmoji', () => {
  it.each([
    { label: 'nothing', text: '', expected: 0 },
    { label: 'two emoji', text: '😀🎉', expected: 2 },
    { label: 'spaces are not counted', text: ' 😀 🎉 ', expected: 2 },
    { label: 'family counts as one', text: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', expected: 1 },
    { label: 'skin tone counts as one', text: '\u{1F44D}\u{1F3FD}', expected: 1 },
    { label: 'flag counts as one', text: '\u{1F1F3}\u{1F1EC}', expected: 1 },
    { label: 'keycap counts as one', text: '1\uFE0F\u20E3', expected: 1 },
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

  it('rejects emoji padded with spaces past the length cap', () => {
    expect(prepareMessage(`😀${' '.repeat(MAX_MESSAGE_LENGTH)}😀`, 'id', NOW)).toEqual({
      ok: false,
      error: 'Too long for one message.',
    })
  })

    const MULTI_PART = [
    { label: 'skin tone', emoji: '\u{1F44D}\u{1F3FD}' },
    { label: 'flag', emoji: '\u{1F1F3}\u{1F1EC}' },
    { label: 'keycap', emoji: '1\uFE0F\u20E3' },
    { label: 'family', emoji: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}' },
  ]

  it.each(MULTI_PART)('accepts $label emoji at exactly the maximum', ({ emoji }) => {
    expect(prepareMessage(emoji.repeat(MAX_EMOJI), 'id', NOW).ok).toBe(true)
  })

  it.each(MULTI_PART)('rejects $label emoji one over the maximum', ({ emoji }) => {
    expect(prepareMessage(emoji.repeat(MAX_EMOJI + 1), 'id', NOW).ok).toBe(false)
  })

  it('rejects one over the maximum', () => {
    expect(prepareMessage('😀'.repeat(MAX_EMOJI + 1), 'id', NOW)).toEqual({
      ok: false,
      error: `Too long: ${MAX_EMOJI} emoji max.`,
    })
  })
})


describe('isBigEmoji', () => {
  it.each([
    { label: 'one emoji', text: '😀', expected: true },
    { label: 'three emoji', text: '😀🎉🔥', expected: true },
    { label: 'three emoji with spaces', text: '😀 🎉 🔥', expected: true },
    { label: 'four emoji', text: '😀🎉🔥✨', expected: false },
    {
      label: 'three families (each counts as one)',
      text: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'.repeat(3),
      expected: true,
    },
    {
      label: 'a flag and two skin-tone emoji',
      text: '\u{1F1F3}\u{1F1EC}\u{1F44D}\u{1F3FD}\u{1F44D}\u{1F3FD}',
      expected: true,
    },
    { label: 'nothing', text: '', expected: false },
  ])('$label → $expected', ({ text, expected }) => {
    expect(isBigEmoji(text)).toBe(expected)
  })
})


describe('checkMessageText (also used for decrypted incoming messages)', () => {
  it('accepts emoji and trims spaces', () => {
    expect(checkMessageText('  🔥🎉 ')).toEqual({ ok: true, text: '🔥🎉' })
  })

  it('rejects text someone sent by bypassing their app', () => {
    expect(checkMessageText('hi 😀').ok).toBe(false)
  })
})