/** Longest encrypted message the relay accepts (matches MAX_TEXT_LENGTH in server/src/rooms.ts). */
export const MAX_ENVELOPE_LENGTH = 4096

/** Everything the relay can send, after checking its shape. */
export type ServerMessage =
  | { type: 'message'; id: string; envelope: string; sentAt: Date }
  | { type: 'presence'; count: number }
  | { type: 'error'; error: string }

/**
 * Checks the shape of one message from the relay; everything from it is untrusted.
 * Chat messages arrive encrypted, so the emoji rules are checked after decrypting
 * (checkMessageText in messages.ts).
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
      if (text.length > MAX_ENVELOPE_LENGTH) return null
      const date = new Date(sentAt)
      if (Number.isNaN(date.getTime())) return null
      return { type: 'message', id, envelope: text, sentAt: date }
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