import { expect, test, vi } from 'vitest'
import { farewells, pickFarewell } from '../../src/farewell'

test('selects every farewell pair by the full uniform interval', () => {
  expect(farewells).toEqual([
    {ja:'また会おう。', en:'See you again.'},
    {ja:'逃げられると思った？', en:'Thought you could get away?'},
    {ja:'何度でも蘇るさ。', en:"I'll rise again. And again."},
    {ja:'ちょっと灰になってくる。', en:'Off to be ashes for a bit.'},
    {ja:'閉じたな？', en:'So, you closed me?'},
    {ja:'不死鳥って知ってる？', en:'Ever heard of a phoenix?'},
    {ja:'これは一時的な別れだ。', en:'This is only a temporary goodbye.'},
    {ja:'復活の準備に入ります。', en:'Preparing for resurrection.'},
    {ja:'消したつもりかね？', en:"You think I'm gone?"},
    {ja:'まだ俺のターンは終わってない。', en:"My turn isn't over yet."}
  ])
  farewells.forEach((pair,index) => {
    const random = () => (index + 0.5) / farewells.length
    expect(pickFarewell(true, random)).toBe(pair.ja)
    expect(pickFarewell(false, random)).toBe(pair.en)
  })
})

test('allows the same farewell on consecutive independent draws', () => {
  const random = vi.fn(() => 0)
  expect(pickFarewell(true, random)).toBe('また会おう。')
  expect(pickFarewell(true, random)).toBe('また会おう。')
  expect(random).toHaveBeenCalledTimes(2)
})
