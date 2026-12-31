import { afterEach,beforeEach,expect,test,vi } from 'vitest'
import { DesktopWindows,fallbackClipboard,writeWithFallback } from '../../src/desktop'
import { availableSettings,settingSections } from '../../src/setting-definitions'

beforeEach(()=>vi.useFakeTimers())
afterEach(()=>vi.useRealTimers())
test('requires the desktop platform and a callable popout capability before opening or scheduling',()=>{
 const open=vi.fn(()=>({})),show=vi.fn()
 let desktop=false,api:typeof open|undefined=open
 const operations=new DesktopWindows(()=>desktop,()=>api,show)
 expect(operations.available).toBe(false)
 expect(()=>operations.open()).toThrow()
 operations.schedule(1,1);vi.runAllTimers()
 expect(open).not.toHaveBeenCalled();expect(show).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0)
 desktop=true;api=undefined
 expect(operations.available).toBe(false)
 expect(()=>operations.open()).toThrow()
 operations.schedule(1,1);expect(vi.getTimerCount()).toBe(0)
 expect(open).not.toHaveBeenCalled();expect(show).not.toHaveBeenCalled()
 api=open
 expect(operations.available).toBe(true)
 expect(operations.open()).toEqual({});expect(open).toHaveBeenCalledOnce()
 operations.schedule(1,1);desktop=false;vi.runAllTimers()
 expect(show).not.toHaveBeenCalled()
 desktop=true;operations.schedule(1,1);vi.runAllTimers()
 expect(show).toHaveBeenCalledOnce()
})
test('unavailable windows never call Electron and common settings preserve original definitions',()=>{
 const require=vi.fn(()=>{throw Error('must not load Electron')})
 const win={require} as unknown as Window
 const operations=new DesktopWindows(()=>false,()=>vi.fn(),vi.fn())
 expect(operations.native(win)).toBeUndefined()
 expect(operations.areas(win)).toBeUndefined()
 expect(operations.pin(win,true)).toBe(false)
 operations.monitor(win,undefined,vi.fn())(true)
 expect(require).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0)
 const common=availableSettings(false).flatMap(s=>s.items)
 expect(common.map(s=>s.key)).toContain('pinEnabled')
 expect(common.map(s=>s.key)).toContain('sidebar')
 for(const key of ['mode','startup','pinned','popupPinned','width','height','popupWidth','popupHeight'])expect(common.map(s=>s.key)).not.toContain(key)
 expect(availableSettings(true)).toBe(settingSections)
 expect(settingSections[0].id).toBe('phoenix')
})
test('only invokes Electron when ordinary clipboard write fails and never converts failure to success',async()=>{
 const fallback=vi.fn(),primary=vi.fn(async()=>{})
 await writeWithFallback('text',primary,fallback)
 expect(primary).toHaveBeenCalledWith('text');expect(fallback).not.toHaveBeenCalled()
 const denied=vi.fn(async()=>{throw Error('denied')})
 await expect(writeWithFallback('text',denied,()=>fallbackClipboard({} as Window,false,'text'))).rejects.toThrow()
 const writeText=vi.fn(),require=vi.fn(()=>({clipboard:{writeText}}))
 const fake={require} as unknown as Window
 expect(()=>fallbackClipboard(fake,false,'text')).toThrow();expect(require).not.toHaveBeenCalled()
 await writeWithFallback('text',denied,body=>fallbackClipboard(fake,true,body))
 expect(writeText).toHaveBeenCalledWith('text')
 await expect(writeWithFallback('text',denied,()=>{throw Error('denied')})).rejects.toThrow('denied')
})
