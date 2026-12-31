/**
 * Daily keys: the "forward secrecy" half of glyphchat's encryption.
 *
 * Every UTC day has its own key, made from the day before with HKDF-SHA-256. That only works
 * forwards: today's key gives you tomorrow's, but never yesterday's. A device keeps one key,
 * for the oldest day it may still read, and replaces it as days pass. Once an old key is gone,
 * messages from before the window can't be opened, even by someone who takes the device's key.
 *
 * It doesn't protect the future: whoever holds a key can work out every later one.
 */
import { KEY_BYTES, encodeKey, generateKeyBytes, importKey, open, parseKey, seal, type DecryptResult } from './cipher'

const DAY_MS = 24 * 60 * 60 * 1000
const VERSION = 'v2'

/** How many days of messages can be read, today included. */
export const WINDOW_DAYS = 7
/**
 * Most days a key is ever moved forwards in one go. Seats expire after 30 unused days, so a real
 * device never needs more, and a wildly wrong date can't cause endless work or throw keys away.
 */
export const MAX_STEPS = 60

// Different labels give unrelated keys, so the key that encrypts messages never makes other keys.
const NEXT_DAY = 'glyphchat:v2 next day'
const MESSAGES = 'glyphchat:v2 messages'

/** The key for one day. Holding it means being able to read that day and every later one. */
export type DayKey = { readonly day: number; readonly key: Uint8Array<ArrayBuffer> }

/** Whole UTC days since 1 January 1970, so everyone changes key at the same moment. */
export function dayNumber(now: Date): number {
  return Math.floor(now.getTime() / DAY_MS)
}

/** A brand-new chat's first key. */
export function newDayKey(today: number): DayKey {
  return { day: today, key: generateKeyBytes() }
}

async function derive(key: Uint8Array<ArrayBuffer>, label: string): Promise<Uint8Array<ArrayBuffer>> {
  const material = await crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveBits'])
  const info = new TextEncoder().encode(label)
  // No salt: the input is already a uniformly random 256-bit key.
  const params = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info }
  return new Uint8Array(await crypto.subtle.deriveBits(params, material, KEY_BYTES * 8))
}

/** Works out a later day's key. null for an earlier day (impossible by design) or one too far ahead. */
export async function moveTo(from: DayKey, day: number): Promise<DayKey | null> {
  const steps = day - from.day
  if (!Number.isSafeInteger(steps) || steps < 0 || steps > MAX_STEPS) return null
  let { key } = from
  for (let step = 0; step < steps; step++) key = await derive(key, NEXT_DAY)
  return { day, key }
}

/**
 * The key a device should keep today: the one for the oldest day still in the window.
 * Returns the same key when there's nothing to drop yet, or when the date looks wrong.
 */
export async function dropOldDays(held: DayKey, today: number): Promise<DayKey> {
  const oldest = today - (WINDOW_DAYS - 1)
  if (oldest <= held.day) return held
  return (await moveTo(held, oldest)) ?? held
}

/** Tied to the chat and the day, so a message can't be passed off as from another of either. */
function label(roomId: string, day: number): string {
  return `glyphchat:${VERSION}:${roomId}:${day}`
}

async function messageKey({ key }: DayKey): Promise<CryptoKey> {
  return importKey(await derive(key, MESSAGES))
}

/** Encrypts a message with today's key, as "v2.<day>.<iv>.<ciphertext>". Throws if this device has no key for today. */
export async function encryptMessage(held: DayKey, roomId: string, today: number, text: string): Promise<string> {
  const current = await moveTo(held, today)
  if (!current) throw new RangeError(`No key for day ${today}: the key held is for day ${held.day}.`)
  return `${VERSION}.${today}.${await seal(await messageKey(current), label(roomId, today), text)}`
}

/** Decrypts one message. Never throws: anything unreadable gives { ok: false }. */
export async function decryptMessage(
  held: DayKey,
  roomId: string,
  today: number,
  envelope: string,
): Promise<DecryptResult> {
  // The day has one spelling only (no leading zeros or signs).
  const match = /^v2\.([1-9]\d{0,6})\.(.*)$/.exec(envelope)
  if (!match) return { ok: false, error: 'Unknown message format.' }
  const day = Number(match[1])
  // One day ahead is fine: near midnight, or when the sender's clock is a little fast.
  if (day > today + 1) return { ok: false, error: 'Message is from the future.' }
  const dayKey = await moveTo(held, day)
  if (!dayKey) return { ok: false, error: 'No key for that day any more.' }
  return open(await messageKey(dayKey), label(roomId, day), match[2])
}

/** A day key as text, for this browser's storage or a sealed invite. */
export function encodeDayKey({ day, key }: DayKey): string {
  return `${day}.${encodeKey(key)}`
}

/** Reads a day key back, or null unless it's exactly what encodeDayKey writes. */
export function parseDayKey(text: string): DayKey | null {
  const match = /^([1-9]\d{0,6})\.([A-Za-z0-9_-]+)$/.exec(text)
  const key = match && parseKey(match[2])
  return match && key ? { day: Number(match[1]), key } : null
}
