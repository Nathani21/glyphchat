export interface PickerEmoji {
  char: string
  /** Read out by screen readers and shown on hover. */
  name: string
}

export interface EmojiGroup {
  name: string
  emoji: readonly PickerEmoji[]
}

/**
 * The picker's emoji. Only widely supported emoji (Unicode 13 or older), so they
 * show up on Windows 10 too. Tests check each one passes the emoji-only rule.
 */
export const EMOJI_GROUPS: readonly EmojiGroup[] = [
  {
    name: 'Faces',
    emoji: [
      { char: '😀', name: 'Grinning face' },
      { char: '😂', name: 'Tears of joy' },
      { char: '😅', name: 'Grinning with sweat' },
      { char: '😊', name: 'Smiling face' },
      { char: '😍', name: 'Heart eyes' },
      { char: '🥰', name: 'Smiling with hearts' },
      { char: '😘', name: 'Blowing a kiss' },
      { char: '😎', name: 'Sunglasses' },
      { char: '🤔', name: 'Thinking' },
      { char: '😴', name: 'Sleeping' },
      { char: '😭', name: 'Crying loudly' },
      { char: '😡', name: 'Angry' },
      { char: '🤯', name: 'Mind blown' },
      { char: '🥳', name: 'Party face' },
      { char: '😬', name: 'Grimacing' },
      { char: '🙃', name: 'Upside-down face' },
    ],
  },
  {
    name: 'Hands',
    emoji: [
      { char: '👍', name: 'Thumbs up' },
      { char: '👎', name: 'Thumbs down' },
      { char: '👏', name: 'Clapping' },
      { char: '🙌', name: 'Raised hands' },
      { char: '🙏', name: 'Folded hands' },
      { char: '👋', name: 'Waving hand' },
      { char: '🤝', name: 'Handshake' },
      { char: '✌️', name: 'Victory hand' },
      { char: '🤞', name: 'Fingers crossed' },
      { char: '💪', name: 'Flexed biceps' },
      { char: '👀', name: 'Eyes' },
      { char: '🤗', name: 'Hug' },
    ],
  },
  {
    name: 'Hearts',
    emoji: [
      { char: '❤️', name: 'Red heart' },
      { char: '🧡', name: 'Orange heart' },
      { char: '💛', name: 'Yellow heart' },
      { char: '💚', name: 'Green heart' },
      { char: '💙', name: 'Blue heart' },
      { char: '💜', name: 'Purple heart' },
      { char: '🖤', name: 'Black heart' },
      { char: '💔', name: 'Broken heart' },
    ],
  },
  {
    name: 'Things',
    emoji: [
      { char: '🔥', name: 'Fire' },
      { char: '🎉', name: 'Party popper' },
      { char: '✨', name: 'Sparkles' },
      { char: '💯', name: 'Hundred points' },
      { char: '🎂', name: 'Birthday cake' },
      { char: '🍕', name: 'Pizza' },
      { char: '☕', name: 'Hot drink' },
      { char: '⚽', name: 'Football' },
      { char: '🎮', name: 'Video game' },
      { char: '🎵', name: 'Musical note' },
      { char: '📱', name: 'Mobile phone' },
      { char: '💡', name: 'Light bulb' },
    ],
  },
  {
    name: 'Sky',
    emoji: [
      { char: '☀️', name: 'Sun' },
      { char: '🌙', name: 'Crescent moon' },
      { char: '⭐', name: 'Star' },
      { char: '🌈', name: 'Rainbow' },
      { char: '⚡', name: 'Lightning' },
      { char: '🌧️', name: 'Rain cloud' },
      { char: '🌸', name: 'Blossom' },
      { char: '🐶', name: 'Dog' },
    ],
  },
  {
    name: 'Signal',
    emoji: [
      { char: '👻', name: 'Ghost' },
      { char: '🤖', name: 'Robot' },
      { char: '👾', name: 'Alien monster' },
      { char: '🛰️', name: 'Satellite' },
      { char: '📡', name: 'Satellite dish' },
      { char: '💾', name: 'Floppy disk' },
      { char: '🔒', name: 'Locked' },
      { char: '🧠', name: 'Brain' },
    ],
  },
]

export interface Insertion {
  value: string
  /** Where the cursor should go: just after the inserted emoji. */
  caret: number
}

/**
 * Puts `emoji` into `value` at the cursor, replacing any selected text.
 * Positions come from the input (null if unknown) and are clamped to the text.
 */
export function insertEmoji(value: string, start: number | null, end: number | null, emoji: string): Insertion {
  const from = Math.min(Math.max(start ?? value.length, 0), value.length)
  const to = Math.min(Math.max(end ?? from, from), value.length)
  return {
    value: value.slice(0, from) + emoji + value.slice(to),
    caret: from + emoji.length,
  }
}