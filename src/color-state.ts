import type { StrategyColor } from './color-strategies'

function inputKey(parts: readonly string[]) {
  let value = 2166136261
  for (const text of parts) {
    for (let index = 0; index < text.length; index++) {
      value = Math.imul(value ^ text.charCodeAt(index), 16777619)
    }
    value = Math.imul(value ^ text.length, 16777619)
  }
  return `${parts.map(text => text.length).join('/')}/${value >>> 0}`
}

export function colorSelectionKey(
  strategy: string,
  noteId: string,
  title: string,
  body: string,
  previous: unknown
) {
  const stable = strategy === 'random'
    ? noteId
    : inputKey([title, body, previous === undefined ? '' : JSON.stringify(previous)])
  return `${strategy}/${stable}`
}

export function colorGenerationKey(
  path: string,
  mtime: number,
  title: string,
  body: string,
  text: string
) {
  return `${path}/${mtime}/${inputKey([title, body, text])}`
}

interface Selection {
  key: string
  color: StrategyColor
}

export class ColorState<T extends object> {
  private selections = new WeakMap<T, Selection>()
  private ownWrites = new WeakMap<T, string>()
  private versions = new WeakMap<T, number>()
  private version = 0

  owner(file: T) {
    return `${this.version}/${this.versions.get(file) ?? 0}`
  }

  owns(file: T, owner: string) {
    return this.owner(file) === owner
  }

  select(file: T, key: string, create: () => StrategyColor) {
    const selected = this.selections.get(file)
    if (selected?.key === key) return selected.color
    const color = create()
    this.selections.set(file, {key, color})
    return color
  }

  rememberOwnWrite(file: T, owner: string, generation: string) {
    if (!this.owns(file, owner)) return false
    this.ownWrites.set(file, generation)
    return true
  }

  consumeOwnWrite(file: T, generation: string) {
    const own = this.ownWrites.get(file)
    if (own === undefined) return false
    this.ownWrites.delete(file)
    return own === generation
  }

  reset(file: T) {
    this.selections.delete(file)
    this.ownWrites.delete(file)
    this.versions.set(file, (this.versions.get(file) ?? 0) + 1)
  }

  clear() {
    this.selections = new WeakMap<T, Selection>()
    this.ownWrites = new WeakMap<T, string>()
    this.versions = new WeakMap<T, number>()
    this.version++
  }
}
