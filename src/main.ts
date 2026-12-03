import './style.css'
import { prepareMessage } from './messages'

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing #${id}`)
  return element as T
}

const form = getElement<HTMLFormElement>('composer')
const input = getElement<HTMLInputElement>('input')
const list = getElement<HTMLUListElement>('messages')
const empty = getElement<HTMLParagraphElement>('empty')
const error = getElement<HTMLParagraphElement>('error')

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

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

form.addEventListener('submit', (event) => {
  event.preventDefault()
  const result = prepareMessage(input.value, crypto.randomUUID(), new Date())
  if (!result.ok) {
    showError(result.error)
    return
  }
  clearError()

  const item = document.createElement('li')
  item.className = 'message'

  const text = document.createElement('span')
  text.className = 'message-text'
  text.textContent = result.message.text

  const time = document.createElement('time')
  time.className = 'message-time'
  time.dateTime = result.message.sentAt.toISOString()
  time.textContent = timeFormat.format(result.message.sentAt)

  item.append(text, time)
  list.append(item)
  empty.hidden = true
  input.value = ''
  item.scrollIntoView({ block: 'end' })
})

input.addEventListener('input', clearError)