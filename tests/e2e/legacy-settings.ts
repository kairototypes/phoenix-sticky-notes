import { browser, $ } from '@wdio/globals'
import assert from 'node:assert/strict'
import manifest from '../../manifest.json'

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
  const colorMode = $('.psn-color-mode select')
  assert.equal(await colorMode.getValue(), 'off')
  await colorMode.selectByAttribute('value','suggest')
  await $('.psn-color-enabled .checkbox-container').click()
  await browser.waitUntil(async () => !await colorMode.isEnabled())
  assert.equal(await colorMode.getValue(), 'suggest')
  await $('.psn-color-enabled .checkbox-container').click()
  await browser.waitUntil(async () => await colorMode.isEnabled())
  assert.equal(await colorMode.getValue(), 'suggest')
  await colorMode.selectByAttribute('value','off')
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
