import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { RoomAccess, type JoinRequest } from './access.ts'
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
const access = new RoomAccess(store, () => randomBytes(16).toString('base64url'))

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
    // Checked before using up an invite, so a full room doesn't waste one.
    if (rooms.isFull(roomId)) return refuse('full')
    const outcome = await access.join(roomId, joinRequest)
    if (socket.readyState !== socket.OPEN) return
    if (!outcome.ok) return refuse(outcome.reason)
    if (!rooms.join(roomId, socket)) return refuse('full')
    joined = true
    clearTimeout(joinTimer)
    send(socket, { type: 'joined', seat: outcome.seat })
    broadcastPresence(roomId)
  }

  const allow = createRateLimiter(RATE_LIMIT, RATE_WINDOW_MS)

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
      void access.addInvite(roomId, message.token).then((added) => {
        if (!added) send(socket, { type: 'error', error: "That invite couldn't be saved. Copy a new one." })
      })
      return
    }

    const outgoing: ServerMessage = {
      type: 'message',
      id: randomUUID(),
      text: message.text,
      sentAt: new Date().toISOString(),
    }
    for (const peer of rooms.others(roomId, socket)) send(peer, outgoing)
    // Every message keeps the chat open for another week.
    void access.touch(roomId)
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