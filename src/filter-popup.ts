import { setIcon } from 'obsidian'

/** A multi-choice counterpart to the native single-choice color palette. */
export class FilterPopup {
  private panel:HTMLElement
  private buttons:HTMLButtonElement[] = []
  private doc:Document
  private win:Window
  constructor(private anchor:HTMLButtonElement, choices:ReadonlyArray<readonly [string,string]>,
    name:string, private selected:Set<string>, private changed:() => void, private closed:() => void,private mobile=false) {
    this.doc = anchor.ownerDocument
    this.win = anchor.win
    this.panel = this.doc.body.createDiv({cls:'menu psn-filter-popup',attr:{role:'menu','aria-label':name}})
    this.panel.toggleClass('psn-filter-popup-mobile',mobile)
    const scroll = this.panel.createDiv('menu-scroll')
    for (const [key,label] of choices) {
      if (this.buttons.length === 2) scroll.createDiv({cls:'menu-separator',attr:{role:'separator'}})
      const row = scroll.createEl('button',{cls:'menu-item psn-filter',attr:{type:'button',role:'menuitemcheckbox',
        'aria-label':label,'data-value':key,tabindex:'-1'}})
      const title = row.createSpan('menu-item-title')
      if (!key || key === 'none') {
        const icon = title.createSpan({cls:'psn-choice-icon',attr:{'aria-hidden':'true'}})
        setIcon(icon,key ? 'circle-slash' : 'list-filter')
      } else title.createSpan({cls:'psn-color-swatch psn-color-'+key,attr:{'aria-hidden':'true'}})
      title.createSpan({text:label})
      const mark = row.createSpan({cls:'menu-item-icon psn-filter-check',attr:{'aria-hidden':'true'}})
      setIcon(mark,'check')
      row.onclick = e => {
        e.preventDefault();e.stopPropagation()
        if (!key) this.selected.clear()
        else if (this.selected.has(key)) this.selected.delete(key)
        else this.selected.add(key)
        this.sync();this.changed();row.focus({preventScroll:true})
      }
      this.buttons.push(row)
    }
    anchor.setAttribute('aria-expanded','true')
    this.sync()
    this.place()
    this.buttons.find(b=>b.getAttribute('aria-checked')==='true')?.focus({preventScroll:true})
    this.doc.addEventListener('pointerdown',this.outside,true)
    this.doc.addEventListener('keydown',this.keys,true)
    this.win.addEventListener('resize',this.moved)
    this.win.addEventListener('blur',this.blurred)
    if(this.mobile){this.win.visualViewport?.addEventListener('resize',this.place);this.win.visualViewport?.addEventListener('scroll',this.place)}
  }
  private place=()=>{
    const viewport=this.mobile?this.win.visualViewport:undefined
    const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0
    const width=viewport?.width??this.win.innerWidth,height=viewport?.height??this.win.innerHeight
    if(this.mobile){this.panel.style.setProperty('--psn-popup-width',Math.max(44,width-8)+'px');this.panel.style.setProperty('--psn-popup-height',Math.max(44,height-8)+'px')}
    const bounds=this.anchor.getBoundingClientRect(),view=this.panel.getBoundingClientRect()
    const x=Math.max(left+4,Math.min(bounds.left,left+width-view.width-4))
    const y=bounds.bottom+view.height+4<=top+height?bounds.bottom+2:Math.max(top+4,Math.min(bounds.top-view.height-2,top+height-view.height-4))
    this.panel.style.setProperty('--psn-popup-left',x+'px');this.panel.style.setProperty('--psn-popup-top',y+'px')
  }
  private sync() {
    for (const b of this.buttons) b.setAttribute('aria-checked',String(b.dataset.value ? this.selected.has(b.dataset.value) : !this.selected.size))
  }
  private outside = (e:PointerEvent) => {
    const path=e.composedPath()
    if (!path.includes(this.panel) && !path.includes(this.anchor)) this.close(false)
  }
  private keys = (e:KeyboardEvent) => {
    if (e.isComposing) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') {e.preventDefault();e.stopImmediatePropagation()}
      this.close(true);return
    }
    const idx=this.buttons.findIndex(el=>el===this.doc.activeElement)
    let next:number
    if (e.key === 'ArrowDown') next=(idx+1)%this.buttons.length
    else if (e.key === 'ArrowUp') next=(idx-1+this.buttons.length)%this.buttons.length
    else if (e.key === 'Home') next=0
    else if (e.key === 'End') next=this.buttons.length-1
    else return
    e.preventDefault();e.stopImmediatePropagation();this.buttons[next].focus()
  }
  private moved=()=>{if(this.mobile)this.place();else this.close(false)}
  private blurred=()=>this.close(false)
  close(focus:boolean) {
    this.doc.removeEventListener('pointerdown',this.outside,true)
    this.doc.removeEventListener('keydown',this.keys,true)
    this.win.removeEventListener('resize',this.moved)
    this.win.removeEventListener('blur',this.blurred)
    this.win.visualViewport?.removeEventListener('resize',this.place)
    this.win.visualViewport?.removeEventListener('scroll',this.place)
    this.panel.remove();this.anchor.setAttribute('aria-expanded','false')
    this.closed()
    if (focus && this.anchor.isConnected) this.anchor.focus({preventScroll:true})
  }
}
