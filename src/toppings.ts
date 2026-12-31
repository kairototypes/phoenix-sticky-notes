import { normalizeFolderInput } from './locations'

export type SortOrder = 'updated'|'created'|'title'
export type ArchiveEntry = {from:string, to:string, pending?:true}
export function isArchiveEntry(value:unknown):value is ArchiveEntry {
  if (!value || typeof value !== 'object') return false
  const v=value as Partial<ArchiveEntry>
  const safe=(p:unknown) => {
    if (typeof p!=='string' || !p.endsWith('.md') || p.split('/').some(s=>s.startsWith('.'))) return false
    try {return normalizeFolderInput(p)===p} catch {return false}
  }
  return safe(v.from) && safe(v.to) && v.from!==v.to && (v.pending===undefined || v.pending===true)
}
export const toppingDefaults = {
  bodyCopy:false, searchEnabled:false, pinEnabled:false, archiveEnabled:false,
  quickMemoEnabled:false, promotionEnabled:false,
  filterEnabled:false, sortEnabled:false, order:'updated' as SortOrder,
  notePins:[] as string[], archives:[] as ArchiveEntry[], archiveFolders:{} as Record<string,string>
}
export function compareNotes(a:{path:string,basename:string,stat:{ctime:number,mtime:number}},
  b:typeof a, order:SortOrder, pins:ReadonlySet<string>) {
  const pinned = Number(pins.has(b.path)) - Number(pins.has(a.path))
  const by = order === 'title' ? a.basename.localeCompare(b.basename) :
    order === 'created' ? b.stat.ctime - a.stat.ctime : b.stat.mtime - a.stat.mtime
  return pinned || by || (a.path < b.path ? -1 : Number(a.path !== b.path))
}
export function matchesNote(title:string, body:string, query:string, color:unknown, selected:ReadonlySet<string>) {
  const term = query.toLocaleLowerCase()
  return (!term || title.toLocaleLowerCase().includes(term) || body.toLocaleLowerCase().includes(term)) &&
    (!selected.size || selected.has(color == null || color === '' ? 'none' : typeof color === 'string' ? color : 'unknown'))
}
export function archiveFor(folder:string, choices:Record<string,string>) {
  const chosen = Object.prototype.hasOwnProperty.call(choices,folder) ? choices[folder] : undefined
  return chosen || (folder ? folder + '/' : '') + 'Archive'
}
export function validateArchive(source:string, value:string, folders:string[]) {
  const destination = normalizeFolderInput(value)
  if (!destination || [source,...folders].some(f => f.toLowerCase() === destination.toLowerCase()) ||
      destination.split('/').some(s => s.startsWith('.'))) throw Error('Invalid archive destination')
  return destination
}
export function parentOf(path:string) { return path.split('/').slice(0,-1).join('/') }
export function movedPath(path:string, from:string, to:string) {
  return path === from ? to : path.startsWith(from+'/') ? to+path.slice(from.length) : path
}
