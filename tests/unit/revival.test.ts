import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Revival, visibleBounds } from '../../src/revival'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
test('draws both inclusive limits on successive closes, ignores duplicate close', () => {
  const show = vi.fn()
  const random = vi.fn().mockReturnValueOnce(0).mockReturnValueOnce(0.99999)
  const timer = new Revival(show, random)
  timer.schedule(30, 300)
  timer.schedule(1, 1)
  vi.advanceTimersByTime(29999)
  expect(show).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  timer.schedule(30, 300)
  vi.advanceTimersByTime(299999)
  expect(show).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(show).toHaveBeenCalledTimes(2)
})
test.each([[0,3],[1.5,2],[3,2],[1,Infinity],[NaN,3]])('rejects %s–%s', (min,max) => {
  expect(() => new Revival(vi.fn()).schedule(min,max)).toThrow(RangeError)
})
test('manual open cancels, fixed delay can be rescheduled, shutdown is permanent', () => {
  const show = vi.fn()
  const timer = new Revival(show)
  timer.schedule(3,3)
  timer.cancel()
  vi.advanceTimersByTime(4000)
  expect(show).not.toHaveBeenCalled()
  timer.schedule(3,3)
  vi.advanceTimersByTime(3000)
  expect(show).toHaveBeenCalledOnce()
  timer.schedule(3,3)
  timer.stop()
  timer.schedule(3,3)
  vi.runAllTimers()
  expect(show).toHaveBeenCalledOnce()
})
test('retains a negative-origin monitor until disconnected and fits the remaining work area', () => {
  const primary = {x:0,y:0,width:800,height:500}
  const other = {x:-1200,y:0,width:1200,height:900}
  const box = {x:-1000,y:50,width:360,height:600}
  expect(visibleBounds(box,[primary,other])).toEqual(box)
  expect(visibleBounds(box,[primary])).toEqual({x:0,y:0,width:360,height:500})
})
