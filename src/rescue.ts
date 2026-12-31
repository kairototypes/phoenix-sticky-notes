import { App, Modal, moment, Notice, Platform } from 'obsidian'
import { fallbackClipboard,writeWithFallback } from './desktop'
import { desktopRuntime,mobileMode } from './platform'
import { orphanName } from './backup'
import type Phoenix from './main'
import { tr } from './settings'

export class ConfirmDraftDiscard extends Modal {
  private confirmed=false
  constructor(app: App, private message: string, private confirm: () => void, private closed?:(confirmed:boolean)=>void) { super(app) }
  onOpen() {
    this.modalEl.addClass('psn-discard-dialog')
    this.modalEl.toggleClass('psn-mobile-modal',mobileMode(Platform))
    this.setTitle(tr('Discard this draft?', 'この下書きを破棄しますか？'))
    this.contentEl.createEl('p', {text:this.message})
    const actions = this.contentEl.createDiv('modal-button-container')
    const cancel=actions.createEl('button', {cls:'psn-discard-cancel', text:tr('Cancel','キャンセル')})
    cancel.onclick = () => this.close()
    actions.createEl('button', {cls:'mod-warning psn-discard-confirm', text:tr('Discard','破棄')}).onclick = () => {
      this.confirmed=true
      this.close()
      this.confirm()
    }
    cancel.focus()
  }
  onClose(){this.closed?.(this.confirmed)}
}

export async function copy(text: string) {
  await writeWithFallback(text,value=>navigator.clipboard.writeText(value),value=>{
    try{fallbackClipboard(window,desktopRuntime(Platform),value)}
    catch{throw Error(tr('Clipboard unavailable', 'クリップボードを利用できません'))}
  })
}

export class RescueModal extends Modal {
  private busy = new Set<string>()
  constructor(private plugin: Phoenix) { super(plugin.app) }
  onOpen() {
    this.modalEl.addClass('psn-rescue-dialog')
    this.modalEl.toggleClass('psn-mobile-modal',this.plugin.mobile)
    this.setTitle(tr('Unmatched drafts', '復旧先不明の下書き'))
    this.render()
  }
  render() {
    const root = this.contentEl
    root.empty()
    root.createEl('p', {text:tr(
      'These drafts no longer match a note: it was renamed, moved or deleted while Phoenix was not running, or deleted while you were typing. Nothing is written until you choose an action.',
      'Phoenix の停止中に元のノートが改名・移動・削除された、または入力中にノートが削除されたため、復旧先を特定できない下書きです。操作を選ぶまでファイルには書き込みません。')})
    const unknown = tr('(unknown)', '（不明）')
    if(this.plugin.draftBackupWarning)root.createEl('p',{cls:'psn-draft-backup-warning',text:this.plugin.draftBackupWarning})
    if (!this.plugin.orphans.length) root.createEl('p', {cls:'psn-rescue-empty', text:this.plugin.draftBackupWarning
      ?tr('No unmatched drafts available in this session. Stored drafts cannot be verified.','この起動中に復旧先不明の下書きはありません。保存済みの退避領域は確認できません。')
      :tr('No drafts to recover.', '復旧する下書きはありません。')})
    for (const orphan of this.plugin.orphans) {
      const item = root.createDiv({cls:'psn-rescue-item', attr:{'data-id':orphan.id}})
      item.createEl('strong', {cls:'psn-rescue-name', text:orphanName(orphan.path) || unknown})
      item.createDiv({cls:'psn-rescue-path', text:tr('Original path: ', '元のパス：') + (orphan.path || unknown)})
      item.createDiv({cls:'psn-rescue-time', text:tr('Saved: ', '退避日時：') +
        (orphan.saved ? moment.utc(orphan.saved).local().format('YYYY-MM-DD HH:mm:ss') : unknown)})
      const body = item.createEl('textarea', {cls:'psn-rescue-body'})
      body.readOnly = true
      body.rows = 4
      body.value = orphan.body
      const actions = item.createDiv('psn-rescue-actions')
      actions.createEl('button', {cls:'psn-rescue-copy', text:tr('Copy text', '本文をコピー')}).onclick = () => {
        copy(orphan.body).then(() => new Notice(tr('Phoenix: draft copied. It is still kept.', 'Phoenix：本文をコピーしました。下書きは保持しています。')),
          error => this.plugin.report(tr('Copy failed: ', 'コピーできませんでした：') + String(error)))
      }
      const save = actions.createEl('button', {cls:'mod-cta psn-rescue-save', text:tr('Save as new note', '新規ノートとして保存')})
      save.disabled = this.busy.has(orphan.id)
      save.onclick = async () => {
        if (this.busy.has(orphan.id)) return
        this.busy.add(orphan.id)
        save.disabled = true
        try {
          const path = await this.plugin.rescue(orphan.id)
          new Notice(tr('Phoenix: draft saved as ', 'Phoenix：下書きを保存しました：') + path)
        } catch (error) {
          this.plugin.report(tr('Draft kept; could not save: ', '保存できないため下書きを保持します：') + String(error))
        } finally {
          this.busy.delete(orphan.id)
          if (this.containerEl.isConnected) this.render()
        }
      }
      actions.createEl('button', {cls:'mod-warning psn-rescue-discard', text:tr('Discard…', '破棄…')}).onclick = () => {
        new ConfirmDraftDiscard(this.app, orphan.path || unknown, () => {
          this.plugin.forget(orphan.id)
          if (this.containerEl.isConnected) this.render()
        }).open()
      }
    }
    const footer = root.createDiv('modal-button-container')
    footer.createEl('button', {cls:'psn-rescue-close', text:tr('Close and keep drafts', '下書きを保持して閉じる')}).onclick = () => this.close()
  }
}
