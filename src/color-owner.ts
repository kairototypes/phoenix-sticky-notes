import type { NoteColor } from './colors'

const isNoteColor = (value: unknown): value is NoteColor =>
  value === 'red' ||
  value === 'orange' ||
  value === 'yellow' ||
  value === 'green' ||
  value === 'cyan' ||
  value === 'blue' ||
  value === 'purple' ||
  value === 'pink'

export const canAutoColor = (fm: Record<string, unknown>): boolean => {
  const hasColor = 'color' in fm
  const hasMarker = 'phoenix-auto-color' in fm

  return (
    (!hasColor && !hasMarker) ||
    (isNoteColor(fm.color) && fm['phoenix-auto-color'] === fm.color)
  )
}

export const markAutoColor = (
  fm: Record<string, unknown>,
  color: NoteColor
): void => {
  fm.color = color
  fm['phoenix-auto-color'] = color
}

export const clearAutoColor = (fm: Record<string, unknown>): void => {
  delete fm['phoenix-auto-color']
}
