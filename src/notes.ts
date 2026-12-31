import { App, ItemView, Menu, Modal, Notice, setIcon, TFile, WorkspaceLeaf } from 'obsidian'
import { Conflict, pathFor, splitNote } from './logic'
import { colors, colorSnapshot, displayColor, type NoteColor } from './colors'
import { colorForStrategy } from './color-strategies'
import { compareNotes, matchesNote, type SortOrder } from './toppings'
import { copy,ConfirmDraftDiscard } from './rescue'
import { FilterPopup } from './filter-popup'
import type Phoenix from './main'
import { mobileEditorScroll,mobileEditorBodyLimit,mobileEditorBodyOnly,mobileEditorShortMinimum } from './platform'
import { tr } from './settings'

export const viewType = 'phoenix-sticky-notes'

const confirming = new WeakSet<TFile>()
const noFilters = new Set<string>()
const colorNames: Record<NoteColor, [string, string]> = {
  accent:['Accent','アクセント'], red:['Red','赤'], orange:['Orange','オレンジ'],
  yellow:['Yellow','黄'], green:['Green','緑'], cyan:['Cyan','シアン'], blue:['Blue','青'],
  purple:['Purple','紫'], pink:['Pink','ピンク'], gray:['Gray','グレー']
}
class ConfirmTrash extends Modal {
  constructor(app: App, private file: TFile, private hasDraft: () => boolean, private confirm: () => void,private mobile=false) {
    super(app)
    confirming.add(file)
  }
  onOpen() {
    this.modalEl.addClass('psn-trash-dialog')
    this.modalEl.toggleClass('psn-mobile-modal',this.mobile)
    this.setTitle(tr('Delete this sticky note?', 'この付箋を削除しますか？'))
    this.contentEl.createEl('p', {text:this.file.path})
    this.contentEl.createEl('p', {text:tr(
      'The original note will also be deleted, not just hidden. If Obsidian moves it to trash, you can restore it there. If it is permanently deleted, Phoenix cannot undo this.',
      'この付箋の元のノートも削除されます。表示だけを消す操作ではありません。Obsidianがゴミ箱を使う設定なら、そこから戻せます。完全削除の設定ではPhoenixから元に戻せません。')})
    if (this.hasDraft()) this.contentEl.createEl('p',{text:tr(
      'Unsaved edits will also be discarded if deletion succeeds.',
      '保存していない編集内容も、削除が成功すると破棄されます。')})
    const actions = this.contentEl.createDiv('modal-button-container')
    const cancel=actions.createEl('button', {text:tr('Cancel','キャンセル')})
    cancel.onclick=()=>this.close()
    if(this.mobile)cancel.focus()
    actions.createEl('button', {cls:'mod-warning psn-confirm', text:tr('Delete note','ノートを削除')}).onclick = () => {
      this.close()
      this.confirm()
    }
  }
  onClose() {
    confirming.delete(this.file)
  }
}

class ArchiveModal extends Modal {
  private busy = false
  private generation:number
  constructor(private plugin:Phoenix,private source:string) {
    super(plugin.app)
    this.generation = plugin.archiveGeneration
  }
  onOpen() {
    this.modalEl.addClass('psn-archive-modal')
    this.modalEl.toggleClass('psn-mobile-modal',this.plugin.mobile)
    this.setTitle(tr('Archived notes','アーカイブ一覧'))
    this.render()
  }
  private render() {
    const root = this.contentEl
    root.empty()
    if (!this.plugin.options.archiveEnabled || this.plugin.archiveGeneration !== this.generation || this.source !== this.plugin.options.folder) { this.close(); return }
    const entries = this.plugin.archivedFor(this.source)
    if (!entries.length) root.createEl('p',{text:tr('No archived notes here.','この保存先のアーカイブはありません。')})
    for (const entry of entries) {
      const row = root.createDiv('psn-archive-entry')
      row.createSpan({text:entry.from})
      const restore = row.createEl('button',{cls:'psn-restore',text:tr('Restore','元に戻す')})
      restore.onclick = async () => {
        if (this.busy || this.generation !== this.plugin.archiveGeneration) return
        const file = this.app.vault.getFileByPath(entry.to)
        if (!file) { this.render(); return }
        this.busy = true
        restore.disabled = true
        try { await this.plugin.moveArchive(file,entry,this.generation) }
        catch (error) { this.plugin.report(error) }
        finally { this.busy = false; this.render() }
      }
    }
  }
}

interface FilterRecovery {
  folder:string
  file:TFile
  query:string
  colors:string[]
  expanded:boolean
  ready:boolean
}
export class NotesView extends ItemView {
  private tools?:HTMLElement
  private searchRow?:HTMLElement
  private searchExpanded = false
  private searchGeneration=0
  private filterMessage?:HTMLElement
  private filterMessageTimer?:number
  private filterRecovery?:FilterRecovery
  private filterPopup?:FilterPopup
  private sortMenu?:Menu
  private query = ''
  private selected = new Set<string>()
  private pinSet = new Set<string>()
  private archiveModal?:ArchiveModal
  private discardDialog?:ConfirmDraftDiscard
  private location?:string
  private winObserver?:ResizeObserver
  private actionFrame?:number
  private mobileViewportFrame?:number
  private mobileViewportTimer?:number
  private mobileViewportHeight?:number
  private mobileListHeight?:number
  private mobileViewportTop?:number
  private mobileListTop?:number
  private expandedNote?:TFile
  private list!: HTMLElement
  private pin?: HTMLButtonElement
  private folderSelect?: HTMLSelectElement
  private addButton?: HTMLButtonElement
  private empty?: HTMLElement
  private cards = new Map<TFile, HTMLElement>()
  private loadFailed = false
  private edit?: { file:TFile, card:HTMLElement, title:HTMLInputElement, body:HTMLTextAreaElement, bodyComposing?:boolean, titleComposing?:boolean }
  private paletteMenu?: Menu
  private paletteRequest = 0
  private waitingFor?: TFile
  private revision = 0
  constructor(leaf: WorkspaceLeaf, private plugin: Phoenix) { super(leaf) }
  getViewType() { return viewType }
  getDisplayText() { return 'Phoenix Sticky Notes' }
  getIcon() { return 'flame' }

  async onOpen() {
    const root = this.contentEl
    root.empty()
    root.addClass('psn')
    root.toggleClass('psn-mobile',this.plugin.mobile)
    const bar = root.createDiv('psn-bar')
    this.folderSelect = bar.createEl('select', {
      cls:'psn-location-select',
      attr:{title:tr('Save location','保存先'),'aria-label':tr('Save location','保存先')}
    })
    this.folderSelect.onchange = () => {
      const select = this.folderSelect!
      const folder = select.value
      select.disabled = true
      this.plugin.configure({folder}).catch(error => {
        this.plugin.report(error)
      }).finally(() => {
        this.updateLocations()
      })
    }
    this.updateLocations()
    const barActions = bar.createDiv('psn-bar-actions')
    const add = barActions.createEl('button', {
      cls:'clickable-icon psn-add',
      attr:{title:tr('Add note','付箋を追加'),'aria-label':tr('Add note','付箋を追加')}
    })
    setIcon(add,'plus')
    add.onclick = () => this.add().catch(this.plugin.report)
    this.addButton = add
    if (this.plugin.desktopAvailable && this.leaf.getContainer().win === window) {
      const label = tr('Open note list in a separate window', '付箋一覧を別窓で開く')
      const detach = barActions.createEl('button', {
        cls:'clickable-icon psn-detach', attr:{title:label,'aria-label':label}
      })
      setIcon(detach,'external-link')
      detach.onclick = () => this.plugin.detach()
    } else if(this.plugin.desktopAvailable) {
      this.pin = barActions.createEl('button', {cls:'clickable-icon psn-pin'})
      setIcon(this.pin, 'app-window')
      this.pin.onclick = () => this.plugin.configure({ pinned: !this.plugin.options.pinned })
      this.updatePin()
      const more = barActions.createEl('button', {
        cls:'clickable-icon psn-list-menu',
        attr:{title:tr('Window actions', '別窓の操作'), 'aria-label':tr('Window actions', '別窓の操作')}
      })
      setIcon(more, 'ellipsis')
      more.onclick = event => {
        const menu = new Menu()
        menu.addItem(item => item.setTitle(tr('Sleep forever… (stop automatic revival)', '永遠の眠りにつく…（自動再表示を停止）'))
          .setIcon('moon').onClick(() => this.plugin.confirmSleepForever()))
        menu.showAtMouseEvent(event)
      }
    }
    this.tools = barActions.createDiv('psn-tools')
    if(this.plugin.mobile)this.observeHorizontalActions(this.tools)
    this.searchRow = root.createDiv('psn-search-row')
    this.filterMessage=root.createDiv({cls:'psn-filter-message',attr:{role:'status','aria-live':'polite'}})
    this.filterMessage.hidden=true
    this.list = root.createDiv('psn-list')
    this.updateToppings()
    if(typeof ResizeObserver==='function')this.winObserver = new ResizeObserver(() => {
      if(root.win!==window)this.plugin.resizeListMinimum()
      if(this.plugin.mobile)this.updateMobileLayout()
      this.scheduleActionEdges()
    })
    this.winObserver?.observe(root)
    if(this.plugin.mobile){
      this.winObserver?.observe(this.list)
      const changed=()=>this.updateMobileLayout()
      this.registerDomEvent(root.win,'resize',changed)
      const viewport=root.win.visualViewport
      if(viewport){
        viewport.addEventListener('resize',changed)
        viewport.addEventListener('scroll',changed)
        this.register(()=>{viewport.removeEventListener('resize',changed);viewport.removeEventListener('scroll',changed)})
      }
      this.updateMobileLayout()
    }
    this.plugin.views.add(this)
    this.plugin.opened(this.leaf)
    this.registerDomEvent(root.ownerDocument, 'pointerdown', e => {
      this.plugin.noteInputWindow(root.win)
      if (this.waitingFor) this.closePalette()
      if(this.plugin.mobile)return
      if (!this.edit || e.composedPath().includes(this.edit.card) || (this.filterMessage && e.composedPath().includes(this.filterMessage))) return
      if (this.paletteMenu && Array.from(root.ownerDocument.querySelectorAll('.menu'))
        .some(menu => e.composedPath().includes(menu))) return
      const dialog = root.ownerDocument.querySelector('.psn-trash-dialog,.psn-discard-dialog')
      if (!dialog || !e.composedPath().includes(dialog)) this.finish().catch(this.plugin.report)
    }, true)
    this.registerDomEvent(root.win, 'keydown', e => {
      this.plugin.noteInputWindow(root.win)
      if ((this.paletteMenu || this.waitingFor) && e.key === 'Escape' && !e.isComposing) {
        e.preventDefault()
        e.stopPropagation()
        this.closePalette()
        return
      }
      if (!this.edit || !e.composedPath().includes(this.edit.card)) return
      if (e.isComposing) {
        // Let the IME handle the key's default action, but do not pass its
        // Enter/Escape through to Obsidian's navigation/close shortcuts.
        if(e.key==='Enter'||e.key==='Escape')e.stopPropagation()
        return
      }
      if(this.plugin.mobile&&e.key==='Escape')return
      if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
        e.preventDefault()
        e.stopPropagation()
        this.finish().catch(this.plugin.report)
      }
    }, true)
    await this.refresh()
  }
  async onClose() {
    if(this.plugin.mobile&&this.edit&&(this.edit.bodyComposing||this.edit.titleComposing)){
      const {file,bodyComposing}=this.edit
      if(bodyComposing)this.plugin.drafts.retainComposition(file)
      this.edit=undefined
    }
    this.clearFilterMessage()
    this.winObserver?.disconnect()
    if(this.actionFrame!==undefined)this.contentEl.win.cancelAnimationFrame(this.actionFrame)
    if(this.mobileViewportFrame!==undefined)this.contentEl.win.cancelAnimationFrame(this.mobileViewportFrame)
    if(this.mobileViewportTimer!==undefined)this.contentEl.win.clearTimeout(this.mobileViewportTimer)
    this.filterPopup?.close(false)
    this.sortMenu?.hide()
    this.archiveModal?.close()
    this.discardDialog?.close()
    this.closePalette()
    this.plugin.views.delete(this)
    this.revision++
    this.cards.clear()
    if (!this.plugin.views.size) this.plugin.index.clear()
    await this.finish().catch(this.plugin.report)
  }
  updatePin() {
    if (!this.pin) return
    const enabled = this.plugin.options.pinned
    this.pin.disabled = !this.plugin.canPin
    this.pin.title = this.pin.disabled ? tr('Always on top unavailable', 'この環境では最前面制御を利用できません') :
      tr(`Keep detached window on top: ${enabled ? 'on' : 'off'}`, `別窓を常に手前に表示：${enabled ? '有効' : '無効'}`)
    this.pin.setAttribute('aria-label', this.pin.title)
    this.pin.setAttribute('aria-pressed', String(enabled && !this.pin.disabled))
  }
  cancelPendingRefresh() {
    this.revision++
  }
  setLocationBusy(busy: boolean) {
    this.contentEl.toggleClass('psn-location-busy', busy)
    if (this.folderSelect) this.folderSelect.disabled = busy || this.plugin.locationsBlocked
    if (this.addButton) this.addButton.disabled = busy || this.plugin.locationsBlocked
  }
  private async add() {
    if (this.plugin.locationBusy || this.plugin.locationsBlocked) return
    await this.plugin.createSticky(this)
  }
  hasOpenDraftIssue() {return !!(this.edit && this.plugin.drafts.get(this.edit.file)?.issue)}
  private clearFilterMessage() {
    this.contentEl.win.clearTimeout(this.filterMessageTimer)
    this.filterMessageTimer=undefined
    this.filterRecovery=undefined
    if(this.filterMessage){this.filterMessage.hidden=true;this.filterMessage.empty()}
  }
  private canRestoreFilters(recovery:FilterRecovery) {
    const opt=this.plugin.options
    return this.filterRecovery===recovery && recovery.ready && !this.edit && !this.plugin.drafts.get(recovery.file) &&
      !this.plugin.locationBusy && !this.plugin.locationsBlocked && recovery.folder===opt.folder &&
      this.app.vault.getFileByPath(recovery.file.path)===recovery.file &&
      (recovery.file.parent?.isRoot()?'':recovery.file.parent?.path)===recovery.folder &&
      (!recovery.query||opt.searchEnabled) && (!recovery.colors.length||(opt.colorEnabled&&opt.filterEnabled)) &&
      !this.query && !this.selected.size
  }
  private syncRestoreFilters() {
    const button=this.filterMessage?.querySelector<HTMLButtonElement>('.psn-restore-filters')
    if(button)button.disabled=!this.filterRecovery||!this.canRestoreFilters(this.filterRecovery)
  }
  private showCreationFilterMessage(recovery?:FilterRecovery) {
    this.clearFilterMessage()
    const message=this.filterMessage
    if(!message)return
    message.createSpan({text:tr('Filters were cleared to show the new sticky note.','新しい付箋を表示するため、絞り込みを解除しました。')})
    message.hidden=false
    if(!recovery){
      this.filterMessageTimer=this.contentEl.win.setTimeout(()=>this.clearFilterMessage(),6000)
      return
    }
    this.filterRecovery=recovery
    const restore=message.createEl('button',{cls:'psn-restore-filters',text:tr('Restore previous filters','前の条件に戻す')})
    restore.onclick=()=>{
      if(!this.canRestoreFilters(recovery))return
      this.clearFilterMessage()
      this.query=recovery.query
      this.selected=new Set(recovery.colors)
      this.searchExpanded=recovery.expanded
      this.updateToppings()
      if(this.query)this.searchRow?.querySelector<HTMLInputElement>('.psn-search')?.focus({preventScroll:true})
      else this.tools?.querySelector<HTMLButtonElement>('.psn-filters')?.focus({preventScroll:true})
    }
    this.syncRestoreFilters()
  }
  private clearFilters() {
    this.query='';this.selected.clear();this.updateToppings()
  }
  async revealNew(file:TFile) {
    const opt=this.plugin.options
    const cleared=!matchesNote(file.basename,'',opt.searchEnabled?this.query:'',
      this.app.metadataCache.getFileCache(file)?.frontmatter?.color,
      opt.colorEnabled && opt.filterEnabled?this.selected:noFilters)
    this.clearFilterMessage()
    const recovery:FilterRecovery|undefined=cleared?{folder:opt.folder,file,query:opt.searchEnabled?this.query:'',
      colors:opt.colorEnabled&&opt.filterEnabled?[...this.selected]:[],expanded:this.searchExpanded,ready:false}:undefined
    if(cleared)this.clearFilters()
    await this.start(file)
    const editing=this.edit
    if(cleared)this.showCreationFilterMessage(editing?.file===file?recovery:undefined)
    if(!editing || editing.file!==file || !this.contentEl.isConnected || editing.card.hidden) return false
    if(this.plugin.mobile){
      // After the filter-restoration banner changes the available list area,
      // align only our list. Native scrollIntoView can scroll past Done.
      editing.body.focus({preventScroll:true})
      editing.body.setSelectionRange(0,0)
      this.updateMobileLayout(true)
    }else{
      editing.card.scrollIntoView({block:'nearest'})
      editing.body.focus()
      editing.body.setSelectionRange(0,0)
    }
    return editing.body.ownerDocument.activeElement===editing.body
  }
  private async start(file: TFile,focusTitle=false) {
    if(this.plugin.draftsLoading){new Notice(tr('Draft recovery is loading. Try reopening the note shortly.','下書きを確認しています。少し待ってから開き直してください。'));return}
    if (this.plugin.locationBusy || this.plugin.locationsBlocked || this.plugin.isPromotionMoving(file)) return
    if (this.edit?.file === file) {if(this.plugin.mobile&&focusTitle)this.showMobileTitle();return}
    if (!await this.finish()) {if(this.plugin.mobile)this.edit?.body.focus({preventScroll:true});return}
    for (const view of this.plugin.views) {
      if (view.edit?.file === file && !await view.finish()) {
        view.contentEl.win.focus()
        view.edit?.body.focus()
        return
      }
    }
    if(this.plugin.mobile)this.plugin.warnDraftStorage()
    const text = await this.app.vault.read(file)
    if (this.app.vault.getFileByPath(file.path) !== file ||
        (file.parent?.isRoot() ? '' : file.parent?.path) !== this.plugin.options.folder) return
    if (!this.plugin.views.has(this) || this.plugin.isPromotionMoving(file) || this.edit || [...this.plugin.views].some(view => view.edit?.file === file)) return
    const card = this.cards.get(file) ?? this.card(file)
    card.onclick = null
    if(!this.plugin.mobile)card.querySelector('.psn-card-title')?.remove()
    card.querySelector('.psn-preview')?.remove()
    const head = card.querySelector<HTMLElement>('.psn-card-head')!
    const title = head.createEl('input', {cls:'psn-title', type:'text', value:file.basename,attr:{'aria-label':tr('Note title','付箋のタイトル')}})
    if(this.plugin.mobile){
      const row=head.querySelector<HTMLElement>('.psn-mobile-heading-row')!
      row.insertBefore(title,row.querySelector('.psn-mobile-pinned'))
      title.hidden=true
    }else head.insertBefore(title,head.querySelector('.psn-actions'))
    const body = card.createEl('textarea', {cls:'psn-body',attr:{'aria-label':tr('Note body','付箋の本文')}})
    body.rows = this.plugin.options.rows
    body.value = this.plugin.drafts.begin(file, splitNote(text).body)
    this.edit = { file, card, title, body }
    if(this.plugin.mobile){
      let compositionStartValue=body.value
      body.addEventListener('compositionstart',()=>{
        if(this.edit?.file!==file)return
        this.edit.bodyComposing=true
        compositionStartValue=body.value
        this.plugin.drafts.suspendComposition(file)
      })
      body.addEventListener('compositionend',()=>{
        if(this.edit?.file!==file)return
        this.edit.bodyComposing=false
        const draft=this.plugin.drafts.get(file)
        if(draft?draft.body!==body.value:compositionStartValue!==body.value)this.plugin.drafts.queue(file,body.value,this.plugin.options.delay)
        this.plugin.drafts.resumeComposition(file)
        this.plugin.scheduleColor(file)
      })
      body.addEventListener('focus',()=>{if(this.edit?.file===file)this.updateMobileLayout(true)})
      title.addEventListener('compositionstart',()=>{if(this.edit?.file===file)this.edit.titleComposing=true})
      title.addEventListener('compositionend',()=>{if(this.edit?.file===file)this.edit.titleComposing=false})
    }
    this.syncRestoreFilters()
    card.onkeydown = null
    card.tabIndex = -1
    body.oninput = () => {
      this.closePalette()
      this.plugin.drafts.queue(file, body.value, this.plugin.options.delay)
      this.plugin.scheduleColor(file)
    }
    title.oninput = () => {
      this.closePalette()
      this.plugin.scheduleColor(file)
    }
    title.onblur = () => {if(!this.plugin.mobile)this.commitTitle()}
    title.onkeydown = e => {
      if (!e.isComposing && e.key === 'Enter') {
        e.preventDefault()
        body.focus()
      }
    }
    this.status(file)
    if(this.plugin.mobile){
      this.expandedNote=file;this.syncMobileCards()
      if(focusTitle)this.showMobileTitle()
      else body.focus({preventScroll:true})
      this.updateMobileLayout(true)
    }else body.focus()
  }
  colorTitle(file: TFile) {
    if (this.edit?.file !== file || this.edit.titleComposing) return
    const name = this.edit.title.value.trim()
    if (!name || name === file.basename) return
    try {
      const path = pathFor(file.parent?.isRoot() ? '' : file.parent!.path, name)
      if (!this.app.vault.getAbstractFileByPath(path)) return name
    } catch {
      return
    }
  }
  private commitTitle() {
    if (!this.edit || this.edit.titleComposing) return
    const { file, title } = this.edit
    const name = title.value.trim()
    if (name === file.basename || name === title.dataset.committing) return
    title.dataset.committing = name
    this.plugin.drafts.run(file, async () => {
      const path = pathFor(file.parent?.isRoot() ? '' : file.parent!.path, name,
        tr('Invalid note name: ', 'ノート名が不正です：'))
      if (this.app.vault.getAbstractFileByPath(path)) throw Error(tr('Name already exists: ', '同名ファイルがあります：') + path)
      await this.plugin.renameDraftTitle(file,path)
    }).catch(error => {
      title.value = file.basename
      this.plugin.scheduleColor(file)
      this.plugin.report(error)
    }).finally(() => { delete title.dataset.committing })
  }
  async settleTitle(file?:TFile) {
    const editing=this.edit
    if(!editing || (file && editing.file!==file)) return true
    const requested=editing.title.value.trim()
    this.commitTitle()
    await this.plugin.drafts.run(editing.file,async()=>{})
    return editing.file.basename===requested && (!this.edit || this.edit!==editing || editing.title.value.trim()===requested)
  }
  async finishFile(file:TFile) { return this.edit?.file === file ? this.finish() : true }
  async finish() {
    const editing = this.edit
    if (!editing) return true
    if(editing.bodyComposing||editing.titleComposing)return false
    if(this.plugin.mobile){if(!await this.settleTitle(editing.file)||this.edit!==editing)return false}
    else this.commitTitle()
    const { file } = editing
    if (!await this.plugin.drafts.flush(file, 'save') || this.plugin.drafts.get(file)) return false
    this.plugin.finishColor(file)
    if (this.edit === editing) this.end(file,true)
    return true
  }
  private end(file:TFile,saved=false) {
    if (this.edit?.file !== file) return
    this.edit.card.querySelector('.psn-draft-context')?.remove()
    this.edit.card.querySelector('.psn-draft-backup-warning')?.remove()
    this.edit.title.remove()
    this.edit.body.remove()
    if(this.plugin.mobile){
      const heading=this.edit.card.querySelector<HTMLElement>('.psn-mobile-heading')
      if(heading)heading.hidden=false
      this.expandedNote=undefined
    }
    this.edit = undefined
    if(this.filterRecovery?.file===file){
      if(saved)this.filterRecovery.ready=true
      else this.clearFilterMessage()
    }
    this.syncRestoreFilters()
    if (this.plugin.views.has(this)) this.update(file)
    if(this.plugin.mobile)this.syncMobileCards()
  }
  discard(file: TFile) {
    this.closePalette()
    if (this.edit?.file === file) {
      if(this.plugin.mobile)this.end(file)
      else this.edit=undefined
    }
    if(this.filterRecovery?.file===file)this.clearFilterMessage()
    if(this.expandedNote===file)this.expandedNote=undefined
    this.syncRestoreFilters()
  }
  renamed(file: TFile) {
    this.closePalette()
    if (this.edit?.file === file && !this.edit.title.matches(':focus')) this.edit.title.value = file.basename
  }
  private confirmDiscard(file:TFile) {
    const draft=this.plugin.drafts.get(file),editing=this.edit
    if(this.discardDialog || !draft || draft.saving || editing?.file!==file)return
    const path=file.path,body=draft.body,issue=draft.issue
    const dialog=new ConfirmDraftDiscard(this.app,tr('The file contents will not change.','ファイルの内容は変わりません。'),()=>{
      if(this.edit!==editing || this.plugin.drafts.get(file)!==draft || draft.saving || draft.body!==body || draft.issue!==issue ||
        file.path!==path || this.app.vault.getFileByPath(path)!==file){
        this.plugin.report(tr('The note or draft changed. Review it again before discarding.','付箋や下書きが変わりました。内容を確認し直してください。'))
        return
      }
      this.plugin.drafts.cancel(file)
      this.end(file)
      if(editing.card.isConnected&&!editing.card.hidden)editing.card.focus({preventScroll:true})
    },confirmed=>{
      if(this.discardDialog===dialog)this.discardDialog=undefined
      if(!confirmed && this.edit===editing && editing.body.isConnected)
        editing.body.win.setTimeout(()=>{if(this.edit===editing)editing.body.focus({preventScroll:true})},0)
    })
    this.discardDialog=dialog
    dialog.open()
  }
  status(file: TFile) {
    const card = this.cards.get(file)
    if (!card) return
    const issue = this.plugin.drafts.get(file)?.issue
    const panel = card.querySelector<HTMLElement>('.psn-state')
    const context=card.querySelector<HTMLElement>('.psn-draft-context')
    const editing=this.edit?.file===file?this.edit:undefined
    const backupWarning=card.querySelector<HTMLElement>('.psn-draft-backup-warning')
    const warning=editing?this.plugin.draftBackupWarning:''
    if(editing&&warning){
      if(backupWarning){if(backupWarning.textContent!==warning)backupWarning.setText(warning)}
      else {
        const notice=card.createDiv({cls:'psn-draft-backup-warning',text:warning,attr:{role:'status'}})
        card.insertBefore(notice,editing.body)
      }
    }else backupWarning?.remove()
    const conflict = issue instanceof Conflict
    if(editing&&conflict){
      if(!context){
        const header=card.createDiv('psn-draft-context')
        card.insertBefore(header,editing.body)
        header.createEl('strong',{text:tr('Saving stopped. The file has changed elsewhere.','保存を停止しました。ファイルが別の場所で更新されています。')})
        header.createDiv({cls:'psn-comparison-label',text:tr('Your draft (editable)','自分の下書き（編集できます）')})
      }
      editing.body.setAttribute('aria-label',tr('Your draft (editable)','自分の下書き（編集できます）'))
    }else{
      context?.remove()
      if(editing)editing.body.setAttribute('aria-label',tr('Note body','付箋の本文'))
    }
    if (!issue) {
      panel?.remove()
      return
    }
    const state = panel ?? card.createDiv('psn-state')
    const kind = !editing ? 'badge' : conflict ? 'conflict' : issue
    if (state.dataset.kind === kind && (kind === 'badge' || !conflict ||
        state.querySelector<HTMLTextAreaElement>('.psn-other')?.value === issue.external.replace(/\r\n?/g,'\n'))) return
    if (kind === 'conflict' && state.dataset.kind !== 'conflict') {
      new Notice(tr('Phoenix: compare the two versions in the card.', 'Phoenix：編集が競合しました。カード内で両方の本文を確認してください。'))
    }
    state.dataset.kind = String(kind)
    state.empty()
    state.removeClass('psn-conflict')
    state.onclick = null
    state.onkeydown=null;state.removeAttribute('role');state.removeAttribute('tabindex')
    if (!editing) {
      state.setText(tr('Unsaved draft — open to recover','未保存の下書きあり：開いて復旧'))
      if(this.plugin.mobile){
        state.tabIndex=0;state.setAttribute('role','button');state.onclick=()=>this.start(file).catch(this.plugin.report)
        state.onkeydown=event=>{if(!event.isComposing&&(event.key==='Enter'||event.key===' ')){event.preventDefault();void this.start(file).catch(this.plugin.report)}}
      }
      return
    }
    state.onclick = event => event.stopPropagation()
    if (conflict) {
      state.addClass('psn-conflict')
      state.createEl('strong',{cls:'psn-comparison-label',text:tr('Current file (read-only)','現在のファイル（読み取り専用）')})
      const other = state.createEl('textarea', {cls:'psn-other',attr:{'aria-label':tr('Current file (read-only)','現在のファイル（読み取り専用）')}})
      other.readOnly = true
      other.value = issue.external
      other.rows = 5
    } else state.createEl('strong',{text:issue==='failed'?tr('Save failed — draft retained','保存失敗：下書きを保持中'):tr('Recovered draft','復旧した下書き')})
    const actions=state.createDiv('psn-conflict-actions')
    actions.createEl('button', {cls:'psn-keep', text:tr('Close and keep draft','下書きのまま閉じる')}).onclick = event => {
      event.stopPropagation()
      this.end(file)
    }
    const save = actions.createEl('button', {cls:conflict ? 'mod-cta psn-merge' : 'psn-retry',
      text:conflict ? tr('Save edited text','編集した本文で保存') : tr('Retry save','保存を再試行')})
    save.onclick = () => this.plugin.drafts.flush(file, conflict ? 'merge' : 'retry').catch(this.plugin.report)
    state.createDiv('psn-discard-action').createEl('button', {cls:'psn-use-file', text:tr('Discard draft…','下書きを破棄…')}).onclick = () => this.confirmDiscard(file)
  }
  private card(file: TFile) {
    const card = this.list.createDiv('psn-card')
    this.cards.set(file, card)
    card.dataset.path = file.path
    const head = card.createDiv('psn-card-head')
    if(this.plugin.mobile)this.createMobileHeader(file,head)
    else{
      this.observeHorizontalActions(head)
      head.createEl('strong',{cls:'psn-card-title',text:file.basename})
    }
    const actions = head.createDiv('psn-actions')
    if(this.plugin.mobile)this.observeHorizontalActions(actions)
    const paletteLabel = tr('Note color', 'ノートの色')
    const palette = actions.createEl('button', {
      cls:'clickable-icon psn-palette', attr:{title:paletteLabel,'aria-label':paletteLabel}
    })
    setIcon(palette, 'palette')
    palette.onclick = async event => {
      event.stopPropagation()
      if (!this.plugin.options.colorEnabled || this.plugin.locationBusy || this.plugin.locationsBlocked) return
      const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter
      const expected = colorSnapshot(frontmatter)
      const current = displayColor(frontmatter?.color)
      const path = file.path
      this.closePalette()
      const request = this.paletteRequest
      const valid = () => request === this.paletteRequest && palette.isConnected &&
        file.path === path && this.app.vault.getFileByPath(path) === file &&
        this.plugin.options.colorEnabled && !this.plugin.locationBusy && !this.plugin.locationsBlocked
      let recommended: NoteColor | undefined
      if (this.plugin.options.colorMode === 'suggest') {
        this.waitingFor = file
        recommended = await this.recommend(file, valid)
        if (request === this.paletteRequest) this.waitingFor = undefined
        if (!valid()) return
      }
      const menu = new Menu()
      this.paletteMenu = menu
      menu.onHide(() => {
        this.contentEl.win.setTimeout(() => {
          if (this.paletteMenu === menu) this.paletteMenu = undefined
        }, 0)
      })
      const addColor = (color: NoteColor, suggestion = false) => {
        const [en, ja] = colorNames[color]
        const label = createFragment()
        label.createSpan({cls:`psn-color-swatch psn-color-${color}`, attr:{'aria-hidden':'true'}})
        label.createSpan({text:suggestion ? tr(`Recommended color · ${en}`, `おすすめの色 · ${ja}`) : tr(en, ja)})
        menu.addItem(item => item.setTitle(label).setChecked(color === current).onClick(() => {
          if (!valid()) return
          void this.plugin.setNoteColor(file, path, expected, color).catch(this.plugin.report)
        }))
      }
      if (recommended && recommended !== current) addColor(recommended, true)
      for (const color of colors) addColor(color)
      menu.addSeparator()
      menu.addItem(item => item.setTitle(tr('Clear color', '色指定を解除')).onClick(() => {
        if (!valid()) return
        void this.plugin.setNoteColor(file, path, expected, null).catch(this.plugin.report)
      }))
      const box = palette.getBoundingClientRect()
      menu.showAtPosition({x:box.right, y:box.bottom}, palette.ownerDocument)
    }
    const action = (icon: string, label: string, run: () => Promise<void>) => {
      const button = actions.createEl('button', {cls:'clickable-icon psn-' + icon, attr:{title:label,'aria-label':label}})
      setIcon(button, icon)
      button.onclick = e => {
        e.stopPropagation()
        if (this.plugin.locationBusy || this.plugin.locationsBlocked) return
        run().catch(this.plugin.report)
      }
    }
    if(this.plugin.desktopAvailable)action('external-link', tr('Open this note in a separate window', 'この付箋を別窓で開く'), async () => {
      if (!await this.finish()) return
      await this.plugin.openNote(file, true)
    })
    action('book-open', tr('Open in main window', 'メイン画面で開く'), async () => {
      if (!await this.finish()) return
      await this.plugin.openNote(file, false)
    })
    action('trash-2', tr('Delete note', 'ノートを削除'), async () => {
      // One dialog and one deletion per note, across the sidebar and the detached list.
      if (confirming.has(file) || this.plugin.drafts.removing(file)) return
      new ConfirmTrash(this.app, file, () => !!this.plugin.drafts.get(file), () => { this.plugin.trash(file).catch(this.plugin.report) },this.plugin.mobile).open()
    })
    this.topActions(file,actions)
    this.updateColor(file)
    if (this.cards.size === 1 && this.contentEl.win !== window) {
      this.contentEl.win.requestAnimationFrame(() => this.plugin.resizeListMinimum())
    }
    return card
  }
  private async recommend(file: TFile, current: () => boolean): Promise<NoteColor | undefined> {
    const active = (): boolean => {
      try {
        return current()
      } catch {
        return false
      }
    }
    try {
      if (this.plugin.drafts.get(file)?.issue || !active()) return undefined
      return await new Promise(resolve => {
        let settled = false
        const win = this.contentEl.win
        const finish = (color?: NoteColor): void => {
          if (settled) return
          settled = true
          win.clearTimeout(timer)
          resolve(active() ? color : undefined)
        }
        const deadline = performance.now() + 50
        const timer = win.setTimeout(() => finish(), 50)
        void (async () => {
          try {
            const edit = this.edit
            let title = file.basename
            let body: string
            if (edit?.file === file) {
              title = edit.title.value
              body = edit.body.value
            } else {
              const text = await this.app.vault.cachedRead(file)
              if (settled || !active() || performance.now() > deadline) return
              body = splitNote(text).body
            }
            const color = colorForStrategy(this.plugin.options.colorStrategy,{title,body,noteId:file.path,previous:this.app.metadataCache.getFileCache(file)?.frontmatter?.color})
            finish(performance.now() > deadline || color === 'none' ? undefined : color)
          } catch {
            finish()
          }
        })()
      })
    } catch {
      return undefined
    }
  }

  closePalette() {
    this.paletteRequest++
    this.waitingFor = undefined
    this.paletteMenu?.hide()
    this.paletteMenu = undefined
  }

  private topActions(file:TFile,actions:HTMLElement) {
    const opt = this.plugin.options
    const optional = (key:string,enabled:boolean,icon:string,label:string,run:() => Promise<void>,pressed?:boolean) => {
      let el = actions.querySelector<HTMLButtonElement>('.psn-'+key)
      if (!enabled) {el?.remove();return}
      if (!el) {
        el = actions.createEl('button',{cls:'clickable-icon psn-'+key})
        setIcon(el,icon)
      }
      el.title = label
      el.setAttribute('aria-label',label)
      if (pressed !== undefined) el.setAttribute('aria-pressed',String(pressed))
      el.onclick = event => {
        event.stopPropagation()
        if (!this.plugin.locationBusy && !this.plugin.locationsBlocked) void run().catch(this.plugin.report)
      }
    }
    optional('copy',opt.bodyCopy,'copy',tr('Copy text','本文をコピー'),async () => {
      if (!this.plugin.options.bodyCopy) return
      const editing = [...this.plugin.views].find(v => v.edit?.file === file)?.edit
      const body = editing?.body.value ?? splitNote(await this.app.vault.read(file)).body
      if (!this.plugin.options.bodyCopy) return
      await copy(body)
      new Notice(tr('Text copied.','本文をコピーしました。'))
    })
    const pinned = this.pinSet.has(file.path)
    optional('note-pin',opt.pinEnabled,'pin',pinned ? tr('Unpin from top of list','一覧の先頭固定を解除') : tr('Pin to top of list','一覧の先頭に固定'),
      () => this.plugin.toggleNotePin(file),pinned)
    optional('archive',opt.archiveEnabled,'archive',tr('Archive note','付箋をアーカイブ'),() => this.plugin.moveArchive(file))
    optional('promote',opt.promotionEnabled,'folder-output',tr('Move to a regular note','正式ノートへ移動'),async()=>this.plugin.openPromotion(file))
    const ordered=['palette','external-link','book-open','copy','note-pin','archive','promote','trash-2']
      .map(key=>actions.querySelector('.psn-'+key)).filter((el):el is Element=>!!el)
    if(ordered.some((element,index)=>actions.children[index]!==element)){
      for(const element of ordered)actions.appendChild(element)
    }
    if(this.plugin.mobile)this.syncMobileCard(file)
    this.scheduleActionEdges()
  }
  private createMobileHeader(file:TFile,head:HTMLElement){
    const row=head.createDiv('psn-mobile-heading-row')
    const heading=row.createEl('button',{cls:'psn-card-title psn-mobile-heading',text:file.basename})
    heading.onclick=event=>{event.stopPropagation();void this.toggleMobileCard(file).catch(this.plugin.report)}
    const pin=row.createSpan({cls:'psn-mobile-pinned',attr:{'aria-label':tr('Pinned to the top','一覧の先頭に固定済み')}})
    pin.createSpan({text:tr('Pinned','固定')})
    const rename=row.createEl('button',{cls:'clickable-icon psn-mobile-name-edit',attr:{
      title:tr('Edit title','タイトルを編集'),'aria-label':tr('Edit title','タイトルを編集')}})
    setIcon(rename,'pencil')
    rename.onclick=event=>{event.stopPropagation();void this.start(file,true).catch(this.plugin.report)}
    const done=row.createEl('button',{cls:'psn-done mod-cta',text:tr('Done','完了'),attr:{'aria-label':tr('Save and finish editing','保存して編集を完了')}})
    done.onclick=event=>{
      event.stopPropagation()
      void this.finish().then(success=>{
        if(!success)this.edit?.body.focus({preventScroll:true})
      }).catch(this.plugin.report)
    }
    pin.hidden=rename.hidden=done.hidden=true
  }
  private async toggleMobileCard(file:TFile){
    if(!this.plugin.mobile||this.plugin.locationBusy||this.plugin.locationsBlocked)return
    if(this.edit?.file===file)return
    if(!await this.finish()){this.edit?.body.focus({preventScroll:true});return}
    this.expandedNote=this.expandedNote===file?undefined:file
    this.syncMobileCards()
  }
  private showMobileTitle(){
    const editing=this.edit
    if(!editing)return
    const heading=editing.card.querySelector<HTMLElement>('.psn-mobile-heading')
    if(heading)heading.hidden=true
    editing.title.hidden=false
    editing.title.focus()
  }
  private syncMobileCard(file:TFile){
    const card=this.cards.get(file)
    if(!card)return
    const editing=this.edit?.file===file
    const expanded=editing||this.expandedNote===file
    const heading=card.querySelector<HTMLButtonElement>('.psn-mobile-heading')
    if(heading){
      heading.setAttribute('aria-expanded',String(expanded))
      heading.setAttribute('aria-label',file.basename+' '+(editing?tr('Editing','編集中'):expanded?tr('Collapse actions','操作を閉じる'):tr('Expand actions','操作を表示')))
    }
    const actions=card.querySelector<HTMLElement>('.psn-actions')
    if(actions)actions.hidden=!expanded
    const pin=card.querySelector<HTMLElement>('.psn-mobile-pinned')
    if(pin)pin.hidden=!this.pinSet.has(file.path)
    const rename=card.querySelector<HTMLElement>('.psn-mobile-name-edit')
    if(rename)rename.hidden=!expanded
    const done=card.querySelector<HTMLElement>('.psn-done')
    if(done)done.hidden=!editing
  }
  private syncMobileCards(){
    if(!this.plugin.mobile)return
    for(const file of this.cards.keys())this.syncMobileCard(file)
    this.scheduleActionEdges()
  }
  private updateMobileLayout(force=false){
    if(!this.plugin.mobile)return
    const root=this.contentEl
    root.toggleClass('psn-mobile-wide',root.clientWidth>=600)
    const viewport=root.win.visualViewport
    const height=Math.round(viewport?.height??root.win.innerHeight)
    const listHeight=this.list.clientHeight
    const viewportTop=Math.round(viewport?.offsetTop??0)
    const listTop=Math.round(this.list.getBoundingClientRect().top)
    if(!force&&height===this.mobileViewportHeight&&listHeight===this.mobileListHeight&&
      viewportTop===this.mobileViewportTop&&listTop===this.mobileListTop)return
    this.mobileViewportHeight=height
    this.mobileListHeight=listHeight
    this.mobileViewportTop=viewportTop
    this.mobileListTop=listTop
    root.style.setProperty('--psn-mobile-viewport-height',height+'px')
    if(this.mobileViewportFrame!==undefined)root.win.cancelAnimationFrame(this.mobileViewportFrame)
    if(this.mobileViewportTimer!==undefined)root.win.clearTimeout(this.mobileViewportTimer)
    const alignEditor=()=>{
      const editing=this.edit
      if(!editing||!editing.body.isConnected){
        root.style.removeProperty('--psn-mobile-editor-height')
        root.style.removeProperty('--psn-mobile-editor-min-height')
        return
      }
      const done=editing.card.querySelector<HTMLElement>('.psn-done')
      if(!done||done.hidden)return
      const bounds=this.list.getBoundingClientRect()
      const viewportTop=viewport?.offsetTop??0
      const viewportBottom=viewportTop+(viewport?.height??root.win.innerHeight)
      const top=Math.max(bounds.top,viewportTop),bottom=Math.min(bounds.bottom,viewportBottom)
      if(bottom<=top)return
      const header=done.getBoundingClientRect()
      const beforeBody=editing.body.getBoundingClientRect().top-header.top
      const bodyOnly=mobileEditorBodyOnly(bottom-top,beforeBody,editing.body.ownerDocument.activeElement===editing.body)
      const minimum=mobileEditorShortMinimum(bottom-top)
      if(bodyOnly)root.style.setProperty('--psn-mobile-editor-min-height',minimum+'px')
      else root.style.removeProperty('--psn-mobile-editor-min-height')
      root.style.setProperty('--psn-mobile-editor-height',(bodyOnly?minimum:mobileEditorBodyLimit(bottom-top,beforeBody))+'px')
      // Only the list scrolls. When an extremely short keyboard leaves no room for both
      // the heading and one editable line, show the focused body; keyboard close restores Done.
      const body=editing.body.getBoundingClientRect()
      const delta=mobileEditorScroll(top,bottom,bodyOnly?body.top:done.getBoundingClientRect().top,body.bottom)
      if(Math.abs(delta)>1)this.list.scrollTop+=delta
    }
    this.mobileViewportFrame=root.win.requestAnimationFrame(()=>{
      this.mobileViewportFrame=undefined;alignEditor()
    })
    // Android WebView can pan to the textarea late in the keyboard animation,
    // including after the first geometry event. Use bounded settle checks only
    // after opening/focusing an editor or a viewport/list geometry change.
    // Ordinary typing and later manual scrolling do not trigger alignment.
    this.mobileViewportTimer=root.win.setTimeout(()=>{
      alignEditor()
      this.mobileViewportTimer=root.win.setTimeout(()=>{
        this.mobileViewportTimer=undefined;alignEditor()
      },360)
    },160)
  }
  private observeHorizontalActions(row:HTMLElement){
    row.addEventListener('scroll',()=>this.actionEdges(row),{passive:true})
    row.addEventListener('focusin',event=>{
      const target=event.target as HTMLElement|null
      if(target?.matches('button,.psn-title'))this.revealAction(row,target)
    })
  }
  private actionEdges(head:HTMLElement) {
    const remaining=head.scrollWidth-head.clientWidth
    head.toggleClass('psn-overflow-left',head.scrollLeft>1)
    head.toggleClass('psn-overflow-right',remaining-head.scrollLeft>1)
  }
  private revealAction(head:HTMLElement,target:HTMLElement) {
    const view=head.getBoundingClientRect(),rect=target.getBoundingClientRect()
    const remaining=head.scrollWidth-head.clientWidth
    const left=view.left+(head.scrollLeft>1?12:0),right=view.right-(remaining-head.scrollLeft>1?12:0)
    if(rect.left<left)head.scrollLeft+=rect.left-left
    else if(rect.right>right)head.scrollLeft+=rect.right-right
    this.actionEdges(head)
  }
  private scheduleActionEdges() {
    if(this.actionFrame!==undefined)return
    this.actionFrame=this.contentEl.win.requestAnimationFrame(()=>{
      this.actionFrame=undefined
      if(this.plugin.mobile&&this.tools&&!this.tools.hidden)this.actionEdges(this.tools)
      for(const card of this.cards.values()){
        if(!card.hidden){
          const head=card.querySelector<HTMLElement>(this.plugin.mobile?'.psn-actions':'.psn-card-head')
          if(head&&!head.hidden)this.actionEdges(head)
        }
      }
    })
  }
  minimumWidth() {
    const root = this.contentEl
    const card = root.querySelector<HTMLElement>('.psn-card')
    const actions = card?.querySelector<HTMLElement>('.psn-actions')
    const font = parseFloat(root.win.getComputedStyle(root).fontSize) || 16
    const opt = this.plugin.options
    const count = 3+Number(opt.colorEnabled)+Number(opt.bodyCopy)+Number(opt.pinEnabled)+Number(opt.archiveEnabled)+Number(opt.promotionEnabled)
    // While Obsidian re-enables a plugin its styles briefly disappear. The action container
    // then spans the entire row: its bounding box is not the intrinsic width of the buttons.
    const laidOut = actions && root.win.getComputedStyle(actions).display === 'flex'
    const widths = laidOut ? Array.from(actions.querySelectorAll('button')).filter(button => !button.hidden)
      .map(button => button.getBoundingClientRect().width).filter(n => n>0) : []
    const width = widths.length ? widths.reduce((sum,n)=>sum+n,0)+
      (widths.length-1)*(parseFloat(root.win.getComputedStyle(actions!).columnGap)||2) : count*26+Math.max(0,count-1)*2
    const insets = (el:HTMLElement | undefined | null) => {
      if (!el) return 0
      const s = root.win.getComputedStyle(el)
      return [s.paddingLeft,s.paddingRight,s.borderLeftWidth,s.borderRightWidth].reduce((sum,n) => sum+(parseFloat(n)||0),0)
    }
    // Chromium can report the previous window's viewport during detach; read only physical border insets,
    // never a transient outer-minus-inner delta as the next width (that would feed back on resize).
    const chrome = 16
    const viewInsets = insets(root.parentElement)
    // Do not use sidebar width as the window chrome estimate.
    return Math.ceil(6*font+width+(card?insets(card):26)+insets(root)+8+chrome+viewInsets+16)
  }
  updateToppings() {
    const opt = this.plugin.options
    if (!this.tools || !this.searchRow) return
    if (!opt.archiveEnabled || this.location !== opt.folder) this.archiveModal?.close()
    if (this.location !== opt.folder) { this.discardDialog?.close();this.clearFilterMessage();this.query = ''; this.searchExpanded = false; this.selected.clear();this.expandedNote=undefined }
    if(this.filterRecovery && ((this.filterRecovery.query&&!opt.searchEnabled)||(this.filterRecovery.colors.length&&!(opt.colorEnabled&&opt.filterEnabled))))this.clearFilterMessage()
    this.syncRestoreFilters()
    const searchGeneration=++this.searchGeneration
    this.location = opt.folder
    this.pinSet = new Set(opt.pinEnabled ? opt.notePins : [])
    this.filterPopup?.close(false)
    this.sortMenu?.hide()
    // Keep the current query visible whenever it applies; never filter on a hidden query.
    const inputHadFocus = this.searchRow.contains(this.contentEl.ownerDocument.activeElement)
    this.tools.empty()
    this.searchRow.empty()
    this.searchRow.hidden = true
    if (opt.searchEnabled) {
      const openLabel = tr('Show search','検索欄を表示')
      const closeLabel = tr('Close search and clear text filter','検索欄を閉じて検索を解除')
      const trigger = this.tools.createEl('button',{cls:'clickable-icon psn-search-toggle',attr:{title:openLabel,'aria-label':openLabel}})
      setIcon(trigger,'search')
      const input = this.searchRow.createEl('input',{type:'search',cls:'psn-search',value:this.query,
        attr:{placeholder:tr('Find by title or text','タイトル・本文を検索'),'aria-label':tr('Search notes','付箋を検索')}})
      const close = this.searchRow.createEl('button',{cls:'clickable-icon psn-search-close',attr:{title:closeLabel,'aria-label':closeLabel}})
      setIcon(close,'x')
      const sync = () => {
        this.searchRow!.hidden = !this.searchExpanded
        trigger.setAttribute('aria-expanded',String(this.searchExpanded))
        trigger.title = this.searchExpanded ? closeLabel : openLabel
        trigger.setAttribute('aria-label',trigger.title)
      }
      const closeSearch = () => {
        this.clearFilterMessage();this.searchExpanded = false
        this.query = input.value = ''
        sync();this.filterAll();trigger.focus({preventScroll:true})
      }
      const search = () => {
        if(searchGeneration!==this.searchGeneration || !input.isConnected)return
        this.clearFilterMessage();this.query=input.value;this.filterAll()
      }
      trigger.onclick = () => {
        if (this.searchExpanded) closeSearch()
        else { this.searchExpanded = true;sync();input.focus() }
      }
      close.onclick = closeSearch
      input.oninput = input.onchange = search
      input.addEventListener('search',search)
      input.onkeydown = event => {
        if (!this.plugin.mobile && event.key === 'Escape' && !event.isComposing) {event.preventDefault();event.stopPropagation();closeSearch()}
      }
      if (this.query) this.searchExpanded = true
      sync()
      if (inputHadFocus && this.searchExpanded) input.focus({preventScroll:true})
    }
    if (opt.colorEnabled && opt.filterEnabled) {
      const label=tr('Filter by color','色フィルター')
      const trigger=this.tools.createEl('button',{cls:'clickable-icon psn-filters',attr:{
        'aria-label':label,title:label,'aria-haspopup':'menu','aria-expanded':'false'}})
      setIcon(trigger,'list-filter')
      const badge=this.plugin.mobile?trigger.createSpan({cls:'psn-filter-count',attr:{'aria-hidden':'true'}}):undefined
      const state=() => {
        const count=this.selected.size
        const text=count ? tr(`Filter by color (${count} selected)`,`色フィルター（${count}色選択中）`) : label
        trigger.setAttribute('aria-label',text);trigger.title=text
        trigger.toggleClass('psn-filter-active',count>0)
        if(badge){badge.hidden=count===0;badge.setText(String(count))}
      }
      state()
      const choices:Array<[string,string]>=[['',tr('All colors (clear filter)','すべて（絞り込みを解除）')],['none',tr('No color','色なし')]]
      for (const key of colors) choices.push([key,tr(...colorNames[key])])
      trigger.onclick=()=>{
        if (this.filterPopup) {this.filterPopup.close(true);return}
        this.filterPopup=new FilterPopup(trigger,choices,label,this.selected,()=>{this.clearFilterMessage();state();this.filterAll()},()=>{this.filterPopup=undefined},this.plugin.mobile)
      }
    }
    if (opt.sortEnabled) {
      const choices:Array<[SortOrder,string]>=[['updated',tr('Recently updated','更新が新しい順')],
        ['created',tr('Recently created','作成が新しい順')],['title',tr('Title','タイトル順')]]
      const current=choices.find(([value])=>value===opt.order)?.[1] ?? choices[0][1]
      const label=tr('Sort notes: ','並べ替え：')+current
      const trigger=this.tools.createEl('button',{cls:'clickable-icon psn-sort',attr:{
        title:label,'aria-label':label,'aria-haspopup':'menu','aria-expanded':'false'}})
      setIcon(trigger,'list-ordered')
      trigger.onclick=e=>{
        e.stopPropagation()
        this.filterPopup?.close(false);this.sortMenu?.hide()
        const menu=this.sortMenu=new Menu()
        for(const [value,name] of choices) {
          const title=createFragment()
          title.createSpan({cls:'psn-sort-choice',text:name,attr:{'data-order':value,'data-current':String(value===opt.order)}})
          menu.addItem(item=>item.setTitle(title).setChecked(value===opt.order).onClick(()=>{
            if (!this.plugin.options.sortEnabled) return
            void this.plugin.configure({order:value}).then(()=>
              this.tools?.querySelector<HTMLButtonElement>('.psn-sort')?.focus({preventScroll:true})).catch(this.plugin.report)
          }))
        }
        trigger.setAttribute('aria-expanded','true')
        menu.onHide(()=>{trigger.setAttribute('aria-expanded','false');if(this.sortMenu===menu)this.sortMenu=undefined})
        const rect=trigger.getBoundingClientRect()
        menu.showAtPosition({x:rect.left,y:rect.bottom+2},trigger.ownerDocument)
      }
    }
    if (opt.archiveEnabled) {
      const label = tr('Archived notes','アーカイブ一覧')
      const open = this.tools.createEl('button',{cls:'clickable-icon psn-open-archive',attr:{title:label,'aria-label':label}})
      setIcon(open,'archive')
      open.onclick = () => {
        if (!this.plugin.options.archiveEnabled) return
        this.archiveModal?.close()
        this.archiveModal = new ArchiveModal(this.plugin,opt.folder)
        this.archiveModal.open()
      }
    }
    this.tools.hidden = !this.tools.childElementCount
    for (const [file,card] of this.cards) {
      this.topActions(file,card.querySelector<HTMLElement>('.psn-actions')!)
      this.update(file)
    }
    this.filterAll()
  }
  private filterOne(file:TFile,card:HTMLElement) {
    const opt = this.plugin.options
    card.hidden = this.edit?.file!==file && !matchesNote(file.basename,this.plugin.drafts.get(file)?.body ?? this.plugin.index.bodies.get(file) ?? '',
      opt.searchEnabled ? this.query : '',this.app.metadataCache.getFileCache(file)?.frontmatter?.color,
      opt.colorEnabled && opt.filterEnabled ? this.selected : noFilters)
    if(this.plugin.mobile&&card.hidden&&this.expandedNote===file){this.expandedNote=undefined;this.syncMobileCard(file)}
    if(!card.hidden)this.scheduleActionEdges()
  }
  private filterAll() {
    for (const [file,card] of this.cards) this.filterOne(file,card)
    this.updateEmpty()
  }
  updateColors() {
    if (!this.plugin.options.colorEnabled) this.paletteMenu?.hide()
    for (const file of this.cards.keys()) this.updateColor(file)
  }
  updateColor(file: TFile) {
    const card = this.cards.get(file)
    if (!card) return
    const enabled = this.plugin.options.colorEnabled
    card.toggleClass('psn-colored', enabled)
    const palette = card.querySelector<HTMLButtonElement>('.psn-palette')
    if (palette) palette.hidden = !enabled
    if (enabled) card.dataset.color = displayColor(this.app.metadataCache.getFileCache(file)?.frontmatter?.color)
    else delete card.dataset.color
    if (this.plugin.options.colorEnabled && this.plugin.options.filterEnabled && this.selected.size) {
      this.filterOne(file,card);this.updateEmpty()
    }
  }
  async refresh() {
    const revision = ++this.revision
    const { index, options } = this.plugin
    this.loadFailed = false
    if (this.plugin.locationsBlocked) {
      index.clear()
      this.cards.clear()
      this.list.empty()
      this.updateEmpty()
      this.updateLocations()
      return
    }
    try {
      await index.load(options.folder)
    } catch (error) {
      if (revision === this.revision) {
        this.loadFailed = true
        this.cards.clear()
        this.list.empty()
        this.updateEmpty()
      }
      throw error
    }
    if (revision !== this.revision) return
    this.setPreview()
    for (const file of this.cards.keys()) if (!index.bodies.has(file)) this.update(file)
    for (const file of [...index.bodies.keys()].sort((a,b) => b.stat.mtime - a.stat.mtime)) this.update(file)
    this.updateEmpty()
  }
  setPreview() {
    this.list.style.setProperty('--psn-lines', String(this.plugin.options.preview))
  }
  update(file: TFile) {
    const body = this.plugin.index.bodies.get(file)
    const existing = this.cards.get(file)
    if (body === undefined) {
      existing?.remove()
      this.cards.delete(file)
      this.discard(file)
      this.updateEmpty()
      return
    }
    const card = existing ?? this.card(file)
    card.dataset.path = file.path
    this.filterOne(file,card)
    const editing = this.edit?.file === file
    if (!editing) {
      const head = card.querySelector<HTMLElement>('.psn-card-head')!
      let title = card.querySelector<HTMLElement>('.psn-card-title')
      if (!title) {
        title = head.createEl('strong', {cls:'psn-card-title'})
        head.insertBefore(title, head.querySelector('.psn-actions'))
      }
      const preview = card.querySelector<HTMLElement>('.psn-preview') ?? card.createDiv('psn-preview')
      title.textContent = file.basename
      preview.textContent = body
      card.tabIndex = this.plugin.mobile?-1:0
      card.setAttribute('aria-label', tr(`Edit ${file.basename}`, `${file.basename}を編集`))
      if(this.plugin.mobile){
        card.onclick=null;card.onkeydown=null
        preview.tabIndex=0;preview.setAttribute('role','button')
        preview.setAttribute('aria-label',tr('Edit note text','本文を編集'))
        const editPreview=()=>{
          const selection=preview.win.getSelection()
          if(selection&&!selection.isCollapsed&&selection.anchorNode&&preview.contains(selection.anchorNode))return
          void this.start(file).catch(this.plugin.report)
        }
        preview.onclick=event=>{event.stopPropagation();editPreview()}
        preview.onkeydown=event=>{
          if(event.isComposing||event.target!==preview||(event.key!=='Enter'&&event.key!==' '))return
          event.preventDefault();editPreview()
        }
        this.syncMobileCard(file)
      }else{
        card.onclick = () => this.start(file).catch(this.plugin.report)
        card.onkeydown = event => {
          if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return
          event.preventDefault()
          this.start(file).catch(this.plugin.report)
        }
      }
      this.status(file)
    }
    this.updateEmpty()
    // Older Electron builds cannot move an active editor without blurring it.
    const moving = this.list as HTMLElement & {
      moveBefore(node: Node, reference: Node | null): void
    }
    if (editing && !moving.moveBefore) return
    const mtime = file.stat.mtime
    const compare = (el:Element) => {
      const other = this.app.vault.getFileByPath((el as HTMLElement).dataset.path || '')
      return other ? compareNotes(file,other,this.plugin.options.sortEnabled ? this.plugin.options.order : 'updated',this.pinSet) : 0
    }
    card.dataset.mtime = String(mtime)
    const previous = card.previousElementSibling
    const next = card.nextElementSibling
    if ((!previous || compare(previous) >= 0) &&
        (!next || compare(next) <= 0)) return
    let before = this.list.firstElementChild
    while (before && (before === card || compare(before) >= 0)) {
      before = before.nextElementSibling
    }
    if (editing) {
      moving.moveBefore(card, before)
    }
    else this.list.insertBefore(card, before)
  }
  private updateEmpty() {
    if (this.loadFailed) {
      this.empty?.remove()
      this.empty = this.list.createDiv('psn-empty')
      this.empty.dataset.kind='load-failed'
      this.empty.createEl('strong', {text:tr(
        'Could not load this save location',
        'この保存先の一覧を読み込めませんでした')})
      this.empty.createDiv({text:tr(
        'The save location is unchanged. Reopen the list or select the location again to retry.',
        '保存先は変更していません。一覧を開き直すか保存先を選び直して再試行してください。')})
      return
    }
    if (this.plugin.locationsBlocked) {
      this.empty?.remove()
      this.empty = this.list.createDiv('psn-empty')
      this.empty.dataset.kind='blocked'
      this.empty.createEl('strong', {text:tr('Repair save locations in settings', '設定で保存先を修復してください')})
      this.empty.createDiv({text:tr(
        'The unreadable saved configuration was left unchanged.',
        '読み込めない保存設定は変更せず保持しています。')})
      return
    }
    const query=this.plugin.options.searchEnabled?this.query.trim():''
    const count=this.plugin.options.colorEnabled&&this.plugin.options.filterEnabled?this.selected.size:0
    if ((query||count) && this.cards.size && ![...this.cards.values()].some(card => !card.hidden)) {
      if (!this.empty) this.empty = this.list.createDiv('psn-empty')
      const message=query&&count?tr(`No notes match “${query}” and the ${count} selected colors.`,`「${query}」と選択中の${count}色に一致する付箋はありません。`):
        query?tr(`No notes match “${query}”.`,`「${query}」に一致する付箋はありません。`):
          tr(`No notes match the ${count} selected colors.`,`選択中の${count}色に一致する付箋はありません。`)
      if(this.empty.dataset.kind==='filtered' && this.empty.querySelector('strong')?.textContent===message)return
      this.empty.dataset.kind='filtered'
      this.empty.empty()
      this.empty.createEl('strong',{text:message})
      this.empty.createEl('button',{cls:'psn-clear-filters',text:tr('Clear filters','絞り込みを解除')}).onclick=()=>{
        this.clearFilterMessage()
        this.clearFilters()
        const first=[...this.cards.values()].find(card=>!card.hidden)
        first?.focus({preventScroll:true})
      }
      return
    }
    if (this.plugin.index.bodies.size) {
      this.empty?.remove()
      this.empty = undefined
      return
    }
    if (this.empty?.dataset.kind==='empty') return
    this.empty?.remove()
    this.empty = this.list.createDiv('psn-empty')
    this.empty.dataset.kind='empty'
    this.empty.createEl('strong', {text:tr('No notes here yet', 'まだ付箋がありません')})
    this.empty.createDiv({text:tr(
      'Use the plus button above to create one in this folder.',
      '上の＋ボタンから、この保存先に作成できます。')})
  }
  updateLocations() {
    const select = this.folderSelect
    if (!select) return
    select.empty()
    for (const folder of this.plugin.options.folders) {
      const label = folder || tr('/ (Vault root)','/（Vault 直下）')
      select.createEl('option', {value:folder, text:label, attr:{title:folder || label}})
    }
    select.value = this.plugin.options.folder
    select.title = this.plugin.options.folder || tr('/ (Vault root)','/（Vault 直下）')
    select.setAttribute('aria-label', tr('Save location: ', '保存先：') + select.title)
    this.setLocationBusy(this.plugin.locationBusy)
  }
}
