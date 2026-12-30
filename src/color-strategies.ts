import { predict } from './color-intent'
import type { NoteColor } from './colors'

export const colorStrategies = ['content', 'impression', 'similarity', 'random'] as const
export type ColorStrategy = typeof colorStrategies[number]
export const colorModes = ['off', 'suggest', 'auto'] as const
export type ColorMode = typeof colorModes[number]
export type StrategyColor = NoteColor | 'none'

export function normalizeColorMode(value: unknown): ColorMode {
  return colorModes.includes(value as ColorMode) ? value as ColorMode : 'off'
}

export function normalizeColorStrategy(value: unknown): ColorStrategy {
  return colorStrategies.includes(value as ColorStrategy) ? value as ColorStrategy : 'content'
}

export const impressionColors = [
  'red', 'orange', 'yellow', 'green', 'blue', 'purple'
] as const satisfies readonly NoteColor[]
export type ImpressionDimension = typeof impressionColors[number]
export type ImpressionScores = Record<ImpressionDimension, number>

const cueSets: Record<ImpressionDimension, readonly string[]> = {
  red:[
    'urgent', 'hurry', 'energetic', 'intense', 'action now', 'go now',
    '緊急', '急いで', '直ちに', '活発', '勢い', '今すぐ'
  ],
  orange:[
    'bright', 'lighthearted', 'playful', 'easy', 'joyful', 'warm', 'sunny',
    '軽やか', '明るい', '楽しい', '気軽', 'ほっとする', '暖かい'
  ],
  yellow:[
    'curious', 'wonder', 'why', 'what if', 'question', 'explore', 'investigate',
    '好奇心', '疑問', 'なぜ', 'どうして', 'かもしれない', '探って', '調べたい'
  ],
  green:[
    'calm', 'quiet', 'relaxed', 'steady', 'rest', 'peaceful', 'settled',
    '落ち着', '静か', '穏やか', '安心', '休息', 'ゆっくり', '安定'
  ],
  blue:[
    'analyze', 'analysis', 'evidence', 'measure', 'compare', 'data', 'reason',
    'analytical', '検証', '分析', '根拠', '比較', '測定', '論理', '数値'
  ],
  purple:[
    'imagine', 'imaginative', 'idea', 'creative', 'dream', 'invent', 'story',
    '想像', '発想', '創造', '夢', '物語', 'ひらめき', '新しい案'
  ]
}

function normalizedText(title: string, body: string) {
  return `${title}\n${body}`.normalize('NFKC').toLowerCase()
    .replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '')
    .replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)|`[^`\n]*`|(?:https?:\/\/|www\.)\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function countCues(text: string, cues: readonly string[]) {
  return cues.reduce((score, cue) => {
    const index = text.indexOf(cue)
    if (index < 0) return score
    let count = 1
    let next = text.indexOf(cue, index + cue.length)
    while (next >= 0 && count < 3) {
      count++
      next = text.indexOf(cue, next + cue.length)
    }
    return score + 1 + (count - 1) * .25
  }, 0)
}

export function impressionScores(title: string, body: string): ImpressionScores {
  const text = normalizedText(title, body)
  const scores = Object.fromEntries(impressionColors.map(color => [
    color, countCues(text, cueSets[color])
  ])) as ImpressionScores
  scores.yellow += (text.match(/[?？]/gu)?.length ?? 0) * .2
  scores.red += Math.min(text.match(/[!！]/gu)?.length ?? 0, 3) * .2
  scores.orange += (text.match(/😀|😄|😊|☀️|✨|🎉/gu)?.length ?? 0) * .2
  for (const color of impressionColors) scores[color] = Math.min(scores[color], 6)
  return scores
}

export function dominantImpression(scores: ImpressionScores): StrategyColor {
  const ranked = impressionColors
    .map(color => ({color, score:scores[color]}))
    .sort((a, b) => b.score - a.score || impressionColors.indexOf(a.color) - impressionColors.indexOf(b.color))
  const best = ranked[0]
  const margin = best.score - ranked[1].score
  return best.score >= 1 && margin >= .4 ? best.color : 'none'
}

export function impressionColor(title: string, body: string): StrategyColor {
  return dominantImpression(impressionScores(title, body))
}

function hashText(text: string, seed = 2166136261) {
  let hash = seed >>> 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    hash = Math.imul(hash ^ (code & 0xff), 16777619)
    hash = Math.imul(hash ^ (code >>> 8), 16777619)
  }
  return hash >>> 0
}

function avalanche(value: number) {
  value ^= value >>> 16
  value = Math.imul(value, 0x7feb352d)
  value ^= value >>> 15
  value = Math.imul(value, 0x846ca68b)
  return (value ^ (value >>> 16)) >>> 0
}

export interface SimilarityProjection {
  x: number
  y: number
  grams: number
}

const dimensions = 64
const projectionSeed = 0.3819660112501051

export function similarityProjection(title: string, body: string): SimilarityProjection {
  const text = normalizedText(title, body)
  const points = Array.from(text)
  const buckets = new Float64Array(dimensions)
  let grams = 0
  for (let size = 1; size <= 3; size++) {
    for (let start = 0; start + size <= points.length; start++) {
      const gram = points.slice(start, start + size).join('')
      const hash = hashText(gram, 0x811c9dc5 ^ size)
      const bucket = hash % dimensions
      const sign = (hash & 0x80000000) === 0 ? 1 : -1
      buckets[bucket] += sign * (size === 1 ? .15 : size === 2 ? .75 : 1)
      grams++
    }
  }
  let x = 0
  let y = 0
  for (let index = 0; index < dimensions; index++) {
    const angle = 2 * Math.PI * ((index * projectionSeed + .071) % 1)
    x += buckets[index] * Math.cos(angle)
    y += buckets[index] * Math.sin(angle)
  }
  const length = Math.hypot(x, y)
  return {x:length ? x / length : 0, y:length ? y / length : 0, grams}
}

export function similarityColor(title: string, body: string, previous?: unknown): StrategyColor {
  const projected = similarityProjection(title, body)
  if (projected.grams < 1 || Math.hypot(projected.x, projected.y) < .5) return 'none'
  const angle = (Math.atan2(projected.y, projected.x) * 180 / Math.PI + 450) % 360
  const previousIndex = impressionColors.indexOf(previous as typeof impressionColors[number])
  if (previousIndex >= 0) {
    const distance = Math.abs(angle - previousIndex * 60)
    if (Math.min(distance, 360 - distance) <= 42) return impressionColors[previousIndex]
  }
  return impressionColors[Math.round(angle / 60) % impressionColors.length]
}

export function randomColor(noteId: string): NoteColor {
  const value = avalanche(hashText(noteId))
  return impressionColors[value % impressionColors.length]
}

export interface ColorStrategyInput {
  noteId: string
  title: string
  body: string
  previous?: unknown
}

export function colorForStrategy(strategy: ColorStrategy, input: ColorStrategyInput): StrategyColor {
  if (strategy === 'impression') return impressionColor(input.title, input.body)
  if (strategy === 'similarity') return similarityColor(input.title, input.body, input.previous)
  if (strategy === 'random') return randomColor(input.noteId)
  return predict(input.title, input.body)
}
