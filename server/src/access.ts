import { createHash } from 'node:crypto'
import type { RefusalReason } from './rooms.ts'
import type { KeyValueStore } from './store.ts'

/** A chat ends after this long without messages. */
export const ROOM_TTL_SECONDS = 7 * 24 * 60 * 60
/** An unused invite stops working after this long. */
export const INVITE_TTL_SECONDS = 7 * 24 * 60 * 60
/** A seat lasts this long after its last use. */
export const SEAT_TTL_SECONDS = 30 * 24 * 60 * 60

export type JoinRequest = { seat: string | null; invite: string | null; create: boolean }
export type JoinResult = { ok: true; seat: string } | { ok: false; reason: RefusalReason }

/** Keys hold a hash of each token, so someone reading the database still can't join. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url')
}

const roomKey = (roomId: string) => `room:${roomId}`
const seatKey = (roomId: string, seat: string) => `seat:${roomId}:${hashToken(seat)}`
const inviteKey = (roomId: string, invite: string) => `invite:${roomId}:${hashToken(invite)}`

/**
 * Who may join which room. A connection gets in with its own seat, a one-time invite,
 * or by creating a new room; each way in gives (or renews) a seat. Storage failures
 * become "unavailable", never exceptions. New seat tokens come from `newToken`, so
 * tests can be exact.
 */
export class RoomAccess {
  readonly #store: KeyValueStore
  readonly #newToken: () => string

  constructor(store: KeyValueStore, newToken: () => string) {
    this.#store = store
    this.#newToken = newToken
  }

  async join(roomId: string, request: JoinRequest): Promise<JoinResult> {
    try {
      if (request.seat !== null && (await this.#store.get(seatKey(roomId, request.seat))) !== null) {
        if (!(await this.#roomExists(roomId))) return { ok: false, reason: 'no-room' }
        await this.#store.set(seatKey(roomId, request.seat), '1', SEAT_TTL_SECONDS)
        return { ok: true, seat: request.seat }
      }
      if (request.invite !== null) {
        if (!(await this.#roomExists(roomId))) return { ok: false, reason: 'no-room' }
        // GETDEL is atomic: if two people open the same link at once, only one gets in.
        if ((await this.#store.getAndDelete(inviteKey(roomId, request.invite))) === null) {
          return { ok: false, reason: 'invite-used' }
        }
        return { ok: true, seat: await this.#giveSeat(roomId) }
      }
      if (request.create) {
        // Only works for a room that doesn't exist yet; joining an existing room needs an invite.
        if (!(await this.#store.setIfAbsent(roomKey(roomId), 'open', ROOM_TTL_SECONDS))) {
          return { ok: false, reason: 'not-invited' }
        }
        return { ok: true, seat: await this.#giveSeat(roomId) }
      }
      return { ok: false, reason: 'not-invited' }
    } catch {
      return { ok: false, reason: 'unavailable' }
    }
  }

  /** Registers a one-time invite made by someone already in the room. False if it couldn't be stored. */
  async addInvite(roomId: string, invite: string): Promise<boolean> {
    try {
      return await this.#store.setIfAbsent(inviteKey(roomId, invite), '1', INVITE_TTL_SECONDS)
    } catch {
      return false
    }
  }

  /** Keeps the room open for another ROOM_TTL_SECONDS. Called on every message. */
  async touch(roomId: string): Promise<void> {
    try {
      await this.#store.set(roomKey(roomId), 'open', ROOM_TTL_SECONDS)
    } catch {
      // Not fatal: the room just keeps its earlier deadline.
    }
  }

  async #roomExists(roomId: string): Promise<boolean> {
    return (await this.#store.get(roomKey(roomId))) !== null
  }

  async #giveSeat(roomId: string): Promise<string> {
    const seat = this.#newToken()
    await this.#store.set(seatKey(roomId, seat), '1', SEAT_TTL_SECONDS)
    return seat
  }
}