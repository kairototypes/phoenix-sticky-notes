export type Locations = { folders:string[], folder:string }
export type LoadedLocations = Locations & { blocked:boolean, migrated:boolean }
type PathCheck = (path:string) => boolean

function invalid(value: string, message: string): never {
  throw Error(message + ': ' + value)
}

export function normalizeFolder(value: string) {
  const trimmed = value.trim()
  if (trimmed === '/') return ''
  if (trimmed && /^[\\/]+$/.test(trimmed)) invalid(value, 'Invalid vault-relative folder')
  if (!trimmed) {
    if (value === '') return ''
    invalid(value, 'Invalid vault-relative folder')
  }
  const path = trimmed.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/g, '')
  if (!path) return ''
  const segments = path.split('/')
  const hasControl = [...path].some(character => {
    const code = character.charCodeAt(0)
    return code <= 31 || (code >= 127 && code <= 159)
  })
  if (path.startsWith('/') || hasControl || /[<>:"|?*]/.test(path) ||
      segments.some(segment => !segment || segment === '.' || segment === '..' || /[. ]$/.test(segment))) {
    invalid(value, 'Invalid vault-relative folder')
  }
  return path
}

export function normalizeFolderInput(value: string) {
  if (!value.trim()) invalid(value, 'Save location cannot be blank')
  return normalizeFolder(value)
}

export function normalizeFolderSelection(value: string) {
  return value === '' ? '' : normalizeFolderInput(value)
}

function readPath(value: unknown, fileExists?: PathCheck) {
  if (typeof value !== 'string') return
  if (value !== '' && !value.trim()) return
  try {
    const path = normalizeFolder(value)
    if (path && fileExists?.(path)) return
    return path
  } catch {
    return
  }
}

export function loadLocations(
  values: unknown,
  selected: unknown,
  fallback: Locations = {folders:[''], folder:''},
  fileExists?: PathCheck
): LoadedLocations {
  if (values === undefined) {
    if (selected === undefined) return {...fallback, blocked:false, migrated:false}
    const folder = readPath(selected, fileExists)
    if (folder === undefined) return {...fallback, blocked:true, migrated:false}
    return {folders:[folder], folder, blocked:false, migrated:true}
  }
  if (!Array.isArray(values)) return {...fallback, blocked:true, migrated:false}
  const folders: string[] = []
  for (const value of values) {
    const folder = readPath(value, fileExists)
    if (folder !== undefined && !folders.includes(folder)) folders.push(folder)
  }
  if (!folders.length) return {...fallback, blocked:true, migrated:false}
  const requested = readPath(selected, fileExists)
  const folder = requested !== undefined && folders.includes(requested) ? requested : folders[0]
  return {
    folders,
    folder,
    blocked:false,
    migrated:JSON.stringify(folders) !== JSON.stringify(values) || selected !== folder
  }
}

export function uniqueFolders(values: unknown, selected: unknown) {
  const loaded = loadLocations(values, selected)
  if (loaded.blocked) throw Error('No valid save locations')
  return {folders:loaded.folders, folder:loaded.folder}
}

export function folderSuggestionValues(folders: string[], query: string, limit = 50) {
  const needle = query.trim().toLocaleLowerCase()
  if (needle === '/') return folders.filter(path => !path).slice(0, limit)
  return folders
    .map(path => ({path, searchable:(path || '/').toLocaleLowerCase()}))
    .filter(item => item.searchable.includes(needle))
    .sort((a,b) =>
      Number(b.searchable.startsWith(needle)) - Number(a.searchable.startsWith(needle)) ||
      a.path.localeCompare(b.path))
    .slice(0, limit)
    .map(item => item.path)
}

function originalAt(folders: string[], index: number, original: string) {
  if (folders[index] !== original) throw Error('Save location changed in another view')
}

export function addFolder(folders: string[], value: string) {
  const folder = normalizeFolderInput(value)
  if (folders.includes(folder)) throw Error('Folder is already in the list: ' + folder)
  return [...folders, folder]
}

export function replaceFolder(folders: string[], index: number, original: string, value: string) {
  originalAt(folders, index, original)
  const folder = normalizeFolderInput(value)
  if (folders.some((candidate, other) => other !== index && candidate === folder)) {
    throw Error('Folder is already in the list: ' + folder)
  }
  return folders.map((candidate, current) => current === index ? folder : candidate)
}

export function removeFolder(folders: string[], index: number, original: string, selected: string) {
  originalAt(folders, index, original)
  if (folders.length === 1) throw Error('The last save location cannot be removed')
  const remaining = folders.filter((_, current) => current !== index)
  const folder = selected === original ? remaining[0] : selected
  return {folders:remaining, folder}
}
