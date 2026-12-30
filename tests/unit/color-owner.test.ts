import { describe, expect, it } from 'vitest'
import type { NoteColor } from '../../src/colors'
import {
  canAutoColor,
  clearAutoColor,
  markAutoColor
} from '../../src/color-owner'

const colors: NoteColor[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  'pink'
]

describe('color ownership', () => {
  it.each(colors)('allows unowned metadata to use %s', color => {
    const fm: Record<string, unknown> = { title: 'Note' }

    expect(canAutoColor(fm)).toBe(true)
    markAutoColor(fm, color)

    expect(fm).toEqual({
      title: 'Note',
      color,
      'phoenix-auto-color': color
    })
    expect(canAutoColor(fm)).toBe(true)
  })

  it.each([
    [{ color: 'red' }],
    [{ 'phoenix-auto-color': 'red' }],
    [{ color: 'red', 'phoenix-auto-color': 'blue' }],
    [{ color: 'red', 'phoenix-auto-color': true }],
    [{ color: 'invalid', 'phoenix-auto-color': 'invalid' }],
    [{ color: null, 'phoenix-auto-color': null }]
  ])('protects invalid or manual ownership: %o', fm => {
    const original = { ...fm }

    expect(canAutoColor(fm)).toBe(false)
    expect(fm).toEqual(original)
  })

  it('clear removes only the marker', () => {
    const fm: Record<string, unknown> = {
      color: 'blue',
      'phoenix-auto-color': 'blue',
      title: 'Preserved'
    }

    clearAutoColor(fm)

    expect(fm).toEqual({ color: 'blue', title: 'Preserved' })
    expect(canAutoColor(fm)).toBe(false)
  })
})
