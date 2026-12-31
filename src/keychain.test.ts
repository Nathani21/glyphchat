import { describe, expect, it } from 'vitest'
import { parseKey, type DecryptResult } from './cipher'
import {
  MAX_STEPS,
  WINDOW_DAYS,
  dayNumber,
  decryptMessage,
  dropOldDays,
  encodeDayKey,
  encryptMessage,
  moveTo,
  newDayKey,
  parseDayKey,
  type DayKey,
} from './keychain'

const ROOM = '2fe92d331029bad77417'
const OTHER_ROOM = 'ffffffffffffffffffff'
/** 31 December 2026. */
const TODAY = 20818

/**
 * Made with Python's `cryptography` library (HKDF and AESGCM), not with our code:
 * a first key of bytes 0–31 on TODAY, IV bytes 0–11, plaintext "😀🎉" sent three days later.
 */
const PYTHON_KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'
const PYTHON_NEXT_KEY = 'V59YaCYrmeaSKllYhdS47vztY12hALSHZOPajwPbbl0'
const PYTHON_KEY_AFTER_3_DAYS = 'A_mFfyjbo2dNvtPVWXahnG1b1Qv48I4lIrApsY2Felc'
const PYTHON_ENVELOPE = 'v2.20821.AAECAwQFBgcICQoL.LBWzdQ7Uxzgodo7MlPyeqNXUBN6DB3Dg'

function pythonKey(): DayKey {
  const key = parseKey(PYTHON_KEY)
  if (!key) throw new Error('The test key should be valid.')
  return { day: TODAY, key }
}

const opened = (text: string): DecryptResult => ({ ok: true, text })

describe('dayNumber', () => {
  it('changes at midnight UTC', () => {
    expect(dayNumber(new Date('2026-12-31T00:00:00.000Z'))).toBe(TODAY)
    expect(dayNumber(new Date('2026-12-31T23:59:59.999Z'))).toBe(TODAY)
    expect(dayNumber(new Date('2027-01-01T00:00:00.000Z'))).toBe(TODAY + 1)
  })
})

describe('moveTo', () => {
  it('matches keys worked out independently in Python', async () => {
    const next = await moveTo(pythonKey(), TODAY + 1)
    const later = await moveTo(pythonKey(), TODAY + 3)
    expect(next && encodeDayKey(next)).toBe(`${TODAY + 1}.${PYTHON_NEXT_KEY}`)
    expect(later && encodeDayKey(later)).toBe(`${TODAY + 3}.${PYTHON_KEY_AFTER_3_DAYS}`)
  })

  it('gives the same key in one go or day by day', async () => {
    const start = newDayKey(TODAY)
    let stepped: DayKey | null = start
    for (let day = TODAY + 1; day <= TODAY + 5; day++) stepped = stepped && (await moveTo(stepped, day))
    expect(stepped).toEqual(await moveTo(start, TODAY + 5))
  })

  it.each([
    { label: 'yesterday', day: TODAY - 1 },
    { label: 'a day too far ahead', day: TODAY + MAX_STEPS + 1 },
    { label: 'part of a day', day: TODAY + 0.5 },
    { label: 'not a number', day: Number.NaN },
  ])('refuses $label', async ({ day }) => {
    expect(await moveTo(newDayKey(TODAY), day)).toBeNull()
  })
})

describe('dropOldDays', () => {
  it('keeps the first key until the window has passed it', async () => {
    const held = newDayKey(TODAY)
    expect(await dropOldDays(held, TODAY)).toBe(held)
    expect(await dropOldDays(held, TODAY + WINDOW_DAYS - 1)).toBe(held)
    expect((await dropOldDays(held, TODAY + WINDOW_DAYS)).day).toBe(TODAY + 1)
  })

  it('makes older messages unreadable but keeps the window', async () => {
    const first = newDayKey(TODAY)
    const old = await encryptMessage(first, ROOM, TODAY, '👋')
    const kept = await encryptMessage(first, ROOM, TODAY + 1, '🔥')
    const today = TODAY + WINDOW_DAYS
    const held = await dropOldDays(first, today)
    expect((await decryptMessage(held, ROOM, today, old)).ok).toBe(false)
    expect(await decryptMessage(held, ROOM, today, kept)).toEqual(opened('🔥'))
  })

  it('never goes back, and never throws keys away over a wildly wrong date', async () => {
    const held = newDayKey(TODAY)
    expect(await dropOldDays(held, TODAY - 100)).toBe(held)
    expect(await dropOldDays(held, TODAY + 10_000)).toBe(held)
  })
})

describe('encryptMessage and decryptMessage', () => {
  it('opens a message encrypted independently in Python', async () => {
    expect(await decryptMessage(pythonKey(), ROOM, TODAY + 3, PYTHON_ENVELOPE)).toEqual(opened('😀🎉'))
  })

  it.each([
    { label: 'nothing', text: '' },
    { label: 'spaces and line breaks around the text', text: '  😀\n ' },
    { label: 'a skin tone', text: '\u{1F44B}\u{1F3FE}' },
    { label: 'a flag', text: '\u{1F1F3}\u{1F1EC}' },
    { label: 'a family joined from several emoji', text: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}' },
    { label: 'a keycap', text: '1\uFE0F\u20E3' },
    { label: 'letters mixed with emoji', text: 'hi 👋 there' },
  ])('gives back exactly what was sent: $label', async ({ text }) => {
    const held = newDayKey(TODAY)
    expect(await decryptMessage(held, ROOM, TODAY, await encryptMessage(held, ROOM, TODAY, text))).toEqual(opened(text))
  })

  it('lets two people who hold different days read each other', async () => {
    const ada = newDayKey(TODAY)
    const tobi = await moveTo(ada, TODAY + 2)
    if (!tobi) throw new Error('Two days ahead should work.')
    const today = TODAY + 4
    expect(await decryptMessage(tobi, ROOM, today, await encryptMessage(ada, ROOM, today, '👋'))).toEqual(opened('👋'))
    expect(await decryptMessage(ada, ROOM, today, await encryptMessage(tobi, ROOM, today, '🎉'))).toEqual(opened('🎉'))
  })

  it("doesn't let someone read messages from before their key", async () => {
    const ada = newDayKey(TODAY)
    const before = await encryptMessage(ada, ROOM, TODAY, '🤫')
    const invited = await moveTo(ada, TODAY + 1)
    if (!invited) throw new Error('One day ahead should work.')
    expect(await decryptMessage(invited, ROOM, TODAY + 1, before)).toEqual({
      ok: false,
      error: 'No key for that day any more.',
    })
  })

  it('accepts a message from one day ahead, but no further', async () => {
    const held = newDayKey(TODAY)
    const tomorrow = await encryptMessage(held, ROOM, TODAY + 1, '🌙')
    const later = await encryptMessage(held, ROOM, TODAY + 2, '🌙')
    expect(await decryptMessage(held, ROOM, TODAY, tomorrow)).toEqual(opened('🌙'))
    expect(await decryptMessage(held, ROOM, TODAY, later)).toEqual({ ok: false, error: 'Message is from the future.' })
  })

  it('never encrypts the same text the same way twice', async () => {
    const held = newDayKey(TODAY)
    expect(await encryptMessage(held, ROOM, TODAY, '😀')).not.toBe(await encryptMessage(held, ROOM, TODAY, '😀'))
  })

  it('refuses a message moved to another chat or another day', async () => {
    const held = newDayKey(TODAY)
    const envelope = await encryptMessage(held, ROOM, TODAY, '👋')
    expect((await decryptMessage(held, OTHER_ROOM, TODAY, envelope)).ok).toBe(false)
    const moved = envelope.replace(`v2.${TODAY}.`, `v2.${TODAY + 1}.`)
    expect((await decryptMessage(held, ROOM, TODAY, moved)).ok).toBe(false)
  })

  it('refuses a message from another key', async () => {
    const envelope = await encryptMessage(newDayKey(TODAY), ROOM, TODAY, '👋')
    expect((await decryptMessage(newDayKey(TODAY), ROOM, TODAY, envelope)).ok).toBe(false)
  })

  it.each([
    { label: 'nothing', envelope: '' },
    { label: 'the old format', envelope: 'v1.AAECAwQFBgcICQoL.t51OmzV6TJItbx7QVdx4V86tX4nrzyEA' },
    { label: 'no day', envelope: 'v2..AAAA.AAAA' },
    { label: 'a day with a leading zero', envelope: `v2.0${TODAY}.AAAA.AAAA` },
    { label: 'a negative day', envelope: 'v2.-1.AAAA.AAAA' },
    { label: 'missing parts', envelope: `v2.${TODAY}.AAAA` },
    { label: 'an extra part', envelope: `${PYTHON_ENVELOPE}.AAAA` },
    { label: 'a line break', envelope: `v2.${TODAY}.AAAA\n.AAAA` },
  ])('refuses $label without throwing', async ({ envelope }) => {
    expect((await decryptMessage(pythonKey(), ROOM, TODAY + 3, envelope)).ok).toBe(false)
  })

  it('throws rather than encrypt for a day it has no key for', async () => {
    await expect(encryptMessage(newDayKey(TODAY), ROOM, TODAY - 1, '👋')).rejects.toThrow(RangeError)
  })
})

describe('encodeDayKey and parseDayKey', () => {
  it('round-trips', () => {
    const held = newDayKey(TODAY)
    expect(parseDayKey(encodeDayKey(held))).toEqual(held)
  })

  it.each([
    { label: 'nothing', text: '' },
    { label: 'no day', text: PYTHON_KEY },
    { label: 'day zero', text: `0.${PYTHON_KEY}` },
    { label: 'a leading zero', text: `0${TODAY}.${PYTHON_KEY}` },
    { label: 'a short key', text: `${TODAY}.AAAA` },
    { label: 'something extra', text: `${TODAY}.${PYTHON_KEY}.x` },
    { label: 'a space', text: ` ${TODAY}.${PYTHON_KEY}` },
  ])('rejects $label', ({ text }) => {
    expect(parseDayKey(text)).toBeNull()
  })
})
