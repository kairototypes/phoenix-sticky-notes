import type { WorkspaceWindowInitData } from 'obsidian'
import { BoundsObserver, readDisplayAreas, Revival, type Bounds } from './revival'

interface NativeWindow {
  close(): void
  getBounds(): Bounds
  setBounds(bounds: Bounds): void
  setMinimumSize(width: number, height: number): void
  on(event: string, callback: () => void): void
  removeListener(event: string, callback: () => void): void
  setAlwaysOnTop?(value: boolean, level?: 'pop-up-menu'): void
  isAlwaysOnTop(): boolean
  isDestroyed(): boolean
  isMinimized(): boolean
  isMaximized(): boolean
  isFocused?():boolean
  restore(): void
  focus(): void
}
interface Desktop extends Window {
  require?: (name: 'electron') => { remote?: {
    getCurrentWindow(): NativeWindow
    screen: { getAllDisplays(): { workArea: Bounds }[] }
  }}
}
function remote(win: Desktop) {
  return win.require?.('electron').remote
}
function displayAreas(win: Desktop) {
  return readDisplayAreas(
    () => remote(win)?.screen.getAllDisplays(),
    error => console.warn('Phoenix: display information unavailable', error))
}
function fit(box: Bounds) {
  const areas = displayAreas(window)
  if (!areas) return box
  const area = areas.find(display =>
    display.x <= box.x && box.x < display.x + display.width &&
    display.y <= box.y && box.y < display.y + display.height) ?? areas[0]
  const width = Math.min(Math.max(240, box.width), area.width)
  const height = Math.min(Math.max(200, box.height), area.height)
  return {
    x:Math.max(area.x, Math.min(box.x, area.x + area.width - width)),
    y:Math.max(area.y, Math.min(box.y, area.y + area.height - height)),
    width,height
  }
}
function pin(win: Window, value: boolean) {
  try {
    const native = remote(win)?.getCurrentWindow()
    if (!native?.setAlwaysOnTop) return false
    if (value) native.setAlwaysOnTop(true, 'pop-up-menu')
    else native.setAlwaysOnTop(false)
    return native.isAlwaysOnTop() === value
  } catch (error) {
    console.warn('Phoenix: always on top unavailable', error)
    return false
  }
}

/** All native window operations and revival scheduling share one capability. */
export class DesktopWindows<Leaf> {
  private revival:Revival
  constructor(private isDesktop:()=>boolean,
    private popout:()=>((init?:WorkspaceWindowInitData)=>Leaf)|undefined, show:()=>void) {
    this.revival=new Revival(()=>{if(this.available)show()})
  }
  get available(){return this.isDesktop() && typeof this.popout()==='function'}
  open(init?:WorkspaceWindowInitData):Leaf {
    const open=this.isDesktop()?this.popout():undefined
    if(typeof open!=='function')throw Error('Separate windows are unavailable')
    return open(init)
  }
  schedule(min:number,max:number){if(this.available)this.revival.schedule(min,max)}
  cancel(){this.revival.cancel()}
  stop(){this.revival.stop()}
  native(win:Window){return this.available?remote(win)?.getCurrentWindow():undefined}
  areas(win:Window){return this.available?displayAreas(win):undefined}
  fit(box:Bounds){return this.available?fit(box):box}
  pin(win:Window,value:boolean){return this.available&&pin(win,value)}
  monitor(win:Window,native:NativeWindow|undefined,save:(box:Bounds)=>void){
    if(!this.available)return (_saveLast:boolean)=>{}
    const normalBounds=()=>{
      try{
        if(!this.available||win.closed||native?.isDestroyed()||native?.isMinimized()||native?.isMaximized())return
        const raw=native?.getBounds()??{x:win.screenX,y:win.screenY,width:win.outerWidth,height:win.outerHeight}
        if(![raw.x,raw.y,raw.width,raw.height].every(Number.isFinite)||raw.width<=0||raw.height<=0)return
        return {...raw}
      }catch(error){
        console.warn('Phoenix: window bounds unavailable',error)
        return
      }
    }
    const observer=new BoundsObserver(normalBounds,save)
    const moved=()=>observer.observe()
    const closing=()=>observer.observe(true)
    observer.observe()
    for(const event of ['move','resize'])native?.on(event,moved)
    native?.on('close',closing)
    win.addEventListener('resize',moved)
    win.addEventListener('beforeunload',closing)
    return (saveLast:boolean)=>{
      observer.stop(saveLast&&this.available)
      win.removeEventListener('resize',moved)
      win.removeEventListener('beforeunload',closing)
      if(native&&!native.isDestroyed()){
        for(const event of ['move','resize'])native.removeListener(event,moved)
        native.removeListener('close',closing)
      }
    }
  }
}

export function fallbackClipboard(win:Window,isDesktop:boolean,text:string){
  const desktop=win as Window & {require?:(name:'electron')=>{clipboard:{writeText(text:string):void}}}
  if(!isDesktop||!desktop.require)throw Error('Clipboard unavailable')
  desktop.require('electron').clipboard.writeText(text)
}

export async function writeWithFallback(text:string,primary:(text:string)=>Promise<void>,fallback:(text:string)=>void){
  try{await primary(text)}catch{fallback(text)}
}
