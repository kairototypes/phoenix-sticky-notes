export function splitNote(text: string) {
  const header = text.match(/^\uFEFF?---[ \t]*\r?\n(?:.*\r?\n)*?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/)?.[0] ?? ''
  return { header, body: text.slice(header.length) }
}

export function updateBody(text: string, body: string) {
  const { header } = splitNote(text)
  return header + (header && !header.endsWith('\n') && body ? '\n' : '') + body
}

export function pathFor(folder: string, name: string, invalid = 'Invalid note name: ') {
  const hasControl = [...name].some(character => character.charCodeAt(0) <= 31)
  if (!name.trim() || hasControl || /[<>:"/\\|?*]|[. ]$/.test(name)) throw Error(invalid + name)
  return (folder ? folder + '/' : '') + name + '.md'
}

export function uniquePath(folder: string, name: string, exists: (path: string) => boolean, invalid?: string) {
  let path = pathFor(folder, name, invalid)
  for (let i = 1; exists(path); i++) path = pathFor(folder, `${name} ${i}`, invalid)
  return path
}

export function legacyDefaultNoteName(japanese: boolean) {
  return japanese ? '無題のファイル' : 'Untitled'
}

export class Conflict extends Error {
  constructor(readonly external: string) { super('Note changed in another editor') }
}

export function checkedBody(text: string, base: string, body: string) {
  const current = splitNote(text).body
  if (current === body) return text
  if (current !== base) throw new Conflict(current)
  return updateBody(text, body)
}

type Issue = 'failed' | 'recovered' | Conflict
interface Draft {
  body: string
  issue?: Issue
  timer?: number
  saving?: Promise<boolean>
  delay?: number
  saved?: number
}

// The file identity survives a rename. Each new input owns a distinct draft.
export class Drafts<T extends object> {
  private pending = new Map<T, Draft>()
  private bases = new WeakMap<T, string>()
  private running = new Map<T, Promise<void>>()
  private removals = new Map<T, Promise<void>>()
  private composing = new Set<T>()
  private autosaveSuspended=false
  constructor(
    private write: (file: T, body: string, base: string) => Promise<void>,
    private report: (error: unknown) => void,
    private changed?: (file: T, unmatched?: Readonly<Draft>) => void,
    private now = Date.now
  ) {}

  begin(file: T, body: string) {
    const draft = this.pending.get(file)
    if (!draft) this.bases.set(file, body)
    else if (body !== this.bases.get(file) && body !== draft.body) draft.issue = new Conflict(body)
    return draft?.body ?? body
  }
  get(file: T): Readonly<Draft> | undefined { return this.pending.get(file) }
  // A long autosave delay must not let a stale draft classify an external edit.
  colorBody(file: T, disk: string) {
    if(this.composing.has(file))return
    const draft = this.pending.get(file)
    if (!draft) return disk
    if (draft.issue || (disk !== this.bases.get(file) && disk !== draft.body)) return
    return draft.body
  }
  snapshots() {
    return Array.from(this.pending, ([file, draft]) => ({
      file, body:draft.body, base:this.bases.get(file) ?? ''
    }))
  }
  recover(file: T, body: string, base: string, saved?: number) {
    this.bases.set(file, base)
    this.pending.set(file, {body, issue:'recovered', saved})
  }

  queue(file: T, body: string, ms: number) {
    const previous = this.pending.get(file)
    window.clearTimeout(previous?.timer)
    const draft: Draft = {body, issue:previous?.issue, delay:ms, saved:this.now()}
    this.pending.set(file, draft)
    this.arm(file, draft, ms)
    this.changed?.(file)
  }
  private arm(file: T, draft: Draft, ms: number) {
    window.clearTimeout(draft.timer)
    draft.timer = undefined
    // A deletion decides first whether the draft still has a file to save into.
    if (draft.issue || this.removals.has(file) || this.composing.has(file) || this.autosaveSuspended) return
    draft.timer = window.setTimeout(() => {
      void this.flush(file, 'save').catch(this.report)
    }, ms)
  }
  removing(file: T) { return this.removals.has(file) }
  suspendComposition(file:T) {
    this.composing.add(file)
    const draft=this.pending.get(file)
    if(draft){window.clearTimeout(draft.timer);draft.timer=undefined}
  }
  resumeComposition(file:T) {
    this.composing.delete(file)
    const draft=this.pending.get(file)
    if(draft)this.arm(file,draft,draft.delay??0)
  }
  retainComposition(file:T) {
    this.composing.delete(file)
    const draft=this.pending.get(file)
    if(!draft)return
    window.clearTimeout(draft.timer);draft.timer=undefined
    draft.issue??='recovered'
    this.changed?.(file)
  }
  suspendAutosave() {
    this.autosaveSuspended=true
    for(const draft of this.pending.values()){
      window.clearTimeout(draft.timer);draft.timer=undefined
    }
  }
  resumeAutosave() {
    this.autosaveSuspended=false
    for(const [file,draft] of this.pending)this.arm(file,draft,draft.delay??0)
  }
  /** Called after an atomic/serialized read, never blindly write an interrupted draft. */
  reconcile(file:T,disk:string,resuming=true) {
    const draft=this.pending.get(file)
    if(!draft)return
    window.clearTimeout(draft.timer);draft.timer=undefined
    if(disk===draft.body){
      this.bases.set(file,disk);this.pending.delete(file);this.changed?.(file)
      return
    }
    if(disk!==this.bases.get(file)||draft.issue instanceof Conflict)draft.issue=new Conflict(disk)
    else if(resuming&&draft.issue==='failed')draft.issue=undefined
    this.changed?.(file)
  }
  readFailed(file:T,error:unknown) {
    const draft=this.pending.get(file)
    if(draft){
      window.clearTimeout(draft.timer);draft.timer=undefined
      if(!(draft.issue instanceof Conflict))draft.issue='failed'
      this.changed?.(file)
    }
    this.report(error)
  }
  // Deletes through the per-file queue. Failure restores the previous autosave state.
  // Text typed after the deletion started is returned as `late` instead of recreating the note.
  async remove(file: T, action: () => Promise<void>): Promise<false | { late?: string }> {
    if (this.removals.has(file)) return false
    const draft = this.pending.get(file)
    window.clearTimeout(draft?.timer)
    if (draft) draft.timer = undefined
    const work = this.run(file, action)
    this.removals.set(file, work)
    try {
      await work
    } catch (error) {
      this.removals.delete(file)
      const current = this.pending.get(file)
      if (current) this.arm(file, current, current.delay ?? 0)
      throw error
    }
    this.removals.delete(file)
    const current = this.pending.get(file)
    const late = current !== draft ? current : undefined
    this.cancel(file, late)
    return {late:late?.body}
  }
  orphan(file: T) {
    const draft = this.pending.get(file)
    if (!draft) return false
    this.cancel(file, draft)
    return true
  }
  cancel(file: T, unmatched?: Readonly<Draft>) {
    window.clearTimeout(this.pending.get(file)?.timer)
    this.bases.delete(file)
    this.composing.delete(file)
    if (this.pending.delete(file)) this.changed?.(file, unmatched)
  }
  run(file: T, action: () => Promise<void>) {
    const previous = this.running.get(file)
    const hasPrevious = this.running.has(file)
    const ready = hasPrevious ? previous!.catch(() => {}) : Promise.resolve()
    const work = ready.then(action).finally(() => {
      if (this.running.get(file) === work) this.running.delete(file)
    })
    this.running.set(file, work)
    return work
  }
  async flush(file: T, intent: 'save'|'retry'|'merge' = 'retry'): Promise<boolean> {
    for (let removal: Promise<void> | undefined; (removal = this.removals.get(file));) await removal.catch(() => {})
    if(this.composing.has(file))return false
    const draft = this.pending.get(file)
    if (!draft) {
      await this.running.get(file)
      return !this.pending.has(file)
    }
    if (draft.saving) return draft.saving
    if (draft.issue && (intent === 'save' || (draft.issue instanceof Conflict && intent !== 'merge'))) return false
    window.clearTimeout(draft.timer)
    const accepted = draft.issue instanceof Conflict ? draft.issue.external : undefined
    draft.saving = this.run(file, async () => {
      if (this.pending.get(file) !== draft || this.composing.has(file) || (intent === 'save' && draft.issue)) return
      const base = accepted ?? this.bases.get(file) ?? ''
      try {
        await this.write(file, draft.body, base)
      } catch (error) {
        const current = this.pending.get(file)
        if (!current) return
        window.clearTimeout(current.timer)
        current.issue = error instanceof Conflict ? error : 'failed'
        if (!(error instanceof Conflict)) this.report(error)
        this.changed?.(file)
        return
      }
      const current = this.pending.get(file)
      if (!current) return
      this.bases.set(file, draft.body)
      if (current === draft) this.pending.delete(file)
      else if (draft.issue) {
        current.issue = undefined
        this.arm(file, current, 0)
      }
      this.changed?.(file)
    }).then(() => !this.pending.has(file)).finally(() => { draft.saving = undefined })
    return draft.saving
  }
  async flushAll() {
    const files = new Set([...this.pending.keys(), ...this.running.keys()])
    const results = await Promise.allSettled([...files].map(async file => {
      const saved = await this.flush(file, 'save')
      // A blocked draft may still have an outstanding rename.
      await this.running.get(file)
      return saved
    }))
    for (const result of results) if (result.status === 'rejected') this.report(result.reason)
    return results.every(result => result.status === 'fulfilled' && result.value)
  }
}
