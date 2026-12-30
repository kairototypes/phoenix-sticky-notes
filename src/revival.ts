export function validRange(min: number, max: number) {
  return Number.isSafeInteger(min) && Number.isSafeInteger(max) && min >= 1 && min <= max
}

export class Revival {
  private timer?: number
  private stopped = false
  constructor(private show: () => void, private random = Math.random) {}
  schedule(min: number, max: number) {
    if (!validRange(min, max)) throw RangeError('Invalid wait range')
    if (this.stopped || this.timer !== undefined) return
    const seconds = min + Math.floor(this.random() * (max - min + 1))
    const wait = (remaining: number) => {
      const step = Math.min(remaining, 2147483647)
      this.timer = window.setTimeout(() => {
        this.timer = undefined
        if (remaining > step) wait(remaining - step)
        else this.show()
      }, step)
    }
    wait(seconds * 1000)
  }
  cancel() {
    window.clearTimeout(this.timer)
    this.timer = undefined
  }
  stop() {
    this.stopped = true
    this.cancel()
  }
}

export class WindowGeneration {
  private value = 0
  begin() { return ++this.value }
  invalidate() { ++this.value }
  isCurrent(value: number) { return value === this.value }
}

export interface Bounds { x:number, y:number, width:number, height:number }

export function readDisplayAreas(
  read: () => {workArea: Bounds}[] | undefined,
  report: (error: unknown) => void = () => undefined
) {
  try {
    const areas = read()?.map(display => display.workArea).filter(area =>
      [area.x,area.y,area.width,area.height].every(Number.isFinite) && area.width > 0 && area.height > 0)
    return areas?.length ? areas : undefined
  } catch (error) {
    report(error)
    return undefined
  }
}

export class BoundsObserver {
  private pending?: number
  private lastValid?: Bounds
  constructor(private read: () => Bounds | undefined, private save: (bounds: Bounds) => void) {}
  observe(immediate = false) {
    const current = this.read() ?? (immediate ? this.lastValid : undefined)
    if (!current) return
    this.lastValid = current
    window.clearTimeout(this.pending)
    if (immediate) {
      this.pending = undefined
      this.save({...current})
    } else {
      this.pending = window.setTimeout(() => {
        this.pending = undefined
        this.save({...current})
      },250)
    }
  }
  stop(saveLast = false) {
    if (saveLast) this.observe(true)
    window.clearTimeout(this.pending)
    this.pending = undefined
  }
}

const overlap = (box: Bounds, area: Bounds) => Math.max(0,
  Math.min(box.x + box.width, area.x + area.width) - Math.max(box.x, area.x)) *
  Math.max(0, Math.min(box.y + box.height, area.y + area.height) - Math.max(box.y, area.y))

const titleBarHeight = 32
const minimumVisibleTitleWidth = 120
const minimumVisibleTitleHeight = 20
function visibleTitleBar(box: Bounds, area: Bounds) {
  return Math.max(0, Math.min(box.x + box.width, area.x + area.width) - Math.max(box.x, area.x)) >=
    minimumVisibleTitleWidth &&
    Math.max(0, Math.min(box.y + titleBarHeight, area.y + area.height) - Math.max(box.y, area.y)) >=
    minimumVisibleTitleHeight
}

export function displayForBounds(box: Bounds, displays: Bounds[]) {
  let selected = displays[0]
  let largest = selected ? overlap(box, selected) : 0
  for (const area of displays.slice(1)) {
    const current = overlap(box, area)
    if (current > largest) {
      selected = area
      largest = current
    }
  }
  return selected
}

export function visibleBounds(box: Bounds, displays: Bounds[], preferred = displays[0]) {
  if (!displays.length) return {...box}
  if (displays.some(area => visibleTitleBar(box, area))) return {...box}
  const area = displayForBounds(box, displays)
  const target = overlap(box, area) > 0 ? area : preferred ?? area
  const width = Math.min(Math.max(240, box.width), target.width)
  const height = Math.min(Math.max(200, box.height), target.height)
  return {
    x: Math.max(target.x, Math.min(box.x, target.x + target.width - width)),
    y: Math.max(target.y, Math.min(box.y, target.y + target.height - height)),
    width,
    height
  }
}
