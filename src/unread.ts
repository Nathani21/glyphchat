/** The tab's title: how many messages arrived while you were away, then the app's name. */
export function pageTitle(unread: number): string {
  if (unread <= 0) return 'glyphchat'
  return `(${unread > 99 ? '99+' : unread}) glyphchat`
}

/** What an alert says. It never shows the emoji themselves, since anyone near the screen can read it. */
export function alertText(unread: number): string {
  return unread === 1 ? 'New message' : `${unread} new messages`
}
