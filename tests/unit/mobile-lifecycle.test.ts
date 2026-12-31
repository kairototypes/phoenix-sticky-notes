import { afterEach,beforeEach,expect,test,vi } from 'vitest'
import { checkedBody,Conflict,Drafts } from '../../src/logic'
import { ColorQueue } from '../../src/color-queue'
beforeEach(()=>vi.useFakeTimers())
afterEach(()=>vi.useRealTimers())
test('interrupted mobile draft compares disk before rearming and cannot overwrite external changes',async()=>{
 const f={},report=vi.fn(),changed=vi.fn()
 let disk='base'
 const drafts=new Drafts(async(_file,body,base)=>{disk=checkedBody(disk,base,body)},report,changed)
 drafts.begin(f,disk);drafts.queue(f,'mine',100)
 drafts.suspendAutosave();await vi.advanceTimersByTimeAsync(500)
 expect(disk).toBe('base');expect(drafts.get(f)?.body).toBe('mine')
 disk='external';drafts.reconcile(f,disk);drafts.resumeAutosave()
 await vi.advanceTimersByTimeAsync(500)
 expect(disk).toBe('external');expect(drafts.get(f)?.issue).toEqual(new Conflict('external'))
 expect(await drafts.flush(f,'save')).toBe(false)
 expect(await drafts.flush(f,'merge')).toBe(true);expect(disk).toBe('mine')
})
test('composition text is backed up but not automatically committed, and can be retained on close',async()=>{
 const file={},changed=vi.fn(),write=vi.fn(async()=>{})
 const drafts=new Drafts(write,vi.fn(),changed)
 drafts.begin(file,'base');drafts.suspendComposition(file);drafts.queue(file,'変換中',10)
 expect(changed).toHaveBeenCalled();expect(drafts.snapshots()[0].body).toBe('変換中')
 await vi.advanceTimersByTimeAsync(100);expect(write).not.toHaveBeenCalled()
 drafts.suspendAutosave();expect(await drafts.flushAll()).toBe(false)
 drafts.retainComposition(file);drafts.resumeAutosave()
 await vi.runAllTimersAsync();expect(write).not.toHaveBeenCalled()
 expect(drafts.begin(file,'base')).toBe('変換中');expect(drafts.get(file)?.issue).toBe('recovered')
 expect(await drafts.flush(file,'retry')).toBe(true);expect(write).toHaveBeenCalledTimes(1)
})
test('old write completion cannot erase new input interrupted during the write',async()=>{
 const file={},changed=vi.fn()
 let disk='base';let release:()=>void=()=>{}
 let first=true
 const draft=new Drafts(async(_f,body,base)=>{
  if(first){first=false;await new Promise<void>(done=>{release=done})}
  disk=checkedBody(disk,base,body)
 },vi.fn(),changed)
 draft.begin(file,disk);draft.queue(file,'first',10000);draft.suspendAutosave()
 const writing=draft.flush(file,'save');await Promise.resolve()
 draft.queue(file,'newer',10000);expect(draft.snapshots()[0].body).toBe('newer')
 release();await writing
 expect(disk).toBe('first');expect(draft.get(file)?.body).toBe('newer')
 draft.reconcile(file,disk);draft.resumeAutosave()
 expect(await draft.flush(file,'save')).toBe(true);expect(disk).toBe('newer')
})
test('already-saved draft is cleared only after matching disk and read failure retains it',async()=>{
 const file={},write=vi.fn(async()=>{}),report=vi.fn()
 const d=new Drafts(write,report)
 d.begin(file,'base');d.queue(file,'new',1000);d.suspendAutosave()
 d.readFailed(file,Error('read rejected'));expect(d.get(file)?.issue).toBe('failed')
 expect(d.get(file)?.body).toBe('new');expect(report).toHaveBeenCalled()
 d.reconcile(file,'new');expect(d.get(file)).toBeUndefined();expect(write).not.toHaveBeenCalled()
 d.queue(file,'newer',1000);d.resumeAutosave()
 await d.flush(file,'save');expect(write).toHaveBeenCalledWith(file,'newer','new')
})
test('interruption cancels stale color work and exposes only previously queued targets',async()=>{
 const a={},b={},validity:boolean[]=[];let release:()=>void=()=>{}
 const q=new ColorQueue(async(_f,current)=>{await new Promise<void>(done=>{release=done});validity.push(current())},vi.fn())
 q.schedule(a,1);q.schedule(b,1000);await vi.advanceTimersByTimeAsync(1)
 expect(q.files()).toEqual([a,b])
 q.clear();release();await Promise.resolve();await Promise.resolve()
 expect(q.files()).toEqual([]);expect(validity).toEqual([false])
})
