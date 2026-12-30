import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { colors } from '../../src/colors'
import {
  colorForStrategy, dominantImpression, impressionColors, impressionScores,
  normalizeColorMode, normalizeColorStrategy, randomColor, similarityColor, similarityProjection
} from '../../src/color-strategies'

const generatedColors = new Set<string>(impressionColors)

describe('color strategy migration', () => {
  it('preserves legacy actions and migrates only strategy gaps or unknown values', () => {
    expect(normalizeColorMode(undefined)).toBe('off')
    expect(normalizeColorMode('suggest')).toBe('suggest')
    expect(normalizeColorMode('auto')).toBe('auto')
    expect(normalizeColorMode('invalid')).toBe('off')
    expect(normalizeColorStrategy(undefined)).toBe('content')
    expect(normalizeColorStrategy('random')).toBe('random')
    expect(normalizeColorStrategy('legacy')).toBe('content')
  })
})

describe('impression strategy', () => {
  it('produces six finite independent scores and safely abstains on ties or weak evidence', () => {
    const empty = impressionScores('', '')
    expect(Object.keys(empty)).toEqual([...impressionColors])
    expect(Object.values(empty).every(value => Number.isFinite(value) && value >= 0)).toBe(true)
    expect(dominantImpression(empty)).toBe('none')
    expect(dominantImpression({
      red: .9, orange: .8, yellow: .1, green: .1, blue: .1, purple: .1
    })).toBe('none')
    expect(dominantImpression({
      red: 3, orange: 1, yellow: 1, green: 1, blue: 1, purple: 1
    })).toBe('red')
  })

  it('is repeatable, multilingual and stable for a nearby edit set', () => {
    const samples = [
      ['想像メモ', '静かな部屋で新しい案をひらめく'],
      ['Signal note', 'A curious test asks why the quiet trace changed?'],
      ['Notas breves', 'café, mañana, tranquilo'],
      ['短い', '✨']
    ] as const
    for (const [title, body] of samples) {
      const first = colorForStrategy('impression', {noteId:'a.md', title, body})
      expect(colorForStrategy('impression', {noteId:'a.md', title, body})).toBe(first)
      expect(colorForStrategy('impression', {noteId:'a.md', title, body:`${body} `})).toBe(first)
      expect(first === 'none' || generatedColors.has(first)).toBe(true)
    }
  })
})

describe('similarity strategy', () => {
  it('normalizes Unicode and keeps a nearby group closer than unrelated text', () => {
    const original = similarityProjection('Café 研究', 'local vector note')
    const normalized = similarityProjection('Cafe\u0301 研究', 'local vector note')
    const near = similarityProjection('Café 研究', 'local vector note draft')
    const unrelated = similarityProjection('月次会計', '支払期限と税率を照合')
    const distance = (left:typeof original, right:typeof original) =>
      Math.hypot(left.x - right.x, left.y - right.y)
    expect(distance(original, normalized)).toBe(0)
    expect(distance(original, near)).toBeLessThan(distance(original, unrelated))
  })

  it('returns repeatable palette colors or no color for short multilingual input', () => {
    for (const text of ['a', 'あ', '🙂', 'Cafe', '研究メモ', 'مرحبا', 'Привет']) {
      const first = similarityColor(text, '')
      expect(similarityColor(text, '')).toBe(first)
      expect(first === 'none' || generatedColors.has(first)).toBe(true)
    }
  })

  it('keeps a nearby edit in the existing hue when the projection stays near it', () => {
    const title = 'Aurora ledger'
    const original = 'The aurora ledger sync waits for the archive checksum.'
    const edited = 'The aurora ledger sync waits for an archive checksum.'
    const color = similarityColor(title, original)
    expect(similarityColor(title, edited, color)).toBe(color)
  })
})

describe('random strategy', () => {
  it('uses note ID rather than title or text and is balanced over synthetic IDs', () => {
    expect(colorForStrategy('random', {noteId:'stable.md', title:'A', body:'one'})).toBe(
      colorForStrategy('random', {noteId:'stable.md', title:'B', body:'unrelated'})
    )
    const counts = Object.fromEntries(impressionColors.map(color => [color, 0])) as Record<string, number>
    for (let index = 0; index < 1000; index++) counts[randomColor(`fictional-${index}.md`)]++
    expect(Math.max(...Object.values(counts)) / 1000).toBeLessThanOrEqual(.22)
    expect(Math.min(...Object.values(counts)) / 1000).toBeGreaterThanOrEqual(.12)
  })
})

describe('strategy palette visibility', () => {
  it('uses only existing palette colors with a theme-backed swatch', () => {
    const css = readFileSync('styles.css', 'utf8')
    for (const color of impressionColors) {
      expect(colors).toContain(color)
      expect(css).toContain(`.psn-color-${color}`)
      expect(css).toContain('var(--psn-note-color')
    }
  })

  it('does not change the legacy content strategy', () => {
    expect(colorForStrategy('content', {
      noteId:'legacy.md', title:'作業完了', body:''
    })).toBe('green')
  })
})
