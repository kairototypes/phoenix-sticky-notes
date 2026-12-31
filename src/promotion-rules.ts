import { pathFor } from './logic'
import { archiveFor,parentOf,type ArchiveEntry } from './toppings'
export function promotionAllowed(folder:string,registered:readonly string[],archiveFolders:Record<string,string>,archives:readonly ArchiveEntry[]) {
  const target=folder.toLocaleLowerCase()
  if(folder.split('/').some(s=>s.startsWith('.'))) return false
  if(registered.some(p=>p.toLocaleLowerCase()===target)) return false
  const reserved=[...registered.map(p=>archiveFor(p,archiveFolders)),...Object.values(archiveFolders),
    ...archives.map(e=>parentOf(e.to))].filter(p=>typeof p==='string'&&p.length>0)
  return !reserved.some(p=>{
    const archive=p.toLocaleLowerCase()
    return target===archive || target.startsWith(archive+'/')
  })
}
export function promotionPath(folder:string,input:string) {
  const name=input.trim().replace(/\.md$/i,'')
  if(name.startsWith('.')) throw Error('Hidden note names are not allowed')
  return pathFor(folder,name)
}
