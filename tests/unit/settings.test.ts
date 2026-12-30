import { expect, test } from 'vitest'
import { flatSettingSpecs, settingSections, settingsRendererFor } from '../../src/setting-definitions'
import { addFolder, normalizeFolder, removeFolder, replaceFolder, uniqueFolders } from '../../src/locations'

test('shares a complete searchable definition for every setting and legacy fallback', () => {
  const specs = flatSettingSpecs()
  expect(settingSections.map(section => section.id)).toEqual([
    'phoenix','windows','storage','editing','recovery'
  ])
  expect(specs).toHaveLength(22)
  expect(new Set(specs.map(spec => spec.id)).size).toBe(specs.length)
  for (const spec of specs) {
    expect(spec.en).not.toBe('')
    expect(spec.ja).not.toBe('')
  }
  expect(specs.filter(spec => spec.key).map(spec => spec.key)).toEqual([
    'mode','min','max','farewell','flame',
    'sidebar','startup','pinned','popupPinned','width','height','popupWidth','popupHeight',
    'folders','template','prefix','dateFormat','preview','rows','delay'
  ])
  expect(settingsRendererFor(true)).toBe('definitions')
  expect(settingsRendererFor(false)).toBe('display')
})

test('migrates and validates multiple save locations while keeping root compatibility', () => {
  expect(uniqueFolders(undefined,'Notes')).toEqual({folders:['Notes'],folder:'Notes'})
  expect(uniqueFolders(['Notes','','Notes'], '')).toEqual({folders:['Notes',''],folder:''})
  expect(uniqueFolders([], 'Missing')).toEqual({folders:['Missing'],folder:'Missing'})
  expect(() => normalizeFolder('../Escape')).toThrow()
  expect(() => normalizeFolder('C:\\Notes')).toThrow()
  expect(normalizeFolder(' Folder\\Child/ ')).toBe('Folder/Child')
  expect(() => addFolder(['Notes'], 'Notes')).toThrow()
  expect(replaceFolder(['Notes',''],1,'Inbox')).toEqual(['Notes','Inbox'])
})

test('removing selected and final locations always chooses a usable folder', () => {
  expect(removeFolder(['','Notes','Inbox'],1,'Notes')).toEqual({folders:['','Inbox'],folder:'Inbox'})
  expect(removeFolder(['Notes'],0,'Notes')).toEqual({folders:[''],folder:''})
  expect(removeFolder(['Notes','Inbox'],0,'Inbox')).toEqual({folders:['Inbox'],folder:'Inbox'})
})
