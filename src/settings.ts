import { getLanguage, moment, normalizePath, Notice, PluginSettingTab, requireApiVersion, Setting } from 'obsidian'
import type { SettingDefinitionItem, SettingGroup } from 'obsidian'
import { legacyDefaultNoteName } from './logic'
import type Phoenix from './main'
import { settingSections, settingsRendererFor, type SettingSpec } from './setting-definitions'
import { validRange } from './revival'

export const defaults = {
  folder: '', template: '', prefix: 'Sticky-', dateFormat: 'YYYY-MM-DD-HHmmss',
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
        aliases:[spec.id, spec.en, spec.ja, ...(spec.key ? [spec.key] : [])],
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
          const key = spec.key as 'folder'|'template'|'prefix'|'dateFormat'
          text.setValue(options[key])
          text.inputEl.onchange = () => {
            let value = text.getValue().trim()
            if (key === 'folder') {
              if (/(^|[\\/])\.\.?([\\/]|$)|:/.test(value)) {
                new Notice(tr('Use a vault-relative folder', 'Vault 内の相対パスを指定してください'))
                text.setValue(options.folder)
                return
              }
              value = value ? normalizePath(value).replace(/^\/|\/$/g, '') : ''
            }
            this.apply({ [key]:value })
            if (key !== 'folder') this.updateExample()
          }
          if (key !== 'folder') text.inputEl.oninput = () => {
            this.apply({ [key]:text.getValue() })
            this.updateExample()
          }
        })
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
}
