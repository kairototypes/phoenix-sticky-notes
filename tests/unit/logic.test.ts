import { afterEach, expect, test, vi } from 'vitest'
import { checkedBody, Conflict, Drafts, legacyDefaultNoteName, splitNote, uniquePath, updateBody } from '../../src/logic'

afterEach(() => { vi.useRealTimers() })
test('R1 keeps a failed autosave for explicit retry after rename without spinning', async () => {
  vi.useFakeTimers()
  const file = {path:'old'}
  const report = vi.fn()
  const write = vi.fn(async (f:typeof file, text:string) => {
    if (f.path === 'old') throw Error('disk full')
    expect(text).toBe('draft')
  })
  const drafts = new Drafts(write, report)
  drafts.queue(file,'draft',50)
  await vi.advanceTimersByTimeAsync(10000)
  expect(write).toHaveBeenCalledOnce()
  expect(report).toHaveBeenCalledOnce()
  await drafts.run(file, async () => { file.path = 'renamed' })
  await drafts.flush(file)
  await drafts.flush(file)
  expect(write).toHaveBeenCalledTimes(2)
})
test.each(['---\ncolor: red\nother: [a, b]\n---\n', '---\r\ncolor: blue\r\n---\r\n', '---\n---\n', ''])('preserves YAML %j', header => {
  expect(splitNote(header + 'text\n---\nmore').body).toBe('text\n---\nmore')
  expect(updateBody(header + 'before', 'after')).toBe(header + 'after')
})
test('avoids collisions and rejects embedded paths', () => {
  expect(uniquePath('Notes', 'Sticky', path => !path.endsWith(' 2.md'))).toBe('Notes/Sticky 2.md')
  expect(() => uniquePath('', '../oops', () => false)).toThrow()
})
test('legacy default names match Obsidian before 1.16 and retain numbered collisions', () => {
  expect(legacyDefaultNoteName(false)).toBe('Untitled')
  expect(legacyDefaultNoteName(true)).toBe('無題のファイル')
  expect(uniquePath('', legacyDefaultNoteName(true), path => path === '無題のファイル.md'))
    .toBe('無題のファイル 1.md')
})
test('renames carry the latest draft and deletion cancels only its own write', async () => {
  vi.useFakeTimers()
  const saved: string[] = []
  const drafts = new Drafts<{path:string}>(async (file, text) => { saved.push(file.path + ':' + text) }, vi.fn())
  const a = { path:'old' }, b = { path:'deleted' }
  drafts.queue(a, 'first', 100)
  drafts.queue(b, 'gone', 100)
  drafts.queue(a, 'last', 100)
  await drafts.run(a, async () => { a.path = 'new' })
  drafts.cancel(b)
  await vi.advanceTimersByTimeAsync(200)
  expect(saved).toEqual(['new:last'])
})

test('R1 late success advances the baseline, not the newer input', async () => {
  const file = {}
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const write = vi.fn(async () => gate)
  const drafts = new Drafts(write, vi.fn())
  drafts.begin(file,'base')
  drafts.queue(file,'first',1000)
  const first = drafts.flush(file)
  await Promise.resolve()
  expect(write).toHaveBeenCalledOnce()
  drafts.queue(file,'second',1000)
  release()
  expect(await first).toBe(false)
  expect(drafts.snapshots()).toEqual([{file,body:'second',base:'first'}])
  await Promise.all([drafts.flush(file),drafts.flush(file)])
  expect(write).toHaveBeenCalledTimes(2)
  expect(write).toHaveBeenLastCalledWith(file,'second','first')
  expect(drafts.snapshots()).toEqual([])
})

test('R1 partial failure retains only failed files and cancellation prevents recovery', async () => {
  const bad = {}, good = {}
  const write = vi.fn(async (file:object) => { if (file === bad) throw Error('read-only') })
  const drafts = new Drafts(write, vi.fn())
  drafts.queue(bad,'keep',100)
  drafts.queue(good,'save',100)
  expect(await drafts.flushAll()).toBe(false)
  expect(drafts.snapshots()).toEqual([{file:bad,body:'keep',base:''}])
  drafts.cancel(bad)
  expect(await drafts.flushAll()).toBe(true)
  expect(drafts.snapshots()).toEqual([])
  expect(write).toHaveBeenCalledTimes(2)
})

test('R1 an in-flight failure cannot erase or repeatedly attempt a newer input', async () => {
  vi.useFakeTimers()
  const file = {}
  let fail!: (error: Error) => void
  const write = vi.fn(() => new Promise<void>((_, reject) => { fail = reject }))
  const report = vi.fn()
  const drafts = new Drafts(write, report)
  drafts.queue(file,'first',5)
  const saving = drafts.flush(file)
  await Promise.resolve()
  drafts.queue(file,'newest',5)
  fail(Error('full'))
  expect(await saving).toBe(false)
  await vi.advanceTimersByTimeAsync(200)
  expect(drafts.get(file)?.body).toBe('newest')
  expect(write).toHaveBeenCalledOnce()
  expect(report).toHaveBeenCalledOnce()
})

test('R2 preserves latest YAML and accepts own successive writes', async () => {
  const file = {}
  let disk = '---\ncolor: green\n---\nbase'
  const drafts = new Drafts(async (_,body,base) => { disk = checkedBody(disk,base,body) }, vi.fn())
  drafts.begin(file,'base')
  for (const value of ['first','second']) {
    drafts.queue(file,value,100)
    expect(await drafts.flush(file)).toBe(true)
    expect(disk).toBe('---\ncolor: green\n---\n' + value)
  }
})

test('R2 conflict suspends autosave and checks the displayed version again before merging', async () => {
  vi.useFakeTimers()
  const file = {}
  let disk = 'external'
  const write = vi.fn(async (_:object,body:string,base:string) => { disk = checkedBody(disk,base,body) })
  const drafts = new Drafts(write,vi.fn())
  drafts.begin(file,'base')
  drafts.queue(file,'mine',10)
  await vi.advanceTimersByTimeAsync(10)
  expect(drafts.get(file)?.issue).toBeInstanceOf(Conflict)
  drafts.queue(file,'merged',10)
  await vi.advanceTimersByTimeAsync(100)
  expect(write).toHaveBeenCalledOnce()
  disk = 'external 2'
  expect(await drafts.flush(file,'merge')).toBe(false)
  expect(disk).toBe('external 2')
  expect(drafts.get(file)?.issue).toMatchObject({external:disk})
  expect(await drafts.flush(file,'merge')).toBe(true)
  expect(disk).toBe('merged')
})

test('R1 shutdown waits for rename of a recovered draft without silently writing it', async () => {
  const file = {path:'old'}
  const write = vi.fn(async () => {})
  const drafts = new Drafts(write,vi.fn())
  drafts.recover(file,'mine','initial')
  expect(drafts.begin(file,'elsewhere')).toBe('mine')
  expect(drafts.get(file)?.issue).toMatchObject({external:'elsewhere'})
  const renamed = drafts.run(file, async () => {
    await new Promise(resolve => setTimeout(resolve,10))
    file.path = 'new'
  })
  expect(await drafts.flushAll()).toBe(false)
  expect(drafts.snapshots()).toEqual([{file:{path:'new'},body:'mine',base:'initial'}])
  expect(write).not.toHaveBeenCalled()
  await renamed
})

test('R1 input while retry is running resumes autosave against the successful version', async () => {
  vi.useFakeTimers()
  const file = {}
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const write = vi.fn(async () => gate)
  const drafts = new Drafts(write,vi.fn())
  drafts.recover(file,'retry','old')
  const retry = drafts.flush(file)
  await Promise.resolve()
  expect(write).toHaveBeenCalledOnce()
  drafts.queue(file,'more',50)
  release()
  expect(await retry).toBe(false)
  await vi.runAllTimersAsync()
  expect(write).toHaveBeenLastCalledWith(file,'more','retry')
  expect(drafts.snapshots()).toEqual([])
})

test('R5 a successful delete discards the pending autosave and returns text typed meanwhile', async () => {
  vi.useFakeTimers()
  const file = {}
  const write = vi.fn(async () => {})
  const changed = vi.fn()
  const drafts = new Drafts(write, vi.fn(), changed, () => 42)
  drafts.queue(file,'before',100)
  expect(drafts.get(file)).toMatchObject({body:'before', delay:100, saved:42})
  let release!: () => void
  const removing = drafts.remove(file, () => new Promise<void>(resolve => { release = resolve }))
  expect(drafts.removing(file)).toBe(true)
  expect(await drafts.remove(file, async () => { throw Error('second') })).toBe(false)
  drafts.queue(file,'typed meanwhile',10)
  await vi.advanceTimersByTimeAsync(500)
  expect(write).not.toHaveBeenCalled()
  release()
  expect(await removing).toEqual({late:'typed meanwhile'})
  expect(drafts.removing(file)).toBe(false)
  expect(drafts.snapshots()).toEqual([])
  await vi.advanceTimersByTimeAsync(500)
  expect(write).not.toHaveBeenCalled()
  drafts.queue(file,'after',10)
  expect(await drafts.remove(file, async () => {})).toEqual({late:undefined})
})

test('R5 a failed delete resumes autosave without new input and keeps the newest text', async () => {
  vi.useFakeTimers()
  const file = {}
  const saved: string[] = []
  const drafts = new Drafts(async (_:object, body:string) => { saved.push(body) }, vi.fn())
  drafts.queue(file,'pending',300)
  let fail!: (error: Error) => void
  const removing = drafts.remove(file, () => new Promise<void>((_, reject) => { fail = reject }))
  await vi.advanceTimersByTimeAsync(1000)
  expect(saved).toEqual([])
  drafts.queue(file,'typed during delete',50)
  await vi.advanceTimersByTimeAsync(1000)
  expect(saved).toEqual([])
  fail(Error('locked'))
  await expect(removing).rejects.toThrow('locked')
  expect(drafts.removing(file)).toBe(false)
  await vi.advanceTimersByTimeAsync(49)
  expect(saved).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(saved).toEqual(['typed during delete'])
  expect(drafts.snapshots()).toEqual([])
})

test('R5 failed and conflicting drafts stay blocked after a failed delete', async () => {
  vi.useFakeTimers()
  const failed = {}, conflict = {}
  let disk = 'theirs'
  const write = vi.fn(async (file:object, body:string, base:string) => {
    if (file === failed) throw Error('read-only')
    disk = checkedBody(disk, base, body)
  })
  const drafts = new Drafts(write, vi.fn())
  drafts.queue(failed,'failed draft',10)
  drafts.begin(conflict,'base')
  drafts.queue(conflict,'mine',10)
  await vi.advanceTimersByTimeAsync(10)
  expect(drafts.get(failed)?.issue).toBe('failed')
  expect(drafts.get(conflict)?.issue).toBeInstanceOf(Conflict)
  for (const file of [failed, conflict]) {
    await expect(drafts.remove(file, async () => { throw Error('trash failed') })).rejects.toThrow('trash failed')
  }
  await vi.advanceTimersByTimeAsync(1000)
  expect(write).toHaveBeenCalledTimes(2)
  expect(disk).toBe('theirs')
  expect(drafts.get(failed)?.issue).toBe('failed')
  expect(drafts.get(conflict)?.issue).toMatchObject({external:'theirs'})
  expect(await drafts.flush(conflict,'merge')).toBe(true)
  expect(disk).toBe('mine')
})

test('R5 saving waits for a delete in progress and never writes a deleted note', async () => {
  const file = {}
  const write = vi.fn(async () => {})
  const drafts = new Drafts(write, vi.fn())
  drafts.queue(file,'draft',10000)
  let release!: () => void
  const removing = drafts.remove(file, () => new Promise<void>(resolve => { release = resolve }))
  const saving = drafts.flush(file,'retry')
  const all = drafts.flushAll()
  await Promise.resolve()
  expect(write).not.toHaveBeenCalled()
  release()
  await removing
  expect(await saving).toBe(true)
  expect(await all).toBe(true)
  expect(write).not.toHaveBeenCalled()
  drafts.queue(file,'kept',10000)
  const failing = drafts.remove(file, async () => { throw Error('busy') })
  const retry = drafts.flush(file,'retry')
  await expect(failing).rejects.toThrow('busy')
  expect(await retry).toBe(true)
  expect(write).toHaveBeenCalledWith(file,'kept','')
})

test('R6 external deletion changes the latest draft to unmatched only once', async () => {
  vi.useFakeTimers()
  const file = {}
  const changed = vi.fn()
  const write = vi.fn(async () => {})
  const drafts = new Drafts(write, vi.fn(), changed)
  drafts.queue(file,'oldest',10)
  drafts.queue(file,'latest',10000)
  expect(drafts.orphan(file)).toBe(true)
  expect(drafts.orphan(file)).toBe(false)
  expect(drafts.snapshots()).toEqual([])
  expect(changed).toHaveBeenLastCalledWith(file, expect.objectContaining({body:'latest'}))
  expect(changed).toHaveBeenCalledTimes(3)
  await vi.runAllTimersAsync()
  expect(write).not.toHaveBeenCalled()
})