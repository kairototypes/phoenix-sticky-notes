import { App, ItemView, Menu, Modal, moment, Notice, requireApiVersion, setIcon, TFile, WorkspaceLeaf } from 'obsidian'
import { Conflict, legacyDefaultNoteName, pathFor, splitNote, uniquePath } from './logic'
import { colors, colorSnapshot, displayColor, type NoteColor } from './colors'
import { predict } from './color-intent'
import type Phoenix from './main'
import { languageIsJapanese, tr } from './settings'

export const viewType = 'phoenix-sticky-notes'

const confirming = new WeakSet<TFile>()
const colorNames: Record<NoteColor, [string, string]> = {
  accent:['Accent','アクセント'], red:['Red','赤'], orange:['Orange','オレンジ'],
  yellow:['Yellow','黄'], green:['Green','緑'], cyan:['Cyan','シアン'], blue:['Blue','青'],
  purple:['Purple','紫'], pink:['Pink','ピンク'], gray:['Gray','グレー']
}
class ConfirmTrash extends Modal {
  constructor(app: App, private file: TFile, private hasDraft: () => boolean, private confirm: () => void) {
    super(app)
    confirming.add(file)
  }
  onOpen() {
    this.modalEl.addClass('psn-trash-dialog')
    this.setTitle(tr('Delete this sticky note?', 'この付箋を削除しますか？'))
    this.contentEl.createEl('p', {text:this.file.path})
    this.contentEl.createEl('p', {text:tr(
      'The original note will also be deleted, not just hidden. If Obsidian moves it to trash, you can restore it there. If it is permanently deleted, Phoenix cannot undo this.',
      'この付箋の元のノートも削除されます。表示だけを消す操作ではありません。Obsidianがゴミ箱を使う設定なら、そこから戻せます。完全削除の設定ではPhoenixから元に戻せません。')})
    if (this.hasDraft()) this.contentEl.createEl('p',{text:tr(
      'Unsaved edits will also be discarded if deletion succeeds.',
      '保存していない編集内容も、削除が成功すると破棄されます。')})
    const actions = this.contentEl.createDiv('modal-button-container')
    actions.createEl('button', {text:tr('Cancel','キャンセル')}).onclick = () => this.close()
    actions.createEl('button', {cls:'mod-warning psn-confirm', text:tr('Delete note','ノートを削除')}).onclick = () => {
      this.close()
      this.confirm()
    }
  }
  onClose() {
    confirming.delete(this.file)
  }
}

export class NotesView extends ItemView {
  private list!: HTMLElement
  private pin?: HTMLButtonElement
  private folderSelect?: HTMLSelectElement
  private addButton?: HTMLButtonElement
  private empty?: HTMLElement
  private cards = new Map<TFile, HTMLElement>()
  private loadFailed = false
  private edit?: { file:TFile, card:HTMLElement, title:HTMLInputElement, body:HTMLTextAreaElement }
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
    const bar = root.createDiv('psn-bar')
    bar.createEl('strong', {text:'Phoenix'})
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
    barActions.createEl('button', {
      cls:'psn-add', text:'Add',
      attr:{title:tr('Add note','付箋を追加'),'aria-label':tr('Add note','付箋を追加')}
    }).onclick = () => this.add().catch(this.plugin.report)
    this.addButton = bar.querySelector<HTMLButtonElement>('.psn-add') ?? undefined
    if (this.leaf.getContainer().win === window) {
      const label = tr('Open note list in a separate window', '付箋一覧を別窓で開く')
      const detach = barActions.createEl('button', {
        cls:'psn-detach', text:'Detach', attr:{title:label,'aria-label':label}
      })
      detach.onclick = () => this.plugin.detach()
    } else {
      this.pin = barActions.createEl('button', {cls:'psn-pin'})
      setIcon(this.pin, 'pin')
      this.pin.onclick = () => this.plugin.configure({ pinned: !this.plugin.options.pinned })
      this.updatePin()
      const more = barActions.createEl('button', {
        cls:'clickable-icon psn-list-menu',
        attr:{title:tr('Window actions', '別窓の操作'), 'aria-label':tr('Window actions', '別窓の操作')}
      })
      setIcon(more, 'ellipsis')
      more.onclick = event => {
        const menu = new Menu()
        menu.addItem(item => item.setTitle(tr('Sleep forever…', '永遠の眠りにつく…'))
          .setIcon('moon').onClick(() => this.plugin.confirmSleepForever()))
        menu.showAtMouseEvent(event)
      }
    }
    this.list = root.createDiv('psn-list')
    this.plugin.views.add(this)
    this.plugin.opened(this.leaf)
    this.registerDomEvent(root.ownerDocument, 'pointerdown', e => {
      if (this.waitingFor) this.closePalette()
      if (!this.edit || e.composedPath().includes(this.edit.card)) return
      if (this.paletteMenu && Array.from(root.ownerDocument.querySelectorAll('.menu'))
        .some(menu => e.composedPath().includes(menu))) return
      const dialog = root.ownerDocument.querySelector('.psn-trash-dialog')
      if (!dialog || !e.composedPath().includes(dialog)) this.finish().catch(this.plugin.report)
    }, true)
    this.registerDomEvent(root.win, 'keydown', e => {
      if ((this.paletteMenu || this.waitingFor) && e.key === 'Escape' && !e.isComposing) {
        e.preventDefault()
        e.stopPropagation()
        this.closePalette()
        return
      }
      if (!this.edit || e.isComposing || !e.composedPath().includes(this.edit.card)) return
      if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
        e.preventDefault()
        e.stopPropagation()
        this.finish().catch(this.plugin.report)
      }
    }, true)
    await this.refresh()
  }
  async onClose() {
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
      tr(`Always on top: ${enabled ? 'on' : 'off'}`, `常に最前面：${enabled ? '有効' : '無効'}`)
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
    await this.plugin.withLocation(async () => {
      if (this.plugin.locationBusy || this.plugin.locationsBlocked) return
      if (!await this.finish()) return
      const { folder, template, prefix, dateFormat } = this.plugin.options
      const { vault, fileManager } = this.app
      const parent = folder ? vault.getFolderByPath(folder) ?? await vault.createFolder(folder) : vault.getRoot()
      let file: TFile
      if (!template) {
        file = requireApiVersion('1.16.0')
          ? await fileManager.createNewNote({parent})
          : await vault.create(uniquePath(folder, legacyDefaultNoteName(languageIsJapanese()),
            path => !!vault.getAbstractFileByPath(path)), '')
      } else {
        const name = template.replace(/\{prefix\}|\{date\}/g, token => token === '{prefix}' ? prefix : moment.utc().local().format(dateFormat))
        file = await vault.create(uniquePath(folder, name, path => !!vault.getAbstractFileByPath(path),
          tr('Invalid note name: ', 'ノート名が不正です：')), '')
      }
      await this.start(file)
    })
  }
  private async start(file: TFile) {
    if (this.plugin.locationBusy || this.plugin.locationsBlocked) return
    if (this.edit?.file === file) return
    if (!await this.finish()) return
    for (const view of this.plugin.views) {
      if (view.edit?.file === file && !await view.finish()) {
        view.contentEl.win.focus()
        view.edit?.body.focus()
        return
      }
    }
    const text = await this.app.vault.read(file)
    if (this.app.vault.getFileByPath(file.path) !== file ||
        (file.parent?.isRoot() ? '' : file.parent?.path) !== this.plugin.options.folder) return
    if (!this.plugin.views.has(this) || this.edit || [...this.plugin.views].some(view => view.edit?.file === file)) return
    const card = this.cards.get(file) ?? this.card(file)
    card.onclick = null
    card.querySelector('.psn-card-title')?.remove()
    card.querySelector('.psn-preview')?.remove()
    const head = card.querySelector<HTMLElement>('.psn-card-head')!
    const title = head.createEl('input', {cls:'psn-title', type:'text', value:file.basename})
    const actions = head.querySelector('.psn-actions')!
    head.insertBefore(title, actions)
    const body = card.createEl('textarea', {cls:'psn-body'})
    body.rows = this.plugin.options.rows
    body.value = this.plugin.drafts.begin(file, splitNote(text).body)
    this.edit = { file, card, title, body }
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
    title.onblur = () => this.commitTitle()
    title.onkeydown = e => {
      if (!e.isComposing && e.key === 'Enter') {
        e.preventDefault()
        body.focus()
      }
    }
    this.status(file)
    body.focus()
  }
  colorTitle(file: TFile) {
    if (this.edit?.file !== file) return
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
    if (!this.edit) return
    const { file, title } = this.edit
    const name = title.value.trim()
    if (name === file.basename || name === title.dataset.committing) return
    title.dataset.committing = name
    this.plugin.drafts.run(file, async () => {
      const path = pathFor(file.parent?.isRoot() ? '' : file.parent!.path, name,
        tr('Invalid note name: ', 'ノート名が不正です：'))
      if (this.app.vault.getAbstractFileByPath(path)) throw Error(tr('Name already exists: ', '同名ファイルがあります：') + path)
      await this.app.fileManager.renameFile(file, path)
    }).catch(error => {
      title.value = file.basename
      this.plugin.scheduleColor(file)
      this.plugin.report(error)
    }).finally(() => { delete title.dataset.committing })
  }
  async finish() {
    const editing = this.edit
    if (!editing) return true
    this.commitTitle()
    const { file } = editing
    if (!await this.plugin.drafts.flush(file, 'save') || this.plugin.drafts.get(file)) return false
    this.plugin.finishColor(file)
    if (this.edit === editing) this.end(file)
    return true
  }
  private end(file:TFile) {
    if (this.edit?.file !== file) return
    this.edit.title.remove()
    this.edit.body.remove()
    this.edit = undefined
    if (this.plugin.views.has(this)) this.update(file)
  }
  discard(file: TFile) {
    this.closePalette()
    if (this.edit?.file === file) this.edit = undefined
  }
  renamed(file: TFile) {
    this.closePalette()
    if (this.edit?.file === file && !this.edit.title.matches(':focus')) this.edit.title.value = file.basename
  }
  status(file: TFile) {
    const card = this.cards.get(file)
    if (!card) return
    const issue = this.plugin.drafts.get(file)?.issue
    const panel = card.querySelector<HTMLElement>('.psn-state')
    if (!issue) {
      panel?.remove()
      return
    }
    const state = panel ?? card.createDiv('psn-state')
    const conflict = issue instanceof Conflict
    const kind = this.edit?.file !== file ? 'badge' : conflict ? 'conflict' : issue
    if (state.dataset.kind === kind && (kind === 'badge' || !conflict ||
        state.querySelector<HTMLTextAreaElement>('.psn-other')?.value === issue.external.replace(/\r\n?/g,'\n'))) return
    if (kind === 'conflict' && state.dataset.kind !== 'conflict') {
      new Notice(tr('Phoenix: compare the two versions in the card.', 'Phoenix：編集が競合しました。カード内で両方の本文を確認してください。'))
    }
    state.dataset.kind = kind
    state.empty()
    state.removeClass('psn-conflict')
    state.onclick = null
    if (this.edit?.file !== file) {
      state.setText(tr('Unsaved draft — open to recover','未保存の下書きあり：開いて復旧'))
      return
    }
    state.onclick = event => event.stopPropagation()
    state.createEl('strong', {text:conflict ? tr('Conflict: current file below','競合：現在のファイル本文') :
      issue === 'failed' ? tr('Save failed — draft retained','保存失敗：下書きを保持中') : tr('Recovered draft','復旧した下書き')})
    if (conflict) {
      state.addClass('psn-conflict')
      const other = state.createEl('textarea', {cls:'psn-other'})
      other.readOnly = true
      other.value = issue.external
      other.rows = 5
    }
    const save = state.createEl('button', {cls:conflict ? 'psn-merge' : 'psn-retry',
      text:conflict ? tr('Save edited text','編集欄の本文を保存') : tr('Retry save','保存を再試行')})
    save.onclick = () => this.plugin.drafts.flush(file, conflict ? 'merge' : 'retry').catch(this.plugin.report)
    state.createEl('button', {cls:'psn-use-file', text:tr('Discard draft and use file','下書きを破棄してファイルを採用')}).onclick = () => {
      if (this.plugin.drafts.get(file)?.saving) return
      this.plugin.drafts.cancel(file)
      this.end(file)
    }
    state.createEl('button', {cls:'psn-keep', text:tr('Keep draft','下書きのまま閉じる')}).onclick = event => {
      event.stopPropagation()
      this.end(file)
    }
  }
  private card(file: TFile) {
    const card = this.list.createDiv('psn-card')
    this.cards.set(file, card)
    card.dataset.path = file.path
    const head = card.createDiv('psn-card-head')
    head.createEl('strong', {cls:'psn-card-title', text:file.basename})
    const actions = head.createDiv('psn-actions')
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
    action('external-link', tr('Open this note in a separate window', 'この付箋を別窓で開く'), async () => {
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
      new ConfirmTrash(this.app, file, () => !!this.plugin.drafts.get(file), () => { this.plugin.trash(file).catch(this.plugin.report) }).open()
    })
    this.updateColor(file)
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
            const color = predict(title, body)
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
    const editing = this.edit?.file === file
    if (!editing) {
      const head = card.querySelector<HTMLElement>('.psn-card-head')!
      let title = card.querySelector<HTMLElement>('.psn-card-title')
      if (!title) {
        title = head.createEl('strong', {cls:'psn-card-title'})
        head.insertBefore(title, head.querySelector('.psn-actions'))
      }
      const preview = card.querySelector('.psn-preview') ?? card.createDiv('psn-preview')
      title.textContent = file.basename
      preview.textContent = body
      card.tabIndex = 0
      card.setAttribute('aria-label', tr(`Edit ${file.basename}`, `${file.basename}を編集`))
      card.onclick = () => this.start(file).catch(this.plugin.report)
      card.onkeydown = event => {
        if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        this.start(file).catch(this.plugin.report)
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
    card.dataset.mtime = String(mtime)
    const previous = card.previousElementSibling
    const next = card.nextElementSibling
    if ((!previous || Number(previous.getAttribute('data-mtime')) >= mtime) &&
        (!next || Number(next.getAttribute('data-mtime')) <= mtime)) return
    let before = this.list.firstElementChild
    while (before && (before === card || Number(before.getAttribute('data-mtime')) >= mtime)) {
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
      this.empty.createEl('strong', {text:tr('Repair save locations in settings', '設定で保存先を修復してください')})
      this.empty.createDiv({text:tr(
        'The unreadable saved configuration was left unchanged.',
        '読み込めない保存設定は変更せず保持しています。')})
      return
    }
    if (this.plugin.index.bodies.size) {
      this.empty?.remove()
      this.empty = undefined
      return
    }
    if (this.empty) return
    this.empty = this.list.createDiv('psn-empty')
    this.empty.createEl('strong', {text:tr('No notes here yet', 'まだ付箋がありません')})
    this.empty.createDiv({text:tr(
      'Use Add above to create one in this folder.',
      '上の「Add」から、この保存先に作成できます。')})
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
