/**
 * Longest message text accepted, in UTF-16 code units. The app sends plain emoji
 * today; the planned encrypted format ("v1.<iv>.<ciphertext>" in base64url, about
 * 4/3 the size of the bytes plus a 16-byte tag) is longer, so the limit is raised
 * ahead of it. The app only caps emoji count, not text length, so a message padded
 * with thousands of spaces can still exceed this and is rejected here.
 */
export const MAX_TEXT_LENGTH = 4096
/** Largest WebSocket frame accepted, in bytes. */
export const MAX_PAYLOAD_BYTES = 16 * 1024
/** Most people allowed in one room. */
export const MAX_PEOPLE_PER_ROOM = 10
/** Most messages one person may send per window. */
export const RATE_LIMIT = 5
/** Length of the rate-limit window, in milliseconds. */
export const RATE_WINDOW_MS = 1000
/**
 * How often the relay pings every connection. Browsers answer automatically; a
 * connection that missed the last ping (a phone that went to sleep without closing
 * it) is dropped, so people counts stay right.
 */
export const HEARTBEAT_MS = 30_000
/** A recipient with this many bytes still waiting to be sent isn't keeping up and is disconnected. */
export const MAX_BUFFERED_BYTES = 1024 * 1024

/** Everything the server can send to a browser. */
export type ServerMessage =
  | { type: 'message'; id: string; text: string; sentAt: string }
  | { type: 'presence'; count: number }
  | { type: 'error'; error: string }

export type ParseResult = { ok: true; text: string } | { ok: false; error: string }

/** Room ids are 4 to 32 lowercase letters or digits, so they're safe in URLs and logs. */
export function isValidRoomId(id: string): boolean {
  return /^[a-z0-9]{4,32}$/.test(id)
}

/** Reads the room id from a request URL such as `/?room=abcd`. Returns '' if the URL can't be parsed. */
export function roomIdFromUrl(url: string | undefined): string {
  try {
    return new URL(url ?? '/', 'http://localhost').searchParams.get('room') ?? ''
  } catch {
    return ''
  }
}

/** Checks one incoming WebSocket message. Everything from the network is untrusted. */
export function parseClientMessage(raw: string): ParseResult {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'Messages must be JSON.' }
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { ok: false, error: 'Messages must be JSON objects.' }
  }
  const { type, text } = data as Record<string, unknown>
  if (type !== 'send') {
    return { ok: false, error: 'Unknown message type.' }
  }
  if (typeof text !== 'string' || text.trim() === '') {
    return { ok: false, error: 'Message text is missing.' }
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return { ok: false, error: 'Message is too long.' }
  }
  return { ok: true, text }
}

/**
 * Returns a function that says whether one more message is allowed at `now`.
 * At most `limit` messages per `windowMs`. Time is passed in so tests are exact.
 */
export function createRateLimiter(limit: number, windowMs: number): (now: number) => boolean {
  let recent: number[] = []
  return (now) => {
    recent = recent.filter((time) => now - time < windowMs)
    if (recent.length >= limit) return false
    recent.push(now)
    return true
  }
}

/** Who is in which room. Generic so tests can use plain strings instead of sockets. */
export class RoomRegistry<T> {
  readonly #rooms = new Map<string, Set<T>>()
  readonly #maxPerRoom: number

  constructor(maxPerRoom: number = MAX_PEOPLE_PER_ROOM) {
    this.#maxPerRoom = maxPerRoom
  }

  /** Adds a member; returns false if the room is full. */
  join(roomId: string, member: T): boolean {
    const room = this.#rooms.get(roomId) ?? new Set<T>()
    if (room.size >= this.#maxPerRoom) return false
    room.add(member)
    this.#rooms.set(roomId, room)
    return true
  }

  /** Removes a member, and forgets the room once it's empty. */
  leave(roomId: string, member: T): void {
    const room = this.#rooms.get(roomId)
    if (!room) return
    room.delete(member)
    if (room.size === 0) this.#rooms.delete(roomId)
  }

  /** Everyone in the room. */
  members(roomId: string): T[] {
    return [...(this.#rooms.get(roomId) ?? [])]
  }

  /** Everyone in the room except `member`. */
  others(roomId: string, member: T): T[] {
    return this.members(roomId).filter((other) => other !== member)
  }

  /** How many people are in the room. */
  size(roomId: string): number {
    return this.#rooms.get(roomId)?.size ?? 0
  }

  /** How many rooms have at least one person. */
  get roomCount(): number {
    return this.#rooms.size
  }
}


/**
 * Decides who gets pinged and who gets dropped on each heartbeat. A connection counts
 * as alive when it joins and each time it answers a ping. On every beat, connections
 * that haven't answered since the previous beat are dropped; the rest are pinged and
 * must answer before the next one. So a silent connection lasts at most two beats.
 * Generic so tests can use plain objects instead of sockets.
 */
export class Heartbeat<T extends object> {
  readonly #answered = new WeakSet<T>()

  /** A new connection, or one that just answered a ping. */
  markAlive(member: T): void {
    this.#answered.add(member)
  }

  /** One beat over the given connections: who to drop now and who to ping. */
  beat(members: Iterable<T>): { drop: T[]; ping: T[] } {
    const drop: T[] = []
    const ping: T[] = []
    for (const member of members) {
      if (this.#answered.has(member)) {
        this.#answered.delete(member)
        ping.push(member)
      } else {
        drop.push(member)
      }
    }
    return { drop, ping }
  }
}