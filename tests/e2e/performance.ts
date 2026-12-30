import { browser } from '@wdio/globals'

export async function measureList(size: number) {
  const folder = `Bench${size}`
  await browser.executeObsidian(async ({app,plugins}, folder, size) => {
    const v = app.vault
    await v.createFolder(folder)
    for (let i = 0; i < size; i += 25) {
      await Promise.all(Array.from({length:25}, (_,j) => v.create(`${folder}/${i+j}.md`, 'initial')))
    }
    const folders = plugins.phoenixStickyNotes.options.folders
    await plugins.phoenixStickyNotes.configure({
      folders:folders.includes(folder) ? folders : [...folders, folder],
      folder
    })
  }, folder, size)
  await browser.waitUntil(() => browser.executeObsidian(({plugins}, size) => {
    const views = [...plugins.phoenixStickyNotes.views]
    return views.length === 2 && views.every(v => v.contentEl.querySelectorAll('.psn-card').length === size)
  }, size), {timeout:30000})
  return browser.executeObsidian(async ({app,plugins}, folder, size) => {
    const v = app.vault
    const lists = [...plugins.phoenixStickyNotes.views].map(view => view.contentEl.querySelector('.psn-list')!)
    const target = v.getFileByPath(folder + '/0.md')!
    const original = v.cachedRead.bind(v)
    let reads = 0
    v.cachedRead = function(file) {
      if (file.parent?.path === folder) reads++
      return original(file)
    }
    const changed = new Set<Element>()
    let rendered = 0
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of [record.target, ...record.addedNodes, ...record.removedNodes]) {
          const el = node.nodeType === 1 ? node as Element : node.parentElement
          const card = el?.closest('.psn-card')
          if (card) changed.add(card)
        }
      }
      if (!rendered && lists.every(list => list.querySelector(`[data-path="${target.path}"] .psn-preview`)?.textContent === 'updated')) {
        rendered = performance.now()
      }
    })
    for (const list of lists) observer.observe(list, {childList:true, characterData:true, subtree:true})
    try {
      await v.modify(v.getFileByPath('Sub/Hidden.md')!, 'unrelated ' + size)
      await new Promise(resolve => setTimeout(resolve, 500))
      const other = {reads,cards:changed.size}
      reads = 0
      changed.clear()
      const start = performance.now()
      await v.modify(target, 'updated')
      while (!rendered && performance.now() - start < 10000) await new Promise(resolve => setTimeout(resolve,10))
      if (!rendered) throw Error('Both previews did not update')
      await new Promise(resolve => setTimeout(resolve,150))
      return {size, other, update:{reads,cards:changed.size,ms:Math.round((rendered-start)*10)/10}}
    } finally {
      observer.disconnect()
      v.cachedRead = original
    }
  }, folder, size)
}
