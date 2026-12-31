import {
  AbstractInputSuggest, App, getLanguage, moment, Notice, Platform, PluginSettingTab, requireApiVersion, Setting, TFolder
} from 'obsidian'
import type { EventRef, SettingDefinitionItem } from 'obsidian'
import { legacyDefaultNoteName } from './logic'
import { mobileMode } from './platform'
import type Phoenix from './main'
import { colorModeDescriptions, colorStrategyDescriptions, availableSettings, settingsRendererFor, type SettingSpec } from './setting-definitions'
import { validRange } from './revival'
import { folderSuggestionValues } from './locations'
import {
  normalizeColorMode, normalizeColorStrategy, type ColorMode, type ColorStrategy
} from './color-strategies'

import { archiveFor, toppingDefaults, validateArchive } from './toppings'

export const defaults = {
  ...toppingDefaults,
  folder: '', folders: [''] as string[], template: '', prefix: 'Sticky-', dateFormat: 'YYYY-MM-DD-HHmmss',
  preview: 2, rows: 10, delay: 100, popupWidth: 600, popupHeight: 600, width: 360, height: 600,
  sidebar: true, startup: false, pinned: true, popupPinned: true, colorEnabled: true,
  colorMode: 'off' as ColorMode, colorStrategy: 'content' as ColorStrategy,
  mode: true, min: 30, max: 300, farewell: true, flame: 'subtle'
}
export type Options = typeof defaults
export function languageIsJapanese() {
  const language = requireApiVersion('1.8.7') ? getLanguage() : moment.locale()
  return language.startsWith('ja')
}
export function tr(en: string, ja: string) {
  return languageIsJapanese() ? ja : en
}
export function filenameExample(template: string, prefix: string, dateFormat: string) {
  return template.replace(/\{prefix\}|\{date\}/g, token =>
    token === '{prefix}' ? prefix : moment.utc().local().format(dateFormat))
}

type DisableControl = { setDisabled(disabled:boolean): unknown }
type Dependent = (enabled:boolean) => void

function folderDisplayPath(path: string) {
  return path || '/'
}

function folderValidationMessage(error: unknown) {
  const value = error instanceof Error ? error.message : ''
  if (value.includes('already in the list')) {
    return tr('This save location is already registered.', 'この保存先は登録済みです。')
  }
  if (value.includes('changed in another view')) {
    return tr('The save location changed in another view. Review it and try again.',
      'この保存先は別の画面で変更されました。再表示してやり直してください。')
  }
  if (value.includes('last save location')) {
    return tr('The last save location cannot be removed.', '最後の保存先は登録から外せません。')
  }
  if (value.includes('file conflicts') || value.includes('既存ファイルとの衝突')) {
    return tr('A file conflicts with this save location path. Choose a folder path.',
    '保存先パスに既存ファイルとの衝突があります。フォルダのパスを選んでください。')
  }
  if (value.includes('cannot be blank') || value.includes('Invalid vault-relative folder')) {
    return tr('Enter a valid Vault-relative folder path. Use / for Vault root.',
      'Vault 内の有効な相対フォルダを入力してください。直下は / を使います。')
  }
  return tr('The save location could not be changed. Please try again.',
    '保存先を変更できませんでした。もう一度やり直してください。')
}

export class FolderInputSuggest extends AbstractInputSuggest<string> {
  private mobile=mobileMode(Platform)
  private mobileItem?:HTMLElement
  private mobileContainer?:HTMLElement
  private placementFrame?:number
  constructor(
    app: App,
    private input: HTMLInputElement,
    private paths: () => string[],
    private choose: (value?:string) => void
  ) {
    super(app, input)
    this.limit = 50
  }
  protected getSuggestions(query: string) {
    return folderSuggestionValues(this.paths(), query, this.limit)
  }
  renderSuggestion(value: string, element: HTMLElement) {
    element.setText(value ? value : tr('/ (Vault root)', '/（Vault 直下）'))
    element.title = folderDisplayPath(value)
    if(this.mobile){
      this.mobileItem=element
      if(this.placementFrame===undefined)this.placementFrame=this.input.win.requestAnimationFrame(()=>{
        this.placementFrame=undefined;this.placeMobile()
      })
    }
  }
  open(){
    super.open()
    if(this.mobile){
      this.input.win.visualViewport?.addEventListener('resize',this.repositionMobile)
      this.input.win.visualViewport?.addEventListener('scroll',this.placeMobile)
      this.placeMobile()
    }
  }
  close(){
    if(this.mobile){
      const win=this.input.win
      win.visualViewport?.removeEventListener('resize',this.repositionMobile)
      win.visualViewport?.removeEventListener('scroll',this.placeMobile)
      if(this.placementFrame!==undefined)win.cancelAnimationFrame(this.placementFrame)
      this.placementFrame=undefined
      const container=this.mobileContainer
      if(container){
        container.removeClass('psn-mobile-folder-suggest')
        for(const key of ['--psn-suggest-left','--psn-suggest-top','--psn-suggest-height','--psn-suggest-width'])container.style.removeProperty(key)
      }
      this.mobileItem=this.mobileContainer=undefined
    }
    super.close()
  }
  private repositionMobile=()=>{
    const viewport=this.input.win.visualViewport,r=this.input.getBoundingClientRect()
    if(viewport&&(r.bottom>viewport.offsetTop+viewport.height||r.top<viewport.offsetTop))
      this.input.scrollIntoView({block:'nearest'})
    this.placeMobile()
  }
  private placeMobile=()=>{
    if(!this.mobileItem?.isConnected)return
    const container=this.mobileItem.closest<HTMLElement>('.suggestion-container')
    if(!container)return
    const win=this.input.win,v=win.visualViewport
    const top=v?.offsetTop??0,left=v?.offsetLeft??0,h=v?.height??win.innerHeight,w=v?.width??win.innerWidth
    if(h<=0||w<=0)return
    const r=this.input.getBoundingClientRect(),below=top+h-r.bottom-4,above=r.top-top-4
    this.mobileContainer=container
    container.addClass('psn-mobile-folder-suggest')
    container.style.setProperty('--psn-suggest-height',Math.max(44,Math.min(h-8,Math.max(below,above)))+'px')
    container.style.setProperty('--psn-suggest-width',Math.max(44,w-8)+'px')
    const view=container.getBoundingClientRect()
    const x=Math.max(left+4,Math.min(r.left,left+w-view.width-4))
    const y=below>=view.height?r.bottom+2:Math.max(top+4,Math.min(r.top-view.height-2,top+h-view.height-4))
    container.style.setProperty('--psn-suggest-left',x+'px')
    container.style.setProperty('--psn-suggest-top',y+'px')
  }
  selectSuggestion(value: string, event: MouseEvent | KeyboardEvent) {
    event.preventDefault()
    if ('key' in event && !this.input.value.trim()) {
      this.close()
      this.choose()
      return
    }
    this.setValue(folderDisplayPath(value))
    this.close()
    this.choose(value)
  }
}

export class Preferences extends PluginSettingTab {
  private dependent = new Set<Dependent>()
  private colorDependent = new Set<Dependent>()
  private strategyDependent = new Set<(enabled:boolean, mode:ColorMode) => void>()
  private archiveDependent = new Set<(enabled:boolean) => void>()
  private example?: Setting
  private exampleChanges: Partial<Pick<Options,'template'|'prefix'|'dateFormat'>> = {}
  private folderCache?: string[]
  private folderEvents: EventRef[] = []
  private folderCleanups = new Set<() => void>()
  private folderSuggests = new Set<FolderInputSuggest>()
  private folderDraft?: string
  private folderEdits = new Map<string,string>()
  private folderErrors = new Map<string | undefined,string>()
  private folderInputKeys = new WeakMap<HTMLInputElement,string | undefined>()

  constructor(private plugin: Phoenix) {
    super(plugin.app, plugin)
    this.containerEl.addClass('psn-settings')
    this.containerEl.toggleClass('psn-settings-mobile',plugin.mobile)
    plugin.register(() => this.disposeFolders(true))
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return availableSettings(this.plugin.desktopAvailable).map(section => ({
      type:'group',
      id:section.id,
      heading:tr(section.en, section.ja),
      cls:'psn-setting-group-' + section.id,
      items:section.items.map(spec => ({
        id:spec.id,
        name:tr(spec.en, spec.ja),
        desc:this.description(spec),
        aliases:[spec.id, spec.en, spec.ja, ...(spec.key ? [spec.key] : []),...(spec.keys??[]),
          ...(spec.key === 'folders' ? ['folder','Notes folder','保存先フォルダ'] : []),
          ...(spec.kind==='range' ? ['Shortest time before reopening','Longest time before reopening',
            '再表示までの最短時間（秒）','再表示までの最長時間（秒）'] : [])],
        render:(setting:Setting) => this.renderSetting(setting, spec, true)
      }))
    }))
  }

  refresh() {
    if (!this.containerEl.isConnected) return
    const renderer = settingsRendererFor(requireApiVersion('1.13.0'))
    if (requireApiVersion('1.13.0') && renderer === 'definitions') this.update()
    else this.display()
  }

  display() {
    this.disposeFolders(false)
    const root = this.containerEl
    root.empty()
    root.addClass('psn-settings')
    root.toggleClass('psn-settings-mobile',this.plugin.mobile)
    this.dependent.clear()
    this.colorDependent.clear()
    this.strategyDependent.clear()
    this.example = undefined
    this.exampleChanges = {}
    for (const section of availableSettings(this.plugin.desktopAvailable)) {
      new Setting(root).setHeading().setName(tr(section.en, section.ja))
      for (const spec of section.items) {
        const setting = new Setting(root).setName(tr(spec.en, spec.ja))
        const description = this.description(spec)
        if (description) setting.setDesc(description)
        this.renderSetting(setting, spec, false)
      }
    }
    this.updateMode(this.plugin.options.mode)
  }

  hide() {
    this.disposeFolders(true)
    super.hide()
  }

  private description(spec: SettingSpec) {
    if (spec.id === 'color-mode') return tr(...colorModeDescriptions[this.plugin.options.colorMode])
    if (spec.id === 'color-strategy') return tr(...colorStrategyDescriptions[this.plugin.options.colorStrategy])
    if (spec.id === 'rescue') return this.rescueDescription()
    if (spec.id === 'name-example') return this.exampleDescription()
    if(spec.kind==='range')return this.waitSummaryText()
    return spec.desc ? tr(spec.desc[0], spec.desc[1]) : undefined
  }

  private exampleDescription() {
    const options = {...this.plugin.options, ...this.exampleChanges}
    if (options.template) {
      return tr(`Example: ${filenameExample(options.template, options.prefix, options.dateFormat)}.md`,
        `生成例: ${filenameExample(options.template, options.prefix, options.dateFormat)}.md`)
    }
    if (requireApiVersion('1.16.0')) {
      return tr('Blank template: Obsidian’s standard new-note naming is used.',
        'テンプレート空欄：Obsidian の標準名で新規ノートを作成します。')
    }
    return tr(`Blank template: starts with ${legacyDefaultNoteName(false)}.md, then adds numbering for collisions.`,
      `テンプレート空欄：「${legacyDefaultNoteName(true)}.md」から開始し、同名時に連番を付けます。`)
  }

  private rescueDescription() {
    const count = this.plugin.orphans.length
    if(this.plugin.draftBackupWarning)return this.plugin.draftBackupWarning+' '+tr('Unmatched drafts in this session: '+count,'この起動中の復旧先不明の下書き：'+count+'件。')
    return count
      ? tr(`${count} draft(s) could not be matched to a note.`,
        `元のノートが見つからない下書きが${count}件あります。`)
      : tr('None. Drafts are kept here when their note was renamed, moved or deleted while Phoenix was not running, or deleted while typing.',
        'ありません。Phoenix の停止中に元のノートが改名・移動・削除された下書きや、削除中に入力した本文はここに保持されます。')
  }

  private updateExample(): void {
    if (!this.example) return
    this.example.setDesc(this.exampleDescription())
  }

  private apply(change: Partial<Options>) {
    void this.plugin.configure(change).catch(this.plugin.report)
  }

  private modeDependent(setting: Setting, control: DisableControl) {
    setting.settingEl.addClass('psn-mode-dependent')
    const update = (enabled:boolean) => { control.setDisabled(!enabled); setting.settingEl.hidden = !enabled }
    update(this.plugin.options.mode)
    this.dependent.add(update)
    return () => this.dependent.delete(update)
  }

  private updateMode(enabled: boolean) {
    this.containerEl.toggleClass('psn-mode-off', !enabled)
    this.dependent.forEach(update => update(enabled))
  }

  private waitSummaryText() {
    const {min,max}=this.plugin.options
    return min===max?tr(`Reopens after ${min} seconds`,`${min}秒後に再表示`):
      tr(`Reopens after ${min}–${max} seconds`,`${min}〜${max}秒後に再表示`)
  }
  private renderSetting(setting: Setting, spec: SettingSpec, definitions: boolean) {
    setting.setClass('psn-' + spec.id)
    setting.settingEl.toggleClass('psn-settings-mobile',this.plugin.mobile)
    if (spec.id === 'rescue') setting.setClass('psn-rescue-setting')
    if(spec.featureGroupStart)setting.setClass('psn-feature-group-start')
    this.containerEl.toggleClass('psn-mode-off', !this.plugin.options.mode)
    const options = this.plugin.options
    let cleanup: (() => void) | undefined
    switch (spec.kind) {
      case 'toggle':
        setting.addToggle(control => {
          const key = spec.key as 'mode'|'startup'|'sidebar'|'pinned'|'popupPinned'|'farewell'|'colorEnabled'|'bodyCopy'|'pinEnabled'|'archiveEnabled'|'sortEnabled'|'filterEnabled'|'searchEnabled'|'quickMemoEnabled'|'promotionEnabled'
          control.setValue(options[key]).onChange(value => {
            this.apply({ [key]:value })
            if (key === 'mode') this.updateMode(value)
            if (key === 'archiveEnabled') this.archiveDependent.forEach(update => update(value))
            if (key === 'colorEnabled') {
              this.colorDependent.forEach(update => update(value))
              this.strategyDependent.forEach(update => update(value, options.colorMode))
            }
          })
          if (spec.modeDependent) cleanup = this.modeDependent(setting, control)
          if (key === 'filterEnabled') {
            const update = (enabled:boolean) => { setting.settingEl.hidden = !enabled; control.setDisabled(!enabled) }
            update(options.colorEnabled)
            this.colorDependent.add(update)
            cleanup = () => this.colorDependent.delete(update)
          }
        })
        break
      case 'number':
        setting.addText(text => {
          const key = spec.key as 'preview'|'rows'|'delay'|'width'|'height'|'popupWidth'|'popupHeight'|'min'|'max'
          text.setValue(String(options[key]))
          const input = text.inputEl
          input.type = 'number'
          input.min = String(spec.minimum ?? 1)
          input.onchange = () => {
            const value = input.valueAsNumber
            const next = { ...options, [key]:value }
            if (!Number.isSafeInteger(value) || value < (spec.minimum ?? 1) || !validRange(next.min, next.max)) {
              input.value = String(options[key])
              new Notice(tr('Invalid integer or wait range (min ≤ max)', '整数または待機範囲（最短≦最長）が不正です'))
              return
            }
            this.apply({ [key]:value })
          }
          if (spec.modeDependent) cleanup = this.modeDependent(setting, text)
        })
        break
      case 'range': {
        setting.infoEl.addClass('psn-wait-summary')
        setting.descEl.addClass('psn-wait-example')
        setting.setDesc(this.waitSummaryText())
        const fields=setting.controlEl.createDiv('psn-wait-fields')
        const cleanups:(()=>void)[]=[]
        for(const key of ['min','max'] as const){
          if(key==='max')fields.createSpan({cls:'psn-range-separator',text:'〜',attr:{'aria-hidden':'true'}})
          const group=fields.createDiv('psn-'+key+' psn-wait-field')
          group.createSpan({cls:'psn-range-label',text:key==='min'?tr('Shortest','最短'):tr('Longest','最長')})
          setting.addText(text=>{
            const input=text.inputEl
            group.appendChild(input)
            text.setValue(String(options[key]))
            input.type='number';input.min='1'
            input.setAttribute('aria-label',key==='min'?tr('Shortest time before reopening (seconds)','再表示までの最短時間（秒）'):tr('Longest time before reopening (seconds)','再表示までの最長時間（秒）'))
            input.onchange=()=>{
              const value=input.valueAsNumber,next={...this.plugin.options,[key]:value}
              if(!Number.isSafeInteger(value)||!validRange(next.min,next.max)){
                input.value=String(this.plugin.options[key]);new Notice(tr('Invalid integer or wait range (min ≤ max)','整数または待機範囲（最短≦最長）が不正です'));return
              }
              void this.plugin.configure({[key]:value}).then(()=>setting.descEl.setText(this.waitSummaryText())).catch(error=>{
                input.value=String(this.plugin.options[key]);this.plugin.report(error)
              })
            }
            cleanups.push(this.modeDependent(setting,text))
          })
        }
        cleanup=()=>cleanups.forEach(fn=>fn())
        break
      }
      case 'text':
        setting.addText(text => {
          const key = spec.key as 'template'|'prefix'|'dateFormat'
          text.setValue(options[key])
          text.inputEl.onchange = () => {
            let value = text.getValue().trim()
            this.exampleChanges[key] = value
            this.apply({ [key]:value })
            this.updateExample()
          }
          text.inputEl.oninput = () => {
            const value = text.getValue()
            this.exampleChanges[key] = value
            this.apply({ [key]:value })
            this.updateExample()
          }
        })
        break
      case 'folders':
        this.renderFolders(setting)
        break
      case 'dropdown':
        setting.addDropdown(menu => {
          const choices = Object.fromEntries(Object.entries(spec.choices ?? {}).map(
            ([value, names]) => [value, tr(names[0], names[1])]))
          menu.addOptions(choices)
          if (spec.key === 'colorMode') {
            setting.setDesc(tr(...colorModeDescriptions[options.colorMode]))
            const update = (enabled:boolean) => {
              setting.settingEl.hidden = !enabled
              menu.setDisabled(!enabled)
            }
            menu.setValue(options.colorMode).onChange(value => {
              const mode = normalizeColorMode(value)
              if (!menu.selectEl.disabled) {
                setting.setDesc(tr(...colorModeDescriptions[mode]))
                this.apply({ colorMode:mode })
                this.strategyDependent.forEach(update => update(options.colorEnabled, mode))
              }
            })
            update(options.colorEnabled)
            this.colorDependent.add(update)
            cleanup = () => this.colorDependent.delete(update)
          } else if (spec.key === 'colorStrategy') {
            setting.setDesc(tr(...colorStrategyDescriptions[options.colorStrategy]))
            let bulkButton: HTMLButtonElement | undefined
            setting.addButton(button => {
              bulkButton = button.buttonEl
              button.setClass('psn-bulk-color').setButtonText(tr(
                'Color existing notes too','既存の付箋にも色を付ける')).onClick(() => {
                if (menu.selectEl.disabled) return
                const strategy = normalizeColorStrategy(menu.getValue())
                if (strategy !== this.plugin.options.colorStrategy) {
                  new Notice(tr('Wait for the color strategy to finish saving.',
                    '色付けの方式を保存してから、もう一度お試しください。'))
                  return
                }
                const names = spec.choices?.[strategy]
                this.plugin.confirmBulkColor(names ? tr(names[0],names[1]) : strategy)
              })
            })

            const update = (enabled:boolean, mode:ColorMode) => {
              setting.settingEl.hidden = !enabled || mode === 'off'
              menu.setDisabled(!enabled || mode === 'off')
              if (bulkButton) bulkButton.hidden = bulkButton.disabled = !enabled || mode !== 'auto'
            }
            menu.setValue(options.colorStrategy).onChange(value => {
              if (!menu.selectEl.disabled) {
                const strategy = normalizeColorStrategy(value)
                setting.setDesc(tr(...colorStrategyDescriptions[strategy]))
                this.apply({colorStrategy:strategy})
              }
            })
            update(options.colorEnabled, options.colorMode)
            this.strategyDependent.add(update)
            cleanup = () => this.strategyDependent.delete(update)
          } else {
            menu.setValue(options.flame).onChange(value => this.apply({ flame:value }))
            if (spec.modeDependent) cleanup = this.modeDependent(setting, menu)
          }
        })
        break
      case 'example':
        this.example = setting
        setting.setClass('psn-name-example')
        cleanup = () => {
          if (this.example === setting) this.example = undefined
        }
        this.updateExample()
        break
      case 'action':
        setting.setDesc(this.rescueDescription())
        setting.addButton(button => button.setButtonText(tr('Review', '確認する'))
          .setDisabled(!this.plugin.orphans.length).onClick(() => this.plugin.openRescue()))
        break
    }
    return cleanup
  }

  private renderFolders(setting: Setting) {
    this.ensureFolderEvents()
    const list = setting.controlEl.createDiv('psn-folder-list')
    const closeRows = () => {
      this.folderCleanups.forEach(cleanup => cleanup())
      this.folderCleanups.clear()
      list.empty()
    }
    const render = () => {
      closeRows()
      const addButton = (row: HTMLElement) => {
        const add = row.createEl('button', {
          cls:'clickable-icon psn-folder-add',
          attr:{title:tr('Add a save location input','保存先入力欄を追加'),
            'aria-label':tr('Add a save location input','保存先入力欄を追加')}
        })
        add.setAttribute('type','button')
        add.createSpan().setText('+')
        add.disabled = this.folderDraft !== undefined
        add.onclick = () => {
          this.folderDraft = ''
          render()
          list.querySelector<HTMLInputElement>('.psn-folder-draft input')?.focus()
        }
      }
      this.plugin.options.folders.forEach((path, index) => {
        const entry = list.createDiv('psn-folder-entry')
        const row = entry.createDiv('psn-folder-row')
        const input = row.createEl('input', {
          cls:'psn-folder-input', type:'text', value:this.folderEdits.get(path) ?? folderDisplayPath(path),
          attr:{title:folderDisplayPath(path), 'aria-label':tr('Notes folder','保存先フォルダ')}
        })
        const archiveLabel = row.createEl('label',{cls:'psn-archive-field'})
        archiveLabel.createSpan({text:tr('Archive destination','アーカイブ先')})
        const archive = archiveLabel.createEl('input',{cls:'psn-archive-path',type:'text',
          value:archiveFor(path,this.plugin.options.archiveFolders),
          attr:{'aria-label':tr('Archive destination','アーカイブ先'),title:tr('Archive destination','アーカイブ先')}})
        const showArchive = (enabled:boolean) => { archiveLabel.hidden = archive.hidden = archive.disabled = !enabled;row.toggleClass('psn-with-archive',enabled) }
        showArchive(this.plugin.options.archiveEnabled)
        this.archiveDependent.add(showArchive)
        this.folderCleanups.add(() => this.archiveDependent.delete(showArchive))
        let archiveEdit=0,archiveDirty=false
        let archiveTimer:number|undefined,archivePendingValue:string|undefined
        const cancelArchiveTimer=()=>{if(archiveTimer!==undefined){archive.win.clearTimeout(archiveTimer);archiveTimer=undefined}}
        const commitArchive = (selected?:string,explicit=false) => {
          cancelArchiveTimer()
          if(archive.disabled)return
          if(selected!==undefined) {archive.value=folderDisplayPath(selected);archiveDirty=true}
          if(!archiveDirty&&!explicit)return
          archiveDirty=false
          const value=archive.value
          if(value===archivePendingValue)return
          const version=++archiveEdit
          if(archivePendingValue===undefined&&value===archiveFor(path,this.plugin.options.archiveFolders)){archive.removeAttribute('aria-invalid');return}
          archivePendingValue=value
          void this.plugin.setArchiveDestination(path,value).then(() => {
            if(version!==archiveEdit || archive.value!==value)return
            archive.value=archiveFor(path,this.plugin.options.archiveFolders)
            archive.removeAttribute('aria-invalid')
          }).catch(cause => {
            if(version===archiveEdit)archive.setAttribute('aria-invalid','true')
            this.plugin.report(cause)
          }).finally(()=>{if(archivePendingValue===value)archivePendingValue=undefined})
        }
        const archivePaths=()=>this.availableFolders().filter(folder=>{
          try { validateArchive(path,folder,this.plugin.options.folders);return true } catch { return false }
        })
        const archiveSuggest=new FolderInputSuggest(this.app,archive,archivePaths,value=>commitArchive(value,true))
        this.folderSuggests.add(archiveSuggest)
        const closeDisabledArchive=(enabled:boolean)=>{if(!enabled){cancelArchiveTimer();archiveSuggest.close()}}
        this.archiveDependent.add(closeDisabledArchive)
        archive.oninput=()=>{archiveEdit++;archiveDirty=true;archive.removeAttribute('aria-invalid')}
        archive.onfocus=cancelArchiveTimer
        const commitEnter=(event:KeyboardEvent)=>{
          event.preventDefault();archiveSuggest.close();commitArchive(undefined,true);archive.blur()
        }
        // No matching suggestions: Enter is for a new path, including an
        // intentional blank (restore the default). Consume it before the
        // suggestion component handles its keyboard navigation.
        const freePathEnter=(event:KeyboardEvent)=>{
          if(event.key!=='Enter'||event.isComposing)return
          if(archive.value.trim()&&folderSuggestionValues(archivePaths(),archive.value,1).length)return
          event.stopImmediatePropagation();commitEnter(event)
        }
        archive.addEventListener('keydown',freePathEnter,true)
        archive.onkeydown=event=>{
          if(event.isComposing || event.defaultPrevented)return
          if(event.key==='Enter')commitEnter(event)
          if(event.key==='Escape')archiveSuggest.close()
        }
        // A native change event can also occur on clearing a text field
        // midway through replacement. Never persist from that event.
        // A deliberate blur, Enter, or explicit candidate selection commits.
        archive.onblur=()=>{
          cancelArchiveTimer()
          archiveTimer=archive.win.setTimeout(()=>{
            archiveTimer=undefined
            if(archive.ownerDocument.activeElement===archive)return
            archiveSuggest.close();commitArchive()
          },0)
        }
        const archiveObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
          if(entries.some(entry=>!entry.isIntersecting))archiveSuggest.close()
        }):undefined
        archiveObserver?.observe(archive)
        this.folderCleanups.add(()=>{
          if(archiveTimer!==undefined)commitArchive()
          archiveSuggest.close();this.folderSuggests.delete(archiveSuggest)
          archive.removeEventListener('keydown',freePathEnter,true)
          this.archiveDependent.delete(closeDisabledArchive);archiveObserver?.disconnect()
        })
        if (index === 0) addButton(row)
        else row.createSpan({cls:'psn-folder-spacer'})
        const error = entry.createDiv('psn-folder-error')
        error.setAttribute('role','status')
        this.bindFolderInput(input, path, error, () =>
          this.plugin.replaceLocation(index, path, input.value), () => {
            this.folderEdits.delete(path)
            this.folderErrors.delete(path)
            this.refresh()
          })
        const remove = row.createEl('button', {
          cls:'clickable-icon psn-folder-remove',
          attr:{title:tr('Remove from registered save locations','登録済み保存先から外す'),
            'aria-label':tr('Remove from registered save locations','登録済み保存先から外す')}
        })
        remove.setAttribute('type','button')
        remove.disabled = this.plugin.options.folders.length === 1
        remove.createSpan().setText('−')
        remove.onclick = () => {
          void this.applyFolders(
            () => this.plugin.removeLocation(index, path), () => {
              this.folderEdits.delete(path)
              this.folderErrors.delete(path)
              this.refresh()
            }, input, error)
        }
      })
      if (!this.plugin.options.folders.length) {
        const row = list.createDiv('psn-folder-row')
        row.createSpan({cls:'psn-folder-spacer'})
        addButton(row)
      }
      if (this.folderDraft === undefined) return
      const entry = list.createDiv('psn-folder-entry psn-folder-draft')
      const row = entry.createDiv('psn-folder-row')
      const input = row.createEl('input', {
        cls:'psn-folder-input', type:'text', value:this.folderDraft,
        attr:{placeholder:tr('Folder path (/ = Vault root)','フォルダパス（直下は /）'),
          'aria-label':tr('New notes folder','新しい保存先フォルダ')}
      })
      row.createSpan({cls:'psn-folder-spacer'})
      const error = entry.createDiv('psn-folder-error')
      error.setAttribute('role','status')
      this.bindFolderInput(input, undefined, error,
        () => this.plugin.addLocation(input.value), () => {
          this.folderDraft = undefined
          this.folderErrors.delete(undefined)
          this.refresh()
        })
      const cancel = row.createEl('button', {
        cls:'clickable-icon psn-folder-remove',
        attr:{title:tr('Cancel new save location','新しい保存先の入力を取消'),
          'aria-label':tr('Cancel new save location','新しい保存先の入力を取消')}
      })
      cancel.setAttribute('type','button')
      cancel.createSpan().setText('−')
      cancel.onclick = () => {
        this.folderDraft = undefined
        this.folderErrors.delete(undefined)
        render()
      }
    }
    render()
  }

  private bindFolderInput(
    input: HTMLInputElement,
    original: string | undefined,
    error: HTMLElement,
    change: () => Promise<void>,
    render: () => void
  ) {
    let composing = false
    let pending = false
    this.folderInputKeys.set(input, original)
    const previousError = this.folderErrors.get(original)
    if (previousError) {
      error.setText(previousError)
      input.setAttribute('aria-invalid','true')
    }
    const clearError = () => {
      this.folderErrors.delete(original)
      error.setText('')
      input.removeAttribute('aria-invalid')
    }
    const commit = async (selected?: string) => {
      if (composing || pending) return
      if (selected !== undefined) input.value = folderDisplayPath(selected)
      if (original === undefined) this.folderDraft = input.value
      else this.folderEdits.set(original, input.value)
      if (!input.value.trim()) {
        this.folderError(Error('Save location cannot be blank'), input, error)
        return
      }
      pending = true
      try {
        await this.applyFolders(change, render, input, error)
      } finally {
        pending = false
      }
    }
    const suggest = new FolderInputSuggest(this.app, input, () => this.availableFolders(),
      value => { void commit(value) })
    this.folderSuggests.add(suggest)
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || composing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        suggest.close()
        if (original === undefined) {
          this.folderDraft = undefined
          this.folderErrors.delete(undefined)
          render()
        } else {
          input.value = folderDisplayPath(original)
          this.folderEdits.delete(original)
          clearError()
        }
      } else if (event.key === 'Enter' && !event.defaultPrevented) {
        event.preventDefault()
        void commit()
      }
    }
    const inputChanged = () => {
      clearError()
      if (original === undefined) this.folderDraft = input.value
      else this.folderEdits.set(original, input.value)
    }
    const compositionStart = () => { composing = true }
    const compositionEnd = () => {
      composing = false
      inputChanged()
    }
    const blankEnter = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.isComposing || composing || input.value.trim()) return
      event.preventDefault()
      event.stopImmediatePropagation()
      void commit()
    }
    const blur = () => { window.setTimeout(() => suggest.close(), 0) }
    input.addEventListener('keydown', blankEnter, true)
    input.addEventListener('keydown', keydown)
    input.addEventListener('input', inputChanged)
    input.addEventListener('compositionstart', compositionStart)
    input.addEventListener('compositionend', compositionEnd)
    input.addEventListener('blur', blur)
    const observer = typeof IntersectionObserver==='function'?new IntersectionObserver(entries => {
      if (entries.some(entry => !entry.isIntersecting)) suggest.close()
    }):undefined
    observer?.observe(input)
    this.folderCleanups.add(() => {
      suggest.close()
      this.folderSuggests.delete(suggest)
      observer?.disconnect()
      input.removeEventListener('keydown', blankEnter, true)
      input.removeEventListener('keydown', keydown)
      input.removeEventListener('input', inputChanged)
      input.removeEventListener('compositionstart', compositionStart)
      input.removeEventListener('compositionend', compositionEnd)
      input.removeEventListener('blur', blur)
    })
  }

  private availableFolders() {
    if (!this.folderCache) {
      this.folderCache = ['', ...this.app.vault.getAllFolders(false)
        .map(folder => folder.path)
        .filter(Boolean)]
    }
    return this.folderCache
  }

  private invalidateFolderCache() {
    this.folderCache = undefined
    this.folderSuggests.forEach(suggest => suggest.close())
  }

  private ensureFolderEvents() {
    if (this.folderEvents.length) return
    const folder = (file: unknown) => {
      if (file instanceof TFolder) this.invalidateFolderCache()
    }
    this.folderEvents = [
      this.app.vault.on('create', folder),
      this.app.vault.on('rename', folder),
      this.app.vault.on('delete', folder)
    ]
  }

  private closeFolderInputs() {
    this.folderCleanups.forEach(cleanup => cleanup())
    this.folderCleanups.clear()
  }

  private disposeFolders(clearState: boolean) {
    this.closeFolderInputs()
    this.folderSuggests.forEach(suggest => suggest.close())
    this.folderSuggests.clear()
    this.folderEvents.forEach(ref => this.app.vault.offref(ref))
    this.folderEvents = []
    this.folderCache = undefined
    if (clearState) {
      this.folderDraft = undefined
      this.folderEdits.clear()
      this.folderErrors.clear()
    }
  }

  private async applyFolders(
    change: () => Promise<void>, render: () => void, input: HTMLInputElement, error: HTMLElement) {
    try {
      await change()
      render()
    } catch (cause) {
      this.folderError(cause, input, error)
    }
  }

  private folderError(cause: unknown, input: HTMLInputElement, error: HTMLElement) {
    console.error('Phoenix Sticky Notes: save location validation', cause)
    const message = folderValidationMessage(cause)
    this.folderErrors.set(this.folderInputKeys.get(input), message)
    error.setText(message)
    input.setAttribute('aria-invalid','true')
    input.focus()
    this.plugin.report(message)
  }
}
