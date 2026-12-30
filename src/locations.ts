export function normalizeFolder(value: string) {
  const path = value.trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/g, '')
  if (!path) return ''
  const segments = path.split('/')
  const hasControl = [...path].some(character => character.charCodeAt(0) <= 31)
  if (path.startsWith('/') || hasControl || /[<>:"|?*]/.test(path) ||
      segments.some(segment => !segment || segment === '.' || segment === '..' || /[. ]$/.test(segment))) {
    throw Error('Invalid vault-relative folder: ' + value)
  }
  return path
}

export function uniqueFolders(values: unknown, selected: unknown) {
  const folders: string[] = []
  if (Array.isArray(values)) {
    for (const value of values) {
      if (typeof value !== 'string') continue
      try {
        const path = normalizeFolder(value)
        if (!folders.includes(path)) folders.push(path)
      } catch {
        // Invalid persisted candidates are omitted without changing a usable selection.
      }
    }
  }
  let folder = ''
  if (typeof selected === 'string') {
    try { folder = normalizeFolder(selected) } catch { folder = '' }
  } else if (!folders.length) folder = ''
  if (!folders.length && typeof selected === 'string') folders.push(folder)
  if (!folders.includes(folder)) folders.push(folder)
  if (!folders.length) folders.push('')
  return { folders, folder }
}

export function addFolder(folders: string[], value: string) {
  const folder = normalizeFolder(value)
  if (folders.includes(folder)) throw Error('Folder is already in the list: ' + folder)
  return [...folders, folder]
}

export function replaceFolder(folders: string[], index: number, value: string) {
  const folder = normalizeFolder(value)
  if (folders.some((candidate, other) => other !== index && candidate === folder)) {
    throw Error('Folder is already in the list: ' + folder)
  }
  return folders.map((candidate, current) => current === index ? folder : candidate)
}

export function removeFolder(folders: string[], index: number, selected: string) {
  if (!folders[index] && index !== 0 && folders[index] !== '') return {folders, folder:selected}
  const remaining = folders.filter((_, current) => current !== index)
  if (!remaining.length) remaining.push('')
  const removed = folders[index]
  const folder = selected === removed
    ? remaining[Math.min(index, remaining.length - 1)]
    : selected
  return {folders:remaining, folder}
}
