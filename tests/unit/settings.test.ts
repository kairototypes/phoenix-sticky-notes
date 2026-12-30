import { expect, test } from 'vitest'
import { flatSettingSpecs, settingSections, settingsRendererFor } from '../../src/setting-definitions'
import {
  addFolder, folderSuggestionValues, loadLocations, normalizeFolder, normalizeFolderInput,
  normalizeFolderSelection, removeFolder, replaceFolder, uniqueFolders
} from '../../src/locations'

test('shares a complete searchable definition for every setting and legacy fallback', () => {
  const specs = flatSettingSpecs()
  const folders = specs.find(spec => spec.id === 'folders')!
  expect(settingSections.map(section => section.id)).toEqual([
    'phoenix','windows','storage','editing','recovery'
  ])
  expect(specs).toHaveLength(25)
  expect(new Set(specs.map(spec => spec.id)).size).toBe(specs.length)
  for (const spec of specs) {
    expect(spec.en).not.toBe('')
    expect(spec.ja).not.toBe('')
  }
  expect(specs.filter(spec => spec.key).map(spec => spec.key)).toEqual([
    'mode','min','max','farewell','flame',
    'colorEnabled','colorMode','colorStrategy','sidebar','startup','pinned','popupPinned',
    'width','height','popupWidth','popupHeight',
    'folders','template','prefix','dateFormat','preview','rows','delay'
  ])
  expect(settingsRendererFor(true)).toBe('definitions')
  expect(settingsRendererFor(false)).toBe('display')
  expect(folders.desc?.[0]).toContain('/')
  expect(folders.desc?.[0]).toContain('Enter')
  expect(folders.desc?.[0]).toContain('Blank')
  expect(folders.desc?.[1]).toContain(' / ')
  expect(folders.desc?.[1]).toContain('Enter')
  expect(folders.desc?.[1]).toContain('空欄')
})

test('places bilingual coloring choices directly under the color toggle in both renderers', () => {
  const items = settingSections.find(section => section.id === 'windows')!.items
  const index = items.findIndex(spec => spec.id === 'color-enabled')
  expect(index).toBeGreaterThanOrEqual(0)
  expect(items[index+1]).toMatchObject({
    id:'color-mode', key:'colorMode', kind:'dropdown',
    choices:{off:['Off','オフ'], suggest:['Suggest a color','おすすめ表示'], auto:['Automatic','自動色付け']}
  })
  expect(items[index+2]).toMatchObject({
    id:'color-strategy', key:'colorStrategy', kind:'dropdown',
    choices:{
      content:['Content (0.4.0 classifier)','Content（0.4.0分類器）'],
      impression:['Impression','Impression（印象）'],
      similarity:['Similarity','Similarity（類似度）'],
      random:['Random per note','Random（ノート別）']
    }
  })
  expect(items[index+1].modeDependent).toBeUndefined()
})

test('migrates and validates multiple save locations while keeping root compatibility', () => {
  expect(uniqueFolders(undefined,'Notes')).toEqual({folders:['Notes'],folder:'Notes'})
  expect(uniqueFolders(['Notes','','Notes'], '')).toEqual({folders:['Notes',''],folder:''})
  expect(uniqueFolders(['Notes',''], 'Missing')).toEqual({folders:['Notes',''],folder:'Notes'})
  expect(() => uniqueFolders([], 'Missing')).toThrow()
  expect(() => normalizeFolder('../Escape')).toThrow()
  expect(() => normalizeFolder('C:\\Notes')).toThrow()
  expect(() => normalizeFolderInput('   ')).toThrow()
  expect(() => normalizeFolder('Bad\u0001Name')).toThrow()
  expect(normalizeFolder(' Folder\\Child/ ')).toBe('Folder/Child')
  expect(normalizeFolderInput('/')).toBe('')
  expect(() => normalizeFolder('//')).toThrow('Invalid vault-relative folder')
  expect(() => normalizeFolder('\\')).toThrow('Invalid vault-relative folder')
  expect(() => normalizeFolder('   ')).toThrow('Invalid vault-relative folder')
  expect(() => normalizeFolderInput('///')).toThrow('Invalid vault-relative folder')
  expect(normalizeFolder('')).toBe('')
  expect(normalizeFolderSelection('')).toBe('')
  expect(() => normalizeFolderSelection(' ')).toThrow()
  expect(() => addFolder(['Notes'], 'Notes')).toThrow()
  expect(replaceFolder(['Notes',''],1,'','Inbox')).toEqual(['Notes','Inbox'])
  expect(() => replaceFolder(['Notes',''],1,'Old','Inbox')).toThrow('another view')
})

test('loads corrupted registrations without replacing the stored original', () => {
  expect(loadLocations(undefined, undefined)).toEqual({
    folders:[''], folder:'', blocked:false, migrated:false
  })
  expect(loadLocations(['Good','../Bad','Good',' '], 'Missing')).toEqual({
    folders:['Good'], folder:'Good', blocked:false, migrated:true
  })
  expect(loadLocations(['../Bad',' '], '')).toMatchObject({
    folders:[''], folder:'', blocked:true
  })
  expect(loadLocations(['A','file.md'], 'file.md', undefined, path => path === 'file.md')).toEqual({
    folders:['A'], folder:'A', blocked:false, migrated:true
  })
  expect(loadLocations(['//','\\'], '', {folders:[''],folder:''})).toMatchObject({
    folders:[''], folder:'', blocked:true
  })
  expect(loadLocations([''], '')).toMatchObject({
    folders:[''], folder:'', blocked:false, migrated:false
  })
})

test('removing selected locations keeps a valid registration and forbids the last removal', () => {
  expect(removeFolder(['','Notes','Inbox'],1,'Notes','Notes')).toEqual({folders:['','Inbox'],folder:''})
  expect(removeFolder(['Notes','Inbox'],0,'Notes','Inbox')).toEqual({folders:['Inbox'],folder:'Inbox'})
  expect(() => removeFolder(['Notes'],0,'Notes','Notes')).toThrow('last save location')
  expect(() => removeFolder(['Notes','Inbox'],1,'Old','Inbox')).toThrow('another view')
})

test('ranks folder suggestions by prefix and caps the displayed list', () => {
  const folders = [
    '',
    ...Array.from({length:55}, (_, index) => `Parent/Match-${String(index).padStart(2,'0')}`),
    'Match-Direct','Other-Match','Match-Second'
  ]
  expect(folderSuggestionValues(folders, 'Match')).toEqual([
    'Match-Direct','Match-Second','Other-Match',
    ...Array.from({length:47}, (_, index) => `Parent/Match-${String(index).padStart(2,'0')}`)
  ])
  expect(folderSuggestionValues(folders, 'match')).toHaveLength(50)
  expect(folderSuggestionValues(folders, '/')).toEqual([''])
})
