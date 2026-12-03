/**
 * Matches one or more complete emoji (RGI = the set keyboards actually send),
 * optionally separated by whitespace. \p{RGI_Emoji} treats multi-character
 * emoji (skin tones, flags, families) as one unit.
 */
const EMOJI_ONLY = /^(?:\p{RGI_Emoji}|\s)+$/v

/** True when the text contains at least one emoji and nothing else except spaces. */
export function isEmojiOnly(text: string): boolean {
  const trimmed = text.trim()
  return trimmed.length > 0 && EMOJI_ONLY.test(trimmed)
}