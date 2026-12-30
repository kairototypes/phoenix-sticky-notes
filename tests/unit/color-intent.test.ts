import { afterEach, expect, test, vi } from 'vitest'
import { predict } from '../../src/color-intent'
import { Drafts } from '../../src/logic'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('coloring uses an unsaved draft only while the original file body still matches', () => {
  vi.stubGlobal('window', globalThis)
  vi.useFakeTimers()
  const file = {}
  const drafts = new Drafts<object>(() => Promise.resolve(),vi.fn())
  drafts.begin(file,'original')
  drafts.queue(file,'typing',60000)
  expect(drafts.colorBody(file,'original')).toBe('typing')
  expect(drafts.colorBody(file,'external edit')).toBeUndefined()
  drafts.cancel(file)
  expect(drafts.colorBody(file,'external edit')).toBe('external edit')
  drafts.recover(file,'recovered','original')
  expect(drafts.colorBody(file,'original')).toBeUndefined()
})

test('shipping classifier ignores URLs, YAML, code and abstains on negations', () => {
  for (const body of ['','  ','https://example.com/urgent','急ぎではない','確認待ちではない','not urgent',
    '---\nname: emergency\n---\nメモ','`emergency`']) expect(predict('メモ',body)).toBe('none')
})

test('shipping classifier handles all eight recommendation colors', () => {
  const examples = {
    red:'サービス停止中', orange:'明日までに初稿を送る', yellow:'承認待ち', green:'作業完了',
    blue:'復旧手順', cyan:'日程調整', pink:'Gift idea for a friend', purple:'新機能アイデア'
  }
  for (const [color,title] of Object.entries(examples)) expect(predict(title,'')).toBe(color)
})
