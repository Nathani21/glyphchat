import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { RoomAccess, type JoinRequest, type JoinResult } from './access.ts'
import {
  HEARTBEAT_MS,
  Heartbeat,
  JOIN_TIMEOUT_MS,
  MAX_BUFFERED_BYTES,
  MAX_PAYLOAD_BYTES,
  RATE_LIMIT,
  RATE_WINDOW_MS,
  RoomRegistry,
  createRateLimiter,
  isValidRoomId,
  parseClientMessage,
  roomIdFromUrl,
  type RefusalReason,
  type ServerMessage,
} from './rooms.ts'
import { MemoryStore, type KeyValueStore } from './store.ts'
import { UpstashStore } from './upstash.ts'

const PORT = Number(process.env.PORT ?? 8080)
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173').split(',').map((origin) => origin.trim()),
)

const rooms = new RoomRegistry<WebSocket>()
/** Each joined connection's seat. Tabs in one browser share a seat, so they share "my messages". */
const seats = new WeakMap<WebSocket, string>()

/** Most messages one sender may have waiting to be relayed. More are refused, so a slow store can't pile up memory. */
const MAX_PENDING_MESSAGES = 10

/**
 * Upstash Redis when its credentials are set (on Render); otherwise memory, for local
 * development. Unusable credentials fall back to memory, so the relay still starts.
 */
function createStore(): KeyValueStore {
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (url && token) {
    try {
      const upstash = new UpstashStore(url, token)
      console.log('Storage: Upstash Redis')
      return upstash
    } catch (error) {
      console.error(
        'Storage: Upstash settings rejected, using memory instead:',
        error instanceof Error ? error.message : 'unknown error',
      )
      return new MemoryStore()
    }
  }
  console.warn('Storage: in memory (no Upstash credentials set; everything is lost on restart)')
  return new MemoryStore()
}

const store = createStore()
const access = new RoomAccess(store)

/** Writes and reads one key. Runs after the relay is listening, has a deadline, and never throws. */
async function checkStorage(): Promise<void> {
  try {
    // A key per run, so two relays starting at once can't read each other's value.
    const key = `glyphchat:startup:${randomUUID()}`
    const stamp = new Date().toISOString()
    await store.set(key, stamp, 300)
    const ok = (await store.get(key)) === stamp
    console.log(ok ? 'Storage check: OK' : 'Storage check: value did not match')
  } catch (error) {
    console.error('Storage check failed:', error instanceof Error ? error.message : 'unknown error')
  }
}

const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/plain' })
  response.end('glyphchat relay is running')
})

const wss = new WebSocketServer({ server, maxPayload: MAX_PAYLOAD_BYTES })

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState !== socket.OPEN) return
  if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
    // This recipient has stopped reading; drop it before its queue eats the server's memory.
    socket.terminate()
    return
  }
  socket.send(JSON.stringify(message))
}

/** Tells everyone in a chat that has ended, and disconnects them. */
function endRoom(roomId: string): void {
  // Joins still waiting for storage may have been approved just before the end.
  rooms.cancelReservations(roomId)
  for (const member of rooms.members(roomId)) {
    send(member, { type: 'refused', reason: 'no-room' })
    member.close(1008, 'Chat ended')
  }
}

function broadcastPresence(roomId: string): void {
  const count = rooms.size(roomId)
  for (const member of rooms.members(roomId)) send(member, { type: 'presence', count })
}

const heartbeat = new Heartbeat<WebSocket>()

wss.on('connection', (socket, request) => {
  // Without this listener, one bad frame (for example an oversized message) would crash
  // the whole server. ws closes the socket itself, and the 'close' handler cleans up.
  socket.on('error', () => {})
  heartbeat.markAlive(socket)
  socket.on('pong', () => heartbeat.markAlive(socket))

  const origin = request.headers.origin ?? ''
  if (!ALLOWED_ORIGINS.has(origin)) {
    socket.close(1008, 'Origin not allowed')
    return
  }

  const roomId = roomIdFromUrl(request.url)
  if (!isValidRoomId(roomId)) {
    socket.close(1008, 'Invalid room')
    return
  }

  // Until this connection has joined (with its seat, an invite, or by creating the room),
  // a join is the only thing it may send.
  let joined = false
  let joining = false
  const joinTimer = setTimeout(() => {
    if (!joined) socket.close(1008, 'Join timed out')
  }, JOIN_TIMEOUT_MS)

  function refuse(reason: RefusalReason): void {
    send(socket, { type: 'refused', reason })
    socket.close(1008, 'Refused')
  }

  async function join(joinRequest: JoinRequest): Promise<void> {
    // Hold a place while storage is checked, so two joins can't both take the last one.
    const reservation = rooms.reserve(roomId)
    if (!reservation) return refuse('full')
    let outcome: JoinResult
    try {
      outcome = await access.join(roomId, joinRequest)
    } finally {
      rooms.release(reservation)
    }
    // If the connection dropped meanwhile, its seat is already stored: the reconnect gets in with it.
    if (socket.readyState !== socket.OPEN) return
    if (!outcome.ok) return refuse(outcome.reason)
    if (reservation.cancelled) return refuse('no-room')
    if (!rooms.join(roomId, socket)) return refuse('full')
    joined = true
    seats.set(socket, joinRequest.seat)
    clearTimeout(joinTimer)
    send(socket, { type: 'joined' })
    broadcastPresence(roomId)
    // Read after joining: messages are saved before they're relayed, so each one is in this
    // list or arrives live. Some may do both; the app matches them by id.
    const messages = await access.history(roomId, joinRequest.seat)
    if (messages === null) send(socket, { type: 'history-failed' })
    // Sent even when empty, so the app knows where "before you opened the page" ends.
    else send(socket, { type: 'history', messages })
  }

  const allow = createRateLimiter(RATE_LIMIT, RATE_WINDOW_MS)
  // This sender's messages, one at a time, so they stay in order while the chat is checked.
  let relaying: Promise<void> = Promise.resolve()
  let pending = 0

  socket.on('message', (data, isBinary) => {
    if (isBinary) {
      send(socket, { type: 'error', error: 'Text messages only.' })
      return
    }
    if (!allow(Date.now())) {
      send(socket, { type: 'error', error: 'Slow down a little.' })
      return
    }
    const result = parseClientMessage(data.toString())
    if (!result.ok) {
      send(socket, { type: 'error', error: result.error })
      return
    }
    const message = result.message

    if (message.type === 'join') {
      if (joined || joining) return
      joining = true
      void join(message).finally(() => {
        joining = false
      })
      return
    }
    if (!joined) {
      send(socket, { type: 'error', error: 'Join the chat first.' })
      return
    }

    if (message.type === 'invite') {
      const { token } = message
      // Confirmed only once it's saved, so the link is never shown before it works.
      void access.addInvite(roomId, token).then((result) => {
        if (result === 'added') send(socket, { type: 'invited', token })
        // The chat ended while this tab stayed connected: tell everyone, as a new message would.
        else if (result === 'ended') endRoom(roomId)
        else send(socket, { type: 'error', error: "That invite couldn't be made. Try again." })
      })
      return
    }

    if (pending >= MAX_PENDING_MESSAGES) {
      send(socket, { type: 'error', error: 'Slow down a little.' })
      return
    }
    pending += 1
    relaying = relaying
      .then(async () => {
        if (message.type === 'end') {
          // In the same queue as messages, so anything this person sent first still arrives.
          if (await access.end(roomId)) endRoom(roomId)
          else send(socket, { type: 'error', error: "The chat couldn't be ended. Try again." })
          return
        }
        const { text } = message
        const seat = seats.get(socket) ?? ''
        const saved = { id: message.id ?? randomUUID(), text, sentAt: new Date().toISOString() }
        // Saved before it's relayed. Also finds out whether the chat has already ended.
        const state = await access.saveMessage(roomId, seat, saved)
        if (state === 'ended') return endRoom(roomId)
        // 'unknown' means storage didn't answer: deliver anyway rather than silently drop the message.
        for (const peer of rooms.others(roomId, socket)) {
          send(peer, { type: 'message', ...saved, mine: seats.get(peer) === seat })
        }
      })
      // One failure must never stop this sender's later messages.
      .catch(() => {})
      .finally(() => {
        pending -= 1
      })
  })

  socket.on('close', () => {
    clearTimeout(joinTimer)
    if (!joined) return
    rooms.leave(roomId, socket)
    broadcastPresence(roomId)
  })
})

const beatTimer = setInterval(() => {
  const open = [...wss.clients].filter((socket) => socket.readyState === socket.OPEN)
  const { drop, ping } = heartbeat.beat(open)
  // No answer to the last ping: a ghost. terminate() fires 'close', which updates the count.
  for (const socket of drop) socket.terminate()
  for (const socket of ping) socket.ping()
}, HEARTBEAT_MS)

wss.on('close', () => clearInterval(beatTimer))

server.listen(PORT, () => {
  console.log(`glyphchat relay listening on port ${PORT}`)
  // After listening, so a slow or broken store never stops chat from working.
  void checkStorage()
})