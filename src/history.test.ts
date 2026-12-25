import { describe, expect, it } from 'vitest'
import { mergeOrder } from './history'

describe('mergeOrder', () => {
  it.each([
    { label: 'fills an empty screen', shown: [], saved: ['a', 'b'], expected: ['a', 'b'] },
    { label: 'changes nothing when nothing is saved', shown: ['a', 'b'], saved: [], expected: ['a', 'b'] },
    { label: 'changes nothing when everything is on screen', shown: ['a', 'b'], saved: ['a', 'b'], expected: ['a', 'b'] },
    { label: 'adds what was missed at the end', shown: ['a', 'b'], saved: ['a', 'b', 'c', 'd'], expected: ['a', 'b', 'c', 'd'] },
    { label: 'puts older messages before a new one', shown: ['c'], saved: ['a', 'b', 'c'], expected: ['a', 'b', 'c'] },
    { label: 'fills a gap in the middle', shown: ['a', 'd'], saved: ['a', 'b', 'c', 'd'], expected: ['a', 'b', 'c', 'd'] },
    { label: 'keeps an unsent message after what came before it', shown: ['a', 'failed'], saved: ['a', 'b'], expected: ['a', 'b', 'failed'] },
    { label: 'keeps messages too old to be saved', shown: ['old', 'a'], saved: ['a', 'b'], expected: ['old', 'a', 'b'] },
    { label: 'adds after older messages when nothing matches', shown: ['old'], saved: ['x', 'y'], expected: ['old', 'x', 'y'] },
    { label: 'ignores repeated ids', shown: ['a'], saved: ['a', 'b', 'b', 'a'], expected: ['a', 'b'] },
    { label: 'loses nothing when the orders disagree', shown: ['b', 'a'], saved: ['a', 'b', 'c'], expected: ['b', 'a', 'c'] },
  ])('$label', ({ shown, saved, expected }) => {
    expect(mergeOrder(shown, saved, shown.length)).toEqual(expected)
  })

  it('puts saved messages before one sent while they were loading', () => {
    expect(mergeOrder(['new'], ['a', 'b'], 0)).toEqual(['a', 'b', 'new'])
  })

  it('puts saved messages between old ones and one sent while they were loading', () => {
    expect(mergeOrder(['old', 'new'], ['a', 'b'], 1)).toEqual(['old', 'a', 'b', 'new'])
  })
})
