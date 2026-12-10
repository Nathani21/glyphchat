import '@fontsource/space-grotesk/400.css'
import '@fontsource/space-grotesk/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/fredoka/500.css'
import '@fontsource/fredoka/600.css'
import '@fontsource/vt323/400.css'
import './style.css'
import { isBigEmoji, prepareMessage, type Message } from './messages'
import { EMOJI_GROUPS, insertEmoji } from './picker'
import { parseServerMessage, reconnectDelay } from './protocol'
import { generateRoomId, roomFromHash } from './room'
import {
  STORAGE_KEY,
  THEME_COLORS,
  THEME_LABELS,
  nextTheme,
  parseTheme,
  resolveTheme,
  type Theme,
} from './theme'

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
const themeButton = getElement<HTMLButtonElement>('theme')
const themeColor = getElement<HTMLMetaElement>('theme-color')
const picker = getElement<HTMLDivElement>('picker')
const pickerToggle = getElement<HTMLButtonElement>('picker-toggle')

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

/* Theme */

function readSavedTheme(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Storage is blocked: the theme still changes, it just isn't remembered.
  }
}

const darkQuery = matchMedia('(prefers-color-scheme: dark)')
const savedTheme = readSavedTheme()
let theme = resolveTheme(savedTheme, darkQuery.matches)
// True once the visitor has picked a theme in this visit, even if saving it failed.
let hasChosenTheme = parseTheme(savedTheme) !== null

function applyTheme(next: Theme): void {
  theme = next
  document.documentElement.dataset.theme = next
  themeColor.content = THEME_COLORS[next]
  themeButton.textContent = `◐ ${THEME_LABELS[next]}`
  themeButton.setAttribute('aria-label', `Change theme (current: ${THEME_LABELS[next]})`)
}

applyTheme(theme)

themeButton.addEventListener('click', () => {
  const next = nextTheme(theme)
  hasChosenTheme = true
  saveTheme(next)
  applyTheme(next)
})

// Until someone picks a theme, follow the system's light/dark setting live.
darkQuery.addEventListener('change', (event) => {
  if (!hasChosenTheme) applyTheme(resolveTheme(null, event.matches))
})

/* Room */

/** A random number from 0 up to 1 from the browser's secure generator, so room links can't be guessed. */
function secureRandom(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32
}

/** The room in the link, or a new one (written into the address bar so it can be shared). */
function currentRoom(): string {
  const existing = roomFromHash(location.hash)
  if (existing) return existing
  const created = generateRoomId(secureRandom)
  history.replaceState(null, '', `#room=${created}`)
  return created
}

const roomId = currentRoom()
// Opening a different invite link in this tab switches rooms.
window.addEventListener('hashchange', () => location.reload())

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

function addMessage(message: Message, mine: boolean): void {
  const item = document.createElement('li')
  // The arrival animation is fixed when the message is added, so switching
  // themes later restyles old messages without replaying their animation.
  item.className = `message ${mine ? 'mine' : 'theirs'} arrive-${theme}${isBigEmoji(message.text) ? ' big' : ''}`

  const text = document.createElement('span')
  text.className = 'message-text'
  text.textContent = message.text

  const time = document.createElement('time')
  time.className = 'message-time'
  time.dateTime = message.sentAt.toISOString()
  time.textContent = timeFormat.format(message.sentAt)

  item.append(text, time)
  list.append(item)
  empty.hidden = true
  item.scrollIntoView({ block: 'end' })
}

let socket: WebSocket | null = null
let attempt = 0

function connect(): void {
  setStatus(attempt === 0 ? 'Searching for signal…' : 'Reconnecting…', 'connecting')
  const ws = new WebSocket(`${RELAY_URL}/?room=${roomId}`)
  socket = ws

  ws.addEventListener('open', () => {
    attempt = 0
  })

  ws.addEventListener('message', (event) => {
    if (typeof event.data !== 'string') return
    const message = parseServerMessage(event.data)
    if (!message) return
    if (message.type === 'message') {
      addMessage(message, false)
    } else if (message.type === 'presence') {
      setStatus(message.count === 1 ? 'Signal · only you' : `Signal · ${message.count} connected`, 'online')
    } else {
      showError(message.error)
    }
  })

  ws.addEventListener('close', () => {
    socket = null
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
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    showError('Not connected yet. Try again in a moment.')
    return
  }
  socket.send(JSON.stringify({ type: 'send', text: result.message.text }))
  clearError()
  addMessage(result.message, true)
  input.value = ''
  setPickerOpen(false)
})

input.addEventListener('input', clearError)

share.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href)
    share.textContent = 'Link copied!'
  } catch {
    share.textContent = 'Copy the address bar instead'
  }
  window.setTimeout(() => {
    share.textContent = 'Copy invite link'
  }, 2000)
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