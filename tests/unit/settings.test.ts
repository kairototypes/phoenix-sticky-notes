import { expect, test } from 'vitest'
import { flatSettingSpecs, settingSections, settingsRendererFor } from '../../src/setting-definitions'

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
    'folder','template','prefix','dateFormat','preview','rows','delay'
  ])
  expect(settingsRendererFor(true)).toBe('definitions')
  expect(settingsRendererFor(false)).toBe('display')
})
