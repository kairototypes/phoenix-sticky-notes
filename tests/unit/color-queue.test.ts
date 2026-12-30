import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ColorQueue } from '../../src/color-queue'

describe('ColorQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('trailing debounces and starts only for scheduled work', async () => {
    const work = vi.fn(async () => {})
    const queue = new ColorQueue(work, vi.fn())
    const file = {}

    queue.finish(file)
    expect(work).not.toHaveBeenCalled()
    queue.schedule(file, 10)
    vi.advanceTimersByTime(5)
    queue.schedule(file, 10)
    await vi.advanceTimersByTimeAsync(9)
    expect(work).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('accepts zero delay and finish starts immediately', async () => {
    const work = vi.fn(async () => {})
    const queue = new ColorQueue(work, vi.fn())
    const first = {}
    const second = {}

    queue.schedule(first, 0)
    await vi.runAllTimersAsync()
    queue.schedule(second, 100)
    queue.finish(second)

    expect(work).toHaveBeenCalledTimes(2)
  })

  it('invalidates cancelled and superseded async work', async () => {
    const states: boolean[] = []
    let release: (() => void) | undefined
    const work = vi.fn(async (_file: object, current: () => boolean) => {
      await new Promise<void>(resolve => {
        release = resolve
      })
      states.push(current())
    })
    const queue = new ColorQueue(work, vi.fn())
    const file = {}

    queue.schedule(file, 0)
    await vi.runAllTimersAsync()
    const firstRelease = release
    queue.schedule(file, 0)
    firstRelease?.()
    await Promise.resolve()
    await vi.runAllTimersAsync()
    const secondRelease = release
    queue.cancel(file)
    secondRelease?.()
    await Promise.resolve()

    expect(states).toEqual([false, false])
  })

  it('does not let stale completion remove a newer request', async () => {
    let release: (() => void) | undefined
    const work = vi.fn(async () => {
      await new Promise<void>(resolve => {
        release = resolve
      })
    })
    const queue = new ColorQueue(work, vi.fn())
    const file = {}

    queue.schedule(file, 0)
    await vi.runAllTimersAsync()
    queue.schedule(file, 10)
    release?.()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(10)

    expect(work).toHaveBeenCalledTimes(2)
  })

  it('clears pending work and invalidates the running callback', async () => {
    const work = vi.fn((_file: object, _current: () => boolean) => new Promise<void>(resolve => {
      window.setTimeout(resolve, 500)
    }))
    const queue = new ColorQueue(work, vi.fn())
    queue.schedule({}, 0)
    queue.schedule({})
    await vi.advanceTimersByTimeAsync(1)
    const current = work.mock.calls[0][1]
    expect(current()).toBe(true)
    queue.clear()
    expect(current()).toBe(false)
    await vi.runAllTimersAsync()
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('reports each failure independently', async () => {
    const error = new Error('failed')
    const report = vi.fn()
    const work = vi.fn(async () => {
      throw error
    })
    const queue = new ColorQueue(work, report)
    const running = {}
    const pending = {}

    queue.schedule(running, 0)
    queue.schedule(pending, 100)
    await vi.runAllTimersAsync()
    queue.clear()
    await vi.advanceTimersByTimeAsync(100)

    expect(report).toHaveBeenCalledWith(error)
    expect(work).toHaveBeenCalledTimes(2)
  })
})
