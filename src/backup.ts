import { pathFor, uniquePath } from './logic'

export interface Saved { path: string, body: string, base: string, saved?: number, identity?:{ctime:number} }
// A draft whose note could not be identified when Phoenix started.
export interface Orphan { id: string, path: string, body: string, saved?: number }
export interface Backup { drafts: Saved[], orphans: Orphan[], invalid: string[] }

let sequence = 0
export const newId = () => `${Date.now().toString(36)}-${(sequence++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const text = (value: unknown): value is string => typeof value === 'string'
const record = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value) ?
  value as Record<string, unknown> : undefined

// Reads the original array format and the versioned format. One bad item never hides another.
export function parseBackup(raw: string | null, id = newId): Backup {
  const result: Backup = {drafts:[], orphans:[], invalid:[]}
  if (raw === null) return result
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    result.invalid.push(raw)
    return result
  }
  const doc = record(data)
  const drafts = Array.isArray(data) ? data : doc?.drafts
  const orphans = doc?.orphans
  if (!Array.isArray(drafts) && !Array.isArray(orphans)) {
    result.invalid.push(raw)
    return result
  }
  const ids = new Set<string>()
  for (const [section, items] of [['drafts', drafts], ['orphans', orphans]] as const) {
    if (items === undefined) continue
    if (!Array.isArray(items)) {
      result.invalid.push(JSON.stringify({[section]:items}))
      continue
    }
    for (const item of items) {
      const entry = record(item)
      if (!entry || !text(entry.body)) {
        result.invalid.push(JSON.stringify(item) ?? String(item))
        continue
      }
      const path = text(entry.path) ? entry.path : ''
      const saved = typeof entry.saved === 'number' && Number.isFinite(entry.saved) && entry.saved > 0 ? entry.saved : undefined
      if (section === 'drafts' && path && text(entry.base)) {
        const identity=record(entry.identity)
        const ctime=identity?.ctime
        result.drafts.push({path, body:entry.body, base:entry.base, saved,
          ...(typeof ctime==='number'&&Number.isFinite(ctime)&&ctime>0?{identity:{ctime}}:{})})
        continue
      }
      // Keep the text even when the rest of the entry cannot locate a note.
      let key = text(entry.id) && entry.id ? entry.id : id()
      while (ids.has(key)) key = id()
      ids.add(key)
      result.orphans.push({id:key, path, body:entry.body, saved})
    }
  }
  return result
}

export function serializeBackup(drafts: readonly Saved[], orphans: readonly Orphan[]) {
  return drafts.length || orphans.length ? JSON.stringify({version:2, drafts, orphans}) : null
}

export function orphanName(path: string) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return name.toLowerCase().endsWith('.md') ? name.slice(0, -3) : name
}

// A new note goes beside the original when that folder exists, never over an existing file.
export function rescuePath(original: string, fallback: string, unnamed: string,
  folderExists: (folder: string) => boolean, exists: (path: string) => boolean) {
  const slash = original.lastIndexOf('/')
  const folder = slash < 0 ? '' : original.slice(0, slash)
  let name = orphanName(original)
  try {
    pathFor('', name)
  } catch {
    name = unnamed
  }
  return uniquePath(original && folderExists(folder) ? folder : fallback, name, exists)
}
