import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { MemoryStore, type KeyValueStore } from './store.ts'
import { UpstashStore } from './upstash.ts'
import {
  HEARTBEAT_MS,
  Heartbeat,
  MAX_BUFFERED_BYTES,
  MAX_PAYLOAD_BYTES,
  RATE_LIMIT,
  RATE_WINDOW_MS,
  RoomRegistry,
  createRateLimiter,
  isValidRoomId,
  parseClientMessage,
  roomIdFromUrl,
  type ServerMessage,
} from './rooms.ts'

const PORT = Number(process.env.PORT ?? 8080)
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173').split(',').map((origin) => origin.trim()),
)

const rooms = new RoomRegistry<WebSocket>()

/** Upstash Redis when its credentials are set (on Render); otherwise memory, for local development. */
function createStore(): KeyValueStore {
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (url && token) {
    console.log('Storage: Upstash Redis')
    return new UpstashStore(url, token)
  }
  console.warn('Storage: in memory (no Upstash credentials set; everything is lost on restart)')
  return new MemoryStore()
}

const store = createStore()

// Startup check: write and read one key. Logs the result and never crashes the relay.
try {
  const stamp = new Date().toISOString()
  await store.set('glyphchat:startup', stamp, 3600)
  console.log((await store.get('glyphchat:startup')) === stamp ? 'Storage check: OK' : 'Storage check: value did not match')
} catch (error) {
  console.error('Storage check failed:', error instanceof Error ? error.message : 'unknown error')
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
  if (!rooms.join(roomId, socket)) {
    socket.close(1013, 'Room is full')
    return
  }
  broadcastPresence(roomId)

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
    const message: ServerMessage = {
      type: 'message',
      id: randomUUID(),
      text: result.text,
      sentAt: new Date().toISOString(),
    }
    for (const peer of rooms.others(roomId, socket)) send(peer, message)
  })

  socket.on('close', () => {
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
})