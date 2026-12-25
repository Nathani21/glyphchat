import { describe, expect, it } from 'vitest'
import { alertText, pageTitle } from './unread'

describe('pageTitle', () => {
  it.each([
    { unread: 0, expected: 'glyphchat' },
    { unread: 1, expected: '(1) glyphchat' },
    { unread: 99, expected: '(99) glyphchat' },
    { unread: 100, expected: '(99+) glyphchat' },
  ])('shows $unread unread as $expected', ({ unread, expected }) => {
    expect(pageTitle(unread)).toBe(expected)
  })
})

describe('alertText', () => {
  it.each([
    { unread: 1, expected: 'New message' },
    { unread: 2, expected: '2 new messages' },
  ])('describes $unread unread as $expected', ({ unread, expected }) => {
    expect(alertText(unread)).toBe(expected)
  })
})
