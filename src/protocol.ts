import { TOKEN_PATTERN } from './room'

/** Longest encrypted message the relay accepts (matches MAX_TEXT_LENGTH in server/src/rooms.ts). */
export const MAX_ENVELOPE_LENGTH = 4096

/** Why the relay can turn a connection away (matches RefusalReason in server/src/rooms.ts). */
export const REFUSAL_REASONS = ['invite-used', 'no-room', 'not-invited', 'unavailable', 'full'] as const
export type RefusalReason = (typeof REFUSAL_REASONS)[number]

/** One message from the relay, still encrypted. `mine` is true if this browser sent it, maybe from another tab. */
export type EncryptedMessage = { id: string; envelope: string; sentAt: Date; mine: boolean }

/** Most saved messages read from one reply (matches HISTORY_LIMIT in server/src/access.ts). */
export const MAX_HISTORY = 100

/** Everything the relay can send, after checking its shape. */
export type ServerMessage =
  | ({ type: 'message' } & EncryptedMessage)
  | { type: 'history'; messages: EncryptedMessage[] }
  | { type: 'history-failed' }
  | { type: 'presence'; count: number }
  | { type: 'joined' }
  | { type: 'invited'; token: string }
  | { type: 'refused'; reason: RefusalReason }
  | { type: 'error'; error: string }

function parseEncrypted(value: Record<string, unknown>): EncryptedMessage | null {
  const { id, text, sentAt } = value
  if (typeof id !== 'string' || typeof text !== 'string' || typeof sentAt !== 'string') return null
  if (text.length > MAX_ENVELOPE_LENGTH) return null
  const date = new Date(sentAt)
  if (Number.isNaN(date.getTime())) return null
  return { id, envelope: text, sentAt: date, mine: value.mine === true }
}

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
      const message = parseEncrypted(value)
      return message && { type: 'message', ...message }
    }
    case 'history': {
      if (!Array.isArray(value.messages)) return null
      // One bad entry is skipped, so it can't hide the rest.
      const messages = value.messages.slice(-MAX_HISTORY).flatMap((entry: unknown) => {
        if (typeof entry !== 'object' || entry === null) return []
        const message = parseEncrypted(entry as Record<string, unknown>)
        return message ? [message] : []
      })
      return { type: 'history', messages }
    }
    case 'history-failed':
      return { type: 'history-failed' }
    case 'presence': {
      const { count } = value
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null
      return { type: 'presence', count }
    }
    case 'joined':
      return { type: 'joined' }
    case 'invited': {
      const { token } = value
      return typeof token === 'string' && TOKEN_PATTERN.test(token) ? { type: 'invited', token } : null
    }
    case 'refused': {
      const { reason } = value
      return typeof reason === 'string' && (REFUSAL_REASONS as readonly string[]).includes(reason)
        ? { type: 'refused', reason: reason as RefusalReason }
        : null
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