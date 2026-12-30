import { expect, test, vi } from 'vitest'
import { flameEnvelope, flamePoint, startFlame } from '../../src/flame'

function fixture(reduced = false) {
  const callbacks: FrameRequestCallback[] = []
  const listeners = new Map<string, EventListenerOrEventListenerObject>()
  const mediaListeners = new Map<string, EventListenerOrEventListenerObject>()
  const media = {
    matches:reduced,
    addEventListener:vi.fn((name: string, callback: EventListenerOrEventListenerObject) => mediaListeners.set(name, callback)),
    removeEventListener:vi.fn((name: string) => mediaListeners.delete(name))
  }
  const gradient = {addColorStop:vi.fn()}
  const context = {
    clearRect:vi.fn(), createRadialGradient:vi.fn(() => gradient), fillRect:vi.fn(),
    beginPath:vi.fn(), moveTo:vi.fn(), lineTo:vi.fn(), closePath:vi.fn(), stroke:vi.fn(), arc:vi.fn(),
    fill:vi.fn(), setTransform:vi.fn()
  }
  const canvas = {
    width:0, height:0, className:'', setAttribute:vi.fn(), remove:vi.fn(),
    getContext:vi.fn(() => context)
  }
  const win = {
    matchMedia:vi.fn(() => media), performance:{now:() => 100}, devicePixelRatio:3, closed:false,
    requestAnimationFrame:vi.fn((callback: FrameRequestCallback) => { callbacks.push(callback); return callbacks.length }),
    cancelAnimationFrame:vi.fn(),
    addEventListener:vi.fn((name: string, callback: EventListenerOrEventListenerObject) => listeners.set(name, callback)),
    removeEventListener:vi.fn((name: string) => listeners.delete(name))
  }
  const classes = new Set<string>()
  const root = {
    ownerDocument:{defaultView:win, createElement:vi.fn(() => canvas)},
    clientWidth:1200, clientHeight:900, isConnected:true, appendChild:vi.fn(),
    classList:{add:(value: string) => classes.add(value), remove:(value: string) => classes.delete(value)}
  }
  return {root:root as unknown as HTMLElement, win, canvas, context, callbacks, media, listeners, mediaListeners, classes}
}

test('envelope and projected depth progress through ignition and fade', () => {
  expect([0,450,2300,3000].map(flameEnvelope)).toEqual([0,1,1,0])
  expect(flameEnvelope(2650)).toBeCloseTo(0.5)
  expect(flamePoint(0,0).depth).toBeCloseTo(1)
  expect(flamePoint(0.25,0).depth).toBeCloseTo(-1)
  expect(flamePoint(0,Math.PI / 0.003).depth).toBeCloseTo(-1)
})

test('uses the owner window, caps the canvas and stops at three seconds', () => {
  const f = fixture()
  startFlame(f.root, 'dramatic')
  expect(f.win.requestAnimationFrame).toHaveBeenCalledOnce()
  f.callbacks[0](550)
  expect(f.canvas.width).toBe(800)
  expect(f.canvas.height).toBe(600)
  expect(f.context.closePath).toHaveBeenCalledTimes(126)
  f.callbacks[1](3100)
  expect(f.canvas.remove).toHaveBeenCalledOnce()
  expect(f.classes.size).toBe(0)
  expect(f.listeners.size).toBe(0)
  expect(f.mediaListeners.size).toBe(0)
})

test('dramatic ribbon joins adjacent projected sections and tapers to a tip', () => {
  const f = fixture()
  startFlame(f.root, 'dramatic')
  f.callbacks[0](1300)
  const starts = new Set<string>()
  const ends = new Set<string>()
  for (let i = 0; i < 63; i++) {
    starts.add(JSON.stringify([f.context.moveTo.mock.calls[i * 2], f.context.lineTo.mock.calls[i * 6 + 2]]))
    ends.add(JSON.stringify([f.context.lineTo.mock.calls[i * 6], f.context.lineTo.mock.calls[i * 6 + 1]]))
  }
  expect([...starts].filter(section => ends.has(section))).toHaveLength(62)
  const tip = JSON.parse([...ends].find(section => !starts.has(section))!) as number[][]
  expect(tip[0]).toEqual(tip[1])
})

test('subtle style retains its independent small strokes', () => {
  const f = fixture()
  startFlame(f.root, 'subtle')
  f.callbacks[0](1300)
  expect(f.context.stroke).toHaveBeenCalledTimes(64)
  expect(f.context.closePath).not.toHaveBeenCalled()
})

test('ignores stale callbacks and preserves a restarted effect', () => {
  const f = fixture()
  const stop = startFlame(f.root, 'subtle')
  stop()
  startFlame(f.root, 'dramatic')
  f.callbacks[0](200)
  stop()
  expect(f.canvas.remove).toHaveBeenCalledOnce()
  expect(f.classes.has('psn-dramatic')).toBe(true)
  expect(f.win.requestAnimationFrame).toHaveBeenCalledTimes(2)
})

test('reduced motion is immediate and a later preference change stops rendering', () => {
  const reduced = fixture(true)
  startFlame(reduced.root, 'dramatic')
  expect(reduced.canvas.getContext).not.toHaveBeenCalled()
  expect(reduced.win.requestAnimationFrame).not.toHaveBeenCalled()
  const f = fixture()
  startFlame(f.root, 'subtle')
  f.media.matches = true
  const callback = f.mediaListeners.get('change')
  if (typeof callback === 'function') callback(new Event('change'))
  expect(f.canvas.remove).toHaveBeenCalledOnce()
  expect(f.win.cancelAnimationFrame).toHaveBeenCalledOnce()
})

test('window close and drawing failures clean up the effect', () => {
  const closed = fixture()
  startFlame(closed.root, 'subtle')
  closed.win.closed = true
  closed.callbacks[0](200)
  expect(closed.canvas.remove).toHaveBeenCalledOnce()
  const broken = fixture()
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  broken.context.clearRect.mockImplementation(() => { throw Error('canvas failure') })
  startFlame(broken.root, 'dramatic')
  broken.callbacks[0](200)
  expect(broken.canvas.remove).toHaveBeenCalledOnce()
  expect(warning).toHaveBeenCalledOnce()
  warning.mockRestore()
})
