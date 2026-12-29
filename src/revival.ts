export function validRange(min: number, max: number) {
  return Number.isSafeInteger(min) && Number.isSafeInteger(max) && min >= 1 && min <= max
}

export class Revival {
  private timer?: ReturnType<typeof setTimeout>
  private stopped = false
  constructor(private show: () => void, private random = Math.random) {}
  schedule(min: number, max: number) {
    if (!validRange(min, max)) throw RangeError('Invalid wait range')
    if (this.stopped || this.timer !== undefined) return
    const seconds = min + Math.floor(this.random() * (max - min + 1))
    const wait = (remaining: number) => {
      const step = Math.min(remaining, 2147483647)
      this.timer = setTimeout(() => {
        this.timer = undefined
        if (remaining > step) wait(remaining - step)
        else this.show()
      }, step)
    }
    wait(seconds * 1000)
  }
  cancel() {
    clearTimeout(this.timer)
    this.timer = undefined
  }
  stop() {
    this.stopped = true
    this.cancel()
  }
}

export interface Bounds { x:number, y:number, width:number, height:number }
export function visibleBounds(box: Bounds, displays: Bounds[]) {
  const area = displays.find(d => d.x <= box.x && box.x < d.x + d.width && d.y <= box.y && box.y < d.y + d.height) ?? displays[0]
  const width = Math.min(Math.max(240, box.width), area.width)
  const height = Math.min(Math.max(200, box.height), area.height)
  return {
    x: Math.max(area.x, Math.min(box.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(box.y, area.y + area.height - height)),
    width, height
  }
}
