import { isEmojiOnly } from './emoji'
import { MAX_EMOJI, countEmoji } from './messages'

/** Everything the relay can send, after checking. */
export type ServerMessage =
  | { type: 'message'; id: string; text: string; sentAt: Date }
  | { type: 'presence'; count: number }
  | { type: 'error'; error: string }

/**
 * Checks one message from the relay. The relay passes on whatever other people send,
 * so a chat message is dropped unless it follows the emoji rules, even if the sender
 * bypassed their own app.
 */
export function parseServerMessage(raw: string): ServerMessage | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const value = data as Record<string, unknown>

  switch (value.type) {
    case 'message': {
      const { id, text, sentAt } = value
      if (typeof id !== 'string' || typeof text !== 'string' || typeof sentAt !== 'string') return null
      if (!isEmojiOnly(text) || countEmoji(text) > MAX_EMOJI) return null
      const date = new Date(sentAt)
      if (Number.isNaN(date.getTime())) return null
      return { type: 'message', id, text: text.trim(), sentAt: date }
    }
    case 'presence': {
      const { count } = value
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null
      return { type: 'presence', count }
    }
    case 'error': {
      const { error } = value
      return typeof error === 'string' ? { type: 'error', error } : null
    }
    default:
      return null
  }
}

/** Wait before reconnect attempt number `attempt` (0, 1, 2, …): 1 s, 2 s, 4 s, 8 s, then 10 s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 10_000)
}