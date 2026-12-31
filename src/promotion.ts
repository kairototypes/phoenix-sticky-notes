import { Modal,TFile,TFolder } from 'obsidian'
import { FolderInputSuggest,tr } from './settings'
import { promotionPath } from './promotion-rules'
import type Phoenix from './main'

export interface PromotionSession {
  file:TFile
  origin:string
  source:string
  revision:number
  epoch:number
  cancelled:boolean
  running:boolean
}
export interface PromotionResult {file:TFile;path:string;warnings:string[]}

export class PromotionModal extends Modal {
  private opened=false
  private result?:PromotionResult
  private destination?:TFolder
  private suggest?:FolderInputSuggest
  constructor(private plugin:Phoenix,private session:PromotionSession){super(plugin.app)}
  onOpen() {
    this.opened=true
    this.modalEl.addClass('psn-promotion-dialog')
    this.modalEl.toggleClass('psn-mobile-modal',this.plugin.mobile)
    this.setTitle(tr('Move to a regular note','正式ノートへ移動'))
    if(this.result){this.completed(this.result);return}
    const root=this.contentEl
    root.empty()
    root.createEl('p',{cls:'psn-promotion-origin',text:tr('Source: ','移動元：')+this.session.origin})
    root.createEl('p',{text:tr('Choose an existing folder for this note. It will leave the sticky note list and become an ordinary note.',
      '残したい付箋の移動先を選びます。移動後は付箋一覧から外れ、通常のノートになります。')})
    root.createEl('p',{text:tr('This note will not appear in the archived notes list.','アーカイブ一覧には残りません。')})
    const row=root.createDiv('psn-promotion-fields')
    const folderLabel=row.createEl('label',{text:tr('Destination folder','移動先フォルダ')})
    const input=folderLabel.createEl('input',{type:'text',cls:'psn-promotion-folder',
      attr:{placeholder:tr('Search folders (/ = Vault root)','フォルダ名で検索（直下は /）')}})
    const nameLabel=row.createEl('label',{text:tr('File name after moving','移動後のファイル名')})
    const name=nameLabel.createEl('input',{type:'text',cls:'psn-promotion-name',value:this.session.file.name})
    const preview=root.createEl('p',{cls:'psn-promotion-path',attr:{'aria-live':'polite'}})
    const message=root.createEl('p',{cls:'psn-promotion-status',attr:{role:'status'}})
    const buttons=root.createDiv('modal-button-container')
    const cancel=buttons.createEl('button',{cls:'psn-promotion-cancel',text:tr('Cancel','キャンセル')})
    const move=buttons.createEl('button',{cls:'mod-cta psn-promotion-move',text:tr('Move','移動')})
    const folderPath=(f:TFolder)=>f.isRoot()?'':f.path
    const findFolder=(path:string)=>this.plugin.promotionFolders().find(f=>folderPath(f)===path)
    const update=()=>{
      message.setText('')
      try{
        if(!this.destination) {preview.setText(tr('Choose the destination folder.','移動先を選んでください。'));move.disabled=true;return}
        const path=promotionPath(this.destination.isRoot()?'':this.destination.path,name.value)
        preview.setText(tr('Move to: ','移動後：')+path)
        move.disabled=false
      }catch{
        preview.setText(tr('Enter a valid Markdown file name.','有効なファイル名を入力してください。'))
        move.disabled=true
      }
    }
    this.suggest=new FolderInputSuggest(this.plugin.app,input,()=>this.plugin.promotionFolders().map(folderPath),path=>{
      this.destination=path===undefined?undefined:findFolder(path)
      update()
    })
    input.oninput=()=>{
      const path=input.value.trim()
      this.destination=path?findFolder(path==='/'?'':path):undefined
      update()
    }
    input.onblur=()=>input.win.setTimeout(()=>this.suggest?.close(),0)
    name.oninput=update
    cancel.onclick=()=>this.close()
    move.onclick=async()=>{
      if(this.session.running || !this.destination || move.disabled)return
      const destination=this.destination,folderPath=destination.isRoot()?'':destination.path
      const fileName=name.value
      this.session.running=true
      this.suggest?.close()
      for(const el of [input,name,cancel,move]) el.disabled=true
      try{
        const result=await this.plugin.promote(this.session,destination,folderPath,fileName)
        this.result=result
        try {
          this.plugin.showPromotionNotice(result)
          this.close()
        } catch(error){
          console.warn('Phoenix: promotion completed; notice failed',error)
          if(!this.opened)this.open()
          else this.completed(result)
        }
      }catch(error){
        if(this.opened){
          message.setText(error instanceof Error?error.message:String(error))
          for(const el of [input,name,cancel,move]) el.disabled=false
        } else this.plugin.report(error)
      }finally{
        this.session.running=false
        if(!this.opened || this.result)this.plugin.endPromotion(this.session)
      }
    }
    update()
  }
  private completed(result:PromotionResult) {
    this.suggest?.close();this.suggest=undefined
    const root=this.contentEl
    root.empty()
    root.createEl('p',{cls:'psn-promotion-completed',text:tr('Moved to: ','移動しました：')+result.path})
    for(const warning of result.warnings) root.createEl('p',{text:warning})
    const buttons=root.createDiv('modal-button-container')
    buttons.createEl('button',{text:tr('Close','閉じる')}).onclick=()=>this.close()
    buttons.createEl('button',{cls:'mod-cta psn-promotion-open',text:tr('Open','開く')}).onclick=()=>{
      void this.plugin.openPromoted(result).then(()=>this.close()).catch(error=>this.plugin.report(error))
    }
  }
  onClose() {
    this.suggest?.close();this.suggest=undefined
    this.opened=false
    if(!this.result)this.session.cancelled=true
    if(!this.session.running)this.plugin.endPromotion(this.session)
  }
}
