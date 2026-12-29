import { getLanguage, moment, normalizePath, Notice, PluginSettingTab, requireApiVersion, Setting } from 'obsidian'
import { legacyDefaultNoteName } from './logic'
import type Phoenix from './main'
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

export class Preferences extends PluginSettingTab {
  constructor(private plugin: Phoenix) { super(plugin.app, plugin) }
  display() {
    const root = this.containerEl
    root.empty()
    root.addClass('psn-settings')
    const options = this.plugin.options
    const apply = (change: Partial<Options>) => {
      void this.plugin.configure(change).catch(this.plugin.report)
    }
    const dependent: Array<(enabled:boolean) => void> = []
    const row = (key: keyof Options, en: string, ja: string, parent = root) =>
      new Setting(parent).setName(tr(en, ja)).setClass('psn-' + key)
    const modeDependent = (setting: Setting, control: { setDisabled(disabled:boolean): unknown }) => {
      setting.settingEl.addClass('psn-mode-dependent')
      dependent.push(enabled => control.setDisabled(!enabled))
    }
    const heading = (en: string, ja: string) =>
      new Setting(root).setHeading().setName(tr(en, ja))
    const updateMode = (enabled: boolean) => {
      root.toggleClass('psn-mode-off', !enabled)
      dependent.forEach(update => update(enabled))
    }
    const toggle = (key: 'mode'|'startup'|'sidebar'|'pinned'|'popupPinned'|'farewell',
      en: string, ja: string, disabledWithMode = false) => {
      const setting = row(key, en, ja)
      setting.addToggle(control => {
        control.setValue(options[key]).onChange(value => {
          apply({ [key]:value })
          if (key === 'mode') updateMode(value)
        })
        if (disabledWithMode) modeDependent(setting, control)
      })
      return setting
    }
    const number = (key: 'preview'|'rows'|'delay'|'width'|'height'|'popupWidth'|'popupHeight'|'min'|'max',
      en: string, ja: string, minimum = 1, parent = root, disabledWithMode = false) => {
      const setting = row(key, en, ja, parent)
      setting.addText(text => {
        text.setValue(String(options[key]))
        const input = text.inputEl
        input.type = 'number'
        input.min = String(minimum)
        input.onchange = () => {
          const value = input.valueAsNumber
          const next = { ...options, [key]:value }
          if (!Number.isSafeInteger(value) || value < minimum || !validRange(next.min, next.max)) {
            input.value = String(options[key])
            new Notice(tr('Invalid integer or wait range (min ≤ max)', '整数または待機範囲（最短≦最長）が不正です'))
            return
          }
          apply({ [key]:value })
        }
        if (disabledWithMode) modeDependent(setting, text)
      })
      return setting
    }
    let updateExample = () => {}
    const string = (key: 'folder'|'template'|'prefix'|'dateFormat', en: string, ja: string) =>
      row(key, en, ja).addText(text => {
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
          apply({ [key]:value })
          if (key !== 'folder') updateExample()
        }
        if (key !== 'folder') text.inputEl.oninput = () => {
          apply({ [key]:text.getValue() })
          updateExample()
        }
      })
    heading('Phoenix behavior', 'Phoenix の挙動')
    toggle('mode', 'Phoenix Mode', 'Phoenix モード').setDesc(tr(
      'Reopen the detached list once after it closes. Manual opening cancels the pending return. Waits are whole seconds from the shortest through the longest value.',
      '別窓を閉じると1回だけ自動で再表示します。手動で開いた場合は予約を解除します。待機は最短から最長までの整数秒から選びます。'))
    const wait = root.createDiv('psn-wait-range')
    number('min', 'Shortest time before reopening (s)', '再表示までの最短時間（秒）', 1, wait, true)
    number('max', 'Longest time before reopening (s)', '再表示までの最長時間（秒）', 1, wait, true)
    toggle('farewell', 'Message when closing', '閉じたときのメッセージ', true)
    const flame = row('flame', 'Phoenix effect', 'Phoenix の再表示効果')
    flame.addDropdown(menu => {
      menu.addOptions({
        off:tr('Off','なし'), subtle:tr('Subtle','控えめ'), dramatic:tr('Dramatic','ドラマチック')
      }).setValue(options.flame).onChange(value => apply({ flame:value }))
      modeDependent(flame, menu)
    })

    heading('Windows and startup', '表示とウィンドウ')
    toggle('sidebar', 'Open the list in the sidebar', '起動時に一覧をサイドバーへ表示')
    toggle('startup', 'Open the list in a separate window', '起動時に一覧を別窓へ表示')
    toggle('pinned', 'Keep list window on top', '一覧の別窓を最前面に表示')
    toggle('popupPinned', 'Keep note windows on top', '個別ノートの窓を最前面に表示')
    number('width', 'Initial list width (px)', '一覧の初期幅（px）').setDesc(tr(
      'Used when no list window bounds were saved. The last saved position and size take priority.',
      '保存済みの位置とサイズがない場合だけ使用します。再表示時は前回の位置とサイズを優先します。'))
    number('height', 'Initial list height (px)', '一覧の初期高さ（px）')
    number('popupWidth', 'New note window width (px)', '新しい個別窓の幅（px）')
    number('popupHeight', 'New note window height (px)', '新しい個別窓の高さ（px）')

    heading('Storage and naming', '保存先と命名')
    string('folder', 'Notes folder', '保存先').setDesc(tr(
      'Blank shows Markdown files directly in the vault root.',
      '空欄では Vault 直下の Markdown ファイルを表示します。'))
    string('template', 'Filename template', 'ファイル名テンプレート').setDesc(tr(
      'Before Obsidian 1.16, blank starts with “Untitled.md” and adds a number when the name exists. Obsidian 1.16 and later use the standard new-note name. Tokens: {prefix}, {date}.',
      'Obsidian 1.16 未満では空欄から「無題のファイル.md」で開始し、同名時に連番を付けます。1.16 以降は標準の新規ノート名です。{prefix} と {date} を指定できます。'))
    string('prefix', 'Prefix', '接頭辞')
      .setDesc(tr('Inserted only when the template contains {prefix}.', 'テンプレートに {prefix} がある場合だけ挿入します。'))
    string('dateFormat', 'Date format', '日時形式')
      .setDesc(tr('Used for {date}, without changing the filename template.', 'テンプレートの {date} を置き換える形式です。'))
    const example = row('template', 'Generated filename example', 'ファイル名の生成例')
      .setClass('psn-name-example')
    updateExample = () => example.setDesc(options.template
      ? tr(`Example: ${filenameExample(options.template, options.prefix, options.dateFormat)}.md`,
        `生成例: ${filenameExample(options.template, options.prefix, options.dateFormat)}.md`)
      : requireApiVersion('1.16.0')
        ? tr('Blank template: Obsidian’s standard new-note naming is used.',
          'テンプレート空欄：Obsidian の標準名で新規ノートを作成します。')
        : tr(`Blank template: starts with ${legacyDefaultNoteName(false)}.md, then adds numbering for collisions.`,
          `テンプレート空欄：「${legacyDefaultNoteName(true)}.md」から開始し、同名時に連番を付けます。`))
    updateExample()

    heading('Editing', '編集')
    number('preview', 'Preview lines', 'プレビュー行数')
    number('rows', 'Editor lines', '編集行数', 10)
    number('delay', 'Autosave delay (ms)', '自動保存待機（ミリ秒）', 0)

    heading('Draft recovery', '下書きの復旧')
    const count = this.plugin.orphans.length
    new Setting(root).setClass('psn-rescue-setting').setName(tr('Unmatched drafts', '復旧先不明の下書き'))
      .setDesc(count ? tr(`${count} draft(s) could not be matched to a note.`, `元のノートが見つからない下書きが${count}件あります。`) :
        tr('None. Drafts are kept here when their note was renamed, moved or deleted while Phoenix was not running, or deleted while typing.',
          'ありません。Phoenix の停止中に元のノートが改名・移動・削除された下書きや、削除中に入力した本文はここに保持されます。'))
      .addButton(button => button.setButtonText(tr('Review', '確認する')).setDisabled(!count)
        .onClick(() => this.plugin.openRescue()))
    updateMode(options.mode)
  }
}
