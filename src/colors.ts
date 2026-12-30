export const colors = ['accent', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'gray'] as const
export type NoteColor = typeof colors[number]

export function displayColor(value: unknown): NoteColor {
  return typeof value === 'string' && colors.some(color => color === value) ? value as NoteColor : 'accent'
}

export function validateColorFrontmatter(text: string, parse: (yaml: string) => unknown) {
  if (!/^\uFEFF?---[ \t]*(?:\r?\n|$)/.test(text)) return
  const { header } = splitNote(text)
  if (!header) throw Error('unclosed frontmatter')
  const yaml = header.replace(/^\uFEFF?---[ \t]*\r?\n/, '')
    .replace(/(?:---|\.\.\.)[ \t]*(?:\r?\n|$)$/, '')
  const parsed = parse(yaml)
  if (parsed != null && (typeof parsed !== 'object' || Array.isArray(parsed))) {
    throw Error('frontmatter must be a mapping')
  }
  return parsed as Record<string, unknown> | undefined | null
}

export function colorSnapshot(frontmatter: Record<string, unknown> | null | undefined) {
  const present = !!frontmatter && Object.prototype.hasOwnProperty.call(frontmatter, 'color')
  return {present, value:present ? JSON.stringify(frontmatter.color) : undefined}
}

export function applyColor(frontmatter: Record<string, unknown>, expected: ReturnType<typeof colorSnapshot>,
  color: NoteColor | null) {
  const current = colorSnapshot(frontmatter)
  if (current.present !== expected.present || current.value !== expected.value) throw Error('color conflict')
  if (color === null) delete frontmatter.color
  else frontmatter.color = color
}
import { splitNote } from './logic'
