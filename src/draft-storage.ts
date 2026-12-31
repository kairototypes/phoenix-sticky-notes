export interface DraftStorage {
  readonly key:string
  read(suffix?:string):string|null
  write(value:string|null,suffix?:string):void
}
type DesktopStore=Pick<Storage,'getItem'|'setItem'|'removeItem'>
interface VaultStore {
  loadLocalStorage?:(key:string)=>unknown
  saveLocalStorage?:(key:string,data:unknown)=>void
}
export function desktopDraftStorage(storage:DesktopStore,id:string,absolutePath:string):DraftStorage|undefined{
  if(!absolutePath||!(/^([A-Za-z]:[\\/]|[\\/])/).test(absolutePath))return
  const key=id+':drafts:'+absolutePath
  return {key,read:(suffix='')=>storage.getItem(key+suffix),write:(value,suffix='')=>{
    if(value===null)storage.removeItem(key+suffix)
    else storage.setItem(key+suffix,value)
  }}
}
/** Never use a Vault name as a storage identity. The host scopes this key per Vault. */
export function vaultDraftStorage(app:VaultStore,id:string,documentedContract:boolean):DraftStorage|undefined{
  // Even if a pre-contract host exposes similarly named functions, their Vault
  // scoping is not verified. Never probe that ambiguous storage with user text.
  if(!documentedContract)return
  if(typeof app.loadLocalStorage!=='function'||typeof app.saveLocalStorage!=='function')return
  const load=app.loadLocalStorage.bind(app),save=app.saveLocalStorage.bind(app)
  const key=id+':drafts:scoped'
  const read=(suffix=''):string|null=>{
    const raw=load(key+suffix)
    if(raw===null||raw===undefined)return null
    if(typeof raw!=='string')throw Error('Unrecognized draft storage value')
    return raw
  }
  return {key,read,write:(value,suffix='')=>{
    save(key+suffix,value)
    if(read(suffix)!==value)throw Error('Draft backup write could not be verified')
  }}
}

/** The mobile runtime has a stricter minimum than the shared desktop manifest. */
export const minimumMobileVersion='1.8.7'
export function mobileDraftStorage(app:VaultStore,id:string,requireVersion:(version:string)=>boolean){
  return vaultDraftStorage(app,id,requireVersion(minimumMobileVersion))
}
