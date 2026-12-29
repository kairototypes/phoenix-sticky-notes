import { expect, test } from 'vitest'
import { orphanName, parseBackup, rescuePath, serializeBackup } from '../../src/backup'

const ids = () => {
  let n = 0
  return () => 'id' + n++
}

test('R4 reads the R1 array format as drafts', () => {
  const raw = JSON.stringify([{path:'A.md', body:'a', base:'old'}, {path:'Sub/B.md', body:'b', base:''}])
  expect(parseBackup(raw, ids())).toEqual({
    drafts:[{path:'A.md', body:'a', base:'old', saved:undefined}, {path:'Sub/B.md', body:'b', base:'', saved:undefined}],
    orphans:[], invalid:[]
  })
  expect(parseBackup(null)).toEqual({drafts:[], orphans:[], invalid:[]})
})

test('R4 versioned data keeps drafts and unmatched drafts with their time across a round trip', () => {
  const raw = serializeBackup([{path:'A.md', body:'a', base:'old', saved:1700000000000}],
    [{id:'x', path:'Gone.md', body:'kept', saved:1700000001000}, {id:'y', path:'', body:'nameless'}])!
  expect((JSON.parse(raw) as {version: number}).version).toBe(2)
  expect(parseBackup(raw, ids())).toEqual({
    drafts:[{path:'A.md', body:'a', base:'old', saved:1700000000000}],
    orphans:[{id:'x', path:'Gone.md', body:'kept', saved:1700000001000}, {id:'y', path:'', body:'nameless', saved:undefined}],
    invalid:[]
  })
  expect(serializeBackup([], [])).toBeNull()
})

test('R4 one damaged entry never hides the others and any surviving text is salvaged', () => {
  const raw = JSON.stringify({version:2, drafts:[
    {path:'Ok.md', body:'ok', base:'b'},
    {path:'NoBase.md', body:'no base'},
    {path:7, body:'numeric path', base:'b'},
    {path:'NoBody.md', base:'b'},
    'text', null, 5
  ], orphans:[
    {id:'same', path:'One.md', body:'one', saved:-1},
    {id:'same', path:'Two.md', body:'two', saved:'yesterday'},
    {path:'Three.md', body:3}
  ]})
  const result = parseBackup(raw, ids())
  expect(result.drafts).toEqual([{path:'Ok.md', body:'ok', base:'b', saved:undefined}])
  expect(result.orphans).toEqual([
    {id:'id0', path:'NoBase.md', body:'no base', saved:undefined},
    {id:'id1', path:'', body:'numeric path', saved:undefined},
    {id:'same', path:'One.md', body:'one', saved:undefined},
    {id:'id2', path:'Two.md', body:'two', saved:undefined}
  ])
  expect(result.invalid).toEqual(['{"path":"NoBody.md","base":"b"}', '"text"', 'null', '5', '{"path":"Three.md","body":3}'])
})

test('R4 unreadable or unknown backups are set aside whole', () => {
  for (const raw of ['{broken', '"text"', '{"version":2}', '{"version":2,"drafts":{}}', '42']) {
    expect(parseBackup(raw, ids())).toEqual({drafts:[], orphans:[], invalid:[raw]})
  }
})

test('R4 a malformed orphans section does not hide valid drafts', () => {
  const draft = {path:'Valid.md', body:'mine', base:'old'}
  const raw = JSON.stringify({version:2, drafts:[draft], orphans:{broken:true}})
  const result = parseBackup(raw)
  expect(result.drafts).toEqual([draft])
  expect(result.orphans).toEqual([])
  expect(result.invalid.map(item => JSON.parse(item) as unknown)).toEqual([{orphans:{broken:true}}])
})

test('R4 a damaged drafts section does not hide unmatched drafts', () => {
  const orphan = {id:'one', path:'Missing.md', body:'kept'}
  for (const drafts of [null, 'broken']) {
    const result = parseBackup(JSON.stringify({version:2, drafts, orphans:[orphan]}))
    expect(result.orphans).toEqual([orphan])
    expect(result.drafts).toEqual([])
    expect(result.invalid.map(item => JSON.parse(item) as unknown)).toEqual([{drafts}])
  }
})

test('R4 recovery path stays beside the original, avoids every existing file and handles unknown names', () => {
  const files = new Set(['Notes/Idea.md', 'Notes/Idea 1.md', 'Inbox/Idea.md'])
  const exists = (path:string) => files.has(path)
  const folders = (folder:string) => folder === '' || folder === 'Notes'
  expect(rescuePath('Notes/Idea.md', 'Inbox', 'Recovered', folders, exists)).toBe('Notes/Idea 2.md')
  expect(rescuePath('Gone/Idea.md', 'Inbox', 'Recovered', folders, exists)).toBe('Inbox/Idea 1.md')
  expect(rescuePath('Gone/Idea.md', '', 'Recovered', folders, exists)).toBe('Idea.md')
  expect(rescuePath('', 'Inbox', 'Recovered', folders, exists)).toBe('Inbox/Recovered.md')
  expect(rescuePath('Notes/.md', 'Inbox', 'Recovered', folders, exists)).toBe('Notes/Recovered.md')
  expect(orphanName('Deep/Path/Name.MD')).toBe('Name')
  expect(orphanName('')).toBe('')
})
