import { auditText, isoNow } from './util.js'

const MAX_LOGS = 600
const MAX_LOG_TEXT = 1200
const MAX_LINE_LENGTH = 600

/**
 * In-memory, per-operation progress and log tracker. Entries are bounded and secret-redacted
 * before being exposed over the authenticated RPC route. Nothing here is persisted.
 */
export class ProgressTracker {
  constructor(options = {}) {
    this.clock = options.clock ?? Date.now
    this.maxOperations = options.maxOperations ?? 64
    this.entries = new Map()
  }

  /**
   * @param {string} operationId
   * @param {{ kind: string, title: string, steps: readonly { id: string, label: string, weight?: number }[] }} definition
   */
  start(operationId, definition) {
    const now = isoNow(this.clock)
    const steps = definition.steps.map(step => ({
      id: step.id,
      label: step.label,
      weight: typeof step.weight === 'number' && step.weight > 0 ? step.weight : 1,
      status: 'pending',
      detail: null,
      startedAt: null,
      finishedAt: null,
    }))
    const entry = {
      operationId,
      kind: definition.kind,
      title: definition.title,
      status: 'running',
      percent: 0,
      steps,
      logs: [],
      lineCount: 0,
      droppedLines: 0,
      logPath: null,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      error: null,
      result: null,
      speed: null,
    }
    this.entries.set(operationId, entry)
    this._prune()
    return entry
  }

  _prune() {
    if (this.entries.size <= this.maxOperations) return
    const finished = [...this.entries.values()]
      .filter(entry => entry.status !== 'running')
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    for (const entry of finished) {
      if (this.entries.size <= this.maxOperations) break
      this.entries.delete(entry.operationId)
    }
  }

  has(operationId) {
    return this.entries.has(operationId)
  }

  get(operationId) {
    const entry = this.entries.get(operationId)
    if (entry === undefined) return null
    return {
      ...entry,
      steps: entry.steps.map(step => ({ ...step })),
      logs: entry.logs.map(log => ({ ...log })),
    }
  }

  _entry(operationId) {
    return this.entries.get(operationId) ?? null
  }

  _touch(entry) {
    entry.updatedAt = isoNow(this.clock)
    entry.percent = this._percent(entry)
  }

  _percent(entry) {
    const total = entry.steps.reduce((sum, step) => sum + step.weight, 0)
    if (total <= 0) return 0
    let done = 0
    for (const step of entry.steps) {
      if (step.status === 'done') done += step.weight
      else if (step.status === 'running') {
        // A running step advances visibly as its log output grows, capped below completion.
        const logBoost = Math.min(0.6, Math.max(0.1, Math.min(1, (entry.lineCount % 40) / 40) * 0.5))
        done += step.weight * logBoost
      }
    }
    return Math.max(0, Math.min(99, Math.round((done / total) * 100)))
  }

  /**
   * @param {string} operationId
   * @param {string} stepId
   * @param {'pending'|'running'|'done'|'failed'|'skipped'} status
   * @param {string | null} [detail]
   */
  step(operationId, stepId, status, detail = null) {
    const entry = this._entry(operationId)
    if (entry === null) return
    const step = entry.steps.find(item => item.id === stepId)
    if (step === undefined) return
    const now = isoNow(this.clock)
    if (status === 'running') {
      if (step.status !== 'running' && step.status !== 'done') step.startedAt = now
      step.detail = detail ?? step.detail
    } else if (status === 'done' || status === 'failed' || status === 'skipped') {
      if (step.startedAt === null) step.startedAt = now
      step.finishedAt = now
      step.detail = detail ?? step.detail
    } else {
      step.status = status
      return
    }
    step.status = status
    this._touch(entry)
  }

  /**
   * @param {string} operationId
   * @param {'manager'|'stdout'|'stderr'|'system'} source
   * @param {string} text
   */
  log(operationId, source, text) {
    const entry = this._entry(operationId)
    if (entry === null || typeof text !== 'string' || text === '') return
    const now = isoNow(this.clock)
    const normalized = text.replace(/\r\n?/g, '\n')
    for (const rawLine of normalized.split('\n')) {
      const line = rawLine.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').trimEnd()
      if (line === '') continue
      entry.lineCount += 1
      entry.logs.push({
        time: now,
        source,
        text: auditText(line.slice(0, MAX_LINE_LENGTH), MAX_LOG_TEXT),
      })
      if (entry.logs.length > MAX_LOGS) {
        const drop = entry.logs.length - MAX_LOGS
        entry.logs.splice(0, drop)
        entry.droppedLines += drop
      }
    }
    this._touch(entry)
  }

  setLogPath(operationId, logPath) {
    const entry = this._entry(operationId)
    if (entry === null || typeof logPath !== 'string' || logPath === '') return
    entry.logPath = auditText(logPath, 600)
    this._touch(entry)
  }

  /** Record an estimated transfer rate in bytes per second for the running operation. */
  setSpeed(operationId, bytesPerSecond) {
    const entry = this._entry(operationId)
    if (entry === null) return
    if (typeof bytesPerSecond !== 'number' || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return
    entry.speed = Math.round(bytesPerSecond)
    this._touch(entry)
  }

  setStepDetail(operationId, stepId, detail) {
    const entry = this._entry(operationId)
    if (entry === null || typeof detail !== 'string' || detail === '') return
    const step = entry.steps.find(item => item.id === stepId)
    if (step === undefined) return
    step.detail = auditText(detail, 600)
    this._touch(entry)
  }

  finish(operationId, status, error = null, result = null) {
    const entry = this._entry(operationId)
    if (entry === null) return
    const now = isoNow(this.clock)
    entry.status = status
    entry.finishedAt = now
    entry.error = error === null
      ? null
      : { code: String(error.code ?? 'INTERNAL_ERROR'), message: auditText(error.message ?? String(error), 1200) }
    entry.result = result
    if (status === 'succeeded') {
      entry.percent = 100
      for (const step of entry.steps) {
        if (step.status === 'pending' || step.status === 'running') {
          step.status = 'done'
          if (step.startedAt === null) step.startedAt = now
          step.finishedAt = now
        }
      }
    }
    entry.updatedAt = now
  }
}
