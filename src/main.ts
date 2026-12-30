import { FileSystemAdapter, Notice, Plugin, TFile, WorkspaceLeaf } from 'obsidian'
import { newId, Orphan, parseBackup, rescuePath, serializeBackup } from './backup'
import { checkedBody, Drafts } from './logic'
import { pickFarewell } from './farewell'
import { NoteList } from './list'
import { NotesView, viewType } from './notes'
import { RescueModal } from './rescue'
import { Bounds, Revival, validRange, visibleBounds } from './revival'
import { defaults, languageIsJapanese, Options, Preferences, tr } from './settings'
import { uniqueFolders } from './locations'

interface NativeWindow {
  getBounds(): Bounds
  setBounds(bounds: Bounds): void
  setMinimumSize(width: number, height: number): void
  on(event: string, callback: () => void): void
  removeListener(event: string, callback: () => void): void
  setAlwaysOnTop?(value: boolean, level?: 'pop-up-menu'): void
  isAlwaysOnTop(): boolean
  isDestroyed(): boolean
  isMinimized(): boolean
  isMaximized(): boolean
  restore(): void
  focus(): void
}
interface Desktop extends Window {
  require?: (name: 'electron') => { remote?: {
    getCurrentWindow(): NativeWindow
    screen: { getAllDisplays(): { workArea: Bounds }[] }
  }}
}
function remote(win: Desktop) {
  return win.require?.('electron').remote
}
function fit(box: Bounds) {
  const screens = remote(window)?.screen?.getAllDisplays().map(display => display.workArea)
  return visibleBounds(box, screens?.length ? screens : [{
    x:0, y:0, width:screen.availWidth, height:screen.availHeight
  }])
}
function pin(win: Window, value: boolean) {
  try {
    const native = remote(win)?.getCurrentWindow()
    if (!native?.setAlwaysOnTop) return false
    if (value) native.setAlwaysOnTop(true, 'pop-up-menu')
    else native.setAlwaysOnTop(false)
    return native.isAlwaysOnTop() === value
  } catch (error) {
    console.warn('Phoenix: always on top unavailable', error)
    return false
  }
}

export default class Phoenix extends Plugin {
  options = { ...defaults }
  views = new Set<NotesView>()
  canPin = false
  private bounds?: Bounds
  private list?: Window
  private opening?: Promise<void>
  private popouts = new Map<Window, WorkspaceLeaf>()
  private checkClosed?: number
  private stopMonitoring?: () => void
  private stopped = false
  private saving = Promise.resolve()
  private locationQueue: Promise<unknown> = Promise.resolve()
  private farewell?: HTMLElement
  private farewellTimer?: number
  private clearEffect?: () => void
  private preferences!: Preferences
  index!: NoteList
  orphans: Orphan[] = []
  private recoveryKey = ''
  private lastBackup: string | null = null
  private storageFailed = false
  private backupReady = false
  private pendingInvalid: string[] = []
  // Its button calls this instance, so it must not outlive an unload.
  private rescueNotice?: Notice
  private revival = new Revival(() => {
    if (this.options.mode && !this.list && !this.opening) void this.detach(true)
  })
  report = (error: unknown) => {
    console.error('Phoenix Sticky Notes', error)
    new Notice('Phoenix: ' + String(error))
  }
  drafts = new Drafts<TFile>(async (file, body, base) => {
    const vault = this.app.vault
    if (vault.getFileByPath(file.path) !== file) throw Error(tr('Note unavailable: ', 'ノートが見つかりません：') + file.path)
    await vault.process(file, text => checkedBody(text, base, body))
  }, this.report, (file, unmatched) => {
    // Replace the attached draft in one storage write, without deleting its last copy first.
    if (unmatched) this.orphans.push({id:newId(), path:file.path, body:unmatched.body, saved:unmatched.saved})
    this.backup()
    this.views.forEach(view => view.status(file))
  })

  private backup() {
    // Never replace data that could not be read; it may hold the only copy of a draft.
    if (!this.backupReady) return
    const drafts = this.drafts.snapshots().map(({file,body,base}) => ({path:file.path,body,base,saved:this.drafts.get(file)?.saved}))
    try {
      // A re-enabled plugin can already own a newer backup when unload finishes.
      if (this.stopped && window.localStorage.getItem(this.recoveryKey) !== this.lastBackup) return
      // Keep the original key intact until the unreadable parts are safely stored.
      if (this.pendingInvalid.length) {
        this.setAside(this.pendingInvalid)
        this.pendingInvalid = []
        this.storageFailed = false
      }
      const data = serializeBackup(drafts, this.orphans)
      if (data) window.localStorage.setItem(this.recoveryKey, data)
      else window.localStorage.removeItem(this.recoveryKey)
      this.lastBackup = data
      this.storageFailed = false
    } catch (error) {
      if (!this.storageFailed) {
        const message = this.pendingInvalid.length ?
          tr('Unreadable items could not be set aside. Original kept; new backups paused. Copy unsaved text: ',
            '不正なデータを別に保管できません。元の退避を保持し、更新を保留します。未保存の本文をコピーしてください：') :
          tr('Draft backup unavailable: ', '下書きを退避できません：')
        this.report(message + String(error))
      }
      this.storageFailed = true
    }
  }
  private recover() {
    let raw: string | null
    try {
      raw = window.localStorage.getItem(this.recoveryKey)
    } catch (error) {
      this.report(tr('Draft backup unreadable; it is left untouched: ', '退避した下書きを読み込めません。退避データは変更しません：') + String(error))
      return
    }
    const data = parseBackup(raw)
    this.lastBackup = raw
    this.pendingInvalid = data.invalid
    for (const entry of data.drafts) {
      const file = this.app.vault.getFileByPath(entry.path)
      // Only the exact original path is used; a missing note is never guessed from other files.
      if (file && !this.drafts.get(file)) {
        this.drafts.recover(file, entry.body, entry.base, entry.saved)
        this.views.forEach(view => view.status(file))
      } else {
        this.orphans.push({id:newId(), path:entry.path, body:entry.body, saved:entry.saved})
      }
    }
    this.orphans.push(...data.orphans)
    this.backupReady = true
    this.backup()
    if (this.drafts.snapshots().length) {
      new Notice(tr('Phoenix: open the marked cards to recover drafts.', 'Phoenix：下書きのあるカードを開いて復旧してください。'))
    }
    if (this.orphans.length) {
      const message = createFragment()
      message.appendText(tr(`Phoenix: ${this.orphans.length} draft(s) lost their note. `,
        `Phoenix：元のノートが見つからない下書きが${this.orphans.length}件あります。`))
      message.createEl('button', {cls:'psn-rescue-open', text:tr('Review drafts', '下書きを確認')}).onclick = () => this.openRescue()
      this.rescueNotice = new Notice(message, 15000)
    }
  }
  // Unreadable entries stay in local storage for manual inspection instead of being dropped.
  private setAside(items: string[]) {
    const key = this.recoveryKey + ':invalid'
    const kept: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(kept)) throw Error(tr('Invalid quarantine format', '隔離先の形式が不正です'))
    const list = kept.concat(items.map(raw => ({saved:Date.now(), raw}))).slice(-20)
    window.localStorage.setItem(key, JSON.stringify(list))
    this.report(tr(`${items.length} unreadable draft backup item(s) were set aside; other drafts are kept.`,
      `読み込めない退避データ${items.length}件を別に保管しました。ほかの下書きは保持しています。`))
  }
  openRescue() {
    new RescueModal(this).open()
  }
  async rescue(id: string) {
    const orphan = this.orphans.find(item => item.id === id)
    if (!orphan) throw Error(tr('Draft not found', '下書きが見つかりません'))
    const vault = this.app.vault
    const path = rescuePath(orphan.path, this.options.folder, tr('Recovered draft', '復旧した下書き'),
      folder => !folder || !!vault.getFolderByPath(folder), path => !!vault.getAbstractFileByPath(path))
    const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')))
    if (parent && !vault.getFolderByPath(parent)) await vault.createFolder(parent)
    const file = await vault.create(path, orphan.body)
    this.forget(id)
    return file.path
  }
  forget(id: string) {
    const count = this.orphans.length
    this.orphans = this.orphans.filter(item => item.id !== id)
    if (this.orphans.length === count) return
    this.backup()
    this.preferences.refresh()
  }
  async trash(file: TFile) {
    const vault = this.app.vault
    let result: false | { late?: string }
    try {
      result = await this.drafts.remove(file, async () => {
        if (vault.getFileByPath(file.path) !== file) return
        await this.app.fileManager.trashFile(file)
        if (vault.getFileByPath(file.path) === file) throw Error(tr('The note is still in the vault', 'ノートが残っています'))
      })
    } catch (error) {
      throw Error(tr('Could not delete ', '削除できませんでした：') + file.path + ' — ' + String(error), {cause:error})
    }
    if (result && result.late !== undefined) {
      new Notice(tr('Phoenix: text typed during deletion was kept in Draft recovery.',
        'Phoenix：削除中に入力した本文を「下書きの復旧」に保持しました。'))
    }
    return result !== false
  }

  async onload() {
    const raw: unknown = await this.loadData()
    const data = raw && typeof raw === 'object'
      ? raw as { options?: Partial<Options>, bounds?: Bounds }
      : undefined
    const locations = uniqueFolders(data?.options?.folders, data?.options?.folder)
    Object.assign(this.options, data?.options, locations)
    if (data?.options && !data.options.folders) await this.persist()
    this.bounds = data?.bounds
    if (!validRange(this.options.min, this.options.max)) {
      this.report(Error(tr('Invalid wait range; using 30–300 seconds', '待機範囲が不正なため30～300秒を使用します')))
      this.options.min = defaults.min
      this.options.max = defaults.max
    }
    const { workspace, vault } = this.app
    const loadedAfterLayout = workspace.layoutReady
    const scope = vault.adapter instanceof FileSystemAdapter ? vault.adapter.getBasePath() : vault.getName()
    this.recoveryKey = `${this.manifest.id}:drafts:${scope}`
    this.index = new NoteList(vault, file => this.views.forEach(view => view.update(file)),
      () => this.refresh(), this.report)
    this.registerView(viewType, leaf => new NotesView(leaf, this))
    this.preferences = new Preferences(this)
    this.addSettingTab(this.preferences)
    const show = () => {
      if (this.list || this.opening) void this.detach()
      else void this.sidebar().catch(this.report)
    }
    this.addRibbonIcon('flame', 'Phoenix Sticky Notes', show).addClass('psn-ribbon')
    this.addCommand({id:'show', name:tr('Show sticky notes', '付箋一覧を表示'), callback:show})
    this.addCommand({id:'detach', name:tr('Open sticky notes in a separate window', '付箋一覧を別窓で開く'),
      callback:() => { void this.detach() }})
    this.addCommand({id:'recover-drafts', name:tr('Review unmatched drafts', '復旧先不明の下書きを確認'), callback:() => this.openRescue()})
    this.registerEvent(workspace.on('quit', tasks => tasks.add(() => this.stop())))
    this.registerEvent(workspace.on('window-close', (_, win) => this.closed(win)))
    workspace.onLayoutReady(() => {
      if (this.stopped) return
      this.recover()
      this.registerEvent(vault.on('create', file => this.index.change(file)))
      this.registerEvent(vault.on('modify', file => this.index.change(file)))
      this.registerEvent(vault.on('rename', (file, oldPath) => {
        if (file instanceof TFile) this.views.forEach(view => view.renamed(file))
        if (file instanceof TFile ? this.drafts.get(file) : this.drafts.snapshots().length) this.backup()
        this.index.change(file, oldPath)
      }))
      this.registerEvent(vault.on('delete', file => {
        if (file instanceof TFile) {
          // Phoenix settles its own deletion; an external deletion must preserve the latest draft.
          if (!this.drafts.removing(file) && this.drafts.orphan(file)) {
            new Notice(tr(`Phoenix: text from ${file.path} was kept in Draft recovery.`,
              `Phoenix：${file.path}の本文を「下書きの復旧」に保持しました。`))
          }
          this.views.forEach(view => view.discard(file))
        }
        this.index.change(file, undefined, true)
      }))
      void this.restore(loadedAfterLayout).catch(this.report)
    })
  }
  private async restore(loadedAfterLayout: boolean) {
    if (loadedAfterLayout) return
    const leaves = this.app.workspace.getLeavesOfType(viewType)
    let retained = false
    for (const leaf of leaves) {
      if (leaf.getContainer().win === window) {
        if (!this.options.sidebar) leaf.detach()
      } else if (!this.options.startup || retained) leaf.detach()
      else retained = true
    }
    if (this.options.sidebar) await this.sidebar()
    if (this.options.startup) await this.detach()
  }
  opened(leaf: WorkspaceLeaf) {
    if (leaf.getContainer().win === window || this.list || this.opening) return
    this.opening = this.openList(false).catch(this.report).finally(() => { this.opening = undefined })
  }
  private async sidebar() {
    const ws = this.app.workspace
    const existing = ws.getLeavesOfType(viewType).find(l => l.getContainer().win === window)
    const leaf = existing ?? ws.getRightLeaf(true)
    if (!leaf) throw Error(tr('Sidebar unavailable', 'サイドバーを表示できません'))
    if (!existing) await leaf.setViewState({type:viewType, active:true})
    await ws.revealLeaf(leaf)
  }
  private refresh() {
    this.views.forEach(view => { void view.refresh().catch(this.report) })
  }
  private persist() {
    this.saving = this.saving.then(() => this.saveData({ options:this.options, bounds:this.bounds })).catch(this.report)
    return this.saving
  }
  withLocation<T>(action: () => Promise<T>) {
    const work = this.locationQueue.then(action, action)
    this.locationQueue = work.then(() => undefined, () => undefined)
    return work
  }
  configure(change: Partial<Options>) {
    const locationsChanged = change.folder !== undefined || change.folders !== undefined
    if (!locationsChanged) {
      return this.applyConfiguration(change)
    }
    return this.withLocation(async () => {
      const requested = { ...change }
      const location = uniqueFolders(
        requested.folders ?? this.options.folders,
        requested.folder ?? this.options.folder)
      const next = { ...this.options, ...requested, ...location }
      if (!validRange(next.min, next.max)) throw RangeError('Invalid wait range')
      const folderChanged = next.folder !== this.options.folder
      if (folderChanged) {
        for (const view of this.views) {
          if (!await view.finish()) {
            throw Error(tr(
              'Resolve or retain the current draft before changing save locations.',
              '保存先を切り替える前に、現在の下書きを保存または保持してください。'))
          }
        }
      }
      await this.applyConfiguration(requested, location, folderChanged)
    })
  }
  private applyConfiguration(change: Partial<Options>, location?: {folders:string[],folder:string}, folderChanged = false) {
    const next = {...this.options, ...change, ...location}
    if (!validRange(next.min, next.max)) throw RangeError('Invalid wait range')
    Object.assign(this.options, change, location)
    if (!next.mode) this.revival.cancel()
    if (change.pinned !== undefined && this.list) {
      this.canPin = pin(this.list, next.pinned)
      this.views.forEach(view => view.updatePin())
      this.preferences.refresh()
    }
    if (location) {
      this.views.forEach(view => view.updateLocations())
      this.preferences.refresh()
    }
    if (folderChanged) this.refresh()
    if (change.preview !== undefined) this.views.forEach(view => view.setPreview())
    return this.persist()
  }
  async openNote(file: TFile, popup: boolean) {
    const ws = this.app.workspace
    let leaf: WorkspaceLeaf | undefined
    if (popup) {
      leaf = ws.getLeavesOfType('markdown').find(l =>
        l.getContainer().win !== window && !l.getContainer().win.closed && l.getViewState().state?.file === file.path)
      if (!leaf) {
        const { popupWidth:width, popupHeight:height } = this.options
        leaf = ws.openPopoutLeaf({size:{width,height}})
        await leaf.openFile(file)
        this.watchClose(leaf)
        const native = remote(leaf.getContainer().win)?.getCurrentWindow()
        if (native) {
          native.setMinimumSize(240,200)
          native.setBounds(fit({ ...native.getBounds(), width, height }))
        }
      }
    } else {
      leaf = ws.getMostRecentLeaf(ws.rootSplit) ?? ws.createLeafInParent(ws.rootSplit, 0)
    }
    if (leaf.getViewState().state?.file !== file.path) await leaf.openFile(file)
    await ws.revealLeaf(leaf)
    const win = leaf.getContainer().win
    if (popup && win !== window) pin(win, this.options.popupPinned)
    win.focus()
  }
  private watchClose(leaf: WorkspaceLeaf) {
    const win = leaf.getContainer().win
    if (win === window) return
    this.popouts.set(win, leaf)
    if (this.checkClosed !== undefined) return
    // Some desktop builds keep a closed window's leaves in the saved layout.
    this.checkClosed = window.setInterval(() => {
      for (const [popup, item] of this.popouts) {
        if (!popup.closed) continue
        this.popouts.delete(popup)
        this.closed(popup)
        const ws = this.app.workspace
        if ((ws.getLeavesOfType('markdown').includes(item) || ws.getLeavesOfType(viewType).includes(item))
          && item.getContainer().win === popup) item.detach()
      }
      if (!this.popouts.size) {
        window.clearInterval(this.checkClosed)
        this.checkClosed = undefined
      }
    }, 150)
  }
  detach(revived = false) {
    if (this.stopped) return
    if (this.list?.closed) this.closed(this.list)
    this.revival.cancel()
    if (this.opening) return this.opening
    if (this.list && !this.list.closed) {
      const native = remote(this.list)?.getCurrentWindow()
      if (native?.isMinimized()) native.restore()
      this.list.focus()
      native?.focus()
      return
    }
    this.opening = this.openList(revived).catch(this.report).finally(() => { this.opening = undefined })
    return this.opening
  }
  private async openList(revived: boolean) {
    const ws = this.app.workspace
    const { width, height } = this.options
    const box = fit(this.bounds ?? { x:window.screenX + 40, y:window.screenY + 40, width, height })
    const existing = ws.getLeavesOfType(viewType).find(l => l.getContainer().win !== window && !l.getContainer().win.closed)
    const leaf = existing ?? ws.openPopoutLeaf({x:box.x, y:box.y, size:{width:box.width, height:box.height}})
    if (!existing) await leaf.setViewState({type:viewType, active:true})
    await ws.revealLeaf(leaf)
    const win = leaf.getContainer().win
    if (this.stopped || win.closed || win === window) return
    this.list = win
    this.canPin = pin(win, this.options.pinned)
    this.views.forEach(view => view.updatePin())
    const native = remote(win)?.getCurrentWindow()
    if (native) {
      native.setMinimumSize(240,200)
      native.setBounds(box)
    } else {
      win.resizeTo(box.width, box.height)
      win.moveTo(box.x,box.y)
    }
    const record = () => {
      if (win.closed || native?.isDestroyed() || native?.isMinimized() || native?.isMaximized()) return
      const raw = native?.getBounds() ?? { x:win.screenX, y:win.screenY, width:win.outerWidth, height:win.outerHeight }
      const safe = fit(raw)
      if (safe.x !== raw.x || safe.y !== raw.y || safe.width !== raw.width || safe.height !== raw.height) {
        if (native) native.setBounds(safe)
        else win.moveTo(safe.x, safe.y)
      }
      if (JSON.stringify(this.bounds) !== JSON.stringify(safe)) {
        this.bounds = safe
        void this.persist()
      }
    }
    record()
    this.watchClose(leaf)
    const monitor = window.setInterval(record, 1000)
    const events = ['move','resize','close']
    for (const event of events) native?.on(event, record)
    win.addEventListener('resize', record)
    win.addEventListener('beforeunload', record)
    this.stopMonitoring = () => {
      window.clearInterval(monitor)
      win.removeEventListener('resize', record)
      win.removeEventListener('beforeunload', record)
      if (native && !native.isDestroyed()) {
        for (const event of events) native.removeListener(event, record)
      }
      this.stopMonitoring = undefined
    }
    if (revived && leaf.view instanceof NotesView && this.options.flame !== 'off') {
      this.animate(leaf.view.contentEl)
    }
  }
  private closed(win: Window) {
    if (win !== this.list) return
    this.list = undefined
    this.stopMonitoring?.()
    this.clearEffect?.()
    this.views.forEach(view => {
      if (view.contentEl.win === win) view.finish().catch(this.report)
    })
    if (this.stopped || !this.options.mode) return
    this.revival.schedule(this.options.min, this.options.max)
    if (this.options.farewell) {
      // Obsidian Notice still targets the closing document during window-close.
      this.farewell?.remove()
      window.clearTimeout(this.farewellTimer)
      this.farewell = activeDocument.body.createDiv({cls:'psn-farewell-toast', attr:{role:'status'}})
      this.farewell.createDiv({cls:'psn-farewell-message', text:pickFarewell(languageIsJapanese())})
      this.farewellTimer = window.setTimeout(() => this.farewell?.remove(), 2000)
    }
  }
  private animate(root: HTMLElement) {
    const cls = this.options.flame === 'dramatic' ? 'psn-dramatic' : 'psn-subtle'
    const sparks = root.createDiv('psn-sparks')
    const timer = window.setTimeout(() => this.clearEffect?.(), cls === 'psn-subtle' ? 720 : 1520)
    this.clearEffect = () => {
      window.clearTimeout(timer)
      sparks.remove()
      root.removeClass(cls)
      this.clearEffect = undefined
    }
    for (let i = 0; i < 18; i++) {
      const particle = sparks.createEl('i')
      particle.style.left = `${Math.random()*100}%`
      particle.style.animationDelay = `${Math.random()*120}ms`
    }
    root.addClass(cls)
  }
  private async stop() {
    this.stopped = true
    window.clearInterval(this.checkClosed)
    this.popouts.clear()
    this.revival.stop()
    this.stopMonitoring?.()
    this.clearEffect?.()
    window.clearTimeout(this.farewellTimer)
    this.farewell?.remove()
    this.index.clear()
    await Promise.all([...this.views].map(view => view.finish().catch(this.report)))
    await this.drafts.flushAll()
    await this.saving
  }
  onunload() {
    this.rescueNotice?.hide()
    void this.stop().catch(this.report)
  }
}
