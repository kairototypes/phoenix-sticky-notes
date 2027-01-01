import { browser, $, $$ } from '@wdio/globals'
import assert from 'node:assert/strict'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import manifest from '../../manifest.json'
import type { WorkspaceLeaf } from 'obsidian'
import type Phoenix from '../../src/main'
import type { Options } from '../../src/settings'
import type { Bounds } from '../../src/revival'
import { colorForStrategy } from '../../src/color-strategies'
import { colorModeDescriptions, colorStrategyDescriptions } from '../../src/setting-definitions'
import { measureList } from './performance'

declare module 'wdio-obsidian-service' {
  interface InstalledPlugins { phoenixStickyNotes: Phoenix }
}

type TestBounds = Bounds
interface TestElectron {
  remote: {
    getCurrentWindow(): {
      close(): void
      focus(): void
      getBounds(): TestBounds
      getMinimumSize(): number[]
      isAlwaysOnTop(): boolean
      isMaximized(): boolean
      isMinimized(): boolean
      id: number
      maximize(): void
      minimize(): void
      restore(): void
      setBounds(bounds: TestBounds): void
    }
    screen: {getAllDisplays(): {workArea: TestBounds}[]}
  }
  clipboard: {readText(): string, writeText(text: string): void}
}
type TestWindow = {require: (name: 'electron') => TestElectron}
type PlacementProbe = Window & {psnLeaves?: WorkspaceLeaf[]}
type FlamePlugin = {animate:(root:HTMLElement) => void, clearEffect?:() => void}
type FlameProbe = {
  plugin:FlamePlugin
  original:FlamePlugin['animate']
  animateDescriptor?:PropertyDescriptor
  root?:HTMLElement
  matchMediaDescriptor?:PropertyDescriptor
  matchMediaInjected?:boolean
  nativeReduced?:boolean
  revivalReduced?:boolean
  revivalCanvases?:number
  elapsed?:number
  observer?:MutationObserver
}
type StoredBackup = {
  version: number
  drafts: {path: string, body: string, base: string}[]
  orphans: {path: string, body: string}[]
}

let main: string
const handles = () => browser.getWindowHandles()
async function count(n:number) {
  try {
    await browser.waitUntil(async () => (await handles()).length === n, {interval:75, timeoutMsg:`Expected ${n} windows`})
  } catch (error) {
    const current = await browser.getWindowHandle()
    for (const id of await handles()) {
      await browser.switchToWindow(id)
      console.log('unexpected window set', id, await browser.getTitle(), await native())
    }
    await browser.switchToWindow(current)
    throw error
  }
}
const configure = async (options:Partial<Options>) => {
  let change = options
  if (options.folder !== undefined && options.folders === undefined) {
    const folders = await browser.executeObsidian(({plugins}) =>
      plugins.phoenixStickyNotes.options.folders)
    change = {...options, folders:folders.includes(options.folder) ? folders : [...folders, options.folder]}
  }
  return browser.executeObsidian(({plugins}, next) =>
    plugins.phoenixStickyNotes.configure(next), change)
}
const card = (path:string) => $(`.psn-card[data-path="${path}"]`)
const read = (path:string) => browser.executeObsidian(({app}, name) => app.vault.adapter.read(name), path)
const exists = (path:string) => browser.executeObsidian(({app}, name) => app.vault.adapter.exists(name), path)
const savedOptions = async () =>
  (JSON.parse(await read(`.obsidian/plugins/${manifest.id}/data.json`)) as {options: Options}).options
const sameBounds = (a:Bounds | undefined, b:Bounds) =>
  a?.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
const screenshot = (id:string) => browser.saveScreenshot(`artifacts/screenshots/${process.env.RUN_ID}-${id}.png`)
async function discardDraft(){
  await $('.psn-use-file').waitForClickable()
  await $('.psn-use-file').click()
  await $('.psn-discard-dialog').waitForDisplayed()
  assert.ok(await $('.psn-discard-cancel').isFocused())
  await $('.psn-discard-confirm').click()
}
const markdown = () => browser.executeObsidian(({app}) =>
  app.workspace.getLeavesOfType('markdown').map(l => ({
    main:l.getContainer().win === window, file:l.getViewState().state?.file
  })))
const native = (bounds?:Bounds) => browser.execute(box => {
  const current = (window as unknown as TestWindow).require('electron').remote.getCurrentWindow()
  if (box) current.setBounds(box)
  return { bounds:current.getBounds(), pinned:Boolean(current.isAlwaysOnTop()),
    maximized:current.isMaximized(), minimized:current.isMinimized(), id:Number(current.id) }
}, bounds ?? null)

async function switchOther(selector = '.psn-pin') {
  await count(2)
  const id = (await handles()).find(id => id !== main)!
  await browser.switchToWindow(id)
  await $(selector).waitForDisplayed({interval:50})
  return id
}
async function closePopout() {
  await browser.execute(() => {
    const current = (window as unknown as TestWindow).require('electron').remote.getCurrentWindow()
    window.setTimeout(() => current.close(), 20)
  })
  await browser.switchToWindow(main)
}
async function closeOther() {
  const time = Date.now()
  await closePopout()
  await count(1)
  return time
}
async function detach() {
  await $('.psn-detach').waitForClickable()
  await $('.psn-detach').click()
  return switchOther()
}
async function restart() {
  await browser.executeObsidian(async ({app}) => { await app.workspace.requestSaveLayout().run() })
  await browser.reloadObsidian()
  main = await browser.getWindowHandle()
  await $('.psn-ribbon').waitForDisplayed()
  await $('.psn-detach').waitForDisplayed()
}
async function stable(n:number, ms = 3500) {
  const end = Date.now() + ms
  do {
    assert.equal((await handles()).length, n)
    await browser.pause(150)
  } while (Date.now() < end)
}

before(async () => {
  main = await browser.getWindowHandle()
  await $('.psn-ribbon').waitForDisplayed()
})

it('color palette preserves drafts and synchronizes compatible frontmatter', async () => {
  await configure({mode:false, colorEnabled:true, delay:60000})
  await browser.executeObsidian(async ({app}) => {
    if (!app.vault.getFileByPath('Color Test.md')) {
      await app.vault.create('Color Test.md', '---\ncolor: red\ncustom: [one, two]\n---\noriginal')
    }
  })
  await $('.psn-ribbon').click()
  await card('Color Test.md').waitForDisplayed()
  await browser.waitUntil(async () => await card('Color Test.md').getAttribute('data-color') === 'red')
  await card('Color Test.md').click()
  await $('.psn-body').setValue('unsaved draft')
  await card('Color Test.md').$('.psn-palette').click()
  await browser.waitUntil(async () => (await $$('.menu-item')).length >= 11)
  await screenshot('color-palette')
  await browser.keys('Escape')
  assert.equal(await $('.psn-body').getValue(), 'unsaved draft')
  await card('Color Test.md').$('.psn-palette').click()
  const choices = await $$('.menu-item')
  const blue = await choices.map(async item => ({item, text:await item.getText()}))
  const selected = blue.find(choice => /^(Blue|青)$/.test(choice.text.trim()))
  assert.ok(selected)
  await selected.item.click()
  await browser.waitUntil(async () => await card('Color Test.md').getAttribute('data-color') === 'blue')
  assert.equal(await $('.psn-body').getValue(), 'unsaved draft')
  assert.match(await read('Color Test.md'), /custom:\s*(?:\[one, two\]|\n)/)
  await configure({colorEnabled:false})
  assert.equal(await card('Color Test.md').$('.psn-palette').isDisplayed(), false)
  assert.match(await read('Color Test.md'), /color:\s*blue/)
  await configure({colorEnabled:true})
  assert.equal(await card('Color Test.md').getAttribute('data-color'), 'blue')
  await $('.psn-body').click()
  await browser.keys(['Control','s'])
  await browser.waitUntil(async () => (await read('Color Test.md')).endsWith('unsaved draft'))
  await detach()
  await card('Color Test.md').waitForDisplayed()
  assert.equal(await card('Color Test.md').getAttribute('data-color'), 'blue')
  await browser.executeObsidian(async ({app}) => {
    await app.fileManager.processFrontMatter(app.vault.getFileByPath('Color Test.md')!, (frontmatter: Record<string, unknown>) => {
      frontmatter.color = 'green'
    })
  })
  await browser.waitUntil(async () => await card('Color Test.md').getAttribute('data-color') === 'green')
  await browser.switchToWindow(main)
  await browser.waitUntil(async () => await card('Color Test.md').getAttribute('data-color') === 'green')
  const result = await browser.executeObsidian(async ({app, plugins}) => {
    const file = app.vault.getFileByPath('Color Test.md')!
    const stale = {present:true, value:JSON.stringify('blue')}
    let conflict = false
    try { await plugins.phoenixStickyNotes.setNoteColor(file, file.path, stale, 'pink') }
    catch { conflict = true }
    return {conflict, text:await app.vault.read(file)}
  })
  assert.equal(result.conflict, true)
  assert.match(result.text, /color:\s*green/)
  await card('Color Test.md').$('.psn-palette').click()
  const menu = await $$('.menu-item')
  const clear = (await menu.map(async item => ({item, text:await item.getText()})))
    .find(choice => /^(Clear color|色指定を解除)$/.test(choice.text.trim()))
  assert.ok(clear)
  await clear.item.click()
  await browser.waitUntil(async () => !(await read('Color Test.md')).includes('color:'))
  assert.match(await read('Color Test.md'), /unsaved draft$/)
})

it('P5 suggests the current draft without writing and offers the same palette in Detach', async () => {
  const path = 'P5 Draft.md'
  const original = '---\ncustom: keep\n---\nメモ'
  const recommendation = /^(Recommended color · Red|おすすめの色 · 赤)$/
  const openPalette = async () => {
    await card(path).$('.psn-palette').click()
    await browser.waitUntil(async () => (await $$('.menu-item')).length >= 11)
    return $$('.menu-item').map(async item => ({item, text:(await item.getText()).trim()}))
  }
  try {
    await configure({mode:false, colorEnabled:true, colorMode:'suggest', delay:60000})
    await browser.executeObsidian(async ({app}, name, body) => {
      await app.vault.create(name,body)
    }, path, original)
    if (!await $('.psn-detach').isDisplayed()) await $('.psn-ribbon').click()
    await card(path).waitForDisplayed()
    await card(path).click()
    await $('.psn-body').setValue('サービス停止中')
    const before = await savedOptions()
    const choices = await openPalette()
    assert.equal(choices.length,12)
    assert.match(choices[0].text,recommendation)
    await browser.keys('Escape')
    assert.equal(await read(path),original)
    assert.deepEqual(await savedOptions(),before)
    assert.equal(await $('.psn-body').getValue(),'サービス停止中')
    await $('.psn-body').click()
    await browser.keys(['Control','s'])
    await browser.waitUntil(async () => (await read(path)).endsWith('サービス停止中'))
    await detach()
    await card(path).waitForDisplayed()
    const detached = await openPalette()
    assert.match(detached[0].text,recommendation)
    await screenshot('P5-detached-recommendation')
    await detached[0].item.click()
    await browser.waitUntil(async () => await card(path).getAttribute('data-color') === 'red')
    const saved = await read(path)
    assert.match(saved,/^color: red$/m)
    assert.match(saved,/^custom: keep$/m)
    assert.doesNotMatch(saved,/phoenix-auto-color:/)
    const same = await openPalette()
    assert.equal(same.length,11)
    assert.equal(same.some(choice => recommendation.test(choice.text)),false)
    await browser.keys('Escape')
  } finally {
    await browser.switchToWindow(main)
    await configure({colorMode:'off',delay:100})
  }
})

it('P5 uses unsaved text after idle, keeps manual clear, and colors on finish without requiring YAML', async () => {
  const path = 'P5 Plain.md'
  try {
    await configure({mode:false,colorEnabled:true,colorMode:'auto',delay:60000})
    await browser.executeObsidian(async ({app}, name) => {
      await app.vault.create(name, 'メモ')
    }, path)
    if (!await $('.psn-detach').isDisplayed()) await $('.psn-ribbon').click()
    await card(path).waitForDisplayed()
    await card(path).click()
    await $('.psn-body').setValue('サービス停止中')
    await browser.waitUntil(async () => await card(path).getAttribute('data-color') === 'red')
    assert.match(await read(path), /メモ$/)
    assert.equal(await $('.psn-body').getValue(),'サービス停止中')
    await $('.psn-body').setValue('作業完了')
    await browser.keys(['Control','s'])
    await browser.waitUntil(async () => await card(path).getAttribute('data-color') === 'green')
    assert.match(await read(path), /作業完了$/)
    await card(path).$('.psn-palette').click()
    const items = await $$('.menu-item').map(async item => ({item, text:(await item.getText()).trim()}))
    const clear = items.find(choice => /^(Clear color|色指定を解除)$/.test(choice.text))
    assert.ok(clear)
    await clear.item.click()
    await browser.waitUntil(async () => !(await read(path)).includes('color:'))
    await browser.pause(2300)
    assert.doesNotMatch(await read(path), /color:/)
  } finally {
    await configure({colorMode:'off',delay:100})
  }
})

it('P5 automatic colors follow idle edits and external changes, respecting manual ownership', async () => {
  const path = 'P5 Automatic.md'
  const manual = 'P5 Manual.md'
  const replaceBody = async (name:string, body:string) =>
    browser.executeObsidian(async ({app}, filePath, next) => {
      await app.vault.process(app.vault.getFileByPath(filePath)!,text =>
        text.slice(0,text.lastIndexOf('\n') + 1) + next)
    }, name, body)
  try {
    await configure({mode:false,colorEnabled:true,colorMode:'off',delay:100})
    await browser.executeObsidian(async ({app}, name, protectedName) => {
      await app.vault.create(name,'---\ncustom: keep\n---\nメモ')
      await app.vault.create(protectedName,'---\ncolor: blue\n---\nメモ')
    }, path, manual)
    if (!await $('.psn-detach').isDisplayed()) await $('.psn-ribbon').click()
    await card(path).waitForDisplayed()
    await configure({colorMode:'auto'})
    await card(path).click()
    await $('.psn-body').setValue('サービス停止中')
    await browser.waitUntil(async () => (await read(path)).endsWith('サービス停止中'))
    await browser.pause(500)
    assert.doesNotMatch(await read(path),/^color:/m)
    await browser.waitUntil(async () => await card(path).getAttribute('data-color') === 'red')
    assert.match(await read(path),/^phoenix-auto-color: red$/m)
    await $('.psn-body').click()
    await browser.keys(['Control','s'])
    await $('.psn-body').waitForExist({reverse:true})
    await replaceBody(manual,'サービス停止中')
    await replaceBody(path,'作業完了')
    await browser.waitUntil(async () => await card(path).getAttribute('data-color') === 'green')
    assert.match(await read(path),/^phoenix-auto-color: green$/m)
    assert.match(await read(path),/^custom: keep$/m)
    assert.equal(await read(manual),'---\ncolor: blue\n---\nサービス停止中')
    await replaceBody(path,'サービス停止中')
    await configure({colorEnabled:false})
    await browser.pause(2500)
    assert.match(await read(path),/^color: green$/m)
    assert.match(await read(path),/^phoenix-auto-color: green$/m)
    await configure({colorEnabled:true})
    assert.equal((await savedOptions()).colorMode,'auto')
    await card(path).$('.psn-palette').click()
    await browser.waitUntil(async () => (await $$('.menu-item')).length >= 11)
    const menu = await $$('.menu-item').map(async item => ({item, text:(await item.getText()).trim()}))
    const green = menu.find(choice => /^(Green|緑)$/.test(choice.text))
    assert.ok(green)
    await green.item.click()
    await browser.waitUntil(async () => !(await read(path)).includes('phoenix-auto-color:'))
    await replaceBody(path,'緊急対応が必要')
    await browser.pause(2500)
    assert.match(await read(path),/^color: green$/m)
    assert.doesNotMatch(await read(path),/phoenix-auto-color:/)
  } finally {
    await configure({colorMode:'off',colorEnabled:true})
  }
})

it('random strategy stays attached to a note ID across edits and reload', async () => {
  const path = 'P5 Random.md'
  try {
    await configure({
      mode:false,colorEnabled:true,colorMode:'off',colorStrategy:'random',delay:60000
    })
    await browser.executeObsidian(async ({app}, name) => {
      await app.vault.create(name,'draft one')
    }, path)
    if (!await $('.psn-detach').isDisplayed()) await $('.psn-ribbon').click()
    await card(path).waitForDisplayed()
    await configure({colorMode:'auto'})
    await card(path).click()
    await $('.psn-body').setValue('completely different wording')
    await browser.waitUntil(async () => /color: (red|orange|yellow|green|blue|purple)/.test(await read(path)))
    const first = await card(path).getAttribute('data-color')
    assert.match(await read(path),/^phoenix-auto-color: /m)
    assert.match(await read(path),/draft one$/)
    await card(path).$('.psn-palette').click()
    const items = await $$('.menu-item').map(async item => ({item, text:(await item.getText()).trim()}))
    const clear = items.find(choice => /^(Clear color|色指定を解除)$/.test(choice.text))
    assert.ok(clear)
    await clear.item.click()
    await browser.waitUntil(async () => !(await read(path)).includes('color:'))
    await browser.pause(2300)
    assert.doesNotMatch(await read(path),/color:/)
    assert.equal(await $('.psn-body').getValue(),'completely different wording')
    await $('.psn-body').setValue('post-clear wording')
    await $('.psn-body').click()
    await browser.keys(['Control','s'])
    await browser.waitUntil(async () => (await read(path)).endsWith('post-clear wording'))
    await browser.waitUntil(async () => await card(path).getAttribute('data-color') === first)
    assert.match(await read(path),/^phoenix-auto-color: /m)
    await card(path).click()
    await $('.psn-body').setValue('another unrelated draft')
    await browser.keys(['Control','s'])
    await browser.waitUntil(async () => (await read(path)).endsWith('another unrelated draft'))
    assert.equal(await card(path).getAttribute('data-color'),first)
    await restart()
    if (!await $('.psn-detach').isDisplayed()) await $('.psn-ribbon').click()
    await card(path).waitForDisplayed()
    assert.equal(await card(path).getAttribute('data-color'),first)
  } finally {
    await configure({colorMode:'off',colorStrategy:'content',delay:100})
  }
})

it('impression and similarity strategies write the computed color in the real note', async () => {
  const cases = [
    {strategy:'impression', path:'P5 Impression.md', body:'静かな部屋で穏やかに休息し、安心してゆっくり'},
    {strategy:'similarity', path:'P5 Similarity.md', body:'月影研究の架空観測値をまとめる'}
  ] as const
  try {
    for (const {strategy,path,body} of cases) {
      await configure({mode:false,colorEnabled:true,colorMode:'off',colorStrategy:strategy,delay:100})
      await browser.executeObsidian(async ({app}, name) => {
        await app.vault.create(name,'---\ncustom: keep\n---\ninitial')
      }, path)
      if (!await $('.psn-detach').isDisplayed()) await $('.psn-ribbon').click()
      await card(path).waitForDisplayed()
      const expected = colorForStrategy(strategy,{noteId:path,title:path.slice(0,-3),body})
      assert.notEqual(expected,'none')
      await configure({colorMode:'auto'})
      await browser.executeObsidian(async ({app},name,next) => {
        await app.vault.process(app.vault.getFileByPath(name)!, text =>
          text.slice(0,text.lastIndexOf('\n')+1)+next)
      },path,body)
      await browser.waitUntil(async () => await card(path).getAttribute('data-color') === expected)
      const text = await read(path)
      assert.match(text,new RegExp(`^color: ${expected}$`,'m'))
      assert.match(text,new RegExp(`^phoenix-auto-color: ${expected}$`,'m'))
      assert.match(text,/^custom: keep$/m)
      assert.ok(text.endsWith(body))
      await screenshot(`P5-strategy-${strategy}`)
    }
  } finally {
    await configure({colorMode:'off',colorStrategy:'content',delay:100})
  }
})

it('color writes reject invalid YAML, stale paths and write failures', async () => {
  await configure({mode:false, colorEnabled:true})
  const result = await browser.executeObsidian(async ({app, plugins}) => {
    const plugin = plugins.phoenixStickyNotes
    const brokenText = '---\ncolor: [broken\n---\nbody'
    const broken = await app.vault.create('Color Broken.md', brokenText)
    const clean = await app.vault.create('Color Rename.md', '---\ncolor: red\n---\nbody')
    const expected = {present:true, value:JSON.stringify('red')}
    let invalid = false
    try { await plugin.setNoteColor(broken, broken.path, {present:false, value:undefined}, 'blue') }
    catch { invalid = true }
    const original = app.fileManager.processFrontMatter.bind(app.fileManager)
    let failed = false
    try {
      app.fileManager.processFrontMatter = async () => { throw Error('simulated disk failure') }
      try { await plugin.setNoteColor(clean, clean.path, expected, 'blue') }
      catch { failed = true }
    } finally {
      app.fileManager.processFrontMatter = original
    }
    const oldPath = clean.path
    await app.fileManager.renameFile(clean, 'Color Renamed.md')
    const replacement = await app.vault.create(oldPath, 'replacement')
    let renamed = false
    try { await plugin.setNoteColor(clean, oldPath, expected, 'blue') }
    catch { renamed = true }
    await plugin.configure({colorEnabled:false})
    let disabled = false
    try { await plugin.setNoteColor(clean, clean.path, expected, 'blue') }
    catch { disabled = true }
    await plugin.configure({colorEnabled:true})
    const cleanText = await app.vault.read(clean)
    const cleanPath = clean.path
    await app.vault.delete(clean)
    let deleted = false
    try { await plugin.setNoteColor(clean, cleanPath, expected, 'blue') }
    catch { deleted = true }
    return {invalid, failed, renamed, disabled, deleted, broken:await app.vault.read(broken),
      clean:cleanText, replacement:await app.vault.read(replacement)}
  })
  assert.equal(result.invalid, true)
  assert.equal(result.failed, true)
  assert.equal(result.renamed, true)
  assert.equal(result.disabled, true)
  assert.equal(result.deleted, true)
  assert.equal(result.broken, '---\ncolor: [broken\n---\nbody')
  assert.equal(result.clean, '---\ncolor: red\n---\nbody')
  assert.equal(result.replacement, 'replacement')
})

afterEach(async () => {
  await browser.switchToWindow(main)
  await configure({mode:false, startup:false, folder:'', delay:100, template:''})
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {__d4OpenPopout?: typeof app.workspace.openPopoutLeaf}
    if (state.__d4OpenPopout) {
      app.workspace.openPopoutLeaf = state.__d4OpenPopout
      delete state.__d4OpenPopout
    }
  })
  for (const id of await handles()) {
    if (id === main) continue
    await browser.switchToWindow(id)
    await closePopout()
  }
  await count(1)
})

it('D1a migrates legacy locations and preserves unusable saved registrations for repair', async () => {
  await browser.executeObsidian(async ({app}) => {
    for (const path of ['D1 Legacy','D1 Other']) {
      if (!app.vault.getFolderByPath(path)) await app.vault.createFolder(path)
    }
  })
  await configure({folders:['','D1 Other'], folder:'D1 Other'})
  const collisionRefusals = await browser.executeObsidian(async ({app,plugins}) => {
    if (!app.vault.getFileByPath('D1 Conflict.md')) await app.vault.create('D1 Conflict.md','file')
    if (!app.vault.getFileByPath('D1 Parent File')) await app.vault.create('D1 Parent File','file')
    const plugin = plugins.phoenixStickyNotes
    const before = [...plugin.options.folders]
    const attempts = [
      () => plugin.addLocation('D1 Conflict.md'),
      () => plugin.addLocation('D1 Parent File/Child'),
      () => plugin.addLocation('//'),
      () => plugin.addLocation('\\'),
      () => plugin.replaceLocation(1,'D1 Other','D1 Conflict.md')
    ]
    const messages: string[] = []
    for (const attempt of attempts) {
      try {
        await attempt()
        messages.push('succeeded')
      } catch (error) {
        messages.push(String(error))
      }
    }
    return {messages, before, after:plugin.options.folders}
  })
  assert.equal(collisionRefusals.messages.every(message => !message.includes('succeeded')),true)
  assert.deepEqual(collisionRefusals.after,collisionRefusals.before)
  assert.match(collisionRefusals.messages[0], /file conflicts|ファイル/)
  assert.match(collisionRefusals.messages[1], /file conflicts|ファイル/)
  assert.match(collisionRefusals.messages[2], /invalid vault-relative folder|Invalid/i)
  assert.match(collisionRefusals.messages[3], /invalid vault-relative folder|Invalid/i)
  assert.match(collisionRefusals.messages[4], /file conflicts|ファイル/)
  const stale = await browser.executeObsidian(async ({plugins}) => {
    try {
      await plugins.phoenixStickyNotes.configure({folder:'D1 Missing'})
      return false
    } catch {
      return true
    }
  })
  assert.equal(stale,true)
  assert.equal(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.options.folder),'D1 Other')
  const configPath = `.obsidian/plugins/${manifest.id}/data.json`
  const hadLegacyFolders = await browser.executeObsidian(async ({app}, path) => {
    const raw = JSON.parse(await app.vault.adapter.read(path)) as {options:Partial<Options>}
    delete raw.options.folders
    raw.options.folder = 'D1 Legacy'
    await app.vault.adapter.write(path, JSON.stringify(raw))
    return !('folders' in raw.options)
  }, configPath)
  assert.equal(hadLegacyFolders,true)
  await browser.reloadObsidian()
  main = await browser.getWindowHandle()
  await $('.psn-location-select').waitForDisplayed()
  assert.deepEqual(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.options.folders),['D1 Legacy'])
  assert.equal((await savedOptions()).folder,'D1 Legacy')

  const broken = await browser.executeObsidian(async ({app}, path) => {
    const raw = JSON.parse(await app.vault.adapter.read(path)) as {
      options:Partial<Options> & {folders:unknown, folder:unknown}
    }
    raw.options.folders = ['../Escape',' ']
    raw.options.folder = 'Missing'
    await app.vault.adapter.write(path, JSON.stringify(raw))
    return {folders:raw.options.folders, folder:raw.options.folder}
  }, configPath)
  await browser.reloadObsidian()
  main = await browser.getWindowHandle()
  await $('.psn-location-select').waitForDisplayed()
  assert.equal(await $('.psn-add').isEnabled(),false)
  assert.equal(await $('.psn-location-select').isEnabled(),false)
  assert.equal(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.locationsBlocked),true)
  assert.deepEqual((await savedOptions()).folders,broken.folders)
  assert.equal((await savedOptions()).folder,broken.folder)
  const rejectedRepair = await browser.executeObsidian(async ({plugins}) => {
    const succeeded: string[] = []
    for (const value of ['D1 Conflict.md/Child','',' ']) {
      try {
        await plugins.phoenixStickyNotes.addLocation(value)
        succeeded.push(value)
      } catch {
        // A rejected repair must not append an inferred root registration.
      }
    }
    return {
      succeeded,
      blocked:plugins.phoenixStickyNotes.locationsBlocked,
      folders:plugins.phoenixStickyNotes.options.folders,
      folder:plugins.phoenixStickyNotes.options.folder
    }
  })
  assert.deepEqual(rejectedRepair,{succeeded:[],blocked:true,folders:[],folder:''})
  assert.deepEqual((await savedOptions()).folders,broken.folders)
  assert.equal((await savedOptions()).folder,broken.folder)
  await browser.executeObsidian(({app}, id) => {
    const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
    panel.open()
    panel.openTabById(id)
  }, manifest.id)
  await browser.waitUntil(async () =>
    (await handles()).length > 1 || await $('.psn-folders').isExisting())
  if ((await handles()).length > 1) await switchOther('.psn-folders')
  await $('.psn-folder-add').waitForDisplayed()
  assert.equal((await $$('.psn-folder-add')).length,1)
  assert.equal((await $$('.psn-folder-input')).length,0)
  await $('.psn-folder-add').click()
  assert.equal(await $('.psn-folder-draft input').isFocused(),true)
  await $('.psn-folder-draft input').setValue('/')
  await browser.keys('Enter')
  await browser.waitUntil(async () => !(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.locationsBlocked)))
  assert.equal(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.locationsBlocked),false)
  assert.deepEqual((await savedOptions()).folders,[''])
  assert.equal((await savedOptions()).folder,'')
  assert.equal(await $('.psn-folder-remove').isEnabled(),false)
  assert.equal(await $('.psn-folder-remove').getAttribute('disabled'),'true')
  assert.equal(await browser.executeObsidian(async ({plugins}) => {
    try {
      await plugins.phoenixStickyNotes.removeLocation(0, '')
      return false
    } catch {
      return true
    }
  }),true)
  await browser.executeObsidian(({app}) =>
    (app as typeof app & {setting:{close():void}}).setting.close())
  await browser.switchToWindow(main)
  await browser.waitUntil(async () => await $('.psn-add').isEnabled())
})

it('D1b keeps old state on saveData failure and recovers the shared save queue', async () => {
  await browser.executeObsidian(async ({app}) => {
    for (const path of ['D1 Fail A','D1 Fail B']) {
      if (!app.vault.getFolderByPath(path)) await app.vault.createFolder(path)
    }
  })
  await configure({folders:['D1 Fail A','D1 Fail B'], folder:'D1 Fail A', delay:100})
  const failure = await browser.executeObsidian(async ({plugins}) => {
    const plugin = plugins.phoenixStickyNotes
    const original = plugin.saveData.bind(plugin)
    let fail = true
    plugin.saveData = async data => {
      if (fail) {
        fail = false
        throw Error('D1 injected save failure')
      }
      await original(data)
    }
    try {
      await plugin.configure({folder:'D1 Fail B', delay:777})
      return false
    } catch (error) {
      return String(error).includes('D1 injected save failure')
    }
  })
  assert.equal(failure,true)
  assert.deepEqual(await browser.executeObsidian(({plugins}) => ({
    folder:plugins.phoenixStickyNotes.options.folder,
    delay:plugins.phoenixStickyNotes.options.delay
  })),{folder:'D1 Fail A',delay:100})
  assert.equal(await $('.psn-location-select').getValue(),'D1 Fail A')
  assert.equal((await savedOptions()).folder,'D1 Fail A')
  assert.equal((await savedOptions()).delay,100)
  await configure({folder:'D1 Fail B', delay:777})
  assert.equal(await $('.psn-location-select').getValue(),'D1 Fail B')
  assert.equal((await savedOptions()).folder,'D1 Fail B')
  assert.equal((await savedOptions()).delay,777)
  await detach()
  const bounds = (await native()).bounds
  const overlapFailure = await browser.executeObsidian(async ({plugins}, old) => {
    const plugin = plugins.phoenixStickyNotes
    const original = plugin.saveData.bind(plugin)
    let fail = true
    plugin.saveData = async data => {
      if (fail) {
        fail = false
        throw Error('D1 overlapping save failure')
      }
      await original(data)
    }
    const configuration = plugin.configure({delay:888}).then(
      () => false,
      error => String(error).includes('D1 overlapping save failure'))
    const current = (window as unknown as TestWindow).require('electron').remote.getCurrentWindow()
    current.setBounds({...old, x:old.x + 7})
    await new Promise(resolve => window.setTimeout(resolve,1300))
    return configuration
  }, bounds)
  assert.equal(overlapFailure,true)
  await browser.waitUntil(async () => {
    const data = JSON.parse(await read(`.obsidian/plugins/${manifest.id}/data.json`)) as {
      options:Options, bounds:Bounds
    }
    return data.options.delay === 777 && data.bounds.x === bounds.x + 7
  })
  await configure({delay:888})
  assert.equal((await savedOptions()).delay,888)
})

it('D1c keeps same-name files and an already-started Add at the original location', async () => {
  await browser.executeObsidian(async ({app}) => {
    for (const path of ['D1 Race A','D1 Race B']) {
      if (!app.vault.getFolderByPath(path)) await app.vault.createFolder(path)
      if (!app.vault.getFileByPath(path + '/Same.md')) await app.vault.create(path + '/Same.md',path)
    }
  })
  await configure({
    folders:['D1 Race A','D1 Race B'], folder:'D1 Race A',
    template:'D1-{prefix}Started', delay:100
  })
  await card('D1 Race A/Same.md').waitForDisplayed()
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {
      __d1Create?: typeof app.vault.create
      __d1Read?: typeof app.vault.cachedRead
    }
    state.__d1Create = app.vault.create.bind(app.vault)
    state.__d1Read = app.vault.cachedRead.bind(app.vault)
    app.vault.create = async (path, contents, options) => {
      if (path.startsWith('D1 Race A/')) await new Promise(resolve => window.setTimeout(resolve,300))
      return state.__d1Create!(path, contents, options)
    }
    app.vault.cachedRead = async file => {
      if (file.path.startsWith('D1 Race B/')) await new Promise(resolve => window.setTimeout(resolve,400))
      return state.__d1Read!(file)
    }
  })
  await $('.psn-add').click()
  await $('.psn-location-select').selectByAttribute('value','D1 Race B')
  await browser.waitUntil(async () =>
    await $('.psn-location-select').isDisplayed() && !await $('.psn-add').isEnabled())
  await browser.waitUntil(async () => await browser.executeObsidian(({app}) =>
    app.vault.getMarkdownFiles().some(file =>
      file.path.startsWith('D1 Race A/') && file.basename.startsWith('D1-Sticky-Started'))))
  const original = await browser.executeObsidian(async ({app}) =>
    app.vault.getMarkdownFiles()
      .filter(file => file.path.startsWith('D1 Race A/') && file.basename.startsWith('D1-Sticky-Started'))
      .map(file => file.path))
  assert.equal(original.length,1)
  assert.equal(original[0].startsWith('D1 Race A/'),true)
  assert.equal(await exists('D1 Race B/' + original[0].split('/').pop()),false)
  await card('D1 Race B/Same.md').waitForDisplayed()
  assert.equal(await card('D1 Race A/Same.md').isExisting(),false)
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {
      __d1Create?: typeof app.vault.create
      __d1Read?: typeof app.vault.cachedRead
    }
    app.vault.create = state.__d1Create!
    app.vault.cachedRead = state.__d1Read!
    delete state.__d1Create
    delete state.__d1Read
  })
  assert.equal((await read('D1 Race A/Same.md')),'D1 Race A')
  assert.equal((await read('D1 Race B/Same.md')),'D1 Race B')
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {__d1FailRead?: typeof app.vault.cachedRead}
    state.__d1FailRead = app.vault.cachedRead.bind(app.vault)
    app.vault.cachedRead = async file => {
      if (file.path.startsWith('D1 Race B/')) throw Error('D1 read failure')
      return state.__d1FailRead!(file)
    }
  })
  await $('.psn-location-select').selectByAttribute('value','D1 Race A')
  await card('D1 Race A/Same.md').waitForDisplayed()
  await $('.psn-location-select').selectByAttribute('value','D1 Race B')
  await browser.waitUntil(async () =>
    (await $('.psn-empty').getText()).includes('再試行') &&
    (await $$('.psn-card')).length === 0)
  assert.equal((await savedOptions()).folder,'D1 Race B')
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {__d1FailRead?: typeof app.vault.cachedRead}
    app.vault.cachedRead = state.__d1FailRead!
    delete state.__d1FailRead
  })
  await $('.psn-location-select').selectByAttribute('value','D1 Race A')
  await card('D1 Race A/Same.md').waitForDisplayed()
  await $('.psn-location-select').selectByAttribute('value','D1 Race B')
  await card('D1 Race B/Same.md').waitForDisplayed()
  await browser.execute(() => {
    for (const notice of document.querySelectorAll('.notice')) notice.remove()
  })
})

it('A1 checks deployment and preserves YAML across edit/rename; new notes have no color', async () => {
  for (const name of ['main.js','styles.css','manifest.json']) {
    const deployed = await read(`.obsidian/plugins/${manifest.id}/${name}`)
    assert.equal(deployed === readFileSync(name,'utf8'), true, name)
  }
  await $('.psn-ribbon').click()
  await browser.executeObsidianCommand(manifest.id + ':show')
  await card('Colored.md').waitForDisplayed()
  assert.equal(await card('Sub/Hidden.md').isExisting(),false)
  await browser.waitUntil(async () => await card('Colored.md').$('.psn-preview').getText() === 'Original body',
    {timeoutMsg:'Expected the rendered preview to be exactly "Original body" without YAML'})
  const original = await read('Colored.md')
  await configure({delay:5000})
  await card('Colored.md').click()
  await $('.psn-body').setValue('changed')
  await $('.psn-title').click()
  await browser.keys(['Control','a'])
  await browser.keys('Renamed')
  await browser.keys('Enter')
  await browser.keys('Escape')
  await $('.psn-body').waitForExist({reverse:true,timeout:1500})
  await browser.waitUntil(() => exists('Renamed.md'))
  await browser.waitUntil(async () => (await read('Renamed.md')).endsWith('changed'))
  assert.equal(await read('Renamed.md'),original.split('Original body')[0] + 'changed')
  await $('.nav-file-title[data-path="Renamed.md"]').waitForDisplayed()
  await $('.psn-add').click()
  await $('.psn-body').waitForDisplayed()
  const name = await $('.psn-title').getValue()
  assert.match(name,/^(?:Untitled|無題のファイル)(?: \d+)?$/)
  await $('.psn-body').setValue('fresh')
  await browser.keys(['Control','s'])
  await $('.psn-body').waitForExist({reverse:true,timeout:1500})
  await browser.waitUntil(async () => await read(name + '.md') === 'fresh', {timeout:1500})
  await card(name + '.md').click()
  await $('.psn-body').setValue('outside')
  // The duplicate Phoenix heading was removed in the compact header. Click the view's
  // top-left padding (outside the focused card and away from every toolbar control).
  const outsideView=$('.view-content.psn')
  const outsideSize=await outsideView.getSize()
  await outsideView.click({x:3-Math.floor(outsideSize.width/2),y:3-Math.floor(outsideSize.height/2)})
  await $('.psn-body').waitForExist({reverse:true,timeout:1500})
  assert.equal(await read(name + '.md'), 'outside')
  assert.equal(await $('.notice').isExisting(),false)
  await screenshot('A1')
})

it('A2 creates folder and unique names, autosaves and trashes without delayed recreation', async () => {
  await configure({folder:'Scratch', template:'{prefix}Card'})
  await $('.psn-add').click()
  await $('.psn-body').setValue('first')
  await browser.waitUntil(async () => await read('Scratch/Sticky-Card.md') === 'first')
  await $('.psn-add').click()
  await card('Scratch/Sticky-Card 1.md').waitForDisplayed()
  await configure({delay:1500})
  await $('.psn-body').setValue('discard')
  const trash = card('Scratch/Sticky-Card 1.md').$('.psn-trash-2')
  const trashLabel = await trash.getAttribute('title')
  assert.match(trashLabel ?? '', /^(?:Delete note|ノートを削除)$/)
  assert.equal(await trash.getAttribute('aria-label'), trashLabel)
  await trash.click()
  assert.match(await $('.psn-trash-dialog').getText(), /The original note will also be deleted|この付箋の元のノートも削除されます/)
  await $('.psn-confirm').click()
  await browser.waitUntil(async () => !await exists('Scratch/Sticky-Card 1.md'))
  await browser.pause(1700)
  assert.equal(await exists('Scratch/Sticky-Card 1.md'), false)
  assert.equal(await read('Scratch/Sticky-Card.md'),'first')
  await browser.executeObsidian(async ({app}) => {
    const file = app.vault.getFileByPath('Scratch/Sticky-Card.md')!
    await app.vault.modify(file,'external edit')
    await app.vault.rename(file,'Scratch/Moved.md')
  })
  await card('Scratch/Moved.md').waitForDisplayed()
  assert.equal(await card('Scratch/Moved.md').$('.psn-preview').getText(),'external edit')
})

it('N1 keeps title left and three actions fixed in every edit state with Add, Detach and flame', async () => {
  await browser.executeObsidian(async ({app}) => {
    if (!app.vault.getFolderByPath('N1 Header')) await app.vault.createFolder('N1 Header')
    if (!app.vault.getFileByPath('N1 Header/State.md')) await app.vault.create('N1 Header/State.md','before')
  })
  await configure({folders:['','N1 Header'], folder:'N1 Header'})
  await card('N1 Header/State.md').waitForDisplayed()
  assert.ok(await $('.psn-add svg').isExisting())
  assert.ok(await $('.psn-detach svg').isExisting())
  assert.match((await $('.psn-add').getAttribute('aria-label')) ?? '',/Add note|付箋を追加/)
  assert.match((await $('.psn-detach').getAttribute('aria-label')) ?? '',/Open note list in a separate window|付箋一覧を別窓で開く/)
  assert.equal(await $('.psn-ribbon svg.lucide-flame').isExisting(),true)
  const stableHead = () => browser.execute(() => {
    const head = document.querySelector<HTMLElement>('.psn-card-head')!
    const title = head.querySelector<HTMLElement>('.psn-card-title,.psn-title')!
    const actions = head.querySelector<HTMLElement>('.psn-actions')!
    const left = title.getBoundingClientRect()
    const right = actions.getBoundingClientRect()
    const outer = head.getBoundingClientRect()
    return {
      ordered:title.compareDocumentPosition(actions) === Node.DOCUMENT_POSITION_FOLLOWING,
      left:left.left <= right.left,
      fixed:right.right <= outer.right + 1,
      type:title instanceof HTMLInputElement ? title.type : null
    }
  })
  assert.deepEqual(await stableHead(), {ordered:true,left:true,fixed:true,type:null})
  await card('N1 Header/State.md').click()
  assert.deepEqual(await stableHead(), {ordered:true,left:true,fixed:true,type:'text'})
  const titleStyle = await $('.psn-title').getCSSProperty('color')
  await $('.psn-body').setValue('editing')
  await screenshot('N1-edit-light-or-dark')
  await browser.keys(['Control','s'])
  assert.deepEqual(await stableHead(), {ordered:true,left:true,fixed:true,type:null})
  await card('N1 Header/State.md').click()
  await $('.psn-title').setValue('State Renamed')
  await browser.keys('Enter')
  await browser.keys('Escape')
  await card('N1 Header/State Renamed.md').waitForDisplayed()
  assert.deepEqual(await stableHead(), {ordered:true,left:true,fixed:true,type:null})
  await screenshot('N1-after-rename')
  const dark = await $('body.theme-dark').isExisting()
  await browser.executeObsidianCommand('theme:toggle-light-dark')
  await $('body.theme-' + (dark ? 'light' : 'dark')).waitForExist()
  await card('N1 Header/State Renamed.md').click()
  const otherThemeStyle = await $('.psn-title').getCSSProperty('color')
  assert.notEqual(otherThemeStyle.value,titleStyle.value)
  await screenshot('N1-edit-other-theme')
  await browser.keys('Escape')
  await browser.executeObsidianCommand('theme:toggle-light-dark')
  await $('body.theme-' + (dark ? 'dark' : 'light')).waitForExist()
  await restart()
  await card('N1 Header/State Renamed.md').waitForDisplayed()
  await card('N1 Header/State Renamed.md').click()
  await $('.psn-title').waitForDisplayed()
  assert.deepEqual(await stableHead(), {ordered:true,left:true,fixed:true,type:'text'})
  await screenshot('N1-edit-after-reload')
})

it('folder select spacing stays aligned at narrow and normal widths', async () => {
  if (!await $('.psn-detach').isExisting()) await browser.executeObsidianCommand(manifest.id + ':show')
  await $('.psn-detach').waitForDisplayed()
  try {
    for (const width of [320,360,600,180]) {
      const layout = await browser.execute(size => {
        const root = document.querySelector<HTMLElement>('.view-content.psn')!
        root.style.boxSizing = 'border-box'
        root.style.width = size + 'px'
        root.style.maxWidth = 'none'
        const bar = root.querySelector<HTMLElement>('.psn-bar')!
        const select = bar.querySelector<HTMLElement>('.psn-location-select')!
        const actions = bar.querySelector<HTMLElement>('.psn-bar-actions')!
        const selectBox = select.getBoundingClientRect()
        const barBox = bar.getBoundingClientRect()
        const buttons = [...actions.querySelectorAll('button')].map(button => button.getBoundingClientRect())
        const actionBox=actions.getBoundingClientRect()
        return {
          margin:parseFloat(getComputedStyle(select).marginInlineStart),
          wrapped:actionBox.top >= selectBox.bottom - 1,
          gap:actionBox.left-selectBox.right,
          actionCount:buttons.length,
          aligned:Math.abs(selectBox.left - barBox.left) <= 1,
          noOverflow:root.scrollWidth <= root.clientWidth && bar.scrollWidth <= bar.clientWidth &&
            buttons.every(box => box.left >= barBox.left - 1 && box.right <= barBox.right + 1)
        }
      }, width)
      assert.equal(layout.noOverflow,true, `overflow at ${width}px`)
      assert.equal(layout.aligned,true)
      assert.equal(layout.margin,0)
      assert.equal(layout.actionCount,2)
      assert.equal(layout.wrapped,width===180)
      if (width!==180) assert.ok(layout.gap>=2 && layout.gap<=4)
      await screenshot(`folder-spacing-${width}`)
    }
  } finally {
    await browser.execute(() => {
      const root = document.querySelector<HTMLElement>('.view-content.psn')!
      root.style.boxSizing = ''
      root.style.width = ''
      root.style.maxWidth = ''
    })
  }
})

it('D3 keeps the narrow list layout and card actions stable across themes and popout editing', async () => {
  const folder = 'D3 保存先 A/とても長い日本語の親フォルダ'
  const original = folder + '/長い日本語タイトルを持つ付箋の表示確認.md'
  await browser.executeObsidian(async ({app}, paths) => {
    if (!app.vault.getFolderByPath(paths.folder)) await app.vault.createFolder(paths.folder)
    if (!app.vault.getFileByPath(paths.file)) await app.vault.create(paths.file,'D3 本文')
  }, {folder,file:original})
  await configure({folders:['',folder],folder,delay:100})
  await card(original).waitForDisplayed()
  const resize = async (width:number) => {
    await browser.execute(size => {
      const root = document.querySelector<HTMLElement>('.view-content.psn')!
      root.style.boxSizing = 'border-box'
      root.style.width = size + 'px'
      root.style.maxWidth = 'none'
    }, width)
    await browser.pause(100)
  }
  const geometry = () => browser.execute(() => {
    const root = document.querySelector<HTMLElement>('.view-content.psn')!
    const bar = root.querySelector<HTMLElement>('.psn-bar')!
    const select = root.querySelector<HTMLElement>('.psn-location-select')!
    const actions = root.querySelector<HTMLElement>('.psn-bar-actions')!
    const title = root.querySelector<HTMLElement>('.psn-card-title,.psn-title')!
    const cardActions = root.querySelector<HTMLElement>('.psn-actions')!
    const outer = root.getBoundingClientRect()
    const barBox = bar.getBoundingClientRect()
    const selectBox = select.getBoundingClientRect()
    const actionsBox = actions.getBoundingClientRect()
    const titleBox = title.getBoundingClientRect()
    const cardActionsBox = cardActions.getBoundingClientRect()
    return {
      rootWidth:outer.width,
      wrapped:actionsBox.top >= selectBox.bottom - 1,
      actionsRight:Math.abs(actionsBox.right - barBox.right),
      noOverflow:actionsBox.right <= outer.right + 1 && cardActionsBox.right <= outer.right + 1,
      cardOrdered:title.compareDocumentPosition(cardActions) === Node.DOCUMENT_POSITION_FOLLOWING,
      cardSeparated:titleBox.right <= cardActionsBox.left + 1,
      cardRight:Math.abs(cardActionsBox.right - title.closest('.psn-card-head')!.getBoundingClientRect().right),
      options:[...select.querySelectorAll<HTMLOptionElement>('option')].map(option => ({
        text:option.textContent, title:option.title, value:option.value
      }))
    }
  })
  for (const width of [320,360]) {
    await resize(width)
    const narrow = await geometry()
    assert.equal(narrow.rootWidth,width)
    assert.equal(narrow.wrapped,false)
    assert.ok(narrow.actionsRight <= 1)
    assert.equal(narrow.noOverflow,true)
    assert.equal(narrow.cardOrdered,true)
    assert.equal(narrow.cardSeparated,true)
    assert.ok(narrow.cardRight <= 1)
    assert.equal(narrow.options[0].value,'')
    assert.match(narrow.options[0].text ?? '',/^\/.*(?:Vault root|Vault 直下).*$/)
    assert.deepEqual(narrow.options[1],{text:folder,title:folder,value:folder})
    await screenshot(`D3-${width}-narrow`)
  }
  await resize(600)
  const normal = await geometry()
  assert.equal(normal.wrapped,false)
  assert.equal(normal.noOverflow,true)
  assert.equal(normal.cardSeparated,true)
  await screenshot('D3-normal-width')

  const beforeTheme = await $('body.theme-dark').isExisting()
  await card(original).click()
  const darkEdit = await geometry()
  assert.equal(darkEdit.cardOrdered,true)
  assert.equal(darkEdit.cardSeparated,true)
  await screenshot('D3-edit-theme-a')
  await browser.keys('Escape')
  await card(original).waitForDisplayed()
  await browser.executeObsidianCommand('theme:toggle-light-dark')
  await $('body.theme-' + (beforeTheme ? 'light' : 'dark')).waitForExist()
  await card(original).click()
  const otherTheme = await geometry()
  assert.equal(otherTheme.cardOrdered,true)
  assert.equal(otherTheme.cardSeparated,true)
  await screenshot('D3-edit-theme-b')
  await browser.keys('Escape')

  await browser.execute(() => {
    const root = document.querySelector<HTMLElement>('.view-content.psn')!
    root.style.width = ''
  })
  await detach()
  const bounds = (await native()).bounds
  await native({...bounds,width:320,height:600})
  const popup = await geometry()
  assert.equal(popup.wrapped,false)
  assert.equal(popup.noOverflow,true)
  assert.equal(popup.cardSeparated,true)
  await card(original).click()
  assert.equal((await geometry()).cardSeparated,true)
  await screenshot('D3-popout-320-edit')
  await browser.keys('Escape')
  await native(bounds)
  await closeOther()
  await browser.executeObsidianCommand('theme:toggle-light-dark')
  await $('body.theme-' + (beforeTheme ? 'dark' : 'light')).waitForExist()
})

it('N2 persists and synchronizes save locations, suggestions, add and narrow settings', async () => {
  await browser.executeObsidian(async ({app}) => {
    for (const path of ['N2 Alpha','N2 Beta','N2 Nested']) {
      if (!app.vault.getFolderByPath(path)) await app.vault.createFolder(path)
    }
    if (!app.vault.getFileByPath('N2 Alpha/A.md')) await app.vault.create('N2 Alpha/A.md','alpha')
    if (!app.vault.getFileByPath('N2 Beta/B.md')) await app.vault.create('N2 Beta/B.md','beta')
  })
  await configure({folders:['','N2 Alpha','N2 Beta'],folder:'N2 Alpha',template:'N2-{prefix}Card'})
  await card('N2 Alpha/A.md').waitForDisplayed()
  assert.equal(await $('.psn-location-select').getValue(),'N2 Alpha')
  assert.equal((await savedOptions()).folders.length,3)
  await $('.psn-location-select').selectByAttribute('value','N2 Beta')
  await card('N2 Beta/B.md').waitForDisplayed()
  await $('.psn-add').click()
  await $('.psn-body').waitForDisplayed()
  const created = await $('.psn-title').getValue()
  await $('.psn-body').setValue('created beta')
  await browser.keys(['Control','s'])
  await browser.waitUntil(async () => await read('N2 Beta/' + created + '.md') === 'created beta')
  await detach()
  assert.equal(await $('.psn-location-select').getValue(),'N2 Beta')
  await browser.switchToWindow(main)
  await $('.psn-location-select').selectByAttribute('value','N2 Alpha')
  await card('N2 Alpha/A.md').waitForDisplayed()
  await switchOther('.psn-pin')
  assert.equal(await $('.psn-location-select').getValue(),'N2 Alpha')
  await closeOther()
  await browser.executeObsidian(({app}, id) => {
    const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
    panel.open()
    panel.openTabById(id)
  }, manifest.id)
  await browser.waitUntil(async () =>
    (await handles()).length > 1 || await $('.psn-folders').isExisting())
  if ((await handles()).length > 1) await switchOther('.psn-folders')
  assert.deepEqual(await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.options.folders),
    ['','N2 Alpha','N2 Beta'])
  const beforeBlank = (await $$('.psn-folder-row')).length
  await $('.psn-folder-add').click()
  await browser.keys('Tab')
  assert.equal(await $('.psn-folder-draft').isExisting(),true)
  assert.equal((await savedOptions()).folder,'N2 Alpha')
  assert.equal((await savedOptions()).folders.length,beforeBlank)
  await $('.psn-folder-draft input').setValue('N2 Nest')
  await browser.waitUntil(async () => await $('.suggestion-item').isExisting())
  await screenshot('N2-folder-suggestions')
  await browser.keys('Enter')
  await browser.waitUntil(async () => (await savedOptions()).folders.includes('N2 Nested'))
  assert.equal(await $('.psn-folder-draft').isExisting(),false)
  await $('.psn-folder-add').click()
  await $('.psn-folder-draft input').setValue('N2 New/Manual')
  await browser.keys('Enter')
  await browser.waitUntil(async () => (await savedOptions()).folders.includes('N2 New/Manual'))
  const fullPath = await browser.execute(() => {
    const row = [...document.querySelectorAll<HTMLInputElement>('.psn-folder-input')]
      .find(input => input.value === 'N2 New/Manual')!
    return {value:row.value,title:row.title}
  })
  assert.equal(fullPath.value,'N2 New/Manual')
  assert.equal(fullPath.title,'N2 New/Manual')
  const duplicates = await browser.execute(() => {
    const settings = document.querySelector<HTMLElement>('.psn-settings')!
    settings.style.width = '300px'
    const rows = [...settings.querySelectorAll<HTMLElement>('.psn-folder-row')]
    return rows.every(row => {
      const input = row.querySelector('input')!.getBoundingClientRect()
      const remove = row.querySelector('.psn-folder-remove')!.getBoundingClientRect()
      return input.right <= remove.left + 1
    })
  })
  assert.equal(duplicates,true)
  await screenshot('N2-locations-narrow')
  await browser.keys('Escape')
  await browser.switchToWindow(main)
  await configure({folder:'N2 Nested'})
  await browser.executeObsidian(({app}, id) => {
    const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
    panel.open()
    panel.openTabById(id)
  }, manifest.id)
  await browser.waitUntil(async () =>
    (await handles()).length > 1 || await $('.psn-folders').isExisting())
  if ((await handles()).length > 1) await switchOther('.psn-folders')
  await browser.execute(() => {
    const input = [...document.querySelectorAll<HTMLInputElement>('.psn-folder-input')]
      .find(item => item.value === 'N2 Nested')!
    input.parentElement!.querySelector<HTMLButtonElement>('.psn-folder-remove')!.click()
  })
  await browser.waitUntil(async () => !(await savedOptions()).folders.includes('N2 Nested'))
  assert.notEqual((await savedOptions()).folder,'N2 Nested')
  assert.equal((await savedOptions()).folders.includes((await savedOptions()).folder),true)
})

it('D2 confirms folder suggestions once, preserves drafts and localizes validation', async () => {
  const folders = [
    ...Array.from({length:55}, (_, index) => `D2 Candidate ${String(index).padStart(2,'0')}`),
    'D2 Parent A/Same','D2 Parent B/Same','D2 Base'
  ]
  await browser.executeObsidian(async ({app}, paths) => {
    for (const path of paths) {
      if (!app.vault.getFolderByPath(path)) await app.vault.createFolder(path)
    }
  }, folders)
  await configure({folders:['','D2 Base'], folder:'D2 Base'})
  const previousLanguage = await browser.execute(() => {
    const previous = window.localStorage.getItem('language')
    window.localStorage.setItem('language','ja')
    return previous
  })
  const openFolderSettings = async () => {
    await browser.executeObsidian(({app}, id) => {
      const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
      panel.open()
      panel.openTabById(id)
    }, manifest.id)
    await browser.waitUntil(async () =>
      (await handles()).length > 1 || await $('.psn-folders').isExisting())
    if ((await handles()).length > 1) await switchOther('.psn-folders')
    await $('.psn-folders').waitForDisplayed()
  }
  try {
    await restart()
    await openFolderSettings()
    const layout = await browser.execute(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('.psn-folder-entry:not(.psn-folder-draft) .psn-folder-row')]
      const add = document.querySelector<HTMLElement>('.psn-folder-add')!.getBoundingClientRect()
      const boxes = rows.map(row => {
        const input = row.querySelector('input')!.getBoundingClientRect()
        const remove = row.querySelector('.psn-folder-remove')!.getBoundingClientRect()
        return {inputRight:input.right, removeLeft:remove.left, removeRight:remove.right, removeTop:remove.top}
      })
      return {adds:document.querySelectorAll('.psn-folder-add').length,
        confirms:document.querySelectorAll('.psn-folder-confirm').length,
        addLeft:add.left, addRight:add.right, addTop:add.top, boxes}
    })
    assert.equal(layout.adds,1)
    assert.equal(layout.confirms,0)
    assert.ok(layout.boxes[0].inputRight <= layout.addLeft)
    assert.ok(layout.addRight <= layout.boxes[0].removeLeft)
    assert.ok(Math.abs(layout.addTop - layout.boxes[0].removeTop) < 2)
    assert.ok(layout.boxes.every(box => Math.abs(box.removeRight - layout.boxes[0].removeRight) < 2))
    await browser.executeObsidian(({plugins}) => {
      const plugin = plugins.phoenixStickyNotes
      const state = window as Window & {
        __d2AddLocation?: typeof plugin.addLocation
        __d2AddCalls?: number
        __d2Fail?: boolean
      }
      state.__d2AddLocation = plugin.addLocation.bind(plugin)
      state.__d2AddCalls = 0
      plugin.addLocation = async value => {
        state.__d2AddCalls = (state.__d2AddCalls ?? 0) + 1
        if (state.__d2Fail) throw Error('test save failure')
        await state.__d2AddLocation!(value)
      }
    })

    const addDraft = async (value:string) => {
      await $('.psn-folder-add').click()
      assert.equal(await $('.psn-folder-draft input').isFocused(),true)
      await $('.psn-folder-draft input').setValue(value)
    }
    const calls = () => browser.execute(() =>
      (window as Window & {__d2AddCalls?:number}).__d2AddCalls)

    await addDraft('D2 Candidate')
    await browser.waitUntil(async () => (await $$('.suggestion-item')).length === 50)
    const suggestionLabels = await $$('.suggestion-item').map(item => item.getText())
    assert.deepEqual(suggestionLabels.slice(0,2), [
      'D2 Candidate 00','D2 Candidate 01'
    ])
    assert.equal((await $$('.psn-folder-draft')).length,1)
    await $('.psn-folder-add').isEnabled().then(enabled => assert.equal(enabled,false))
    await browser.keys('Tab')
    assert.equal(await $('.psn-folder-draft').isExisting(),true)
    assert.equal(await calls(),0)
    await $('.psn-folder-draft input').click()
    await $('.psn-folder-draft input').setValue('D2 Candidate')
    await browser.waitUntil(async () => (await $$('.suggestion-item')).length === 50)
    await (await $$('.suggestion-item'))[0].click()
    await browser.waitUntil(async () =>
      (await savedOptions()).folders.includes('D2 Candidate 00'))
    assert.equal(await calls(),1)
    assert.equal(await $('.psn-folder-draft').isExisting(),false)

    await addDraft('D2 Candidate 12')
    await browser.waitUntil(async () => await $('.suggestion-item').isExisting())
    await browser.keys('Enter')
    await browser.waitUntil(async () =>
      (await savedOptions()).folders.includes('D2 Candidate 12'))
    assert.equal(await calls(),2)

    await addDraft('D2 Manual/Free')
    await browser.keys('Enter')
    await browser.waitUntil(async () =>
      (await savedOptions()).folders.includes('D2 Manual/Free'))
    assert.equal(await calls(),3)

    await $('.psn-folder-add').click()
    await browser.keys('Enter')
    await $('.psn-folder-draft .psn-folder-error').waitForDisplayed()
    assert.equal(await $('.psn-folder-draft input').getValue(),'')
    await $('.psn-folder-draft .psn-folder-remove').click()
    assert.equal(await $('.psn-folder-draft').isExisting(),false)

    await browser.execute(() => { (window as Window & {__d2Fail?:boolean}).__d2Fail = true })
    await addDraft('D2 Save Failure')
    await browser.keys('Enter')
    await $('.psn-folder-draft .psn-folder-error').waitForDisplayed()
    assert.equal(await $('.psn-folder-draft input').getValue(),'D2 Save Failure')
    assert.equal((await savedOptions()).folders.includes('D2 Save Failure'),false)
    await browser.execute(() => { (window as Window & {__d2Fail?:boolean}).__d2Fail = false })
    await $('.psn-folder-draft input').click()
    await browser.keys('Enter')
    await browser.waitUntil(async () => (await savedOptions()).folders.includes('D2 Save Failure'))

    await addDraft('D2 IME')
    await browser.execute(() => {
      const input = document.querySelector<HTMLInputElement>('.psn-folder-draft input')!
      input.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}))
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key:'Enter', code:'Enter', bubbles:true, isComposing:true
      }))
    })
    await browser.pause(100)
    assert.equal(await calls(),5)
    assert.equal(await $('.psn-folder-draft').isExisting(),true)
    await browser.execute(() =>
      document.querySelector<HTMLInputElement>('.psn-folder-draft input')!
        .dispatchEvent(new CompositionEvent('compositionend', {bubbles:true, data:'D2 IME'})))
    await browser.keys('Escape')
    assert.equal(await $('.psn-folder-draft').isExisting(),false)

    await addDraft('D2 Manual/Free')
    await browser.keys('Enter')
    await browser.waitUntil(async () =>
      (await $('.psn-folder-draft .psn-folder-error').getText()) === 'この保存先は登録済みです。')
    assert.equal((await $('.psn-folder-draft .psn-folder-error').getText()).includes('Error:'),false)
    assert.equal(await $('.psn-folder-draft input').getValue(),'D2 Manual/Free')
    await browser.execute(() =>
      document.querySelector<HTMLElement>('.psn-settings .setting-item-heading')!.click())
    assert.equal(await $('.psn-folder-draft').isExisting(),true)
    await $('.psn-folder-draft input').click()
    await browser.keys('Escape')

    await addDraft('Same')
    await browser.waitUntil(async () => (await $$('.suggestion-item')).length === 2)
    assert.deepEqual(await $$('.suggestion-item').map(item => item.getText()), [
      'D2 Parent A/Same','D2 Parent B/Same'
    ])
    await $('.psn-folder-draft input').click()
    await browser.execute(() => {
      const input = document.querySelector<HTMLInputElement>('.psn-folder-draft input')!
      const container = input.closest<HTMLElement>('.vertical-tab-content')
      if (container) container.scrollTop = container.scrollHeight
    })
    await browser.waitUntil(async () => !await $('.suggestion-item').isExisting())
    assert.equal(await $('.psn-folder-draft').isExisting(),true)
    await $('.psn-folder-draft input').click()
    await browser.keys('Escape')

    await addDraft('D2 Fresh')
    await browser.executeObsidian(async ({app}) => {
      if (!app.vault.getFolderByPath('D2 Fresh Folder')) {
        await app.vault.createFolder('D2 Fresh Folder')
      }
    })
    await $('.psn-folder-draft input').setValue('D2 Fresh Folder')
    await browser.waitUntil(async () =>
      (await $('.suggestion-item').getText()).includes('D2 Fresh Folder'))
    await browser.keys('Escape')

    const narrow = await browser.execute(() => {
      const settings = document.querySelector<HTMLElement>('.psn-settings')!
      const folder = settings.querySelector<HTMLElement>('.psn-folders')!
      settings.style.width = '300px'
      const info = folder.querySelector<HTMLElement>('.setting-item-info')!.getBoundingClientRect()
      const control = folder.querySelector<HTMLElement>('.setting-item-control')!.getBoundingClientRect()
      return {
        below:info.bottom <= control.top + 1,
        remove:folder.querySelector<HTMLButtonElement>('.psn-folder-remove')!.title
      }
    })
    assert.equal(narrow.below,true)
    assert.equal(narrow.remove,'登録済み保存先から外す')
    await screenshot('D2-folders-ja-narrow')
    await browser.executeObsidian(({app}) =>
      (app as typeof app & {setting:{close():void}}).setting.close())
    await browser.switchToWindow(main)
    await $('.psn-folders').waitForExist({reverse:true})
    await openFolderSettings()
    assert.equal(await $('.psn-folder-draft').isExisting(),false)
    assert.equal(await $('.suggestion-item').isExisting(),false)
    await browser.executeObsidian(({app}) =>
      (app as typeof app & {setting:{close():void}}).setting.close())
    await browser.switchToWindow(main)

    await browser.execute(() => window.localStorage.setItem('language','en'))
    await restart()
    await openFolderSettings()
    assert.equal(await $('.psn-color-mode .setting-item-name').getText(), 'Note coloring')
    const modeControls = await browser.execute(() =>
      [...document.querySelectorAll<HTMLSelectElement>('.psn-color-mode select')].map(select => ({
        cls:select.className, width:select.offsetWidth, height:select.offsetHeight,
        disabled:select.disabled, visibility:getComputedStyle(select).visibility,
        choices:[...select.options].map(option => [option.value,option.text])
      })))
    console.log('P5 English color controls',JSON.stringify(modeControls))
    const modes = modeControls.filter(control => control.width && control.height && control.visibility === 'visible')
    assert.equal(modes.length,1)
    assert.deepEqual(modes[0].choices, [['off','Off'],['suggest','Suggest a color'],['auto','Automatic']])
    const colorBefore = await savedOptions()
    const englishMode = $('.psn-color-mode select:not(.is-measuring)')
    for (const value of ['off','suggest','auto'] as const) {
      await englishMode.selectByAttribute('value',value)
      await browser.waitUntil(async () => (await savedOptions()).colorMode === value)
      assert.equal(await $('.psn-color-mode .setting-item-description').getText(),colorModeDescriptions[value][0])
      assert.equal(await $('.psn-color-strategy').isDisplayed(),value !== 'off')
    }
    const englishStrategy = $('.psn-color-strategy select:not(.is-measuring)')
    assert.equal(await englishStrategy.$('option[value="content"]').getText(),'Content (classifier v0.4.0)')
    for (const value of ['content','impression','similarity','random'] as const) {
      await englishStrategy.selectByAttribute('value',value)
      await browser.waitUntil(async () => (await savedOptions()).colorStrategy === value)
      assert.equal(await $('.psn-color-strategy .setting-item-description').getText(),colorStrategyDescriptions[value][0])
      await $('.psn-color-strategy').scrollIntoView({block:'center'})
      await screenshot('P5-copy-en-'+value)
    }
    await englishStrategy.selectByAttribute('value',colorBefore.colorStrategy)
    await browser.waitUntil(async () => (await savedOptions()).colorStrategy === colorBefore.colorStrategy)
    await englishMode.selectByAttribute('value',colorBefore.colorMode)
    await browser.waitUntil(async () => (await savedOptions()).colorMode === colorBefore.colorMode)
    await $('.psn-folder-add').click()
    await $('.psn-folder-draft input').setValue('D2 Manual/Free')
    await browser.keys('Enter')
    await browser.waitUntil(async () =>
      (await $('.psn-folder-draft .psn-folder-error').getText()) ===
        'This save location is already registered.')
    await screenshot('D2-folders-en-validation')
  } finally {
    await browser.switchToWindow(main)
    await browser.executeObsidian(({plugins}) => {
      const plugin = plugins.phoenixStickyNotes
      const state = window as Window & {__d2AddLocation?: typeof plugin.addLocation}
      if (state.__d2AddLocation) plugin.addLocation = state.__d2AddLocation
      delete state.__d2AddLocation
    })
    await browser.execute(previous => {
      if (previous === null) window.localStorage.removeItem('language')
      else window.localStorage.setItem('language', previous)
    }, previousLanguage)
    await restart()
  }
})

it('N3 protects conflicts and failures and serializes save-location races', async () => {
  await browser.executeObsidian(async ({app}) => {
    for (const path of ['N3 Alpha','N3 Beta','N3 Gamma']) {
      if (!app.vault.getFolderByPath(path)) await app.vault.createFolder(path)
      if (!app.vault.getFileByPath(path + '/Note.md')) await app.vault.create(path + '/Note.md',path)
    }
  })
  await configure({folders:['N3 Alpha','N3 Beta','N3 Gamma'],folder:'N3 Alpha',delay:10000})
  await card('N3 Alpha/Note.md').click()
  await $('.psn-body').setValue('conflicting draft')
  await browser.executeObsidian(async ({app}) => {
    await app.vault.modify(app.vault.getFileByPath('N3 Alpha/Note.md')!,'external')
  })
  await $('.psn-location-select').selectByAttribute('value','N3 Beta')
  await browser.waitUntil(async () => await $('.psn-location-select').getValue() === 'N3 Alpha')
  await $('.psn-state[data-kind="conflict"]').waitForDisplayed()
  assert.equal(await $('.psn-body').getValue(),'conflicting draft')
  await screenshot('N3-conflict-blocks-location')
  await $('.psn-keep').click()
  await $('.psn-location-select').selectByAttribute('value','N3 Beta')
  await card('N3 Beta/Note.md').waitForDisplayed()
  await $('.psn-location-select').selectByAttribute('value','N3 Alpha')
  await card('N3 Alpha/Note.md').waitForDisplayed()
  assert.equal(await $('.psn-state[data-kind="badge"]').isExisting(),true)
  await card('N3 Alpha/Note.md').click()
  await $('.psn-location-select').selectByAttribute('value','N3 Beta')
  await browser.waitUntil(async () => await $('.psn-location-select').getValue() === 'N3 Alpha')
  await discardDraft()
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {__psnProcess?: typeof app.vault.process}
    state.__psnProcess = app.vault.process.bind(app.vault)
    app.vault.process = async () => { throw Error('N3 disk full') }
  })
  await card('N3 Alpha/Note.md').click()
  await $('.psn-body').setValue('failed draft')
  await $('.psn-location-select').selectByAttribute('value','N3 Gamma')
  await $('.psn-state[data-kind="failed"]').waitForDisplayed()
  assert.equal(await $('.psn-location-select').getValue(),'N3 Alpha')
  assert.equal(await $('.psn-body').getValue(),'failed draft')
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {__psnProcess?: typeof app.vault.process}
    app.vault.process = state.__psnProcess!
    delete state.__psnProcess
  })
  await $('.psn-retry').click()
  await browser.waitUntil(async () => await read('N3 Alpha/Note.md') === 'failed draft')
  await $('.psn-state').waitForExist({reverse:true})
  await $('.psn-body').click()
  await browser.keys('Escape')
  await $('.psn-body').waitForExist({reverse:true})
  await browser.executeObsidian(async ({plugins}) => {
    await Promise.all([
      plugins.phoenixStickyNotes.configure({folder:'N3 Beta'}),
      plugins.phoenixStickyNotes.configure({folder:'N3 Gamma'}),
      plugins.phoenixStickyNotes.configure({folder:'N3 Beta'})
    ])
  })
  await browser.waitUntil(async () =>
    await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.options.folder) === 'N3 Beta')
  await card('N3 Beta/Note.md').waitForDisplayed()
  assert.equal(await card('N3 Alpha/Note.md').isExisting(),false)
  assert.equal(await card('N3 Gamma/Note.md').isExisting(),false)
  assert.equal((await savedOptions()).folder,'N3 Beta')
})

it('A3 toggles native pin, reuses lists and independent Markdown popup, persists pin across restart', async () => {
  await configure({mode:true, pinned:true, popupWidth:445,popupHeight:510, min:3,max:3})
  const list = await detach()
  assert.equal((await native()).bounds.width,360)
  assert.equal((await native()).pinned,true)
  await $('.psn-pin').click()
  // Configuration is applied only after the settings write completes.
  // Wait for that specific committed setting, then assert native and UI state independently.
  await browser.waitUntil(() => browser.executeObsidian(
    ({plugins}) => plugins.phoenixStickyNotes.options.pinned === false
  ), {timeout:2000, interval:25, timeoutMsg:'Unpin setting did not commit'})
  assert.equal((await native()).pinned,false)
  assert.equal(await $('.psn-pin').getAttribute('aria-pressed'),'false')
  await browser.switchToWindow(main)
  await $('.psn-ribbon').click()
  await count(2)
  await card('Welcome.md').$('.psn-external-link').click()
  await count(3)
  const popup = (await handles()).find(id => id !== main && id !== list)!
  await browser.switchToWindow(popup)
  await $('.workspace-leaf-content[data-type="markdown"]').waitForDisplayed()
  assert.equal((await native()).pinned,true)
  assert.equal((await native()).bounds.width,445)
  assert.equal((await native()).bounds.height,510)
  await browser.switchToWindow(main)
  await card('Welcome.md').$('.psn-external-link').click()
  await stable(3,400)
  assert.deepEqual(await markdown(),[{main:false,file:'Welcome.md'}])
  await browser.switchToWindow(popup)
  await closePopout()
  await count(2)
  assert.equal(await $('.psn-farewell-toast').isExisting(),false)
  await stable(2)
  assert.deepEqual(await markdown(),[])
  assert.equal(await $('.notice').isExisting(),false)
  await card('Welcome.md').$('.psn-book-open').click()
  await $('.workspace-split.mod-root .workspace-leaf-content[data-type="markdown"]').waitForDisplayed()
  assert.deepEqual(await markdown(),[{main:true,file:'Welcome.md'}])
  await configure({mode:false,startup:true})
  await browser.switchToWindow(list)
  await closeOther()
  await restart()
  await switchOther()
  assert.equal((await native()).pinned,false)
  assert.equal(await $('.psn-pin').getAttribute('aria-pressed'),'false')
  await $('.psn-pin').click()
  await browser.waitUntil(async () => (await native()).pinned)
  assert.equal(await $('.psn-pin').getAttribute('aria-pressed'),'true')
})

it('② observes only stable normal bounds, reuses in place, and uses standard placement on display failure', async () => {
  await configure({mode:false,startup:false,pinned:false})
  const list = await detach()
  const initial = await native()
  const moved = {...initial.bounds,x:initial.bounds.x + 11}
  assert.deepEqual((await native(moved)).bounds,moved)
  await browser.pause(400)
  assert.deepEqual((await native()).bounds,moved)
  await browser.switchToWindow(main)
  await browser.executeObsidian(async ({plugins}) => {
    await plugins.phoenixStickyNotes.detach()
  })
  await browser.switchToWindow(list)
  assert.deepEqual((await native()).bounds,moved)
  await browser.execute(() => {
    const current = (window as unknown as TestWindow).require('electron').remote.getCurrentWindow()
    current.maximize()
  })
  assert.equal((await native()).maximized,true)
  await browser.pause(400)
  await browser.switchToWindow(main)
  const savedBeforeMaximize = JSON.parse(
    await read(`.obsidian/plugins/${manifest.id}/data.json`)) as {bounds?:Bounds}
  console.log('bounds before maximize comparison', {moved, saved:savedBeforeMaximize.bounds})
  await browser.waitUntil(async () => {
    const saved = JSON.parse(await read(`.obsidian/plugins/${manifest.id}/data.json`)) as {bounds:Bounds}
    return sameBounds(saved.bounds,moved)
  })
  await browser.switchToWindow(list)
  await browser.execute(() => {
    const current = (window as unknown as TestWindow).require('electron').remote.getCurrentWindow()
    current.restore()
  })
  await browser.execute(() => {
    const current = (window as unknown as TestWindow).require('electron').remote.getCurrentWindow()
    current.minimize()
  })
  assert.equal((await native()).minimized,true)
  await browser.pause(400)
  await browser.switchToWindow(main)
  await browser.waitUntil(async () => {
    const saved = JSON.parse(await read(`.obsidian/plugins/${manifest.id}/data.json`)) as {bounds:Bounds}
    return sameBounds(saved.bounds,moved)
  })
  await browser.switchToWindow(list)
  await browser.execute(() => {
    const current = (window as unknown as TestWindow).require('electron').remote.getCurrentWindow()
    current.restore()
  })
  const final = {...moved,x:moved.x + 13}
  await native(final)
  await closeOther()
  await browser.waitUntil(async () => {
    const saved = JSON.parse(await read(`.obsidian/plugins/${manifest.id}/data.json`)) as {bounds:Bounds}
    return sameBounds(saved.bounds,final)
  })
  const patched = await browser.execute(() => {
    const probe = window as unknown as TestWindow & {__psnRequire?: TestWindow['require']}
    probe.__psnRequire = probe.require
    probe.require = (name: 'electron') => {
      const electron = probe.__psnRequire!(name)
      return name === 'electron' ? {
        ...electron,
        remote:{...electron.remote,
          screen:{...electron.remote.screen, getAllDisplays:() => { throw Error('isolated display failure') }}}
      } : electron
    }
    return true
  })
  assert.equal(patched,true)
  try {
    await $('.psn-detach').click()
    await switchOther()
    const fallback = await native()
    assert.ok(fallback.bounds.width >= 240 && fallback.bounds.height >= 200)
  } finally {
    await browser.switchToWindow(main)
    await browser.execute(() => {
      const probe = window as unknown as TestWindow & {__psnRequire?: TestWindow['require']}
      if (probe.__psnRequire) probe.require = probe.__psnRequire
      delete probe.__psnRequire
    })
  }
  await switchOther()
  await closeOther()
})

it('A3 settings share pin state and reject reversed waits without persisting them', async () => {
  await configure({mode:true, pinned:false, min:3, max:3, preview:2, farewell:true})
  await card('Welcome.md').waitForDisplayed()
  await browser.executeObsidian(({app}, id) => {
    const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
    panel.open()
    panel.openTabById(id)
  }, manifest.id)
  await browser.waitUntil(async () => (await handles()).length > 1 || await $('.psn-pinned').isExisting())
  if ((await handles()).length > 1) await switchOther('.psn-pinned')
  assert.notEqual(await $('.psn-farewell').getCSSProperty('position').then(value => value.value), 'fixed')
  assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('.psn-settings .setting-item')]
    .map(item => item.className).filter(name => /psn-(wait-range|farewell|flame)\b/.test(name))
    .map(name => name.match(/psn-(wait-range|farewell|flame)\b/)?.[1])), ['wait-range','farewell','flame'])
  assert.equal(await $('.psn-wait-range .psn-min input').isExisting(),true)
  assert.equal(await $('.psn-wait-range .psn-max input').isExisting(),true)
  const overlaps = await browser.execute(() => [...document.querySelectorAll<HTMLElement>('.psn-settings .setting-item')]
    .flatMap(item => {
      const info = item.querySelector<HTMLElement>('.setting-item-info')?.getBoundingClientRect()
      const control = item.querySelector<HTMLElement>('.setting-item-control')?.getBoundingClientRect()
      if (!info || !control || !info.width || !control.width) return []
      return info.right > control.left && info.left < control.right &&
        info.bottom > control.top && info.top < control.bottom ? [item.className] : []
    }))
  assert.deepEqual(overlaps, [])
  const toggle = $('.psn-pinned .checkbox-container')
  assert.ok(!(await toggle.getAttribute('class'))!.includes('is-enabled'))
  await toggle.click()
  assert.equal(await browser.execute(() =>
    getComputedStyle(document.querySelector('.psn-settings .psn-preview')!).getPropertyValue('-webkit-line-clamp')), 'none')
  const preview = $('.psn-preview input')
  await preview.setValue('4')
  await $('.psn-max input').click()
  await browser.waitUntil(async () => (await savedOptions()).preview === 4)
  const settingsWindow = await browser.getWindowHandle()
  await browser.switchToWindow(main)
  assert.equal(await browser.execute(() =>
    getComputedStyle(document.querySelector('.psn-card .psn-preview')!).getPropertyValue('-webkit-line-clamp')), '4')
  await browser.switchToWindow(settingsWindow)
  await preview.setValue('2')
  await $('.psn-max input').click()
  await browser.waitUntil(async () => (await savedOptions()).preview === 2)
  await browser.switchToWindow(main)
  assert.equal(await browser.execute(() =>
    getComputedStyle(document.querySelector('.psn-card .psn-preview')!).getPropertyValue('-webkit-line-clamp')), '2')
  await browser.switchToWindow(settingsWindow)
  const farewell = $('.psn-farewell .checkbox-container')
  assert.ok((await farewell.getAttribute('class'))!.includes('is-enabled'))
  await farewell.click()
  await browser.waitUntil(async () => (await savedOptions()).farewell === false)
  assert.ok(!(await farewell.getAttribute('class'))!.includes('is-enabled'))
  await farewell.click()
  await browser.waitUntil(async () => (await savedOptions()).farewell === true)
  assert.ok((await farewell.getAttribute('class'))!.includes('is-enabled'))
  await $('.psn-min input').setValue('4')
  await $('.psn-max input').click()
  assert.equal(await $('.psn-min input').getValue(),'3')
  if ((await browser.getWindowHandle()) !== main) await browser.closeWindow()
  else await browser.keys('Escape')
  await browser.switchToWindow(main)
  await count(1)
  const data = await savedOptions()
  assert.equal(data.min,3)
  assert.equal(data.pinned,true)
  assert.equal(data.preview,2)
  assert.equal(data.farewell,true)
  await detach()
  assert.equal((await native()).pinned,true)
})


it('bulk coloring confirms all registered direct notes and preserves excluded or conflicting data', async () => {
  const original = await browser.executeObsidian(({plugins}) => ({...plugins.phoenixStickyNotes.options}))
  const paths = ['Bulk A/Manual.md','Bulk B/Plain.md','Bulk A/Bad.md','Bulk A/Fail.md',
    'Bulk B/Stale.md','Bulk A/Sub/Outside.md','Bulk Outside/Excluded.md'] as const
  const initial = ['---\n# 会議用\ncolor: pink\ncustom: keep\ncustomNumber: 42\n---\n# 本文の見出し\nmanual','plain body',
    '---\ncolor: [broken\n---\nbroken','---\ncolor: pink\n---\nfail',
    '---\ncolor: pink\n---\nstale','---\ncolor: pink\n---\nchild','---\ncolor: pink\n---\nexcluded']
  const restore = async () => browser.executeObsidian(({app}) => {
    const probe = app as typeof app & {bulkOriginal?:typeof app.fileManager.processFrontMatter}
    if (probe.bulkOriginal) {
      app.fileManager.processFrontMatter = probe.bulkOriginal
      delete probe.bulkOriginal
    }
  })
  try {
    await configure({mode:false,colorMode:'off',colorEnabled:true,colorStrategy:'random'})
    await browser.executeObsidian(async ({app}, names, bodies) => {
      for (const folder of ['Bulk A','Bulk B','Bulk A/Sub','Bulk Outside']) await app.vault.createFolder(folder)
      for (let i=0;i<names.length;i++) await app.vault.create(names[i],bodies[i])
    },paths,initial)
    await configure({folders:['Bulk A','Bulk B'],folder:'Bulk A',colorMode:'auto'})
    await browser.executeObsidian(({app},id) => {
      const panel = (app as typeof app & {setting:{open():void,openTabById(id:string):void}}).setting
      panel.open()
      panel.openTabById(id)
    },manifest.id)
    await browser.waitUntil(async () => (await handles()).length > 1 || await $('.psn-bulk-color').isExisting())
    if ((await handles()).length > 1) await switchOther('.psn-bulk-color')
    const button = () => $('.psn-settings .psn-color-strategy .psn-bulk-color')
    await button().waitForDisplayed()
    assert.ok(colorModeDescriptions.auto.includes(await $('.psn-color-mode .setting-item-description').getText()))
    assert.ok(colorStrategyDescriptions.random.includes(await $('.psn-color-strategy .setting-item-description').getText()))
    await button().click()
    await $('.psn-bulk-color-dialog').waitForDisplayed()
    const warning = await $('.psn-bulk-color-dialog').getText()
    assert.match(warning,/Random|ランダム/)
    assert.match(warning,/5/)
    assert.match(warning,/Bulk A/)
    assert.match(warning,/Bulk B/)
    assert.match(warning,/# For the meeting|# 会議用/)
    assert.match(warning,/# headings|# 見出し/)
    assert.match(warning,/new colors are automatic|上書きした色は自動色になります/)
    await screenshot('bulk-color-warning')
    await $('.psn-bulk-color-cancel').click()
    await $('.psn-bulk-color-dialog').waitForExist({reverse:true})
    for (let i=0;i<paths.length;i++) assert.equal(await read(paths[i]),initial[i])
    await button().click()
    await $('.psn-bulk-color-dialog').waitForDisplayed()
    await browser.keys('Escape')
    await $('.psn-bulk-color-dialog').waitForExist({reverse:true})
    for (let i=0;i<paths.length;i++) assert.equal(await read(paths[i]),initial[i])
    await button().click()
    await $('.psn-bulk-color-dialog').waitForDisplayed()
    await browser.executeObsidian(async ({app}) => {
      await app.vault.process(app.vault.getFileByPath('Bulk B/Stale.md')!, text => text+' edited')
      await app.vault.create('Bulk B/New.md','---\ncolor: pink\n---\nnew')
      const probe = app as typeof app & {bulkOriginal?:typeof app.fileManager.processFrontMatter}
      const original = app.fileManager.processFrontMatter.bind(app.fileManager)
      probe.bulkOriginal = original
      app.fileManager.processFrontMatter = async function(file,fn,options) {
        if (file.path === 'Bulk A/Fail.md') throw Error('Injected bulk write failure')
        return original(file,fn,options)
      }
    })
    await $('.psn-bulk-color-confirm').click()
    await browser.waitUntil(async () => (await read(paths[1])).includes('phoenix-auto-color:'))
    for (const i of [0,1]) {
      const name = paths[i]
      const expected = colorForStrategy('random',{noteId:name,title:name.split('/').pop()!.slice(0,-3),body:''})
      const actual = await read(name)
      assert.match(actual,new RegExp('^color: '+expected+'$','m'))
      assert.match(actual,new RegExp('^phoenix-auto-color: '+expected+'$','m'))
      assert.ok(actual.endsWith(i===0?'# 本文の見出し\nmanual':'plain body'))
    }
    assert.match(await read(paths[0]),/^custom: keep$/m)
    assert.match(await read(paths[0]),/^customNumber: 42$/m)
    console.log('Bulk YAML fixture comment retained:', (await read(paths[0])).includes('# 会議用'))
    for (const i of [2,3,5,6]) assert.equal(await read(paths[i]),initial[i])
    assert.equal(await read(paths[4]),initial[4]+' edited')
    assert.equal(await read('Bulk B/New.md'),'---\ncolor: pink\n---\nnew')
    await browser.waitUntil(async () => await browser.executeObsidian(({plugins}) =>
      !(plugins.phoenixStickyNotes as unknown as {bulkRunning:boolean}).bulkRunning))
    await notice(/一部の付箋を色付けできませんでした。色を付けました：2件。同じ色：0件。色を判断できない：0件。編集状況などにより見送り：1件。ファイル処理の失敗：2件|Some notes could not be colored. Colored: 2. Already the same color: 0. No suitable color: 0. Skipped to protect edits: 1. File errors: 2/)
    await screenshot('bulk-color-result')
    await restore()
    // Manual ownership was replaced by automatic ownership; the next edit may recolor it.
    const previous = colorForStrategy('random',{noteId:paths[0],title:'Manual',body:'manual'})
    const next = ['緊急対応が必要','作業完了','調べたい質問'].map(body => ({body,color:
      colorForStrategy('content',{noteId:paths[0],title:'Manual',body:'# 本文の見出し\n'+body})})).find(item => item.color !== 'none' && item.color !== previous)
    assert.ok(next)
    await configure({colorStrategy:'content'})
    await browser.executeObsidian(async ({app},path,body) => {
      await app.vault.process(app.vault.getFileByPath(path)!,text => text.replace(/manual$/,body))
    },paths[0],next.body)
    await browser.waitUntil(async () => (await read(paths[0])).includes('phoenix-auto-color: '+next.color))
    assert.ok((await read(paths[0])).endsWith('# 本文の見出し\n'+next.body))
  } finally {
    await restore()
    if ((await browser.getWindowHandle()) !== main) await browser.closeWindow()
    else await browser.keys('Escape')
    await browser.switchToWindow(main)
    await count(1)
    await configure({folders:original.folders,folder:original.folder,colorEnabled:original.colorEnabled,
      colorMode:'off',colorStrategy:original.colorStrategy,mode:original.mode})
  }
})


it('bulk coloring keeps abstained and draft-owned notes and invalidates an opened confirmation after a setting change', async () => {
  const original = await browser.executeObsidian(({plugins}) => ({...plugins.phoenixStickyNotes.options}))
  const a = 'Bulk C/qzxw.md'
  const b = 'Bulk C/Draft.md'
  const manual = '---\ncolor: pink\n---\nqzxw'
  const draftBody = '---\ncolor: pink\n---\noriginal'
  try {
    await configure({mode:false,colorMode:'off',colorStrategy:'content',delay:60000})
    await browser.executeObsidian(async ({app,plugins},first,second,one,two) => {
      await app.vault.createFolder('Bulk C')
      await app.vault.create(first,one)
      const file = await app.vault.create(second,two)
      const phoenix = plugins.phoenixStickyNotes
      phoenix.drafts.begin(file,'original')
      phoenix.drafts.queue(file,'unsaved',60000)
    },a,b,manual,draftBody)
    assert.equal(colorForStrategy('content',{noteId:a,title:'qzxw',body:'qzxw'}),'none')
    await configure({folders:['Bulk C'],folder:'Bulk C',colorMode:'auto'})
    await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.confirmBulkColor('Content'))
    await $('.psn-bulk-color-dialog').waitForDisplayed()
    await $('.psn-bulk-color-confirm').click()
    await notice(/色を判断できない：1件。編集状況などにより見送り：1件。ファイル処理の失敗：0件|No suitable color: 1. Skipped to protect edits: 1. File errors: 0/)
    assert.equal(await read(a),manual)
    assert.equal(await read(b),draftBody)
    await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.configure({colorStrategy:'random'}))
    await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.confirmBulkColor('Random'))
    await $('.psn-bulk-color-dialog').waitForDisplayed()
    await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.configure({colorStrategy:'impression'}))
    await $('.psn-bulk-color-confirm').click()
    await notice(/色を判断できない：0件。編集状況などにより見送り：2件。ファイル処理の失敗：0件|No suitable color: 0. Skipped to protect edits: 2. File errors: 0/)
    assert.equal(await read(a),manual)
    assert.equal(await read(b),draftBody)
  } finally {
    await browser.executeObsidian(({app,plugins},path) => {
      const file = app.vault.getFileByPath(path)
      if (file) plugins.phoenixStickyNotes.drafts.cancel(file)
    },b)
    await configure({folders:original.folders,folder:original.folder,colorEnabled:original.colorEnabled,
      colorMode:'off',colorStrategy:original.colorStrategy,mode:original.mode,delay:original.delay})
  }
})

it('P5 color mode and strategy stay hidden while disabled and restore saved selections', async () => {
  await configure({colorEnabled:true,colorMode:'off'})
  await browser.executeObsidian(({app}, id) => {
    const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
    panel.open()
    panel.openTabById(id)
  }, manifest.id)
  await browser.waitUntil(async () => (await handles()).length > 1 || await $('.psn-color-mode').isExisting())
  if ((await handles()).length > 1) await switchOther('.psn-color-mode')
  try {
    const mode = () => $('.psn-color-mode select:not(.is-measuring)')
    const strategy = () => $('.psn-color-strategy select:not(.is-measuring)')
    const toggle = () => $('.psn-color-enabled .checkbox-container')
    const modeCopy = async (value:keyof typeof colorModeDescriptions) => {
      const text = await $('.psn-color-mode .setting-item-description').getText()
      assert.ok(colorModeDescriptions[value].includes(text),text)
    }
    const strategyCopy = async (value:keyof typeof colorStrategyDescriptions) => {
      const text = await $('.psn-color-strategy .setting-item-description').getText()
      assert.ok(colorStrategyDescriptions[value].includes(text),text)
    }
    const diagnose = async (stage:string) => {
      const state = await browser.execute(() => {
        const rows = (name:string) => [...document.querySelectorAll<HTMLElement>(name)].map(item => {
          const style = getComputedStyle(item)
          const rect = item.getBoundingClientRect()
          const select = item.querySelector('select')
          return {className:item.className, hidden:item.hidden,
            hiddenAttribute:item.hasAttribute('hidden'), display:style.display,
            visibility:style.visibility, opacity:style.opacity,
            rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},
            selectClass:select?.className, measuring:!!select?.classList.contains('is-measuring')}
        })
        return {mode:rows('.psn-color-mode'),strategy:rows('.psn-color-strategy'), strategySelects:[...document.querySelectorAll<HTMLSelectElement>('.psn-color-strategy select')].map(select => ({className:select.className,options:[...select.options].map(option => option.value)}))}
      })
      console.log('P5 color visibility',stage,JSON.stringify(state))
      await screenshot(`P5-color-${stage}`)
    }
    const ordered = await browser.execute(() => {
      const items = [...document.querySelectorAll('.psn-settings .setting-item')]
      const enabled = items.findIndex(item => item.classList.contains('psn-color-enabled'))
      return enabled >= 0 && items[enabled + 1]?.classList.contains('psn-color-mode')
    })
    assert.equal(ordered,true)
    assert.equal(await mode().getValue(),'off')
    await modeCopy('off')
    await diagnose('off')
    assert.equal(await $('.psn-color-strategy').isDisplayed(),false)
    await mode().selectByAttribute('value','suggest')
    await browser.waitUntil(async () => (await savedOptions()).colorMode === 'suggest')
    await modeCopy('suggest')
    await diagnose('suggest')
    assert.equal(await $('.psn-color-strategy').isDisplayed(),true)
    assert.equal(await $('.psn-bulk-color').isDisplayed(),false)
    await mode().selectByAttribute('value','auto')
    await browser.waitUntil(async () => (await savedOptions()).colorMode === 'auto')
    await $('.psn-color-strategy').waitForDisplayed()
    await modeCopy('auto')
    await diagnose('auto')
    const actualOptions = await browser.execute(() =>
      [...document.querySelectorAll<HTMLSelectElement>('.psn-color-strategy select:not(.is-measuring)')]
        .map(select => [...select.options].map(option => option.value)))
    assert.deepEqual(actualOptions,[['content','impression','similarity','random']])
    assert.match(await strategy().$('option[value="content"]').getText(), /^(内容分類|Content \(classifier v0\.4\.0\))$/)
    for (const value of ['content','impression','random','similarity'] as const) {
      await strategy().selectByAttribute('value',value)
      await browser.waitUntil(async () => (await savedOptions()).colorStrategy === value)
      await strategyCopy(value)
      await $('.psn-color-strategy').scrollIntoView({block:'center'})
      await screenshot('P5-copy-'+value)
    }
    await toggle().click()
    await browser.waitUntil(async () =>
      !await $('.psn-color-mode').isDisplayed() &&
      !await $('.psn-color-strategy').isDisplayed() &&
      !(await savedOptions()).colorEnabled)
    assert.equal(await mode().getValue(),'auto')
    assert.equal((await savedOptions()).colorMode,'auto')
    assert.equal(await strategy().getValue(),'similarity')
    await diagnose('disabled')
    await screenshot('P5-disabled-color-mode')
    await toggle().click()
    await browser.waitUntil(async () =>
      await mode().isEnabled() &&
      await $('.psn-color-strategy').isDisplayed() &&
      (await savedOptions()).colorEnabled)
    assert.equal(await mode().getValue(),'auto')
    assert.equal((await savedOptions()).colorMode,'auto')
    assert.equal(await strategy().getValue(),'similarity')
    await strategyCopy('similarity')
  } finally {
    if ((await browser.getWindowHandle()) !== main) await browser.closeWindow()
    else await browser.keys('Escape')
    await browser.switchToWindow(main)
    await count(1)
    await configure({colorEnabled:true,colorMode:'off',colorStrategy:'content'})
  }
})

it('official settings search reaches an alias and operates the indexed setting', async () => {
  await configure({delay:100})
  await browser.executeObsidian(({app}) => {
    (app as typeof app & {setting:{open():void}}).setting.open()
  })
  await browser.waitUntil(async () => (await handles()).length > 1 ||
    await $('.modal.mod-settings').isExisting())
  if ((await handles()).length > 1) await switchOther('.modal.mod-settings')
  const input = await browser.waitUntil(async () => browser.execute(() => {
    const modal = document.querySelector('.modal.mod-settings')
    const candidates = [...(modal?.querySelectorAll<HTMLInputElement>('input') ?? [])]
      .filter(item => !item.closest('.psn-settings') && item.type !== 'checkbox')
    const search = candidates.find(item => item.type === 'search') ?? candidates[0]
    if (!search) return false
    search.value = 'autosave delay'
    search.dispatchEvent(new InputEvent('input', {bubbles:true,inputType:'insertText',data:'autosave delay'}))
    return true
  }), {timeoutMsg:'Settings search input was not found'})
  assert.equal(input, true)
  await browser.waitUntil(async () => browser.execute(() => {
    const modal = document.querySelector('.modal.mod-settings')
    return Boolean([...modal?.querySelectorAll<HTMLElement>('.setting-item') ?? []]
      .find(item => /自動保存待機|Autosave delay/.test(item.textContent ?? '')))
  }), {timeoutMsg:'Indexed Phoenix setting was not found through search'})
  await browser.execute(() => {
    const modal = document.querySelector('.modal.mod-settings')
    const row = [...modal?.querySelectorAll<HTMLElement>('.setting-item') ?? []]
      .find(item => /自動保存待機|Autosave delay/.test(item.textContent ?? ''))
    row?.click()
  })
  await $('.psn-delay input').waitForDisplayed()
  await $('.psn-delay input').setValue('175')
  await $('.psn-preview input').click()
  await browser.waitUntil(async () => (await savedOptions()).delay === 175)
  await screenshot('official-settings-search')
  await browser.keys('Escape')
})

it('UI Phoenix-dependent settings, responsive waits and live Japanese naming example', async () => {
  const previous = await browser.executeObsidian(({plugins}) => {
    const {mode,min,max,farewell,flame,template,prefix,dateFormat} = plugins.phoenixStickyNotes.options
    const language = window.localStorage.getItem('language')
    window.localStorage.setItem('language','ja')
    return {mode,min,max,farewell,flame,template,prefix,dateFormat,language}
  })
  try {
    await configure({
      mode:true, min:12, max:18, farewell:true, flame:'dramatic',
      template:'{prefix}{date}', prefix:'Memo-', dateFormat:'YYYY-MM-DD'
    })
    await restart()
    await browser.executeObsidian(({app}, id) => {
      const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
      panel.open()
      panel.openTabById(id)
    }, manifest.id)
    await browser.waitUntil(async () => (await handles()).length > 1 || await $('.psn-mode').isExisting())
    if ((await handles()).length > 1) await switchOther('.psn-mode')
    const sameRow = await browser.execute(() => {
      const min = document.querySelector<HTMLElement>('.psn-min')!.getBoundingClientRect()
      const max = document.querySelector<HTMLElement>('.psn-max')!.getBoundingClientRect()
      const minElement = document.querySelector<HTMLElement>('.psn-min')!
      const maxElement = document.querySelector<HTMLElement>('.psn-max')!
      return {
        minTop:min.top,maxTop:max.top,
        minParent:minElement.parentElement?.className,
        maxParent:maxElement.parentElement?.className,
        minGrandparent:minElement.parentElement?.parentElement?.className,
        maxGrandparent:maxElement.parentElement?.parentElement?.className,
        ranges:[...document.querySelectorAll('.psn-wait-range')].map(item => item.outerHTML)
      }
    })
    assert.ok(Math.abs(sameRow.minTop - sameRow.maxTop) < 2, JSON.stringify(sameRow))
    assert.equal(await $('.psn-min input').isEnabled(),true)
    assert.equal(await $('.psn-max input').isEnabled(),true)
    assert.match(await $('.psn-wait-range .setting-item-name').getText(),/再表示までの時間（秒）|Reopening delay/)
    assert.match((await $('.psn-min input').getAttribute('aria-label'))??'',/再表示までの最短時間（秒）|Shortest time before reopening/)
    assert.match((await $('.psn-max input').getAttribute('aria-label'))??'',/再表示までの最長時間（秒）|Longest time before reopening/)
    const waitDescription=()=>browser.execute(()=>document.querySelector('.psn-wait-range .setting-item-description')?.textContent??'')
    assert.match(await waitDescription(),/12〜18秒後に再表示|12–18 seconds/,JSON.stringify(sameRow))
    await $('.psn-min input').setValue('18');await $('.psn-max input').click()
    await browser.waitUntil(async()=>/18秒後に再表示|18 seconds/.test(await waitDescription()),{timeout:3000,timeoutMsg:'Equal wait example must update'})
    await $('.psn-min input').setValue('12');await $('.psn-max input').click()
    await browser.waitUntil(async()=>/12〜18秒後に再表示|12–18 seconds/.test(await waitDescription()),{timeout:3000,timeoutMsg:'Unequal wait example must update'})
    assert.equal(await $('.psn-flame select', {strict:false}).isEnabled(),true)
    await $('.psn-mode .checkbox-container').click()
    await $('.psn-settings.psn-mode-off').waitForDisplayed()
    assert.equal(await $('.psn-min input').isEnabled(),false)
    assert.equal(await $('.psn-max input').isEnabled(),false)
    assert.equal(await $('.psn-flame select', {strict:false}).isEnabled(),false)
    assert.equal(await $('.psn-farewell').isDisplayed(),false)
    await browser.execute(() => document.querySelector<HTMLElement>('.psn-farewell .checkbox-container')!.click())
    assert.equal(await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.options.farewell),true)
    assert.equal(await $('.psn-min input').getValue(),'12')
    assert.equal(await $('.psn-max input').getValue(),'18')
    assert.equal(await $('.psn-flame select', {strict:false}).getValue(),'dramatic')
    await screenshot('UI-settings-phoenix-off-ja')
    await $('.psn-mode .checkbox-container').click()
    await $('.psn-settings.psn-mode-off').waitForExist({reverse:true})
    assert.equal(await $('.psn-min input').isEnabled(),true)
    assert.equal(await $('.psn-max input').isEnabled(),true)
    assert.equal(await $('.psn-flame select', {strict:false}).isEnabled(),true)
    assert.equal(await $('.psn-min input').getValue(),'12')
    assert.equal(await $('.psn-max input').getValue(),'18')
    assert.equal(await $('.psn-flame select', {strict:false}).getValue(),'dramatic')
    await screenshot('UI-settings-phoenix-on-ja')
    const wraps = await browser.execute(() => {
      const range = document.querySelector<HTMLElement>('.psn-wait-range')!
      range.style.width = '180px'
      const limits=range.getBoundingClientRect()
      const min = range.querySelector<HTMLElement>('.psn-min')!.getBoundingClientRect()
      const max = range.querySelector<HTMLElement>('.psn-max')!.getBoundingClientRect()
      range.style.removeProperty('width')
      return max.top > min.top && min.right<=limits.right+1 && max.right<=limits.right+1
    })
    assert.equal(wraps,true)
    await $('.psn-template input').setValue('{date}-{prefix}Note')
    await $('.psn-prefix input').setValue('Demo-')
    await $('.psn-dateFormat input').setValue('YYYYMMDD')
    await browser.waitUntil(async () =>
      /\d{8}-Demo-Note\.md/.test(await $('.psn-name-example .setting-item-description').getText()))
    await screenshot('UI-settings-naming-ja')
    await $('.psn-template input').setValue('')
    await browser.waitUntil(async () =>
      (await $('.psn-name-example .setting-item-description').getText()).includes('「無題のファイル.md」から開始'))
    assert.equal(await $('.psn-delay .setting-item-name').getText(),'自動保存待機（ミリ秒）')
  } finally {
    await browser.switchToWindow(main)
    await configure({
      mode:previous.mode,min:previous.min,max:previous.max,farewell:previous.farewell,flame:previous.flame,
      template:previous.template,prefix:previous.prefix,dateFormat:previous.dateFormat
    })
    await browser.execute(previous => {
      if (previous === null) window.localStorage.removeItem('language')
      else window.localStorage.setItem('language', previous)
    }, previous.language)
    await restart()
  }
})

it('A4 closes during edit and revives once after 3s at recorded bounds with Subtle and farewell', async () => {
  await configure({mode:true, min:3,max:3, pinned:false, delay:10000, farewell:true, flame:'subtle'})
  await detach()
  const before = await native({x:100,y:140,width:425,height:550})
  await card('Welcome.md').click()
  await $('.psn-body').setValue('saved on close')
  const start = await closeOther()
  await $('.psn-farewell-message').waitForDisplayed()
  assert.match(await $('.psn-farewell-message').getText(),
    /^(?:また会おう。|逃げられると思った？|何度でも蘇るさ。|ちょっと灰になってくる。|閉じたな？|不死鳥って知ってる？|これは一時的な別れだ。|復活の準備に入ります。|消したつもりかね？|まだ俺のターンは終わってない。|See you again\.|Thought you could get away\?|I'll rise again\. And again\.|Off to be ashes for a bit\.|So, you closed me\?|Ever heard of a phoenix\?|This is only a temporary goodbye\.|Preparing for resurrection\.|You think I'm gone\?|My turn isn't over yet\.)$/)
  assert.equal(await $('.psn-farewell-toast .notice').isExisting(), false)
  assert.equal(await $('.psn-farewell-toast').getCSSProperty('pointer-events').then(value => value.value), 'none')
  await browser.waitUntil(async () => (await read('Welcome.md')) === 'saved on close', {timeout:2000})
  await $('.psn-farewell-toast').waitForExist({reverse:true, timeout:2900, interval:75})
  await switchOther()
  const elapsed = Date.now() - start
  const after = await native()
  console.log('A4', {elapsed,before,after})
  assert.ok(elapsed >= 2800 && elapsed < 4300)
  assert.notEqual(after.id,before.id)
  assert.deepEqual(after.bounds,before.bounds)
  assert.equal(after.pinned,false)
  const reducedMotion = await browser.execute(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  if (reducedMotion) assert.equal(await $('.psn-sparks').isExisting(),false)
  else await $('.psn-subtle .psn-sparks').waitForExist({timeout:500, interval:30})
  await screenshot('A4')
  if (!reducedMotion) await $('.psn-sparks').waitForExist({reverse:true,timeout:3500})
  await card('Welcome.md').click()
  await $('.psn-body').waitForDisplayed()
  await stable(2,500)
})

it('D4 sleeps from the command after menu cancellation, survives restart and wakes only by Detach', async () => {
  await configure({mode:true,startup:true,min:1,max:1,farewell:true,flame:'off'})
  await detach()
  await $('.psn-list-menu').click()
  await browser.waitUntil(async () => (await $$('.menu-item-title')).length > 0)
  const menuItems = await $$('.menu-item-title')
  let sleepMenu = menuItems[0]
  for (const item of menuItems) {
    if (/Sleep forever|永遠の眠り/.test(await item.getText())) sleepMenu = item
  }
  assert.match(await sleepMenu.getText(), /Sleep forever|永遠の眠り/)
  await sleepMenu.click()
  await $('.psn-sleep-dialog').waitForDisplayed()
  assert.match(await $('.psn-sleep-dialog').getText(),
    /Close the detached window and stop automatic revival|別窓を閉じて自動再表示を停止/)
  assert.match(await $('.psn-sleep-dialog').getText(),/Open it again with Detach|別窓を手動で開くと再開/)
  await $('.psn-sleep-cancel').click()
  assert.equal((await handles()).length,2)
  await browser.switchToWindow(main)
  await browser.execute(() => {
    (window as unknown as TestWindow).require('electron').remote.getCurrentWindow().focus()
  })
  await browser.waitUntil(async () => await browser.execute(() => document.hasFocus()))
  await browser.executeObsidianCommand(manifest.id + ':sleep-forever')
  await browser.waitUntil(async () => {
    for (const window of await handles()) {
      await browser.switchToWindow(window)
      if (await $('.psn-sleep-confirm').isDisplayed()) return true
    }
    return false
  },{timeoutMsg:'Expected the actual command confirmation in an Obsidian window'})
  await $('.psn-sleep-confirm').click()
  await browser.switchToWindow(main)
  await count(1)
  await stable(1,1500)
  assert.equal(await $('.psn-farewell-toast').isExisting(),false)
  assert.equal(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.sleeping),true)
  assert.equal((JSON.parse(await read(`.obsidian/plugins/${manifest.id}/data.json`)) as
    {sleeping?:boolean}).sleeping,true)
  await restart()
  await stable(1,1500)
  assert.equal(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.sleeping),true)
  await $('.psn-detach').click()
  await switchOther()
  assert.equal(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.sleeping),false)
  assert.equal((JSON.parse(await read(`.obsidian/plugins/${manifest.id}/data.json`)) as
    {sleeping?:boolean}).sleeping,false)
})

it('D4 retains conflicts, failed drafts and the window when sleep finalization or settings persistence fails', async () => {
  await configure({mode:true,startup:false,min:1,max:1,delay:10000,farewell:false})
  await detach()
  await card('Welcome.md').click()
  await $('.psn-body').setValue('D4 edited draft')
  await browser.executeObsidian(async ({app}) => {
    const file = app.vault.getFileByPath('Welcome.md')!
    await app.vault.modify(file,'D4 external edit')
  })
  await $('.psn-conflict').waitForDisplayed()
  const conflict = await browser.executeObsidian(async ({plugins}) => {
    try {
      await plugins.phoenixStickyNotes.sleepForever()
      return false
    } catch {
      return true
    }
  })
  assert.equal(conflict,true)
  assert.equal((await handles()).length,2)
  assert.equal(await $('.psn-body').getValue(),'D4 edited draft')
  assert.equal(await $('.psn-other').getValue(),'D4 external edit')
  assert.equal(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.sleeping),false)
  await discardDraft()
  await card('Welcome.md').click()
  await $('.psn-body').setValue('D4 failed draft')
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {__d4Process?: typeof app.vault.process}
    state.__d4Process = app.vault.process.bind(app.vault)
    app.vault.process = async () => { throw Error('D4 injected write failure') }
  })
  const failedDraft = await browser.executeObsidian(async ({plugins}) => {
    try {
      await plugins.phoenixStickyNotes.sleepForever()
      return false
    } catch {
      return true
    }
  })
  assert.equal(failedDraft,true)
  assert.equal((await handles()).length,2)
  assert.equal(await $('.psn-body').getValue(),'D4 failed draft')
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {__d4Process?: typeof app.vault.process}
    app.vault.process = state.__d4Process!
    delete state.__d4Process
  })
  await $('.psn-retry').click()
  await $('.psn-state[data-kind="failed"]').waitForExist({reverse:true,timeout:2000})
  const finished = await browser.executeObsidian(async ({plugins}) =>
    Promise.all([...plugins.phoenixStickyNotes.views].map(view => view.finish())))
  assert.ok(finished.every(Boolean))
  await $('.psn-body').waitForExist({reverse:true,timeout:2000})
  const failedSettings = await browser.executeObsidian(async ({plugins}) => {
    const plugin = plugins.phoenixStickyNotes
    const original = plugin.saveData.bind(plugin)
    plugin.saveData = async () => { throw Error('D4 injected settings failure') }
    let failed = false
    try {
      await plugin.sleepForever()
    } catch {
      failed = true
    } finally {
      plugin.saveData = original
    }
    return {failed,sleeping:plugin.sleeping}
  })
  assert.deepEqual(failedSettings,{failed:true,sleeping:false})
  assert.equal((await handles()).length,2)
  assert.equal((JSON.parse(await read(`.obsidian/plugins/${manifest.id}/data.json`)) as
    {sleeping?:boolean}).sleeping ?? false,false)
})

it('D4 invalidates a delayed revival that overlaps sleep persistence', async () => {
  await configure({mode:true,startup:false,min:1,max:1,farewell:false})
  const list = await detach()
  await browser.switchToWindow(main)
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {
      __d4OpenPopout?: typeof app.workspace.openPopoutLeaf
      __d4Leaf?: WorkspaceLeaf
    }
    const original = app.workspace.openPopoutLeaf.bind(app.workspace)
    state.__d4OpenPopout = original
    app.workspace.openPopoutLeaf = ((init) => {
      const leaf = original(init)
      state.__d4Leaf = leaf
      const setViewState = leaf.setViewState.bind(leaf)
      leaf.setViewState = async (viewState, eState) => {
        await new Promise(resolve => window.setTimeout(resolve,700))
        return setViewState(viewState,eState)
      }
      return leaf
    })
  })
  await browser.switchToWindow(list)
  await closeOther()
  await browser.pause(1100)
  await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.sleepForever())
  try {
    await browser.waitUntil(async () => (await handles()).length === 1,{timeout:2000})
  } catch (error) {
    console.log('sleep overlap state', await browser.executeObsidian(({plugins}) => {
      const state = window as Window & {__d4Leaf?: WorkspaceLeaf}
      const leaf = state.__d4Leaf
      const plugin = plugins.phoenixStickyNotes as unknown as {
        opening?: Promise<void>, list?: Window, sleeping:boolean
      }
      return {sleeping:plugin.sleeping, opening:!!plugin.opening, list:!!plugin.list,
        leaf:!!leaf, inMain:leaf?.getContainer().win === window,
        leafClosed:leaf?.getContainer().win.closed, view:leaf?.getViewState().type}
    }))
    for (const id of await handles()) {
      await browser.switchToWindow(id)
      console.log('sleep overlap window', id, await browser.getTitle(), await native())
    }
    await browser.switchToWindow(main)
    throw error
  }
  await stable(1,1400)
  assert.equal(await browser.executeObsidian(({plugins}) =>
    plugins.phoenixStickyNotes.sleeping),true)
  await browser.executeObsidian(({app}) => {
    const state = window as Window & {
      __d4OpenPopout?: typeof app.workspace.openPopoutLeaf
    }
    app.workspace.openPopoutLeaf = state.__d4OpenPopout!
    delete state.__d4OpenPopout
  })
})

it('A5 manual reopen coalesces; switching mode off cancels even if re-enabled', async () => {
  await configure({mode:true, min:3,max:3, farewell:false})
  await detach()
  await closeOther()
  await browser.executeObsidian(async ({plugins}) => {
    const plugin = plugins.phoenixStickyNotes
    await Promise.all([plugin.detach(), plugin.detach()])
  })
  await switchOther()
  assert.equal(await $('.psn-sparks').isExisting(),false)
  await stable(2)
  await closeOther()
  await configure({mode:false})
  await configure({mode:true})
  await stable(1)
})

for (const startup of [false,true]) for (const mode of [false,true]) {
  it(`A6 startup=${startup}, mode=${mode}; A7 effects off`, async () => {
    await configure({startup,mode,min:3,max:3,flame:'off',farewell:false})
    await restart()
    if (startup) await switchOther()
    else {
      await stable(1,600)
      await detach()
    }
    await closeOther()
    assert.equal(await $('.notice').isExisting(),false)
    if (mode) {
      await switchOther()
      assert.equal(await $('.psn-sparks').isExisting(),false)
      await card('Welcome.md').click()
      await $('.psn-body').waitForDisplayed()
    } else await stable(1)
  })
}

it('flame revival remains interactive and records successive dramatic frames', async () => {
  await configure({mode:true,min:1,max:1,pinned:false,flame:'dramatic',farewell:false})
  await detach()
  await browser.switchToWindow(main)
  await browser.executeObsidian(({plugins}) => {
    const plugin = plugins.phoenixStickyNotes as unknown as FlamePlugin
    const state:FlameProbe = {
      plugin, original:plugin.animate,
      animateDescriptor:Object.getOwnPropertyDescriptor(plugin,'animate')
    }
    ;(window as Window & {__flameProbe?:FlameProbe}).__flameProbe = state
    plugin.animate = function(root) {
      const win = root.ownerDocument.defaultView!
      const match = win.matchMedia.bind(win)
      state.root = root
      state.nativeReduced = match('(prefers-reduced-motion: reduce)').matches
      const descriptor = Object.getOwnPropertyDescriptor(win,'matchMedia')
      try {
        if (!state.nativeReduced) {
          win.matchMedia = query => {
            const media = match(query)
            return query === '(prefers-reduced-motion: reduce)' ? new Proxy(media, {
              get(target, key):unknown {
                if (key === 'matches') return true
                const value:unknown = Reflect.get(target,key,target)
                return typeof value === 'function' ? value.bind(target) : value
              }
            }) : media
          }
        }
        state.revivalReduced = win.matchMedia('(prefers-reduced-motion: reduce)').matches
        state.original.call(plugin,root)
        state.revivalCanvases = root.querySelectorAll('.psn-sparks').length
      } finally {
        if (descriptor) Object.defineProperty(win,'matchMedia',descriptor)
        else Reflect.deleteProperty(win,'matchMedia')
      }
    }
  })
  try {
    await browser.switchToWindow((await handles()).find(id => id !== main)!)
    await closeOther()
    const list = await switchOther()
    await browser.switchToWindow(main)
    const revival = await browser.executeObsidian(() => {
      const state = (window as Window & {__flameProbe?:FlameProbe}).__flameProbe!
      return {nativeReduced:state.nativeReduced, reduced:state.revivalReduced,
        canvases:state.revivalCanvases, popout:state.root?.ownerDocument.defaultView !== window}
    })
    console.log('flame revival environment', revival)
    assert.equal(revival.reduced,true)
    assert.equal(revival.canvases,0)
    assert.equal(revival.popout,true)
    await browser.executeObsidian(() => {
      const state = (window as Window & {__flameProbe?:FlameProbe}).__flameProbe!
      const root = state.root!
      const win = root.ownerDocument.defaultView!
      const match = win.matchMedia.bind(win)
      state.matchMediaDescriptor = Object.getOwnPropertyDescriptor(win,'matchMedia')
      state.matchMediaInjected = true
      win.matchMedia = query => {
        const media = match(query)
        return query === '(prefers-reduced-motion: reduce)' ? new Proxy(media, {
          get(target, key):unknown {
            if (key === 'matches') return false
            const value:unknown = Reflect.get(target,key,target)
            return typeof value === 'function' ? value.bind(target) : value
          }
        }) : media
      }
      const started = win.performance.now()
      state.observer = new MutationObserver(() => {
        if (!root.querySelector('.psn-sparks')) {
          state.elapsed = win.performance.now() - started
          state.observer?.disconnect()
        }
      })
      state.observer.observe(root,{childList:true})
      state.original.call(state.plugin,root)
    })
    await browser.switchToWindow(list)
    await $('.psn-dramatic .psn-sparks').waitForDisplayed({timeout:1500,interval:30})
    assert.equal(await $('.psn-sparks').getCSSProperty('pointer-events').then(value => value.value),'none')
    const frames = new Set<string>()
    for (let i = 0; i < 5; i++) {
      const frame = await browser.execute(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('.psn-sparks')!
        const pixels = canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data
        let alpha = 0, hash = 0
        for (let j = 3; j < pixels.length; j += 4) {
          alpha += pixels[j]
          hash = (Math.imul(hash,31) + pixels[j]) | 0
        }
        return {alpha,hash}
      })
      if (frame.alpha > 0) frames.add(String(frame.hash))
      await screenshot(`flame-${i}`)
      if (i === 1) {
        await card('Welcome.md').click()
        await $('.psn-body').waitForDisplayed()
        const body = await $('.psn-body').getValue()
        await $('.psn-body').setValue(body + ' ')
        assert.equal(await $('.psn-body').getValue(),body + ' ')
        await $('.psn-body').setValue(body)
      }
      await browser.pause(250)
    }
    assert.ok(frames.size >= 2, 'successive canvas frames must contain distinct visible pixels')
    await $('.psn-sparks').waitForExist({reverse:true,timeout:3500})
    await browser.switchToWindow(main)
    const elapsed = await browser.executeObsidian(() =>
      (window as Window & {__flameProbe?:FlameProbe}).__flameProbe?.elapsed)
    console.log('flame cleanup elapsed ms', elapsed, 'distinct frames', frames.size)
    assert.ok(elapsed !== undefined && elapsed >= 2800 && elapsed < 4500)
    await browser.switchToWindow(list)
    await browser.keys('Escape')
  } finally {
    await browser.switchToWindow(main)
    await browser.executeObsidian(() => {
      const holder = window as Window & {__flameProbe?:FlameProbe}
      const state = holder.__flameProbe!
      state.observer?.disconnect()
      state.plugin.clearEffect?.()
      if (state.root && state.matchMediaInjected) {
        const win = state.root.ownerDocument.defaultView!
        if (state.matchMediaDescriptor) Object.defineProperty(win,'matchMedia',state.matchMediaDescriptor)
        else Reflect.deleteProperty(win,'matchMedia')
      }
      if (state.animateDescriptor) Object.defineProperty(state.plugin,'animate',state.animateDescriptor)
      else Reflect.deleteProperty(state.plugin,'animate')
      delete holder.__flameProbe
    })
  }
})

it('A7 Dramatic starts and stops; A8 defers absent-screen correction until revival and follows both themes', async () => {
  await configure({mode:true, min:3,max:3, pinned:true, flame:'dramatic',farewell:false})
  await detach()
  const outside = {x:30000,y:30000,width:390,height:520}
  assert.deepEqual((await native(outside)).bounds,outside)
  await browser.pause(400)
  assert.deepEqual((await native()).bounds,outside)
  await closeOther()
  const list = await switchOther()
  await browser.waitUntil(() => browser.execute(() => {
    const remote = (window as unknown as TestWindow).require('electron').remote
    const b: Bounds = remote.getCurrentWindow().getBounds()
    return remote.screen.getAllDisplays().some(({workArea:a}:{workArea:Bounds}) =>
      b.x >= a.x && b.y >= a.y && b.x+b.width <= a.x+a.width && b.y+b.height <= a.y+a.height)
  }))
  assert.equal((await native()).pinned,true)
  const reducedMotion = await browser.execute(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  if (reducedMotion) assert.equal(await $('.psn-sparks').isExisting(),false)
  else await $('.psn-dramatic .psn-sparks').waitForDisplayed()
  await screenshot('A7')
  if (!reducedMotion) await $('.psn-sparks').waitForExist({reverse:true,timeout:3500})
  await card('Welcome.md').click()
  await $('.psn-body').waitForDisplayed()
  await browser.keys('Escape')
  await browser.switchToWindow(main)
  await card('Welcome.md').$('.psn-external-link').click()
  await count(3)
  const popup = (await handles()).find(id => id !== main && id !== list)!
  const dark = await $('body.theme-dark').isExisting()
  const colors = new Set<string>()
  for (const theme of dark ? ['light','dark'] : ['dark','light']) {
    await browser.executeObsidianCommand('theme:toggle-light-dark')
    await $('body.theme-' + theme).waitForExist()
    const bg = await card('Welcome.md').getCSSProperty('background-color')
    assert.ok(bg.value)
    colors.add(bg.value)
    await browser.switchToWindow(list)
    await $('body.theme-' + theme).waitForExist()
    assert.equal((await card('Welcome.md').getCSSProperty('background-color')).value,bg.value)
    await browser.switchToWindow(popup)
    await $('body.theme-' + theme).waitForExist()
    await browser.switchToWindow(main)
  }
  assert.equal(colors.size,2)
})

it('A5 shutdown and plugin disable during wait do not resurrect a list', async () => {
  await configure({mode:true,startup:false,min:3,max:3, farewell:false})
  await detach()
  await closeOther()
  await restart()
  await stable(1)
  await detach()
  await closeOther()
  await browser.executeObsidian(async ({app}, id) => {
    const manager = (app as typeof app & {plugins:{disablePlugin(id:string): Promise<void>}}).plugins
    await manager.disablePlugin(id)
  },manifest.id)
  await $('.psn-ribbon').waitForExist({reverse:true})
  await stable(1)
  await restart()
})

it('official unload keeps the same leaves and bounds, and re-enable discards a pending return', async () => {
  await configure({mode:true,startup:false,min:3,max:3,sidebar:true,farewell:false})
  await detach()
  const before = await native()
  await browser.switchToWindow(main)
  await browser.executeObsidian(({app}, id) => {
    ;(window as PlacementProbe).psnLeaves = app.workspace.getLeavesOfType(id)
  }, manifest.id)
  await reenable()
  await count(2)
  assert.equal(await browser.executeObsidian(({app}, id) => {
    const leaves = app.workspace.getLeavesOfType(id)
    return (window as PlacementProbe).psnLeaves?.every(leaf => leaves.includes(leaf)) ?? false
  }, manifest.id), true)
  await switchOther()
  assert.deepEqual((await native()).bounds,before.bounds)
  await closeOther()
  await reenable()
  await stable(1,4000)
  assert.equal((await browser.executeObsidian(({app}, id) =>
    app.workspace.getLeavesOfType(id).filter(leaf => leaf.getContainer().win !== window).length, manifest.id)),0)
})

for (const size of [100,1000]) {
  it(`R3 ${size} notes: shared reads and scoped DOM updates`, async () => {
    await configure({mode:false})
    await detach()
    await browser.switchToWindow(main)
    const result = await measureList(size)
    console.log('R3 benchmark ' + JSON.stringify(result))
    assert.equal(result.other.reads,0)
    assert.equal(result.other.cards,0)
    assert.equal(result.update.reads,1)
    assert.ok(result.update.cards <= 2)
  })
}

for (const popup of [false,true]) {
  it(`R2 conflict with ${popup ? 'popup' : 'main'} Markdown editor`, async () => {
    const path = popup ? 'FromPopup.md' : 'FromMain.md'
    await configure({mode:false, delay:200})
    await browser.executeObsidian(async ({app,plugins}, path, popup) => {
      const file = await app.vault.create(path,'base')
      await plugins.phoenixStickyNotes.openNote(file,popup)
    }, path, popup)
    await card(path).click()
    await $('.psn-body').waitForDisplayed()
    await browser.executeObsidian(async ({app,obsidian}, path) => {
      const leaf = app.workspace.getLeavesOfType('markdown').find(l => l.getViewState().state?.file === path)!
      if (!(leaf.view instanceof obsidian.MarkdownView)) throw Error('Expected Markdown editor')
      leaf.view.editor.setValue('external')
      await leaf.view.save()
    }, path)
    await browser.waitUntil(async () => (await read(path)) === 'external')
    await $('.psn-body').setValue('local')
    await browser.pause(550)
    assert.equal(await read(path),'external')
    await $('.psn-conflict').waitForDisplayed()
    assert.equal(await $('.psn-other').getValue(),'external')
    assert.equal(await $('.psn-body').getValue(),'local')
    await browser.execute(() => document.querySelector('.psn-conflict')!.scrollIntoView({block:'center'}))
    await screenshot(popup ? 'R2-popup' : 'R2-main')
    await $('.psn-body').setValue('merged')
    await $('.psn-merge').click()
    await browser.waitUntil(async () => (await read(path)) === 'merged')
    await $('.psn-body').setValue('next')
    await browser.waitUntil(async () => (await read(path)) === 'next')
    await browser.keys('Escape')
  })
}

// Inject only at the file write boundary, in the disposable Vault.
async function failWrites(path:string) {
  await browser.executeObsidian(({app}, name) => {
    const vault = app.vault
    const process = vault.process.bind(vault)
    vault.process = (file, fn, opts) => {
      if (file.path === name) {
        vault.process = process
        throw Error('Test write failure')
      }
      return process(file, fn, opts)
    }
  },path)
}

it('R1 failed save keeps editor, supports rename/retry and does not recover a trashed draft', async () => {
  await configure({delay:10000})
  await browser.executeObsidian(async ({app}) => { await app.vault.create('Fail.md','old') })
  await card('Fail.md').click()
  await $('.psn-body').setValue('recover me')
  await failWrites('Fail.md')
  await browser.keys('Escape')
  await $('.psn-retry').waitForDisplayed()
  assert.equal(await $('.psn-body').getValue(),'recover me')
  assert.equal(await read('Fail.md'),'old')
  await screenshot('R1')
  await $('.psn-title').click()
  await browser.keys(['Control','a'])
  await browser.keys('Retry')
  await browser.keys('Enter')
  await browser.waitUntil(() => exists('Retry.md'))
  await $('.psn-retry').click()
  await browser.waitUntil(async () => await read('Retry.md') === 'recover me')
  await $('.psn-body').setValue('do not restore')
  await failWrites('Retry.md')
  await browser.keys('Escape')
  await $('.psn-retry').waitForDisplayed()
  await card('Retry.md').$('.psn-trash-2').click()
  await $('.psn-confirm').click()
  await browser.waitUntil(async () => !await exists('Retry.md'))
  await restart()
  assert.equal(await exists('Retry.md'), false)
  assert.equal(await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.drafts.snapshots().length),0)
})

it('R1 close failure survives plugin disable and restores in the sidebar', async () => {
  const path = 'Closed.md'
  await configure({mode:false, delay:10000})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'old') },path)
  await failWrites(path)
  await detach()
  await card(path).click()
  await $('.psn-body').setValue('closed draft')
  await closeOther()
  await card(path).$('.psn-state').waitForDisplayed()
  assert.equal(await read(path),'old')
  await browser.executeObsidian(async ({app}, id) => {
    const manager = (app as typeof app & {plugins:{
      disablePlugin(id:string):Promise<void>, enablePlugin(id:string):Promise<void>
    }}).plugins
    await manager.disablePlugin(id)
    await manager.enablePlugin(id)
  },manifest.id)
  await card(path).$('.psn-state').waitForDisplayed()
  await card(path).click()
  assert.equal(await $('.psn-body').getValue(),'closed draft')
  await $('.psn-retry').click()
  await browser.waitUntil(async () => await read(path) === 'closed draft')
  await browser.keys('Escape')
})

it('R1 shutdown write failure and R2 recovered conflict preserve both bodies', async () => {
  const path = 'Quit.md'
  await configure({mode:false, delay:10000})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'old') },path)
  await card(path).click()
  await $('.psn-body').setValue('shutdown draft')
  await failWrites(path)
  await browser.executeObsidian(async ({app, plugins}, path) => {
    // 1.15.1 exposes the quit event, but not the Tasks constructor.
    const pending: Promise<unknown>[] = []
    const tasks: import('obsidian').Tasks = {
      add: callback => { pending.push(callback()) },
      addPromise: promise => { pending.push(promise) },
      isEmpty: () => pending.length === 0,
      promise: () => Promise.all(pending)
    }
    app.workspace.trigger('quit',tasks)
    await tasks.promise()
    const file = app.vault.getFileByPath(path)!
    if (plugins.phoenixStickyNotes.drafts.get(file)?.issue !== 'failed') throw Error('Missing failed shutdown draft')
    await app.vault.modify(file, 'external while closed')
  },path)
  await restart()
  await card(path).$('.psn-state').waitForDisplayed()
  await card(path).click()
  await $('.psn-conflict').waitForDisplayed()
  assert.equal(await $('.psn-body').getValue(),'shutdown draft')
  assert.equal(await $('.psn-other').getValue(),'external while closed')
  await discardDraft()
  await $('.psn-body').waitForExist({reverse:true})
  assert.equal(await read(path),'external while closed')
})

it('R2 YAML-only changes preserve metadata and successive autosaves stay conflict-free', async () => {
  const path = 'Metadata.md'
  await configure({delay:100})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'base') },path)
  await card(path).click()
  await $('.psn-body').waitForDisplayed()
  const header = '---\ncolor: purple\nkey: latest\n---\n'
  await browser.executeObsidian(({app}, path, header) =>
    app.vault.modify(app.vault.getFileByPath(path)!,header+'base'),path,header)
  for (const text of ['one','two']) {
    await $('.psn-body').setValue(text)
    await browser.waitUntil(async () => await read(path) === header + text)
  }
  assert.equal(await $('.psn-conflict').isExisting(),false)
  await browser.keys('Escape')
})

it('R2 conflict survives rename, keep, window close and restart; deletion clears it', async () => {
  const path = 'Conflict.md'
  const renamed = 'StillConflict.md'
  await configure({mode:false,delay:100})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'base') },path)
  const other = await detach()
  await card(path).click()
  await card(path).$('.psn-body').setValue('first')
  await browser.switchToWindow(main)
  await browser.waitUntil(async () => await read(path) === 'first')
  await browser.executeObsidian(({app}, path) => app.vault.modify(app.vault.getFileByPath(path)!,'external'),path)
  await browser.switchToWindow(other)
  await $('.psn-body').setValue('mine')
  await $('.psn-conflict').waitForDisplayed()
  await $('.psn-body').setValue('mine again')
  await $('.psn-keep').click()
  await $('.psn-body').waitForExist({reverse:true})
  await card(path).click()
  assert.equal(await $('.psn-body').getValue(),'mine again')
  await browser.switchToWindow(main)
  await browser.executeObsidian(async ({app}, path, renamed) => {
    const file = app.vault.getFileByPath(path)!
    await app.vault.rename(file,renamed)
    await app.vault.modify(file,'external again')
  },path,renamed)
  await browser.switchToWindow(other)
  await card(renamed).$('.psn-merge').click()
  await browser.waitUntil(async () => await $('.psn-other').getValue() === 'external again')
  assert.equal(await browser.execute(() => document.querySelectorAll('.psn-conflict').length),1)
  await closeOther()
  assert.equal(await read(renamed),'external again')
  await restart()
  await card(renamed).$('.psn-state').waitForDisplayed()
  await card(renamed).click()
  assert.equal(await $('.psn-body').getValue(),'mine again')
  assert.equal(await $('.psn-other').getValue(),'external again')
  await card(renamed).$('.psn-trash-2').click()
  await $('.psn-confirm').click()
  await card(renamed).waitForExist({reverse:true})
  assert.equal(await exists(renamed),false)
  assert.equal(await browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.drafts.snapshots().length),0)
})

it('R3 updates preserve active editor, selection and scroll in both-view mode', async () => {
  await browser.executeObsidian(async ({app}) => {
    await app.vault.createFolder('Focus')
    for (let i = 0; i < 15; i++) await app.vault.create(`Focus/${i}.md`,'initial')
  })
  await configure({folder:'Focus',mode:false,delay:10000})
  await detach()
  await browser.switchToWindow(main)
  await browser.executeObsidian(async ({plugins}) => {
    await plugins.phoenixStickyNotes.detach()
    ;(window as unknown as TestWindow).require('electron').remote.getCurrentWindow().focus()
  })
  await browser.waitUntil(() => browser.execute(() => document.hasFocus()))
  await card('Focus/14.md').click()
  await $('.psn-body').setValue('active text')
  const start = await browser.execute(() => {
    const area = document.querySelector<HTMLTextAreaElement>('.psn-body')!
    area.focus()
    area.setSelectionRange(2,6)
    const list = document.querySelector<HTMLElement>('.psn-list')!
    list.scrollTop = 40
    return {scroll:list.scrollTop, selection:[area.selectionStart,area.selectionEnd]}
  })
  assert.ok(start.scroll > 0)
  assert.deepEqual(start.selection,[2,6])
  const selection = () => browser.execute(() => {
    const area = document.querySelector<HTMLTextAreaElement>('.psn-body')!
    return [document.activeElement === area,area.selectionStart, area.selectionEnd]
  })
  assert.deepEqual(await selection(),[true,2,6],'before modifying another note')
  await browser.executeObsidian(async ({app}) => {
    const file = app.vault.getFileByPath('Focus/0.md')!
    await app.vault.modify(file,'moved up')
  })
  assert.deepEqual(await selection(),[true,2,6],'after modify')
  await browser.waitUntil(() => browser.execute(() =>
    document.querySelector('.psn-card[data-path="Focus/0.md"] .psn-preview')?.textContent === 'moved up'))
  assert.deepEqual(await browser.execute(() => {
    const area = document.querySelector<HTMLTextAreaElement>('.psn-body')!
    return [document.activeElement === area, area.value,area.selectionStart,area.selectionEnd,
      document.querySelector('.psn-list')!.scrollTop,document.querySelector<HTMLElement>('.psn-card')!.dataset.path]
  }),[true,'active text',2,6,start.scroll,'Focus/0.md'])
  await browser.keys('Escape')
  await switchOther()
  await browser.waitUntil(async () => await card('Focus/14.md').$('.psn-preview').getText() === 'active text')
})

it('R3 handles folder moves, rename, deletion and bursts without ghost cards', async () => {
  await configure({folder:'Moves'})
  await browser.executeObsidian(async ({app}) => {
    const v = app.vault
    await v.createFolder('Moves')
    const file = await v.create('Incoming.md','moved')
    await v.rename(file,'Moves/Here.md')
    const temporary = await v.create('Moves/Temp.md','draft')
    await v.modify(temporary,'changed')
    await v.delete(temporary)
  })
  await card('Moves/Here.md').waitForDisplayed()
  await browser.executeObsidian(async ({app}) => {
    const v = app.vault
    await v.rename(v.getFileByPath('Moves/Here.md')!,'Away.md')
  })
  await card('Moves/Here.md').waitForExist({reverse:true})
  assert.equal(await $('.psn-card').isExisting(),false)
  await browser.executeObsidian(async ({app}) => { await app.vault.create('Moves/Last.md','last') })
  await card('Moves/Last.md').waitForDisplayed()
  await browser.executeObsidian(async ({app}) => { await app.vault.rename(app.vault.getFolderByPath('Moves')!,'Moved') })
  await card('Moves/Last.md').waitForExist({reverse:true})
  await browser.executeObsidian(async ({app}) => { await app.vault.rename(app.vault.getFolderByPath('Moved')!,'Moves') })
  await card('Moves/Last.md').waitForDisplayed()
  await browser.executeObsidian(async ({app}) => { await app.vault.trash(app.vault.getFolderByPath('Moves')!,false) })
  await $('.psn-card').waitForExist({reverse:true})
})

it('R3 obsolete read finishing last cannot replace newer preview', async () => {
  await browser.executeObsidian(async ({app}) => { await app.vault.create('Reversed.md','initial') })
  await card('Reversed.md').waitForDisplayed()
  const result = await browser.executeObsidian(async ({app}) => {
    const v = app.vault
    const file = v.getFileByPath('Reversed.md')!
    const original = v.cachedRead.bind(v)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let reads = 0
    v.cachedRead = async function(f) {
      const value = await original.call(this,f)
      if (f === file && ++reads === 1) await gate
      return value
    }
    const preview = () => document.querySelector('[data-path="Reversed.md"].psn-card .psn-preview')?.textContent
    try {
      await v.modify(file,'older')
      for (let i = 0; i < 100 && !reads; i++) await new Promise(resolve => setTimeout(resolve,10))
      await v.modify(file,'newest')
      for (let i = 0; i < 100 && preview() !== 'newest'; i++) await new Promise(resolve => setTimeout(resolve,10))
      const before = preview()
      release()
      await new Promise(resolve => setTimeout(resolve,100))
      return {before,after:preview(),reads}
    } finally {
      release()
      v.cachedRead = original
    }
  })
  assert.deepEqual(result,{before:'newest',after:'newest',reads:2})
})

it('R3 switching folders and closing the last view release the shared cache', async () => {
  await browser.executeObsidian(async ({app}) => {
    await app.vault.createFolder('Cache')
    await app.vault.create('Cache/Only.md','initial')
  })
  await configure({folder:'Cache'})
  await card('Cache/Only.md').waitForDisplayed()
  const cached = () => browser.executeObsidian(({plugins}) =>
    [...plugins.phoenixStickyNotes.index.bodies.keys()].map(file => file.path))
  assert.deepEqual(await cached(),['Cache/Only.md'])
  await browser.executeObsidian(({app},id) => app.workspace.detachLeavesOfType(id),manifest.id)
  await browser.waitUntil(async () => (await cached()).length === 0)
  await browser.executeObsidian(({app}) => app.vault.modify(app.vault.getFileByPath('Cache/Only.md')!,'new'))
  assert.deepEqual(await cached(),[])
  await $('.psn-ribbon').click()
  await card('Cache/Only.md').waitForDisplayed()
  assert.equal(await card('Cache/Only.md').$('.psn-preview').getText(),'new')
})

type Manager = {disablePlugin(id:string):Promise<void>, enablePlugin(id:string):Promise<void>}
type TrashProbe = {calls:number, release?:() => void}
type StorageProbe = {get?:Storage['getItem'], set?:Storage['setItem']}
const backupKey = () => browser.executeObsidian(({app}, id) =>
  `${id}:drafts:` + (app.vault.adapter as import('obsidian').FileSystemAdapter).getBasePath(), manifest.id)
const stored = async (suffix = '') => browser.execute(key => window.localStorage.getItem(key), await backupKey() + suffix)
// Reads both the R1 array and the versioned format, so the same checks also run against the previous build.
async function backedUp() {
  const raw = await stored()
  if (!raw) return []
  const data = JSON.parse(raw) as StoredBackup | {path: string, body: string}[]
  const items = Array.isArray(data) ? data : [...data.drafts, ...data.orphans]
  return items.map(item => item.path + '=' + item.body).sort()
}
const orphans = () => browser.executeObsidian(({plugins}) =>
  (plugins.phoenixStickyNotes.orphans ?? []).map(item => item.path + '=' + item.body).sort())
const snapshots = () => browser.executeObsidian(({plugins}) => plugins.phoenixStickyNotes.drafts.snapshots().length)
const issue = (path:string) => browser.executeObsidian(({app, plugins}, path) => {
  const value = plugins.phoenixStickyNotes.drafts.get(app.vault.getFileByPath(path)!)?.issue
  return value instanceof Error ? 'conflict' : value
}, path)
const notice = (pattern:RegExp) => browser.waitUntil(() => browser.execute(source =>
  [...document.querySelectorAll('.notice')].some(item => new RegExp(source).test(item.textContent ?? '')), pattern.source),
  {timeoutMsg:'Expected notice ' + pattern})
// Cleanup only: settles every draft left by a test so later tests start without backups.
const clearDrafts = () => browser.executeObsidian(({plugins}) => {
  const phoenix = plugins.phoenixStickyNotes
  for (const {file} of phoenix.drafts.snapshots()) phoenix.drafts.cancel(file)
  for (const item of [...phoenix.orphans ?? []]) phoenix.forget(item.id)
})
async function failedDrafts(bodies:Record<string,string>) {
  await browser.executeObsidian(async ({app, plugins}, bodies) => {
    const vault = app.vault
    const process = vault.process.bind(vault)
    vault.process = (file, fn, options) => file.path in bodies ? Promise.reject(Error('Test write failure')) : process(file, fn, options)
    const drafts = plugins.phoenixStickyNotes.drafts
    try {
      for (const [path, body] of Object.entries(bodies)) {
        const file = vault.getFileByPath(path)!
        drafts.begin(file, await vault.read(file))
        drafts.queue(file, body, 0)
      }
      for (let i = 0; i < 200; i++) {
        if (Object.keys(bodies).every(path => drafts.get(vault.getFileByPath(path)!)?.issue === 'failed')) return
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      throw Error('Drafts did not fail')
    } finally {
      vault.process = process
    }
  }, bodies)
}
// Simulates quitting with unsaved drafts: Obsidian restarts without Phoenix while files change on disk.
async function whileStopped(change:(vault:string) => void) {
  const vault = await vaultPath()
  assert.ok(resolve(vault).toLowerCase().startsWith(resolve(process.env.TEMP!).toLowerCase()),
    'only the disposable vault copy may be changed: ' + vault)
  await browser.reloadObsidian({plugins:[]})
  assert.equal(await browser.executeObsidian(({app}, id) =>
    Boolean((app as typeof app & {plugins:{plugins:Record<string,unknown>}}).plugins.plugins[id]), manifest.id), false)
  change(vault)
  await browser.reloadObsidian({plugins:[manifest.id]})
  main = await browser.getWindowHandle()
  await $('.psn-ribbon').waitForDisplayed()
  await $('.psn-detach').waitForDisplayed()
}
const vaultPath = () => browser.executeObsidian(({app}) =>
  (app.vault.adapter as import('obsidian').FileSystemAdapter).getBasePath())
async function reenable() {
  await browser.executeObsidian(async ({app}, id) => {
    const manager = (app as typeof app & {plugins:Manager}).plugins
    await manager.disablePlugin(id)
    await manager.enablePlugin(id)
  },manifest.id)
  await $('.psn-ribbon').waitForDisplayed()
}
async function rescueItem(path:string) {
  const id = await browser.execute(path => [...document.querySelectorAll('.psn-rescue-item')].find(item =>
    item.querySelector('.psn-rescue-path')?.textContent?.endsWith('：' + path))?.getAttribute('data-id'), path)
  assert.ok(id, 'missing recovery item ' + path)
  return $(`.psn-rescue-item[data-id="${id}"]`)
}

it('R4 drafts whose note was renamed, moved, deleted or replaced while stopped survive restarts', async () => {
  await configure({mode:false, delay:10000})
  // Obsidian follows the OS language by default; this test covers the English dialog after the next restart.
  const language = await browser.execute(() => {
    const previous = window.localStorage.getItem('language')
    window.localStorage.setItem('language','en')
    return previous
  })
  try {
    await browser.executeObsidian(async ({app}) => {
      await app.vault.createFolder('Archive R4')
      for (const name of ['Stay','Rename me','Move me','Delete me','Reuse me']) await app.vault.create(name + '.md', 'old ' + name)
    })
    await card('Rename me.md').click()
    await $('.psn-body').setValue('draft Rename me')
    await failWrites('Rename me.md')
    await browser.keys('Escape')
    await $('.psn-retry').waitForDisplayed()
    await $('.psn-keep').click()
    await $('.psn-body').waitForExist({reverse:true})
    await failedDrafts({'Stay.md':'draft Stay', 'Move me.md':'draft Move me', 'Delete me.md':'draft Delete me', 'Reuse me.md':'draft Reuse me'})
    const all = ['Stay','Rename me','Move me','Delete me','Reuse me'].map(name => `${name}.md=draft ${name}`).sort()
    assert.deepEqual(await backedUp(), all)
    await whileStopped(vault => {
      renameSync(join(vault,'Rename me.md'), join(vault,'Renamed later R4.md'))
      renameSync(join(vault,'Move me.md'), join(vault,'Archive R4','Move me.md'))
      rmSync(join(vault,'Delete me.md'))
      renameSync(join(vault,'Reuse me.md'), join(vault,'Reuse me old.md'))
      writeFileSync(join(vault,'Reuse me.md'), 'another file')
    })
    // Reproduction point: the previous build dropped every draft whose original path was missing.
    assert.deepEqual(await backedUp(), all, 'every draft must still be backed up after the restart')
    const unmatched = ['Delete me','Move me','Rename me'].map(name => `${name}.md=draft ${name}`)
    assert.deepEqual(await orphans(), unmatched)
    await $('.psn-rescue-open').waitForDisplayed()
    await screenshot('R4-notice')
    await $('.psn-rescue-open').click()
    await $('.psn-rescue-dialog').waitForDisplayed()
    assert.equal(await $('.psn-rescue-dialog .modal-title').getText(), 'Unmatched drafts')
    assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('.psn-rescue-item')].map(item => [
      item.querySelector('.psn-rescue-name')!.textContent, item.querySelector('.psn-rescue-path')!.textContent,
      /^Saved: \d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(item.querySelector('.psn-rescue-time')!.textContent ?? ''),
      item.querySelector('textarea')!.value]).sort()), [
      ['Delete me','Original path: Delete me.md',true,'draft Delete me'],
      ['Move me','Original path: Move me.md',true,'draft Move me'],
      ['Rename me','Original path: Rename me.md',true,'draft Rename me']])
    await screenshot('R4-dialog')
    await $('.psn-rescue-close').click()
    await $('.psn-rescue-dialog').waitForExist({reverse:true})
    const files = async () => [await read('Stay.md'), await read('Renamed later R4.md'), await read('Archive R4/Move me.md'),
      await exists('Delete me.md'), await read('Reuse me.md'), await read('Reuse me old.md'), await exists('Rename me.md'), await exists('Move me.md')]
    const untouched = ['old Stay','old Rename me','old Move me',false,'another file','old Reuse me',false,false]
    assert.deepEqual(await files(), untouched)
    await card('Stay.md').$('.psn-state').waitForDisplayed()
    await card('Reuse me.md').click()
    await $('.psn-conflict').waitForDisplayed()
    assert.equal(await $('.psn-body').getValue(), 'draft Reuse me')
    assert.equal(await $('.psn-other').getValue(), 'another file')
    await $('.psn-keep').click()
    await $('.psn-body').waitForExist({reverse:true})
    await restart()
    await restart()
    await reenable()
    // The previous instance's notice is closed on unload, so only the current one remains.
    await browser.waitUntil(() => browser.execute(() => document.querySelectorAll('.psn-rescue-open').length === 1),
      {timeout:3000, timeoutMsg:'the unloaded instance left its recovery notice open'})
    await $('.psn-rescue-open').waitForDisplayed()
    assert.deepEqual(await backedUp(), all)
    assert.deepEqual(await orphans(), unmatched)
    assert.deepEqual(await files(), untouched)
    await card('Stay.md').$('.psn-state').waitForDisplayed()
    await card('Reuse me.md').$('.psn-state').waitForDisplayed()
  } finally {
    await browser.switchToWindow(main)
    await clearDrafts()
    await browser.execute(previous => {
      if (previous === null) window.localStorage.removeItem('language')
      else window.localStorage.setItem('language', previous)
    }, language)
    await restart()
  }
  assert.deepEqual(await backedUp(), [])
})

it('R4 Japanese recovery dialog: legacy and invalid data, copy, save, collision, failure and discard', async () => {
  await configure({mode:false})
  const key = await backupKey()
  const language = await browser.executeObsidian(async ({app}, key) => {
    await app.vault.create('Legacy R4.md','legacy')
    await app.vault.create('Lost R4.md','already here')
    window.localStorage.setItem(key, JSON.stringify([
      {path:'Legacy R4.md', body:'legacy draft', base:'legacy'},
      {path:'Gone R4/Lost R4.md', body:'lost text', base:'x'},
      {path:'Gone R4/Copy R4.md', body:'copy text', base:'x'},
      {path:'Gone R4/Fail R4.md', body:'fail text', base:'x'},
      {path:7, body:'salvaged text'},
      {path:'Bad.md'},
      'garbage'
    ]))
    window.localStorage.removeItem(key + ':invalid')
    const previous = window.localStorage.getItem('language')
    window.localStorage.setItem('language','ja')
    return previous
  }, key)
  const clipboard = await browser.execute(() =>
    (window as unknown as TestWindow).require('electron').clipboard.readText())
  try {
    await restart()
    await $('.psn-detach').waitForDisplayed()
    assert.ok(await $('.psn-detach svg').isExisting())
    assert.equal(await $('.psn-detach').getAttribute('title'), '付箋一覧を別窓で開く')
    assert.equal(await card('Legacy R4.md').$('.psn-external-link').getAttribute('aria-label'), 'この付箋を別窓で開く')
    assert.equal(await browser.executeObsidian(({app}, id) =>
      (app as typeof app & {commands:{commands:Record<string,{name:string}>}}).commands.commands[id + ':detach'].name,
    manifest.id), 'Phoenix Sticky Notes: 付箋一覧を別窓で開く')
    await screenshot('UI-list-ja')
    // Reproduction point: the previous build dropped legacy drafts whose note was missing.
    assert.deepEqual(await backedUp(), ['=salvaged text','Gone R4/Copy R4.md=copy text','Gone R4/Fail R4.md=fail text',
      'Gone R4/Lost R4.md=lost text','Legacy R4.md=legacy draft'])
    const data = JSON.parse((await stored())!) as StoredBackup
    assert.deepEqual(data.orphans?.map((item:{path:string, body:string}) => item.path + '=' + item.body),
      ['Gone R4/Lost R4.md=lost text','Gone R4/Copy R4.md=copy text','Gone R4/Fail R4.md=fail text','=salvaged text'])
    assert.equal(data.version, 2)
    assert.deepEqual(data.drafts, [{path:'Legacy R4.md', body:'legacy draft', base:'legacy'}])
    const invalid = JSON.parse((await stored(':invalid'))!) as {raw: string}[]
    assert.deepEqual(invalid.map(item => item.raw), ['{"path":"Bad.md"}','"garbage"'])
    await notice(/読み込めない退避データ2件を別に保管しました/)
    await notice(/元のノートが見つからない下書きが4件あります/)
    await configure({folder:'UI Empty'})
    await $('.psn-empty').waitForDisplayed()
    assert.match(await $('.psn-empty').getText(), /まだ付箋がありません/)
    await screenshot('UI-empty-ja')
    await configure({folder:''})
    const legacy = card('Legacy R4.md')
    await legacy.waitForDisplayed()
    await browser.execute(path => document.querySelector<HTMLElement>(`.psn-card[data-path="${path}"]`)?.focus(),
      'Legacy R4.md')
    await browser.keys('Enter')
    await $('.psn-body').waitForDisplayed()
    assert.equal(await $('.psn-body').getValue(), 'legacy draft')
    await $('.psn-retry').click()
    await browser.waitUntil(async () => await read('Legacy R4.md') === 'legacy draft')
    await $('.psn-body').click()
    await browser.keys('Escape')
    await $('.psn-body').waitForExist({reverse:true})
    await $('.psn-rescue-open').click()
    const dialog = $('.psn-rescue-dialog')
    await dialog.waitForDisplayed()
    assert.equal(await dialog.$('.modal-title').getText(), '復旧先不明の下書き')
    const lost = await rescueItem('Gone R4/Lost R4.md')
    assert.deepEqual([await lost.$('.psn-rescue-name').getText(), await lost.$('.psn-rescue-time').getText(),
      await lost.$('textarea').getValue(), await lost.$('.psn-rescue-save').getText()],
      ['Lost R4', '退避日時：（不明）', 'lost text', '新規ノートとして保存'])
    assert.equal(await (await rescueItem('（不明）')).$('textarea').getValue(), 'salvaged text')
    await screenshot('R4-dialog-ja')
    await (await rescueItem('Gone R4/Copy R4.md')).$('.psn-rescue-copy').click()
    await browser.waitUntil(() => browser.execute(() =>
      (window as unknown as TestWindow).require('electron').clipboard.readText() === 'copy text'))
    assert.equal((await orphans()).length, 4)
    await (await rescueItem('Gone R4/Lost R4.md')).$('.psn-rescue-save').click()
    await browser.waitUntil(async () => await exists('Lost R4 1.md'))
    assert.equal(await read('Lost R4 1.md'), 'lost text')
    assert.equal(await read('Lost R4.md'), 'already here')
    await browser.executeObsidian(({app}) => {
      const vault = app.vault
      const create = vault.create.bind(vault)
      vault.create = () => {
        vault.create = create
        return Promise.reject(Error('Test create failure'))
      }
    })
    await (await rescueItem('Gone R4/Fail R4.md')).$('.psn-rescue-save').click()
    await notice(/保存できないため下書きを保持します/)
    assert.equal(await exists('Fail R4.md'), false)
    assert.equal((await orphans()).length, 3)
    await (await rescueItem('（不明）')).$('.psn-rescue-save').click()
    await browser.waitUntil(async () => await exists('復旧した下書き.md'))
    assert.equal(await read('復旧した下書き.md'), 'salvaged text')
    await (await rescueItem('Gone R4/Fail R4.md')).$('.psn-rescue-discard').click()
    await $('.psn-discard-cancel').click()
    await $('.psn-discard-dialog').waitForExist({reverse:true})
    assert.deepEqual(await orphans(), ['Gone R4/Copy R4.md=copy text','Gone R4/Fail R4.md=fail text'])
    await (await rescueItem('Gone R4/Fail R4.md')).$('.psn-rescue-discard').click()
    await $('.psn-discard-confirm').click()
    await browser.waitUntil(async () => (await orphans()).length === 1)
    assert.deepEqual(await backedUp(), ['Gone R4/Copy R4.md=copy text'])
    await $('.psn-rescue-close').click()
    await dialog.waitForExist({reverse:true})
    assert.deepEqual(await orphans(), ['Gone R4/Copy R4.md=copy text'])
    await browser.executeObsidian(({app}, id) => {
      const panel = (app as typeof app & {setting:{open():void, openTabById(id:string):void}}).setting
      panel.open()
      panel.openTabById(id)
    }, manifest.id)
    await browser.waitUntil(async () => (await handles()).length > 1 || await $('.psn-rescue-setting').isExisting())
    if ((await handles()).length > 1) await switchOther('.psn-rescue-setting')
    await browser.execute(() => {
      const root = document.querySelector<HTMLElement>('.psn-settings')
      for (let node = root; node; node = node.parentElement) node.scrollTop = 0
    })
    assert.deepEqual(await browser.execute(() =>
      [...document.querySelectorAll('.psn-settings .setting-item-heading .setting-item-name')]
        .map(item => item.textContent)), [
      'Phoenix','追加機能','表示とウィンドウ','保存先と命名','編集','下書きの復旧'
    ])
    assert.deepEqual(await browser.execute(() => [...document.querySelectorAll<HTMLElement>('.psn-settings .setting-item')]
      .flatMap(item => {
        const info = item.querySelector<HTMLElement>('.setting-item-info')?.getBoundingClientRect()
        const control = item.querySelector<HTMLElement>('.setting-item-control')?.getBoundingClientRect()
        if (!info || !control || !info.width || !control.width) return []
        return info.right > control.left && info.left < control.right &&
          info.bottom > control.top && info.top < control.bottom ? [item.className] : []
      })), [])
    assert.equal(await $('.psn-min').isDisplayed(),false)
    await $('.psn-mode .checkbox-container').click()
    await $('.psn-min').waitForDisplayed()
    assert.equal(await $('.psn-min .psn-range-label').getText(), '最短')
    assert.equal(await $('.psn-max .psn-range-label').getText(), '最長')
    assert.match(await $('.psn-wait-summary').getText(),/再表示までの時間（秒）/)
    assert.equal(await $('.psn-min input').getAttribute('aria-label'),'再表示までの最短時間（秒）')
    assert.equal(await $('.psn-max input').getAttribute('aria-label'),'再表示までの最長時間（秒）')
    await screenshot('UI-settings-ja')
    await browser.execute(() => {
      const root = document.querySelector<HTMLElement>('.psn-settings')
      for (let node = root; node; node = node.parentElement) node.scrollTop = node.scrollHeight
    })
    await screenshot('UI-settings-bottom-ja')
    assert.match(await $('.psn-rescue-setting').getText(), /元のノートが見つからない下書きが1件あります/)
    await $('.psn-rescue-setting button').click()
    await $('.psn-rescue-dialog').waitForDisplayed()
    assert.equal(await browser.execute(() => document.querySelectorAll('.psn-rescue-item').length), 1)
    await $('.psn-rescue-close').click()
    await $('.psn-rescue-dialog').waitForExist({reverse:true})
    if ((await browser.getWindowHandle()) !== main) await browser.closeWindow()
    else await browser.keys('Escape')
    await browser.switchToWindow(main)
    await count(1)
    assert.deepEqual(await orphans(), ['Gone R4/Copy R4.md=copy text'])
  } finally {
    await browser.switchToWindow(main)
    await browser.execute(text =>
      (window as unknown as TestWindow).require('electron').clipboard.writeText(text), clipboard)
    await clearDrafts()
    await browser.execute((key, previous) => {
      window.localStorage.removeItem(key + ':invalid')
      if (previous === null) window.localStorage.removeItem('language')
      else window.localStorage.setItem('language', previous)
    }, key, language)
    await restart()
  }
  assert.deepEqual(await backedUp(), [])
})

async function failStorageWrite(key:string, message:string) {
  await browser.execute((key, message) => {
    const set = Storage.prototype.setItem.bind(window.localStorage)
    ;(window as Window & {psnStorage?:StorageProbe}).psnStorage = {set}
    Storage.prototype.setItem = function(name, value) {
      if (name === key) throw new DOMException(message, 'QuotaExceededError')
      return set(name, value)
    }
  }, key, message)
}
async function restoreStorage() {
  await browser.execute(() => {
    const probe = (window as Window & {psnStorage?:StorageProbe}).psnStorage
    if (probe?.get) Storage.prototype.getItem = probe.get
    if (probe?.set) Storage.prototype.setItem = probe.set
    delete (window as Window & {psnStorage?:StorageProbe}).psnStorage
  })
}

it('R4 partial corruption and failed quarantine preserve the original and recover the healthy section', async () => {
  const path = 'Healthy R4.md'
  const key = await backupKey()
  const raw = JSON.stringify({version:2, drafts:[{path, body:'saved draft', base:'old'}], orphans:'broken'})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'old') }, path)
  try {
    await browser.execute((key, raw) => window.localStorage.setItem(key,raw), key, raw)
    await failStorageWrite(key + ':invalid', 'Test quarantine full')
    await reenable()
    await notice(/could not be set aside|別に保管できません/)
    assert.deepEqual({raw:await stored(), drafts:await snapshots()}, {raw, drafts:1})
    assert.equal(await issue(path),'recovered')
    await card(path).$('.psn-state').waitForDisplayed()
    await screenshot('R4-quarantine')
    await card(path).click()
    assert.equal(await $('.psn-body').getValue(),'saved draft')
    await $('.psn-body').setValue('more input')
    assert.equal(await stored(),raw, 'a subsequent backup must not overwrite the unprotected original')
    assert.equal(await stored(':invalid'),null)
    await restoreStorage()
    await $('.psn-body').setValue('after recovery')
    assert.deepEqual(await backedUp(),[path + '=after recovery'])
    const invalid = JSON.parse((await stored(':invalid'))!) as {raw: string}[]
    assert.deepEqual(invalid.map(item => JSON.parse(item.raw) as unknown),[{orphans:'broken'}])
    await restart()
    await card(path).$('.psn-state').waitForDisplayed()
    await card(path).click()
    assert.equal(await $('.psn-body').getValue(),'after recovery')
    assert.equal(await read(path),'old')
    await discardDraft()
    await $('.psn-body').waitForExist({reverse:true})
  } finally {
    await restoreStorage()
    await clearDrafts()
    await browser.execute(key => window.localStorage.removeItem(key + ':invalid'), key)
  }
})

it('R4 storage write and read failures are reported and never overwrite saved drafts', async () => {
  const path = 'Quota R4.md'
  await configure({mode:false, delay:10000})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'old') }, path)
  const key = await backupKey()
  try {
    await failStorageWrite(key, 'Test quota exceeded')
    await failedDrafts({[path]:'quota draft'})
    await notice(/Draft backup unavailable|下書きを退避できません/)
    assert.equal(await stored(), null)
    await restoreStorage()
    await browser.executeObsidian(({app, plugins}, path) =>
      plugins.phoenixStickyNotes.drafts.queue(app.vault.getFileByPath(path)!, 'quota draft 2', 10000), path)
    assert.deepEqual(await backedUp(), [path + '=quota draft 2'])
    const saved = await stored()
    await browser.execute(key => {
      const get = Storage.prototype.getItem.bind(window.localStorage)
      ;(window as Window & {psnStorage?:StorageProbe}).psnStorage = {get}
      Storage.prototype.getItem = function(name) {
        if (name === key) throw new DOMException('Test read failure', 'SecurityError')
        return get(name)
      }
    }, key)
    await reenable()
    await notice(/Draft backup unreadable|退避した下書きを読み込めません/)
    assert.equal(await snapshots(), 0)
    assert.equal(await browser.execute(key =>
      (window as Window & {psnStorage?:StorageProbe}).psnStorage!.get!.call(window.localStorage, key), key), saved)
    await restoreStorage()
    await reenable()
    await card(path).$('.psn-state').waitForDisplayed()
    assert.deepEqual(await backedUp(), [path + '=quota draft 2'])
    assert.equal(await read(path), 'old')
  } finally {
    await restoreStorage()
    await clearDrafts()
  }
  assert.deepEqual(await backedUp(), [])
})

async function interceptTrash(path:string, fail:boolean, hold = false) {
  await browser.executeObsidian(({app}, name, fail, hold) => {
    const manager = app.fileManager
    const trash = manager.trashFile.bind(manager)
    const probe: {calls:number, release?:() => void} = {calls:0}
    ;(window as Window & {psnTrash?:typeof probe}).psnTrash = probe
    manager.trashFile = async file => {
      if (file.path !== name) return trash(file)
      probe.calls++
      if (hold) await new Promise<void>(resolve => { probe.release = resolve })
      manager.trashFile = trash
      if (fail) throw Error('Test trash failure')
      return trash(file)
    }
  }, path, fail, hold)
}
const trashCalls = () => browser.execute(() => (window as Window & {psnTrash?:TrashProbe}).psnTrash?.calls)
const releaseTrash = () => browser.execute(() => (window as Window & {psnTrash?:TrashProbe}).psnTrash?.release?.())
const deleteFailed = /Could not delete|削除できませんでした/
async function trash(path:string) {
  await card(path).$('.psn-trash-2').click()
  await $('.psn-confirm').click()
}

it('R6 external deletion keeps the latest pending, failed, conflicting and in-flight drafts once', async () => {
  const files = ['Pending R6.md','Failed R6.md','Conflict R6.md','Writing R6.md','Empty R6.md']
  const expected = [
    'Conflict R6.md=latest conflict',
    'Failed R6.md=latest failure',
    'Pending R6.md=latest pending',
    'Writing R6.md=latest writing'
  ].sort()
  await configure({mode:false, delay:10000})
  await browser.executeObsidian(async ({app}, files) => {
    for (const path of files) await app.vault.create(path,'old ' + path)
  }, files)
  try {
    await failedDrafts({'Failed R6.md':'latest failure'})
    await browser.executeObsidian(async ({app, plugins}) => {
      const vault = app.vault
      const drafts = plugins.phoenixStickyNotes.drafts
      const pending = vault.getFileByPath('Pending R6.md')!
      drafts.begin(pending,'old Pending R6.md')
      drafts.queue(pending,'old pending',10000)
      drafts.queue(pending,'latest pending',10000)
      const conflict = vault.getFileByPath('Conflict R6.md')!
      drafts.begin(conflict,'old Conflict R6.md')
      drafts.queue(conflict,'latest conflict',10000)
      await vault.modify(conflict,'theirs')
      await drafts.flush(conflict,'save')
      if (!(drafts.get(conflict)?.issue instanceof Error)) throw Error('R6 conflict was not established')

      const writing = vault.getFileByPath('Writing R6.md')!
      const process = vault.process.bind(vault)
      type Probe = {started:boolean, release?:() => void}
      const probe: Probe = {started:false}
      ;(window as Window & {psnR6Write?:Probe}).psnR6Write = probe
      vault.process = (file, fn, options) => {
        if (file !== writing) return process(file,fn,options)
        probe.started = true
        return new Promise<string>(resolve => {
          probe.release = () => {
            vault.process = process
            resolve('old Writing R6.md')
          }
        })
      }
      drafts.begin(writing,'old Writing R6.md')
      drafts.queue(writing,'first writing',10000)
      void drafts.flush(writing,'save')
    })
    await browser.waitUntil(() => browser.execute(() =>
      (window as Window & {psnR6Write?:{started:boolean}}).psnR6Write?.started === true),
      {timeoutMsg:'R6 write did not begin'})
    await browser.executeObsidian(({app, plugins}) =>
      plugins.phoenixStickyNotes.drafts.queue(app.vault.getFileByPath('Writing R6.md')!, 'latest writing', 10000))

    for (const path of files) {
      await browser.executeObsidian(async ({app}, path) => {
        await app.vault.trash(app.vault.getFileByPath(path)!, false)
      }, path)
    }
    await browser.execute(() =>
      (window as Window & {psnR6Write?:{release?:() => void}}).psnR6Write?.release?.())
    await notice(/kept in Draft recovery|下書きの復旧」に保持/)
    assert.deepEqual(await orphans(), expected)
    assert.deepEqual(await backedUp(), expected)
    assert.equal(await snapshots(), 0)
    assert.equal(await browser.execute(() => [...document.querySelectorAll('.notice')].filter(item =>
      /text from .+ was kept in Draft recovery|.+の本文を「下書きの復旧」に保持/.test(item.textContent ?? '')).length), 4,
      'each external deletion with a draft must notify exactly once')
    await browser.pause(1200)
    for (const path of files) assert.equal(await exists(path), false, path + ' must not be regenerated')
    assert.deepEqual(await orphans(), expected)
    await restart()
    await restart()
    assert.deepEqual(await orphans(), expected)
    assert.deepEqual(await backedUp(), expected)
  } finally {
    await browser.execute(() => {
      (window as Window & {psnR6Write?:{release?:() => void}}).psnR6Write?.release?.()
      delete (window as Window & {psnR6Write?:unknown}).psnR6Write
    })
    await clearDrafts()
  }
  assert.deepEqual(await backedUp(), [])
})

it('R5 pending autosave survives cancelled and failed deletes; a completed delete is never recreated', async () => {
  const path = 'Pending R5.md'
  await configure({mode:false, delay:1500})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'old') }, path)
  await card(path).click()
  await $('.psn-body').setValue('draft one')
  await card(path).$('.psn-trash-2').click()
  await $('.psn-trash-dialog').waitForDisplayed()
  assert.match(await $('.psn-trash-dialog').getText(), /Unsaved edits will also be discarded|保存していない編集内容も、削除が成功すると破棄されます/)
  await screenshot('delete-confirm-draft')
  await $('.psn-trash-dialog .modal-button-container button:not(.psn-confirm)').click()
  await $('.psn-trash-dialog').waitForExist({reverse:true})
  await browser.waitUntil(async () => await read(path) === 'draft one', {timeout:6000, timeoutMsg:'cancel must keep autosave'})
  await card(path).$('.psn-trash-2').click()
  await $('.psn-trash-dialog').waitForDisplayed()
  assert.doesNotMatch(await $('.psn-trash-dialog').getText(), /Unsaved edits will also be discarded|保存していない編集内容も、削除が成功すると破棄されます/)
  await screenshot('delete-confirm-no-draft')
  await $('.psn-trash-dialog .modal-button-container button:not(.psn-confirm)').click()
  await $('.psn-trash-dialog').waitForExist({reverse:true})
  await $('.psn-body').setValue('draft two')
  await interceptTrash(path, true)
  await trash(path)
  // Reproduction point: the previous build stopped the timer and never restarted it.
  await browser.waitUntil(async () => await read(path) === 'draft two',
    {timeout:6000, timeoutMsg:'autosave must resume after a failed delete without new input'})
  await notice(deleteFailed)
  await screenshot('R5-delete-failed')
  assert.equal(await trashCalls(), 1)
  assert.equal(await $('.psn-body').getValue(), 'draft two')
  assert.equal(await snapshots(), 0)
  await $('.psn-body').setValue('draft three')
  await trash(path)
  await browser.waitUntil(async () => !await exists(path))
  await browser.pause(2500)
  assert.equal(await exists(path), false)
  assert.equal(await snapshots(), 0)
  assert.deepEqual(await orphans(), [])
  assert.deepEqual(await backedUp(), [])
})

it('R5 a delete in progress ignores repeated clicks and keeps text typed meanwhile', async () => {
  const path = 'Busy R5.md'
  await configure({mode:false, delay:300})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'old') }, path)
  try {
    await card(path).click()
    await $('.psn-body').setValue('before')
    await interceptTrash(path, true, true)
    await trash(path)
    await browser.waitUntil(async () => await trashCalls() === 1)
    await card(path).$('.psn-trash-2').click()
    await browser.pause(300)
    assert.equal(await $('.psn-trash-dialog').isExisting(), false, 'no second confirmation while deleting')
    const held = await read(path)
    await $('.psn-body').setValue('during delete')
    await browser.pause(700)
    assert.equal(await read(path), held, 'nothing is written while the delete is undecided')
    await releaseTrash()
    await notice(deleteFailed)
    await browser.waitUntil(async () => await read(path) === 'during delete')
    assert.equal(await trashCalls(), 1)
    await interceptTrash(path, false, true)
    await trash(path)
    await browser.waitUntil(async () => await trashCalls() === 1)
    await $('.psn-body').setValue('typed while deleting')
    await card(path).$('.psn-trash-2').click()
    await browser.pause(300)
    assert.equal(await $('.psn-trash-dialog').isExisting(), false)
    await releaseTrash()
    await browser.waitUntil(async () => !await exists(path))
    await notice(/kept in Draft recovery|下書きの復旧」に残しました/)
    await browser.pause(800)
    assert.equal(await exists(path), false)
    assert.equal(await trashCalls(), 1)
    assert.equal(await snapshots(), 0)
    assert.deepEqual(await orphans(), [path + '=typed while deleting'])
    assert.deepEqual(await backedUp(), [path + '=typed while deleting'])
  } finally {
    await releaseTrash()
    await clearDrafts()
  }
})

it('R5 late input survives a failed backup when a successful delete makes it unmatched', async () => {
  const path = 'Late R5.md'
  const key = await backupKey()
  await configure({mode:false, delay:10000})
  await browser.executeObsidian(async ({app}, path) => { await app.vault.create(path,'old') }, path)
  try {
    await card(path).click()
    await interceptTrash(path, false, true)
    await trash(path)
    await browser.waitUntil(async () => await trashCalls() === 1)
    await $('.psn-body').setValue('late text')
    const original = await stored()
    assert.deepEqual(await backedUp(), [path + '=late text'])
    await failStorageWrite(key, 'Test transition full')
    await releaseTrash()
    await notice(/Test transition full/)
    assert.equal(await exists(path), false)
    assert.deepEqual(await orphans(), [path + '=late text'])
    assert.equal(await stored(), original, 'keep the last copy until the unmatched draft is durable')
    await restoreStorage()
    await restart()
    assert.deepEqual(await orphans(), [path + '=late text'])
    assert.equal(await exists(path), false)
  } finally {
    await releaseTrash()
    await restoreStorage()
    await clearDrafts()
  }
})

it('R5 failed and conflicting drafts stay blocked after a failed delete; a later save failure recovers after close and restart', async () => {
  await configure({mode:false, delay:300})
  await browser.executeObsidian(async ({app}) => {
    for (const name of ['Blocked R5','Clash R5','Later R5']) await app.vault.create(name + '.md', name === 'Clash R5' ? 'base' : 'old')
  })
  await card('Blocked R5.md').click()
  await failWrites('Blocked R5.md')
  await $('.psn-body').setValue('failed draft')
  await card('Blocked R5.md').$('.psn-retry').waitForDisplayed()
  await interceptTrash('Blocked R5.md', true)
  await trash('Blocked R5.md')
  await notice(deleteFailed)
  await browser.pause(800)
  assert.equal(await read('Blocked R5.md'), 'old')
  assert.equal(await issue('Blocked R5.md'), 'failed')
  assert.equal(await card('Blocked R5.md').$('.psn-retry').isDisplayed(), true)
  await card('Blocked R5.md').$('.psn-retry').click()
  await browser.waitUntil(async () => await read('Blocked R5.md') === 'failed draft')
  await $('.psn-body').click()
  await browser.keys('Escape')
  await $('.psn-body').waitForExist({reverse:true})

  await card('Clash R5.md').click()
  await $('.psn-body').waitForDisplayed()
  await browser.executeObsidian(({app}) => app.vault.modify(app.vault.getFileByPath('Clash R5.md')!,'theirs'))
  await $('.psn-body').setValue('mine')
  await card('Clash R5.md').$('.psn-conflict').waitForDisplayed()
  await interceptTrash('Clash R5.md', true)
  await trash('Clash R5.md')
  await notice(deleteFailed)
  await browser.pause(800)
  assert.equal(await read('Clash R5.md'), 'theirs')
  assert.equal(await issue('Clash R5.md'), 'conflict')
  assert.deepEqual([await $('.psn-body').getValue(), await $('.psn-other').getValue()], ['mine','theirs'])
  await $('.psn-merge').click()
  await browser.waitUntil(async () => await read('Clash R5.md') === 'mine')
  await $('.psn-body').setValue('after merge')
  await browser.waitUntil(async () => await read('Clash R5.md') === 'after merge')
  await browser.keys('Escape')
  await $('.psn-body').waitForExist({reverse:true})

  await configure({delay:3000})
  await detach()
  await failWrites('Later R5.md')
  await interceptTrash('Later R5.md', true)
  await card('Later R5.md').click()
  await $('.psn-body').setValue('later draft')
  await trash('Later R5.md')
  await card('Later R5.md').$('.psn-retry').waitForDisplayed({timeout:8000,
    timeoutMsg:'the resumed autosave must run and report its failure'})
  assert.equal(await read('Later R5.md'), 'old')
  await closeOther()
  await card('Later R5.md').$('.psn-state').waitForDisplayed()
  assert.deepEqual(await backedUp(), ['Later R5.md=later draft'])
  await restart()
  await card('Later R5.md').$('.psn-state').waitForDisplayed()
  await card('Later R5.md').click()
  assert.equal(await $('.psn-body').getValue(), 'later draft')
  await $('.psn-retry').click()
  await browser.waitUntil(async () => await read('Later R5.md') === 'later draft')
  await $('.psn-body').click()
  await browser.keys('Escape')
  assert.deepEqual(await backedUp(), [])
})


// Topping features use the same plugin and list entry points as daily use.
// Every note used here lives in the WDIO service's disposable fixture copy.
it('TOP optional switches, live body copying, combined filters, persisted pin and detached layout', async () => {
  await configure({bodyCopy:false,searchEnabled:false,pinEnabled:false,filterEnabled:false,sortEnabled:false,
    archiveEnabled:false,colorMode:'off',folder:'Top',mode:false,delay:60000})
  await browser.executeObsidian(async ({app}) => {
    const v=app.vault
    if (!v.getFolderByPath('Top')) await v.createFolder('Top')
    await v.create('Top/Alpha.md','---\ncolor: red\ncustom: 42\n---\nAlpha shared')
    await v.create('Top/Beta.md','---\ncolor: blue\n---\nbEtA sHaReD')
    await v.create('Top/Gamma.md','Only gamma')
    await v.create('Top/This is a particularly long title intended to need ellipsis.md','text')
  })
  await $('.psn-ribbon').click()
  await card('Top/Alpha.md').waitForDisplayed()
  for (const sel of ['.psn-search','.psn-search-toggle','.psn-sort','.psn-note-pin','.psn-copy','.psn-open-archive','.psn-filters'])
    assert.equal(await $(sel,{strict:false}).isExisting(),false,sel)
  const openSettings=async () => {
    await browser.executeObsidian(({app},id) => {
      const s=(app as typeof app & {setting:{open():void,openTabById(id:string):void}}).setting
      s.open();s.openTabById(id)
    },manifest.id)
    await browser.waitUntil(async () => (await handles()).length>1 || await $('.psn-body-copy').isExisting())
    if ((await handles()).length>1) await switchOther('.psn-body-copy')
  }
  await openSettings()
  for (const id of ['body-copy','search-enabled','pin-enabled','archive-enabled','filter-enabled','sort-enabled']) {
    await $('.psn-'+id+' .checkbox-container').click()
    await browser.waitUntil(async () => await $('.psn-'+id+' .checkbox-container').getAttribute('aria-checked')==='true' ||
      ((await $('.psn-'+id+' .checkbox-container').getAttribute('class')) ?? '').includes('is-enabled'))
  }
  await $('.psn-archive-path',{strict:false}).waitForDisplayed()
  await screenshot('TOP-settings-archive-fields')
  if (await browser.getWindowHandle()!==main) await browser.closeWindow()
  else await browser.keys('Escape')
  await browser.switchToWindow(main)
  await browser.waitUntil(async () => (await savedOptions()).sortEnabled)
  await card('Top/Beta.md').$('.psn-note-pin').click()
  await browser.waitUntil(async () => (await savedOptions()).notePins.includes('Top/Beta.md'))
  await $('.psn-sort').click()
  await $('.psn-sort-choice[data-order="updated"][data-current="true"]').waitForDisplayed()
  await $('.psn-sort-choice[data-order="title"]').click()
  await $('.psn-sort-choice',{strict:false}).waitForExist({reverse:true})
  await browser.waitUntil(async()=> (await savedOptions()).order==='title')
  await $('.psn-sort').click()
  await $('.psn-sort-choice[data-order="title"][data-current="true"]').waitForDisplayed()
  await screenshot('TOP-sort-menu-title')
  await browser.keys('Escape');await $('.psn-sort-choice',{strict:false}).waitForExist({reverse:true})
  assert.equal(await $('.psn-search').isDisplayed(),false)
  await $('.psn-search-toggle').click()
  await $('.psn-search').waitForDisplayed()
  assert.ok(await $('.psn-search').isFocused())
  await $('.psn-search').setValue('SHARED')
  assert.equal(await $('.psn-filter-popup').isExisting(),false)
  await $('.psn-filters').click()
  await $('.psn-filter-popup[role=menu]').waitForDisplayed()
  await $('.psn-filter[data-value="red"]').click()
  await browser.waitUntil(async () => await card('Top/Alpha.md').isDisplayed() && !await card('Top/Beta.md').isDisplayed())
  await $('.psn-filter[data-value="blue"]').click()
  await card('Top/Beta.md').waitForDisplayed()
  assert.ok(await $('.psn-filter[data-value="red"] .psn-color-swatch').isDisplayed())
  assert.ok(await $('.psn-filter[data-value="red"] .psn-filter-check').isDisplayed())
  assert.ok(await $('.psn-filter[data-value="red"]').getAttribute('aria-label'))
  const visible=() => browser.execute(() => [...document.querySelectorAll<HTMLElement>('.psn-card')].filter(c=>!c.hidden).map(c=>c.dataset.path))
  assert.deepEqual(await visible(),['Top/Beta.md','Top/Alpha.md'])
  assert.equal(await $('.psn-filter[data-value="blue"]').getAttribute('aria-checked'),'true')
  assert.equal(await read('Top/Alpha.md'),'---\ncolor: red\ncustom: 42\n---\nAlpha shared')
  assert.equal(await read('Top/Beta.md'),'---\ncolor: blue\n---\nbEtA sHaReD')
  await screenshot('TOP-selected-color-swatches')
  await browser.keys('Escape');await $('.psn-filter-popup').waitForExist({reverse:true})
  assert.ok(await $('.psn-filters').isFocused())
  // Parent off bypasses the text query, then restores the visible field and same query.
  await $('.psn-search').setValue('Alpha')
  await browser.waitUntil(async()=>JSON.stringify(await visible())===JSON.stringify(['Top/Alpha.md']))
  await configure({searchEnabled:false})
  assert.equal(await $('.psn-search-toggle').isExisting(),false)
  assert.deepEqual(await visible(),['Top/Beta.md','Top/Alpha.md'])
  await configure({searchEnabled:true})
  await $('.psn-search').waitForDisplayed()
  assert.equal(await $('.psn-search').getValue(),'Alpha')
  assert.deepEqual(await visible(),['Top/Alpha.md'])
  await $('.psn-search-close').click()
  assert.equal(await $('.psn-search').isDisplayed(),false)
  assert.equal(await $('.psn-search-toggle').getAttribute('aria-expanded'),'false')
  assert.deepEqual(await visible(),['Top/Beta.md','Top/Alpha.md'])
  await $('.psn-search-toggle').click()
  assert.equal(await $('.psn-search').getValue(),'')
  await $('.psn-search').setValue('SHARED')
  await $('.psn-filters').click()
  await $('.psn-filter-popup').waitForDisplayed()
  await browser.keys('Escape')
  assert.ok(await $('.psn-filters').isFocused())
  await browser.keys('Enter');await $('.psn-filter-popup').waitForDisplayed()
  await browser.keys('Home');await browser.keys('Space')
  await browser.waitUntil(async()=>await $('.psn-filter[data-value=""]').getAttribute('aria-checked')==='true')
  await browser.keys('Escape')
  await $('.psn-search').click()
  await browser.keys('Escape');await $('.psn-search').waitForDisplayed({reverse:true})
  assert.ok(await $('.psn-search-toggle').isFocused())
  await $('.psn-filters').click()
  await $('.psn-filter[data-value="none"]').click()
  assert.ok((await visible()).includes('Top/Gamma.md'))
  assert.equal((await visible()).includes('Top/Alpha.md'),false)
  await configure({colorEnabled:false})
  await browser.waitUntil(async () => await card('Top/Alpha.md').isDisplayed() && !await $('.psn-filters').isExisting())
  await configure({colorEnabled:true})
  await $('.psn-filters').click()
  await $('.psn-filter[data-value=""]').click();await browser.keys('Escape')
  await card('Top/Alpha.md').$('.psn-preview').click()
  await $('.psn-body').waitForDisplayed()
  await $('.psn-body').setValue('uncopied first')
  await $('.psn-body').setValue('current text only')
  await card('Top/Alpha.md').$('.psn-copy').click()
  await browser.waitUntil(() => browser.execute(() => (window as unknown as TestWindow).require('electron').clipboard.readText()==='current text only'))
  await $('.psn-body').click()
  await browser.keys('Escape')
  await browser.waitUntil(async()=> (await read('Top/Alpha.md')).includes('custom: 42'))
  await detach()
  const small = await native()
  await native({...small.bounds,width:179})
  await browser.waitUntil(async()=> (await native()).bounds.width>240)
  await browser.waitUntil(async()=> (await native()).bounds.width<650,{timeoutMsg:'detached minimum must not balloon'})
  const row = await browser.execute(() => {
    const card=document.querySelector<HTMLElement>('.psn-card[data-path*="particularly"]')!
    const title=card.querySelector<HTMLElement>('.psn-card-title')!
    const head=card.querySelector<HTMLElement>('.psn-card-head')!
    const btn=[...card.querySelectorAll<HTMLElement>('.psn-actions button')].filter(b=>!b.hidden)
    return {count:btn.length,ys:btn.map(b=>Math.round(b.getBoundingClientRect().top)),gap:getComputedStyle(btn[0].parentElement!).gap,
      ellipsis:getComputedStyle(title).textOverflow,clipped:title.scrollWidth>title.clientWidth,
      reachable:head.scrollWidth<=head.clientWidth+2,width:window.outerWidth,titleWidth:title.offsetWidth}
  })
  console.log('TOP minimum layout',JSON.stringify(row))
  assert.equal(row.count,7);assert.equal(new Set(row.ys).size,1);assert.equal(row.gap,'2px')
  assert.equal(row.ellipsis,'ellipsis');assert.equal(row.clipped,true);assert.equal(row.reachable,true)
  const compactHeader=()=>browser.execute(()=>{
    const bar=document.querySelector<HTMLElement>('.psn-bar')!
    const buttons=[...bar.querySelectorAll<HTMLButtonElement>('button')].filter(b=>!b.hidden)
    const bounds=bar.getBoundingClientRect()
    const select=bar.querySelector<HTMLSelectElement>('select')!.getBoundingClientRect()
    return {count:buttons.length,rows:new Set([Math.round(select.y),...buttons.map(b=>Math.round(b.getBoundingClientRect().y))]).size,
      fits:buttons.every(b=>b.getBoundingClientRect().right<=bounds.right+1),height:Math.round(bounds.height)}
  })
  assert.deepEqual(await compactHeader(),{count:7,rows:1,fits:true,height:28})
  await screenshot('TOP-minimum-width')
  await $('.psn-search-toggle').click();await $('.psn-search').waitForDisplayed()
  await $('.psn-search').setValue('current text only')
  await browser.waitUntil(async()=>await card('Top/Alpha.md').isDisplayed() && !await card('Top/Beta.md').isDisplayed())
  await screenshot('TOP-compact-search-detached')
  await $('.psn-search-close').click();await card('Top/Beta.md').waitForDisplayed()
  assert.equal(await $('.psn-search').isDisplayed(),false)
  await browser.switchToWindow(main)
  await screenshot('TOP-sidebar')
  await switchOther();await closeOther()
  await restart()
  await card('Top/Beta.md').$('.psn-note-pin').waitForDisplayed()
  assert.equal(await card('Top/Beta.md').$('.psn-note-pin').getAttribute('aria-pressed'),'true')
  await configure({sortEnabled:false,pinEnabled:false,archiveEnabled:false,searchEnabled:false,filterEnabled:false,bodyCopy:false})
  assert.equal(await $('.psn-note-pin',{strict:false}).isExisting(),false)
  assert.ok((await savedOptions()).notePins.includes('Top/Beta.md'))
})
it('TOP archive saves edits, refuses conflicts and failed saves, restores original location',async () => {
  const folder='Top Archive';const name=folder+'/Note.md',arch=folder+'/Archive/Note.md'
  await browser.executeObsidian(async ({app}, folder) => {
    const v=app.vault;await v.createFolder(folder);await v.createFolder(folder+'/Archive')
    await v.create(folder+'/Note.md','---\nmarker: keep\n---\noriginal')
    await v.create(folder+'/Archive/Note.md','untouched conflict')
  },folder)
  await configure({folder,archiveEnabled:true,searchEnabled:false,filterEnabled:false,delay:60000,colorMode:'off',mode:false})
  await $('.psn-ribbon').click();await card(name).waitForDisplayed()
  await card(name).$('.psn-archive').click()
  await browser.waitUntil(async()=> (await $('.notice-container').getText()).includes('Note.md'))
  assert.equal(await read(arch),'untouched conflict')
  await browser.executeObsidian(async ({app},path) => {await app.fileManager.renameFile(app.vault.getFileByPath(path)!,path+'.saved.md')},arch)
  await card(name).$('.psn-preview').click()
  await $('.psn-body').setValue('draft not yet saved')
  await failWrites(name)
  await card(name).$('.psn-archive').click()
  await card(name).$('.psn-retry').waitForDisplayed()
  assert.equal(await exists(arch),false);assert.equal(await read(name),'---\nmarker: keep\n---\noriginal')
  assert.equal(await $('.psn-body').getValue(),'draft not yet saved')
  await card(name).$('.psn-retry').click()
  await browser.waitUntil(async()=> (await read(name)).includes('draft not yet saved'))
  await $('.psn-body').setValue('final draft before archive')
  await card(name).$('.psn-archive').click()
  await browser.waitUntil(async()=> await exists(arch) && !await exists(name))
  assert.equal(await read(arch),'---\nmarker: keep\n---\nfinal draft before archive')
  await restart();await $('.psn-open-archive').click()
  await $('.psn-restore').waitForDisplayed()
  await screenshot('TOP-archive-list')
  await browser.executeObsidian(async ({app},name) => {await app.vault.create(name,'restore conflict')},name)
  await $('.psn-restore').click();await browser.waitUntil(async()=>await $('.psn-restore').isEnabled())
  assert.equal(await read(name),'restore conflict');assert.ok(await exists(arch))
  await browser.executeObsidian(async ({app},name) => {await app.fileManager.renameFile(app.vault.getFileByPath(name)!,name+'.conflict.md')},name)
  await $('.psn-restore').click()
  await browser.waitUntil(async()=> await exists(name) && !await exists(arch))
  assert.equal(await read(name),'---\nmarker: keep\n---\nfinal draft before archive')
  await browser.keys('Escape')
  await configure({archiveEnabled:false})
})


it('TOP English narrow sidebar keeps every action reachable and detached width adapts to switches',async () => {
  const folder='TOP English',path=folder+'/An intentionally long title for checking the English card layout.md'
  const language=await browser.execute(() => {
    const prior=window.localStorage.getItem('language');window.localStorage.setItem('language','en');return prior
  })
  try {
    await browser.executeObsidian(async ({app},folder,path) => {
      await app.vault.createFolder(folder);await app.vault.create(path,'English example')
    },folder,path)
    await configure({folder,mode:false,colorEnabled:true,filterEnabled:true,sortEnabled:true,searchEnabled:true,
      pinEnabled:true,archiveEnabled:true,bodyCopy:true})
    await $('.psn-ribbon').click();await restart()
    await card(path).$('.psn-copy').waitForDisplayed()
    assert.equal(await card(path).$('.psn-copy').getAttribute('aria-label'),'Copy text')
    assert.equal(await $('.psn-search-toggle').getAttribute('aria-label'),'Show search')
    assert.equal(await $('.psn-open-archive').getAttribute('aria-label'),'Archived notes')
    assert.equal(await $('.psn-search').isDisplayed(),false)
    const narrow=await browser.execute(() => {
      const root=document.querySelector<HTMLElement>('.view-content.psn')!,head=root.querySelector<HTMLElement>('.psn-card-head')!
      const old=root.style.cssText;root.style.width='235px';root.style.maxWidth='none';root.style.boxSizing='border-box'
      try {
        const buttons=[...head.querySelectorAll<HTMLButtonElement>('.psn-actions button')].filter(b=>!b.hidden)
        const visible=buttons.map(b=>{
          b.focus();b.scrollIntoView({block:'nearest',inline:'nearest'})
          const a=b.getBoundingClientRect(),r=head.getBoundingClientRect()
          return a.left>=r.left-1 && a.right<=r.right+1 && a.width>0 && document.activeElement===b
        })
        const bar=root.querySelector<HTMLElement>('.psn-bar')!
        const barBounds=bar.getBoundingClientRect()
        const barButtons=[...bar.querySelectorAll<HTMLButtonElement>('button')]
        return {visible,rows:new Set(buttons.map(b=>b.getBoundingClientRect().y)).size,overflow:head.scrollWidth>head.clientWidth,
          headerCount:barButtons.length,headerFits:barButtons.every(b=>b.getBoundingClientRect().left>=barBounds.left-1 && b.getBoundingClientRect().right<=barBounds.right+1)}
      } finally {root.style.cssText=old}
    })
    assert.equal(narrow.overflow,true);assert.equal(narrow.rows,1);assert.deepEqual(narrow.visible,Array<boolean>(7).fill(true))
    assert.equal(narrow.headerCount,6);assert.equal(narrow.headerFits,true)
    await browser.execute(()=>{
      const r=document.querySelector<HTMLElement>('.view-content.psn')!
      r.style.width='300px';r.style.maxWidth='none';r.style.boxSizing='border-box'
    })
    const header=await browser.execute(()=>{
      const bar=document.querySelector<HTMLElement>('.psn-bar')!,folder=bar.querySelector('select')!
      const all=[...bar.querySelectorAll('button')]
      return {height:Math.round(bar.getBoundingClientRect().height),count:all.length,
        aligned:all.every(b=>Math.round(b.getBoundingClientRect().top)===Math.round(folder.getBoundingClientRect().top))}
    })
    assert.deepEqual(header,{height:28,count:6,aligned:true});await screenshot('TOP-compact-sidebar-en')
    await $('.psn-search-toggle').click();await $('.psn-search').setValue('No match')
    await browser.waitUntil(async()=>!await card(path).isDisplayed())
    await screenshot('TOP-compact-search-sidebar-en')
    await $('.psn-search-toggle').click();await card(path).waitForDisplayed()
    await browser.execute(()=>{
      const r=document.querySelector<HTMLElement>('.view-content.psn')!
      r.style.width='';r.style.maxWidth='';r.style.boxSizing=''
    })
    await detach();await card(path).$('.psn-copy').waitForDisplayed()
    await $('.psn-search-toggle').click();await $('.psn-search').waitForDisplayed()
    await $('.psn-search').setValue('example')
    await browser.waitUntil(async()=>await card(path).isDisplayed())
    assert.equal(await $('.psn-search-close').getAttribute('aria-label'),'Close search and clear text filter')
    await $('.psn-search').click();await browser.keys('Escape')
    assert.equal(await $('.psn-search').isDisplayed(),false);assert.ok(await $('.psn-search-toggle').isFocused())
    await $('.psn-filters').click()
    await $('.psn-filter-popup').waitForDisplayed()
    assert.equal(await $('.psn-filter[data-value="blue"]').getAttribute('aria-label'),'Blue')
    await browser.keys('ArrowDown');await browser.keys('Escape');await $('.psn-filter-popup').waitForExist({reverse:true})
    const min=()=>browser.execute(()=> (window as unknown as TestWindow).require('electron').remote.getCurrentWindow().getMinimumSize()[0])
    await $('.psn-sort').click()
    await $('.psn-sort-choice[data-order="created"]').waitForDisplayed()
    assert.equal(await $('.psn-sort-choice[data-order="created"]').getText(),'Recently created')
    await $('.psn-sort-choice[data-order="created"]').click()
    await $('.psn-sort-choice',{strict:false}).waitForExist({reverse:true})
    assert.match((await $('.psn-sort').getAttribute('aria-label')) ?? '',/Recently created/)
    const high=await min();assert.ok(high>=300 && high<650)
    // Temporarily detached plugin styles used to turn the full row into a false minimum at re-enable.
    const transientWidth=await browser.executeObsidian(({app,plugins})=>{
      const view=[...plugins.phoenixStickyNotes.views].find(v=>v.contentEl.win!==app.workspace.containerEl.win)!
      const row=view.contentEl.querySelector<HTMLElement>('.psn-actions')!
      const old=row.style.display
      try {row.style.display='block';return view.minimumWidth()} finally {row.style.display=old}
    })
    assert.ok(transientWidth<high+20)
    await native({...((await native()).bounds),width:190})
    await browser.waitUntil(async()=> Math.abs((await native()).bounds.width-high)<3)
    const geometry=await browser.execute(()=>{
      const card=document.querySelector<HTMLElement>('.psn-card')!,title=card.querySelector<HTMLElement>('.psn-card-title')!
      const buttons=[...card.querySelectorAll<HTMLElement>('.psn-actions button')].filter(b=>!b.hidden)
      return {count:buttons.length,rows:new Set(buttons.map(b=>b.getBoundingClientRect().top)).size,
        ellipsis:title.scrollWidth>title.clientWidth && getComputedStyle(title).textOverflow==='ellipsis'}
    })
    assert.deepEqual(geometry,{count:7,rows:1,ellipsis:true});await screenshot('TOP-english-minimum-width')
    await browser.switchToWindow(main);await configure({bodyCopy:false,pinEnabled:false,archiveEnabled:false})
    await switchOther();await browser.waitUntil(async()=> await min()<high-30)
    const low=await min();await native({...((await native()).bounds),width:low})
    await browser.switchToWindow(main);await configure({bodyCopy:true,pinEnabled:true,archiveEnabled:true})
    await switchOther();await browser.waitUntil(async()=> await min()===high && (await native()).bounds.width>=high-1)
    console.log('TOP English min widths',JSON.stringify({high,low,sidebar:narrow}))
    await closeOther()
  } finally {
    await browser.switchToWindow(main)
    await browser.execute(previous => {
      if (previous===null) window.localStorage.removeItem('language');else window.localStorage.setItem('language',previous)
    },language)
  }
})


// QP-051: real hotkey and command entry points, with isolated fixture Vault.
it('QP051 quick memo creates one focused note, clears obstructing filters and keeps the hotkey through off/on',async()=>{
  const folder='QP Quick',other='QP Quick Other',existing=folder+'/Existing.md',command=manifest.id+':quick-memo'
  const config=await browser.executeObsidian(async({app},folder,other,existing,id)=>{
    for(const name of [folder,other])if(!app.vault.getFolderByPath(name))await app.vault.createFolder(name)
    await app.vault.create(existing,'---\ncolor: red\n---\nExisting note')
    const hotkeys=app.vault.configDir+'/hotkeys.json'
    const original=await app.vault.adapter.exists(hotkeys)?JSON.parse(await app.vault.adapter.read(hotkeys)) as Record<string,unknown>:{}
    const assigned=[{modifiers:['Ctrl','Alt','Shift'],key:'M'}]
    await app.vault.adapter.write(hotkeys,JSON.stringify({...original,[id]:assigned}))
    return {hotkeys,assigned}
  },folder,other,existing,command)
  await configure({folders:[folder,other],folder,mode:false,sidebar:false,startup:false,quickMemoEnabled:true,promotionEnabled:false,
    template:'Quick',searchEnabled:true,filterEnabled:true,colorEnabled:true,colorMode:'off',pinEnabled:true,sortEnabled:true,order:'title',notePins:[existing]})
  await browser.executeObsidian(({app},id)=>{for(const leaf of app.workspace.getLeavesOfType(id))leaf.detach()},manifest.id)
  await browser.reloadObsidian();main=await browser.getWindowHandle()
  await $('.psn-ribbon').waitForDisplayed()
  assert.equal(await $('.psn-detach').isExisting(),false)
  await browser.executeObsidianCommand(command)
  await $('.psn-body').waitForDisplayed()
  assert.ok(await $('.psn-body').isFocused())
  assert.equal(await $('.psn-body').getValue(),'')
  assert.ok(await exists(folder+'/Quick.md'))
  await $('.psn-body').setValue('typed immediately');await browser.keys(['Control','s'])
  await browser.waitUntil(async()=>await read(folder+'/Quick.md')==='typed immediately')
  await $('.psn-search-toggle').click();await $('.psn-search').setValue('not found')
  await $('.psn-filters').click();await $('.psn-filter[data-value="red"]').click();await browser.keys('Escape')
  await browser.keys(['Control','Alt','Shift','m'])
  await $('.psn-body').waitForDisplayed()
  assert.ok(await $('.psn-body').isFocused());assert.equal(await $('.psn-body').getValue(),'')
  assert.ok(await exists(folder+'/Quick 1.md'))
  assert.equal(await card(existing).isDisplayed(),true)
  assert.equal(await $('.psn-filters').getAttribute('class').then(s=>s?.includes('psn-filter-active')),false)
  assert.equal(await $('.psn-search').getValue(),'')
  assert.equal((await savedOptions()).order,'title');assert.deepEqual((await savedOptions()).notePins,[existing])
  await screenshot('QP-quick-sidebar')
  await browser.keys('Escape')
  const countNotes=()=>browser.executeObsidian(({app},f)=>app.vault.getMarkdownFiles().filter(n=>n.path.startsWith(f+'/Quick')).length,folder)
  await configure({quickMemoEnabled:false})
  await browser.keys(['Control','Alt','Shift','m']);await browser.pause(250)
  assert.equal(await countNotes(),2)
  assert.deepEqual((JSON.parse(await read(config.hotkeys)) as Record<string,unknown>)[command],config.assigned)
  await configure({quickMemoEnabled:true,sidebar:true})
  await detach()
  await browser.keys(['Control','Alt','Shift','m'])
  await $('.psn-body').waitForDisplayed();assert.ok(await $('.psn-body').isFocused())
  assert.equal(await countNotes(),3)
  await screenshot('QP-quick-detached')
  await browser.keys('Escape');await closeOther()
  await configure({quickMemoEnabled:false})
  await restart()
  await configure({quickMemoEnabled:true})
  await browser.keys(['Control','Alt','Shift','m'])
  await $('.psn-body').waitForDisplayed();assert.equal(await countNotes(),4)
  await browser.keys('Escape')
  assert.deepEqual((JSON.parse(await read(config.hotkeys)) as Record<string,unknown>)[command],config.assigned)
  await configure({quickMemoEnabled:false,searchEnabled:false,filterEnabled:false,pinEnabled:false,sortEnabled:false})
})
it('QP051 rapid quick commands and a blocked existing draft never create duplicates or lose edits',async()=>{
 const folder='QP Busy',other='QP Busy Other',command=manifest.id+':quick-memo',path=folder+'/Conflict.md'
 await browser.executeObsidian(async({app},folder,other,path)=>{
  await app.vault.createFolder(folder);await app.vault.createFolder(other);await app.vault.create(path,'base')
 },folder,other,path)
 await configure({folders:[folder,other],folder,quickMemoEnabled:true,template:'Rapid',delay:60000,mode:false})
 await card(path).waitForDisplayed()
 const fire=()=>browser.executeObsidian(({app},id)=>{
   const commands=(app as typeof app & {commands:{executeCommandById(id:string):boolean}}).commands
   for(let i=0;i<6;i++)commands.executeCommandById(id)
 },command)
 await browser.executeObsidian(({app},folder)=>{
  const original=app.vault.create.bind(app.vault)
  app.vault.create=async (path,body,opts)=>{
   if(path.startsWith(folder+'/Rapid')){await new Promise(r=>setTimeout(r,400));app.vault.create=original}
   return original(path,body,opts)
  }
 },folder)
 await fire()
 await $('.psn-body').waitForDisplayed()
 assert.ok(await exists(folder+'/Rapid.md'));assert.equal(await exists(folder+'/Rapid 1.md'),false)
 await browser.keys('Escape')
 await card(path).$('.psn-preview').click();await $('.psn-body').waitForDisplayed()
 await $('.psn-body').setValue('my unsaved text')
 await browser.executeObsidian(async({app},path)=>{await app.vault.modify(app.vault.getFileByPath(path)!,'external text')},path)
 await fire()
 await $('.psn-conflict').waitForDisplayed()
 assert.equal(await exists(folder+'/Rapid 1.md'),false)
 assert.equal(await read(path),'external text')
 assert.equal(await $('.psn-body').getValue(),'my unsaved text')
 await discardDraft();await $('.psn-body').waitForExist({reverse:true})
 await browser.executeObsidian(async({plugins,app},other,id)=>{
  const plugin=plugins.phoenixStickyNotes,original=plugin.saveData.bind(plugin)
  plugin.saveData=async data=>{await new Promise(r=>setTimeout(r,250));plugin.saveData=original;await original(data)}
  const switching=plugin.configure({folder:other})
  const manager=(app as typeof app & {commands:{executeCommandById(id:string):boolean}}).commands
  manager.executeCommandById(id)
  await switching
 },other,command)
 assert.equal(await exists(other+'/Rapid.md'),false)
 assert.equal(await exists(folder+'/Rapid 1.md'),false)
 await configure({quickMemoEnabled:false})
})

const prom=()=>$('.psn-promotion-dialog')
const promFolder=()=>$('.psn-promotion-folder')
const promMove=()=>$('.psn-promotion-move')
const suggestionLabels=()=>browser.execute(()=>Array.from(document.querySelectorAll<HTMLElement>('.suggestion-item'))
 .filter(e=>e.getClientRects().length>0).map(e=>e.innerText.trim()))
async function choosePromotionFolder(query:string,folder=query,keyboard=false) {
 const field=promFolder(),typed=query===''?'/':query,expected=folder===''?'/':folder
 await field.waitForClickable()
 // The caller can already have the candidate popup open for evidence. Do not
 // blur or trigger a second query/rebuild of the list before choosing the row.
 if(!await field.isFocused())await field.click()
 if(await field.getValue()!==typed)await field.setValue(typed)
 const wanted=(value:string)=>folder===''?value.startsWith('/') : value===folder
 await browser.waitUntil(async()=> (await suggestionLabels()).some(wanted))
 if(keyboard){await browser.keys('Enter')}
 else{
  const candidates=await $$('.suggestion-item')
  let chosen=false
  for(const item of candidates){
   if(await item.isDisplayed() && wanted((await item.getText()).trim())){
    await item.waitForClickable();await item.click();chosen=true;break
   }
  }
  assert.ok(chosen,'visible expected folder candidate '+expected)
 }
 // Strictly require the selected canonical path (not just any enabled move).
 await browser.waitUntil(async()=> (await field.getValue())===expected && await promMove().isEnabled(),
   {timeoutMsg:'click/Enter must select the exact folder '+expected})
 assert.equal(await field.getValue(),expected)
}
async function openPromotion(path:string,folder?:string,name?:string) {
 const action=card(path).$('.psn-promote')
 await action.waitForClickable()
 await action.click()
 await prom().waitForDisplayed()
 if(folder!==undefined){
  await choosePromotionFolder(folder)
  if(name!==undefined)await $('.psn-promotion-name').setValue(name)
  await promMove().waitForEnabled()
 }
}
it('QP051 promotes the same pinned note with YAML and link updates, then opens it in the main workspace',async()=>{
 const src='QP Source',dest='QP Final/Work',path=src+'/Memo.md',end=dest+'/Kept.md'
 const original='---\ncolor: red\ncustom: keep # comment\n---\nold'
 await browser.executeObsidian(async({app},src,dest,path,original)=>{
  const vault=app.vault
  for(const f of [src,src+'/Archive','QP Registered','QP Final',dest,'QP Archived'])if(!vault.getFolderByPath(f))await vault.createFolder(f)
  await vault.create(path,original)
  await vault.create('QP Incoming.md','[['+path.replace(/\.md$/,'')+'|memo]]')
  const cfg=vault as typeof vault & {setConfig(key:string,value:unknown):void}
  cfg.setConfig('alwaysUpdateLinks',true)
 },src,dest,path,original)
 await configure({folders:[src,'QP Registered'],folder:src,mode:false,quickMemoEnabled:false,promotionEnabled:false,
   archiveEnabled:false,pinEnabled:true,notePins:[path],archiveFolders:{[src]:'QP Archived'},colorEnabled:true,colorMode:'off',delay:60000})
 await card(path).waitForDisplayed();assert.equal(await card(path).$('.psn-promote').isExisting(),false)
 await configure({promotionEnabled:true})
 try{
 assert.match((await card(path).$('.psn-promote').getAttribute('aria-label'))??'',/正式ノートへ移動|Move to a regular note/)
 await card(path).$('.psn-preview').click();await $('.psn-body').waitForDisplayed();await $('.psn-body').setValue('saved during promotion')
 await openPromotion(path)
 assert.match(await $('.psn-promotion-origin').getText(),/QP Source\/Memo.md/)
 await promFolder().click()
 for(const excluded of [src,'QP Registered','QP Archived','QP Registered/Archive','QP does not exist']){
  await promFolder().setValue(excluded)
  assert.equal((await suggestionLabels()).includes(excluded),false)
  assert.equal(await promMove().isEnabled(),false)
 }
 await choosePromotionFolder('','',true)
 assert.match(await $('.psn-promotion-path').getText(),/Memo.md/)
 await promFolder().click();await promFolder().setValue('Work')
 await browser.waitUntil(async()=> (await suggestionLabels()).includes(dest))
 await screenshot('QP-promotion-folder-suggestions')
 await choosePromotionFolder('Work',dest)
 await $('.psn-promotion-name').setValue('Kept.md')
 assert.match(await $('.psn-promotion-path').getText(),/QP Final\/Work\/Kept.md/)
 await screenshot('QP-promotion-dialog')
 await promMove().click()
 await browser.waitUntil(async()=>await exists(end) && !await exists(path))
 await prom().waitForExist({reverse:true})
 assert.equal(await read(end),original.replace('old','saved during promotion'))
 await browser.waitUntil(async()=> (await read('QP Incoming.md')).includes('Kept'))
 assert.equal((await savedOptions()).notePins.includes(path),false)
 assert.equal((await savedOptions()).notePins.includes(end),false)
 assert.equal((await savedOptions()).folder,src)
 assert.equal((await savedOptions()).archives.some(e=>e.from===path || e.to===end),false)
 await card(path).waitForExist({reverse:true})
 await $('.psn-promotion-open',{strict:false}).waitForDisplayed()
 await screenshot('QP-promotion-completed')
 await $('.psn-promotion-open',{strict:false}).click()
 await browser.waitUntil(async()=> (await markdown()).some(l=>l.main && l.file===end))
 }finally{
  // An assertion before Move must not leave its modal blocking later tests.
  if(await prom().isExisting() && await $('.psn-promotion-cancel').isEnabled())await $('.psn-promotion-cancel').click()
  await configure({promotionEnabled:false,pinEnabled:false})
 }
})
it('QP051 promotion refuses collision, cancelled/off dialogs, deleted folders, external changes and failed saves',async()=>{
 const src='QP Guard',dest='QP Guard Dest',gone='QP Guard Gone',path=src+'/Guard.md'
 const original='---\ncolor: accent\n---\nunchanged'
 await browser.executeObsidian(async({app},src,dest,gone,path,original)=>{
  for(const f of [src,dest,gone])await app.vault.createFolder(f)
  await app.vault.create(path,original);await app.vault.create(dest+'/Guard.md','collision')
 },src,dest,gone,path,original)
 await configure({folders:[src],folder:src,mode:false,promotionEnabled:true,pinEnabled:true,notePins:[path],colorMode:'off',delay:60000})
 const unchanged=async(expected=original)=>{
  assert.equal(await read(path),expected)
  assert.ok((await savedOptions()).notePins.includes(path))
  assert.equal(await exists(dest+'/New.md'),false)
  assert.equal(await read(dest+'/Guard.md'),'collision')
 }
 await card(path).waitForDisplayed()
 await openPromotion(path,dest)
 await promMove().click();await browser.waitUntil(async()=> (await $('.psn-promotion-status').getText()).length>0)
 await unchanged();await $('.psn-promotion-cancel').click();await prom().waitForExist({reverse:true})
 await openPromotion(path,dest,'New');await $('.psn-promotion-cancel').click();await prom().waitForExist({reverse:true});await unchanged()
 await openPromotion(path,dest,'New');await configure({promotionEnabled:false});await prom().waitForExist({reverse:true});await unchanged()
 await configure({promotionEnabled:true})
 await openPromotion(path,gone,'New')
 await browser.executeObsidian(async({app},gone)=>{await app.vault.delete(app.vault.getFolderByPath(gone)!,true)},gone)
 await promMove().click();await browser.waitUntil(async()=> (await $('.psn-promotion-status').getText()).length>0)
 await unchanged();await $('.psn-promotion-cancel').click();await prom().waitForExist({reverse:true})
 await openPromotion(path,dest,'New')
 await browser.executeObsidian(async({app},path,original)=>{await app.vault.modify(app.vault.getFileByPath(path)!,original+' external')},path,original)
 await promMove().click();await browser.waitUntil(async()=> (await $('.psn-promotion-status').getText()).length>0)
 await unchanged(original+' external');await $('.psn-promotion-cancel').click();await prom().waitForExist({reverse:true})
 // An external rename invalidates the dialog's original identity.
 await openPromotion(path,dest,'New')
 const changed=src+'/Renamed.md'
 await browser.executeObsidian(async({app},path,changed)=>{await app.fileManager.renameFile(app.vault.getFileByPath(path)!,changed)},path,changed)
 await promMove().click();await browser.waitUntil(async()=> (await $('.psn-promotion-status').getText()).length>0)
 assert.ok(await exists(changed));assert.equal(await exists(dest+'/New.md'),false)
 await $('.psn-promotion-cancel').click();await prom().waitForExist({reverse:true})
 await card(changed).$('.psn-preview').click();await $('.psn-body').waitForDisplayed()
 await $('.psn-body').setValue('not saved');await failWrites(changed)
 await openPromotion(changed,dest,'New')
 await promMove().click();await browser.waitUntil(async()=> (await $('.psn-promotion-status').getText()).length>0)
 assert.equal(await read(changed),original+' external')
 assert.equal(await exists(dest+'/New.md'),false)
 await $('.psn-promotion-cancel').click();await prom().waitForExist({reverse:true})
 await card(changed).$('.psn-retry').waitForDisplayed()
 assert.equal(await $('.psn-body').getValue(),'not saved')
 await card(changed).$('.psn-retry').click();await browser.waitUntil(async()=> (await read(changed)).endsWith('not saved'))
 await $('.psn-body').click();await browser.keys('Escape')
 await configure({promotionEnabled:false,pinEnabled:false})
})
it('QP051 English detached promotion survives a post-move exception and failed notice without moving twice',async()=>{
 const src='QP English',dest='QP English Kept',path=src+'/English.md',end=dest+'/English.md'
 const lang=await browser.execute(()=>{const old=window.localStorage.getItem('language');window.localStorage.setItem('language','en');return old})
 try{
  await browser.executeObsidian(async({app},src,dest,path)=>{
   await app.vault.createFolder(src);await app.vault.createFolder(dest)
   await app.vault.create(path,'---\ncolor: blue\nphoenix-auto-color: blue\n---\nkeep this')
  },src,dest,path)
  await configure({folders:[src],folder:src,promotionEnabled:true,pinEnabled:true,notePins:[path],archiveEnabled:true,
   bodyCopy:true,colorEnabled:true,colorMode:'auto',colorStrategy:'random',mode:false,sidebar:true})
  await restart();await detach()
  assert.equal(await card(path).$('.psn-promote').getAttribute('aria-label'),'Move to a regular note')
  const box=(await native()).bounds;await native({...box,width:180})
  await browser.waitUntil(async()=> (await native()).bounds.width>400)
  const layout=await browser.execute(()=>{
    const h=document.querySelector<HTMLElement>('.psn-card-head')!
    const actions=[...h.querySelectorAll<HTMLButtonElement>('.psn-actions button')].filter(b=>!b.hidden)
    return {count:actions.length,rows:new Set(actions.map(b=>b.getBoundingClientRect().top)).size,
      fits:h.scrollWidth<=h.clientWidth+2}
  })
  assert.deepEqual(layout,{count:8,rows:1,fits:true})
  await screenshot('QP-8-actions')
  await openPromotion(path,dest)
  assert.equal(await $('.psn-promotion-name').getValue(),'English.md')
  assert.match(await $('.psn-promotion-path').getText(),/Move to:/)
  await screenshot('QP-promotion-en-detached')
  await browser.executeObsidian(({app,plugins},path)=>{
   const fm=app.fileManager,rename=fm.renameFile.bind(fm)
   fm.renameFile=async(file,to)=>{await rename(file,to);fm.renameFile=rename;if(to.endsWith('/English.md') && to!==path)throw Error('Injected post-move failure')}
   const plugin=plugins.phoenixStickyNotes,notify=plugin.showPromotionNotice.bind(plugin)
   const index=plugin.index,change=index.change.bind(index)
   let failures=0
   index.change=(file,old,deleted)=>{
     if(file.path.endsWith('/English.md')&&file.path!==path&&++failures<=2)throw Error('Injected display update failure')
     index.change=change;return change(file,old,deleted)
   }
   plugin.showPromotionNotice=()=>{plugin.showPromotionNotice=notify;throw Error('Injected notice failure')}
  },path)
  await browser.execute(()=>{const move=document.querySelector<HTMLButtonElement>('.psn-promotion-move')!;move.click();move.click()})
  await $('.psn-promotion-completed').waitForDisplayed()
  assert.match(await $('.psn-promotion-completed').getText(),/Moved to: QP English Kept\/English.md/)
  assert.ok(await exists(end));assert.equal(await exists(path),false);assert.equal(await read(end),'---\ncolor: blue\nphoenix-auto-color: blue\n---\nkeep this')
  assert.equal((await savedOptions()).notePins.includes(path),false)
  assert.match(await prom().getText(),/Reopen the sticky note list|Check its links/)
  assert.ok(await $('.psn-promotion-open').isDisplayed())
  await screenshot('QP-promotion-fallback')
  await $('.psn-promotion-open').click()
  await browser.switchToWindow(main)
  await browser.waitUntil(async()=> (await markdown()).some(l=>l.main && l.file===end))
  await switchOther();await closeOther()
 }finally{
  await browser.switchToWindow(main)
  await browser.execute(old=>{if(old===null)window.localStorage.removeItem('language');else window.localStorage.setItem('language',old)},lang)
  await configure({promotionEnabled:false,pinEnabled:false,archiveEnabled:false,bodyCopy:false,colorMode:'off'})
 }
})


it('QP051 quick memo keeps a scheduled Phoenix return and reports a created file if display fails',async()=>{
 const folder='QP Return',command=manifest.id+':quick-memo'
 await browser.executeObsidian(async({app},folder)=>{await app.vault.createFolder(folder)},folder)
 await configure({folders:[folder],folder,quickMemoEnabled:true,template:'Q',mode:true,min:3,max:3,startup:false,sidebar:true,farewell:false,flame:'off'})
 await detach();const closed=await closeOther()
 await browser.executeObsidianCommand(command)
 await $('.psn-body').waitForDisplayed()
 assert.equal((await handles()).length,1)
 assert.ok(await exists(folder+'/Q.md'))
 await browser.keys('Escape')
 await count(2)
 assert.ok(Date.now()-closed<6800)
 await switchOther();await browser.switchToWindow(main);await configure({mode:false});await switchOther();await closeOther()
 await browser.executeObsidian(({plugins})=>{
  const view=[...plugins.phoenixStickyNotes.views].find(v=>v.contentEl.win===window)!
  const original=view.revealNew.bind(view)
  view.revealNew=async()=>{view.revealNew=original;return false}
 })
 await browser.executeObsidianCommand(command)
 await notice(/QP Return\/Q 1\.md/)
 assert.ok(await exists(folder+'/Q 1.md'));assert.equal(await exists(folder+'/Q 2.md'),false)
 await configure({quickMemoEnabled:false})
})

it('QP051 confirms an in-progress title before promotion and follows Obsidian link updating being off',async()=>{
 const src='QP Title',dest='QP Title Final',path=src+'/Draft.md',changed=src+'/Committed.md',end=dest+'/Committed.md'
 const incoming='QP Link Off.md',link='[['+changed.replace(/\.md$/,'')+']]'
 await browser.executeObsidian(async({app},src,dest,path)=>{
  await app.vault.createFolder(src);await app.vault.createFolder(dest);await app.vault.create(path,'original')
 },src,dest,path)
 await configure({folders:[src],folder:src,promotionEnabled:true,mode:false,delay:60000,template:'New',colorMode:'off'})
 await card(path).waitForDisplayed();await card(path).$('.psn-preview').click();await $('.psn-title').waitForDisplayed()
 await $('.psn-body').setValue('edited');await $('.psn-title').setValue('Committed')
 await browser.execute(()=>document.querySelector<HTMLButtonElement>('.psn-card .psn-promote')!.click())
 await prom().waitForDisplayed()
 assert.match(await $('.psn-promotion-origin').getText(),/QP Title\/Committed.md/)
 assert.equal(await $('.psn-promotion-name').getValue(),'Committed.md')
 assert.equal(await exists(path),false);assert.ok(await exists(changed))
 await browser.executeObsidian(async({app},incoming,link)=>{
  const vault=app.vault as typeof app.vault & {setConfig(key:string,value:unknown):void}
  vault.setConfig('alwaysUpdateLinks',false);await vault.create(incoming,link)
 },incoming,link)
 const declineLinks=()=>browser.execute(()=>{
  const dialogs=[...document.querySelectorAll<HTMLElement>('.modal:not(.psn-promotion-dialog)')]
  const buttons=dialogs.flatMap(dialog=>[...dialog.querySelectorAll<HTMLButtonElement>('button')])
  const decline=buttons.find(b=>/^(?:Don.t update|No|Do not update|更新しない|いいえ)$/i.test(b.textContent?.trim()??''))
  if(!decline)return false
  decline.click();return true
 })
 let declined=false
 try{
  // Wait for the real host's metadata to index the link, so its native prompt is required.
  await browser.waitUntil(()=>browser.executeObsidian(({app},incoming,changed)=>!!app.metadataCache.resolvedLinks[incoming]?.[changed],incoming,changed))
  await choosePromotionFolder(dest,dest,true)
  await promMove().click()
  // Obsidian may already rename the file before prompting whether to update links.
  // Do not regard the destination's existence as completion until this prompt is handled.
  await browser.waitUntil(async()=>{
   if(await declineLinks())declined=true
   return declined && !await prom().isExisting() && await exists(end) && !await exists(changed)
  })
  assert.equal(await read(end),'edited');assert.equal(await read(incoming),link)
 }finally{
  await declineLinks()
  await browser.executeObsidian(({app})=>(app.vault as typeof app.vault & {setConfig(key:string,value:unknown):void}).setConfig('alwaysUpdateLinks',true))
  await configure({promotionEnabled:false})
 }
})

it('QP051 archive folders use Obsidian candidate selection and still accept a new path',async()=>{
 const src='QP Arc Source',destA='QP Arc Candidate A',destB='QP Arc Candidate B'
 await browser.executeObsidian(async({app},...paths)=>{for(const p of paths)await app.vault.createFolder(p)},src,destA,destB)
 await configure({folders:[src],folder:src,archiveEnabled:true,archiveFolders:{},mode:false})
 await browser.executeObsidian(({app},id)=>{
  const panel=(app as typeof app & {setting:{open():void,openTabById(id:string):void}}).setting
  panel.open();panel.openTabById(id)
 },manifest.id)
 await browser.waitUntil(async()=> (await handles()).length>1 || await $('.psn-archive-path').isExisting())
 if((await handles()).length>1)await switchOther('.psn-archive-path')
 const input=$('.psn-archive-path')
 await input.waitForDisplayed()
 await input.click();await input.setValue('QP Arc Candidate')
 await browser.waitUntil(async()=> (await suggestionLabels()).includes(destA) && (await suggestionLabels()).includes(destB))
 await screenshot('QP-archive-folder-suggestions')
 await browser.keys('Enter')
 await browser.waitUntil(async()=> (await savedOptions()).archiveFolders[src]===destA)
 await input.click();await input.setValue('Candidate B')
 await browser.waitUntil(async()=> (await suggestionLabels()).includes(destB))
 // The host can rebuild the popup between the text probe and WebDriver's
 // element snapshot. Wait for the exact rendered, interactable destination
 // using a fresh selector; never accept a different candidate or skip the click.
 const destinationRow=()=>$('.suggestion-item[title="'+destB+'"]')
 await browser.waitUntil(async()=>{
  const row=destinationRow()
  return await row.isExisting() && await row.isDisplayed() &&
   (await row.getText()).trim()===destB && await row.isClickable()
 },{timeoutMsg:'Exact archive destination must be visible and clickable: '+destB,interval:100})
 await screenshot('QP-archive-folder-candidate-b')
 await destinationRow().click()
 await browser.waitUntil(async()=> (await savedOptions()).archiveFolders[src]===destB && (await input.getValue())===destB)
 // Clearing a field before typing is not a confirmation. The saved
 // destination must remain exactly the previous selected folder.
 await input.click();await input.setValue('')
 await browser.pause(100)
 assert.equal((await savedOptions()).archiveFolders[src],destB)
 for(const path of ['QP Newly Typed/Archive','QP Second New/Archive']){
  await input.click();await input.setValue(path)
  assert.equal(await input.getValue(),path)
  assert.equal((await suggestionLabels()).includes(path),false)
  await browser.keys('Enter')
  await browser.waitUntil(async()=> (await savedOptions()).archiveFolders[src]===path && await input.getValue()===path)
  assert.equal(await browser.executeObsidian(({app},path)=>!!app.vault.getFolderByPath(path),path),false)
 }
 // Also exercise replacement through keyboard selection and deliberate blur,
 // rather than relying only on WebDriver's element-clear implementation.
 await input.click();await browser.keys(['Control','a']);await browser.keys('QP Blur Input/Archive')
 assert.equal(await input.getValue(),'QP Blur Input/Archive')
 await $('.psn-folder-input').click()
 await browser.waitUntil(async()=> (await savedOptions()).archiveFolders[src]==='QP Blur Input/Archive')
 assert.equal(await browser.executeObsidian(({app})=>!!app.vault.getFolderByPath('QP Blur Input/Archive')),false)
 await browser.keys('Escape')
 // A clear by itself is not a save, but a deliberate Enter on an empty
 // field restores the default. Later change/blur events cannot revert it.
 await input.click();await input.setValue('');await browser.pause(120)
 assert.equal((await savedOptions()).archiveFolders[src],'QP Blur Input/Archive')
 await browser.keys('Enter')
 await browser.waitUntil(async()=> (await savedOptions()).archiveFolders[src]===src+'/Archive' && await input.getValue()===src+'/Archive')
 await browser.pause(150)
 assert.equal((await savedOptions()).archiveFolders[src],src+'/Archive')
 if(await browser.getWindowHandle()!==main)await browser.closeWindow()
 else await browser.keys('Escape')
 await browser.switchToWindow(main)
 await configure({archiveEnabled:false})
})


// UX-052D: every entry point uses the same visible, focused creation path.
it('UX052 creation keeps filter behavior consistent across the two real windows and both entry points',async()=>{
 const command=manifest.id+':quick-memo'
 await browser.switchToWindow(main)
 await browser.executeObsidian(async({app},id)=>{
  const path=app.vault.configDir+'/hotkeys.json'
  const original=await app.vault.adapter.exists(path)?JSON.parse(await app.vault.adapter.read(path)) as Record<string,unknown>:{}
  await app.vault.adapter.write(path,JSON.stringify({...original,[id]:[{modifiers:['Ctrl','Alt','Shift'],key:'M'}]}))
 },command)
 await configure({mode:false,sidebar:true,startup:false,pinned:false,quickMemoEnabled:true,searchEnabled:true,filterEnabled:true,colorEnabled:true,colorMode:'off',pinEnabled:false,archiveEnabled:false,delay:100})
 await restart()
 const detached=await detach()
 const activate=async(id:string)=>{
  await browser.switchToWindow(id)
  await browser.execute(()=>{window.focus();(window as unknown as TestWindow).require('electron').remote.getCurrentWindow().focus()})
  await browser.waitUntil(()=>browser.execute(()=>{
   const native=(window as unknown as TestWindow).require('electron').remote.getCurrentWindow() as ReturnType<TestElectron['remote']['getCurrentWindow']> & {isFocused():boolean}
   return native.isFocused()
  }),{timeoutMsg:'Native test window must actually have focus'})
 }
 const filters=async(search:boolean,color:string|false)=>{
  if(search){await $('.psn-search-toggle').click();await $('.psn-search').setValue('会議')}
  if(color){await $('.psn-filters').click();await $('.psn-filter[data-value="'+color+'"]').click();await browser.keys('Escape')}
 }
 const conditions=()=>browser.execute(()=>({query:document.querySelector<HTMLInputElement>('.psn-search')?.value??'',
  color:!!document.querySelector('.psn-filters.psn-filter-active')}))
 try{
  for(const [scope,target,other] of [['sidebar',main,detached],['detached',detached,main]] as const){
   for(const entry of ['plus','quick'])for(const [search,color,matching] of [[false,false,false],[true,false,false],[false,true,false],[true,true,false],[true,true,true]] as const){
    const folder='UX052 '+scope+' '+entry+' '+Number(search)+Number(color)+Number(matching)
    const existing=folder+'/会議.md',title=matching?'会議 Telephone':'Telephone',created=folder+'/'+title+'.md'
    const previous='---\ncolor: blue\n---\n会議の予定'
    await activate(main)
    await browser.executeObsidian(async({app},folder,path,body)=>{await app.vault.createFolder(folder);await app.vault.create(path,body)},folder,existing,previous)
    await configure({folders:[folder],folder,template:title})
    await activate(other)
    await card(existing).waitForDisplayed();await browser.waitUntil(async()=>await card(existing).getAttribute('data-color')==='blue')
    await filters(true,'blue')
    assert.deepEqual(await conditions(),{query:'会議',color:true})
    await activate(target)
    await card(existing).waitForDisplayed();await filters(search,color?(matching?'none':'blue'):false)
    const before=await conditions()
    assert.deepEqual(before,{query:search?'会議':'',color})
    if(entry==='plus'){await $('.psn-add').waitForClickable();await $('.psn-add').click()}
    else {
     // Use the actual assigned hotkey in the target window, rather than
     // the WDIO command service's shared-window dispatch.
     if(!search&&!color)await card(existing).$('.psn-preview').click()
     // Closing a host popup can transfer native focus; explicitly verify the
     // window again immediately before sending the real assigned shortcut.
     await activate(target)
     await browser.keys(['Control','Alt','Shift','m'])
    }
    try{
     await browser.waitUntil(async()=>await exists(created) && await card(created).isDisplayed() &&
       await card(created).$('.psn-body').isExisting() && await card(created).$('.psn-body').isFocused(),
       {timeoutMsg:'New note must be visible and body focused: '+folder})
    }catch(error){
     console.log('UX052 focus diagnostics',folder,await browser.executeObsidian(({plugins})=>
       [...plugins.phoenixStickyNotes.views].map(v=>({main:v.contentEl.win===window,active:v.contentEl.win===activeWindow,
         hasFocus:v.contentEl.ownerDocument.hasFocus(),shown:v.contentEl.isShown(),
         focused:v.contentEl.ownerDocument.activeElement?.className,editing:v.contentEl.querySelector('.psn-body')?.closest('.psn-card')?.getAttribute('data-path')}))))
     throw error
    }
    const shouldClear=(search||color)&&!matching
    assert.deepEqual(await conditions(),shouldClear?{query:'',color:false}:before)
    assert.equal(await $('.psn-filter-message').isDisplayed(),shouldClear)
    if(shouldClear){
     assert.match(await $('.psn-filter-message').getText(),/Filters were cleared|新しい付箋を表示するため/)
    }
    assert.equal(await read(created),'')
    await browser.keys('電話番号')
    assert.equal(await card(created).$('.psn-body').getValue(),'電話番号')
    await browser.waitUntil(async()=>await read(created)==='電話番号')
    const actual=await browser.executeObsidian(({app},folder)=>app.vault.getMarkdownFiles().filter(f=>f.path.startsWith(folder+'/')).map(f=>f.path).sort(),folder)
    assert.deepEqual(actual,[created,existing].sort());assert.equal(await read(existing),previous)
    if(search&&color&&!matching&&entry==='plus')await screenshot('UX052-create-'+scope)
    await activate(other)
    assert.deepEqual(await conditions(),{query:'会議',color:true})
   }
  }
 }finally{
  await activate(detached);await closeOther()
  await configure({searchEnabled:false,filterEnabled:false,quickMemoEnabled:false})
 }
})

it('UX052 creation refuses both entry points while either visible list holds a conflicted draft',async()=>{
 const folder='UX052 Conflict Creation',path=folder+'/Conflict.md',command=manifest.id+':quick-memo'
 await browser.executeObsidian(async({app},folder,path)=>{await app.vault.createFolder(folder);await app.vault.create(path,'base')},folder,path)
 await configure({folders:[folder],folder,quickMemoEnabled:true,mode:false,template:'Blocked',delay:60000,searchEnabled:false,filterEnabled:false})
 await card(path).waitForDisplayed()
 const detached=await detach()
 await browser.switchToWindow(main)
 await browser.execute(()=>(window as unknown as TestWindow).require('electron').remote.getCurrentWindow().focus())
 await card(path).click();await $('.psn-body').setValue('自分の下書き')
 await browser.executeObsidian(async({app},path)=>{await app.vault.modify(app.vault.getFileByPath(path)!,'external')},path)
 await $('.psn-body').click();await browser.keys(['Control','s']);await $('.psn-other').waitForDisplayed()
 await browser.switchToWindow(detached)
 await browser.execute(()=>(window as unknown as TestWindow).require('electron').remote.getCurrentWindow().focus())
 await $('.psn-add').click();await browser.executeObsidianCommand(command)
 await browser.waitUntil(()=>browser.executeObsidian(({plugins})=>!(plugins.phoenixStickyNotes as unknown as {creationBusy:boolean}).creationBusy))
 assert.equal(await exists(folder+'/Blocked.md'),false)
 await browser.switchToWindow(main)
 assert.equal(await $('.psn-body').getValue(),'自分の下書き');assert.equal(await read(path),'external')
 await discardDraft();await $('.psn-body').waitForExist({reverse:true})
 await browser.switchToWindow(detached);await closeOther()
 await configure({quickMemoEnabled:false})
})


it('UX052 conflict compares both accessible bodies, keeps drafts on Escape and Cancel and never overwrites a new external edit',async()=>{
 const folder='UX052 Conflict Review',path=folder+'/Draft.md'
 const yaml='---\ncustom: "keep" # comment\n---\n'
 const original=yaml+'base',first=yaml+'external one',second=yaml+'external two',mine='自分の下書き'
 await browser.executeObsidian(async({app},folder,path,body)=>{await app.vault.createFolder(folder);await app.vault.create(path,body)},folder,path,original)
 await configure({folders:[folder],folder,mode:false,delay:60000,searchEnabled:false,filterEnabled:false,colorMode:'off'})
 await card(path).waitForDisplayed()
 await browser.execute(()=>{const root=document.querySelector<HTMLElement>('.psn')!;root.style.width='300px';root.style.maxWidth='300px'})
 try{
  await card(path).click();await $('.psn-body').setValue(mine)
  await browser.executeObsidian(async({app},path,body)=>{await app.vault.modify(app.vault.getFileByPath(path)!,body)},path,first)
  await $('.psn-body').click();await browser.keys(['Control','s'])
  await $('.psn-other').waitForDisplayed()
  assert.match(await $('.psn-draft-context').getText(),/Saving stopped|保存を停止しました/)
  assert.match((await $('.psn-body').getAttribute('aria-label'))??'',/Your draft|自分の下書き/)
  assert.match((await $('.psn-other').getAttribute('aria-label'))??'',/Current file|現在のファイル/)
  assert.equal(await $('.psn-body').getValue(),mine);assert.equal(await $('.psn-other').getValue(),'external one')
  assert.equal(await browser.execute(()=>document.querySelector<HTMLTextAreaElement>('.psn-other')!.readOnly),true)
  await $('.psn-body').click()
  const visited:string[]=[]
  for(let i=0;i<4;i++){
   await browser.keys('Tab')
   visited.push(await browser.execute(()=>document.activeElement?.className.toString()??''))
  }
  for(const sel of ['psn-other','psn-keep','psn-merge','psn-use-file'])assert.ok(visited.some(c=>c.includes(sel)),JSON.stringify(visited))
  await screenshot('UX052-conflict-narrow')
  await $('.psn-use-file').click();await $('.psn-discard-dialog').waitForDisplayed()
  assert.ok(await $('.psn-discard-cancel').isFocused())
  assert.match(await $('.psn-discard-dialog').getText(),/file contents will not change|ファイルの内容は変わりません/)
  await screenshot('UX052-discard-confirm')
  await browser.keys('Escape');await $('.psn-discard-dialog').waitForExist({reverse:true})
  assert.equal(await $('.psn-body').getValue(),mine);assert.equal(await read(path),first)
  await $('.psn-use-file').click();await $('.psn-discard-cancel').click()
  await $('.psn-discard-dialog').waitForExist({reverse:true})
  assert.equal(await $('.psn-body').getValue(),mine);assert.equal(await read(path),first)
  await browser.executeObsidian(async({app},path,body)=>{await app.vault.modify(app.vault.getFileByPath(path)!,body)},path,second)
  await $('.psn-merge').click()
  await browser.waitUntil(async()=>await $('.psn-other').getValue()==='external two')
  assert.equal(await read(path),second);assert.equal(await $('.psn-body').getValue(),mine)
  await discardDraft()
  await $('.psn-body').waitForExist({reverse:true})
  assert.equal(await read(path),second)
  assert.equal(await browser.executeObsidian(({app,plugins},path)=>!!plugins.phoenixStickyNotes.drafts.get(app.vault.getFileByPath(path)!),path),false)
 }finally{
  await browser.execute(()=>{const root=document.querySelector<HTMLElement>('.psn');root?.style.removeProperty('width');root?.style.removeProperty('max-width')})
 }
})


it('UX052 no-results clear is distinct from an empty location and the two pin controls are independently labeled',async()=>{
 const folder='UX052 Controls',empty='UX052 Empty',a=folder+'/会議.md',b=folder+'/作業.md'
 await browser.executeObsidian(async({app},folder,empty,a,b)=>{
  await app.vault.createFolder(folder);await app.vault.createFolder(empty)
  await app.vault.create(a,'---\ncolor: blue\n---\n会議')
  await app.vault.create(b,'---\ncolor: red\n---\n作業')
 },folder,empty,a,b)
 await configure({folders:[folder,empty],folder,mode:false,searchEnabled:true,filterEnabled:true,colorEnabled:true,colorMode:'off',
  pinEnabled:true,pinned:true,notePins:[a],promotionEnabled:true})
 await card(a).waitForDisplayed();await $('.psn-search-toggle').click();await $('.psn-search').setValue('該当なし')
 await $('.psn-filters').click();await $('.psn-filter[data-value="red"]').click();await $('.psn-filter[data-value="blue"]').click();await browser.keys('Escape')
 assert.match(await $('.psn-empty').getText(),/該当なし/)
 assert.match(await $('.psn-empty').getText(),/2色|2 selected colors/)
 await screenshot('UX052-no-matches')
 await $('.psn-clear-filters').click()
 await card(a).waitForDisplayed();await card(b).waitForDisplayed()
 assert.equal(await $('.psn-search').getValue(),'')
 assert.equal(await $('.psn-filters').getAttribute('class').then(s=>s?.includes('psn-filter-active')),false)
 await configure({folder:empty})
 await $('.psn-empty').waitForDisplayed()
 assert.match(await $('.psn-empty').getText(),/No notes here yet|まだ付箋がありません/)
 await $('.psn-search-toggle').click();await $('.psn-search').setValue('該当なし')
 assert.equal(await $('.psn-clear-filters').isExisting(),false)
 await configure({folder})
 await card(a).waitForDisplayed()
 await openPromotion(a)
 assert.match(await prom().getText(),/will not appear in the archived notes list|アーカイブ一覧には残りません/)
 await $('.psn-promotion-cancel').click();await prom().waitForExist({reverse:true})
 await detach()
 assert.match((await $('.psn-pin').getAttribute('aria-label'))??'',/Keep detached window on top|別窓を常に手前に表示/)
 assert.match((await card(a).$('.psn-note-pin').getAttribute('aria-label'))??'',/Unpin from top of list|一覧の先頭固定を解除/)
 assert.equal(await $('.psn-pin svg.lucide-app-window').isExisting(),true)
 await screenshot('UX052-distinct-pins')
 await $('.psn-pin').click()
 await browser.waitUntil(async()=>!(await savedOptions()).pinned)
 assert.equal((await savedOptions()).notePins.includes(a),true)
 await card(a).$('.psn-note-pin').click()
 await browser.waitUntil(async()=>!(await savedOptions()).notePins.includes(a))
 assert.equal((await savedOptions()).pinned,false)
 await $('.psn-list-menu').click()
 const labels=await $$('.menu-item').map(item=>item.getText())
 assert.ok(labels.some(text=>/stop automatic revival|自動再表示を停止/.test(text)))
 await browser.keys('Escape');await closeOther()
 await configure({searchEnabled:false,filterEnabled:false,pinEnabled:false,promotionEnabled:false})
})

it('UX052 archive Undo restores the same file, refuses collision/location change and leaves the ordinary restore list',async()=>{
 const folder='UX052 Undo',other='UX052 Undo Other',archive='UX052 Stored',path=folder+'/Keep.md',moved=archive+'/Keep.md'
 const content='---\ncustom: keep # comment\n---\n同じファイル'
 await browser.executeObsidian(async({app},folder,other,archive,path,content)=>{
  await app.vault.createFolder(folder);await app.vault.createFolder(other);await app.vault.createFolder(archive);await app.vault.create(path,content)
 },folder,other,archive,path,content)
 await configure({folders:[folder,other],folder,mode:false,archiveEnabled:true,archiveFolders:{[folder]:archive},colorEnabled:true,colorMode:'off'})
 const archiveIt=async()=>{
  await card(path).waitForDisplayed();await card(path).$('.psn-archive').waitForClickable();await card(path).$('.psn-archive').click()
  await browser.waitUntil(async()=>await exists(moved)&&!await exists(path))
  await $('.psn-archive-undo').waitForClickable()
  assert.equal(await read(moved),content)
 }
 await archiveIt();await screenshot('UX052-archive-undo')
 await $('.psn-archive-undo').click()
 await browser.waitUntil(async()=>await exists(path)&&!await exists(moved))
 assert.equal(await read(path),content)
 await archiveIt()
 await browser.executeObsidian(async({app},path)=>{await app.vault.create(path,'collision')},path)
 await $('.psn-archive-undo').click()
 await notice(/A file already exists|同名ファイル/)
 assert.equal(await read(path),'collision');assert.equal(await read(moved),content)
 await browser.executeObsidian(async({app},path,folder)=>{await app.fileManager.renameFile(app.vault.getFileByPath(path)!,folder+'/Collision.md')},path,folder)
 await $('.psn-open-archive').click();await $('.psn-archive-modal').waitForDisplayed();await $('.psn-restore').click()
 await browser.waitUntil(async()=>await exists(path)&&!await exists(moved))
 await browser.keys('Escape')
 await archiveIt()
 await configure({folder:other})
 await $('.psn-archive-undo').click()
 await notice(/save location or archive setting changed|保存先やアーカイブ設定が変わりました/)
 assert.equal(await exists(path),false);assert.equal(await read(moved),content)
 await configure({folder})
 await $('.psn-open-archive').click();await $('.psn-archive-modal').waitForDisplayed();await $('.psn-restore').click()
 await browser.waitUntil(async()=>await exists(path)&&!await exists(moved))
 assert.equal(await read(path),content)
 await browser.keys('Escape')
 await configure({archiveEnabled:false})
})


it('UX052 restores previous filters only after saving and ending the new editor',async()=>{
 const folder='UX052 Restore Filters',other='UX052 Restore Other',old=folder+'/会議.md'
 await browser.executeObsidian(async({app},folder,other,old)=>{
  await app.vault.createFolder(folder);await app.vault.createFolder(other);await app.vault.create(old,'---\ncolor: blue\n---\n会議')
 },folder,other,old)
 await configure({folders:[folder,other],folder,mode:false,searchEnabled:true,filterEnabled:true,colorEnabled:true,colorMode:'off',delay:100,template:'Phone'})
 const filters=async()=>{
  if(!await $('.psn-search').isDisplayed())await $('.psn-search-toggle').click()
  await $('.psn-search').setValue('会議');await $('.psn-filters').click();await $('.psn-filter[data-value="blue"]').click();await browser.keys('Escape')
 }
 const addNew=async(name:string)=>{
  await configure({template:name});await $('.psn-add').click()
  const file=folder+'/'+name+'.md'
  await card(file).$('.psn-body').waitForDisplayed();assert.ok(await card(file).$('.psn-body').isFocused())
  assert.equal(await $('.psn-restore-filters').isEnabled(),false)
  return file
 }
 await card(old).waitForDisplayed();await filters()
 const first=await addNew('Phone')
 await browser.keys('電話番号')
 await browser.waitUntil(async()=>await read(first)==='電話番号')
 assert.equal(await $('.psn-restore-filters').isEnabled(),false)
 await screenshot('UX052-restore-disabled')
 await browser.keys('Escape')
 await card(first).$('.psn-body').waitForExist({reverse:true})
 await $('.psn-restore-filters').waitForEnabled()
 assert.ok(await card(first).isDisplayed());assert.equal(await $('.psn-search').getValue(),'')
 await screenshot('UX052-restore-ready')
 await $('.psn-restore-filters').click()
 await card(old).waitForDisplayed();assert.equal(await card(first).isDisplayed(),false)
 assert.equal(await $('.psn-search').getValue(),'会議');assert.ok((await $('.psn-filters').getAttribute('class'))?.includes('psn-filter-active'))
 assert.equal(await read(first),'電話番号')
 const failed=await addNew('Failed')
 await failWrites(failed)
 await $('.psn-body').setValue('保存できない下書き')
 await $('.psn-state').waitForDisplayed()
 assert.equal(await $('.psn-restore-filters').isEnabled(),false)
 assert.equal(await read(failed),'')
 await $('.psn-retry').click()
 await browser.waitUntil(async()=>await read(failed)==='保存できない下書き')
 if(await $('.psn-body').isExisting()){await $('.psn-body').click();await browser.keys('Escape')}
 await $('.psn-restore-filters').waitForEnabled()
 // User edits conditions again: the old recovery is no longer valid.
 await $('.psn-search').setValue('保存')
 await $('.psn-restore-filters').waitForExist({reverse:true})
 await $('.psn-search').setValue('会議')
 const relocated=await addNew('Relocated')
 await browser.keys('保存先')
 await browser.keys('Escape');await $('.psn-restore-filters').waitForEnabled()
 await configure({folder:other})
 await $('.psn-restore-filters').waitForExist({reverse:true})
 await configure({folder})
 assert.equal(await $('.psn-restore-filters').isExisting(),false)
 assert.equal(await read(relocated),'保存先')
 await configure({searchEnabled:false,filterEnabled:false})
})


it('UX052 card action order, directional overflow and keyboard visibility follow the specification',async()=>{
 const folder='UX052 Action Order',path=folder+'/長いタイトルの一覧カード.md'
 await browser.executeObsidian(async({app},folder,path)=>{await app.vault.createFolder(folder);await app.vault.create(path,'本文')},folder,path)
 await configure({folder,mode:false,colorEnabled:true,searchEnabled:true,filterEnabled:true,sortEnabled:true,archiveEnabled:true,promotionEnabled:true,bodyCopy:true,pinEnabled:true})
 await card(path).waitForDisplayed()
 const order=['palette','external-link','book-open','copy','note-pin','archive','promote','trash-2']
 const actual=()=>browser.execute(path=>[...document.querySelectorAll<HTMLElement>('.psn-card[data-path="'+path+'"] .psn-actions button')].map(b=>[...b.classList].find(c=>c.startsWith('psn-'))?.slice(4)),path)
 assert.deepEqual(await actual(),order)
 await browser.execute(path=>{
  const root=document.querySelector<HTMLElement>('.view-content.psn')!
  root.style.width='235px';root.style.maxWidth='none';root.style.boxSizing='border-box'
  root.querySelector<HTMLElement>('.psn-card[data-path="'+path+'"]')!.focus()
 },path)
 await browser.waitUntil(()=>browser.execute(()=>document.querySelector('.psn-card-head')!.classList.contains('psn-overflow-right')))
 assert.ok(!(await card(path).$('.psn-card-head').getAttribute('class'))?.includes('psn-overflow-left'))
 await screenshot('UX052-action-order-narrow')
 for(const key of order){
  await browser.keys('Tab')
  const focus=await browser.execute(path=>{
   const head=document.querySelector<HTMLElement>('.psn-card[data-path="'+path+'"] .psn-card-head')!
   const button=document.activeElement as HTMLElement,r=button.getBoundingClientRect(),h=head.getBoundingClientRect()
   return {key:[...button.classList].find(c=>c.startsWith('psn-'))?.slice(4),visible:r.left>=h.left-1&&r.right<=h.right+1}
  },path)
  assert.deepEqual(focus,{key,visible:true})
 }
 const last=await browser.execute(()=>{
  const head=document.querySelector<HTMLElement>('.psn-card-head')!,del=document.activeElement as HTMLElement
  const probe=document.createElement('span');probe.style.color='var(--text-error)';head.append(probe)
  const colors={warning:getComputedStyle(probe).color,focused:getComputedStyle(del).color,
   left:head.classList.contains('psn-overflow-left'),right:head.classList.contains('psn-overflow-right')}
  probe.remove();return colors
 })
 assert.equal(last.left,true);assert.equal(last.right,false);assert.equal(last.focused,last.warning)
 await screenshot('UX052-action-order-last')
 await browser.execute(()=>{
  const root=document.querySelector<HTMLElement>('.view-content.psn')!;root.style.width='900px'
  root.querySelector<HTMLElement>('.psn-card')!.focus()
 })
 await browser.waitUntil(()=>browser.execute(()=>!document.querySelector('.psn-card-head')!.matches('.psn-overflow-left,.psn-overflow-right')))
 const normal=await browser.execute(()=>getComputedStyle(document.querySelector('.psn-trash-2')!).color)
 assert.notEqual(normal,last.warning)
 await browser.execute(()=>{const root=document.querySelector<HTMLElement>('.view-content.psn')!;root.style.removeProperty('width');root.style.removeProperty('max-width');root.style.removeProperty('box-sizing')})
 await detach();await card(path).waitForDisplayed()
 assert.deepEqual(await actual(),order)
 const wide=await browser.execute(()=>({rows:new Set([...document.querySelectorAll<HTMLElement>('.psn-actions button')].map(b=>b.getBoundingClientRect().top)).size,
  gap:getComputedStyle(document.querySelector('.psn-actions')!).gap,
  overflow:document.querySelector('.psn-card-head')!.matches('.psn-overflow-left,.psn-overflow-right')}))
 assert.deepEqual(wide,{rows:1,gap:'2px',overflow:false})
 await screenshot('UX052-action-order-detached')
 await closeOther();await configure({archiveEnabled:false,promotionEnabled:false,bodyCopy:false,pinEnabled:false,filterEnabled:false,sortEnabled:false,searchEnabled:false})
})


it('UX052 simulated unavailable popouts preserve desktop settings and allow sidebar-only workflow',async()=>{
 const folder='UX052 Capability',path=folder+'/Anchor.md',dataPath='.obsidian/plugins/'+manifest.id+'/data.json'
 const bounds={x:91,y:137,width:431,height:557}
 await browser.executeObsidian(async({app},folder,path)=>{await app.vault.createFolder(folder);await app.vault.create(path,'anchor')},folder,path)
 await configure({folder,mode:true,min:1,max:1,sidebar:true,startup:true,width:431,height:557,popupWidth:540,popupHeight:510,pinned:false,popupPinned:false,
  pinEnabled:true,bodyCopy:true,quickMemoEnabled:true,template:'Only sidebar',delay:100})
 const saved=async()=>JSON.parse(await read(dataPath)) as {options:Options,bounds:Bounds,sleeping:boolean}
 const prior=await saved()
 const simulate=async(sleeping:boolean)=>{
  await browser.executeObsidian(async({app},id,dataPath,bounds,sleeping)=>{
   const manager=(app as typeof app & {plugins:Manager}).plugins
   await manager.disablePlugin(id)
   const state=window as Window & {__psnPopout?:typeof app.workspace.openPopoutLeaf}
   state.__psnPopout??=app.workspace.openPopoutLeaf.bind(app.workspace)
   ;(app.workspace as unknown as {openPopoutLeaf:undefined}).openPopoutLeaf=undefined
   const data=JSON.parse(await app.vault.adapter.read(dataPath)) as {options:Options,bounds?:Bounds,sleeping?:boolean}
   await app.vault.adapter.write(dataPath,JSON.stringify({...data,bounds,sleeping}))
   await manager.enablePlugin(id)
  },manifest.id,dataPath,bounds,sleeping)
  await $('.psn-ribbon').waitForDisplayed();await card(path).waitForDisplayed()
 }
 try{
  for(const sleeping of [false,true]){
   await simulate(sleeping)
   assert.equal(await browser.executeObsidian(({plugins})=>plugins.phoenixStickyNotes.desktopAvailable),false)
   assert.equal(await $('.psn-detach').isExisting(),false)
   assert.equal(await card(path).$('.psn-external-link').isExisting(),false)
   assert.equal(await card(path).$('.psn-note-pin').isDisplayed(),true)
   const commandStates=await browser.executeObsidian(({app},id)=>{
    const commands=(app as typeof app & {commands:{commands:Record<string,{checkCallback?:(checking:boolean)=>boolean}>}}).commands.commands
    return [commands[id+':detach']?.checkCallback?.(true),commands[id+':sleep-forever']?.checkCallback?.(true)]
   },manifest.id)
   assert.deepEqual(commandStates,[false,false])
   await browser.executeObsidian(async({plugins})=>{
    const plugin=plugins.phoenixStickyNotes
    await plugin.detach();await plugin.sleepForever()
   })
   await stable(1,1600)
   assert.equal((await saved()).sleeping,sleeping)
   assert.deepEqual((await saved()).bounds,bounds)
   const settings=await browser.executeObsidian(({plugins})=>{
    const plugin=plugins.phoenixStickyNotes as unknown as {preferences:{getSettingDefinitions():{items:{id:string}[]}[]}}
    return plugin.preferences.getSettingDefinitions().flatMap(s=>s.items.map(i=>i.id))
   })
   assert.ok(settings.includes('pin-enabled')&&settings.includes('sidebar'))
   for(const key of ['mode','wait-range','startup','pinned','popupPinned','width','height','popupWidth','popupHeight'])assert.ok(!settings.includes(key),key)
   await configure({preview:sleeping?5:4})
   const after=await saved()
   assert.deepEqual(after.bounds,bounds);assert.equal(after.sleeping,sleeping)
   for(const key of ['mode','min','max','startup','width','height','popupWidth','popupHeight','pinned','popupPinned'] as const)assert.equal(after.options[key],prior.options[key],key)
  }
  await card(path).$('.psn-note-pin').click()
  await browser.waitUntil(async()=>(await savedOptions()).notePins.includes(path))
  await $('.psn-add').click()
  const created=folder+'/Only sidebar.md'
  await card(created).$('.psn-body').waitForDisplayed();await browser.keys('日本語メモ');await browser.keys('Escape')
  await browser.waitUntil(async()=>await read(created)==='日本語メモ')
  await screenshot('UX052-sidebar-without-popouts')
 }finally{
  await browser.executeObsidian(async({app},id,dataPath)=>{
   const manager=(app as typeof app & {plugins:Manager}).plugins
   await manager.disablePlugin(id)
   const state=window as Window & {__psnPopout?:typeof app.workspace.openPopoutLeaf}
   if(state.__psnPopout)app.workspace.openPopoutLeaf=state.__psnPopout
   delete state.__psnPopout
   const data=JSON.parse(await app.vault.adapter.read(dataPath)) as {options:Options,bounds?:Bounds,sleeping?:boolean}
   await app.vault.adapter.write(dataPath,JSON.stringify({...data,sleeping:false,options:{...data.options,startup:false,mode:false}}))
   await manager.enablePlugin(id)
  },manifest.id,dataPath)
  await $('.psn-detach').waitForDisplayed()
 }
})


it('UX052 real light and dark layout at 125% zoom and IME composition-key guards',async()=>{
 const folder='UX052 Accessibility',path=folder+'/日本語入力.md'
 await browser.executeObsidian(async({app},folder,path)=>{await app.vault.createFolder(folder);await app.vault.create(path,'元の本文')},folder,path)
 await configure({folder,mode:false,searchEnabled:true,filterEnabled:true,colorEnabled:true,bodyCopy:true,pinEnabled:true,archiveEnabled:true,promotionEnabled:true,delay:60000})
 await card(path).waitForDisplayed()
 const zoom=(factor?:number)=>browser.execute(factor=>{
  const native=(window as unknown as TestWindow).require('electron').remote.getCurrentWindow() as unknown as
   {webContents:{getZoomFactor():number,setZoomFactor(factor:number):void}}
  const before=native.webContents.getZoomFactor()
  if(typeof factor==='number')native.webContents.setZoomFactor(factor)
  return before
 },factor)
 const previousZoom=await zoom(1.25),dark=await $('body.theme-dark').isExisting()
 try{
  await browser.waitUntil(async()=>Math.abs(await zoom()-1.25)<.01)
  const geometry=()=>browser.execute(()=>{
   const card=document.querySelector<HTMLElement>('.psn-card')!,head=card.querySelector<HTMLElement>('.psn-card-head')!
   return {oneRow:new Set([...head.querySelectorAll<HTMLElement>('.psn-actions button')].map(b=>b.getBoundingClientRect().top)).size===1,
    textVisible:card.getBoundingClientRect().width>0,actions:head.querySelectorAll('.psn-actions button').length}
  })
  const colors=new Set<string>()
  for(const theme of [dark?'dark':'light',dark?'light':'dark']){
   if(!await $('body.theme-'+theme).isExisting())await browser.executeObsidianCommand('theme:toggle-light-dark')
   await $('body.theme-'+theme).waitForExist()
   assert.deepEqual(await geometry(),{oneRow:true,textVisible:true,actions:8})
   colors.add(await browser.execute(()=>getComputedStyle(document.querySelector('.psn-card')!).backgroundColor))
   await screenshot('UX052-zoom-'+theme)
  }
  assert.equal(colors.size,2)
  await card(path).$('.psn-preview').click()
  await $('.psn-title').waitForDisplayed()
  await $('.psn-title').click()
  await browser.execute(()=>{
   const input=document.querySelector<HTMLInputElement>('.psn-title')!
   input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'にほんご'}))
   input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,isComposing:true}))
  })
  assert.ok(await $('.psn-title').isFocused());assert.ok(await $('.psn-body').isDisplayed())
  await browser.execute(()=>document.querySelector('.psn-title')!.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'日本語'})))
  await browser.keys('Enter')
  assert.ok(await $('.psn-body').isFocused())
  await browser.keys('変換中')
  const draft=await $('.psn-body').getValue()
  await $('.psn-body').click();assert.ok(await $('.psn-body').isFocused())
  await browser.execute(()=>{
   const area=document.querySelector<HTMLTextAreaElement>('.psn-body')!
   area.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'へんかん'}))
   area.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,isComposing:true}))
  })
  assert.equal(await $('.psn-body').getValue(),draft);assert.ok(await $('.psn-body').isFocused())
  assert.equal(await read(path),'元の本文')
  await browser.execute(()=>document.querySelector('.psn-body')!.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'変換'})))
  await browser.keys('Escape')
  await $('.psn-body').waitForExist({reverse:true})
  await browser.waitUntil(async()=>await read(path)===draft)
 }finally{
  await zoom(previousZoom)
  if(await $('body.theme-dark').isExisting()!==dark)await browser.executeObsidianCommand('theme:toggle-light-dark')
  await configure({searchEnabled:false,filterEnabled:false,bodyCopy:false,pinEnabled:false,archiveEnabled:false,promotionEnabled:false,delay:100})
 }
})
