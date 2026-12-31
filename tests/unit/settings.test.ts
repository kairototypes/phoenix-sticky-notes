import { expect, test } from 'vitest'
import { colorModeDescriptions, colorStrategyDescriptions, flatSettingSpecs, settingSections, settingsRendererFor } from '../../src/setting-definitions'
import {
  addFolder, folderSuggestionValues, loadLocations, normalizeFolder, normalizeFolderInput,
  normalizeFolderSelection, removeFolder, replaceFolder, uniqueFolders
} from '../../src/locations'

test('shares a complete searchable definition for every setting and legacy fallback', () => {
  const specs = flatSettingSpecs()
  const folders = specs.find(spec => spec.id === 'folders')!
  expect(settingSections.map(section => section.id)).toEqual([
    'phoenix','toppings','windows','storage','editing','recovery'
  ])
  expect(specs).toHaveLength(32)
  expect(new Set(specs.map(spec => spec.id)).size).toBe(specs.length)
  for (const spec of specs) {
    expect(spec.en).not.toBe('')
    expect(spec.ja).not.toBe('')
  }
  expect(specs.flatMap(spec=>spec.key?[spec.key]:(spec.keys??[]))).toEqual([
    'mode','min','max','farewell','flame',
    'quickMemoEnabled','bodyCopy','searchEnabled','pinEnabled','sortEnabled','archiveEnabled','promotionEnabled',
    'colorEnabled','colorMode','colorStrategy','filterEnabled','sidebar','startup','pinned','popupPinned',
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
  const items = settingSections.find(section => section.id === 'toppings')!.items
  const index = items.findIndex(spec => spec.id === 'color-enabled')
  expect(index).toBeGreaterThanOrEqual(0)
  expect(items[index+1]).toMatchObject({
    id:'color-mode', key:'colorMode', kind:'dropdown',
    choices:{off:['Off','オフ'], suggest:['Suggest a color','おすすめ表示'], auto:['Automatic','自動色付け']}
  })
  expect(items[index+2]).toMatchObject({
    id:'color-strategy', key:'colorStrategy', kind:'dropdown',
    choices:{
      content:['Content (classifier v0.4.0)','内容分類'],
      impression:['Impression','印象'],
      similarity:['Similarity','類似度'],
      random:['Random per note','ランダム']
    }
  })
  expect(items[index+1].modeDependent).toBeUndefined()
  expect(colorModeDescriptions.off[1]).toBe('自動で色を付けたり、おすすめを表示したりしません。自分で色を選ぶことはできます。')
  expect(colorModeDescriptions.suggest[1]).toContain('選んだ判定方式')
  expect(colorModeDescriptions.suggest[1]).toContain('自分で選ぶまで付箋の色は変わりません。')
  expect(colorModeDescriptions.auto[1]).toContain('通常の自動色付けでは変えません。')
  expect(colorStrategyDescriptions.content[1]).toBe('文章の内容の種類に合わせて、あらかじめ決めた色を選びます。')
  expect(colorStrategyDescriptions.impression[1]).toContain('判断しにくいときは今の色を残します。')
  expect(colorStrategyDescriptions.similarity[1]).toContain('意味の近さは比べません。')
  expect(colorStrategyDescriptions.random[1]).toContain('名前や保存場所を変えると色が変わることがあります。')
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
