import '@fontsource/vt323/400.css'
import './style.css'
import { decryptText, deriveRoomId, encodeKey, encryptText, generateKeyBytes, importKey } from './cipher'
import { mergeOrder } from './history'
import { checkMessageText, isBigEmoji, prepareMessage, type Message } from './messages'
import { EMOJI_GROUPS, insertEmoji } from './picker'
import { parseServerMessage, reconnectDelay, type EncryptedMessage, type RefusalReason } from './protocol'
import { TOKEN_PATTERN, inviteFromHash, inviteLink, keyFromHash, makeToken } from './room'
import { alertText, pageTitle } from './unread'

const RELAY_URL: string = import.meta.env.VITE_RELAY_URL || 'ws://localhost:8080'

type ConnectionState = 'connecting' | 'online' | 'offline'

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing #${id}`)
  return element as T
}

const form = getElement<HTMLFormElement>('composer')
const input = getElement<HTMLInputElement>('input')
const list = getElement<HTMLUListElement>('messages')
const empty = getElement<HTMLDivElement>('empty')
const error = getElement<HTMLParagraphElement>('error')
const status = getElement<HTMLParagraphElement>('status')
const share = getElement<HTMLButtonElement>('share')
const end = getElement<HTMLButtonElement>('end')
const alerts = getElement<HTMLButtonElement>('alerts')
const picker = getElement<HTMLDivElement>('picker')
const pickerToggle = getElement<HTMLButtonElement>('picker-toggle')
const invitePanel = getElement<HTMLDivElement>('invite-panel')
const inviteField = getElement<HTMLInputElement>('invite-link')
const inviteCopy = getElement<HTMLButtonElement>('invite-copy')
const inviteDone = getElement<HTMLButtonElement>('invite-done')

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Just the time for today's messages; the date too for older ones. */
function formatTime(sentAt: Date): string {
  const today = sentAt.toDateString() === new Date().toDateString()
  return (today ? timeFormat : dayFormat).format(sentAt)
}

/* Room, key and seat */

// Opening a different link in this tab switches chats. Registered before any await,
// so a link change during startup can't be missed.
window.addEventListener('hashchange', () => location.reload())

/** The room from the link, or a brand-new one (its key written into the address bar). */
function openRoom(): { bytes: Uint8Array<ArrayBuffer>; created: boolean } {
  const existing = keyFromHash(location.hash)
  if (existing) return { bytes: existing, created: false }
  const bytes = generateKeyBytes()
  history.replaceState(null, '', `#k=${encodeKey(bytes)}`)
  return { bytes, created: true }
}

const room = openRoom()
const keyText = encodeKey(room.bytes)
// A one-time invite from the link: used on the first join, then removed from the address bar.
let invite = inviteFromHash(location.hash)
// The relay only ever sees this id (a hash of the key) and encrypted text, never the key.
const roomId = await deriveRoomId(room.bytes)
const roomKey = await importKey(room.bytes)

const SEAT_STORAGE_KEY = `glyphchat-seat:${roomId}`

/** This device's seat in this chat, if it has one. Saved data is untrusted, so it's checked. */
function readSeat(): string | null {
  try {
    const saved = localStorage.getItem(SEAT_STORAGE_KEY)
    return saved !== null && TOKEN_PATTERN.test(saved) ? saved : null
  } catch {
    return null
  }
}

function saveSeat(value: string): void {
  try {
    localStorage.setItem(SEAT_STORAGE_KEY, value)
  } catch {
    // Storage blocked: the seat still works until this tab closes.
  }
}

// This device's seat token: made once and saved *before* joining, so if an answer gets
// lost, the retry uses the same seat and finds it already there.
const seat = readSeat() ?? makeToken()
saveSeat(seat)

/** Leaves this chat in this tab and starts a brand-new one. */
function startNewChat(): void {
  history.replaceState(null, '', location.pathname)
  location.reload()
}

const REFUSALS: Record<Exclude<RefusalReason, 'unavailable'>, string> = {
  'invite-used': 'This invite was already used. Ask for a new one.',
  'no-room': 'This chat has ended.',
  'not-invited': 'You need an invite to join this chat.',
  full: 'This chat is full.',
}

/* Chat */

function setStatus(text: string, state: ConnectionState): void {
  status.textContent = text
  status.dataset.state = state
}

function showError(message: string): void {
  error.textContent = message
  error.hidden = false
  input.setAttribute('aria-invalid', 'true')
}

function clearError(): void {
  error.textContent = ''
  error.hidden = true
  input.removeAttribute('aria-invalid')
}

// Every message on screen, by id, so one that's both saved and delivered live shows once.
const shown = new Map<string, HTMLLIElement>()

/** Builds a message's element and remembers it, without putting it on the page. */
function createMessage(message: Message, mine: boolean): HTMLLIElement {
  const item = document.createElement('li')
  item.className = `message ${mine ? 'mine' : 'theirs'}${isBigEmoji(message.text) ? ' big' : ''}`
  item.dataset.id = message.id

  const text = document.createElement('span')
  text.className = 'message-text'
  text.textContent = message.text

  const time = document.createElement('time')
  time.className = 'message-time'
  time.dateTime = message.sentAt.toISOString()
  time.textContent = formatTime(message.sentAt)

  item.append(text, time)
  shown.set(message.id, item)
  return item
}

/** Adds a new message at the bottom. */
function addMessage(message: Message, mine: boolean): HTMLLIElement {
  const item = createMessage(message, mine)
  item.classList.add('arrive')
  list.append(item)
  empty.hidden = true
  item.scrollIntoView({ block: 'end' })
  return item
}

/** Marks one of your messages as not sent, so it never looks delivered when it wasn't. */
function markFailed(item: HTMLLIElement): void {
  item.classList.add('failed')
  const time = item.querySelector('.message-time')
  if (time) time.textContent = 'Not sent'
  showError("That message wasn't sent: the connection dropped. Send it again.")
}

/* Unread count and alerts */

const ALERTS_STORAGE_KEY = 'glyphchat-alerts'

let unread = 0
let alertsOn = false
let lastAlert: Notification | null = null

/** True when you're in another tab, window or app. */
function isAway(): boolean {
  return document.hidden || !document.hasFocus()
}

/** Shows a desktop notification. False if this browser can't do that from a page (Chrome on Android). */
function showAlert(body: string): boolean {
  try {
    lastAlert?.close()
    // The tag makes several tabs of one chat share a single alert.
    const alert = new Notification('glyphchat', { body, tag: `glyphchat-${roomId}`, icon: '/favicon.svg' })
    alert.addEventListener('click', () => {
      window.focus()
      alert.close()
    })
    lastAlert = alert
    return true
  } catch {
    return false
  }
}

function countUnread(added: number): void {
  if (added === 0 || !isAway()) return
  unread += added
  document.title = pageTitle(unread)
  if (alertsOn && Notification.permission === 'granted') showAlert(alertText(unread))
}

function markRead(): void {
  if (unread === 0 || isAway()) return
  unread = 0
  document.title = pageTitle(0)
  lastAlert?.close()
  lastAlert = null
}

window.addEventListener('focus', markRead)
document.addEventListener('visibilitychange', markRead)

function setAlerts(on: boolean): void {
  alertsOn = on
  alerts.textContent = on ? 'Alerts on' : 'Alerts off'
  alerts.setAttribute('aria-pressed', String(on))
}

function saveAlerts(on: boolean): void {
  setAlerts(on)
  try {
    localStorage.setItem(ALERTS_STORAGE_KEY, on ? 'on' : 'off')
  } catch {
    // Storage blocked: the choice lasts until this tab closes.
  }
}

function readAlerts(): boolean {
  try {
    return localStorage.getItem(ALERTS_STORAGE_KEY) === 'on'
  } catch {
    return false
  }
}

// Some browsers (Safari on iPhone) have no notifications for ordinary pages: no button then.
if ('Notification' in window) {
  alerts.hidden = false
  setAlerts(readAlerts() && Notification.permission === 'granted')
}

alerts.addEventListener('click', async () => {
  if (alertsOn) {
    saveAlerts(false)
    return
  }
  // Browsers only allow asking after a click, and only the person can undo a "Block".
  if ((await Notification.requestPermission()) !== 'granted') {
    showError("Alerts are blocked. Allow notifications for this site in your browser's settings.")
    return
  }
  if (!showAlert('Alerts are on')) {
    alerts.hidden = true
    showError("This browser can't show alerts from a web page.")
    return
  }
  clearError()
  saveAlerts(true)
})

// Encrypting and decrypting are asynchronous. These queues keep messages in order:
// incoming ones are shown in the order they arrived, outgoing ones leave in the order sent.
let incoming: Promise<void> = Promise.resolve()
let outgoing: Promise<void> = Promise.resolve()

/** Decrypts one message and checks it follows the rules. null means drop it. */
async function open({ id, envelope, sentAt }: EncryptedMessage): Promise<Message | null> {
  const decrypted = await decryptText(roomKey, envelope)
  if (!decrypted.ok) return null // Not readable with this room's key.
  const check = checkMessageText(decrypted.text)
  if (!check.ok) return null // Someone bypassed their app's rules.
  return { id, text: check.text, sentAt }
}

async function receive(encrypted: EncryptedMessage): Promise<void> {
  const message = await open(encrypted)
  if (!message || shown.has(message.id)) return
  addMessage(message, encrypted.mine)
  if (!encrypted.mine) countUnread(1)
}

/** Adds saved messages that aren't on screen yet, each in its place. */
async function receiveHistory(saved: EncryptedMessage[], isNews: boolean): Promise<void> {
  const opened = await Promise.all(saved.map(async (entry) => ({ message: await open(entry), mine: entry.mine })))
  const before = [...list.querySelectorAll<HTMLLIElement>('.message')].map((item) => item.dataset.id ?? '')
  const ids: string[] = []
  let added = false
  let missed = 0
  for (const { message, mine } of opened) {
    if (!message) continue
    ids.push(message.id)
    if (shown.has(message.id)) continue
    createMessage(message, mine)
    added = true
    if (!mine) missed += 1
  }
  if (!added) return
  const order = mergeOrder(before, ids, shownAtJoin)
  order.forEach((id, index) => {
    const item = shown.get(id)
    // Only moves what's out of place, so messages already on screen don't blink again.
    if (item && list.children[index] !== item) list.insertBefore(item, list.children[index] ?? null)
  })
  empty.hidden = true
  list.lastElementChild?.scrollIntoView({ block: 'end' })
  if (isNews) countUnread(missed)
}

let socket: WebSocket | null = null
let joined = false
// How many messages were on screen when this connection joined; later ones are newer than any saved before.
let shownAtJoin = 0
// Set by the first saved messages to arrive: those are the past, and only later ones are news.
let historyLoaded = false
// Set when the relay turns us away for good (used invite, ended chat, …): no more reconnecting.
let stopped = false
let attempt = 0

function connect(): void {
  joined = false
  setStatus(attempt === 0 ? 'Searching for signal…' : 'Reconnecting…', 'connecting')
  const ws = new WebSocket(`${RELAY_URL}/?room=${roomId}`)
  socket = ws

  ws.addEventListener('open', () => {
    attempt = 0
    // Prove we belong here: our seat, a one-time invite, or creating the chat we just made.
    ws.send(JSON.stringify({ type: 'join', seat, invite, create: room.created }))
  })

  ws.addEventListener('message', (event) => {
    if (typeof event.data !== 'string') return
    const message = parseServerMessage(event.data)
    if (!message) return
    if (message.type === 'message') {
      incoming = incoming.then(() => receive(message))
    } else if (message.type === 'history') {
      const isNews = historyLoaded
      historyLoaded = true
      incoming = incoming.then(() => receiveHistory(message.messages, isNews))
    } else if (message.type === 'history-failed') {
      // Unlike 'error', this isn't about an invite or ending the chat, so those carry on.
      showError("Earlier messages couldn't be loaded. Refresh to try again.")
    } else if (message.type === 'invited') {
      if (message.token === pendingInvite) showInvite(message.token)
    } else if (message.type === 'joined') {
      joined = true
      shownAtJoin = list.children.length
      if (invite !== null) {
        // The invite is used up: take it out of the address bar so it isn't passed on.
        invite = null
        history.replaceState(null, '', `#k=${keyText}`)
      }
    } else if (message.type === 'refused') {
      // "unavailable" means the relay's storage had a hiccup: the reconnect will try again.
      if (message.reason === 'unavailable') return
      stopped = true
      setStatus(REFUSALS[message.reason], 'offline')
      share.textContent = 'Start a new chat'
      share.disabled = false
      pendingInvite = null
      invitePanel.hidden = true
      resetEnd()
      end.hidden = true
      alerts.hidden = true
    } else if (message.type === 'presence') {
      setStatus(message.count === 1 ? 'Signal · only you' : `Signal · ${message.count} connected`, 'online')
    } else {
      showError(message.error)
      resetShare()
      resetEnd()
    }
  })

  ws.addEventListener('close', () => {
    socket = null
    joined = false
    if (stopped) return
    setStatus('Signal lost · retrying', 'offline')
    window.setTimeout(connect, reconnectDelay(attempt))
    attempt += 1
  })
}

connect()

form.addEventListener('submit', (event) => {
  event.preventDefault()
  const result = prepareMessage(input.value, crypto.randomUUID(), new Date())
  if (!result.ok) {
    showError(result.error)
    return
  }
  const ws = socket
  if (!ws || ws.readyState !== WebSocket.OPEN || !joined) {
    showError('Not connected yet. Try again in a moment.')
    return
  }
  clearError()
  const item = addMessage(result.message, true)
  input.value = ''
  setPickerOpen(false)

  const { id, text } = result.message
  outgoing = outgoing
    .then(async () => {
      const envelope = await encryptText(roomKey, text)
      // Checked right before sending, in the same step: the connection may have
      // dropped while this (or an earlier message) was being encrypted.
      if (ws.readyState !== WebSocket.OPEN) {
        markFailed(item)
        return
      }
      ws.send(JSON.stringify({ type: 'send', id, text: envelope }))
    })
    .catch(() => markFailed(item))
})

input.addEventListener('input', clearError)

// The invite we've asked the relay to save, waiting for its confirmation.
let pendingInvite: string | null = null

function resetShare(): void {
  pendingInvite = null
  share.disabled = false
  share.textContent = stopped ? 'Start a new chat' : 'New invite'
}

/** Shows a saved invite in a box the person can copy from, even if the clipboard is blocked. */
function showInvite(token: string): void {
  inviteField.value = inviteLink(`${location.origin}${location.pathname}`, keyText, token)
  invitePanel.hidden = false
  inviteCopy.textContent = 'Copy'
  clearError()
  resetShare()
  inviteField.focus()
  inviteField.select()
}

share.addEventListener('click', () => {
  if (stopped) {
    startNewChat()
    return
  }
  const ws = socket
  if (!ws || ws.readyState !== WebSocket.OPEN || !joined) {
    showError('Wait for the signal, then make an invite.')
    return
  }
  // A new one-person invite. The link is shown only after the relay confirms it's saved.
  const token = makeToken()
  pendingInvite = token
  share.disabled = true
  share.textContent = 'Making invite…'
  ws.send(JSON.stringify({ type: 'invite', token }))
  window.setTimeout(() => {
    if (pendingInvite === token) {
      showError("The invite wasn't confirmed. Try again.")
      resetShare()
    }
  }, 5000)
})

inviteCopy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteField.value)
    inviteCopy.textContent = 'Copied!'
  } catch {
    // Clipboard blocked: the link is selected, ready to copy by hand.
    inviteField.focus()
    inviteField.select()
    inviteCopy.textContent = 'Select & copy'
  }
})

inviteDone.addEventListener('click', () => {
  invitePanel.hidden = true
  inviteField.value = ''
})

// Ending can't be undone, so the first click only asks; a second click within 5 seconds ends it.
let endTimer: number | undefined
let askedAt = 0

function resetEnd(): void {
  window.clearTimeout(endTimer)
  end.dataset.confirm = 'false'
  end.disabled = false
  end.textContent = 'End chat'
}

end.addEventListener('click', () => {
  const ws = socket
  if (!ws || ws.readyState !== WebSocket.OPEN || !joined) {
    resetEnd()
    showError('Wait for the signal, then end the chat.')
    return
  }
  if (end.dataset.confirm !== 'true') {
    askedAt = performance.now()
    end.dataset.confirm = 'true'
    // As wide as "End chat", so the buttons don't move under a finger between the two taps.
    end.textContent = 'End all?'
    endTimer = window.setTimeout(resetEnd, 5000)
    return
  }
  const waited = performance.now() - askedAt
  // The second half of a double-click isn't a decision.
  if (waited < 600) return
  // If the page froze, this click can run before the timer that should have reset the button.
  if (waited >= 5000) {
    resetEnd()
    return
  }
  window.clearTimeout(endTimer)
  end.disabled = true
  end.textContent = 'Ending…'
  // After any message still being encrypted, so a last message sent just before still arrives.
  outgoing = outgoing.then(() => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'end' }))
  })
  // When it works, the relay answers everyone, us included, with "This chat has ended."
  endTimer = window.setTimeout(() => {
    resetEnd()
    showError("Ending the chat wasn't confirmed. Try again.")
  }, 8000)
})

/* Emoji picker */

function buildPicker(): void {
  for (const group of EMOJI_GROUPS) {
    const section = document.createElement('section')
    section.className = 'picker-group'

    const heading = document.createElement('p')
    heading.className = 'picker-heading'
    heading.textContent = group.name

    const grid = document.createElement('div')
    grid.className = 'picker-grid'

    for (const { char, name } of group.emoji) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'picker-emoji'
      button.textContent = char
      button.title = name
      button.setAttribute('aria-label', name)
      button.addEventListener('click', () => {
        // The input keeps its cursor position even when it doesn't have focus,
        // so picking several emoji in a row inserts them in order. Not focusing
        // the input stops the phone keyboard from popping up over the picker.
        const { value, caret } = insertEmoji(input.value, input.selectionStart, input.selectionEnd, char)
        input.value = value
        input.setSelectionRange(caret, caret)
        clearError()
      })
      grid.append(button)
    }

    section.append(heading, grid)
    picker.append(section)
  }
}

function setPickerOpen(open: boolean): void {
  picker.hidden = !open
  pickerToggle.setAttribute('aria-expanded', String(open))
  pickerToggle.setAttribute('aria-label', open ? 'Close emoji picker' : 'Open emoji picker')
}

buildPicker()

// hidden can also be 'until-found' in newer HTML; anything but false counts as closed.
pickerToggle.addEventListener('click', () => setPickerOpen(picker.hidden !== false))

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !picker.hidden) {
    setPickerOpen(false)
    pickerToggle.focus()
  }
})

// Clicking anywhere outside the picker (and its button) closes it.
document.addEventListener('click', (event) => {
  if (picker.hidden) return
  const target = event.target
  if (target instanceof Node && !picker.contains(target) && !pickerToggle.contains(target)) {
    setPickerOpen(false)
  }
})