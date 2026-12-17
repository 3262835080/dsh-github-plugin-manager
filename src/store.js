import { z } from 'zod'
import { ERROR_CODES } from './errors.js'

// DSH storage unit names use /^[a-z][a-z0-9_]*$/ (hyphens are rejected).
export const DOMAIN_NAME = 'dsh_github_plugin_manager'
export const DOMAIN_VERSION = 1
export const MAX_OPERATION_RECORDS = 300

const isoText = z.string().min(1)
const nullableIsoText = isoText.nullable()
const errorRecordSchema = z.object({ code: z.string().min(1), message: z.string().max(2000) }).strict()

// Per-record storage keys must match /^[a-zA-Z0-9_-]+$/ because they become file names.
// Unscoped bundle names are already safe and keep their historical key; scoped names
// (@scope/name) are encoded so their source records can be persisted too.
const SAFE_RECORD_KEY = /^[a-zA-Z0-9_-]+$/

/** Map a bundle name to a path-safe storage key for the sources table. */
export function sourceStorageKey(bundleName) {
  if (typeof bundleName !== 'string' || bundleName === '') return null
  if (SAFE_RECORD_KEY.test(bundleName)) return bundleName
  const encoded = bundleName
    .replaceAll('%', '%25')
    .replaceAll('@', '%40')
    .replaceAll('/', '%2F')
  if (SAFE_RECORD_KEY.test(encoded)) return encoded
  // Fallback for any remaining unusual characters: deterministic hex of UTF-8 bytes.
  return 'h_' + Buffer.from(bundleName, 'utf8').toString('hex')
}

export const selectorSchema = z.object({
  kind: z.enum(['branch', 'tag', 'release', 'commit']),
  value: z.string().min(1),
}).strict()

export const metadataSchema = z.object({
  name: z.string().nullable(),
  version: z.string().nullable(),
  description: z.string().nullable(),
  author: z.string().nullable(),
  repository: z.string().nullable(),
  homepage: z.string().nullable(),
}).strict()

export const verificationSchema = z.object({
  manifestName: z.string().min(1),
  manifestVersion: z.string().min(1),
  installedVersion: z.string().min(1),
  versionMatches: z.boolean(),
  matchedBy: z.enum(['name-and-version', 'name-only']),
  ref: z.string().min(1).nullable(),
  refKind: z.enum(['branch', 'tag', 'release', 'commit']).nullable(),
}).strict()

export const sourceRecordSchema = z.object({
  bundleName: z.string().min(1),
  packageName: z.string().min(1),
  canonicalRepoUrl: z.string().url(),
  owner: z.string().min(1),
  repo: z.string().min(1),
  subdirectory: z.string(),
  sourceKind: z.enum(['github-install', 'backfill', 'registry-install']),
  managed: z.boolean(),
  selector: selectorSchema.nullable(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  tag: z.string().nullable(),
  manifestVersion: z.string().min(1),
  installSpec: z.string().nullable(),
  installedAt: nullableIsoText,
  sourceRecordedAt: isoText,
  updatedAt: isoText,
  verifiedAt: isoText,
  verification: verificationSchema,
  metadata: metadataSchema,
}).strict()

export const mirrorRecordSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(80),
  enabled: z.boolean(),
  prefix: z.string().min(1).nullable(),
  gitTemplate: z.string().min(1).nullable(),
  downloadTemplate: z.string().min(1).nullable(),
  apiTemplate: z.string().min(1).nullable(),
  order: z.number().int().nonnegative(),
  createdAt: isoText,
  updatedAt: isoText,
}).strict()

export const npmRegistryRecordSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(80),
  url: z.string().url(),
  enabled: z.boolean(),
  order: z.number().int().nonnegative(),
  createdAt: isoText,
  updatedAt: isoText,
}).strict()

const operationTargetSchema = z.object({
  bundleName: z.string().nullable(),
  repoUrl: z.string().nullable(),
  commit: z.string().nullable(),
  version: z.string().nullable(),
}).strict()

const operationResultSchema = z.object({
  application: z.string().nullable(),
  changed: z.boolean().nullable(),
  restartRequired: z.boolean(),
  nativeStage: z.string().nullable(),
  nativeCode: z.string().nullable(),
  pendingBuilds: z.array(z.string()),
  logPath: z.string().nullable(),
  diagnosticTail: z.string().max(4000).nullable(),
}).strict()

const rollbackSchema = z.object({
  status: z.enum(['not-needed', 'not-attempted', 'pending', 'succeeded', 'failed']),
  error: errorRecordSchema.nullable(),
}).strict()

export const operationRecordSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['install', 'backfill', 'update']),
  phase: z.enum(['plan', 'confirm', 'rollback', 'reconcile']),
  status: z.enum(['planned', 'running', 'succeeded', 'failed', 'needs-attention', 'expired']),
  createdAt: isoText,
  updatedAt: isoText,
  finishedAt: nullableIsoText,
  target: operationTargetSchema,
  selector: selectorSchema.nullable(),
  subdirectory: z.string(),
  stateDigest: z.string().nullable(),
  planDigest: z.string().nullable(),
  result: operationResultSchema.nullable(),
  rollback: rollbackSchema,
  error: errorRecordSchema.nullable(),
  notes: z.array(z.string().max(500)).max(20),
}).strict()

export const operationLogEntrySchema = z.object({
  status: z.enum(['planned', 'running', 'succeeded', 'failed', 'needs-attention', 'expired']),
  phase: z.enum(['plan', 'confirm', 'rollback', 'reconcile']),
  updatedAt: isoText,
  result: operationResultSchema.nullable(),
  rollback: rollbackSchema,
  error: errorRecordSchema.nullable(),
  notes: z.array(z.string().max(500)).max(20),
}).strict()

export const managerDomainSpec = Object.freeze({
  name: DOMAIN_NAME,
  version: DOMAIN_VERSION,
  layout: 'per-record',
  tables: {
    sources: { valueSchema: sourceRecordSchema },
    operations: { valueSchema: operationRecordSchema },
    mirrors: { valueSchema: mirrorRecordSchema },
    npm_registries: { valueSchema: npmRegistryRecordSchema },
  },
})

/**
 * Thin typed wrapper around the Host-managed storage domain. No file path is hard-coded.
 */
export class ManagerStore {
  /**
   * @param {any} domain - Opened Domain<S> from ctx.storageDomain.
   * @param {{ clock?: () => number, maxOperations?: number }} [options]
   */
  constructor(domain, options = {}) {
    this.domain = domain
    this.sources = domain.table('sources')
    this.operations = domain.table('operations')
    this.mirrors = domain.table('mirrors')
    this.npmRegistries = domain.table('npm_registries')
    this.clock = options.clock ?? Date.now
    this.maxOperations = options.maxOperations ?? MAX_OPERATION_RECORDS
  }

  getSource(bundleName) {
    const key = sourceStorageKey(bundleName)
    if (key === null) return undefined
    const record = this.sources.get(key)
    if (record !== undefined) return record
    // Backward-compatible lookup for records stored under their raw bundle name.
    return this.sources.get(bundleName)
  }

  listSources() {
    return [...this.sources.entries()].map(([, record]) => record).sort((a, b) => a.bundleName.localeCompare(b.bundleName))
  }

  async putSource(record) {
    const parsed = sourceRecordSchema.parse(record)
    const key = sourceStorageKey(parsed.bundleName)
    if (key === null) throw new Error('Source record requires a bundleName')
    await this.sources.put(key, parsed)
    return parsed
  }

  async deleteSource(bundleName) {
    const key = sourceStorageKey(bundleName)
    if (key === null) return false
    const removed = await this.sources.delete(key)
    if (key !== bundleName) await this.sources.delete(bundleName).catch(() => false)
    return removed
  }

  listMirrors() {
    return [...this.mirrors.entries()]
      .map(([, record]) => record)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  getMirror(id) {
    return this.mirrors.get(id)
  }

  async putMirror(record) {
    const parsed = mirrorRecordSchema.parse(record)
    await this.mirrors.put(parsed.id, parsed)
    return parsed
  }

  async deleteMirror(id) {
    return await this.mirrors.delete(id)
  }

  listNpmRegistries() {
    return [...this.npmRegistries.entries()]
      .map(([, record]) => record)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  getNpmRegistry(id) {
    return this.npmRegistries.get(id)
  }

  async putNpmRegistry(record) {
    const parsed = npmRegistryRecordSchema.parse(record)
    await this.npmRegistries.put(parsed.id, parsed)
    return parsed
  }

  async deleteNpmRegistry(id) {
    return await this.npmRegistries.delete(id)
  }

  getOperation(id) {
    return this.operations.get(id)
  }

  listOperations() {
    return [...this.operations.entries()]
      .map(([, record]) => record)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  }

  async putOperation(record) {
    const parsed = operationRecordSchema.parse(record)
    await this.operations.put(parsed.id, parsed)
    await this.pruneOperations()
    return parsed
  }

  /**
   * @param {string} id
   * @param {(current: any) => any} change
   */
  async updateOperation(id, change) {
    const next = await this.operations.update(id, current => {
      const candidate = change(current)
      if (candidate.updatedAt === current.updatedAt) {
        candidate.updatedAt = new Date(this.clock()).toISOString()
      }
      return operationRecordSchema.parse(candidate)
    })
    return next
  }

  async pruneOperations() {
    if (this.operations.size <= this.maxOperations) return
    const disposable = this.listOperations()
      .filter(record => record.status !== 'running')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const removeCount = this.operations.size - this.maxOperations
    if (removeCount > 0 && disposable.length > 0) {
      await this.operations.deleteMany(disposable.slice(0, removeCount).map(record => record.id))
    }
  }

  /**
   * A restart loses in-memory confirmation tokens. Reconcile durable records honestly:
   * untouched plans expire; operations interrupted while executing require attention.
   */
  async reconcileOnStartup() {
    const now = new Date(this.clock()).toISOString()
    let changedCount = 0
    for (const record of this.listOperations()) {
      if (record.status === 'planned') {
        await this.operations.put(record.id, operationRecordSchema.parse({
          ...record,
          status: 'expired',
          phase: 'reconcile',
          updatedAt: now,
          finishedAt: now,
          error: { code: ERROR_CODES.CONFIRMATION_EXPIRED, message: 'The Host restarted before this plan was confirmed; its one-time token was not persisted.' },
          notes: [...record.notes.slice(-19), 'Plan expired during startup reconciliation.'],
        }))
        changedCount += 1
      } else if (record.status === 'running') {
        await this.operations.put(record.id, operationRecordSchema.parse({
          ...record,
          status: 'needs-attention',
          phase: 'reconcile',
          updatedAt: now,
          finishedAt: now,
          error: { code: ERROR_CODES.RECOVERY_REQUIRED, message: 'The Host restarted while this operation was running. Inspect native bundle state before retrying; automatic rollback was not assumed.' },
          notes: [...record.notes.slice(-19), 'Interrupted operation detected during startup reconciliation.'],
        }))
        changedCount += 1
      }
    }
    return changedCount
  }
}
