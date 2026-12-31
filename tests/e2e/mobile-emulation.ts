import { browser,$,$$ } from '@wdio/globals'
import assert from 'node:assert/strict'
import manifest from '../../manifest.json'
import type Phoenix from '../../src/main'
import type { Options } from '../../src/settings'
import type { Bounds } from '../../src/revival'
declare module 'wdio-obsidian-service' {
  interface InstalledPlugins { phoenixStickyNotes:Phoenix }
}
type Manager={disablePlugin(id:string):Promise<void>,enablePlugin(id:string):Promise<void>}
type Saved={options:Options,bounds?:Bounds,sleeping?:boolean}
const dataPath='.obsidian/plugins/'+manifest.id+'/data.json'
const screenshot=(id:string)=>browser.saveScreenshot('artifacts/screenshots/'+process.env.RUN_ID+'-'+id+'.png')
const readSettings=()=>browser.executeObsidian(async({app},path)=>JSON.parse(await app.vault.adapter.read(path)) as Saved,dataPath)
const configure=(options:Partial<Options>)=>browser.executeObsidian(({plugins},options)=>plugins.phoenixStickyNotes.configure(options),options)
const card=(path:string)=>$('.psn-card[data-path="'+path+'"]')
const createFixture=async(folder:string,path:string,text:string)=>browser.executeObsidian(async({app},folder,path,text)=>{
 if(folder&&!app.vault.getFolderByPath(folder))await app.vault.createFolder(folder)
 if(!app.vault.getFileByPath(path))await app.vault.create(path,text)
},folder,path,text)
async function waitService(){
 await browser.waitUntil(async()=>{try{return await browser.execute(()=>typeof (window as Window & {wdioObsidianService?:unknown}).wdioObsidianService==='function')}catch{return false}})
}
async function emulate(sleeping:boolean,bounds:Bounds){
 await browser.executeObsidian(async({app},id,dataPath,sleeping,bounds)=>{
  const manager=(app as typeof app & {plugins:Manager}).plugins
  const host=app as typeof app & {isMobile:boolean,emulateMobile(value:boolean):void}
  await manager.disablePlugin(id)
  const saved=JSON.parse(await app.vault.adapter.read(dataPath)) as Saved
  await app.vault.adapter.write(dataPath,JSON.stringify({...saved,sleeping,bounds}))
  if(!host.isMobile)host.emulateMobile(true)
  else await manager.enablePlugin(id)
 },manifest.id,dataPath,sleeping,bounds).catch(error=>{console.log('Emulation renderer transition',String(error))})
 await waitService()
 await browser.executeObsidian(async({app,plugins},id)=>{
  if(!plugins.phoenixStickyNotes)await (app as typeof app & {plugins:Manager}).plugins.enablePlugin(id)
  const state=window as Window & {__mobOriginalPopout?:typeof app.workspace.openPopoutLeaf;__mobPopoutCalls?:number}
  state.__mobOriginalPopout??=app.workspace.openPopoutLeaf.bind(app.workspace)
  state.__mobPopoutCalls=0
  app.workspace.openPopoutLeaf=()=>{state.__mobPopoutCalls!++;throw Error('Mobile must not open a popout')}
 },manifest.id)
 await browser.waitUntil(()=>browser.executeObsidian(({plugins})=>plugins.phoenixStickyNotes.mobile))
 await browser.executeObsidianCommand(manifest.id+':show')
 await $('.psn-mobile').waitForDisplayed()
 await browser.waitUntil(()=>browser.execute(()=>{const r=document.querySelector('.psn-mobile')!.getBoundingClientRect();return r.width>0&&r.right<=window.innerWidth+2&&r.left>=-2}))
}
async function restoreDesktop(){
 await waitService()
 await browser.executeObsidian(async({app},id,dataPath)=>{
  const manager=(app as typeof app & {plugins:Manager}).plugins
  const host=app as typeof app & {isMobile:boolean,emulateMobile(value:boolean):void}
  await manager.disablePlugin(id)
  const state=window as Window & {__mobOriginalPopout?:typeof app.workspace.openPopoutLeaf;__mobPopoutCalls?:number}
  if(state.__mobOriginalPopout)app.workspace.openPopoutLeaf=state.__mobOriginalPopout
  delete state.__mobOriginalPopout;delete state.__mobPopoutCalls
  const saved=JSON.parse(await app.vault.adapter.read(dataPath)) as Saved
  await app.vault.adapter.write(dataPath,JSON.stringify({...saved,sleeping:false,options:{...saved.options,startup:false,mode:false}}))
  if(host.isMobile)host.emulateMobile(false)
  else await manager.enablePlugin(id)
 },manifest.id,dataPath).catch(error=>{console.log('Desktop renderer transition',String(error))})
 await waitService()
 await browser.executeObsidian(async({app,plugins},id)=>{
  if(!plugins.phoenixStickyNotes)await (app as typeof app & {plugins:Manager}).plugins.enablePlugin(id)
 },manifest.id)
 await browser.executeObsidianCommand(manifest.id+':show')
 await $('.psn-detach').waitForDisplayed()
}
it('M1 desktop mobile emulation: startup, plugin re-enable, command access, retained desktop state and no popout API',async()=>{
 const folder='M1 Scope',path=folder+'/Anchor.md',bounds={x:93,y:129,width:441,height:590}
 await createFixture(folder,path,'Fixture mobile text')
 await configure({folder,folders:[folder],sidebar:true,startup:true,mode:true,min:1,max:1,pinned:true,popupPinned:false,width:441,height:590,popupWidth:562,popupHeight:504,pinEnabled:true})
 const old=await readSettings()
 try{
  for(const sleeping of [false,true]){
   await emulate(sleeping,bounds)
   assert.equal(await browser.executeObsidian(({plugins})=>plugins.phoenixStickyNotes.manifest.isDesktopOnly),false)
   assert.equal(await browser.executeObsidian(({plugins})=>plugins.phoenixStickyNotes.desktopAvailable),false)
   await card(path).waitForDisplayed()
   for(const selector of ['.psn-detach','.psn-pin','.psn-list-menu','.psn-external-link'])assert.equal(await $(selector).isExisting(),false,selector)
   const states=await browser.executeObsidian(({app,plugins},id)=>{
    const commands=(app as typeof app & {commands:{commands:Record<string,{checkCallback?:(checking:boolean)=>boolean}>}}).commands.commands
    const p=plugins.phoenixStickyNotes as unknown as {desktop:{revival:{timer?:number}},preferences:{getSettingDefinitions():{id:string,items:{id:string}[]}[]}}
    return {commands:[commands[id+':detach']?.checkCallback?.(true),commands[id+':sleep-forever']?.checkCallback?.(true)],
     timer:!!p.desktop.revival.timer,settings:p.preferences.getSettingDefinitions().map(s=>({id:s.id,items:s.items.map(i=>i.id)}))}
   },manifest.id)
   assert.deepEqual(states.commands,[false,false]);assert.equal(states.timer,false)
   assert.equal(states.settings[0].id,'toppings')
   assert.ok(!states.settings.some(s=>s.id==='phoenix'))
   assert.deepEqual(states.settings.find(s=>s.id==='windows')?.items,['sidebar'])
   await browser.executeObsidian(async({plugins})=>{await plugins.phoenixStickyNotes.detach();await plugins.phoenixStickyNotes.sleepForever()})
   await browser.pause(1200)
   assert.equal(await browser.execute(()=>(window as Window & {__mobPopoutCalls?:number}).__mobPopoutCalls),0)
   assert.equal((await browser.getWindowHandles()).length,1)
   await configure({preview:sleeping?5:4})
   const saved=await readSettings()
   assert.deepEqual(saved.bounds,bounds);assert.equal(saved.sleeping,sleeping)
   for(const k of ['mode','min','max','startup','pinned','popupPinned','width','height','popupWidth','popupHeight'] as const)assert.equal(saved.options[k],old.options[k],k)
   await screenshot('M1-mobile-boot-'+String(sleeping))
  }
 }finally{await restoreDesktop()}
})


const scopeKey=manifest.id+':drafts:scoped'
const read=async(path:string)=>browser.executeObsidian(({app},path)=>app.vault.adapter.read(path),path)
type StoredDrafts={drafts:{path:string,body:string,base:string,identity?:{ctime:number}}[],orphans:{path:string,body:string,id:string}[]}
const scoped=async():Promise<StoredDrafts>=>{
 const raw=await browser.executeObsidian(({app},key)=>app.loadLocalStorage(key) as unknown,scopeKey)
 if(raw===null||raw===undefined)return {drafts:[],orphans:[]}
 assert.equal(typeof raw,'string');return JSON.parse(raw as string) as StoredDrafts
}
async function cleanScope(){
 await browser.executeObsidian(({app},key)=>{app.saveLocalStorage(key,null);app.saveLocalStorage(key+':invalid',null)},scopeKey)
}
async function visibility(hidden:boolean){
 await browser.execute(hidden=>{
  Object.defineProperty(document,'visibilityState',{configurable:true,value:hidden?'hidden':'visible'})
  document.dispatchEvent(new Event('visibilitychange'))
 },hidden)
 if(!hidden)await browser.waitUntil(()=>browser.executeObsidian(({plugins})=>!(plugins.phoenixStickyNotes as unknown as {mobilePaused:boolean}).mobilePaused))
}
async function clearVisibility(){
 await browser.execute(()=>{Reflect.deleteProperty(document,'visibilityState');document.dispatchEvent(new Event('visibilitychange'))})
}
const bounds={x:97,y:132,width:441,height:590}
async function setup(folder:string,options:Partial<Options>={}){
 await cleanScope()
 await configure({folders:[folder],folder,sidebar:true,startup:false,mode:false,pinned:false,delay:60000,colorEnabled:true,colorMode:'off',...options})
 await emulate(false,bounds)
 await browser.waitUntil(()=>browser.executeObsidian(({plugins})=>!plugins.phoenixStickyNotes.draftsLoading))
}
async function openBody(path:string){
 await card(path).$('.psn-preview').waitForClickable();await card(path).$('.psn-preview').click()
 await card(path).$('.psn-body').waitForDisplayed()
}
async function failNextWrite(path:string){
 await browser.executeObsidian(({app},path)=>{
  const process=app.vault.process.bind(app.vault)
  app.vault.process=(file,fn,opts)=>{
   if(file.path===path){app.vault.process=process;throw Error('fixture write rejection')}
   return process(file,fn,opts)
  }
 },path)
}
it('M2 mobile emulation: visibility save, failed write, external conflict, discard cancel and orphan on same-name recreate',async()=>{
 const folder='M2 Life',path=folder+'/Keep.md',original='---\ncustom: keep # comment\n---\nbase'
 await createFixture(folder,path,original);await setup(folder)
 try{
  await openBody(path);await $('.psn-body').setValue('入力の保持')
  await browser.waitUntil(async()=>(await scoped()).drafts.some(d=>d.path===path&&d.body==='入力の保持'&&!!d.identity?.ctime))
  await visibility(true)
  await browser.waitUntil(async()=>await read(path)==='---\ncustom: keep # comment\n---\n入力の保持')
  await visibility(false)
  assert.equal((await scoped()).drafts.length,0)
  assert.equal(await $('.psn-body').getValue(),'入力の保持')
  await $('.psn-body').setValue('競合しても残す')
  await failNextWrite(path);await visibility(true)
  await browser.waitUntil(async()=>(await scoped()).drafts.some(d=>d.body==='競合しても残す'))
  await $('.psn-retry').waitForDisplayed()
  await browser.executeObsidian(async({app},path)=>{await app.vault.modify(app.vault.getFileByPath(path)!,'---\ncustom: keep # comment\n---\nexternal')},path)
  await visibility(false)
  await $('.psn-other').waitForDisplayed();assert.equal(await $('.psn-other').getValue(),'external')
  assert.equal(await $('.psn-body').getValue(),'競合しても残す')
  await screenshot('M2-mobile-conflict')
  await $('.psn-use-file').click();await $('.psn-discard-dialog').waitForDisplayed()
  assert.ok(await $('.psn-discard-cancel').isFocused());await $('.psn-discard-cancel').click()
  assert.equal(await $('.psn-body').getValue(),'競合しても残す')
  await browser.executeObsidian(async({app},path)=>{
   await app.vault.delete(app.vault.getFileByPath(path)!);await app.vault.create(path,'same name, different file')
  },path)
  await browser.waitUntil(async()=>(await scoped()).orphans.some(o=>o.path===path&&o.body==='競合しても残す'))
  assert.equal(await read(path),'same name, different file')
  await card(path).waitForDisplayed();assert.equal(await card(path).$('.psn-body').isExisting(),false)
  await browser.executeObsidianCommand(manifest.id+':recover-drafts')
  await $('.psn-rescue-dialog').waitForDisplayed()
  assert.ok((await $$('.psn-rescue-body').map(el=>el.getValue())).includes('競合しても残す'))
  await screenshot('M2-mobile-orphan')
 }finally{await clearVisibility();await restoreDesktop()}
})
it('M2 startup validates original identity, recognizes an already-saved draft and quarantines corrupt data',async()=>{
 const folder='M2 Restart',wrong=folder+'/Same.md',already=folder+'/Saved.md',conflict=folder+'/Changed.md'
 await createFixture(folder,wrong,'replacement');await createFixture(folder,already,'already saved');await createFixture(folder,conflict,'other edit')
 await cleanScope();await configure({folder,folders:[folder],sidebar:true,startup:false,mode:false,delay:60000,colorMode:'off'})
 await browser.executeObsidian(({app},key,wrong,already,conflict)=>{
  const stamp=(path:string)=>app.vault.getFileByPath(path)!.stat.ctime
  app.saveLocalStorage(key,JSON.stringify({version:2,drafts:[
   {path:wrong,body:'old text',base:'old base',identity:{ctime:stamp(wrong)+100000}},
   {path:already,body:'already saved',base:'before',identity:{ctime:stamp(already)}},
   {path:conflict,body:'unsaved',base:'original',identity:{ctime:stamp(conflict)}},
   {invalid:true}],orphans:[]}))
 },scopeKey,wrong,already,conflict)
 try{
  await emulate(false,bounds)
  await browser.waitUntil(()=>browser.executeObsidian(({plugins})=>!plugins.phoenixStickyNotes.draftsLoading))
  const data=await scoped()
  assert.deepEqual(data.orphans.map(x=>[x.path,x.body]),[[wrong,'old text']])
  assert.deepEqual(data.drafts.map(x=>x.path),[conflict])
  assert.equal(await read(wrong),'replacement');assert.equal(await read(already),'already saved')
  assert.equal(await read(conflict),'other edit')
  assert.equal(await card(wrong).$('.psn-state').isExisting(),false)
  assert.equal(await card(already).$('.psn-state').isExisting(),false)
  const quarantine=await browser.executeObsidian(({app},key)=>app.loadLocalStorage(key+':invalid') as unknown,scopeKey)
  assert.equal(typeof quarantine,'string');assert.match(quarantine as string,/invalid/)
  await openBody(conflict);await $('.psn-other').waitForDisplayed()
  assert.equal(await $('.psn-body').getValue(),'unsaved');assert.equal(await $('.psn-other').getValue(),'other edit')
  await screenshot('M2-restored-conflict')
 }finally{await restoreDesktop()}
})
it('M2 supported mobile storage write failure retains text and permits explicit save',async()=>{
 const folder='M2 Store',path=folder+'/Store.md'
 await createFixture(folder,path,'base');await setup(folder)
 try{
  await browser.executeObsidian(async({app},id,key)=>{
   const manager=(app as typeof app & {plugins:Manager}).plugins
   await manager.disablePlugin(id)
   const state=window as Window & {__mobSave?:typeof app.saveLocalStorage;__mobLoad?:typeof app.loadLocalStorage}
   state.__mobSave=app.saveLocalStorage.bind(app);state.__mobLoad=app.loadLocalStorage.bind(app)
   app.saveLocalStorage=(name,data)=>{if(name===key&&data!==null)throw Error('fixture capacity exhausted');state.__mobSave!(name,data)}
   await manager.enablePlugin(id)
  },manifest.id,scopeKey)
  await browser.waitUntil(()=>browser.executeObsidian(({plugins})=>!plugins.phoenixStickyNotes.draftsLoading))
  await openBody(path);await $('.psn-body').setValue('keep despite quota')
  await browser.waitUntil(()=>browser.executeObsidian(({plugins})=>(plugins.phoenixStickyNotes as unknown as {storageFailed:boolean}).storageFailed))
  assert.equal(await $('.psn-body').getValue(),'keep despite quota');assert.equal((await scoped()).drafts.length,0)
  await $('.psn-body').click();await browser.keys(['Control','s'])
  await browser.waitUntil(async()=>await read(path)==='keep despite quota')

 }finally{
  await browser.executeObsidian(({app})=>{
   const state=window as Window & {__mobSave?:typeof app.saveLocalStorage;__mobLoad?:typeof app.loadLocalStorage}
   if(state.__mobSave)app.saveLocalStorage=state.__mobSave
   if(state.__mobLoad)app.loadLocalStorage=state.__mobLoad
   delete state.__mobSave;delete state.__mobLoad
  })
  await restoreDesktop()
 }
})
it('M2 unsupported mobile startup rejects missing APIs without reading or writing any draft or settings',async()=>{
 const folder='M2 Legacy Isolation',path=folder+'/Same.md',original='old base'
 await createFixture(folder,path,original);await setup(folder,{delay:60000,quickMemoEnabled:true,colorMode:'auto',colorStrategy:'random'})
 type Probe={
  load:(key:string)=>unknown;save:(key:string,data:unknown)=>void
  local:[string,string|null][];scoped:[string,unknown][]
  calls:{read:string[],write:string[]};localCalls:string[];dataCalls:string[]
  getItem:Storage['getItem'];setItem:Storage['setItem'];removeItem:Storage['removeItem'];foreign:string
  adapterRead:(path:string)=>Promise<string>;adapterWrite:(path:string,data:string,options?:unknown)=>Promise<void>
  locale:string;language:string|null
  beforeData:string;beforeFiles:string[]
 }
 const cleanup=async()=>browser.executeObsidian(async({app,obsidian},id)=>{
  const w=window as Window & {__legacyProbe?:Probe}
  const p=w.__legacyProbe
  if(!p)return
  const manager=(app as typeof app & {plugins:Manager}).plugins
  await manager.disablePlugin(id)
  Storage.prototype.getItem=p.getItem;Storage.prototype.setItem=p.setItem;Storage.prototype.removeItem=p.removeItem
  app.loadLocalStorage=p.load;app.saveLocalStorage=p.save
  app.vault.adapter.read=p.adapterRead
  app.vault.adapter.write=p.adapterWrite
  obsidian.moment.locale(p.locale)
  if(p.language===null)window.localStorage.removeItem('language');else window.localStorage.setItem('language',p.language)
  for(const [k,v] of p.local){if(v===null)window.localStorage.removeItem(k);else window.localStorage.setItem(k,v)}
  for(const [k,v] of p.scoped)app.saveLocalStorage(k,v??null)
  delete w.__legacyProbe
 },manifest.id)
 try{
  for(const [scenario,lang] of [['load','ja'],['save','en']] as const){
   await cleanup()
   await browser.executeObsidian(async({app,obsidian},id,key,path,scenario,lang,dataPath,original)=>{
    const manager=(app as typeof app & {plugins:Manager}).plugins
    await manager.disablePlugin(id)
    const load=app.loadLocalStorage.bind(app),save=app.saveLocalStorage.bind(app)
    const file=app.vault.getFileByPath(path)!
    const foreign=JSON.stringify({version:2,drafts:[{path,body:'DO NOT READ OTHER VAULT',base:original,identity:{ctime:file.stat.ctime}}],orphans:[]})
    const keys=[id+':drafts:'+app.vault.getName()]
    if(app.vault.adapter instanceof obsidian.FileSystemAdapter)keys.push(id+':drafts:'+app.vault.adapter.getBasePath())
    const local=keys.flatMap(k=>[k,k+':invalid']).map(k=>[k,window.localStorage.getItem(k)] as [string,string|null])
    const scoped=[key,key+':invalid'].map(k=>[k,load(k)] as [string,unknown])
    const calls={read:[] as string[],write:[] as string[]},localCalls:string[]=[],dataCalls:string[]=[]
    const getItem=Reflect.get(Storage.prototype,'getItem')
    const setItem=Reflect.get(Storage.prototype,'setItem')
    const removeItem=Reflect.get(Storage.prototype,'removeItem')
    const adapterRead=app.vault.adapter.read.bind(app.vault.adapter)
    const adapterWrite=app.vault.adapter.write.bind(app.vault.adapter)
    const locale=obsidian.moment.locale(),language=window.localStorage.getItem('language')
    const beforeData=await adapterRead(dataPath),beforeFiles=app.vault.getMarkdownFiles().map(f=>f.path).sort()
    const w=window as Window & {__legacyProbe?:Probe}
    w.__legacyProbe={load,save,local,scoped,calls,localCalls,dataCalls,getItem,setItem,removeItem,foreign,adapterRead,adapterWrite:adapterWrite as Probe['adapterWrite'],locale,language,beforeData,beforeFiles}
    window.localStorage.setItem('language',lang);obsidian.moment.locale(lang)
    for(const [k] of local)window.localStorage.setItem(k,foreign)
    for(const [k] of scoped)save(k,foreign)
    const selected=new Set(local.map(([k])=>k))
    Storage.prototype.getItem=function(k:string){if(this===window.localStorage&&selected.has(k))localCalls.push('read:'+k);return getItem.call(this,k)}
    Storage.prototype.setItem=function(k:string,v:string){if(this===window.localStorage&&selected.has(k))localCalls.push('write:'+k);setItem.call(this,k,v)}
    Storage.prototype.removeItem=function(k:string){if(this===window.localStorage&&selected.has(k))localCalls.push('remove:'+k);removeItem.call(this,k)}
    app.vault.adapter.read=(p)=>{if(p===dataPath)dataCalls.push('read');return adapterRead(p)}
    app.vault.adapter.write=(p,v,options)=>{if(p===dataPath)dataCalls.push('write');return adapterWrite(p,v,options)}
    app.loadLocalStorage=k=>{calls.read.push(k);return load(k) as unknown}
    app.saveLocalStorage=(k,v)=>{calls.write.push(k);save(k,v)}
    if(scenario==='load')(app as unknown as {loadLocalStorage:undefined}).loadLocalStorage=undefined
    if(scenario==='save')(app as unknown as {saveLocalStorage:undefined}).saveLocalStorage=undefined
    await manager.enablePlugin(id)
   },manifest.id,scopeKey,path,scenario,lang,dataPath,original)
   const warning=$('.psn-mobile-compatibility-warning')
   await warning.waitForDisplayed()
   const message=await warning.getText()
   assert.match(message,/1\.8\.7/)
   if(lang==='ja')assert.match(message,/使用できません.*更新/)
   else assert.match(message,/not available.*Update Obsidian/i)
   await screenshot('M2-unsupported-'+scenario+'-'+lang)
   const runtime=await browser.executeObsidian(({app,plugins},id)=>{
    const p=plugins.phoenixStickyNotes as unknown as {compatibilityBlocked:boolean;stopped:boolean;index?:unknown;preferences?:unknown;views:Set<unknown>;orphans:unknown[];desktop:{revival:{timer?:number}};drafts:{snapshots():unknown[]}}
    const commands=Object.keys((app as typeof app & {commands:{commands:Record<string,unknown>}}).commands.commands).filter(k=>k.startsWith(id+':'))
    return {blocked:p.compatibilityBlocked,stopped:p.stopped,index:!!p.index,settings:!!p.preferences,views:p.views.size,drafts:p.drafts.snapshots().length,orphans:p.orphans.length,timer:!!p.desktop.revival.timer,commands}
   },manifest.id)
   assert.deepEqual(runtime,{blocked:true,stopped:true,index:false,settings:false,views:0,drafts:0,orphans:0,timer:false,commands:[]})
   for(const selector of ['.psn-mobile','.psn-ribbon','.psn-card','.psn-body','.psn-rescue-dialog'])assert.equal(await $(selector).isExisting(),false,selector)
   // Even a stale/direct invocation cannot create a note or reveal recovery.
   const direct=await browser.executeObsidian(async({plugins})=>{
    const p=plugins.phoenixStickyNotes
    const created=await p.createSticky(undefined,true).then(()=>true,()=>false)
    const configured=await p.configure({quickMemoEnabled:true}).then(()=>true,()=>false)
    p.openRescue()
    return {created,configured}
   })
   assert.deepEqual(direct,{created:false,configured:false})
   assert.equal(await $('.psn-rescue-dialog').isExisting(),false)
   // Disabling this compatibility-only instance must not trigger recovery, backup,
   // settings migration, or an error caused by an uninitialized index.
   await browser.executeObsidian(async({app},id)=>await (app as typeof app & {plugins:Manager}).plugins.disablePlugin(id),manifest.id)
   await warning.waitForExist({reverse:true})
   const check=await browser.executeObsidian(async({app},dataPath,path)=>{
    const p=(window as Window & {__legacyProbe?:Probe}).__legacyProbe!
    return {calls:p.calls,localCalls:p.localCalls,dataCalls:p.dataCalls,
     local:p.local.every(([key])=>p.getItem.call(window.localStorage,key)===p.foreign),
     scoped:p.scoped.every(([key])=>p.load(key)===p.foreign),
     settings:(await p.adapterRead(dataPath))===p.beforeData,
     sameFiles:JSON.stringify(app.vault.getMarkdownFiles().map(f=>f.path).sort())===JSON.stringify(p.beforeFiles),
     note:await p.adapterRead(path)}
   },dataPath,path)
   console.log('M2 mobile compatibility block',scenario,check.calls,check.dataCalls)
   assert.equal(check.local,true);assert.equal(check.scoped,true);assert.deepEqual(check.localCalls,[])
   assert.deepEqual([...check.calls.read,...check.calls.write].filter(k=>k.startsWith(manifest.id+':drafts:')),[])
   assert.deepEqual(check.dataCalls,[]);assert.equal(check.settings,true);assert.equal(check.sameFiles,true);assert.equal(check.note,original)
  }
 }finally{await cleanup().catch(()=>{});await restoreDesktop()}
})
it('M2 mobile composition is retained through visibility change without saving provisional text or stale color',async()=>{
 const folder='M2 Composition',path=folder+'/Compose.md'
 await createFixture(folder,path,'元の本文');await setup(folder,{colorMode:'auto',colorStrategy:'random',delay:100})
 try{
  await openBody(path)
  await browser.execute(()=>{
   const el=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'へんかん'}))
   el.value='変換中';el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'変換中'}))
  })
  await browser.waitUntil(async()=>(await scoped()).drafts.some(d=>d.body==='変換中'))
  await visibility(true);await browser.pause(2300)
  assert.equal(await read(path),'元の本文');assert.equal((await scoped()).drafts[0].body,'変換中')
  await visibility(false)
  assert.equal(await $('.psn-body').getValue(),'変換中');assert.equal(await read(path),'元の本文')
  await screenshot('M2-mobile-composition')
  await browser.execute(()=>{
   const el=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'変換中'}))
  })
  await $('.psn-body').click();await browser.keys(['Control','s'])
  await browser.waitUntil(async()=>{const text=await read(path);return text.includes('変換中')&&/color:/.test(text)})
  assert.equal((await scoped()).drafts.length,0)
 }finally{await clearVisibility();await restoreDesktop()}
})


async function narrowWidth(width:number){
 await browser.execute(width=>{
  const root=document.querySelector<HTMLElement>('.psn-mobile')!
  root.style.width=width+'px';root.style.maxWidth='none';root.style.boxSizing='border-box'
 },width)
 await browser.waitUntil(()=>browser.execute(width=>Math.abs(document.querySelector<HTMLElement>('.psn-mobile')!.getBoundingClientRect().width-width)<2,width))
}
async function touchTap(selector:string){
 await $(selector).waitForClickable()
 let prior=''
 await browser.waitUntil(async()=>{
  const r=await browser.execute(selector=>{const b=document.querySelector(selector)!.getBoundingClientRect();return [b.left,b.top,b.width,b.height].map(Math.round).join(',')},selector)
  const stable=r===prior;prior=r;return stable
 },{interval:75})
 const pos=await browser.execute(selector=>{
  const r=document.querySelector<HTMLElement>(selector)!.getBoundingClientRect()
  return {x:Math.round((r.left+r.right)/2),y:Math.round((r.top+r.bottom)/2)}
 },selector)
 await browser.performActions([{type:'pointer',id:'finger',parameters:{pointerType:'touch'},actions:[
  {type:'pointerMove',duration:0,x:pos.x,y:pos.y},{type:'pointerDown',button:0},{type:'pause',duration:70},{type:'pointerUp',button:0}
 ]}]);await browser.releaseActions()
}
async function touchScroll(selector:string){
 const r=await browser.execute(selector=>{
  const b=document.querySelector<HTMLElement>(selector)!.getBoundingClientRect()
  return {left:b.left,right:b.right,top:b.top,bottom:b.bottom}
 },selector)
 const y=Math.round((r.top+r.bottom)/2)
 await browser.performActions([{type:'pointer',id:'finger',parameters:{pointerType:'touch'},actions:[
  {type:'pointerMove',duration:0,x:Math.round(r.right-20),y},{type:'pointerDown',button:0},
  {type:'pointerMove',duration:350,x:Math.round(r.left+20),y},{type:'pointerUp',button:0}
 ]}]);await browser.releaseActions()
}
const allFeatures={searchEnabled:true,filterEnabled:true,sortEnabled:true,colorEnabled:true,pinEnabled:true,bodyCopy:true,archiveEnabled:true,promotionEnabled:true,quickMemoEnabled:true}
// Test-only control of the real PC emulator window, never part of the plugin.
const hostBounds=(box?:Bounds)=>browser.execute(box=>{
 const native=(window as unknown as {require:(name:'electron')=>{remote:{getCurrentWindow():{getBounds():Bounds;setBounds(box:Bounds):void}}}}).require('electron').remote.getCurrentWindow()
 const before=native.getBounds();if(box)native.setBounds(box)
 return before
},box??null)
it('M3 mobile card header tap, direct body tap, one expanded row, 44px actions, scroll, save and resize preservation',async()=>{
 const folder='M3 Touch',a=folder+'/Alpha.md',b=folder+'/Beta.md',renamed=folder+'/改名.md'
 await createFixture(folder,a,'---\ncolor: blue\n---\nfirst');await createFixture(folder,b,'second')
 await setup(folder,{...allFeatures,notePins:[a]})
 const oldSize=await hostBounds()
 try{
  await narrowWidth(320);await card(a).waitForDisplayed()
  const sel=(path:string,suffix:string)=>'.psn-card[data-path="'+path+'"] '+suffix
  assert.equal(await card(a).$('.psn-actions').isDisplayed(),false);assert.equal(await card(b).$('.psn-actions').isDisplayed(),false)
  assert.equal(await card(a).$('.psn-mobile-pinned').isDisplayed(),true)
  await screenshot('M3-mobile-collapsed')
  await touchTap(sel(a,'.psn-mobile-heading'))
  await card(a).$('.psn-actions').waitForDisplayed();assert.equal(await card(b).$('.psn-actions').isDisplayed(),false)
  assert.equal(await $('.psn-body').isExisting(),false);assert.equal(await card(a).$('.psn-mobile-heading').getAttribute('aria-expanded'),'true')
  const buttons=await browser.execute(path=>{
   const row=document.querySelector<HTMLElement>('.psn-card[data-path="'+path+'"] .psn-actions')!
   const all=[...row.querySelectorAll<HTMLElement>('button')]
   return {order:all.map(b=>[...b.classList].find(c=>c.startsWith('psn-'))?.slice(4)),
    widths:all.map(b=>b.getBoundingClientRect().width),heights:all.map(b=>b.getBoundingClientRect().height),
    gap:getComputedStyle(row).gap,rows:new Set(all.map(b=>b.getBoundingClientRect().top)).size,overflow:row.scrollWidth>row.clientWidth}
  },a)
  assert.deepEqual(buttons.order,['palette','book-open','copy','note-pin','archive','promote','trash-2'])
  assert.ok(buttons.widths.every(x=>x>=43.5)&&buttons.heights.every(x=>x>=43.5));assert.equal(buttons.gap,'2px');assert.equal(buttons.rows,1);assert.ok(buttons.overflow)
  await screenshot('M3-mobile-expanded')
  const row=sel(a,'.psn-actions')
  await touchScroll(row)
  await browser.waitUntil(()=>browser.execute(row=>document.querySelector<HTMLElement>(row)!.scrollLeft>1,row))
  await browser.execute(row=>{const el=document.querySelector<HTMLElement>(row)!;el.querySelector<HTMLButtonElement>('.psn-trash-2')!.focus()},row)
  await browser.waitUntil(()=>browser.execute(row=>{
   const el=document.querySelector<HTMLElement>(row)!,r=el.getBoundingClientRect(),b=el.querySelector('.psn-trash-2')!.getBoundingClientRect()
   return b.left>=r.left-1&&b.right<=r.right+1
  },row))
  await screenshot('M3-mobile-last-action')
  // Header and add stay visible while the independent feature strip is scrolled.
  const before=await browser.execute(()=>['.psn-location-select','.psn-add'].map(s=>document.querySelector(s)!.getBoundingClientRect().x))
  await touchScroll('.psn-tools')
  const after=await browser.execute(()=>['.psn-location-select','.psn-add'].map(s=>document.querySelector(s)!.getBoundingClientRect().x))
  assert.deepEqual(after,before)
  await touchTap(sel(a,'.psn-mobile-heading'));await card(a).$('.psn-actions').waitForDisplayed({reverse:true})
  await touchTap(sel(b,'.psn-mobile-heading'));assert.equal(await card(a).$('.psn-actions').isDisplayed(),false)
  await touchTap(sel(a,'.psn-preview'));await card(a).$('.psn-body').waitForDisplayed()
  assert.equal(await card(a).$('.psn-title').isDisplayed(),false)
  assert.equal(await card(a).$('.psn-done').isDisplayed(),true)
  await $('.psn-body').setValue('日本語の入力')
  await browser.execute(()=>{const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!;body.focus();body.setSelectionRange(1,3)})
  await hostBounds({...oldSize,width:Math.max(800,oldSize.width),height:Math.max(520,oldSize.height-140)})
  await browser.waitUntil(async()=>Math.abs((await hostBounds()).height-Math.max(520,oldSize.height-140))<3)
  assert.deepEqual(await browser.execute(()=>{
   const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   return {value:body.value,start:body.selectionStart,end:body.selectionEnd}
  }),{value:'日本語の入力',start:1,end:3})
  await touchTap(sel(a,'.psn-mobile-name-edit'));await card(a).$('.psn-title').waitForDisplayed()
  await $('.psn-title').setValue('改名')
  assert.ok(await browser.executeObsidian(({app},path)=>!!app.vault.getFileByPath(path),a))
  await touchTap(sel(a,'.psn-done'))
  await card(renamed).waitForDisplayed()
  assert.equal(await read(renamed),'---\ncolor: blue\n---\n日本語の入力');assert.equal(await card(renamed).$('.psn-actions').isDisplayed(),false)
  await touchTap(sel(renamed,'.psn-preview'));await $('.psn-body').waitForDisplayed();await $('.psn-body').setValue('failed draft')
  await failNextWrite(renamed)
  await touchTap(sel(b,'.psn-mobile-heading'));await $('.psn-retry').waitForDisplayed()
  assert.equal(await card(renamed).$('.psn-body').getValue(),'failed draft')
  assert.equal(await card(b).$('.psn-actions').isDisplayed(),false)
  await $('.psn-retry').click();await browser.waitUntil(async()=>await read(renamed)==='---\ncolor: blue\n---\nfailed draft')
  await touchTap(sel(renamed,'.psn-done'));await card(renamed).$('.psn-body').waitForExist({reverse:true})
  await hostBounds({...oldSize,width:Math.max(1280,oldSize.width)})
  await browser.execute(()=>{
   const root=document.querySelector<HTMLElement>('.psn-mobile')!
   const drawer=root.closest<HTMLElement>('.workspace-drawer')
   if(drawer){drawer.style.width='680px';drawer.style.maxWidth='none'}
  })
  await narrowWidth(640)
  await browser.waitUntil(()=>browser.execute(()=>document.querySelector('.psn-mobile')!.classList.contains('psn-mobile-wide')))
  // Geometry-only broad drawer simulation, not an iPad physical test.
  await browser.execute(path=>document.querySelector<HTMLButtonElement>('.psn-card[data-path="'+path+'"] .psn-mobile-heading')!.click(),renamed)
  await browser.waitUntil(()=>browser.execute(path=>{
   const c=document.querySelector<HTMLElement>('.psn-card[data-path="'+path+'"]')!
   const row=c.querySelector<HTMLElement>('.psn-mobile-heading-row')!.getBoundingClientRect(),actions=c.querySelector<HTMLElement>('.psn-actions')!.getBoundingClientRect()
   return Math.abs(row.top-actions.top)<2
  },renamed))
  await browser.waitUntil(()=>browser.execute(()=>!Array.from(document.querySelectorAll('.notice')).some(n=>n.textContent?.includes('fixture write rejection'))))
  await screenshot('M3-wide-row')
 }finally{
  await hostBounds(oldSize)
  await restoreDesktop()
 }
})

it('M3 keyboard-height regression: Done stays inside the list below the filter-restoration banner and keeps selection',async()=>{
 const folder='M3 Keyboard',path=folder+'/Phone.md'
 await createFixture(folder,folder+'/A.md','---\ncolor: blue\n---\nalpha')
 await createFixture(folder,folder+'/Z.md','zeta')
 await createFixture(folder,folder+'/ZZ.md','omega')
 await setup(folder,{...allFeatures,order:'title',template:'Phone',delay:100})
 try{
  await $('.psn-filters').scrollIntoView();await touchTap('.psn-filters')
  await $('.psn-filter[data-value="blue"]').scrollIntoView();await touchTap('.psn-filter[data-value="blue"]')
  await touchTap('.psn-filters');await touchTap('.psn-add')
  await card(path).$('.psn-body').waitForDisplayed()
  await $('.psn-filter-message').waitForDisplayed()
  await $('.psn-body').setValue('persist keyboard selection')
  const clipped=await browser.execute(()=>{
   const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list')!
   const done=document.querySelector<HTMLElement>('.psn-done:not([hidden])')!
   const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   body.focus();body.setSelectionRange(2,5)
   // Reproduce Android's list-height collapse and the focused editor's native scroll.
   list.style.height='330px';list.style.flex='0 0 330px'
   list.scrollTop+=done.getBoundingClientRect().top-list.getBoundingClientRect().top+24
   return done.getBoundingClientRect().top<list.getBoundingClientRect().top-5
  })
  assert.ok(clipped,'fixture must reproduce a clipped Done button')
  await browser.waitUntil(()=>browser.execute(()=>{
   const list=document.querySelector('.psn-mobile .psn-list')!.getBoundingClientRect()
   const done=document.querySelector('.psn-done:not([hidden])')!.getBoundingClientRect()
   const body=document.querySelector('.psn-body')!.getBoundingClientRect()
   return done.top>=list.top-1&&done.bottom<=list.bottom+1&&body.bottom<=list.bottom+2
  }))
  assert.deepEqual(await browser.execute(()=>{
   const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   return {value:body.value,start:body.selectionStart,end:body.selectionEnd}
  }),{value:'persist keyboard selection',start:2,end:5})
  await screenshot('M3-keyboard-done-visible')
  await touchTap('.psn-done:not([hidden])');await card(path).$('.psn-body').waitForExist({reverse:true})
  await browser.waitUntil(async()=>await read(path)==='persist keyboard selection')
 }finally{
  await browser.execute(()=>{const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list');if(list){list.style.removeProperty('height');list.style.removeProperty('flex')}})
  await restoreDesktop()
 }
})
it('M3 late keyboard pan after filtered quick memo keeps Done visible without losing selection',async()=>{
 const folder='M3 Quick Keyboard',path=folder+'/Phone.md',match=folder+'/A.md'
 await createFixture(folder,match,'alpha')
 await createFixture(folder,folder+'/Z.md','zeta')
 await createFixture(folder,folder+'/ZZ.md','omega')
 await setup(folder,{...allFeatures,order:'title',template:'Phone',delay:100})
 try{
  await touchTap('.psn-search-toggle');await $('.psn-search').setValue('alpha')
  await card(match).waitForDisplayed()
  await browser.executeObsidian(({app})=>app.workspace.rightSplit.collapse())
  await browser.waitUntil(()=>browser.executeObsidian(({app})=>app.workspace.rightSplit.collapsed))
  await browser.executeObsidianCommand(manifest.id+':quick-memo')
  await card(path).$('.psn-body').waitForDisplayed()
  await $('.psn-filter-message').waitForDisplayed()
  await card(path).$('.psn-body').setValue('late quick memo input')
  await browser.execute(()=>{
   const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list')!
   const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   body.focus({preventScroll:true});body.setSelectionRange(2,5)
   list.style.height='330px';list.style.flex='0 0 330px'
  })
  // A real WebView can pan to the textarea after its initial keyboard resize.
  // Wait beyond the previous 160 ms correction, then simulate only that pan.
  await browser.pause(260)
  const clipped=await browser.execute(()=>{
   const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list')!
   const done=document.querySelector<HTMLElement>('.psn-done:not([hidden])')!
   list.scrollTop+=done.getBoundingClientRect().top-list.getBoundingClientRect().top+25
   return done.getBoundingClientRect().top<list.getBoundingClientRect().top-5
  })
  assert.ok(clipped,'late host pan must clip Done before correction')
  await browser.waitUntil(()=>browser.execute(()=>{
   const list=document.querySelector('.psn-mobile .psn-list')!.getBoundingClientRect()
   const done=document.querySelector('.psn-done:not([hidden])')!.getBoundingClientRect()
   const body=document.querySelector('.psn-body')!.getBoundingClientRect()
   return done.top>=list.top-1&&done.bottom<=list.bottom+1&&body.bottom<=list.bottom+2
  }))
  assert.deepEqual(await browser.execute(()=>{
   const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   return {value:body.value,start:body.selectionStart,end:body.selectionEnd}
  }),{value:'late quick memo input',start:2,end:5})
  await screenshot('M3-quick-late-keyboard-done-visible')
  await touchTap('.psn-done:not([hidden])')
  await browser.waitUntil(async()=>await read(path)==='late quick memo input')
  await $('.psn-restore-filters').waitForClickable();await touchTap('.psn-restore-filters')
  await browser.waitUntil(async()=>await $('.psn-search').getValue()==='alpha'&&await card(match).isDisplayed()&&!await card(path).isDisplayed())
 }finally{
  await browser.execute(()=>{const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list');if(list){list.style.removeProperty('height');list.style.removeProperty('flex')}})
  await restoreDesktop()
 }
})
it('M3 very short keyboard height keeps focused body visible and restores Done without changing selection',async()=>{
 const folder='M3 Short Keyboard',path=folder+'/Keep.md'
 await createFixture(folder,path,'original')
 await setup(folder,{...allFeatures,delay:100})
 try{
  await touchTap('.psn-card[data-path="'+path+'"] .psn-preview');await $('.psn-body').waitForDisplayed()
  await $('.psn-body').setValue('landscape visible cursor')
  await browser.execute(()=>{
   const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list')!
   const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   body.focus();body.setSelectionRange(10,10)
   list.style.height='64px';list.style.flex='0 0 64px'
  })
  await browser.waitUntil(()=>browser.execute(()=>{
   const list=document.querySelector('.psn-mobile .psn-list')!.getBoundingClientRect()
   const body=document.querySelector('.psn-body')!.getBoundingClientRect()
   return body.top>=list.top-2&&body.bottom<=list.bottom+2
  }))
  assert.deepEqual(await browser.execute(()=>{
   const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   return {value:body.value,start:body.selectionStart,end:body.selectionEnd}
  }),{value:'landscape visible cursor',start:10,end:10})
  await screenshot('M3-short-keyboard-body-visible')
  await browser.keys('X')
  assert.equal(await $('.psn-body').getValue(),'landscape Xvisible cursor')
  await browser.execute(()=>{
   const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list')!
   list.style.removeProperty('height');list.style.removeProperty('flex')
  })
  await browser.waitUntil(()=>browser.execute(()=>{
   const list=document.querySelector('.psn-mobile .psn-list')!.getBoundingClientRect()
   const done=document.querySelector('.psn-done:not([hidden])')!.getBoundingClientRect()
   return done.top>=list.top-1&&done.bottom<=list.bottom+1
  }))
  await touchTap('.psn-done:not([hidden])')
  await browser.waitUntil(async()=>await read(path)==='landscape Xvisible cursor')
 }finally{
  await browser.execute(()=>{const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list');if(list){list.style.removeProperty('height');list.style.removeProperty('flex')}})
  await restoreDesktop()
 }
})
it('M3 creation matrix: plus and quick memo with 4 filter states, actual input, drawer reopening and repeat guard',async()=>{
 const cases=(['plus','quick'] as const).flatMap(entry=>[[false,false],[true,false],[false,true],[true,true]].map(([search,color],i)=>({entry,search,color,folder:'M3 Create '+entry+' '+i})))
 for(const c of cases)await createFixture(c.folder,c.folder+'/会議.md','---\ncolor: blue\n---\n会議の予定')
 await setup(cases[0].folder,{...allFeatures,folders:cases.map(c=>c.folder),template:'Phone',delay:100})
 try{
  for(const c of cases){
   const old=c.folder+'/会議.md',created=c.folder+'/Phone.md'
   await configure({folder:c.folder})
   await card(old).waitForDisplayed()
   if(c.search){
    await $('.psn-search-toggle').scrollIntoView();await touchTap('.psn-search-toggle')
    await $('.psn-search').setValue('会議')
    await browser.execute(()=>{(window as Window & {__oldSearch?:HTMLInputElement}).__oldSearch=document.querySelector<HTMLInputElement>('.psn-search')!})
   }
   if(c.color){
    await $('.psn-filters').scrollIntoView();await touchTap('.psn-filters')
    await $('.psn-filter[data-value="blue"]').scrollIntoView()
    await touchTap('.psn-filter[data-value="blue"]')
    assert.equal(await $('.psn-filter-count').getText(),'1')
    await touchTap('.psn-filters')
   }
   if(c.entry==='plus')await touchTap('.psn-add')
   else {
    await browser.executeObsidian(({app})=>app.workspace.rightSplit.collapse())
    await browser.waitUntil(()=>browser.executeObsidian(({app})=>app.workspace.rightSplit.collapsed))
    // Same command the palette invokes; invoke twice in one turn for duplicate protection.
    await browser.executeObsidian(({app},id)=>{
     const commands=(app as typeof app & {commands:{executeCommandById(id:string):boolean}}).commands
     commands.executeCommandById(id+':quick-memo');commands.executeCommandById(id+':quick-memo')
    },manifest.id)
   }
   await card(created).waitForDisplayed()
   await card(created).$('.psn-body').waitForDisplayed()
   assert.equal(await browser.executeObsidian(({app})=>app.workspace.rightSplit.collapsed),false)
   if(c.search||c.color){
    assert.ok(await $('.psn-filter-message').isDisplayed())
    await browser.execute(()=>{
     const input=(window as Window & {__oldSearch?:HTMLInputElement}).__oldSearch
     if(input){input.value='old query';input.dispatchEvent(new Event('change',{bubbles:true}));delete (window as Window & {__oldSearch?:HTMLInputElement}).__oldSearch}
    })
    assert.equal(await $('.psn-search').getValue(),'')
    assert.equal(await $('.psn-filter-count').isDisplayed(),false)
   }else assert.equal(await $('.psn-filter-message').isDisplayed(),false)
   // Physical mobile keyboard is untested; the actual emulated app takes the first Japanese input.
   if(!await card(created).$('.psn-body').isFocused())await touchTap('.psn-card[data-path="'+created+'"] .psn-body')
   await browser.keys('電話番号')
   assert.equal(await card(created).$('.psn-body').getValue(),'電話番号')
   await touchTap('.psn-card[data-path="'+created+'"] .psn-done')
   await browser.waitUntil(async()=>await read(created)==='電話番号')
   const files=await browser.executeObsidian(({app},folder)=>app.vault.getMarkdownFiles().filter(f=>f.path.startsWith(folder+'/')).map(f=>f.path).sort(),c.folder)
   assert.deepEqual(files,[old,created].sort())
   assert.equal(await read(old),'---\ncolor: blue\n---\n会議の予定')
   if(c.search&&c.color)await screenshot('M3-new-'+c.entry)
  }
 }finally{await restoreDesktop()}
})


async function exists(path:string){return browser.executeObsidian(({app},path)=>!!app.vault.getFileByPath(path),path)}

const options=()=>browser.executeObsidian(({plugins})=>plugins.phoenixStickyNotes.options)
let preferencesMain:string|undefined
async function openPreferences(){
 preferencesMain=await browser.getWindowHandle()
 await browser.executeObsidian(({app},id)=>{
  const panel=(app as typeof app & {setting:{open():void;openTabById(id:string):void}}).setting
  panel.open();panel.openTabById(id)
 },manifest.id)
 await browser.waitUntil(async()=>await $('.psn-folders').isExisting()||(await browser.getWindowHandles()).length>1)
 const others=(await browser.getWindowHandles()).filter(h=>h!==preferencesMain)
 if(others.length)await browser.switchToWindow(others[0])
 await $('.psn-folders.psn-settings-mobile').waitForDisplayed()
}
async function closePreferences(){
 if(preferencesMain&&await browser.getWindowHandle()!==preferencesMain)await browser.switchToWindow(preferencesMain)
 await browser.executeObsidian(({app})=>(app as typeof app & {setting:{close():void}}).setting.close())
 await browser.executeObsidianCommand(manifest.id+':show')
 await $('.psn-mobile').waitForDisplayed()
}
async function viewportHeight(height?:number){
 await browser.execute(height=>{
  const viewport=window.visualViewport!
  if(typeof height==='number')Object.defineProperty(viewport,'height',{configurable:true,value:height})
  else Reflect.deleteProperty(viewport,'height')
  viewport.dispatchEvent(new Event('resize'))
 },height??null)
}
async function mobileAction(path:string,action:string){
 await card(path).waitForDisplayed()
 const heading='.psn-card[data-path="'+path+'"] .psn-mobile-heading'
 const button='.psn-card[data-path="'+path+'"] .psn-'+action
 if(!await $(button).isDisplayed())await touchTap(heading)
 await browser.execute(button=>document.querySelector<HTMLElement>(button)!.scrollIntoView({block:'nearest',inline:'nearest'}),button)
 await touchTap(button)
}
it('M4 mobile settings: paired archive layouts, native folder suggestions in keyboard-height viewport, direct paths and toggles',async()=>{
 const folder='M4 Setting',archive='M4 Archive Chosen',extra='M4 Extra'
 await createFixture(folder,folder+'/Keep.md','keep')
 await createFixture(archive,archive+'/Anchor.md','archive')
 await createFixture(extra,extra+'/Anchor.md','extra')
 await setup(folder,{...allFeatures})
 try{
  await openPreferences()
  const first=await browser.executeObsidian(({plugins})=>{
   const preferences=(plugins.phoenixStickyNotes as unknown as {preferences:{getSettingDefinitions():{id:string}[]}}).preferences
   return preferences.getSettingDefinitions().map(s=>s.id)
  })
  assert.equal(first[0],'toppings');assert.ok(!first.includes('phoenix'))
  await $('.psn-folder-list').scrollIntoView()
  await browser.execute(()=>{
   const list=document.querySelector<HTMLElement>('.psn-folder-list')!
   list.style.width='290px';list.style.maxWidth='none'
  })
  const narrow=await browser.execute(()=>{
   const row=document.querySelector<HTMLElement>('.psn-folder-row.psn-with-archive')!
   const source=row.querySelector<HTMLInputElement>('.psn-folder-input')!.getBoundingClientRect()
   const archive=row.querySelector<HTMLInputElement>('.psn-archive-path')!.getBoundingClientRect()
   return {below:archive.top>=source.bottom,contained:archive.right<=row.getBoundingClientRect().right+1,
    heights:[source.height,archive.height]}
  })
  assert.ok(narrow.below&&narrow.contained&&narrow.heights.every(h=>h>=43.5))
  await screenshot('M4-settings-stacked')
  await browser.execute(()=>document.querySelector<HTMLElement>('.psn-folder-list')!.style.width='600px')
  await browser.waitUntil(()=>browser.execute(()=>getComputedStyle(document.querySelector('.psn-folder-row.psn-with-archive .psn-archive-field')!).gridRowStart==='1'))
  await browser.execute(()=>document.querySelector<HTMLElement>('.psn-folder-list')!.style.width='290px')
  const input=$('.psn-archive-path')
  await input.scrollIntoView();await input.click();await input.setValue('M4 Archive Cho')
  await $('.psn-mobile-folder-suggest .suggestion-item').waitForDisplayed()
  await viewportHeight(330)
  await browser.waitUntil(()=>browser.execute(()=>{
   const popup=document.querySelector<HTMLElement>('.psn-mobile-folder-suggest')!,r=popup.getBoundingClientRect()
   return r.height>0&&r.bottom<=window.visualViewport!.offsetTop+window.visualViewport!.height+1
  }))
  assert.equal(await $('.psn-mobile-folder-suggest .suggestion-item').getText(),archive)
  await screenshot('M4-folder-suggestion-keyboard-height')
  await touchTap('.psn-mobile-folder-suggest .suggestion-item')
  await browser.waitUntil(async()=>(await options()).archiveFolders[folder]===archive)
  await viewportHeight()
  await input.click();await input.setValue('M4 New Archive');await browser.keys('Enter')
  await browser.waitUntil(async()=>(await options()).archiveFolders[folder]==='M4 New Archive')
  await input.click();await input.setValue('M4 Archive Cho')
  await $('.psn-mobile-folder-suggest .suggestion-item').waitForDisplayed();await touchTap('.psn-mobile-folder-suggest .suggestion-item')
  await browser.waitUntil(async()=>(await options()).archiveFolders[folder]===archive)
  await $('.psn-folder-add').scrollIntoView();await touchTap('.psn-folder-add')
  await $('.psn-folder-draft input').setValue('M4 Extra')
  await $('.psn-mobile-folder-suggest .suggestion-item').waitForDisplayed();await touchTap('.psn-mobile-folder-suggest .suggestion-item')
  await browser.waitUntil(async()=>(await options()).folders.includes(extra))
  assert.equal((await options()).folder,folder);assert.equal((await options()).archiveFolders[folder],archive)
  await closePreferences()
 }finally{await viewportHeight().catch(()=>{});if(preferencesMain&&(await browser.getWindowHandles()).includes(preferencesMain))await browser.switchToWindow(preferencesMain);await closePreferences().catch(()=>{});await restoreDesktop()}
})
it('M4 mobile organization: archive and restore, move name/path conflict and link/YAML protection, copy denial and delete cancel',async()=>{
 const folder='M4 Organize',archive='M4 Stored',dest='M4 Destination',path=folder+'/Keep.md',moved=dest+'/Moved.md',archived=archive+'/Keep.md'
 const note='---\r\ncolor: blue\r\ncustom: "keep" # comment\r\n---\r\n本文\r\n'
 await createFixture(folder,path,note);await createFixture(archive,archive+'/Anchor.md','archive')
 await createFixture(dest,dest+'/Conflict.md','do not overwrite')
 await createFixture('','M4 Incoming.md','[['+path.replace(/\.md$/,'')+'|memo]]')
 await setup(folder,{...allFeatures,archiveFolders:{[folder]:archive},delay:100})
 const original=await read(path)
 try{
  await mobileAction(path,'note-pin');await browser.waitUntil(async()=>(await options()).notePins.includes(path))
  await mobileAction(path,'archive')
  await browser.waitUntil(async()=>await exists(archived)&&!await exists(path))
  // Obsidian's own link-update decision is shown on a first move in this fixture.
  await browser.waitUntil(async()=>await $('.modal').isDisplayed()||(await options()).archives.some(e=>e.from===path&&e.to===archived))
  const linkUpdate=await $$('.modal button').filter(async button=>/^(Always update|常に更新)$/.test(await button.getText()))
  if(linkUpdate.length){
   await screenshot('M4-native-link-update')
   await linkUpdate[0].click()
  }
  await browser.waitUntil(async()=>(await options()).archives.some(e=>e.from===path&&e.to===archived))
  assert.equal(await read(archived),original)
  await browser.execute(()=>document.querySelector<HTMLElement>('.psn-open-archive')!.scrollIntoView({block:'nearest',inline:'nearest'}))
  await touchTap('.psn-open-archive');await $('.psn-archive-modal').waitForDisplayed()
  await screenshot('M4-mobile-archive')
  await touchTap('.psn-restore')
  await browser.waitUntil(async()=>await exists(path)&&!await exists(archived))
  assert.equal(await read(path),original);await browser.keys('Escape')
  await mobileAction(path,'promote');await $('.psn-promotion-dialog').waitForDisplayed()
  await $('.psn-promotion-folder').click();await $('.psn-promotion-folder').setValue('M4 Dest')
  await $('.suggestion-item').waitForDisplayed()
  await $('.psn-mobile-folder-suggest .suggestion-item').waitForDisplayed();await touchTap('.psn-mobile-folder-suggest .suggestion-item')
  await $('.psn-promotion-name').setValue('Conflict.md')
  assert.match(await $('.psn-promotion-path').getText(),/M4 Destination\/Conflict\.md/)
  await touchTap('.psn-promotion-move')
  await browser.waitUntil(async()=>/already exists|同名/.test(await $('.psn-promotion-status').getText()))
  assert.equal(await read(dest+'/Conflict.md'),'do not overwrite');assert.equal(await read(path),original)
  await $('.psn-promotion-name').setValue('Moved.md')
  assert.match(await $('.psn-promotion-path').getText(),/M4 Destination\/Moved\.md/)
  await screenshot('M4-mobile-promotion')
  await touchTap('.psn-promotion-move')
  await browser.waitUntil(async()=>await exists(moved)&&!await exists(path))
  assert.equal(await read(moved),original)
  await browser.waitUntil(async()=>(await read('M4 Incoming.md')).includes('Moved'))
  assert.ok(!(await options()).notePins.includes(path))
  assert.ok(!(await options()).archives.some(e=>e.from===path))
  await $('.psn-promotion-open').waitForDisplayed();await touchTap('.psn-promotion-open')
  await browser.waitUntil(()=>browser.executeObsidian(({app},path)=>app.workspace.getLeavesOfType('markdown').some(l=>l.getViewState().state?.file===path),moved))
  const copyPath=folder+'/Copy.md'
  await createFixture(folder,copyPath,'---\ncolor: red\n---\nコピー本文')
  await browser.executeObsidianCommand(manifest.id+':show');await card(copyPath).waitForDisplayed()
  // In emulation, mock the browser clipboard entry; never read or modify the user's clipboard.
  await browser.execute(()=>{
   const state=window as Window & {__mobClipboardDescriptor?:PropertyDescriptor;__mobCopied?:string;__mobReject?:boolean}
   state.__mobClipboardDescriptor=Object.getOwnPropertyDescriptor(navigator.clipboard,'writeText')
   state.__mobReject=false
   navigator.clipboard.writeText=async(text:string)=>{
    if(state.__mobReject)throw Error('fixture clipboard refused');state.__mobCopied=text
   }
   state.__mobCopied=''
  })
  await mobileAction(copyPath,'copy')
  await browser.waitUntil(()=>browser.execute(()=>(window as Window & {__mobCopied?:string}).__mobCopied==='コピー本文'))
  await browser.execute(()=>(window as Window & {__mobReject?:boolean}).__mobReject=true)
  await mobileAction(copyPath,'copy')
  await browser.waitUntil(()=>browser.execute(()=>[...document.querySelectorAll('.notice')].some(n=>/Clipboard unavailable|クリップボードを利用できません/.test(n.textContent??''))))
  assert.equal(await browser.execute(()=>(window as Window & {__mobCopied?:string}).__mobCopied),'コピー本文')
  await browser.waitUntil(()=>browser.execute(()=>![...document.querySelectorAll('.notice')].some(n=>/Clipboard unavailable|クリップボードを利用できません/.test(n.textContent??''))))
  await mobileAction(copyPath,'trash-2');await $('.psn-trash-dialog').waitForDisplayed()
  assert.match(await $('.psn-trash-dialog').getText(),/元のノートも削除|original Markdown note.*deleted|original note.*deleted/i)
  await browser.keys('Escape');await $('.psn-trash-dialog').waitForExist({reverse:true})
  assert.equal(await read(copyPath),'---\ncolor: red\n---\nコピー本文')
  await mobileAction(copyPath,'trash-2');await $('.psn-trash-dialog').waitForDisplayed()
  await touchTap('.psn-trash-dialog .modal-button-container button:first-child')
  assert.equal(await exists(copyPath),true)
 }finally{
  await browser.execute(()=>{
   const state=window as Window & {__mobClipboardDescriptor?:PropertyDescriptor;__mobCopied?:string;__mobReject?:boolean}
   if(state.__mobCopied!==undefined){
    if(state.__mobClipboardDescriptor)Object.defineProperty(navigator.clipboard,'writeText',state.__mobClipboardDescriptor)
    else Reflect.deleteProperty(navigator.clipboard,'writeText')
   }
   delete state.__mobClipboardDescriptor;delete state.__mobCopied;delete state.__mobReject
  })
  await restoreDesktop()
 }
})

it('M4 mobile color modes, all strategies and interruption preserve manual colors without duplicate writes',async()=>{
 const folder='M4 Colors',manual=folder+'/Manual.md',off=folder+'/Off.md'
 const strategies=['content','impression','similarity','random'] as const
 const paths=strategies.map(s=>folder+'/'+s+'.md')
 await createFixture(folder,manual,'---\ncolor: red\n---\nmanual')
 await createFixture(folder,off,'initial')
 for(const path of paths)await createFixture(folder,path,'initial')
 await setup(folder,{...allFeatures,colorMode:'off',delay:100})
 try{
  await browser.executeObsidian(async({app},path)=>{await app.vault.modify(app.vault.getFileByPath(path)!,'meeting urgent')},off)
  await browser.pause(2200);assert.equal(await read(off),'meeting urgent')
  await configure({colorMode:'suggest',colorStrategy:'content'})
  await mobileAction(off,'palette')
  await browser.waitUntil(async()=>await $('.menu').isDisplayed())
  assert.equal(await read(off),'meeting urgent');await browser.keys('Escape')
  await browser.executeObsidian(({app},folder)=>{
   const manager=app.fileManager
   const original=manager.processFrontMatter.bind(manager)
   const state=window as Window & {__mobColorWrites?:Record<string,number>;__mobColorProc?:typeof manager.processFrontMatter}
   state.__mobColorWrites={};state.__mobColorProc=original
   manager.processFrontMatter=(file,fn,opts)=>{
    if(file.path.startsWith(folder+'/'))state.__mobColorWrites![file.path]=(state.__mobColorWrites![file.path]??0)+1
    return original(file,fn,opts)
   }
  },folder)
  const counts=()=>browser.execute(()=>(window as Window & {__mobColorWrites?:Record<string,number>}).__mobColorWrites??{})
  for(const [index,strategy] of strategies.entries()){
   const path=paths[index]
   await configure({colorMode:'auto',colorStrategy:strategy})
   await browser.executeObsidian(async({app},path,manual,strategy)=>{
    await app.vault.modify(app.vault.getFileByPath(path)!,'urgent meeting and happy idea '+strategy)
    await app.vault.modify(app.vault.getFileByPath(manual)!,'---\ncolor: red\n---\nmanual '+strategy)
   },path,manual,strategy)
   await visibility(true)
   await browser.pause(2200);assert.equal((await counts())[path]??0,0)
   assert.doesNotMatch(await read(path),/^---/)
   assert.equal((await counts())[manual]??0,0)
   await visibility(false);await browser.pause(2300)
   assert.ok(((await counts())[path]??0)<=1,'duplicate color write: '+strategy)
   if(strategy!=='impression')assert.equal((await counts())[path],1,'eligible color not written: '+strategy)
   assert.equal((await counts())[manual]??0,0)
   assert.match(await read(manual),/color: red/)
  }
  await configure({colorMode:'auto',colorStrategy:'random'})
  await browser.executeObsidian(async({app},path)=>{await app.vault.modify(app.vault.getFileByPath(path)!,'disable before color')},off)
  await configure({colorMode:'off'});await browser.pause(2200)
  assert.equal((await counts())[off]??0,0);assert.equal(await read(off),'disable before color')
  console.log('M4 mobile emulation color writes',JSON.stringify(await counts()))
 }finally{
  await clearVisibility()
  await browser.executeObsidian(({app})=>{
   const state=window as Window & {__mobColorWrites?:Record<string,number>;__mobColorProc?:typeof app.fileManager.processFrontMatter}
   if(state.__mobColorProc)app.fileManager.processFrontMatter=state.__mobColorProc
   delete state.__mobColorProc;delete state.__mobColorWrites
  });await restoreDesktop()
 }
})
it('M4 mobile emulation records list input and scroll latency with 150 fixture notes and one autosave write',async()=>{
 const folder='M4 Bench',target=folder+'/149.md'
 await browser.executeObsidian(async({app},folder)=>{
  await app.vault.createFolder(folder)
  for(let i=0;i<150;i+=25)await Promise.all(Array.from({length:25},(_,j)=>app.vault.create(folder+'/'+(i+j)+'.md','fixture '+(i+j))))
 },folder)
 await setup(folder,{...allFeatures,colorMode:'off',delay:100})
 try{
  await browser.waitUntil(async()=>await $$('.psn-mobile .psn-card').length===150)
  await card(target).$('.psn-preview').scrollIntoView();await openBody(target)
  await browser.executeObsidian(({app},target)=>{
   const vault=app.vault,original=vault.process.bind(vault)
   const state=window as Window & {__mobBenchProc?:typeof vault.process;__mobBenchWrites?:number}
   state.__mobBenchProc=original;state.__mobBenchWrites=0
   vault.process=(file,fn,opts)=>{if(file.path===target)state.__mobBenchWrites!++;return original(file,fn,opts)}
  },target)
  const inputMs=await browser.execute(async()=>{
   const body=document.querySelector<HTMLTextAreaElement>('.psn-body')!,start=performance.now()
   body.value='bench update';body.dispatchEvent(new InputEvent('input',{bubbles:true,data:'bench update'}))
   const synchronous=performance.now()-start
   await new Promise<void>(done=>requestAnimationFrame(()=>done()))
   return {syncMs:synchronous,frameMs:performance.now()-start}
  })
  await browser.waitUntil(async()=>await read(target)==='bench update')
  await browser.keys(['Control','s'])
  const scrollMs=await browser.execute(async()=>{
   const list=document.querySelector<HTMLElement>('.psn-mobile .psn-list')!
   const results:number[]=[]
   for(const offset of [0,400,1000,0]){
    const start=performance.now();list.scrollTop=offset
    await new Promise<void>(done=>requestAnimationFrame(()=>done()))
    results.push(performance.now()-start)
   }
   return {frames:results,scrollHeight:list.scrollHeight,clientHeight:list.clientHeight}
  })
  assert.ok(scrollMs.scrollHeight>scrollMs.clientHeight)
  const writes=await browser.execute(()=>(window as Window & {__mobBenchWrites?:number}).__mobBenchWrites)
  assert.equal(writes,1)
  assert.ok(Number.isFinite(inputMs.syncMs)&&Number.isFinite(inputMs.frameMs)&&scrollMs.frames.every(Number.isFinite))
  console.log('M4 desktop-mobile-emulation benchmark',JSON.stringify({size:150,inputMs,scrollMs,writes}))
 }finally{
  await browser.executeObsidian(({app})=>{
   const state=window as Window & {__mobBenchProc?:typeof app.vault.process;__mobBenchWrites?:number}
   if(state.__mobBenchProc)app.vault.process=state.__mobBenchProc
   delete state.__mobBenchProc;delete state.__mobBenchWrites
  });await restoreDesktop()
 }
})



it('M4 mobile UI: combined filters, sort, persistent pin, color count and light/dark English/Japanese labels at narrow zoom',async()=>{
 const folder='M4 UI',a=folder+'/A.md',b=folder+'/B.md',c=folder+'/C.md'
 await createFixture(folder,a,'---\ncolor: red\n---\nred only')
 await createFixture(folder,b,'---\ncolor: blue\n---\nshared word')
 await createFixture(folder,c,'---\ncolor: red\n---\nshared word')
 const language=await browser.execute(()=>window.localStorage.getItem('language'))
 const zoom=(factor?:number)=>browser.execute(factor=>{
  const native=(window as unknown as {require:(name:string)=>{remote:{getCurrentWindow():{webContents:{getZoomFactor():number;setZoomFactor(value:number):void}}}}}).require('electron').remote.getCurrentWindow()
  const previous=native.webContents.getZoomFactor()
  if(typeof factor==='number')native.webContents.setZoomFactor(factor)
  return previous
 },factor??null)
 const originalZoom=await zoom()
 const originalDark=await $('body.theme-dark').isExisting()
 try{
  for(const lang of ['en','ja']){
   await browser.execute(lang=>window.localStorage.setItem('language',lang),lang)
   await setup(folder,{...allFeatures,notePins:[c],order:'updated',delay:100})
   await zoom(1.25)
   await browser.waitUntil(async()=>Math.abs(await zoom()-1.25)<.01)
   const dark=await $('body.theme-dark').isExisting()
   if(dark!==(lang==='ja'))await browser.executeObsidianCommand('theme:toggle-light-dark')
   await $(lang==='ja'?'body.theme-dark':'body.theme-light').waitForExist()
   const menuLabel=lang==='ja'?'色フィルター':'Filter by color'
   assert.ok((await $('.psn-filters').getAttribute('aria-label'))?.startsWith(menuLabel))
   const show=(selector:string)=>browser.execute(selector=>document.querySelector<HTMLElement>(selector)!.scrollIntoView({block:'nearest',inline:'nearest'}),selector)
   await show('.psn-sort');await touchTap('.psn-sort')
   await $('.psn-sort-choice[data-order="title"]').waitForDisplayed()
   await touchTap('.psn-sort-choice[data-order="title"]')
   await browser.waitUntil(async()=>(await options()).order==='title')
   const visible=()=>browser.execute(()=>[...document.querySelectorAll<HTMLElement>('.psn-mobile .psn-card:not([hidden])')].map(el=>el.dataset.path))
   await browser.waitUntil(async()=>JSON.stringify(await visible())===JSON.stringify([c,a,b]))
   await show('.psn-filters');await touchTap('.psn-filters')
   for(const color of ['red','blue']){
    const selector='.psn-filter[data-value="'+color+'"]'
    await show(selector);await touchTap(selector)
    assert.equal(await $(selector).getAttribute('aria-checked'),'true')
   }
   assert.equal(await $('.psn-filter-count').getText(),'2')
   assert.match((await $('.psn-filters').getAttribute('aria-label'))??'',/2/)
   await screenshot('M4-mobile-filter-'+lang)
   await browser.keys('Escape')
   await show('.psn-search-toggle');await touchTap('.psn-search-toggle')
   await $('.psn-search').setValue('shared word')
   await browser.waitUntil(async()=>JSON.stringify(await visible())===JSON.stringify([c,b]))
   await touchTap('.psn-search-close')
   await browser.waitUntil(async()=>JSON.stringify(await visible())===JSON.stringify([c,a,b]))
   assert.equal(await $('.psn-filter-count').getText(),'2')
   await show('.psn-search-toggle');await touchTap('.psn-search-toggle')
   await $('.psn-search').setValue('no match')
   await $('.psn-clear-filters').waitForDisplayed();assert.deepEqual(await visible(),[])
   await screenshot('M4-mobile-no-matches-'+lang)
   await touchTap('.psn-clear-filters')
   await browser.waitUntil(async()=>JSON.stringify(await visible())===JSON.stringify([c,a,b]))
   assert.equal(await $('.psn-filter-count').isDisplayed(),false)
   assert.equal(await card(c).$('.psn-mobile-pinned').isDisplayed(),true)
   assert.equal(await read(a),'---\ncolor: red\n---\nred only')
   await restoreDesktop()
  }
 }finally{
  if(await browser.executeObsidian(({plugins})=>plugins.phoenixStickyNotes.mobile))await restoreDesktop()
  await zoom(originalZoom)
  if(await $('body.theme-dark').isExisting()!==originalDark)await browser.executeObsidianCommand('theme:toggle-light-dark')
  await browser.execute(language=>language===null?window.localStorage.removeItem('language'):window.localStorage.setItem('language',language),language)
 }
})
