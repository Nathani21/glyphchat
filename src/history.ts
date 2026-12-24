/**
 * Works out the order to show messages in when saved ones arrive from the relay.
 * `shown` is what's on screen now, `saved` is the relay's list, oldest first (both are ids).
 * Messages already on screen keep their order. Each missing one goes right after the saved
 * message before it, or in front of the first saved message that's already on screen.
 */
export function mergeOrder(shown: readonly string[], saved: readonly string[]): string[] {
  const order = [...shown]
  const known = new Set(shown)
  // Missing messages from before the first one we recognise.
  const earlier: string[] = []
  let last = -1

  for (const id of new Set(saved)) {
    if (known.has(id)) {
      let index = order.indexOf(id)
      if (last === -1) {
        order.splice(index, 0, ...earlier)
        index += earlier.length
      }
      last = Math.max(last, index)
    } else if (last === -1) {
      earlier.push(id)
    } else {
      last += 1
      order.splice(last, 0, id)
    }
  }
  // Nothing in common: everything saved is newer than what's on screen.
  if (last === -1) order.push(...earlier)
  return order
}
