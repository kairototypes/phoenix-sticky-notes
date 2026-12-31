import { expect,test } from 'vitest'
import { archiveFor, compareNotes, isArchiveEntry, matchesNote, movedPath, toppingDefaults, validateArchive } from '../../src/toppings'
test('new features default off without affecting existing colors',() => {
  expect([toppingDefaults.bodyCopy,toppingDefaults.searchEnabled,toppingDefaults.archiveEnabled,
    toppingDefaults.pinEnabled,toppingDefaults.filterEnabled,toppingDefaults.sortEnabled]).toEqual(Array(6).fill(false))
})
test('search titles and text without case sensitivity, AND with any selected color',() => {
  expect(matchesNote('ABC','text','bc','red',new Set(['red','blue']))).toBe(true)
  expect(matchesNote('ABC','tExT','text','green',new Set(['red','blue']))).toBe(false)
  expect(matchesNote('a','TEXT','text',undefined,new Set(['none']))).toBe(true)
  expect(matchesNote('a','x','', 'accent',new Set(['none']))).toBe(false)
})
test('sort pin groups by chosen order then stable path',() => {
  const a={path:'A.md',basename:'A',stat:{mtime:1,ctime:4}},b={path:'B.md',basename:'B',stat:{mtime:9,ctime:2}}
  expect(compareNotes(a,b,'updated',new Set())).toBeGreaterThan(0)
  expect(compareNotes(a,b,'created',new Set())).toBeLessThan(0)
  expect(compareNotes(a,b,'updated',new Set(['A.md']))).toBeLessThan(0)
  expect(compareNotes(a,{...b,stat:a.stat},'updated',new Set())).toBeLessThan(0)
})
test('archive paths are vault-relative, distinct from registered locations and hidden folders',() => {
  expect(isArchiveEntry({from:'a.md',to:'Archive/a.md',pending:true})).toBe(true)
  for (const record of [{from:'../a.md',to:'ok.md'},{from:'a.md',to:'.secret/b.md'},{from:'a.md',to:'a.md'}])
    expect(isArchiveEntry(record)).toBe(false)
  expect(archiveFor('',{})).toBe('Archive')
  expect(archiveFor('Notes',{})).toBe('Notes/Archive')
  expect(archiveFor('Notes',{Notes:'Kept'})).toBe('Kept')
  for(const path of ['../x','/','.obsidian/a','Notes','N/../M','Z:/bad']) expect(() => validateArchive('Notes',path,['Notes'])).toThrow()
  expect(movedPath('A/B/C.md','A','D')).toBe('D/B/C.md')
  expect(movedPath('AB/C.md','A','D')).toBe('AB/C.md')
})
