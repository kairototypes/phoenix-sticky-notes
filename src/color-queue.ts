type Entry = { timer: number | undefined }

export class ColorQueue<T extends object> {
  private readonly entries = new Map<T, Entry>()

  constructor(
    private readonly work: (file: T, current: () => boolean) => Promise<void>,
    private readonly report: (error: unknown) => void
  ) {}

  schedule(file: T, delay = 2000) {
    this.cancel(file)
    const entry: Entry = { timer: undefined }
    this.entries.set(file, entry)
    entry.timer = window.setTimeout(() => this.start(file, entry), delay)
  }

  finish(file: T) {
    const entry = this.entries.get(file)
    if (!entry || entry.timer === undefined) return
    this.start(file, entry)
  }

  cancel(file: T) {
    const entry = this.entries.get(file)
    if (!entry) return
    this.entries.delete(file)
    if (entry.timer !== undefined) window.clearTimeout(entry.timer)
  }

  files(){return [...this.entries.keys()]}
  clear() {
    const entries = [...this.entries]
    this.entries.clear()
    for (const [, entry] of entries) {
      if (entry.timer !== undefined) window.clearTimeout(entry.timer)
    }
  }

  private start(file: T, entry: Entry) {
    if (this.entries.get(file) !== entry || entry.timer === undefined) return
    window.clearTimeout(entry.timer)
    entry.timer = undefined
    void this.run(file, entry)
  }

  private async run(file: T, entry: Entry) {
    try {
      await this.work(file, () => this.entries.get(file) === entry)
    } catch (error) {
      this.report(error)
    } finally {
      if (this.entries.get(file) === entry) this.entries.delete(file)
    }
  }
}
