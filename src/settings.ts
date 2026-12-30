import {
  AbstractInputSuggest, App, getLanguage, moment, Notice, PluginSettingTab, requireApiVersion, Setting, TFolder
} from 'obsidian'
import type { SettingDefinitionItem, SettingGroup } from 'obsidian'
import { legacyDefaultNoteName } from './logic'
import type Phoenix from './main'
import { settingSections, settingsRendererFor, type SettingSpec } from './setting-definitions'
import { validRange } from './revival'
import { addFolder, normalizeFolder, removeFolder, replaceFolder } from './locations'

export const defaults = {
  folder: '', folders: [''] as string[], template: '', prefix: 'Sticky-', dateFormat: 'YYYY-MM-DD-HHmmss',
  preview: 2, rows: 10, delay: 100, popupWidth: 600, popupHeight: 600, width: 360, height: 600,
  sidebar: true, startup: false, pinned: true, popupPinned: true,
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

class FolderInputSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, private input: HTMLInputElement) {
    super(app, input)
    this.limit = 50
  }
  protected getSuggestions(query: string) {
    const needle = query.trim().toLocaleLowerCase()
    return this.app.vault.getAllLoadedFiles()
      .filter((file): file is TFolder => file instanceof TFolder)
      .map(folder => folder.path)
      .filter(path => path.toLocaleLowerCase().includes(needle))
      .sort((a,b) => a.localeCompare(b))
  }
  renderSuggestion(value: string, element: HTMLElement) {
    element.setText(value || tr('Vault root','Vault 直下'))
    element.title = value
  }
  selectSuggestion(value: string) {
    this.setValue(value)
    this.input.dispatchEvent(new Event('change', {bubbles:true}))
    this.close()
  }
}

export class Preferences extends PluginSettingTab {
  private dependent = new Set<Dependent>()
  private example?: Setting

  constructor(private plugin: Phoenix) {
    super(plugin.app, plugin)
    this.containerEl.addClass('psn-settings')
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return settingSections.map(section => ({
      type:'group',
      id:section.id,
      heading:tr(section.en, section.ja),
      cls:'psn-setting-group-' + section.id,
      items:section.items.map(spec => ({
        id:spec.id,
        name:tr(spec.en, spec.ja),
        desc:this.description(spec),
        aliases:[spec.id, spec.en, spec.ja, ...(spec.key ? [spec.key] : []),
          ...(spec.key === 'folders' ? ['folder','Notes folder','保存先フォルダ'] : [])],
        render:(setting:Setting, group:SettingGroup) => this.renderSetting(setting, spec, group)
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
    const root = this.containerEl
    root.empty()
    root.addClass('psn-settings')
    this.dependent.clear()
    this.example = undefined
    for (const section of settingSections) {
      new Setting(root).setHeading().setName(tr(section.en, section.ja))
      for (const spec of section.items) {
        const setting = new Setting(root).setName(tr(spec.en, spec.ja))
        const description = this.description(spec)
        if (description) setting.setDesc(description)
        this.renderSetting(setting, spec)
      }
    }
    this.updateMode(this.plugin.options.mode)
  }

  private description(spec: SettingSpec) {
    if (spec.id === 'rescue') return this.rescueDescription()
    if (spec.id === 'name-example') return this.exampleDescription()
    return spec.desc ? tr(spec.desc[0], spec.desc[1]) : undefined
  }

  private exampleDescription() {
    const options = this.plugin.options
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
    const update = (enabled:boolean) => control.setDisabled(!enabled)
    update(this.plugin.options.mode)
    this.dependent.add(update)
    return () => this.dependent.delete(update)
  }

  private updateMode(enabled: boolean) {
    this.containerEl.toggleClass('psn-mode-off', !enabled)
    this.dependent.forEach(update => update(enabled))
  }

  private moveIntoWaitRange(setting: Setting, group?: SettingGroup) {
    if (group && requireApiVersion('1.11.0')) {
      group.listEl.addClass('psn-wait-range')
      return
    }
    const parent = setting.settingEl.parentElement
    if (!parent) return
    let range = Array.from(parent.children).find(
      child => child.classList.contains('psn-wait-range')) as HTMLElement | undefined
    if (!range) {
      range = parent.ownerDocument.createElement('div')
      range.addClass('psn-wait-range')
      setting.settingEl.insertAdjacentElement('beforebegin', range)
    }
    range.appendChild(setting.settingEl)
  }

  private renderSetting(setting: Setting, spec: SettingSpec, group?: SettingGroup) {
    setting.setClass('psn-' + spec.id)
    if (spec.id === 'rescue') setting.setClass('psn-rescue-setting')
    this.containerEl.toggleClass('psn-mode-off', !this.plugin.options.mode)
    const options = this.plugin.options
    let cleanup: (() => void) | undefined
    if (spec.waitRange) this.moveIntoWaitRange(setting, group)
    switch (spec.kind) {
      case 'toggle':
        setting.addToggle(control => {
          const key = spec.key as 'mode'|'startup'|'sidebar'|'pinned'|'popupPinned'|'farewell'
          control.setValue(options[key]).onChange(value => {
            this.apply({ [key]:value })
            if (key === 'mode') this.updateMode(value)
          })
          if (spec.modeDependent) cleanup = this.modeDependent(setting, control)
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
      case 'text':
        setting.addText(text => {
          const key = spec.key as 'template'|'prefix'|'dateFormat'
          text.setValue(options[key])
          text.inputEl.onchange = () => {
            let value = text.getValue().trim()
            this.apply({ [key]:value })
            this.updateExample()
          }
          text.inputEl.oninput = () => {
            this.apply({ [key]:text.getValue() })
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
          menu.addOptions(choices).setValue(options.flame).onChange(value => this.apply({ flame:value }))
          if (spec.modeDependent) cleanup = this.modeDependent(setting, menu)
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
    const list = setting.controlEl.createDiv('psn-folder-list')
    const render = () => {
      list.empty()
      this.plugin.options.folders.forEach((path, index) => {
        const row = list.createDiv('psn-folder-row')
        const input = row.createEl('input', {
          cls:'psn-folder-input', type:'text', value:path,
          attr:{title:path, 'aria-label':tr('Notes folder','保存先フォルダ')}
        })
        const suggest = new FolderInputSuggest(this.app, input)
        this.plugin.register(() => suggest.close())
        input.onchange = () => {
          try {
            const folder = normalizeFolder(input.value)
            const folders = replaceFolder(this.plugin.options.folders, index, folder)
            const change: Partial<Options> = {folders}
            if (this.plugin.options.folder === path) change.folder = folder
            void this.applyFolders(change, render, input, path)
          } catch (error) {
            this.folderError(error, input, path)
          }
        }
        const remove = row.createEl('button', {
          cls:'clickable-icon psn-folder-remove',
          attr:{title:tr('Remove this save location','この保存先候補を削除'),
            'aria-label':tr('Remove this save location','この保存先候補を削除')}
        })
        remove.setAttribute('type','button')
        remove.createSpan().setText('−')
        remove.onclick = () => {
          const change = removeFolder(this.plugin.options.folders, index, this.plugin.options.folder)
          void this.applyFolders(change, render)
        }
      })
      const add = list.createEl('button', {
        cls:'clickable-icon psn-folder-add',
        attr:{title:tr('Add a save location input','保存先入力欄を追加'),
          'aria-label':tr('Add a save location input','保存先入力欄を追加')}
      })
      add.setAttribute('type','button')
      add.createSpan().setText('+')
      add.onclick = () => {
        const row = list.createDiv('psn-folder-row psn-folder-draft')
        add.detach()
        list.appendChild(add)
        const input = row.createEl('input', {
          cls:'psn-folder-input', type:'text',
          attr:{placeholder:tr('Folder path (blank = Vault root)','フォルダパス（空欄＝Vault直下）'),
            'aria-label':tr('New notes folder','新しい保存先フォルダ')}
        })
        const cancel = row.createEl('button', {
          cls:'clickable-icon psn-folder-remove', text:'−',
          attr:{title:tr('Remove input','入力欄を削除'),'aria-label':tr('Remove input','入力欄を削除')}
        })
        cancel.onclick = () => row.remove()
        const suggest = new FolderInputSuggest(this.app, input)
        input.onchange = () => {
          try {
            if (!input.value.trim()) return
            const folders = addFolder(this.plugin.options.folders, input.value)
            void this.applyFolders({folders}, render, input)
          } catch (error) {
            this.folderError(error, input)
          }
        }
        this.plugin.register(() => suggest.close())
        input.focus()
      }
    }
    render()
  }

  private async applyFolders(change: Partial<Options>, render: () => void, input?: HTMLInputElement, previous?: string) {
    try {
      await this.plugin.configure(change)
      render()
    } catch (error) {
      this.folderError(error, input, previous)
    }
  }

  private folderError(error: unknown, input?: HTMLInputElement, previous?: string) {
    if (input && previous !== undefined) input.value = previous
    if (input) input.focus()
    this.plugin.report(tr('Save location not changed: ', '保存先は変更されませんでした：') + String(error))
  }
}
