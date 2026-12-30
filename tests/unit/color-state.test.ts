import { describe, expect, it, vi } from 'vitest'
import { canAutoColor, clearAutoColor, markAutoColor } from '../../src/color-owner'
import { ColorState, colorGenerationKey, colorSelectionKey } from '../../src/color-state'

describe('color state', () => {
  it('keeps random selection stable by note identity across edits and mtimes', () => {
    const file = {}
    const state = new ColorState<object>()
    const create = vi.fn(() => 'blue' as const)
    const first = colorSelectionKey('random', 'Folder/Note.md', 'A', 'one', undefined)
    const edited = colorSelectionKey('random', 'Folder/Note.md', 'B', 'two', 'blue')

    expect(state.select(file, first, create)).toBe('blue')
    expect(state.select(file, edited, create)).toBe('blue')
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('separates manual selection and clear from generated selection state', () => {
    const file = {}
    const state = new ColorState<object>()
    const key = colorSelectionKey('random', 'note.md', 'Title', 'Body', undefined)

    expect(state.select(file, key, () => 'red')).toBe('red')
    state.reset(file)
    expect(state.select(file, key, () => 'red')).toBe('red')
  })

  it('restores automatic random color after clear and a subsequent real edit', () => {
    const file = {}
    const state = new ColorState<object>()
    const frontmatter: Record<string, unknown> = {}
    const key = colorSelectionKey('random', 'note.md', 'Title', 'Body', undefined)
    const color = state.select(file, key, () => 'blue')
    if (color === 'none') throw Error('random selection unexpectedly abstained')
    markAutoColor(frontmatter, color)
    expect(canAutoColor(frontmatter)).toBe(true)

    clearAutoColor(frontmatter)
    expect(canAutoColor(frontmatter)).toBe(false)
    delete frontmatter.color
    expect(canAutoColor(frontmatter)).toBe(true)
    const generation = colorGenerationKey('note.md', 20, 'Title', 'Body', 'after clear')
    state.rememberOwnWrite(file, state.owner(file), generation)
    expect(state.consumeOwnWrite(file, generation)).toBe(true)

    const edited = colorSelectionKey('random', 'note.md', 'New title', 'New body', undefined)
    expect(state.select(file, edited, () => 'orange')).toBe(color)
    expect(canAutoColor(frontmatter)).toBe(true)
    expect(frontmatter.color).not.toBe(color)
  })

  it('processes manual overrides, external clears and new generations normally', () => {
    const file = {}
    const state = new ColorState<object>()
    const manual: Record<string, unknown> = {color:'pink'}
    const externalClear: Record<string, unknown> = {}
    expect(canAutoColor(manual)).toBe(false)
    expect(canAutoColor(externalClear)).toBe(true)

    const own = colorGenerationKey('note.md', 20, 'Title', 'Body', 'own write')
    state.rememberOwnWrite(file, state.owner(file), own)
    expect(state.consumeOwnWrite(
      file, colorGenerationKey('note.md', 21, 'Title', 'External body', 'new generation'))).toBe(false)
    expect(state.select(
      file, colorSelectionKey('random', 'note.md', 'Title', 'External body', undefined),
      () => 'blue')).toBe('blue')
  })

  it('consumes only the exact post-clear write notification once', () => {
    const file = {}
    const state = new ColorState<object>()
    const generation = colorGenerationKey(
      'note.md', 20, 'Display title', 'Body with draft', '---\n---\nBody with draft')
    state.rememberOwnWrite(file, state.owner(file), generation)

    expect(state.consumeOwnWrite(file, generation)).toBe(true)
    expect(state.consumeOwnWrite(file, generation)).toBe(false)
  })

  it.each([
    ['path', 'renamed.md', 20, 'Display title', 'Body', 'after'],
    ['mtime', 'note.md', 21, 'Display title', 'Body', 'after'],
    ['title', 'note.md', 20, 'Edited title', 'Body', 'after'],
    ['body', 'note.md', 20, 'Display title', 'External body', 'after'],
    ['content', 'note.md', 20, 'Display title', 'Body', 'external']
  ])('does not suppress %s changes', (_name, path, mtime, title, body, text) => {
    const file = {}
    const state = new ColorState<object>()
    state.rememberOwnWrite(file, state.owner(file), colorGenerationKey(
      'note.md', 20, 'Display title', 'Body', 'after'))

    expect(state.consumeOwnWrite(
      file, colorGenerationKey(path, mtime, title, body, text))).toBe(false)
    expect(state.consumeOwnWrite(file, colorGenerationKey(
      path, mtime, title, body, text))).toBe(false)
  })

  it.each(['off', 'disabled', 'settings', 'cancel', 'ownership'])(
    'drops stale selected and write state on %s transitions', () => {
      const file = {}
      const state = new ColorState<object>()
      const key = colorSelectionKey('random', 'note.md', 'Title', 'Body', undefined)
      const create = vi.fn(() => 'orange' as const)
      state.select(file, key, create)
      state.rememberOwnWrite(file, state.owner(file), colorGenerationKey(
        'note.md', 20, 'Title', 'Body', 'after'))

      state.reset(file)

      expect(state.consumeOwnWrite(file, colorGenerationKey(
        'note.md', 20, 'Title', 'Body', 'after'))).toBe(false)
      state.select(file, key, create)
      expect(create).toHaveBeenCalledTimes(2)
    })

  it('rejects a write captured after its file or global ownership changed', () => {
    const file = {}
    const state = new ColorState<object>()
    const staleFileOwner = state.owner(file)
    state.reset(file)
    expect(state.rememberOwnWrite(
      file, staleFileOwner, colorGenerationKey('note.md', 20, 'Title', 'Body', 'after'))).toBe(false)
    const staleGlobalOwner = state.owner(file)
    state.clear()
    expect(state.rememberOwnWrite(
      file, staleGlobalOwner, colorGenerationKey('note.md', 20, 'Title', 'Body', 'after'))).toBe(false)
  })

  it('invalidates all files without retaining generated selections', () => {
    const first = {}
    const second = {}
    const state = new ColorState<object>()
    const key = colorSelectionKey('content', 'note.md', 'Title', 'Body', undefined)
    const create = vi.fn(() => 'green' as const)
    state.select(first, key, create)
    state.select(second, key, create)

    state.clear()

    state.select(first, key, create)
    expect(create).toHaveBeenCalledTimes(3)
  })
})
