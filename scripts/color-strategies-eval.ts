import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  colorForStrategy, impressionColor, impressionColors, randomColor,
  similarityColor, similarityProjection
} from '../src/color-strategies'

type Sample = {title:string, body:string, edit:string}
const samples: Sample[] = [
  {title:'Aurora ledger', body:'The aurora ledger sync waits for the archive checksum.',
    edit:'The aurora ledger sync waits for an archive checksum.'},
  {title:'Cedar recipe', body:'Chop cedar fruit and simmer it with the fictional grain.',
    edit:'Chop the cedar fruit and simmer it with fictional grain.'},
  {title:'Morrow sketch', body:'Morrow tower has three imaginary balconies and a blue door.',
    edit:'Morrow tower has three imaginary balconies and one blue door.'},
  {title:'月影研究', body:'月影研究の観測値を比較して記録する。',
    edit:'月影研究の観測値を比較し、記録する。'},
  {title:'霧笛便り', body:'架空の霧笛便は毎朝七時に港へ届く。',
    edit:'架空の霧笛便は毎朝七時にその港へ届く。'},
  {title:'星灯会議', body:'星灯会議の資料に五つの仮説を添える。',
    edit:'星灯会議の資料へ五つの仮説を添える。'},
  {title:'Nieve café', body:'The fictional café keeps a small list by the window.',
    edit:'The fictional café keeps a small list beside the window.'},
  {title:'Journal de brume', body:'Aucun modèle réel: compte les ombres de la brume.',
    edit:'Aucun modèle réel: compter les ombres de la brume.'},
  {title:'Протокол Ива', body:'Вымышленная запись хранит четыре номера.',
    edit:'Вымышленная запись хранит все четыре номера.'},
  {title:'مذكرة قمرية', body:'تحتوي المذكرة الخيالية على ثلاثة فقرات قصيرة.',
    edit:'تحتوي المذكرة الخيالية على أربع فقرات قصيرة.'},
  {title:'사과 메모', body:'가상의 상자에는 작은 표가 하나 들어 있다.',
    edit:'가상의 상자에는 작은 표 한 개가 들어 있다.'},
  {title:'Δοκιμή Μπλε', body:'Το φανταστικό αρχείο περιγράφει ένα ήσυχο παράθυρο.',
    edit:'Το φανταστικό αρχείο περιγράφει ένα ήρεμο παράθυρο.'}
]

const impressionSamples = [
  ['静かな実験', '落ち着いて分析し、根拠を比較する。'],
  ['A small idea', 'Imagine a playful new shape and investigate why it works.'],
  ['Urgent', 'Hurry now! Keep an intense pace.'],
  ['Café note', 'mañana, tranquilo'],
  ['疑問メモ', 'なぜこの値なのか調べたい。'],
  ['Resting', 'A calm and quiet room.'],
  ['Number test', '001 010 100'],
  ['短い', '✨']
] as const

const anchorIndex = (value:string) => impressionColors.indexOf(value as typeof impressionColors[number])
const hueDistance = (left:string, right:string) => {
  const a = anchorIndex(left)
  const b = anchorIndex(right)
  if (a < 0 || b < 0) return 3
  const direct = Math.abs(a - b)
  return Math.min(direct, 6 - direct)
}
const average = (values:number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

const baseProjections = samples.map(sample => similarityProjection(sample.title, sample.body))
const editProjections = samples.map(sample => similarityProjection(sample.title, sample.edit))
const baseColors = samples.map(sample => similarityColor(sample.title, sample.body))
const editColors = samples.map((sample, index) =>
  similarityColor(sample.title, sample.edit, baseColors[index]))
const nearbyProjectionDistances = baseProjections.map((base, index) =>
  Math.hypot(base.x - editProjections[index].x, base.y - editProjections[index].y))
const unrelatedProjectionDistances: number[] = []
const unrelatedHueDistances: number[] = []
for (let left = 0; left < baseProjections.length; left++) {
  for (let right = left + 1; right < baseProjections.length; right++) {
    unrelatedProjectionDistances.push(Math.hypot(
      baseProjections[left].x - baseProjections[right].x,
      baseProjections[left].y - baseProjections[right].y
    ))
    unrelatedHueDistances.push(hueDistance(baseColors[left], baseColors[right]))
  }
}

const impressionStable = impressionSamples.filter(([title, body]) =>
  impressionColor(title, body) === impressionColor(title, `${body} `)).length
const impressionResults = impressionSamples.map(([title, body]) =>
  colorForStrategy('impression', {noteId:'evaluation.md', title, body}))
const randomCounts = Object.fromEntries(impressionColors.map(color => [color, 0]))
for (let index = 0; index < 1000; index++) randomCounts[randomColor(`fictional-${index}.md`)]++

const repeatable = samples.every(sample => {
  const value = similarityColor(sample.title, sample.body)
  return Array.from({length:10}, () => similarityColor(sample.title, sample.body))
    .every(candidate => candidate === value)
})

const report = {
  generatedFrom:'independent fictional examples; no human correct-color labels for new strategies',
  samples:samples.length,
  similarity:{
    repeatable100Percent:repeatable,
    nearbyExactHueMatches:baseColors.filter((color, index) => color === editColors[index]).length,
    nearbyMeanProjectionDistance:average(nearbyProjectionDistances),
    unrelatedMeanProjectionDistance:average(unrelatedProjectionDistances),
    nearbyMeanHueDistance:average(baseColors.map((color, index) => hueDistance(color, editColors[index]))),
    unrelatedMeanHueDistance:average(unrelatedHueDistances),
    abstentions:baseColors.filter(color => color === 'none').length
  },
  impression:{
    samples:impressionSamples.length,
    nearbyStable:impressionStable,
    abstentions:impressionResults.filter(color => color === 'none').length,
    repeatable100Percent:impressionSamples.every(([title, body]) => {
      const value = impressionColor(title, body)
      return Array.from({length:10}, () => impressionColor(title, body))
        .every(candidate => candidate === value)
    })
  },
  random:{
    ids:1000,
    counts:randomCounts,
    minimumRatio:Math.min(...Object.values(randomCounts)) / 1000,
    maximumRatio:Math.max(...Object.values(randomCounts)) / 1000,
    ignoresText:Array.from({length:20}, (_, index) =>
      randomColor(`stable-${index}.md`) === colorForStrategy('random', {
        noteId:`stable-${index}.md`, title:`changed ${index}`, body:'unrelated'
      })).every(Boolean)
  },
  paletteColors:[...impressionColors],
  limitations:[
    'Impression is an illustrative multilingual cue signal, not semantic or sentiment ground truth.',
    'Similarity represents Unicode string proximity and does not infer topic equivalence or translate languages.',
    'Random identity is the Vault-relative path; renaming a note changes its random color.',
    'All automatic strategies can abstain on unsafe evidence and preserve the existing color.',
    'No contrast is claimed for every third-party theme; generated colors use existing theme CSS variables.'
  ]
}

const target = process.argv[2]
const json = JSON.stringify(report, null, 2) + '\n'
if (target) {
  mkdirSync(dirname(target), {recursive:true})
  writeFileSync(target, json)
} else {
  process.stdout.write(json)
}
