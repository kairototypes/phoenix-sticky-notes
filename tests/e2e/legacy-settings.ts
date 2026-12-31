import { browser, $ } from '@wdio/globals'
import assert from 'node:assert/strict'
import manifest from '../../manifest.json'
import { colorModeDescriptions, colorStrategyDescriptions } from '../../src/setting-definitions'

it('legacy Obsidian uses display fallback and keeps Phoenix settings behavior', async () => {
  const version = browser.getObsidianVersion()
  assert.match(version, /^1\.((0|1)[0-9]?|[0-9])\./)
  assert.ok(Number(version.split('.')[1]) < 13)
  await browser.executeObsidian(({app}, id) => {
    const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
    panel.open()
    panel.openTabById(id)
  }, manifest.id)
  await $('.psn-settings').waitForDisplayed()
  for (const key of ['body-copy','search-enabled','pin-enabled','archive-enabled','sort-enabled','filter-enabled','quick-memo-enabled','promotion-enabled']) {
    const className = await $('.psn-'+key+' .checkbox-container').getAttribute('class')
    assert.ok(className && !className.includes('is-enabled'),key+' should be off by default')
  }
  const qpState=()=>browser.executeObsidian(({plugins})=>[plugins.phoenixStickyNotes.options.quickMemoEnabled,plugins.phoenixStickyNotes.options.promotionEnabled])
  for(const [key,quick,promotion] of [
    ['quick-memo-enabled',true,false],['promotion-enabled',true,true],
    ['quick-memo-enabled',false,true],['promotion-enabled',false,false]
  ] as const){
    await $('.psn-'+key+' .checkbox-container').click()
    await browser.waitUntil(async()=>JSON.stringify(await qpState())===JSON.stringify([quick,promotion]))
  }
  const archivePath=$('.psn-archive-path',{strict:false})
  assert.equal(await archivePath.isDisplayed(),false)
  await $('.psn-archive-enabled .checkbox-container').click()
  await archivePath.waitForDisplayed()
  assert.equal(await archivePath.getValue(),'Archive')
  await archivePath.setValue('Saved Archive');await browser.keys('Enter')
  await browser.waitUntil(async () => (await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.options.archiveFolders['']))==='Saved Archive')
  await $('.psn-archive-enabled .checkbox-container').click()
  await archivePath.waitForDisplayed({reverse:true})
  await $('.psn-archive-enabled .checkbox-container').click()
  assert.equal(await archivePath.getValue(),'Saved Archive')
  await browser.executeObsidian(async({app})=>{await app.vault.createFolder('Legacy Archive Existing')})
  await archivePath.click();await archivePath.setValue('Legacy Archive Exist')
  await browser.waitUntil(async()=> (await $('.suggestion-item').isExisting()) && (await $('.suggestion-item').getText())==='Legacy Archive Existing')
  await browser.keys('Enter')
  await browser.waitUntil(async()=> (await browser.executeObsidian(({plugins})=>plugins.phoenixStickyNotes.options.archiveFolders['']))==='Legacy Archive Existing')
  const colorMode = $('.psn-color-mode select')
  assert.equal(await colorMode.getValue(), 'off')
  assert.ok(colorModeDescriptions.off.includes(await $('.psn-color-mode .setting-item-description').getText()))
  assert.equal(await $('.psn-color-strategy').isDisplayed(),false)
  await colorMode.selectByAttribute('value','suggest')
  assert.equal(await $('.psn-color-strategy').isDisplayed(),true)
  assert.equal(await $('.psn-bulk-color').isDisplayed(),false)
  assert.ok(colorModeDescriptions.suggest.includes(await $('.psn-color-mode .setting-item-description').getText()))
  await $('.psn-color-enabled .checkbox-container').click()
  await browser.waitUntil(async () => !await $('.psn-color-mode').isDisplayed())
  assert.equal(await colorMode.getValue(), 'suggest')
  assert.equal(await $('.psn-color-strategy').isDisplayed(),false)
  await $('.psn-color-enabled .checkbox-container').click()
  await browser.waitUntil(async () => await colorMode.isDisplayed())
  assert.equal(await colorMode.getValue(), 'suggest')
  await colorMode.selectByAttribute('value','auto')
  await $('.psn-bulk-color').waitForDisplayed()
  assert.ok(colorModeDescriptions.auto.includes(await $('.psn-color-mode .setting-item-description').getText()))
  const strategy = $('.psn-color-strategy select:not(.is-measuring)')
  assert.match(await strategy.$('option[value="content"]').getText(), /^(内容分類|Content \(classifier v0\.4\.0\))$/)
  for (const value of ['content','impression','similarity','random'] as const) {
    await strategy.selectByAttribute('value',value)
    await browser.waitUntil(async () => (await browser.executeObsidian(({plugins}) =>
      plugins.phoenixStickyNotes.options.colorStrategy)) === value)
    assert.ok(colorStrategyDescriptions[value].includes(await $('.psn-color-strategy .setting-item-description').getText()))
  }
  await $('.psn-bulk-color').click()
  await $('.psn-bulk-color-dialog').waitForDisplayed()
  assert.match(await $('.psn-bulk-color-dialog').getText(), /# For the meeting|# 会議用/)
  assert.match(await $('.psn-bulk-color-dialog').getText(), /# headings|# 見出し/)
  await $('.psn-bulk-color-cancel').click()
  await $('.psn-bulk-color-dialog').waitForExist({reverse:true})
  await colorMode.selectByAttribute('value','off')
  assert.equal(await $('.psn-bulk-color').isDisplayed(),false)
  assert.equal(await browser.execute(() =>
    document.querySelectorAll('.psn-settings .setting-item').length >= 22), true)
  await $('.psn-mode .checkbox-container').click()
  await $('.psn-settings.psn-mode-off').waitForDisplayed()
  assert.equal(await $('.psn-min input').isEnabled(), false)
  assert.equal(await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.options.min), 30)
  await $('.psn-mode .checkbox-container').click()
  await $('.psn-settings.psn-mode-off').waitForExist({reverse:true})
  await $('.psn-template input').setValue('{prefix}{date}')
  await browser.waitUntil(async () =>
    (await $('.psn-name-example .setting-item-description').getText()).includes('Sticky-'))
  assert.equal(await $('.psn-folders').isDisplayed(),true)
  assert.equal(await browser.execute(() => document.querySelectorAll('.psn-folder-confirm').length),0)
  assert.equal(await browser.execute(() => document.querySelectorAll('.psn-folder-add').length),1)
  const selected = await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.options.folder)
  await $('.psn-folder-add').click()
  assert.equal(await $('.psn-folder-draft input').isFocused(),true)
  assert.equal(await $('.psn-folder-draft input').getAttribute('type'),'text')
  await browser.keys('Tab')
  assert.equal(await $('.psn-folder-draft').isExisting(),true)
  assert.equal(await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.options.folder),selected)
  await $('.psn-folder-draft .psn-folder-remove').click()
  assert.equal(await $('.psn-folder-draft').isExisting(),false)
  await browser.keys('Escape')
})

it('legacy host opens representative 0.5.0 settings with new features off and preserves the original note bytes',async()=>{
  const previousOptions={
    folder:'Migration',folders:['','Migration'],mode:false,sidebar:true,startup:false,
    colorEnabled:true,colorMode:'suggest',colorStrategy:'similarity',prefix:'Keep-',preview:5,
    bodyCopy:true,pinEnabled:true,notePins:['Migration/Existing.md'],archiveEnabled:true,sortEnabled:true,order:'title'
  }
  const note='---\r\ncolor: red\r\ncustom:  "keep" # comment\r\n---\r\n既存の本文\r\n'
  await browser.executeObsidian(async ({app},data,body,id)=>{
    await app.vault.createFolder('Migration')
    await app.vault.adapter.writeBinary('Migration/Existing.md',new TextEncoder().encode(body).buffer)
    await app.vault.adapter.write('.obsidian/plugins/'+id+'/data.json',JSON.stringify({options:data,sleeping:true}))
  },previousOptions,note,manifest.id)
  await browser.reloadObsidian()
  await $('.psn-ribbon').waitForDisplayed()
  const actual=await browser.executeObsidian(async ({app,plugins})=>{
    const o=plugins.phoenixStickyNotes.options
    return {folder:o.folder,folders:o.folders,mode:o.mode,sidebar:o.sidebar,startup:o.startup,
      colorEnabled:o.colorEnabled,colorMode:o.colorMode,colorStrategy:o.colorStrategy,prefix:o.prefix,preview:o.preview,
      bodyCopy:o.bodyCopy,pinEnabled:o.pinEnabled,notePins:o.notePins,archiveEnabled:o.archiveEnabled,sortEnabled:o.sortEnabled,order:o.order,
      switches:[o.searchEnabled,o.filterEnabled,o.quickMemoEnabled,o.promotionEnabled],
      bytes:Array.from(new Uint8Array(await app.vault.adapter.readBinary('Migration/Existing.md'))),archiveCreated:await app.vault.adapter.exists('Migration/Archive')}
  })
  assert.deepEqual(actual,{...previousOptions,switches:Array<boolean>(4).fill(false),bytes:Array.from(new TextEncoder().encode(note)),archiveCreated:false})
})


it('legacy host preserves 0.5.1 enabled and disabled settings, note bytes, hotkey and dormant window state',async()=>{
 const options={
  folder:'UX052 Migration',folders:['','UX052 Migration'],mode:false,sidebar:true,startup:true,
  min:7,max:19,farewell:false,flame:'dramatic',pinned:false,popupPinned:false,width:441,height:590,popupWidth:501,popupHeight:520,
  colorEnabled:true,colorMode:'suggest',colorStrategy:'random',prefix:'Retain-',preview:4,bodyCopy:true,
  pinEnabled:true,notePins:['UX052 Migration/Keep.md'],archiveEnabled:false,archiveFolders:{'UX052 Migration':'UX052 Archive'},
  sortEnabled:true,order:'title',searchEnabled:false,filterEnabled:true,quickMemoEnabled:true,promotionEnabled:false
 }
 const path='UX052 Migration/Keep.md',note='---\r\ncolor: blue\r\ncustom: "value" # note\r\n---\r\n本文\r\n'
 const bounds={x:151,y:173,width:441,height:590}
 const hotkeys={[manifest.id+':quick-memo']:[{modifiers:['Ctrl','Shift'],key:'M'}]}
 await browser.executeObsidian(async({app},options,path,note,bounds,hotkeys,id)=>{
  await app.vault.createFolder(options.folder)
  await app.vault.adapter.writeBinary(path,new TextEncoder().encode(note).buffer)
  await app.vault.adapter.write('.obsidian/plugins/'+id+'/data.json',JSON.stringify({options,bounds,sleeping:true}))
  await app.vault.adapter.write('.obsidian/hotkeys.json',JSON.stringify(hotkeys))
 },options,path,note,bounds,hotkeys,manifest.id)
 await browser.reloadObsidian()
 await $('.psn-ribbon').waitForDisplayed()
 await browser.waitUntil(async()=>await $('.psn-card[data-path="'+path+'"]').isDisplayed())
 const actual=await browser.executeObsidian(({plugins},keys)=>Object.fromEntries(keys.map(key=>[key,plugins.phoenixStickyNotes.options[key as keyof typeof plugins.phoenixStickyNotes.options]])),Object.keys(options))
 assert.deepEqual(actual,options)
 assert.equal((await browser.getWindowHandles()).length,1)
 await browser.executeObsidian(({plugins})=>plugins.phoenixStickyNotes.configure({preview:6}))
 const stored=await browser.executeObsidian(async({app},id,path)=>{
  const data=JSON.parse(await app.vault.adapter.read('.obsidian/plugins/'+id+'/data.json')) as {options:Record<string,unknown>,bounds:unknown,sleeping:boolean}
  return {data,bytes:Array.from(new Uint8Array(await app.vault.adapter.readBinary(path))),hotkeys:JSON.parse(await app.vault.adapter.read('.obsidian/hotkeys.json')) as unknown}
 },manifest.id,path)
 assert.deepEqual(stored.data.bounds,bounds);assert.equal(stored.data.sleeping,true)
 for(const [key,value] of Object.entries({...options,preview:6}))assert.deepEqual(stored.data.options[key],value,key)
 assert.deepEqual(stored.bytes,Array.from(new TextEncoder().encode(note)))
 assert.deepEqual(stored.hotkeys,hotkeys)
})
