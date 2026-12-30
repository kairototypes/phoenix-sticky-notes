import { expect, test, vi } from 'vitest'
import { applyColor, colors, colorSnapshot, displayColor, validateColorFrontmatter } from '../../src/colors'
import { checkedBody, Drafts } from '../../src/logic'

test('recognizes the compatible colors and only displays unknown or missing values as accent', () => {
  for (const color of colors) expect(displayColor(color)).toBe(color)
  for (const value of [undefined, '', 'ultraviolet', null, 3]) expect(displayColor(value)).toBe('accent')
  const frontmatter = {color:'ultraviolet', other:'kept'}
  expect(displayColor(frontmatter.color)).toBe('accent')
  expect(frontmatter.color).toBe('ultraviolet')
})

test('detects color conflicts including absent versus null and preserves other properties', () => {
  const frontmatter: Record<string, unknown> = {color:'red', other:['keep']}
  const expected = colorSnapshot(frontmatter)
  frontmatter.color = 'blue'
  expect(() => applyColor(frontmatter, expected, 'green')).toThrow('color conflict')
  expect(frontmatter).toEqual({color:'blue', other:['keep']})
  const before = colorSnapshot(frontmatter)
  applyColor(frontmatter, before, null)
  expect(frontmatter).toEqual({other:['keep']})
  const absent = colorSnapshot(frontmatter)
  frontmatter.color = null
  expect(() => applyColor(frontmatter, absent, 'red')).toThrow('color conflict')
})

test('rejects unclosed, malformed and non-mapping frontmatter before a color write', () => {
  const parse = vi.fn((yaml: string): unknown => {
    if (yaml.includes('[broken')) throw Error('invalid YAML')
    return yaml.includes('- item') ? ['item'] : {}
  })
  expect(() => validateColorFrontmatter('plain text', parse)).not.toThrow()
  expect(parse).not.toHaveBeenCalled()
  expect(() => validateColorFrontmatter('---\ncolor: red\n', parse)).toThrow('unclosed')
  expect(() => validateColorFrontmatter('---\ncolor: [broken\n---\nbody', parse)).toThrow('invalid YAML')
  expect(() => validateColorFrontmatter('---\n- item\n---\nbody', parse)).toThrow('mapping')
  expect(() => validateColorFrontmatter('---\r\ncolor: red\r\n...\r\nbody', parse)).not.toThrow()
})

test('serializes a color write with a pending body save and retains the updated frontmatter', async () => {
  const file = {}
  let text = '---\ncolor: red\n---\nold'
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const drafts = new Drafts<object>(async (_file, body, base) => {
    await gate
    text = checkedBody(text, base, body)
  }, vi.fn())
  drafts.begin(file, 'old')
  drafts.queue(file, 'draft', 60000)
  const saving = drafts.flush(file)
  const changing = drafts.run(file, async () => { text = text.replace('red', 'blue') })
  release()
  await Promise.all([saving, changing])
  expect(text).toBe('---\ncolor: blue\n---\ndraft')
})

test('body conflict is still detected after a serialized color write', async () => {
  const file = {}
  let text = '---\ncolor: red\n---\nexternal body'
  const drafts = new Drafts<object>(async (_file, body, base) => {
    text = checkedBody(text, base, body)
  }, vi.fn())
  drafts.begin(file, 'original')
  drafts.queue(file, 'draft', 60000)
  await drafts.run(file, async () => { text = text.replace('red', 'blue') })
  expect(await drafts.flush(file)).toBe(false)
  expect(drafts.get(file)?.body).toBe('draft')
  expect(text).toBe('---\ncolor: blue\n---\nexternal body')
})
