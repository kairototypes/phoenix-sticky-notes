import { expect,test,vi } from 'vitest'
import { desktopDraftStorage,mobileDraftStorage,minimumMobileVersion,vaultDraftStorage } from '../../src/draft-storage'
import { parseBackup,serializeBackup } from '../../src/backup'
test('desktop absolute scope preserves original keys and separates same-name Vaults',()=>{
 const data=new Map<string,string>()
 const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)},removeItem:(k:string)=>{data.delete(k)}}
 const a=desktopDraftStorage(storage,'phoenix','C:\\a\\Notes')!,b=desktopDraftStorage(storage,'phoenix','D:\\b\\Notes')!
 a.write('one');b.write('two');a.write('bad',':invalid')
 expect(a.key).toBe('phoenix:drafts:C:\\a\\Notes')
 expect(a.read()).toBe('one');expect(b.read()).toBe('two');expect(b.read(':invalid')).toBeNull()
 expect(desktopDraftStorage(storage,'phoenix','Notes')).toBeUndefined()
 expect(desktopDraftStorage(storage,'phoenix','/a/Notes')?.key).toBe('phoenix:drafts:/a/Notes')
})
test('scoped backend relies on host Vault identity and isolates backup, orphans and quarantine',()=>{
 const makeVault=()=>{
  const data=new Map<string,unknown>()
  return {loadLocalStorage:(k:string)=>data.get(k)??null,saveLocalStorage:(k:string,value:unknown)=>{data.set(k,value)}}
 }
 const a=vaultDraftStorage(makeVault(),'phoenix',true)!,b=vaultDraftStorage(makeVault(),'phoenix',true)!
 expect(a.key).toBe(b.key)
 a.write('vault A');b.write('vault B');a.write('corrupt A',':invalid')
 expect(a.read()).toBe('vault A');expect(b.read()).toBe('vault B');expect(b.read(':invalid')).toBeNull()
 a.write(null);expect(a.read()).toBeNull();expect(a.read(':invalid')).toBe('corrupt A');expect(b.read()).toBe('vault B')
})
test('missing old API is unavailable without name fallback; unreadable or failed write is not reported successful',()=>{
 const unsafeLoad=vi.fn(()=> 'foreign vault data'),unsafeSave=vi.fn()
 expect(vaultDraftStorage({loadLocalStorage:unsafeLoad,saveLocalStorage:unsafeSave},'phoenix',false)).toBeUndefined()
 expect(unsafeLoad).not.toHaveBeenCalled();expect(unsafeSave).not.toHaveBeenCalled()
 expect(vaultDraftStorage({saveLocalStorage:unsafeSave},'phoenix',true)).toBeUndefined()
 expect(unsafeSave).not.toHaveBeenCalled()
 expect(vaultDraftStorage({},'phoenix',true)).toBeUndefined()
 expect(vaultDraftStorage({loadLocalStorage:()=>null},'phoenix',true)).toBeUndefined()
 const write=vi.fn(),bad=vaultDraftStorage({loadLocalStorage:()=>({private:true}),saveLocalStorage:write},'phoenix',true)!
 expect(()=>bad.read()).toThrow('Unrecognized')
 expect(write).not.toHaveBeenCalled()
 const old=vaultDraftStorage({loadLocalStorage:()=> 'old raw',saveLocalStorage:()=>{}},'phoenix',true)!
 expect(()=>old.write('new')).toThrow('could not be verified');expect(old.read()).toBe('old raw')
})
test('retains a validated creation stamp with mobile drafts without changing desktop legacy format',()=>{
 const body={path:'A.md',body:'draft',base:'base',saved:123,identity:{ctime:456}}
 expect(parseBackup(serializeBackup([body],[])).drafts).toEqual([body])
 const old={path:'A.md',body:'draft',base:'base',saved:123}
 expect(parseBackup(serializeBackup([old],[])).drafts).toEqual([old])
 expect(parseBackup(JSON.stringify({drafts:[{...body,identity:{ctime:-1}}]})).drafts).toEqual([old])
})

test('mobile requires documented minimum 1.8.7 and both APIs without reading any store',()=>{
 const load=vi.fn(()=>null),save=vi.fn()
 expect(minimumMobileVersion).toBe('1.8.7')
 const version=(current:string)=>vi.fn((minimum:string)=>{
  const a=current.split('.').map(Number),b=minimum.split('.').map(Number)
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i]
  return true
 })
 for(const current of ['1.7.2','1.8.6']){
  const requireVersion=version(current)
  expect(mobileDraftStorage({loadLocalStorage:load,saveLocalStorage:save},'phoenix',requireVersion)).toBeUndefined()
  expect(requireVersion).toHaveBeenCalledExactlyOnceWith('1.8.7')
 }
 for(const current of ['1.8.7','1.8.8','1.12.7']){
  const requireVersion=version(current)
  expect(mobileDraftStorage({loadLocalStorage:load,saveLocalStorage:save},'phoenix',requireVersion)?.key).toBe('phoenix:drafts:scoped')
  expect(requireVersion).toHaveBeenCalledExactlyOnceWith('1.8.7')
  expect(mobileDraftStorage({loadLocalStorage:load},'phoenix',requireVersion)).toBeUndefined()
  expect(mobileDraftStorage({saveLocalStorage:save},'phoenix',requireVersion)).toBeUndefined()
 }
 expect(load).not.toHaveBeenCalled();expect(save).not.toHaveBeenCalled()
})
