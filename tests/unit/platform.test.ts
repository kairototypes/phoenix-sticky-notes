import { expect,test } from 'vitest'
import { desktopRuntime,mobileMode,mobileEditorScroll,mobileEditorBodyLimit,mobileEditorBodyOnly,mobileEditorShortMinimum } from '../../src/platform'
test('desktop capability follows platform, not width or Electron presence',()=>{
  const desktop={isMobile:false,isMobileApp:false,isDesktopApp:true}
  expect(mobileMode(desktop)).toBe(false);expect(desktopRuntime(desktop)).toBe(true)
  const emulated={isMobile:true,isMobileApp:false,isDesktopApp:true}
  expect(mobileMode(emulated)).toBe(true);expect(desktopRuntime(emulated)).toBe(false)
  const tablet={isMobile:false,isMobileApp:true,isDesktopApp:false}
  expect(mobileMode(tablet)).toBe(true);expect(desktopRuntime(tablet)).toBe(false)
  const phone={isMobile:true,isMobileApp:true,isDesktopApp:false}
  expect(mobileMode(phone)).toBe(true);expect(desktopRuntime(phone)).toBe(false)
})


test('mobile keyboard reveals a Done button clipped by the filter-message/list boundary',()=>{
  expect(mobileEditorScroll(187,578,155,478)).toBe(-32)
  expect(mobileEditorScroll(187,578,205,520)).toBe(0)
})
test('mobile scroll prioritizes a fully visible Done button and does not over-scroll a long editor',()=>{
  expect(mobileEditorScroll(180,550,250,590)).toBe(40)
  expect(mobileEditorScroll(180,550,250,900)).toBe(70)
  expect(mobileEditorScroll(250,250,200,300)).toBe(0)
})
test('mobile editor body height reserves space for heading and card actions',()=>{
  expect(mobileEditorBodyLimit(391,104)).toBe(279)
  expect(mobileEditorBodyLimit(100,104)).toBe(88)
})

test('only extremely short viewport with focused body prioritizes input line over heading',()=>{
  expect(mobileEditorBodyOnly(60,104,true)).toBe(true)
  expect(mobileEditorBodyOnly(60,104,false)).toBe(false)
  expect(mobileEditorBodyOnly(180,104,true)).toBe(false)
  expect(mobileEditorShortMinimum(60)).toBe(52)
  expect(mobileEditorShortMinimum(30)).toBe(44)
  expect(mobileEditorShortMinimum(300)).toBe(88)
  expect(mobileEditorScroll(84,144,182,234)).toBe(90)
})
