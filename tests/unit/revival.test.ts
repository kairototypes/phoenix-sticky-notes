import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  BoundsObserver, displayForBounds, readDisplayAreas, Revival, visibleBounds, WindowGeneration
} from '../../src/revival'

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
test('invalidates an opening window and accepts only the newer generation', () => {
  const generation = new WindowGeneration()
  const stale = generation.begin()
  generation.invalidate()
  expect(generation.isCurrent(stale)).toBe(false)
  const current = generation.begin()
  expect(generation.isCurrent(current)).toBe(true)
  expect(generation.isCurrent(stale)).toBe(false)
})
test('retains a negative-origin monitor until disconnected and fits the remaining work area', () => {
  const primary = {x:0,y:0,width:800,height:500}
  const other = {x:-1200,y:0,width:1200,height:900}
  const box = {x:-1000,y:50,width:360,height:600}
  expect(visibleBounds(box,[primary,other])).toEqual(box)
  expect(visibleBounds(box,[primary])).toEqual({x:0,y:0,width:360,height:500})
})
test('selects the largest overlapping display and uses the main display only with no overlap', () => {
  const left = {x:-1000,y:-500,width:1000,height:1000}
  const right = {x:0,y:0,width:1600,height:900}
  const spanning = {x:-300,y:40,width:700,height:500}
  expect(displayForBounds(spanning,[left,right])).toEqual(right)
  expect(visibleBounds({x:2300,y:200,width:360,height:500},[left,right],left))
    .toEqual({x:-360,y:0,width:360,height:500})
  expect(visibleBounds({x:690,y:300,width:360,height:500},[left,right],left))
    .toEqual({x:690,y:300,width:360,height:500})
})
test('keeps a partially offscreen title bar and corrects only insufficient visibility', () => {
  const display = {x:0,y:0,width:800,height:600}
  expect(visibleBounds({x:-200,y:50,width:360,height:300},[display]))
    .toEqual({x:-200,y:50,width:360,height:300})
  expect(visibleBounds({x:-241,y:50,width:360,height:300},[display]))
    .toEqual({x:0,y:50,width:360,height:300})
  expect(visibleBounds({x:200,y:-13,width:360,height:300},[display]))
    .toEqual({x:200,y:0,width:360,height:300})
})
test('treats display enumeration failure or invalid geometry as unavailable', () => {
  const report = vi.fn()
  expect(readDisplayAreas(() => { throw Error('unavailable') }, report)).toBeUndefined()
  expect(report).toHaveBeenCalledOnce()
  expect(readDisplayAreas(() => [{
    workArea:{x:0,y:0,width:0,height:500}
  }])).toBeUndefined()
})
test('debounces normal bounds and retains them through minimized or maximized closure', () => {
  const save = vi.fn()
  let bounds = {x:10,y:20,width:360,height:500}
  let normal: typeof bounds | undefined = bounds
  const observer = new BoundsObserver(() => normal, save)
  observer.observe()
  vi.advanceTimersByTime(249)
  expect(save).not.toHaveBeenCalled()
  bounds = {x:37,y:20,width:420,height:500}
  normal = bounds
  observer.observe()
  vi.advanceTimersByTime(250)
  expect(save).toHaveBeenLastCalledWith(bounds)
  normal = undefined
  observer.observe()
  observer.stop(true)
  expect(save).toHaveBeenLastCalledWith(bounds)
  expect(save).toHaveBeenCalledTimes(2)
})
