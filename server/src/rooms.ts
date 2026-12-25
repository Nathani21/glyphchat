/**
 * Longest encrypted message accepted, in UTF-16 code units. The app's own limits keep
 * real messages well under this.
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

/** A connection that hasn't joined within this time is closed. */
export const JOIN_TIMEOUT_MS = 10_000

/** Invite and seat tokens: 16 random bytes in base64url, 22 characters. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/

/** Message ids: a UUID made by the sender's app, so its own screen and the saved copy match. */
export const MESSAGE_ID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** Why a connection can be turned away. */
export type RefusalReason = 'invite-used' | 'no-room' | 'not-invited' | 'unavailable' | 'full'

/** Everything a browser can send, after checking. */
export type ClientMessage =
  | { type: 'send'; id: string | null; text: string }
  | { type: 'join'; seat: string; invite: string | null; create: boolean }
  | { type: 'invite'; token: string }
  | { type: 'end' }

/** One message as sent to someone. `mine` is true if their own seat sent it, maybe from another tab. */
export type RelayedMessage = { id: string; text: string; sentAt: string; mine: boolean }

/** Everything the server can send to a browser. */
export type ServerMessage =
  | ({ type: 'message' } & RelayedMessage)
  | { type: 'presence'; count: number }
  | { type: 'joined' }
  | { type: 'history'; messages: RelayedMessage[] }
  | { type: 'history-failed' }
  | { type: 'invited'; token: string }
  | { type: 'refused'; reason: RefusalReason }
  | { type: 'error'; error: string }

/** What parseClientMessage returns: the checked message, or an error to send back to the sender. */
export type ParseResult = { ok: true; message: ClientMessage } | { ok: false; error: string }

/** null for a missing value, the token if valid, undefined if present but invalid. */
function optionalToken(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null
  return typeof value === 'string' && TOKEN_PATTERN.test(value) ? value : undefined
}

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
  const value = data as Record<string, unknown>

  switch (value.type) {
    case 'send': {
      const { text } = value
      if (typeof text !== 'string' || text.trim() === '') {
        return { ok: false, error: 'Message text is missing.' }
      }
      if (text.length > MAX_TEXT_LENGTH) {
        return { ok: false, error: 'Message is too long.' }
      }
      // Missing from tabs opened before history existed: the relay then makes an id itself.
      const id = value.id ?? null
      if (id !== null && (typeof id !== 'string' || !MESSAGE_ID_PATTERN.test(id))) {
        return { ok: false, error: 'Bad message id.' }
      }
      return { ok: true, message: { type: 'send', id, text } }
    }
    case 'join': {
      const { seat } = value
      const invite = optionalToken(value.invite)
      const create = value.create ?? false
      if (typeof seat !== 'string' || !TOKEN_PATTERN.test(seat) || invite === undefined || typeof create !== 'boolean') {
        return { ok: false, error: 'Bad join request.' }
      }
      return { ok: true, message: { type: 'join', seat, invite, create } }
    }
    case 'invite': {
      const { token } = value
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
        return { ok: false, error: 'Bad invite.' }
      }
      return { ok: true, message: { type: 'invite', token } }
    }
    case 'end':
      return { ok: true, message: { type: 'end' } }
    default:
      return { ok: false, error: 'Unknown message type.' }
  }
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

/** A place held for someone whose join is still being checked. `cancelled` if the chat ended meanwhile. */
export type Reservation = { readonly roomId: string; cancelled: boolean }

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

  readonly #reserved = new Map<string, Set<Reservation>>()

  /** True when nobody else can join right now (places held by reserve() count as taken). */
  isFull(roomId: string): boolean {
    return this.size(roomId) + (this.#reserved.get(roomId)?.size ?? 0) >= this.#maxPerRoom
  }

  /** Holds a place while a join is checked, so two joins can't both take the last one. null if full. */
  reserve(roomId: string): Reservation | null {
    if (this.isFull(roomId)) return null
    const reservation: Reservation = { roomId, cancelled: false }
    const held = this.#reserved.get(roomId) ?? new Set<Reservation>()
    held.add(reservation)
    this.#reserved.set(roomId, held)
    return reservation
  }

  /** Marks every join still being checked as cancelled, because the chat has ended. */
  cancelReservations(roomId: string): void {
    for (const reservation of this.#reserved.get(roomId) ?? []) reservation.cancelled = true
  }

  /** Gives back a place held by reserve(). */
  release(reservation: Reservation): void {
    const held = this.#reserved.get(reservation.roomId)
    if (!held) return
    held.delete(reservation)
    if (held.size === 0) this.#reserved.delete(reservation.roomId)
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