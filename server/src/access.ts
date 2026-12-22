import { createHash } from 'node:crypto'
import type { RefusalReason } from './rooms.ts'
import { MAX_TTL_SECONDS, type KeyValueStore } from './store.ts'

/** A chat ends after this long without messages. */
export const ROOM_TTL_SECONDS = 7 * 24 * 60 * 60
/** An unused invite stops working after this long. */
export const INVITE_TTL_SECONDS = 7 * 24 * 60 * 60
/** A seat lasts this long after its last use. */
export const SEAT_TTL_SECONDS = 30 * 24 * 60 * 60

/** The seat token is made by the device and saved there before joining, so retries reuse it. */
export type JoinRequest = { seat: string; invite: string | null; create: boolean }
export type JoinResult = { ok: true } | { ok: false; reason: RefusalReason }
/** 'unknown' means storage couldn't be asked. */
export type RoomState = 'open' | 'ended' | 'unknown'
/** 'ended' means the chat is gone, so a new one is needed; 'failed' means try again. */
export type InviteResult = 'added' | 'ended' | 'failed'

/** Keys hold a hash of each token, so someone reading the database still can't join. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url')
}

const roomKey = (roomId: string) => `room:${roomId}`
const endedKey = (roomId: string) => `ended:${roomId}`
const seatKey = (roomId: string, seat: string) => `seat:${roomId}:${hashToken(seat)}`
const inviteKey = (roomId: string, invite: string) => `invite:${roomId}:${hashToken(invite)}`

/**
 * Who may join which room. A device gets in with a seat it already has, by swapping a
 * one-time invite for its seat, or by creating a new room with its seat. Each swap or
 * creation is one atomic storage step, and a retry with the same seat finds it already
 * there, so a lost answer or dropped connection never loses an invite. Storage failures
 * become "unavailable", never exceptions.
 */
export class RoomAccess {
  readonly #store: KeyValueStore

  constructor(store: KeyValueStore) {
    this.#store = store
  }

  async join(roomId: string, { seat, invite, create }: JoinRequest): Promise<JoinResult> {
    try {
      const mySeat = seatKey(roomId, seat)
      // EXPIRE checks and renews the seat in one step, so it can't vanish in between.
      const renewSeat = () => this.#store.expire(mySeat, SEAT_TTL_SECONDS)
      // Already seated, including a retry whose first answer was lost.
      if (await renewSeat()) {
        return (await this.#roomExists(roomId)) ? { ok: true } : { ok: false, reason: 'no-room' }
      }
      if (invite !== null) {
        if (!(await this.#roomExists(roomId))) return { ok: false, reason: 'no-room' }
        // One atomic step: the invite disappears and the seat appears, or neither happens.
        if (await this.#store.transfer(inviteKey(roomId, invite), mySeat, '1', SEAT_TTL_SECONDS)) return { ok: true }
        // Another tab on this device may have used the same invite for this same seat a moment ago.
        return (await renewSeat()) ? { ok: true } : { ok: false, reason: 'invite-used' }
      }
      if (create) {
        // One atomic step: a brand-new room together with its first seat. An existing room needs an
        // invite, and an ended one stays ended: old links still hold the key, but can't bring it back.
        const created = await this.#store.setPairUnlessBlocked(
          endedKey(roomId),
          { key: roomKey(roomId), value: 'open', ttlSeconds: ROOM_TTL_SECONDS },
          { key: mySeat, value: '1', ttlSeconds: SEAT_TTL_SECONDS },
        )
        if (created) return { ok: true }
        if ((await this.#store.get(endedKey(roomId))) !== null) return { ok: false, reason: 'no-room' }
        // Same again: another tab with this seat may have just created it.
        return (await renewSeat()) ? { ok: true } : { ok: false, reason: 'not-invited' }
      }
      return { ok: false, reason: 'not-invited' }
    } catch {
      return { ok: false, reason: 'unavailable' }
    }
  }

  /**
   * Registers a one-time invite made by someone in the room. Checking the room is still
   * open and saving the invite happen in one atomic step, so an ended chat never gets one.
   */
  async addInvite(roomId: string, invite: string): Promise<InviteResult> {
    try {
      const result = await this.#store.setIfAbsentWhileExists(roomKey(roomId), {
        key: inviteKey(roomId, invite),
        value: '1',
        ttlSeconds: INVITE_TTL_SECONDS,
      })
      return result === 'stored' ? 'added' : result === 'missing' ? 'ended' : 'failed'
    } catch {
      return 'failed'
    }
  }

  /**
   * Pushes an open room's deadline back by ROOM_TTL_SECONDS and says whether it's still open.
   * Uses EXPIRE, which never recreates a room that has already ended.
   */
  async touch(roomId: string): Promise<RoomState> {
    try {
      return (await this.#store.expire(roomKey(roomId), ROOM_TTL_SECONDS)) ? 'open' : 'ended'
    } catch {
      return 'unknown'
    }
  }

  /**
   * Ends a chat for everyone. True once it's done; false means try again.
   * The marker is written first, so there's never a moment when the room is gone but
   * could be created again. It lasts a year, long after unused seats have expired, so
   * nobody could be led back into a chat with the same key. Leftover seats and invites are useless without the room,
   * and expire on their own.
   */
  async end(roomId: string): Promise<boolean> {
    try {
      await this.#store.set(endedKey(roomId), '1', MAX_TTL_SECONDS)
      await this.#store.delete(roomKey(roomId))
      return true
    } catch {
      return false
    }
  }

  async #roomExists(roomId: string): Promise<boolean> {
    return (await this.#store.get(roomKey(roomId))) !== null
  }
}