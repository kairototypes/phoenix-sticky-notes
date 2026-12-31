export interface PlatformMode {
  isMobile:boolean
  isMobileApp:boolean
  isDesktopApp:boolean
}
/** Obsidian's UI emulation also selects the mobile path; width never does. */
export function mobileMode(platform:PlatformMode){
  return platform.isMobile||platform.isMobileApp
}
export function desktopRuntime(platform:PlatformMode){
  return platform.isDesktopApp&&!mobileMode(platform)
}


/** Keep the editing heading inside the actual scrolling list, not just the window. */
export function mobileEditorScroll(top:number,bottom:number,headingTop:number,bodyBottom:number){
  if(![top,bottom,headingTop,bodyBottom].every(Number.isFinite)||bottom<=top)return 0
  const headingOffset=headingTop-top
  if(headingOffset<0)return headingOffset
  return Math.max(0,Math.min(bodyBottom-bottom,headingOffset))
}
export function mobileEditorBodyLimit(visibleHeight:number,headingToBody:number){
  return Math.max(88,Math.floor(visibleHeight-Math.max(0,headingToBody)-8))
}

/** If the heading and one editable line cannot physically fit, prefer the focused body.
 * The heading becomes visible again when the keyboard/available area grows.
 */
export function mobileEditorBodyOnly(visibleHeight:number,headingToBody:number,bodyFocused:boolean){
  return bodyFocused&&visibleHeight<Math.max(0,headingToBody)+44+8
}
export function mobileEditorShortMinimum(visibleHeight:number){
  return Math.max(44,Math.min(88,Math.floor(visibleHeight-8)))
}
