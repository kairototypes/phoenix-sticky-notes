import { TAbstractFile, TFile, TFolder, Vault } from 'obsidian'
import { splitNote } from './logic'

// Only the current folder is cached. Both views share in-flight reads.
export class NoteList {
  readonly bodies = new Map<TFile, string>()
  private reads = new Map<TFile, Promise<void>>()
  private dirty = new Set<TFile>()
  private timer?: number
  private loading?: Promise<void>
  private folder?: string

  constructor(private vault: Vault, private publish: (file: TFile) => void,
    private resetViews: () => void, private report: (error: unknown) => void) {}

  clear() {
    window.clearTimeout(this.timer)
    this.timer = undefined
    this.folder = undefined
    this.loading = undefined
    this.reads.clear()
    this.dirty.clear()
    this.bodies.clear()
  }
  load(folder: string) {
    if (this.folder === folder && this.loading) return this.loading
    this.clear()
    this.folder = folder
    const parent = folder ? this.vault.getFolderByPath(folder) : this.vault.getRoot()
    const files = (parent?.children ?? []).filter((file): file is TFile =>
      file instanceof TFile && file.extension.toLowerCase() === 'md')
    const job = Promise.all(files.map(file => this.read(file, false))).then(() => {})
    let pending: Promise<void>
    pending = job.catch(error => {
      if (this.loading === pending) this.loading = undefined
      throw error
    })
    this.loading = pending
    return pending
  }
  private read(file: TFile, publish: boolean) {
    const job = this.vault.cachedRead(file).then(text => {
      if (this.reads.get(file) !== job) return
      this.bodies.set(file, splitNote(text).body)
      if (publish) this.publish(file)
    }).catch(error => {
      if (this.reads.get(file) !== job) return
      this.report(error)
      throw error
    }).finally(() => {
      if (this.reads.get(file) === job) this.reads.delete(file)
    })
    this.reads.set(file, job)
    return job
  }
  change(file: TAbstractFile, oldPath?: string, deleted = false) {
    const folder = this.folder
    if (folder === undefined) return
    if (file instanceof TFolder) {
      if ([file.path, oldPath].some(path => path && (folder === path || folder.startsWith(path + '/')))) {
        this.clear()
        this.resetViews()
      }
      return
    }
    if (!(file instanceof TFile)) return
    const parent = file.parent?.isRoot() ? '' : file.parent?.path
    const included = !deleted && parent === folder && file.extension.toLowerCase() === 'md'
    // Invalidate immediately, not when the next batch starts.
    const reading = this.reads.delete(file)
    if (!included) {
      const queued = this.dirty.delete(file)
      if (this.bodies.delete(file) || reading || queued) this.publish(file)
      return
    }
    this.dirty.add(file)
    if (this.timer !== undefined) return
    this.timer = window.setTimeout(() => {
      this.timer = undefined
      for (const changed of this.dirty) void this.read(changed, true).catch(() => {})
      this.dirty.clear()
    }, 0)
  }
}
