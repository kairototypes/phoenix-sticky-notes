import { FileSystemAdapter, Modal, moment, Notice, parseYaml, Platform, Plugin, requireApiVersion, TFile, TFolder, WorkspaceLeaf } from 'obsidian'
import { newId, Orphan, parseBackup, rescuePath, serializeBackup } from './backup'
import { desktopDraftStorage,mobileDraftStorage,minimumMobileVersion,vaultDraftStorage,type DraftStorage } from './draft-storage'
import { checkedBody, Drafts, legacyDefaultNoteName, splitNote, uniquePath } from './logic'
import { colorForStrategy, normalizeColorMode, normalizeColorStrategy, type ColorStrategy } from './color-strategies'
import { canAutoColor, clearAutoColor, markAutoColor } from './color-owner'
import { ColorQueue } from './color-queue'
import { ColorState, colorGenerationKey, colorSelectionKey } from './color-state'
import { applyColor, colorSnapshot, validateColorFrontmatter, type NoteColor } from './colors'
import { pickFarewell } from './farewell'
import { startFlame } from './flame'
import { NoteList } from './list'
import { NotesView, viewType } from './notes'
import { archiveFor, isArchiveEntry, movedPath, parentOf, validateArchive, type ArchiveEntry } from './toppings'
import { RescueModal } from './rescue'
import { PromotionModal,type PromotionSession,type PromotionResult } from './promotion'
import { promotionAllowed,promotionPath } from './promotion-rules'
import {
  Bounds, displayForBounds, validRange, visibleBounds, WindowGeneration
} from './revival'
import { DesktopWindows } from './desktop'
import { desktopRuntime,mobileMode } from './platform'
import { defaults, languageIsJapanese, Options, Preferences, tr } from './settings'
import {
  addFolder, loadLocations, normalizeFolderInput, normalizeFolderSelection, removeFolder, replaceFolder
} from './locations'


interface BulkColorTarget {
  file: TFile
  path: string
  mtime: number
  size: number
  owner: string
  revision: number
}
interface BulkColorPlan {
  epoch: number
  strategy: ColorStrategy
  folders: string[]
  targets: BulkColorTarget[]
}
type BulkColorOutcome = 'changed'|'unchanged'|'abstained'|'skipped'|'failed'


export default class Phoenix extends Plugin {
  options = { ...defaults }
  views = new Set<NotesView>()
  canPin = false
  private bounds?: Bounds
  private list?: Window
  private opening?: Promise<void>
  private popouts = new Map<Window, WorkspaceLeaf>()
  private checkClosed?: number
  private stopMonitoring?: (save: boolean) => void
  private stopped = false
  sleeping = false
  private windowGeneration = new WindowGeneration()
  private sleepingWork?: Promise<void>
  private saving = Promise.resolve()
  private locationQueue: Promise<unknown> = Promise.resolve()
  private creationBusy = false
  private farewell?: HTMLElement
  private farewellTimer?: number
  private clearEffect?: () => void
  private preferences!: Preferences
  index!: NoteList
  orphans: Orphan[] = []
  private recoveryStorage?:DraftStorage
  private compatibilityBlocked=false
  private compatibilityNotice?:Notice
  private recoveryLoading=true
  private mobilePaused=false
  private mobileEpoch=0
  private deferredColors=new Set<TFile>()
  private mobileDraftOrigins=new WeakMap<TFile,{path:string,ctime:number}>()
  private titleMoves=new WeakSet<TFile>()
  private lastBackup: string | null = null
  private storageFailed = false
  private backupReady = false
  private pendingInvalid: string[] = []
  locationsBlocked = false
  locationBusy = false
  // Its button calls this instance, so it must not outlive an unload.
  private rescueNotice?: Notice
  private recentInput?:{win:Window;at:number}
  private desktop = new DesktopWindows<WorkspaceLeaf>(()=>desktopRuntime(Platform),()=>{
    const workspace=this.app.workspace
    return typeof workspace.openPopoutLeaf==='function'?workspace.openPopoutLeaf.bind(workspace):undefined
  },()=>{
    if (!this.sleeping && this.options.mode && !this.list && !this.opening) void this.detach(true,false)
  })
  get mobile(){return mobileMode(Platform)}
  get draftsLoading(){return this.mobile&&this.recoveryLoading}
  get draftBackupWarning(){
    if(this.compatibilityBlocked||!this.mobile||this.backupReady&&!this.storageFailed)return ''
    return tr('Draft backup is unavailable. Choose Done to save, or copy your unsaved text before leaving.',
      '下書きを退避できません。移動や終了の前に「完了」で保存するか、未保存の本文をコピーしてください。')
  }
  warnDraftStorage(){
    if(this.draftBackupWarning)new Notice(this.draftBackupWarning)
  }
  get desktopAvailable(){return this.desktop.available}
  report = (error: unknown) => {
    console.error('Phoenix Sticky Notes', error)
    new Notice('Phoenix: ' + String(error))
  }
  drafts = new Drafts<TFile>(async (file, body, base) => {
    const vault = this.app.vault
    const original=()=>!this.mobile||this.mobileOriginalMatches(file)
    const available=()=>vault.getFileByPath(file.path)===file&&original()
    if (!available()) throw Error(tr('Original note unavailable: ', '元のノートを特定できません：') + file.path)
    this.savingBody.add(file)
    try {
      await vault.process(file,text=>{
        if(!available())throw Error(tr('Original note changed: ','元のノートが変わりました：')+file.path)
        return checkedBody(text,base,body)
      })
    } finally {
      this.savingBody.delete(file)
    }
  }, this.report, (file, unmatched) => {
    // Replace the attached draft in one storage write, without deleting its last copy first.
    if(this.mobile&&this.drafts.get(file)&&!this.mobileDraftOrigins.has(file))this.mobileDraftOrigins.set(file,{path:file.path,ctime:file.stat.ctime})
    if (unmatched) this.orphans.push({id:newId(), path:this.mobileDraftOrigins.get(file)?.path??file.path, body:unmatched.body, saved:unmatched.saved})
    if(!this.drafts.get(file))this.mobileDraftOrigins.delete(file)
    this.backup()
    this.views.forEach(view => view.status(file))
  })

  private savingBody = new WeakSet<TFile>()
  private colorState = new ColorState<TFile>()
  private colorQueue = new ColorQueue<TFile>((file, current) => this.autoColor(file, current),
    () => new Notice(tr('Phoenix: could not color the note automatically.', 'Phoenix：付箋に自動で色を付けられませんでした。')))


  private bulkEpoch = 0
  private bulkModal?: Modal
  private bulkRunning = false
  private bulkWrites = new WeakSet<TFile>()
  private bulkRevisions = new WeakMap<TFile,number>()

  private bulkAvailable() {
    return !this.stopped && !this.mobilePaused && !this.locationsBlocked && !this.locationBusy &&
      this.options.colorEnabled && this.options.colorMode === 'auto'
  }

  private bulkPlan(): BulkColorPlan {
    const folders = [...this.options.folders]
    const files = new Set<TFile>()
    for (const folder of folders) {
      const parent = folder ? this.app.vault.getFolderByPath(folder) : this.app.vault.getRoot()
      for (const file of parent?.children ?? []) {
        if (file instanceof TFile && file.extension.toLowerCase() === 'md') files.add(file)
      }
    }
    return {epoch:this.bulkEpoch, strategy:this.options.colorStrategy, folders,
      targets:[...files].map(file => ({file,path:file.path,mtime:file.stat.mtime,
        size:file.stat.size,owner:this.colorState.owner(file),revision:this.bulkRevisions.get(file) ?? 0}))}
  }

  confirmBulkColor(strategyLabel: string) {
    if (!this.bulkAvailable() || this.bulkModal || this.bulkRunning) return
    const plan = this.bulkPlan()
    if (!plan.targets.length) {
      new Notice(tr('Phoenix: no notes to color in the registered save locations.', 'Phoenix：登録した保存先に、色付けできる付箋がありません。'))
      return
    }
    const modal = new ConfirmBulkColor(this, plan, strategyLabel, () => {
      if (this.bulkModal === modal) this.bulkModal = undefined
    })
    this.bulkModal = modal
    modal.open()
  }

  private bulkPlanCurrent(plan: BulkColorPlan) {
    return this.bulkAvailable() && this.bulkEpoch === plan.epoch &&
      this.options.colorStrategy === plan.strategy &&
      JSON.stringify(this.options.folders) === JSON.stringify(plan.folders)
  }

  private async bulkColorTarget(plan: BulkColorPlan, target: BulkColorTarget): Promise<BulkColorOutcome> {
    const {file,path,mtime,size} = target
    const available = () => this.bulkPlanCurrent(plan) && file.path === path &&
      this.app.vault.getFileByPath(path) === file && !this.promotionFiles.has(file) && file.stat.mtime === mtime &&
      file.stat.size === size && (this.bulkRevisions.get(file) ?? 0) === target.revision && !this.drafts.get(file) && !this.drafts.removing(file)
    if (!available() || !this.colorState.owns(file,target.owner)) return 'skipped'
    this.colorQueue.cancel(file)
    this.colorState.reset(file)
    const owner = this.colorState.owner(file)
    const valid = () => available() && this.colorState.owns(file,owner)
    const stale = Error('Bulk color target changed')
    let outcome: BulkColorOutcome = 'skipped'
    this.bulkWrites.add(file)
    try {
      await this.drafts.run(file, async () => {
        if (!valid()) return
        const text = await this.app.vault.read(file)
        if (!valid()) return
        const parsed = validateColorFrontmatter(text, parseYaml) ?? {}
        const body = splitNote(text).body
        // Explicit recoloring uses the existing file, not the previous hue or an unsaved draft.
        const color = colorForStrategy(plan.strategy,{noteId:path,title:file.basename,body})
        if (color === 'none') { outcome = 'abstained'; return }
        if (parsed.color === color && parsed['phoenix-auto-color'] === color) {
          outcome = 'unchanged'
          return
        }
        const snapshot = JSON.stringify(parsed)
        let expectedFrontmatter: string | undefined
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
          if (!valid() || JSON.stringify(fm) !== snapshot) throw stale
          markAutoColor(fm,color)
          expectedFrontmatter = JSON.stringify(fm)
        })
        if (expectedFrontmatter === undefined) return
        outcome = 'changed'
        // This is already written. A later verification read failure must not pretend it was not applied.
        try {
          await this.rememberOwnColorWrite(file,owner,path,body,file.basename,body,expectedFrontmatter)
        } catch (error) { console.warn('Phoenix: bulk color post-write check failed', error) }
      })
    } catch (error) {
      if (error !== stale) outcome = 'failed'
    } finally {
      this.bulkWrites.delete(file)
    }
    return outcome
  }

  async runBulkColor(plan: BulkColorPlan) {
    if (this.bulkRunning) return
    this.bulkRunning = true
    const counts: Record<BulkColorOutcome,number> = {changed:0,unchanged:0,abstained:0,skipped:0,failed:0}
    try {
      for (const target of plan.targets) counts[await this.bulkColorTarget(plan,target)]++
      if (!this.stopped) {
        const incomplete = counts.skipped+counts.failed
        const prefix = incomplete ? tr('Some notes could not be colored. ', '一部の付箋を色付けできませんでした。') : ''
        new Notice('Phoenix: '+prefix+tr(
          'Colored: '+counts.changed+'. Already the same color: '+counts.unchanged+
            '. No suitable color: '+counts.abstained+'. Skipped to protect edits: '+counts.skipped+
            '. File errors: '+counts.failed+'.',
          '色を付けました：'+counts.changed+'件。同じ色：'+counts.unchanged+'件。色を判断できない：'+
            counts.abstained+'件。編集状況などにより見送り：'+counts.skipped+'件。ファイル処理の失敗：'+counts.failed+'件。'), 10000)
      }
    } finally {
      this.bulkRunning = false
    }
  }

  private colorEligible(file:TFile){
    return !this.stopped && !this.locationsBlocked && !this.locationBusy &&
      this.options.colorEnabled && this.options.colorMode === 'auto' && !this.promotionFiles.has(file) &&
      file.extension.toLowerCase() === 'md' && this.app.vault.getFileByPath(file.path) === file &&
      (file.parent?.isRoot() ? '' : file.parent?.path) === this.options.folder
  }

  private canColor(file:TFile){return !this.mobilePaused&&this.colorEligible(file)}
  scheduleColor(file: TFile) {
    if (this.bulkWrites.has(file)) return
    if(this.mobilePaused){
      if(this.colorEligible(file))this.deferredColors.add(file)
      else this.deferredColors.delete(file)
      this.colorQueue.cancel(file);this.colorState.reset(file)
      return
    }
    if (this.canColor(file)) this.colorQueue.schedule(file)
    else {
      this.colorQueue.cancel(file)
      this.colorState.reset(file)
    }
  }

  finishColor(file: TFile) {
    if(this.mobilePaused){this.scheduleColor(file);return}
    if(this.promotionFiles.has(file))this.colorQueue.cancel(file)
    else this.colorQueue.finish(file)
  }

  private colorTitle(file: TFile) {
    return [...this.views].map(view => view.colorTitle(file)).find(name => name !== undefined) ?? file.basename
  }

  private async rememberOwnColorWrite(
    file: TFile,
    owner: string,
    path: string,
    originalBody: string,
    title: string,
    body: string,
    expectedFrontmatter: string
  ) {
    const mtime = file.stat.mtime
    const text = await this.app.vault.read(file)
    if (file.path !== path || file.stat.mtime !== mtime ||
        this.app.vault.getFileByPath(path) !== file) return
    let parsed: Record<string, unknown>
    try {
      parsed = validateColorFrontmatter(text, parseYaml) ?? {}
    } catch {
      return
    }
    if (JSON.stringify(parsed) !== expectedFrontmatter ||
        splitNote(text).body !== originalBody ||
        this.colorTitle(file) !== title ||
        this.drafts.colorBody(file, splitNote(text).body) !== body) return
    this.colorState.rememberOwnWrite(
      file, owner, colorGenerationKey(path, mtime, title, body, text))
  }

  private async autoColor(file: TFile, current: () => boolean) {
    const path = file.path
    const owner = this.colorState.owner(file)
    const draft = this.drafts.get(file)
    const valid = () => current() && this.canColor(file) && file.path === path &&
      this.colorState.owns(file, owner) && !draft?.issue &&
      this.drafts.get(file) === draft && !this.drafts.removing(file)
    if (!valid()) return
    const stale = Error('Cancelled color change')
    await this.drafts.run(file, async () => {
      if (!valid()) return
      const mtime = file.stat.mtime
      const text = await this.app.vault.read(file)
      if (!valid() || file.stat.mtime !== mtime) return
      let parsed: Record<string, unknown>
      try {
        parsed = validateColorFrontmatter(text, parseYaml) ?? {}
      } catch {
        return
      }
      const body = this.drafts.colorBody(file, splitNote(text).body)
      if (body === undefined) return
      const title = this.colorTitle(file)
      if (this.colorState.consumeOwnWrite(
        file, colorGenerationKey(path, mtime, title, body, text))) return
      if (!canAutoColor(parsed)) return
      const input = colorSelectionKey(this.options.colorStrategy, file.path, title, body, parsed.color)
      const color = this.colorState.select(file, input, () => colorForStrategy(this.options.colorStrategy, {
        noteId:file.path, title, body, previous:parsed.color
      }))
      if (color !== 'none' && color !== parsed.color) {
        const originalBody = splitNote(text).body
        let expectedFrontmatter: string | undefined
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
          if (!valid() || file.stat.mtime !== mtime || !canAutoColor(fm) || fm.color !== parsed.color) throw stale
          markAutoColor(fm, color)
          expectedFrontmatter = JSON.stringify(fm)
        })
        if (expectedFrontmatter !== undefined) {
          await this.rememberOwnColorWrite(
            file, owner, path, originalBody, title, body, expectedFrontmatter)
        }
      }
    }).catch((error: unknown) => {
      if (error !== stale && current()) throw error
    })
  }

  async setNoteColor(file: TFile, path: string, expected: ReturnType<typeof colorSnapshot>, color: NoteColor | null) {
    this.colorQueue.cancel(file)
    this.colorState.reset(file)
    const owner = this.colorState.owner(file)
    await this.drafts.run(file, async () => {
      const ensureAvailable = () => {
        if (!this.options.colorEnabled || this.promotionFiles.has(file) || file.path !== path || this.app.vault.getFileByPath(path) !== file) {
          throw Error(tr('The note has changed or colors are turned off. Reopen the palette and try again.',
            'ノートが変わったか、色の表示がオフになっています。パレットを開き直してください。'))
        }
      }
      ensureAvailable()
      const text = await this.app.vault.read(file)
      ensureAvailable()
      const originalBody = splitNote(text).body
      const body = this.drafts.colorBody(file, originalBody)
      const title = this.colorTitle(file)
      try {
        validateColorFrontmatter(text, yaml => {
          const parsed: unknown = parseYaml(yaml)
          return parsed
        })
      } catch (error) {
        throw Error(tr('Could not read the settings at the top of the note. The color was not changed.',
          'ノートの先頭にある設定欄を読み取れないため、色を変えられませんでした。'), {cause:error})
      }
      let expectedFrontmatter: string | undefined
      await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
        ensureAvailable()
        try {
          applyColor(frontmatter, expected, color)
          clearAutoColor(frontmatter)
        } catch (error) {
          throw Error(tr('The note color has changed elsewhere. Reopen the palette and try again.',
            '別の場所でノートの色が変わりました。パレットを開き直してください。'), {cause:error})
        }
        expectedFrontmatter = JSON.stringify(frontmatter)
      })
      if (body !== undefined && expectedFrontmatter !== undefined) {
        await this.rememberOwnColorWrite(
          file, owner, path, originalBody, title, body, expectedFrontmatter)
      }
    })
  }

  private backup() {
    // Never replace data that could not be read; it may hold the only copy of a draft.
    const storage=this.recoveryStorage
    if (!this.backupReady||!storage) return
    const drafts = this.drafts.snapshots().map(({file,body,base})=>{
      const origin=this.mobileDraftOrigins.get(file)
      const ctime=origin?.ctime
      return {path:origin?.path??file.path,body,base,saved:this.drafts.get(file)?.saved,
        ...(this.mobile&&typeof ctime==='number'&&Number.isFinite(ctime)&&ctime>0?{identity:{ctime}}:{})}
    })
    try {
      // A re-enabled plugin can already own a newer backup when unload finishes.
      if(this.stopped||this.mobile){
        const current=storage.read()
        if(current!==this.lastBackup){
          if(this.stopped)return
          throw Error('Draft backup changed in another instance; original kept')
        }
      }
      // Keep the original key intact until the unreadable parts are safely stored.
      if (this.pendingInvalid.length) {
        this.setAside(this.pendingInvalid)
        this.pendingInvalid = []
        this.storageFailed = false
      }
      const data = serializeBackup(drafts, this.orphans)
      storage.write(data)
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
  private async recover() {
    const storage=this.recoveryStorage
    if(!storage){this.storageFailed=true;this.report(tr('No verified Vault-specific draft storage. Save important text before leaving.','Vault別の安全な下書き退避領域を利用できません。重要な本文は移動前に保存してください。'));return}
    let raw: string | null
    try {
      raw = storage.read()
    } catch (error) {
      this.storageFailed=true
      this.report(tr('Draft backup unreadable; it is left untouched: ', '退避した下書きを読み込めません。退避データは変更しません：') + String(error))
      return
    }
    const data = parseBackup(raw)
    this.lastBackup = raw
    this.pendingInvalid = data.invalid
    for (const entry of data.drafts) {
      const file = this.app.vault.getFileByPath(entry.path)
      // Mobile additionally verifies a persisted creation stamp. Ambiguous or missing
      // originals are retained as unmatched text, never attached by a name alone.
      const same=()=>!!file&&(!this.mobile||(entry.identity?.ctime===file.stat.ctime&&file.stat.ctime>0))&&
        this.app.vault.getFileByPath(entry.path)===file&&file.path===entry.path
      if (file && same() && !this.drafts.get(file)) {
        if(this.mobile){
          try{
            const disk=splitNote(await this.app.vault.read(file)).body
            if(!same())throw Error('Original note changed')
            if(disk===entry.body)continue
            this.mobileDraftOrigins.set(file,{path:entry.path,ctime:file.stat.ctime})
            this.drafts.recover(file,entry.body,entry.base,entry.saved)
            this.drafts.reconcile(file,disk,false)
          }catch{this.orphans.push({id:newId(),path:entry.path,body:entry.body,saved:entry.saved});continue}
        }else this.drafts.recover(file, entry.body, entry.base, entry.saved)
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
    const storage=this.recoveryStorage
    if(!storage)throw Error('Draft storage unavailable')
    const kept: unknown = JSON.parse(storage.read(':invalid') ?? '[]')
    if (!Array.isArray(kept)) throw Error(tr('Invalid quarantine format', '隔離先の形式が不正です'))
    const list = kept.concat(items.map(raw => ({saved:Date.now(), raw})))
    storage.write(JSON.stringify(this.mobile?list:list.slice(-20)),':invalid')
    this.report(tr(`${items.length} unreadable draft backup item(s) were set aside; other drafts are kept.`,
      `読み込めない退避データ${items.length}件を別に保管しました。ほかの下書きは保持しています。`))
  }
  openRescue() {
    if(this.compatibilityBlocked)return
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
  async renameDraftTitle(file:TFile,path:string){
    this.titleMoves.add(file)
    try{await this.app.fileManager.renameFile(file,path)}finally{this.titleMoves.delete(file)}
  }
  private readonly internalMove = new WeakSet<TFile>()
  private promotionSession?:PromotionSession
  private promotionModal?:PromotionModal
  private promotionNotice?:Notice
  private promotionEpoch=0
  private promotionFiles=new WeakSet<TFile>()
  private promotionRevisions=new WeakMap<TFile,number>()

  isPromotionMoving(file:TFile) {return this.promotionSession?.file===file && this.promotionSession.running}

  promotionFolders() {
    const vault=this.app.vault,opt=this.options
    return [vault.getRoot(),...vault.getAllFolders(false)].filter(folder=>
      promotionAllowed(folder.isRoot()?'':folder.path,opt.folders,opt.archiveFolders,opt.archives))
  }
  async openPromotion(file:TFile) {
    if(!this.options.promotionEnabled || this.stopped || this.locationsBlocked || this.locationBusy) return
    if(this.promotionSession) return
    const origin=file.path,source=this.options.folder
    if(parentOf(origin)!==source || this.app.vault.getFileByPath(origin)!==file || file.extension.toLowerCase()!=='md') {
      throw Error(tr('The note is no longer in the current save location.','付箋が現在の保存先にありません。'))
    }
    const session:PromotionSession={file,origin,source,revision:this.promotionRevisions.get(file)??0,
      epoch:this.promotionEpoch,cancelled:false,running:false}
    this.promotionSession=session
    this.promotionFiles.add(file)
    this.colorQueue.cancel(file);this.colorState.reset(file)
    try{
      for(const view of this.views)if(!await view.settleTitle(file))throw Error(tr('Save the note title before promoting it.','付箋のタイトルを確定してから移動してください。'))
      if(this.stopped || this.locationBusy || session.cancelled || session.epoch!==this.promotionEpoch || !this.options.promotionEnabled || this.options.folder!==source || parentOf(file.path)!==source || this.app.vault.getFileByPath(file.path)!==file)throw Error(tr('The note or save location changed.','付箋や保存先が変わりました。'))
      session.origin=file.path;session.revision=this.promotionRevisions.get(file)??0
      this.promotionModal=new PromotionModal(this,session)
      this.promotionModal.open()
    }catch(error){this.endPromotion(session);throw error}
  }
  endPromotion(session:PromotionSession) {
    if(this.promotionSession!==session)return
    this.promotionFiles.delete(session.file)
    this.promotionSession=undefined;this.promotionModal=undefined
  }
  async promote(session:PromotionSession,folder:TFolder,folderPath:string,input:string):Promise<PromotionResult> {
    return this.withLocation(async()=>{
      const {file,origin,source}=session,opt=this.options,vault=this.app.vault
      let destination:string
      try {destination=promotionPath(folderPath,input)}
      catch {throw Error(tr('Enter a valid Markdown file name.','有効なファイル名を入力してください。'))}
      const moved=()=>file.path===destination && vault.getFileByPath(destination)===file && vault.getFileByPath(origin)!==file
      const check=()=>{
        if(this.promotionSession!==session || session.cancelled || this.stopped || !opt.promotionEnabled ||
          session.epoch!==this.promotionEpoch || this.locationsBlocked || this.locationBusy || opt.folder!==source ||
          !opt.folders.includes(source) || parentOf(origin)!==source || file.path!==origin || vault.getFileByPath(origin)!==file ||
          (this.promotionRevisions.get(file)??0)!==session.revision || this.drafts.removing(file))
          throw Error(tr('The note or settings changed. Nothing was moved. Reopen the dialog.','付箋や設定が変わりました。移動していません。ダイアログを開き直してください。'))
        if((folderPath?vault.getFolderByPath(folderPath):vault.getRoot())!==folder ||
          !promotionAllowed(folderPath,opt.folders,opt.archiveFolders,opt.archives))
          throw Error(tr('The destination folder is no longer available.','移動先フォルダが見つからないか、付箋・アーカイブの保存先になっています。'))
        if(vault.getAbstractFileByPath(destination)) throw Error(tr('A file or folder with this name already exists: ','同名ファイル・フォルダがあります：')+destination)
      }
      check()
      // Finish all editors holding this exact file; never move conflicted or unsaved drafts.
      for(const view of this.views) {
        if(!await view.finishFile(file)) throw Error(tr('Save the existing draft before moving.','下書きを保存できないため、移動していません。'))
      }
      if(!await this.drafts.flush(file,'save') || this.drafts.get(file))
        throw Error(tr('Save the existing draft before moving.','下書きを保存できないため、移動していません。'))
      check()
      const warnings:string[]=[]
      this.internalMove.add(file)
      try{
        await this.drafts.run(file,async()=>{
          check()
          if(this.drafts.get(file))throw Error(tr('New edits are not saved.','新しい編集内容が保存されていません。'))
          const mtime=file.stat.mtime,size=file.stat.size
          await vault.read(file)
          check()
          if(this.drafts.get(file)||file.stat.mtime!==mtime||file.stat.size!==size)
            throw Error(tr('The note changed during the move.','移動直前に付箋が変わりました。'))
          // No awaited work between the final collision/identity checks and Obsidian's native move.
          await this.app.fileManager.renameFile(file,destination)
        })
      }catch(error){
        if(!moved())throw error
        warnings.push(tr('The file moved, but Obsidian reported a follow-up error. Check its links.','ファイルは移動済みですが、Obsidianの後処理でエラーが発生しました。リンクを確認してください。'))
        console.warn('Phoenix: promoted note moved before a follow-up error',error)
      }finally{this.internalMove.delete(file)}
      if(!moved())throw Error(tr('The move could not be confirmed. Check the note at: ','移動結果を確認できませんでした。付箋の場所を確認してください：')+file.path)
      // A successful move is irreversible here. All later bookkeeping/reporting failures
      // are treated as a completed move, never retried by another rename.
      const pins=opt.notePins.filter(p=>p!==origin && p!==destination)
      if(pins.length!==opt.notePins.length){
        try {await this.applyConfiguration({notePins:pins})}
        catch(error){
          this.options.notePins=pins
          try {await this.persistOptions()} catch(saveError){
            warnings.push(tr('The note moved, but the pin setting could not be saved.','ノートは移動しましたが、ピン留め設定を保存できませんでした。'))
            console.warn('Phoenix: promoted note pin persistence failed',saveError)
          }
          console.warn('Phoenix: promoted note pin refresh failed',error)
        }
      }
      try{
        this.index.change(file,origin)
        this.views.forEach(v=>v.updateToppings())
      }catch(error){
        warnings.push(tr('The note moved. Reopen the sticky note list to refresh its display.','ノートは移動しました。付箋一覧を開き直すと表示を更新できます。'))
        console.warn('Phoenix: promoted note list refresh failed',error)
      }
      return {file,path:destination,warnings}
    })
  }
  async openPromoted(result:PromotionResult) {
    if(this.app.vault.getFileByPath(result.file.path)!==result.file)
      throw Error(tr('The moved note is no longer available: ','移動済みのノートが見つかりません：')+result.path)
    await this.openNote(result.file,false)
  }
  showPromotionNotice(result:PromotionResult) {
    const content=createFragment()
    content.createDiv({text:tr('Moved to: ','移動しました：')+result.path})
    for(const warning of result.warnings)content.createDiv({text:warning})
    const open=content.createEl('button',{cls:'psn-promotion-open',text:tr('Open','開く')})
    this.promotionNotice?.hide()
    const notice=new Notice(content,15000)
    this.promotionNotice=notice
    open.onclick=()=>{void this.openPromoted(result).then(()=>notice.hide()).catch(this.report)}
  }

  private archiveRevision = 0
  private archiveNotice?:Notice
  get archiveGeneration() { return this.archiveRevision }
  async toggleNotePin(file:TFile) {
    await this.withLocation(async () => {
      if (!this.options.pinEnabled || this.app.vault.getFileByPath(file.path) !== file) return
      const pins = new Set(this.options.notePins)
      if (pins.has(file.path)) pins.delete(file.path)
      else pins.add(file.path)
      await this.applyConfiguration({notePins:[...pins]})
    })
  }
  async setArchiveDestination(source:string, value:string) {
    return this.withLocation(async () => {
      if (!this.options.archiveEnabled || !this.options.folders.includes(source)) throw Error(tr('Location changed.','保存先が変更されました。'))
      const destination = this.checkedArchive(source,value.trim() || archiveFor(source,{}))
      await this.applyConfiguration({archiveFolders:{...this.options.archiveFolders,[source]:destination}})
    })
  }
  private checkedArchive(source:string, value:string) {
    try {
      const path = validateArchive(source,value,this.options.folders)
      this.rejectLocationFileConflict(path)
      return path
    } catch {
      throw Error(tr('Choose a vault folder other than a registered notes folder or a hidden folder.',
        '登録済みの保存先や隠しフォルダ以外の、Vault内のフォルダを指定してください。'))
    }
  }
  archivedFor(source:string) {
    return this.options.archives.filter(entry => parentOf(entry.from) === source &&
      (!entry.pending || !this.app.vault.getAbstractFileByPath(entry.from)) && this.app.vault.getFileByPath(entry.to)).sort((a,b) => a.from.localeCompare(b.from))
  }
  async moveArchive(file:TFile, entry?:ArchiveEntry,expectedGeneration?:number) {
    const origin = file.path
    return this.withLocation(async () => {
      const opt = this.options, vault = this.app.vault
      const source = opt.folder
      if(expectedGeneration!==undefined && expectedGeneration!==this.archiveGeneration)
        throw Error(tr('The save location changed. Restore from the archived notes list.','保存先が変わりました。元の保存先のアーカイブ一覧から戻してください。'))
      if (!opt.archiveEnabled || this.stopped || this.locationsBlocked || this.locationBusy ||
        vault.getFileByPath(origin) !== file || file.path !== origin) throw Error(tr('The note changed. Reopen the list.','付箋が移動しました。一覧を開き直してください。'))
      if (entry ? !opt.archives.some(e => e.from === entry.from && e.to === origin && parentOf(e.from) === source) :
        parentOf(origin) !== source) throw Error(tr('Not in this save location.','この保存先の付箋ではありません。'))
      // Finish editors in either list before moving; never discard a failed save.
      for (const view of this.views) {
        if (!await view.finishFile(file)) throw Error(tr('Move cancelled: edits could not be saved.','編集内容を保存できなかったため、移動しませんでした。'))
      }
      if (!await this.drafts.flush(file,'save') || this.drafts.get(file)) throw Error(tr('Save the draft before moving.','下書きを保存してから移動してください。'))
      const folder = entry ? source : this.checkedArchive(source,archiveFor(source,opt.archiveFolders))
      const dest = entry ? entry.from : (folder ? folder+'/' : '') + file.name
      const check = () => {
        if (vault.getAbstractFileByPath(dest)) throw Error(tr('A file already exists; nothing was overwritten: ','同名ファイルがあるため上書きしませんでした：')+dest)
        if (file.path !== origin || vault.getFileByPath(origin) !== file || this.drafts.get(file) ||
          this.drafts.removing(file)) throw Error(tr('The note changed. Try again.','付箋が変更されました。もう一度お試しください。'))
      }
      check()
      if (folder && !vault.getFolderByPath(folder)) await vault.createFolder(folder)
      check()
      // Persist origin before the move. An interrupted restore cannot lose its destination.
      const record:ArchiveEntry = entry ?? {from:origin,to:dest,pending:true}
      const before = opt.archives
      if (!entry) await this.applyConfiguration({archives:[...before.filter(e => e.to !== dest),record]})
      this.internalMove.add(file)
      try {
        await this.drafts.run(file,async () => {
          check()
          await this.app.fileManager.renameFile(file,dest)
        })
      } catch (error) {
        if (!entry && file.path === origin) await this.applyConfiguration({archives:before})
        throw error
      } finally { this.internalMove.delete(file) }
      const change:Partial<Options> = {}
      if (entry) change.archives = this.options.archives.filter(e => e.to !== origin)
      else change.archives = this.options.archives.map(e => e.to === dest ? {from:origin,to:dest} : e)
      if (this.options.notePins.includes(origin)) change.notePins = this.options.notePins.map(p => p === origin ? dest : p)
      if (Object.keys(change).length) await this.applyConfiguration(change)
      if(!entry){
        try{this.showArchiveUndo(file,{from:origin,to:dest},source,this.archiveGeneration)}
        catch(error){console.warn('Phoenix: note archived; undo notice unavailable',error)}
      }
    })
  }
  private showArchiveUndo(file:TFile,entry:ArchiveEntry,source:string,generation:number) {
    const content=createFragment()
    content.createDiv({text:tr(`Archived “${file.basename}”.`,`「${file.basename}」をアーカイブしました。`)})
    const button=content.createEl('button',{cls:'psn-archive-undo',text:tr('Undo','元に戻す')})
    this.archiveNotice?.hide()
    const notice=new Notice(content,15000)
    this.archiveNotice=notice
    button.onclick=()=>{
      if(button.disabled)return
      if(generation!==this.archiveGeneration || this.options.folder!==source || !this.options.archiveEnabled){
        button.disabled=true
        this.report(tr('The save location or archive setting changed. Restore from the archived notes list.','保存先やアーカイブ設定が変わりました。元の保存先のアーカイブ一覧から戻してください。'))
        return
      }
      if(file.path!==entry.to || this.app.vault.getFileByPath(entry.to)!==file){
        button.disabled=true;this.report(tr('The archived note moved. Check the archived notes list.','アーカイブした付箋の場所が変わりました。アーカイブ一覧を確認してください。'));return
      }
      button.disabled=true
      void this.moveArchive(file,entry,generation).then(()=>notice.hide()).catch(error=>{
        this.report(error);button.disabled=false
      })
    }
  }
  private updateTrackedPaths(from:string, to?:string) {
    void this.withLocation(async () => {
      const opt = this.options
      const match = (p:string) => p===from || p.startsWith(from+'/')
      const pins = opt.notePins.filter(p => to !== undefined || !match(p)).map(p => to ? movedPath(p,from,to) : p)
      const archives = opt.archives.filter(e => to !== undefined || !match(e.to)).map(e =>
        // A different note can now occupy the original file name. Moving that conflict must not
        // rewrite the archived note's restore target; only a renamed parent folder owns that path.
        to ? {...e,from:e.from.startsWith(from+'/') ? movedPath(e.from,from,to) : e.from,to:movedPath(e.to,from,to)} : e)
      if (JSON.stringify(pins)!==JSON.stringify(opt.notePins) || JSON.stringify(archives)!==JSON.stringify(opt.archives))
        await this.applyConfiguration({notePins:pins,archives})
    }).catch(this.report)
  }
  resizeListMinimum() {
    const win = this.list
    if (!this.desktopAvailable || !win || win.closed) return
    const view = [...this.views].find(v => v.contentEl.win === win)
    if (!view) return
    const min = Math.max(240,view.minimumWidth())
    try {
      const native = this.desktop.native(win)
      const box = native?.getBounds()
      native?.setMinimumSize(min,200)
      if (box && box.width < min) native?.setBounds({...box,width:min})
      else if (!native && win.outerWidth < min) win.resizeTo(min,win.outerHeight)
    } catch (error) { console.warn('Phoenix: could not adjust minimum window size',error) }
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
      const remains = vault.getFileByPath(file.path) === file
      const message = remains
        ? this.drafts.get(file)
          ? tr('Could not delete. The note and unsaved edits are still there.', '削除できませんでした。ノートと下書きは残っています。')
          : tr('Could not delete. The note is still there.', '削除できませんでした。ノートは残っています。')
        : tr('Could not complete deletion. Check the note and Draft recovery.', '削除できませんでした。ノートと下書きの復旧を確認してください。')
      throw Error(message+' '+file.path,{cause:error})
    }
    if (result && result.late !== undefined) {
      new Notice(tr('Phoenix: text entered during deletion was kept in Draft recovery.',
        'Phoenix：削除中に入力した内容は「下書きの復旧」に残しました。'))
    }
    return result !== false
  }

  async onload() {
    // Stop before reading or migrating plugin data, accessing draft keys,
    // registering views/commands/events, or starting recovery on unsupported mobile.
    if(this.mobile){
      try{this.recoveryStorage=mobileDraftStorage(this.app,this.manifest.id,requireApiVersion)}
      catch(error){console.warn('Phoenix: required mobile draft APIs unavailable',error)}
      if(!this.recoveryStorage){
        this.compatibilityBlocked=true
        this.stopped=true
        this.recoveryLoading=false
        const message=createFragment()
        message.createSpan({cls:'psn-mobile-compatibility-warning',text:tr(
          'Phoenix Sticky Notes is not available on this mobile Obsidian. Update Obsidian to '+minimumMobileVersion+' or later and use a version with Vault-specific draft storage. No notes, settings or draft backups have been changed.',
          'Phoenix Sticky Notesはこのモバイル版Obsidianでは使用できません。Obsidianを'+minimumMobileVersion+'以降に更新し、Vault別の下書き退避に対応した環境でお使いください。付箋・設定・下書きの退避データは変更していません。')})
        this.compatibilityNotice=new Notice(message,0)
        return
      }
    }
    const raw: unknown = await this.loadData()
    const data = raw && typeof raw === 'object'
      ? raw as { options?: Partial<Options>, bounds?: Bounds, sleeping?: boolean }
      : undefined
    const locations = loadLocations(data?.options?.folders, data?.options?.folder,
      {folders:defaults.folders, folder:defaults.folder},
      path => this.locationPathConflicts(path))
    Object.assign(this.options, data?.options)
    this.options.colorMode = normalizeColorMode(this.options.colorMode)
    this.options.colorStrategy = normalizeColorStrategy(this.options.colorStrategy)
    for (const key of ['bodyCopy','searchEnabled','pinEnabled','archiveEnabled','sortEnabled','filterEnabled','quickMemoEnabled','promotionEnabled'] as const)
      this.options[key] = this.options[key] === true
    if (!['updated','created','title'].includes(this.options.order)) this.options.order = 'updated'
    this.options.notePins = Array.isArray(this.options.notePins) ? this.options.notePins.filter(p => typeof p === 'string') : []
    this.options.archives = Array.isArray(this.options.archives) ? this.options.archives.filter(isArchiveEntry) : []
    if (!this.options.archiveFolders || typeof this.options.archiveFolders !== 'object' || Array.isArray(this.options.archiveFolders)) this.options.archiveFolders = {}
    this.options.folders = locations.blocked ? [] : [...locations.folders]
    this.options.folder = locations.blocked ? '' : locations.folder
    this.locationsBlocked = locations.blocked
    this.bounds = data?.bounds
    this.sleeping = data?.sleeping === true
    if (!validRange(this.options.min, this.options.max)) {
      this.report(Error(tr('Invalid wait range; using 30–300 seconds', '待機範囲が不正なため30～300秒を使用します')))
      this.options.min = defaults.min
      this.options.max = defaults.max
    }
    if (locations.migrated && !locations.blocked) await this.persistOptions(this.options)
    const { workspace, vault } = this.app
    const loadedAfterLayout = workspace.layoutReady
    if(!this.mobile)try{
      if(typeof FileSystemAdapter==='function' && vault.adapter instanceof FileSystemAdapter)
        this.recoveryStorage=desktopDraftStorage(window.localStorage,this.manifest.id,vault.adapter.getBasePath())
      else this.recoveryStorage=vaultDraftStorage(this.app,this.manifest.id,requireApiVersion('1.8.7'))
    }catch(error){this.report(tr('Draft storage unavailable: ','下書きの退避領域を利用できません：')+String(error))}
    this.index = new NoteList(vault, file => this.views.forEach(view => view.update(file)),
      () => this.refresh(), this.report)
    this.registerView(viewType, leaf => new NotesView(leaf, this))
    this.preferences = new Preferences(this)
    this.addSettingTab(this.preferences)
    const show = () => {
      if (this.desktopAvailable && (this.list || this.opening)) void this.detach()
      else void this.sidebar().catch(this.report)
    }
    this.addRibbonIcon('flame', 'Phoenix Sticky Notes', show).addClass('psn-ribbon')
    // Keep the ID registered even while disabled. Obsidian owns user hotkey assignments.
    this.addCommand({id:'quick-memo',name:tr('Create quick memo','クイックメモを作成'),
      checkCallback:checking=>{
        if (!this.options.quickMemoEnabled || this.stopped) return false
        if (!checking) void this.createSticky(undefined,true,this.quickInvocationWindow()).catch(this.report)
        return true
      }})
    this.addCommand({id:'show', name:tr('Show sticky notes', '付箋一覧を表示'), callback:show})
    this.addCommand({id:'detach', name:tr('Open sticky notes in a separate window', '付箋一覧を別窓で開く'),
      checkCallback:checking=>{if(!this.desktopAvailable)return false;if(!checking)void this.detach();return true}})
    this.addCommand({id:'sleep-forever', name:tr('Sleep forever… (stop automatic revival)', '永遠の眠りにつく…（自動再表示を停止）'),
      checkCallback:checking=>{if(!this.desktopAvailable)return false;if(!checking)this.confirmSleepForever();return true}})
    this.addCommand({id:'recover-drafts', name:tr('Review unmatched drafts', '復旧先不明の下書きを確認'), callback:() => this.openRescue()})
    this.registerEvent(workspace.on('quit', tasks => tasks.add(() => this.stop())))
    if(this.desktopAvailable)this.registerEvent(workspace.on('window-close', (_, win) => this.closed(win)))
    workspace.onLayoutReady(()=>{void this.ready(loadedAfterLayout).catch(this.report)})
  }
  private async ready(loadedAfterLayout:boolean){
      if(this.stopped)return
      try{await this.recover()}finally{this.recoveryLoading=false}
      if(this.stopped)return
      const {vault}=this.app
      this.registerEvent(vault.on('create', file => this.index.change(file)))
      this.registerEvent(vault.on('modify', file => {
        if (file instanceof TFile) {
          this.bulkRevisions.set(file,(this.bulkRevisions.get(file) ?? 0)+1)
          if(!this.savingBody.has(file))this.promotionRevisions.set(file,(this.promotionRevisions.get(file)??0)+1)
        }
        // Autosave must not restart the two seconds already counted from input.
        if (file instanceof TFile && !this.savingBody.has(file)) this.scheduleColor(file)
        this.index.change(file)
      }))
      this.registerEvent(this.app.metadataCache.on('changed', file => {
        this.views.forEach(view => view.updateColor(file))
      }))
      this.registerEvent(vault.on('rename', (file, oldPath) => {
        if (file instanceof TFile) {
          this.promotionRevisions.set(file,(this.promotionRevisions.get(file)??0)+1)
          this.colorState.reset(file)
          if(this.mobile&&this.drafts.get(file)){
            if(this.internalMove.has(file)||this.titleMoves.has(file))this.mobileDraftOrigins.set(file,{path:file.path,ctime:file.stat.ctime})
            else this.orphanMobile(file)
          }
          this.scheduleColor(file)
        }
        if (!(file instanceof TFile) || !this.internalMove.has(file)) this.updateTrackedPaths(oldPath,file.path)
        if (file instanceof TFile) this.views.forEach(view => view.renamed(file))
        if (file instanceof TFile ? this.drafts.get(file) : this.drafts.snapshots().length) this.backup()
        this.index.change(file, oldPath)
      }))
      this.registerEvent(vault.on('delete', file => {
        this.updateTrackedPaths(file.path)
        if (file instanceof TFile) {
          this.promotionRevisions.set(file,(this.promotionRevisions.get(file)??0)+1)
          this.colorQueue.cancel(file)
          this.deferredColors.delete(file)
          this.colorState.reset(file)
          // Phoenix settles its own deletion; an external deletion must preserve the latest draft.
          if (!this.drafts.removing(file) && this.drafts.orphan(file)) {
            new Notice(tr(`Phoenix: text from ${file.path} was kept in Draft recovery.`,
              `Phoenix：${file.path}の本文を「下書きの復旧」に保持しました。`))
          }
          this.views.forEach(view => view.discard(file))
        }
        this.index.change(file, undefined, true)
      }))
      if(this.mobile){
        this.registerDomEvent(activeDocument,'visibilitychange',()=>{
          if(activeDocument.visibilityState==='hidden')this.pauseMobile()
          else this.resumeMobile()
        })
        this.registerDomEvent(window,'pagehide',()=>this.pauseMobile())
        this.registerDomEvent(window,'pageshow',()=>{if(activeDocument.visibilityState!=='hidden')this.resumeMobile()})
        if(activeDocument.visibilityState==='hidden')this.pauseMobile()
      }
      await this.restore(loadedAfterLayout)
  }
  private mobileOriginalMatches(file:TFile){
    const origin=this.mobileDraftOrigins.get(file)
    return !!origin&&origin.path===file.path&&this.app.vault.getFileByPath(origin.path)===file&&
      (!(Number.isFinite(origin.ctime)&&origin.ctime>0)||origin.ctime===file.stat.ctime)
  }
  private orphanMobile(file:TFile){
    if(this.drafts.orphan(file)){
      this.views.forEach(view=>view.discard(file))
      new Notice(tr('The original note moved or disappeared. Its text is kept in Draft recovery.',
        '元の付箋が移動または削除されたため、本文を「下書きの復旧」に保持しました。'))
    }
  }
  private pauseMobile(){
    if(!this.mobile||this.stopped)return
    ++this.mobileEpoch
    this.mobilePaused=true
    this.drafts.suspendAutosave()
    // Persist synchronously before any best-effort file writes.
    this.backup()
    for(const file of this.colorQueue.files())if(this.colorEligible(file))this.deferredColors.add(file)
    this.colorQueue.clear();this.colorState.clear()
    this.views.forEach(view=>view.closePalette())
    this.bulkEpoch++
    void this.drafts.flushAll().catch(this.report)
  }
  private resumeMobile(){
    if(!this.mobile||this.stopped||!this.mobilePaused||activeDocument.visibilityState==='hidden')return
    const epoch=++this.mobileEpoch
    const valid=()=>!this.stopped&&epoch===this.mobileEpoch&&activeDocument.visibilityState!=='hidden'
    void (async()=>{
      for(const {file} of this.drafts.snapshots()){
        if(!valid())return
        await this.drafts.run(file,async()=>{
          if(!valid()||!this.drafts.get(file))return
          const same=()=>this.mobileOriginalMatches(file)
          if(!same()){this.orphanMobile(file);return}
          try{
            const disk=splitNote(await this.app.vault.read(file)).body
            if(!valid())return
            if(!same()){this.orphanMobile(file);return}
            this.drafts.reconcile(file,disk,true)
          }catch(error){if(valid())this.drafts.readFailed(file,error)}
        })
      }
      if(!valid())return
      this.mobilePaused=false
      this.drafts.resumeAutosave()
      const files=[...this.deferredColors];this.deferredColors.clear()
      for(const file of files)if(this.canColor(file)&&!this.drafts.get(file)?.issue)this.scheduleColor(file)
      this.refresh()
    })().catch(this.report)
  }
  private async restore(loadedAfterLayout: boolean) {
    if (loadedAfterLayout) {
      if(this.mobile&&this.options.sidebar)await this.sidebar()
      return
    }
    const leaves = this.app.workspace.getLeavesOfType(viewType)
    let retained = false
    for (const leaf of leaves) {
      if (leaf.getContainer().win === window) {
        if (!this.options.sidebar) leaf.detach()
      } else if (!this.desktopAvailable || this.sleeping || !this.options.startup || retained) leaf.detach()
      else retained = true
    }
    if (this.options.sidebar) await this.sidebar()
    if (this.desktopAvailable && this.options.startup && !this.sleeping) await this.detach(false, false)
  }
  opened(leaf: WorkspaceLeaf) {
    if (!this.desktopAvailable) return
    if (this.sleeping && leaf.getContainer().win !== window) {
      leaf.detach()
      return
    }
    if (leaf.getContainer().win === window || this.list || this.opening) return
    const generation = this.windowGeneration.begin()
    const opening = Promise.resolve().then(() => this.openList(false, generation)).catch(this.report)
    this.opening = opening
    void opening.finally(() => {
      if (this.opening === opening) this.opening = undefined
    })
  }
  private async sidebar() {
    if(this.compatibilityBlocked)return
    const ws = this.app.workspace
    const existing = ws.getLeavesOfType(viewType).find(l => l.getContainer().win === window)
    const leaf = existing ?? ws.getRightLeaf(true)
    if (!leaf) throw Error(tr('Sidebar unavailable', 'サイドバーを表示できません'))
    if (!existing) await leaf.setViewState({type:viewType, active:true})
    if(this.mobile&&ws.rightSplit.collapsed)ws.rightSplit.expand()
    await ws.revealLeaf(leaf)
    return leaf.view instanceof NotesView ? leaf.view : undefined
  }
  noteInputWindow(win:Window) {this.recentInput={win,at:Date.now()}}
  private quickInvocationWindow() {
    if(this.mobile)return window
    // The host activeWindow can lag behind real native desktop focus.
    const windows=new Set([window,...this.popouts.keys(),...[...this.views].map(view=>view.contentEl.win)])
    const focused=[...windows].filter(win=>{
      try{return !win.closed && this.desktop.native(win)?.isFocused?.()===true}
      catch{return false}
    })
    if(focused.length===1)return focused[0]
    const recent=this.recentInput
    if(recent && Date.now()-recent.at<1500 && !recent.win.closed && recent.win.document.hasFocus())return recent.win
    return activeWindow
  }
  async createSticky(target?:NotesView, quick=false, invoked:Window=activeWindow) {
    const unavailable=()=>this.stopped || this.draftsLoading || this.locationsBlocked || this.locationBusy ||
      (quick && !this.options.quickMemoEnabled)
    const refused=()=>Error(tr('Cannot create a note while the save location is changing or unavailable.','保存先の変更中か、保存先が使えないため付箋を作成できません。'))
    if (this.creationBusy) {
      if (quick) new Notice(tr('A note is already being created.','付箋の作成中です。'))
      return
    }
    if (this.draftsLoading)throw Error(tr('Draft recovery is loading. Try again shortly.','下書きを確認しています。少し待ってから作成してください。'))
    if (unavailable()) throw refused()
    const folder=this.options.folder
    this.creationBusy=true
    let created:TFile|undefined
    try {
      await this.withLocation(async()=>{
        const check=()=>{
          if(unavailable() || this.options.folder!==folder || !this.options.folders.includes(folder))
            throw refused()
        }
        check()
        if (!target && quick) {
          target=this.mobile&&this.app.workspace.rightSplit.collapsed?undefined:
            [...this.views].find(v=>v.contentEl.win===invoked && v.contentEl.isConnected && v.contentEl.isShown())
          if(!target) {
            target=await this.sidebar()
            if(!this.mobile)window.focus()
          }
        }
        check()
        if (!target || !this.views.has(target) || (this.mobile&&(this.app.workspace.rightSplit.collapsed||!target.contentEl.isShown()))) throw Error(tr('The sticky note list is unavailable.','付箋一覧を表示できません。'))
        if ([...this.views].some(v=>v.hasOpenDraftIssue()))throw Error(tr('Resolve the existing draft before creating a note.','既存の下書きを解消してから新しい付箋を作成してください。'))
        if (!await target.settleTitle() || !await target.finish()) throw Error(tr('Save the existing draft before creating a note.','既存の下書きを保存してから新しい付箋を作成してください。'))
        check()
        const {vault,fileManager}=this.app
        const {template,prefix,dateFormat}=this.options
        this.rejectLocationFileConflict(folder)
        const parent=folder ? vault.getFolderByPath(folder) ?? await vault.createFolder(folder) : vault.getRoot()
        check()
        if(parent!== (folder?vault.getFolderByPath(folder):vault.getRoot())) throw refused()
        if(!template) {
          created=requireApiVersion('1.16.0') ? await fileManager.createNewNote({parent}) :
            await vault.create(uniquePath(folder,legacyDefaultNoteName(languageIsJapanese()),p=>!!vault.getAbstractFileByPath(p)),'')
        } else {
          const name=template.replace(/\{prefix\}|\{date\}/g,token=>token==='{prefix}'?prefix:moment.utc().local().format(dateFormat))
          created=await vault.create(uniquePath(folder,name,p=>!!vault.getAbstractFileByPath(p),tr('Invalid note name: ','ノート名が不正です：')),'')
        }
        check()
        if (!await target.revealNew(created)) throw Error(tr('Could not open the newly created note.','作成した付箋を開けませんでした。'))
      })
    } catch(error) {
      if(created) throw Error(tr('A note was created but could not be opened: ','付箋は作成されましたが一覧を開けませんでした：')+created.path,{cause:error})
      throw error
    } finally {this.creationBusy=false}
  }
  private refresh() {
    this.views.forEach(view => { void view.refresh().catch(this.report) })
  }
  private enqueueSave(options?: Options, bounds?: Bounds, sleeping = this.sleeping) {
    const snapshot = options ?? this.options
    const savedBounds = bounds ?? this.bounds
    const work = this.saving.then(async () => {
      await this.saveData({
        options:{...snapshot, folders:[...snapshot.folders]},
        bounds:savedBounds === undefined ? undefined : {...savedBounds},
        sleeping
      })
    })
    this.saving = work.then(() => undefined, () => undefined)
    return work
  }
  private persistOptions(options: Options = this.options) {
    return this.enqueueSave(options)
  }
  private persistBounds(bounds: Bounds) {
    const target = {...bounds}
    this.bounds = target
    if (this.locationsBlocked) return Promise.resolve()
    return this.enqueueSave(undefined, target)
  }
  private async persistSleeping(sleeping: boolean) {
    if (this.sleepingWork) {
      await this.sleepingWork
      if (this.sleeping === sleeping) return
    }
    const previous = this.sleeping
    this.sleeping = sleeping
    this.sleepingWork = this.enqueueSave(undefined, undefined, sleeping).then(() => undefined)
      .catch(error => {
        if (this.sleeping === sleeping) this.sleeping = previous
        throw error
      }).finally(() => { this.sleepingWork = undefined })
    return this.sleepingWork
  }
  withLocation<T>(action: () => Promise<T>) {
    const work = this.locationQueue.then(action, action)
    this.locationQueue = work.then(() => undefined, () => undefined)
    return work
  }
  configure(change: Partial<Options>) {
    if(this.compatibilityBlocked)return Promise.reject(Error(tr('Unsupported mobile Obsidian','対応していないモバイル版Obsidianです')))
    if(change.promotionEnabled!==undefined || change.folder!==undefined || change.folders!==undefined || change.archiveFolders!==undefined)this.promotionEpoch++
    if (change.folder !== undefined && normalizeFolderSelection(change.folder) !== this.options.folder) {
      this.setLocationBusy(true)
    }
    return this.withLocation(async () => {
      try {
        await this.applyConfiguration(change)
      } finally {
        if (this.locationBusy) this.setLocationBusy(false)
      }
    })
  }
  addLocation(value: string) {
    return this.withLocation(() => {
      const folder = normalizeFolderInput(value)
      this.rejectLocationFileConflict(folder)
      const folders = addFolder(this.options.folders, value)
      return this.applyConfiguration({folders})
    })
  }
  replaceLocation(index: number, original: string, value: string) {
    return this.withLocation(() => {
      const folder = normalizeFolderInput(value)
      this.rejectLocationFileConflict(folder)
      const folders = replaceFolder(this.options.folders, index, original, value)
      const change: Partial<Options> = {folders}
      if (this.options.folder === original) change.folder = folder
      return this.applyConfiguration(change)
    })
  }
  removeLocation(index: number, original: string) {
    return this.withLocation(() => {
      const location = removeFolder(this.options.folders, index, original, this.options.folder)
      return this.applyConfiguration(location)
    })
  }
  private setLocationBusy(busy: boolean) {
    this.locationBusy = busy
    this.views.forEach(view => view.setLocationBusy(busy))
  }
  private async applyConfiguration(change: Partial<Options>) {
    const locationsChanged = change.folder !== undefined || change.folders !== undefined
    if (locationsChanged || change.colorEnabled !== undefined || change.colorMode !== undefined ||
        change.colorStrategy !== undefined) this.bulkEpoch++
    if (this.locationsBlocked && change.folders === undefined) {
      throw Error(tr('Repair save locations in settings before changing options.',
        '設定を変更する前に保存先を修復してください。'))
    }
    let next: Options
    if (locationsChanged) {
      const location = loadLocations(
        change.folders ?? this.options.folders,
        change.folder ?? this.options.folder,
        {folders:this.options.folders, folder:this.options.folder},
        path => this.locationPathConflicts(path))
      if (location.blocked) throw Error(tr('No valid save locations', '有効な保存先がありません'))
      if (change.folder !== undefined) {
        const requested = normalizeFolderSelection(change.folder)
        if (!location.folders.includes(requested)) {
          throw Error(tr('Save location is no longer registered', '保存先はすでに登録から外されています'))
        }
      }
      next = {...this.options, ...change, folders:[...location.folders], folder:location.folder}
    } else next = {...this.options, ...change}
    if (!validRange(next.min, next.max)) throw RangeError('Invalid wait range')
    const folderChanged = next.folder !== this.options.folder || this.locationsBlocked
    if (folderChanged) {
      this.setLocationBusy(true)
      this.views.forEach(view => view.cancelPendingRefresh())
      for (const view of this.views) {
        if (!await view.finish().catch(() => false)) {
          this.setLocationBusy(false)
          throw Error(tr(
            'Resolve or retain the current draft before changing save locations.',
            '保存先を切り替える前に、現在の下書きを保存または保持してください。'))
        }
      }
    }
    try {
      await this.persistOptions(next)
    } catch (error) {
      if (folderChanged) this.setLocationBusy(false)
      throw error
    }
    Object.assign(this.options, next)
    if(!next.promotionEnabled)this.promotionModal?.close()
    if (folderChanged || change.colorEnabled !== undefined || change.colorMode !== undefined ||
      change.colorStrategy !== undefined) {
      this.colorQueue.clear()
      this.deferredColors.clear()
      this.colorState.clear()
      this.views.forEach(view => view.closePalette())
    }
    this.locationsBlocked = false
    if (!next.mode || !this.desktopAvailable) this.desktop.cancel()
    if (!next.mode || next.flame === 'off') this.clearEffect?.()
    if (change.pinned !== undefined && this.desktopAvailable && this.list) {
      this.canPin = this.desktop.pin(this.list, next.pinned)
      this.views.forEach(view => view.updatePin())
      this.preferences.refresh()
    }
    if (locationsChanged) {
      this.views.forEach(view => view.updateLocations())
      this.preferences.refresh()
    }
    if (folderChanged) {
      await Promise.all([...this.views].map(view => view.refresh().catch(error => {
        this.report(tr('Save location was changed, but its list could not be loaded. Try reopening or selecting it again: ',
          '保存先は変更されましたが一覧を読み込めませんでした。再度開くか保存先を選び直してください：') + String(error))
      })))
      this.setLocationBusy(false)
    }
    if (folderChanged || ['order','bodyCopy','searchEnabled','pinEnabled','archiveEnabled','sortEnabled','filterEnabled','colorEnabled','notePins','promotionEnabled'].some(key => key in change)) {
      this.views.forEach(view => view.updateToppings())
      this.resizeListMinimum()
    }
    if (folderChanged || change.archiveEnabled !== undefined) this.archiveRevision++
    if (change.preview !== undefined) this.views.forEach(view => view.setPreview())
    if (change.colorEnabled !== undefined) this.views.forEach(view => view.updateColors())
  }
  private locationPathConflicts(path: string) {
    if (!path) return false
    const segments = path.split('/')
    let current = ''
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment
      if (this.app.vault.getAbstractFileByPath(current) instanceof TFile) return true
    }
    return false
  }
  private rejectLocationFileConflict(path: string) {
    if (!this.locationPathConflicts(path)) return
    throw Error(tr(
      'A file conflicts with this save location path. Choose a folder path.',
      '保存先パスに既存ファイルとの衝突があります。フォルダのパスを選んでください。'))
  }
  async openNote(file: TFile, popup: boolean) {
    const ws = this.app.workspace
    let leaf: WorkspaceLeaf | undefined
    popup=popup&&this.desktopAvailable
    if (popup) {
      leaf = ws.getLeavesOfType('markdown').find(l =>
        l.getContainer().win !== window && !l.getContainer().win.closed && l.getViewState().state?.file === file.path)
      if (!leaf) {
        const { popupWidth:width, popupHeight:height } = this.options
        leaf = this.desktop.open({size:{width,height}})
        await leaf.openFile(file)
        this.watchClose(leaf)
        const native = this.desktop.native(leaf.getContainer().win)
        if (native) {
          native.setMinimumSize(240,200)
          native.setBounds(this.desktop.fit({ ...native.getBounds(), width, height }))
        }
      }
    } else {
      leaf = ws.getMostRecentLeaf(ws.rootSplit) ?? ws.createLeafInParent(ws.rootSplit, 0)
    }
    if (leaf.getViewState().state?.file !== file.path) await leaf.openFile(file)
    await ws.revealLeaf(leaf)
    const win = leaf.getContainer().win
    if (popup && win !== window) this.desktop.pin(win, this.options.popupPinned)
    win.focus()
  }
  private watchClose(leaf: WorkspaceLeaf) {
    if(!this.desktopAvailable)return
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
  detach(revived = false, manual = true) {
    if (this.stopped || !this.desktopAvailable) return
    if (this.list?.closed) this.closed(this.list)
    this.desktop.cancel()
    const previousOpening = this.opening
    if (previousOpening && !(manual && this.sleeping)) return previousOpening
    const open = async () => {
      if(!this.desktopAvailable)return
      if (manual && this.sleeping) {
        this.windowGeneration.invalidate()
        await previousOpening
        if(!this.desktopAvailable)return
        await this.persistSleeping(false)
      }
      if (this.stopped || !this.desktopAvailable || (this.sleeping && !this.list)) return
      if (this.list && !this.list.closed) {
        const native = this.desktop.native(this.list)
        if (native?.isMinimized()) native.restore()
        this.list.focus()
        native?.focus()
        return
      }
      await this.openList(revived, this.windowGeneration.begin())
    }
    const opening = Promise.resolve().then(open).catch(this.report)
    this.opening = opening
    void opening.finally(() => {
      if (this.opening === opening) this.opening = undefined
    })
    return opening
  }
  private async openList(revived: boolean, generation: number) {
    if(!this.desktopAvailable)return
    const ws = this.app.workspace
    const { width, height } = this.options
    const existing = ws.getLeavesOfType(viewType).find(l => l.getContainer().win !== window && !l.getContainer().win.closed)
    let box: Bounds | undefined
    if (!existing) {
      const areas = this.desktop.areas(window)
      if (areas) {
        let mainBounds: Bounds | undefined
        try { mainBounds = this.desktop.native(window)?.getBounds() } catch { /* Standard placement remains available. */ }
        const preferred = mainBounds ? displayForBounds(mainBounds, areas) : areas[0]
        box = visibleBounds(this.bounds ?? {
          x:window.screenX + 40, y:window.screenY + 40, width, height
        }, areas, preferred)
      }
    }
    const leaf = existing ?? this.desktop.open(box
      ? {x:box.x, y:box.y, size:{width:box.width, height:box.height}}
      : {size:{width,height}})
    if (!existing) await leaf.setViewState({type:viewType, active:true})
    if (!this.desktopAvailable || !this.windowGeneration.isCurrent(generation) || this.sleeping) {
      if (!existing) leaf.detach()
      return
    }
    await ws.revealLeaf(leaf)
    const win = leaf.getContainer().win
    if (!this.desktopAvailable || !this.windowGeneration.isCurrent(generation) || this.stopped || win.closed || win === window) {
      if (!existing) leaf.detach()
      return
    }
    this.list = win
    this.canPin = this.desktop.pin(win, this.options.pinned)
    this.views.forEach(view => view.updatePin())
    const native = this.desktop.native(win)
    if (!existing && box) {
      if (native) {
        native.setMinimumSize(240,200)
        native.setBounds(box)
      } else {
        win.resizeTo(box.width, box.height)
        win.moveTo(box.x,box.y)
      }
    }
    this.resizeListMinimum()
    this.watchClose(leaf)
    const stop=this.desktop.monitor(win,native,raw=>{
      if(JSON.stringify(this.bounds)!==JSON.stringify(raw))void this.persistBounds(raw).catch(this.report)
    })
    this.stopMonitoring=saveLast=>{stop(saveLast);this.stopMonitoring=undefined}
    if (revived && this.options.mode && leaf.view instanceof NotesView && this.options.flame !== 'off') {
      this.animate(leaf.view.contentEl)
    }
  }
  private closed(win: Window) {
    if (win !== this.list) return
    this.list = undefined
    this.stopMonitoring?.(this.desktopAvailable)
    this.clearEffect?.()
    this.views.forEach(view => {
      if (view.contentEl.win === win) view.finish().catch(this.report)
    })
    if (this.stopped || !this.desktopAvailable || this.sleeping || !this.options.mode) return
    this.desktop.schedule(this.options.min, this.options.max)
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
    this.clearEffect?.()
    try {
      this.clearEffect = startFlame(root, this.options.flame === 'dramatic' ? 'dramatic' : 'subtle')
    } catch (error) {
      console.warn('Phoenix: revival effect unavailable', error)
    }
  }
  confirmSleepForever() {
    if(!this.desktopAvailable)return
    new ConfirmSleepForever(this).open()
  }
  async sleepForever() {
    if(!this.desktopAvailable)return
    if (this.sleepingWork) await this.sleepingWork
    if(!this.desktopAvailable)return
    this.desktop.cancel()
    this.windowGeneration.invalidate()
    try {
      for (const view of this.views) {
        if (!await view.finish()) throw Error(tr(
          'Resolve or retain the current draft before putting the window to sleep.',
          '永遠の眠りにつく前に、現在の下書きを保存または保持してください。'))
      }
      if (!await this.drafts.flushAll()) throw Error(tr(
        'A draft could not be saved. The window and draft have been kept.',
        '下書きを保存できませんでした。窓と下書きを保持します。'))
      if(!this.desktopAvailable)return
      await this.persistSleeping(true)
    } catch (error) {
      if (!this.list && !this.stopped && this.options.mode) this.desktop.schedule(this.options.min, this.options.max)
      throw error
    }
    this.desktop.cancel()
    const list = this.list
    if (list && !list.closed) {
      this.stopMonitoring?.(true)
      const native = this.desktop.native(list)
      if (native) native.close()
      else list.close()
    }
  }
  private async stop() {
    if(this.mobile)this.backup()
    this.stopped = true
    ++this.mobileEpoch
    this.deferredColors.clear()
    this.promotionEpoch++
    this.promotionModal?.close()
    this.promotionNotice?.hide()
    this.archiveNotice?.hide()
    this.bulkEpoch++
    this.bulkModal?.close()
    this.colorQueue.clear()
    this.colorState.clear()
    this.views.forEach(view => view.closePalette())
    window.clearInterval(this.checkClosed)
    this.popouts.clear()
    this.desktop.stop()
    this.stopMonitoring?.(this.desktopAvailable)
    this.clearEffect?.()
    window.clearTimeout(this.farewellTimer)
    this.farewell?.remove()
    this.index.clear()
    await Promise.all([...this.views].map(view => view.finish().catch(this.report)))
    await this.drafts.flushAll()
    await this.saving
  }
  onunload() {
    this.compatibilityNotice?.hide()
    if(this.compatibilityBlocked)return
    this.rescueNotice?.hide()
    void this.stop().catch(this.report)
  }
}


class ConfirmBulkColor extends Modal {
  constructor(private plugin: Phoenix, private plan: BulkColorPlan, private strategyLabel: string,
    private closed: () => void) { super(plugin.app) }

  onOpen() {
    this.modalEl.addClass('psn-bulk-color-dialog')
    this.setTitle(tr('Overwrite colors of existing notes?', '既存の付箋の色をまとめて上書きしますか？'))
    this.contentEl.createEl('p',{text:tr(
      'Color '+this.plan.targets.length+' existing notes directly in the registered save locations using '+this.strategyLabel+'. Colors you chose yourself will also be overwritten. The new colors are automatic and may change based on the strategy when you next edit a note. Phoenix cannot undo this in bulk.',
      '登録した保存先の直下にある付箋 '+this.plan.targets.length+
      ' 件を「'+this.strategyLabel+'」で色付けします。自分で付けた色も上書きします。上書きした色は自動色になります。次に付箋を編集すると、方式に合わせて色が変わることがあります。Phoenixからまとめて元に戻すことはできません。')})
    this.contentEl.createEl('p',{text:tr(
      'Save locations: ', '保存先：')+this.plan.folders.map(folder => folder || '/').join(', ')})
    if (this.plan.folders.includes('')) this.contentEl.createEl('p',{text:tr(
      'The Vault root is registered, so all notes directly in the root are also included.',
      'Vault直下が登録されているため、直下にあるすべてのノートも対象です。')})
    this.contentEl.createEl('p',{text:tr(
      'Notes whose color cannot be determined, with unsaved edits, or with conflicting changes are left unchanged.',
      '色を判断できない付箋や、未保存の下書き・競合がある付箋は変更しません。')})
    this.contentEl.createEl('p',{text:tr(
      'When saving, comments such as "# For the meeting" in the settings block at the top of a note (between --- lines) may disappear. Text in the note body, including # headings, is not changed.',
      '保存時に、ノート先頭の「---」で囲まれた設定欄に「# 会議用」のような補足を書いている場合、その補足が消えることがあります。本文（「# 見出し」など）は変わりません。')})
    const actions = this.contentEl.createDiv('modal-button-container')
    const cancel = actions.createEl('button',{cls:'psn-bulk-color-cancel',text:tr('Cancel','キャンセル')})
    cancel.onclick = () => this.close()
    actions.createEl('button',{cls:'mod-warning psn-bulk-color-confirm',text:tr('Overwrite colors','色を上書きする')}).onclick = () => {
      this.close()
      void this.plugin.runBulkColor(this.plan).catch(this.plugin.report)
    }
    cancel.focus()
  }
  onClose() {
    this.contentEl.empty()
    this.closed()
  }
}

class ConfirmSleepForever extends Modal {
  constructor(private plugin: Phoenix) { super(plugin.app) }
  onOpen() {
    this.modalEl.addClass('psn-sleep-dialog')
    this.setTitle(tr('Sleep forever…', '永遠の眠りにつく…'))
    this.contentEl.createEl('p', {text:tr(
      'Close the detached window and stop automatic revival. Open it again with Detach.',
      '別窓を閉じて自動再表示を停止します。別窓を手動で開くと再開します。')})
    const actions = this.contentEl.createDiv('modal-button-container')
    actions.createEl('button', {cls:'psn-sleep-cancel', text:tr('Cancel', 'キャンセル')}).onclick = () => this.close()
    const confirm = actions.createEl('button', {
      cls:'mod-warning psn-sleep-confirm', text:tr('Sleep forever…', '永遠の眠りにつく…')
    })
    confirm.onclick = () => {
      confirm.disabled = true
      this.plugin.sleepForever().then(() => this.close()).catch(error => {
        confirm.disabled = false
        this.plugin.report(error)
      })
    }
  }
}
