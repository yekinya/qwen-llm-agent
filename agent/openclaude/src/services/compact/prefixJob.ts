// A candidate belongs to one session and thread. A CLI spends at most one
// inference slot on background compaction, even when several agents are active.
type Row = { uuid: string }
type Candidate<T> = {
  ids: string[]
  controller: AbortController
  done: Promise<void>
  value?: T
  error?: unknown
  settled: boolean
  dispose: () => void
}

async function waitForJob(done: Promise<void>, signal: AbortSignal) {
  if (signal.aborted) return
  let finish!: () => void
  const interrupted = new Promise<void>(resolve => { finish = resolve })
  signal.addEventListener('abort', finish, { once: true })
  try {
    await Promise.race([done, interrupted])
  } finally {
    signal.removeEventListener('abort', finish)
  }
}

export class PrefixJobs<T> {
  private jobs = new Map<string, Candidate<T>>()
  private running?: Candidate<T>
  private inferenceTimeoutMs: number

  constructor(inferenceTimeoutMs = 120_000) {
    this.inferenceTimeoutMs = inferenceTimeoutMs
  }

  has(key: string) {
    return this.jobs.has(key)
  }

  failure(key: string) {
    return this.jobs.get(key)?.error
  }

  cancel(key: string) {
    const job = this.jobs.get(key)
    if (!job) return
    this.jobs.delete(key)
    job.dispose()
    job.controller.abort()
  }

  cancelSession(id: string) {
    for (const key of this.jobs.keys()) {
      if (key.startsWith(id + '/')) this.cancel(key)
    }
  }

  cancelOtherSessions(id: string) {
    for (const key of this.jobs.keys()) {
      if (!key.startsWith(id + '/')) this.cancel(key)
    }
  }

  async poll<M extends Row>(
    key: string, rows: M[], hard: boolean, signal: AbortSignal,
    select: () => M[], summarize: (prefix: M[], controller: AbortController) => Promise<T>,
  ): Promise<{value: T, count: number} | undefined> {
    let job = this.jobs.get(key)
    if (job && !job.ids.every((id, index) => rows[index]?.uuid === id)) {
      this.cancel(key)
      job = undefined
    }
    if (signal.aborted) return
    if (!job) {
      if (this.running) {
        if (!hard) return
        await waitForJob(this.running.done, signal)
        if (signal.aborted) return
        return this.poll(key, rows, hard, signal, select, summarize)
      }
      const prefix = select()
      if (!prefix.length) return
      const controller = new AbortController()
      const cancel = () => this.cancel(key)
      // Long prompts can take several minutes to prefill. A completed draft
      // still has a short shelf life, independent of inference time.
      const timeout = () => {
        candidate.error = new DOMException('summary timeout', 'TimeoutError')
        controller.abort()
        expiry = setTimeout(cancel, 120_000)
        expiry.unref()
      }
      let expiry = setTimeout(timeout, this.inferenceTimeoutMs)
      expiry.unref()
      signal.addEventListener('abort', cancel, { once: true })
      const candidate: Candidate<T> = {
        ids: prefix.map(m => m.uuid), controller, settled: false, done: Promise.resolve(),
        dispose: () => {
          clearTimeout(expiry)
          signal.removeEventListener('abort', cancel)
        },
      }
      this.jobs.set(key, candidate)
      this.running = candidate
      candidate.done = Promise.resolve().then(() => summarize(prefix, controller))
        .then(value => { if (!controller.signal.aborted) candidate.value = value }, error => { candidate.error ??= error })
        .finally(() => {
          candidate.settled = true
          if (this.jobs.get(key) === candidate && !controller.signal.aborted) {
            clearTimeout(expiry)
            expiry = setTimeout(cancel, 120_000)
            expiry.unref()
          }
          if (this.running === candidate) this.running = undefined
        })
      job = candidate
    }
    if (!job.settled && !hard) return
    if (!job.settled) await waitForJob(job.done, AbortSignal.any([signal, job.controller.signal]))
    if (this.jobs.get(key) !== job || signal.aborted || job.controller.signal.aborted) return
    // Leave a tombstone until expiry to avoid charging for the same prefix
    // again on every tool loop after a failed or unprofitable summary.
    if (job.value === undefined) return
    const result = { value: job.value, count: job.ids.length }
    job.value = undefined
    return result
  }
}
