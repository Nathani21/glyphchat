import { isEmojiOnly } from './emoji'

export interface Message {
  id: string
  text: string
  sentAt: Date
}

export type SendResult =
  | { ok: true; message: Message }
  | { ok: false; error: string }

/** Most emoji allowed in one message. */
export const MAX_EMOJI = 30

/** Counts emoji as people see them (a flag or a family is one), ignoring spaces. */
export function countEmoji(text: string): number {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  let count = 0
  for (const { segment } of segmenter.segment(text)) {
    if (segment.trim() !== '') count++
  }
  return count
}

/** Most emoji a message can have and still be shown large, without a bubble. */
export const BIG_EMOJI_MAX = 3

/** Short messages (1 to 3 emoji, as people see them) are shown large, like on phones. */
export function isBigEmoji(text: string): boolean {
  const count = countEmoji(text)
  return count >= 1 && count <= BIG_EMOJI_MAX
}

/**
 * Checks what the user typed and turns it into a message, or explains why not.
 * The id and time are passed in so tests can be exact.
 */
export function prepareMessage(input: string, id: string, now: Date): SendResult {
  const text = input.trim()
  if (text === '') {
    return { ok: false, error: 'Type at least one emoji.' }
  }
  if (!isEmojiOnly(text)) {
    return { ok: false, error: "Emoji only: letters, numbers and punctuation can't be sent." }
  }
  if (countEmoji(text) > MAX_EMOJI) {
    return { ok: false, error: `Too long: ${MAX_EMOJI} emoji max.` }
  }
  return { ok: true, message: { id, text, sentAt: now } }
}