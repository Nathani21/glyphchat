const ROOM_ID = /^[a-z0-9]{4,32}$/
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
export const ROOM_ID_LENGTH = 10

/** Reads the room id from a hash like `#room=k3x9abcd`. Returns null if it's missing or invalid. */
export function roomFromHash(hash: string): string | null {
  const id = new URLSearchParams(hash.replace(/^#/, '')).get('room')
  return id !== null && ROOM_ID.test(id) ? id : null
}

/** Makes a new room id. `random` returns numbers from 0 up to (not including) 1, like Math.random. */
export function generateRoomId(random: () => number): string {
  let id = ''
  for (let i = 0; i < ROOM_ID_LENGTH; i++) {
    id += ALPHABET[Math.floor(random() * ALPHABET.length)]
  }
  return id
}