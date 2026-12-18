import { randomBytes, randomUUID } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import semver from 'semver'
import { ERROR_CODES, PluginError, asPluginError } from './errors.js'
import { auditText, digest, isPathWithin, isPlainObject, isoNow, metadataOf, safeAuditUrl } from './util.js'
import { githubRepositoryFromMetadata, isOfficialGitHubSource, normalizeSubdirectory, parseGitHubFromSource, parseGitHubRepositoryUrl, parseGitHubSourcePin, pinnedInstallSpec, pinnedMirrorInstallSpec } from './url.js'
import { normalizeSelectorInput, resolveSelector } from './selector.js'
import { preflightBackfillCandidate, preflightGitHubTarget, preflightInstall, probeGitMirror, readInstalledManifestSync } from './staging.js'
import {
  assertSelfRemovable,
  chooseSelfUpdateRelease,
  findSelfBundle,
  parseSelfUpdateRepoUrl,
  selectSelfUpdateAsset,
  SELF_PACKAGE_NAME,
} from './self-update.js'
import { inspectBundleManifest } from './manifest.js'
import { fetchNpmPackument, listRegistryPackageVersions, normalizePackageName, selectRegistryInstallVersion } from './registry.js'
import { buildNpmRegistryRecord, defaultNpmRegistryRecords, DEFAULT_NPM_REGISTRIES } from './npm-registries.js'
import { SELF_NAME, scanBundles } from './scanner.js'
import { nativeUpdateKind } from './native-update.js'
import { ProgressTracker } from './progress.js'
import { createStoreSpeedMonitor, parseSpeedFromText, resolvePnpmStoreDir } from './speed.js'
import {
  buildMirrorRecord,
  canonicalizeMirroredUrl,
  mirrorDownloadUrl,
  mirrorGitUrl,
  mirrorHasDownload,
  mirrorHasGit,
  probeDownloadUrl,
} from './mirrors.js'

const MIRROR_PROBE_TTL_MS = 2 * 60 * 1000
const MIRROR_PROBE_TIMEOUT_MS = 8000

export const DEFAULT_CONFIRMATION_TTL_MS = 5 * 60 * 1000

/**
 * The registry version an update offers: newest first in the Host list, that
 * declares a bundle, accepts this DSH runtime, and is neither deprecated nor a
 * prerelease. This matches the native Plugin Manager's default update offer.
 * @param {any} versionList
 * @param {string} installedVersion
 * @param {string | undefined} requestedVersion
 */
function selectRegistryUpdateVersion(versionList, installedVersion, requestedVersion, ignoreCompatibility = false) {
  if (!isPlainObject(versionList) || versionList.status !== 'listed' || !Array.isArray(versionList.versions)) return null
  const valid = versionList.versions.filter(version => {
    if (!isPlainObject(version) || typeof version.version !== 'string') return false
    return version.bundle === true && semver.valid(version.version) !== null
  })
  if (requestedVersion !== undefined) {
    const exact = valid.find(version => version.version === requestedVersion)
    if (exact === undefined) return null
    if (exact.incompatible !== undefined && !ignoreCompatibility) return null
    return exact
  }
  const candidates = valid.filter(version => {
    if (version.incompatible !== undefined && !ignoreCompatibility) return false
    if (version.deprecated !== undefined || version.prerelease === true) return false
    try {
      return semver.gt(version.version, installedVersion)
    } catch {
      return false
    }
  })
  return candidates[0] ?? null
}

/**
 * Host-side workflow orchestrator. It is deliberately separated from Cordis so its
 * confirmation, audit, and compensation rules can be tested with a real public-API
 * fake pluginManager and an injected GitHub transport.
 */
export class GitHubPluginManager {
  /**
   * @param {{
   *   pluginManager: any,
   *   store: import('./store.js').ManagerStore,
   *   github: import('./github-client.js').GitHubClient,
   *   commands: { run: (request: any) => Promise<any> },
   *   profile: any,
   *   runtimeVersion: string,
   *   platform?: string,
   *   clock?: () => number,
   *   confirmationTtlMs?: number,
   *   logger?: { warn?: (...args: any[]) => void, error?: (...args: any[]) => void },
   * }} options
   */
  constructor(options) {
    this.pluginManager = options.pluginManager
    this.store = options.store
    this.github = options.github
    this.commands = options.commands
    this.profile = options.profile
    this.runtimeVersion = options.runtimeVersion
    this.platform = options.platform ?? process.platform
    this.clock = options.clock ?? Date.now
    this.confirmationTtlMs = options.confirmationTtlMs ?? DEFAULT_CONFIRMATION_TTL_MS
    this.logger = options.logger ?? {}
    this._preflightInstall = options.preflightInstallFn ?? preflightInstall
    this._preflightBackfill = options.preflightBackfillFn ?? preflightBackfillCandidate
    this._preflightGitHub = options.preflightGitHubFn ?? preflightGitHubTarget
    this._npmFetch = options.npmFetchFn
      ?? (options.github && typeof options.github.fetchFn === 'function' ? options.github.fetchFn : globalThis.fetch)
    this._tail = Promise.resolve()
    this._tokens = new Map()
    this._changeEpoch = 0
    this.progress = options.progress ?? new ProgressTracker({ clock: this.clock })
    this._activeRequests = new Map()
    this._mirrorProbes = new Map()
    this._disposed = false
  }

  /** Mark this controller as disposed by the Host plugin reload; no further work is accepted. */
  dispose() {
    this._disposed = true
    this._activeRequests.clear()
  }

  _assertAlive() {
    if (this._disposed) {
      throw new PluginError(
        ERROR_CODES.HOST_RELOADED,
        'The GitHub manager plugin was reloaded while this request was waiting. Refresh the plugin list and check the operation record before retrying.',
        { stage: 'host-reload' },
      )
    }
  }

  // ---------------------------------------------------------------------------
  // Progress and streamed log support for plan and confirm operations
  // ---------------------------------------------------------------------------

  getProgress(id) {
    if (typeof id !== 'string' || id === '' || id.length > 200) return null
    return this.progress.get(id)
  }

  _progressStart(id, kind, title, steps) {
    if (typeof id !== 'string' || id === '') return
    if (!this.progress.has(id)) this.progress.start(id, { kind, title, steps })
  }

  _progressStep(id, stepId, status, detail = null) {
    if (typeof id !== 'string' || id === '') return
    this.progress.step(id, stepId, status, detail)
  }

  _progressLog(id, source, text) {
    if (typeof id !== 'string' || id === '') return
    this.progress.log(id, source, text)
    if (typeof text === 'string') {
      const speed = parseSpeedFromText(text)
      if (speed !== null) this.progress.setSpeed(id, speed)
    }
  }

  _progressFinish(id, status, error = null, result = null) {
    if (typeof id !== 'string' || id === '') return
    this.progress.finish(id, status, error, result)
  }

  /** Track download speed during a package-manager call by sampling the pnpm store. */
  async _withStoreSpeed(progressId, task) {
    if (typeof progressId !== 'string' || progressId === '') return await task()
    const storeDir = await resolvePnpmStoreDir(this.profile?.dir)
    if (storeDir === null) return await task()
    const monitor = createStoreSpeedMonitor({
      dir: storeDir,
      onSpeed: bytesPerSecond => this.progress.setSpeed(progressId, bytesPerSecond),
    })
    monitor.start()
    try {
      return await task()
    } finally {
      monitor.stop()
    }
  }

  _bindNativeRequest(requestId, progressId) {
    if (typeof requestId === 'string' && typeof progressId === 'string' && progressId !== '') {
      this._activeRequests.set(requestId, progressId)
    }
    return requestId
  }

  _releaseNativeRequest(requestId) {
    if (typeof requestId === 'string') this._activeRequests.delete(requestId)
  }

  /**
   * Forward host plugin-manager streaming events into the matching progress entry.
   * Unknown request ids are ignored.
   */
  handleHostEvent(event, payload) {
    if (!isPlainObject(payload)) return
    const progressId = typeof payload.requestId === 'string' ? this._activeRequests.get(payload.requestId) : undefined
    if (progressId === undefined) return
    if (event === 'plugin-manager/install-log') {
      const stream = payload.stream === 'stderr' ? 'stderr' : 'stdout'
      if (typeof payload.text === 'string' && payload.text !== '') {
        this._progressLog(progressId, stream, payload.text)
        const speed = parseSpeedFromText(payload.text)
        if (speed !== null) this.progress.setSpeed(progressId, speed)
        const last = payload.text.replace(/\r/g, '\n').split('\n').map(line => line.trim()).filter(Boolean).pop()
        if (last !== undefined) {
          const detail = last.length > 180 ? last.slice(0, 180) + '…' : last
          this.progress.setStepDetail(progressId, 'install', detail)
        }
      }
      return
    }
    if (event === 'plugin-manager/install-state') {
      if (payload.phase === 'installing' && isPlainObject(payload.attempt)) {
        const index = Number(payload.attempt.index)
        const total = Number(payload.attempt.total)
        const registry = payload.attempt.registry === null || payload.attempt.registry === undefined
          ? 'default registry'
          : String(payload.attempt.registry)
        this._progressLog(progressId, 'manager', `Installing via package manager (attempt ${Number.isFinite(index) ? index : 1}/${Number.isFinite(total) ? total : 1}, registry: ${registry})`)
      } else if (payload.phase === 'cancelling') {
        this._progressLog(progressId, 'manager', 'Cancellation requested; waiting for package manager to exit.')
      } else if (payload.phase === 'applying') {
        this._progressStep(progressId, 'install', 'running', 'Package manager finished; applying the bundle to the profile')
      }
      return
    }
    if (event === 'plugin-manager/update-state') {
      if (payload.step === 'checking') this._progressStep(progressId, 'update', 'running', 'Checking the target version')
      else if (payload.step === 'removing') this._progressStep(progressId, 'remove', 'running', 'Removing the installed version')
      else if (payload.step === 'installing') this._progressStep(progressId, 'install', 'running', 'Installing the target version')
      else if (payload.step === 'restoring') this._progressStep(progressId, 'rollback', 'running', 'Restoring the previously installed version')
    }
  }

  /** Called on the public plugin-manager/changed event to invalidate waiting confirmations. */
  noteExternalChange() {
    this._changeEpoch += 1
  }

  _enqueue(task) {
    const run = this._tail.then(() => {
      this._assertAlive()
      return task()
    }, () => {
      this._assertAlive()
      return task()
    })
    this._tail = run.then(() => undefined, () => undefined)
    return run
  }

  async _listBundles() {
    const bundles = await this.pluginManager.listBundles({})
    if (!Array.isArray(bundles)) throw new Error('pluginManager.listBundles did not return an array')
    return bundles
  }

  async _exemptions() {
    if (typeof this.pluginManager.listVersionExemptions !== 'function') return {}
    const value = await this.pluginManager.listVersionExemptions()
    return isPlainObject(value?.exemptions) ? value.exemptions : {}
  }

  _stateDigest(bundles, targetBundleName) {
    const normalizedBundles = bundles
      .map(bundle => ({
        name: bundle.name,
        version: bundle.version ?? null,
        source: bundle.source ?? null,
        enabled: bundle.enabled === true,
        installed: bundle.installed === true,
        availability: bundle.availability ?? null,
        official: bundle.official === true,
        readOnlyReason: bundle.readOnlyReason ?? null,
        update: bundle.update ?? null,
        errorCode: bundle.error?.code ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
    const source = this.store.getSource(targetBundleName) ?? null
    return digest({
      epoch: this._changeEpoch,
      bundles: normalizedBundles,
      source: source === null ? null : {
        canonicalRepoUrl: source.canonicalRepoUrl,
        commit: source.commit,
        sourceKind: source.sourceKind,
        managed: source.managed,
        installedAt: source.installedAt,
        updatedAt: source.updatedAt,
      },
    })
  }

  _issueToken(kind, operationId, payload, stateDigest, planDigest) {
    const now = this.clock()
    const token = randomBytes(24).toString('base64url')
    const expiresAt = now + this.confirmationTtlMs
    this._tokens.set(token, {
      kind, operationId, payload, stateDigest, planDigest, createdAt: now, expiresAt, status: 'pending',
    })
    if (this._tokens.size > 1000) {
      for (const [key, entry] of this._tokens) {
        if (this._tokens.size <= 800) break
        if (entry.status !== 'pending' || entry.expiresAt < now) this._tokens.delete(key)
      }
    }
    return {
      confirmationToken: token,
      confirmationExpiresAt: new Date(expiresAt).toISOString(),
      operationId,
    }
  }

  _baseOperation(kind, target, selector, subdirectory) {
    const now = isoNow(this.clock)
    return {
      id: randomUUID(),
      kind,
      phase: 'plan',
      status: 'planned',
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      target,
      selector,
      subdirectory,
      stateDigest: null,
      planDigest: null,
      result: null,
      rollback: { status: 'not-needed', error: null },
      error: null,
      notes: [],
    }
  }

  _withNotes(record, additions) {
    return [...record.notes, ...additions.map(note => auditText(note, 500))].slice(-20)
  }

  async _recordFailedPlan(kind, target, selector, subdirectory, error, operationId = null) {
    const now = isoNow(this.clock)
    const record = {
      ...this._baseOperation(kind, target, selector, subdirectory),
      ...(operationId === null ? {} : { id: operationId }),
      phase: 'plan',
      status: 'failed',
      updatedAt: now,
      finishedAt: now,
      error: { code: error.code, message: auditText(error.message, 2000) },
      notes: ['Preflight or plan creation failed before any Profile mutation.'],
    }
    try {
      await this.store.putOperation(record)
      return record
    } catch (storageError) {
      this.logger.error?.('could not persist failed plan audit', storageError)
      return null
    }
  }

  _attachOperationId(error, operationId) {
    if (typeof operationId === 'string' && error.details?.operationId === undefined) {
      error.details = { ...error.details, operationId }
    }
    return error
  }

  /**
   * Read-only combined view of native bundles, installed manifests, and sidecar sources.
   */
  async scan() {
    const bundles = await this._listBundles()
    const result = scanBundles({ bundles, profileDir: this.profile.dir, sources: this.store.listSources(), mirrors: this.store.listMirrors() })
    return { ...result, generatedAt: isoNow(this.clock) }
  }

  listOperations(limit = 100) {
    const all = this.store.listOperations()
    const count = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 100
    return all.slice(0, count)
  }

  listSources() {
    return this.store.listSources()
  }

  // ---------------------------------------------------------------------------
  // Domestic mirror (国内源) management and GitHub link translation
  // ---------------------------------------------------------------------------

  listMirrors() {
    return this.store.listMirrors()
  }

  async saveMirror(input) {
    if (!isPlainObject(input)) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Mirror input must be an object')
    let existing = null
    if (input.id !== undefined && input.id !== null && input.id !== '') {
      if (typeof input.id !== 'string') throw new PluginError(ERROR_CODES.INVALID_MIRROR, 'Mirror id must be a string')
      existing = this.store.getMirror(input.id) ?? null
      if (existing === null) throw new PluginError(ERROR_CODES.INVALID_MIRROR, 'Mirror was not found', { id: input.id.slice(0, 100) })
    }
    const record = buildMirrorRecord(input, { existing, now: isoNow(this.clock) })
    if (existing === null) {
      const order = this.store.listMirrors().reduce((max, mirror) => Math.max(max, typeof mirror.order === 'number' ? mirror.order : 0), 0)
      record.order = order + 1
    }
    await this.store.putMirror(record)
    this._mirrorProbes.clear()
    return record
  }

  async deleteMirror(input) {
    const id = isPlainObject(input) ? input.id : input
    if (typeof id !== 'string' || id === '' || id.length > 100) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Mirror id is required')
    }
    const existed = await this.store.deleteMirror(id)
    this._mirrorProbes.clear()
    return { id, deleted: existed === true }
  }

  /**
   * Reorder domestic mirrors by priority. The first id has the highest priority.
   * @param {{ ids?: unknown }} input
   */
  async reorderMirrors(input) {
    const ids = isPlainObject(input) ? input.ids : input
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || id === '' || id.length > 100)) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'ids must be an array of mirror ids')
    }
    if (new Set(ids).size !== ids.length) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'ids must not contain duplicates')
    }
    const existing = this.store.listMirrors()
    const byId = new Map(existing.map(mirror => [mirror.id, mirror]))
    if (ids.length !== existing.length || ids.some(id => !byId.has(id))) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'ids must list every configured mirror exactly once')
    }
    const now = isoNow(this.clock)
    const updated = []
    for (let index = 0; index < ids.length; index += 1) {
      const record = { ...byId.get(ids[index]), order: index + 1, updatedAt: now }
      await this.store.putMirror(record)
      updated.push(record)
    }
    this._mirrorProbes.clear()
    return updated
  }

  // ---------------------------------------------------------------------------
  // npm registry (npm 源) management for registry metadata and package installs
  // ---------------------------------------------------------------------------

  async _seedNpmRegistries() {
    const existing = this.store.listNpmRegistries()
    if (existing.length > 0) return existing
    const now = isoNow(this.clock)
    const seeded = []
    for (const record of defaultNpmRegistryRecords(now)) {
      seeded.push(await this.store.putNpmRegistry(record))
    }
    return seeded
  }

  /** List configured npm registries in priority order; seeds the built-in ones once. */
  async listNpmRegistries() {
    return await this._seedNpmRegistries()
  }

  /** Enabled npm registry URLs in priority order, used for npm metadata and installs. */
  _npmRegistryUrls() {
    const enabled = this.store.listNpmRegistries()
      .filter(record => record.enabled === true)
      .map(record => record.url)
    return enabled.length > 0 ? enabled : DEFAULT_NPM_REGISTRIES.map(entry => entry.url)
  }

  async saveNpmRegistry(input) {
    if (!isPlainObject(input)) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'npm registry input must be an object')
    const existingRecords = await this._seedNpmRegistries()
    let existing = null
    if (input.id !== undefined && input.id !== null && input.id !== '') {
      if (typeof input.id !== 'string') throw new PluginError(ERROR_CODES.INVALID_INPUT, 'npm registry id must be a string')
      existing = existingRecords.find(record => record.id === input.id) ?? null
      if (existing === null) throw new PluginError(ERROR_CODES.INVALID_MIRROR, 'npm registry was not found', { id: input.id.slice(0, 100) })
    }
    const record = buildNpmRegistryRecord(input, { existing, now: isoNow(this.clock) })
    if (existing === null) {
      record.order = existingRecords.reduce((max, item) => Math.max(max, item.order ?? 0), 0) + 1
    }
    const duplicate = existingRecords.find(item => item.id !== record.id && item.url === record.url)
    if (duplicate !== undefined) {
      throw new PluginError(ERROR_CODES.INVALID_MIRROR, 'This npm registry URL is already configured', { url: record.url })
    }
    await this.store.putNpmRegistry(record)
    return record
  }

  async deleteNpmRegistry(input) {
    const id = isPlainObject(input) ? input.id : input
    if (typeof id !== 'string' || id === '' || id.length > 100) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'npm registry id is required')
    }
    await this._seedNpmRegistries()
    const existed = await this.store.deleteNpmRegistry(id)
    return { id, deleted: existed === true }
  }

  async reorderNpmRegistries(input) {
    const ids = isPlainObject(input) ? input.ids : input
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || id === '' || id.length > 100)) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'ids must be an array of npm registry ids')
    }
    if (new Set(ids).size !== ids.length) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'ids must not contain duplicates')
    }
    const existing = await this._seedNpmRegistries()
    const byId = new Map(existing.map(record => [record.id, record]))
    if (ids.length !== existing.length || ids.some(id => !byId.has(id))) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'ids must list every configured npm registry exactly once')
    }
    const now = isoNow(this.clock)
    const updated = []
    for (let index = 0; index < ids.length; index += 1) {
      const record = { ...byId.get(ids[index]), order: index + 1, updatedAt: now }
      await this.store.putNpmRegistry(record)
      updated.push(record)
    }
    return updated
  }

  // ---------------------------------------------------------------------------
  // Log viewer: read-only access to the Host plugin manager log directory
  // ---------------------------------------------------------------------------

  _logsRoot() {
    const dir = this.profile?.dir
    if (typeof dir !== 'string' || dir === '') return null
    return path.join(dir, '.plugin-manager', 'logs')
  }

  /**
   * List recent Host plugin-manager log files (pnpm.log / git.log) under the profile.
   * @param {{ limit?: number }} [input]
   */
  async listLogs(input = {}) {
    const root = this._logsRoot()
    if (root === null) return []
    const limit = Number.isInteger(input.limit) && input.limit > 0 ? Math.min(input.limit, 100) : 50
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      return []
    }
    const logs = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[A-Za-z0-9_-]{1,80}$/.test(entry.name)) continue
      for (const fileName of ['pnpm.log', 'git.log']) {
        const filePath = path.join(root, entry.name, fileName)
        try {
          const info = await stat(filePath)
          if (!info.isFile()) continue
          logs.push({
            name: entry.name,
            file: fileName,
            kind: fileName === 'git.log' ? 'git' : 'pnpm',
            path: filePath,
            size: info.size,
            modifiedAt: new Date(info.mtimeMs).toISOString(),
          })
        } catch {
          // Missing or unreadable files are skipped.
        }
      }
    }
    logs.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.name.localeCompare(b.name))
    return logs.slice(0, limit)
  }

  /**
   * Read the tail of one Host plugin-manager log file. Only files inside the profile's
   * .plugin-manager/logs directory are readable; credentials are redacted.
   * @param {{ path?: string, name?: string, file?: string, maxBytes?: number }} input
   */
  async readLog(input) {
    const root = this._logsRoot()
    if (root === null) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'The profile directory is unavailable')
    if (!isPlainObject(input)) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Log input must be an object')
    let candidate = typeof input.path === 'string' && input.path !== '' ? input.path : null
    if (candidate === null && typeof input.name === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(input.name)) {
      const fileName = input.file === 'git.log' ? 'git.log' : 'pnpm.log'
      candidate = path.join(root, input.name, fileName)
    }
    if (candidate === null) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'A log path or name is required')
    let resolvedRoot
    let resolved
    try {
      resolvedRoot = await realpath(root)
      resolved = await realpath(candidate)
    } catch {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'The requested log file does not exist')
    }
    if (!isPathWithin(resolvedRoot, resolved)) {
      throw new PluginError(ERROR_CODES.PATH_OUTSIDE_ROOT, 'The requested log file is outside the plugin manager log directory')
    }
    const info = await stat(resolved)
    if (!info.isFile()) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'The requested log path is not a file')
    const maxBytes = Number.isInteger(input.maxBytes) && input.maxBytes > 0 ? Math.min(input.maxBytes, 256 * 1024) : 64 * 1024
    const bytes = await readFile(resolved)
    const truncated = bytes.byteLength > maxBytes
    const slice = truncated ? bytes.subarray(bytes.byteLength - maxBytes) : bytes
    return {
      path: resolved,
      name: path.basename(path.dirname(resolved)),
      file: path.basename(resolved),
      size: bytes.byteLength,
      truncated,
      content: auditText(slice.toString('utf8'), maxBytes + 64),
    }
  }

  _enabledMirrors() {
    return this.store.listMirrors().filter(mirror => mirror.enabled === true)
  }

  /**
   * Ordered Git candidates: enabled domestic mirrors first, official GitHub last.
   * The caller may probe or fetch through them until one succeeds.
   */
  _gitCandidates(repo, { includeOfficial = true } = {}) {
    const candidates = []
    const seen = new Set()
    for (const mirror of this._enabledMirrors()) {
      if (!mirrorHasGit(mirror)) continue
      const url = mirrorGitUrl(mirror, repo)
      if (url === null || seen.has(url)) continue
      seen.add(url)
      candidates.push({ url, mirror })
    }
    if (includeOfficial && !seen.has(repo.cloneUrl)) candidates.push({ url: repo.cloneUrl, mirror: null })
    return candidates
  }

  _downloadCandidates(originalUrl, info) {
    const candidates = []
    const seen = new Set()
    for (const mirror of this._enabledMirrors()) {
      if (!mirrorHasDownload(mirror)) continue
      const url = mirrorDownloadUrl(mirror, originalUrl, info)
      if (url === null || seen.has(url)) continue
      seen.add(url)
      candidates.push({ url, mirror })
    }
    if (!seen.has(originalUrl)) candidates.push({ url: originalUrl, mirror: null })
    return candidates
  }

  _cachedProbe(key) {
    const hit = this._mirrorProbes.get(key)
    if (hit === undefined) return undefined
    if (this.clock() - hit.at > MIRROR_PROBE_TTL_MS) {
      this._mirrorProbes.delete(key)
      return undefined
    }
    return hit.ok
  }

  _rememberProbe(key, ok) {
    if (this._mirrorProbes.size >= 500) this._mirrorProbes.clear()
    this._mirrorProbes.set(key, { ok, at: this.clock() })
  }

  async _probeGitCandidate(candidate, repo) {
    if (candidate.mirror === null) return true
    const key = `git|${candidate.mirror.id}|${repo.repoKey}`
    const cached = this._cachedProbe(key)
    if (cached !== undefined) return cached
    const result = await probeGitMirror(this.commands, candidate.url, { timeoutMs: MIRROR_PROBE_TIMEOUT_MS })
    this._rememberProbe(key, result.ok)
    return result.ok
  }

  async _probeDownloadCandidate(candidate, originalUrl) {
    if (candidate.mirror === null) return true
    const key = `download|${candidate.mirror.id}|${originalUrl}`
    const cached = this._cachedProbe(key)
    if (cached !== undefined) return cached
    const result = await probeDownloadUrl(this.github.fetchFn ?? globalThis.fetch, candidate.url, { timeoutMs: MIRROR_PROBE_TIMEOUT_MS })
    this._rememberProbe(key, result.ok)
    return result.ok
  }

  /**
   * Pick the first domestic mirror that can serve this Git repository; fall back to official GitHub.
   * @returns {Promise<{ url: string, mirror: any | null }>}
   */
  async _selectGitSource(repo, progressId = null) {
    const candidates = this._gitCandidates(repo)
    for (const candidate of candidates) {
      if (candidate.mirror === null) break
      if (await this._probeGitCandidate(candidate, repo)) {
        this._progressLog(progressId, 'manager', `Using domestic mirror ${candidate.mirror.name} for ${repo.canonicalRepoUrl}: ${candidate.url}`)
        return candidate
      }
      this._progressLog(progressId, 'manager', `Domestic mirror ${candidate.mirror.name} does not serve ${repo.canonicalRepoUrl}; trying the next source`)
    }
    if (candidates.length > 1) {
      this._progressLog(progressId, 'manager', `No enabled domestic mirror serves ${repo.canonicalRepoUrl}; using official GitHub source.`)
    }
    return { url: repo.cloneUrl, mirror: null }
  }

  /**
   * Pick the first domestic mirror that serves this download URL; fall back to official GitHub.
   * @returns {Promise<{ url: string, mirror: any | null }>}
   */
  async _selectDownloadSource(originalUrl, info, progressId = null) {
    const candidates = this._downloadCandidates(originalUrl, info)
    for (const candidate of candidates) {
      if (candidate.mirror === null) break
      if (await this._probeDownloadCandidate(candidate, originalUrl)) {
        this._progressLog(progressId, 'manager', `Using domestic mirror ${candidate.mirror.name} for download: ${candidate.url}`)
        return candidate
      }
      this._progressLog(progressId, 'manager', `Domestic mirror ${candidate.mirror.name} does not serve this download; trying the next source`)
    }
    if (candidates.length > 1) {
      this._progressLog(progressId, 'manager', `No enabled domestic mirror serves this download; using official GitHub source.`)
    }
    return { url: originalUrl, mirror: null }
  }

  _mirrorSummary(mirror) {
    return mirror === null || mirror === undefined ? null : { id: mirror.id, name: mirror.name }
  }

  _isMirrorRetryableFailure(thrown, nativeResult) {
    if (thrown !== null) return true
    if (!isPlainObject(nativeResult)) return true
    if (Array.isArray(nativeResult.pendingBuilds) && nativeResult.pendingBuilds.length > 0) return false
    const code = nativeResult.error?.code
    if (code === undefined) {
      return nativeResult.application !== 'applied' && nativeResult.application !== 'restart-required'
    }
    return code === 'operation-error' || code === 'invalid-spec'
  }

  /**
   * Normalize the explicit list of pending build-script keys an owner approved.
   * Approval is never automatic: only names present in the Host's pendingBuilds list
   * from a previous failed run should be passed here.
   * @param {unknown} value
   * @returns {string[]}
   */
  _normalizeApprovedBuilds(value) {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'approvedBuilds must be an array of pending build-script names')
    }
    const names = []
    const seen = new Set()
    for (const item of value) {
      if (typeof item !== 'string') {
        throw new PluginError(ERROR_CODES.INVALID_INPUT, 'approvedBuilds entries must be strings')
      }
      const name = item.trim()
      if (name === '' || name.length > 600 || /[\u0000-\u001f\u007f]/.test(name)) {
        throw new PluginError(ERROR_CODES.INVALID_INPUT, 'approvedBuilds contains an invalid build-script name')
      }
      if (seen.has(name)) continue
      seen.add(name)
      names.push(name)
    }
    if (names.length > 50) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'approvedBuilds contains too many entries')
    }
    return names
  }

  /**
   * Predict the pnpm allowBuilds keys a Git-hosted package with lifecycle scripts will
   * need, matching pnpm's "name@url#commit" form. Advisory only: the Host's
   * pendingBuilds list returned by the native installer remains authoritative.
   * @param {readonly { manifest: any, commit: string }[]} entries
   * @param {string | null} gitInstallSpec
   * @returns {string[]}
   */
  async _predictPendingBuilds(entries, gitInstallSpec) {
    if (!Array.isArray(entries) || entries.length === 0) return []
    if (typeof gitInstallSpec !== 'string' || !/^git\+/i.test(gitInstallSpec)) return []
    const hashAt = gitInstallSpec.indexOf('#')
    if (hashAt === -1) return []
    const url = gitInstallSpec.slice(0, hashAt)
    const commit = gitInstallSpec.slice(hashAt + 1).split('&')[0]
    if (!/^[0-9a-f]{40}$/i.test(commit)) return []
    const keys = []
    for (const entry of entries) {
      const scripts = isPlainObject(entry?.manifest?.scripts) ? entry.manifest.scripts : {}
      const hasLifecycle = ['preinstall', 'install', 'postinstall', 'prepare'].some(name => typeof scripts[name] === 'string' && scripts[name].trim() !== '')
      if (!hasLifecycle) continue
      const name = entry?.manifest?.name
      if (typeof name !== 'string' || name === '') continue
      const key = `${name}@${url}#${commit}`
      if (!keys.includes(key)) keys.push(key)
    }
    if (keys.length === 0) return []
    const pending = []
    for (const key of keys) {
      if (await this._allowBuildsAlreadyApproved(key)) continue
      pending.push(key)
    }
    return pending
  }

  /**
   * Read the profile's pnpm-workspace.yaml allowBuilds entry for one exact key.
   * Returns true only when the key is explicitly approved (true); missing or
   * "set this to true or false" counts as pending.
   * @param {string} key
   */
  async _allowBuildsAlreadyApproved(key) {
    const dir = this.profile?.dir
    if (typeof dir !== 'string' || dir === '') return false
    try {
      const { readFile } = await import('node:fs/promises')
      const path = await import('node:path')
      const text = await readFile(path.join(dir, 'pnpm-workspace.yaml'), 'utf8')
      const lines = text.split(/\r?\n/)
      const normalizedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const pattern = new RegExp(`^\\s+${normalizedKey}\\s*:\\s*(.*?)\\s*$`)
      for (const line of lines) {
        const match = pattern.exec(line)
        if (match === null) continue
        return match[1].replace(/^['"]|['"]$/g, '').toLowerCase() === 'true'
      }
      return false
    } catch {
      return false
    }
  }

  /**
   * Read pending build-script keys already recorded in the profile's pnpm-workspace.yaml
   * (entries pnpm/DSH left as "set this to true or false").
   * @returns {Promise<string[]>}
   */
  async _recordedPendingBuilds() {
    const dir = this.profile?.dir
    if (typeof dir !== 'string' || dir === '') return []
    try {
      const { readFile } = await import('node:fs/promises')
      const path = await import('node:path')
      const text = await readFile(path.join(dir, 'pnpm-workspace.yaml'), 'utf8')
      const lines = text.split(/\r?\n/)
      const pending = []
      let inAllow = false
      for (const line of lines) {
        if (/^allowBuilds\s*:/.test(line)) {
          inAllow = true
          continue
        }
        if (!inAllow) continue
        if (/^\S/.test(line)) {
          inAllow = false
          continue
        }
        const match = /^\s+(.+?)\s*:(?:\s+(.*?))?\s*$/.exec(line)
        if (match === null) continue
        const value = (match[2] ?? '').replace(/^['"]|['"]$/g, '')
        if (value.toLowerCase() === 'set this to true or false') {
          const key = match[1].trim().replace(/^['"]|['"]$/g, '')
          if (key !== '' && !pending.includes(key)) pending.push(key)
        }
      }
      return pending
    } catch {
      return []
    }
  }

  /** Verify no effective registration remains before a fallback install attempt. */
  async _ensureBundleAbsentForRetry(name) {
    let listed
    try {
      listed = await this._listBundles()
    } catch {
      return false
    }
    const present = listed.find(bundle => bundle.name === name && (bundle.installed === true || bundle.enabled === true))
    if (present === undefined) return true
    try {
      const removal = await this.pluginManager.removeBundle(name)
      if (removal === null || removal.application === 'failed' || removal.application === 'cancelled') return false
    } catch {
      return false
    }
    try {
      const after = await this._listBundles()
      return !after.some(bundle => bundle.name === name && (bundle.installed === true || bundle.enabled === true))
    } catch {
      return false
    }
  }

  /** One native installBundle attempt with progress binding and streamed log association. */
  async _installAttempt(spec, options, progressId, label = 'Installing') {
    const requestId = randomUUID()
    this._bindNativeRequest(requestId, progressId)
    this._progressLog(progressId, 'manager', `${label} ${spec}`)
    try {
      const result = await this._withStoreSpeed(progressId, () => this.pluginManager.installBundle(spec, { ...options, requestId }))
      return { result, thrown: null }
    } catch (thrown) {
      return { result: null, thrown }
    } finally {
      this._releaseNativeRequest(requestId)
    }
  }

  /**
   * List installable versions for a bundle from the registry, releases, and repository source.
   * Read-only; does not create an operation or modify the profile.
   * @param {{ bundleName: string }} input
   */
  async listUpdateTargets(input) {
    if (!isPlainObject(input) || typeof input.bundleName !== 'string' || input.bundleName === '') {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'bundleName is required')
    }
    const { bundles, installed, updateKind } = await this._updatableBundle(input.bundleName)
    void bundles
    const result = {
      bundleName: installed.name,
      installedVersion: installed.version ?? null,
      updateKind,
      registry: { available: false, status: 'unavailable', versions: [], registry: null, reason: null },
      release: { available: false, status: 'unavailable', versions: [], reason: null },
      source: { available: false, status: 'unavailable', versions: [], repo: null, reason: null },
    }
    if (typeof this.pluginManager.listVersions === 'function') {
      try {
        const versions = await this.pluginManager.listVersions(installed.name)
        if (isPlainObject(versions) && versions.status === 'listed') {
          result.registry = {
            available: true,
            status: 'listed',
            registry: versions.registry ?? null,
            versions: (Array.isArray(versions.versions) ? versions.versions : []).map(version => ({
              version: version.version,
              tags: Array.isArray(version.tags) ? version.tags.slice(0, 20) : [],
              prerelease: version.prerelease === true,
              deprecated: typeof version.deprecated === 'string' ? version.deprecated : null,
              bundle: version.bundle === true,
              incompatible: version.incompatible !== undefined
                ? { requirements: isPlainObject(version.incompatible.requirements) ? version.incompatible.requirements : {}, runtimeVersion: version.incompatible.runtimeVersion ?? null }
                : null,
            })),
            omitted: Number.isInteger(versions.omitted) ? versions.omitted : 0,
            reason: null,
          }
        } else {
          result.registry = {
            available: false,
            status: isPlainObject(versions) && typeof versions.status === 'string' ? versions.status : 'refused',
            versions: [],
            registry: null,
            reason: isPlainObject(versions) && typeof versions.reason === 'string' ? auditText(versions.reason, 300) : null,
          }
        }
      } catch (error) {
        result.registry = {
          available: false, status: 'refused', versions: [], registry: null,
          reason: auditText(error instanceof Error ? error.message : String(error), 300),
        }
      }
    }
    const candidates = (() => {
      try { return this._updateSourceCandidates(installed, updateKind) } catch { return [] }
    })()
    const githubCandidate = candidates.find(candidate => candidate.kind === 'github' || candidate.kind === 'native-git')
    if (githubCandidate !== undefined) {
      const repo = githubCandidate.kind === 'native-git' ? githubCandidate.sourcePin.repo : githubCandidate.repo
      const subdirectory = githubCandidate.kind === 'native-git' ? githubCandidate.sourcePin.subdirectory : githubCandidate.subdirectory
      result.source.repo = repo.canonicalRepoUrl
      result.source.subdirectory = subdirectory ?? ''
      try {
        const tags = await this.github.listTags(repo)
        const branches = await this.github.listBranches(repo)
        const versions = []
        const seen = new Set()
        for (const tag of tags) {
          if (typeof tag.name !== 'string' || tag.name === '' || seen.has(tag.name)) continue
          seen.add(tag.name)
          versions.push({ value: tag.name, kind: 'tag', commit: tag.commit ?? null, label: tag.name })
        }
        for (const branch of branches) {
          if (typeof branch.name !== 'string' || branch.name === '' || seen.has(branch.name)) continue
          seen.add(branch.name)
          versions.push({ value: branch.name, kind: 'branch', commit: branch.commit ?? null, label: branch.name })
        }
        result.source = {
          ...result.source,
          available: true,
          status: 'listed',
          versions,
          reason: null,
        }
      } catch (error) {
        result.source = {
          ...result.source,
          available: false,
          status: 'refused',
          versions: [],
          reason: auditText(error instanceof Error ? error.message : String(error), 300),
        }
      }
    }
    if (typeof this.github.listReleases === 'function') {
      const releaseRepo = githubCandidate !== undefined
        ? (githubCandidate.kind === 'native-git' ? githubCandidate.sourcePin.repo : githubCandidate.repo)
        : this._manifestGitHubRepository(installed)
      if (releaseRepo !== null) {
        try {
          const releases = await this.github.listReleases(releaseRepo)
          result.release = {
            available: true,
            status: 'listed',
            repo: releaseRepo.canonicalRepoUrl,
            versions: releases
              .filter(release => release.draft !== true)
              .map(release => ({
                value: release.tag,
                label: release.name,
                publishedAt: release.publishedAt,
                prerelease: release.prerelease === true,
                assets: release.assets
                  .filter(asset => asset !== null && typeof asset.name === 'string' && typeof asset.browser_download_url === 'string' && /\.(?:tgz|tar\.gz)$/i.test(asset.name))
                  .map(asset => asset.name)
                  .slice(0, 10),
              })),
            reason: null,
          }
        } catch (error) {
          result.release = {
            available: false, status: 'refused', versions: [], repo: releaseRepo.canonicalRepoUrl,
            reason: auditText(error instanceof Error ? error.message : String(error), 300),
          }
        }
      }
    }
    return result
  }

  /**
   * Inspect a public GitHub repository for install selector choices: branches, tags,
   * and published releases. Read-only; failures of individual lists are reported as warnings.
   * @param {{ url: string }} input
   */
  async listInstallOptions(input) {
    if (!isPlainObject(input)) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Install options input must be an object')
    const repo = parseGitHubRepositoryUrl(input.url)
    const repoInfo = await this.github.getRepository(repo)
    const result = {
      repo: {
        owner: repo.owner,
        repo: repo.repo,
        canonicalRepoUrl: repo.canonicalRepoUrl,
        defaultBranch: repoInfo.defaultBranch,
      },
      branches: [],
      tags: [],
      releases: [],
      warnings: [],
    }
    const attempt = async (label, fn) => {
      try {
        return await fn()
      } catch (error) {
        const failure = asPluginError(error)
        result.warnings.push(label + ': ' + auditText(failure.message, 200))
        return []
      }
    }
    const [branches, tags, releases] = await Promise.all([
      typeof this.github.listBranches === 'function' ? attempt('branches', () => this.github.listBranches(repo)) : [],
      typeof this.github.listTags === 'function' ? attempt('tags', () => this.github.listTags(repo)) : [],
      typeof this.github.listReleases === 'function' ? attempt('releases', () => this.github.listReleases(repo)) : [],
    ])
    // Identify whether the default branch also publishes an npm package, so the UI can show
    // the install route before the user runs the full preflight. Best-effort: any failure
    // here leaves the hint absent and the preflight decides the final route.
    let npmPackage = null
    try {
      const commit = await this.github.resolveCommit(repo, repoInfo.defaultBranch)
      const detection = await this._detectNpmInstallCandidate(repo, commit, '', null, false)
      if (detection.candidate !== null) {
        npmPackage = {
          packageName: detection.candidate.packageName,
          version: detection.candidate.version,
          registry: detection.candidate.registry,
          warnings: detection.warnings,
        }
      }
    } catch {
      npmPackage = null
    }
    result.branches = (Array.isArray(branches) ? branches : [])
      .filter(branch => branch !== null && typeof branch === 'object' && typeof branch.name === 'string' && branch.name !== '')
      .slice(0, 200)
      .map(branch => ({ name: branch.name, commit: typeof branch.commit === 'string' ? branch.commit : null }))
    result.tags = (Array.isArray(tags) ? tags : [])
      .filter(tag => tag !== null && typeof tag === 'object' && typeof tag.name === 'string' && tag.name !== '')
      .slice(0, 200)
      .map(tag => ({ name: tag.name, commit: typeof tag.commit === 'string' ? tag.commit : null }))
    result.releases = (Array.isArray(releases) ? releases : [])
      .filter(release => release !== null && typeof release === 'object' && typeof release.tag === 'string' && release.tag !== '' && release.draft !== true)
      .slice(0, 100)
      .map(release => ({
        tag: release.tag,
        name: typeof release.name === 'string' && release.name !== '' ? release.name : release.tag,
        publishedAt: typeof release.publishedAt === 'string' ? release.publishedAt : null,
        prerelease: release.prerelease === true,
      }))
    result.npmPackage = npmPackage
    return result
  }

  /**
   * List published versions of an npm package for registry installation.
   * Read-only; returns bundle/compatibility facts per version.
   * @param {{ packageName: string }} input
   */
  async listRegistryOptions(input) {
    if (!isPlainObject(input)) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Registry options input must be an object')
    const packageName = normalizePackageName(input.packageName)
    const packument = await fetchNpmPackument(this._npmFetch, packageName, { registries: this._npmRegistryUrls() })
    const exemptions = await this._exemptions()
    const listed = listRegistryPackageVersions(packument, {
      runtimeVersion: this.runtimeVersion,
      exemptions,
    })
    return {
      packageName,
      registry: packument._registry,
      latest: listed.latest,
      versions: listed.versions.slice(0, 100),
    }
  }

  // ---------------------------------------------------------------------------
  // Install: plan (read-only preflight) and confirm (one-time token + native call)
  // ---------------------------------------------------------------------------

  planInstall(input) {
    return this._enqueue(() => this._planInstall(input))
  }

  /**
   * Plan an install from the npm registry (package name + optional exact version).
   * Uses the public packument for version metadata and DSH compatibility checks.
   */
  async _planRegistryInstall(input) {
    const target = { bundleName: null, repoUrl: null, commit: null, version: null }
    let operationId = null
    const progressId = typeof input.progressId === 'string' && input.progressId.length > 0 && input.progressId.length <= 200
      ? input.progressId
      : null
    const ignoreCompatibility = input.ignoreCompatibility === true
    if (progressId !== null) {
      this._progressStart(progressId, 'plan-install', 'Install preflight', [
        { id: 'resolve', label: 'Resolve package version on the npm registry', weight: 1 },
        { id: 'preflight', label: 'Inspect bundle manifest and DSH compatibility', weight: 2 },
        { id: 'plan', label: 'Create install plan', weight: 1 },
      ])
    }
    try {
      const packageName = normalizePackageName(input.packageName)
      target.bundleName = packageName
      this._progressStep(progressId, 'resolve', 'running', 'Reading package metadata from the npm registry')
      this._progressLog(progressId, 'manager', `Reading npm registry metadata for ${packageName}`)
      const packument = await fetchNpmPackument(this._npmFetch, packageName, { registries: this._npmRegistryUrls() })
      const exemptions = await this._exemptions()
      const selected = selectRegistryInstallVersion(packument, input.version, {
        runtimeVersion: this.runtimeVersion,
        exemptions,
        ignoreCompatibility,
        platform: this.platform,
      })
      const pkg = selected.manifest
      const version = selected.version
      target.version = version
      this._progressStep(progressId, 'resolve', 'done', `${packageName}@${version}`)
      this._progressLog(progressId, 'manager', `Resolved ${packageName}@${version} on ${packument._registry}`)
      this._progressStep(progressId, 'preflight', 'running', 'Inspecting the bundle manifest, platform, and DSH compatibility')
      const summary = inspectBundleManifest(pkg, {
        platform: this.platform,
        runtimeVersion: this.runtimeVersion,
        exemptions,
        ignoreCompatibility,
      })
      const bundle = {
        name: summary.name,
        version: summary.version,
        description: summary.description,
        author: summary.author,
        repository: summary.repository,
        homepage: summary.homepage,
        metadata: summary.metadata,
        hasClient: summary.hasClient,
        platforms: summary.platforms,
        dependencies: summary.dependencies,
        optionalDependencies: summary.optionalDependencies,
        peerDependencies: summary.peerDependencies,
      }
      const installSpec = `${packageName}@${version}`
      const scriptRisks = summary.scriptRisks
      const pendingBuilds = []
      if (scriptRisks.length > 0 && !(await this._allowBuildsAlreadyApproved(packageName))) {
        pendingBuilds.push(packageName)
      }
      for (const key of await this._recordedPendingBuilds()) {
        if (!pendingBuilds.includes(key)) pendingBuilds.push(key)
      }
      this._progressStep(progressId, 'preflight', 'done', `Verified ${bundle.name}@${bundle.version}`)
      this._progressStep(progressId, 'plan', 'running', 'Checking installed bundles and creating the one-time confirmation')
      if (bundle.name === SELF_NAME) {
        throw new PluginError(ERROR_CODES.INVALID_INPUT, 'This plugin is not self-updated or reinstalled through its own workflow')
      }
      const bundles = await this._listBundles()
      const existing = bundles.find(item => item.name === bundle.name && (item.installed === true || item.enabled === true))
      if (existing !== undefined) {
        throw new PluginError(ERROR_CODES.ALREADY_INSTALLED, `Plugin ${bundle.name} is already installed or enabled`, {
          bundleName: bundle.name,
          installedVersion: existing.version ?? null,
          installedSource: existing.source ?? null,
        })
      }
      const warnings = []
      if (summary.compatibility.status === 'exempted' || summary.compatibility.status === 'incompatible-ignored') {
        warnings.push(summary.compatibility.warning)
      }
      warnings.push('Registry preflight read the published package metadata; dependencies and lifecycle scripts are resolved when the installer runs.')
      const risks = [...summary.risks]
      if (summary.compatibility.status === 'exempted') risks.push({ id: 'host-version-exemption', severity: 'high', message: summary.compatibility.warning })
      if (summary.compatibility.status === 'incompatible-ignored') risks.push({ id: 'host-version-ignored', severity: 'high', message: summary.compatibility.warning })
      const now = isoNow(this.clock)
      operationId = randomUUID()
      const planDigest = digest({
        packageName, version, installSpec, registry: packument._registry,
        packageVersion: version, compatibility: summary.compatibility.status,
      })
      const stateDigest = this._stateDigest(bundles, bundle.name)
      const operation = {
        ...this._baseOperation('install', target, null, ''),
        id: operationId,
        stateDigest,
        planDigest,
        notes: ['Registry package install: manifest metadata was read from the npm registry; the package tarball is downloaded and installed by DSH.'],
      }
      await this.store.putOperation(operation)
      const plan = {
        schemaVersion: 1,
        installSource: 'registry',
        registry: packument._registry,
        selector: null,
        commit: null,
        subdirectory: '',
        installSpec,
        officialInstallSpec: installSpec,
        mirror: null,
        releasePackage: null,
        pendingBuilds,
        package: bundle,
        patches: [],
        compatibility: summary.compatibility,
        ignoreCompatibility,
        dependencyResolution: null,
        scriptRisks,
        riskList: risks,
        warnings,
        createdAt: now,
      }
      const confirmation = this._issueToken('install', operationId, { plan }, stateDigest, planDigest)
      this._progressStep(progressId, 'plan', 'done', 'Confirmation token issued')
      this._progressLog(progressId, 'manager', `Install plan ready for ${bundle.name}@${bundle.version}.`)
      this._progressFinish(progressId, 'succeeded', null, { operationId, packageName: bundle.name, version: bundle.version })
      return { plan, ...confirmation }
    } catch (error) {
      const failure = asPluginError(error)
      if (operationId !== null) {
        const existing = this.store.getOperation(operationId)
        if (existing?.status === 'planned') {
          const now = isoNow(this.clock)
          await this.store.updateOperation(operationId, current => ({
            ...current,
            status: 'failed',
            updatedAt: now,
            finishedAt: now,
            error: { code: failure.code, message: auditText(failure.message, 2000) },
          })).catch(() => {})
        }
      } else {
        const record = await this._recordFailedPlan('install', target, null, '', failure)
        operationId = record?.id ?? null
      }
      this._progressFinish(progressId, 'failed', failure)
      throw this._attachOperationId(failure, operationId)
    }
  }

  async _planInstall(input) {
    if (isPlainObject(input) && typeof input.packageName === 'string' && input.packageName.trim() !== '') {
      return await this._planRegistryInstall(input)
    }
    const target = { bundleName: null, repoUrl: null, commit: null, version: null }
    let selector = null
    let subdirectory = ''
    let operationId = null
    const progressId = isPlainObject(input) && typeof input.progressId === 'string' && input.progressId.length > 0 && input.progressId.length <= 200
      ? input.progressId
      : null
    const ignoreCompatibility = isPlainObject(input) && input.ignoreCompatibility === true
    if (progressId !== null) {
      this._progressStart(progressId, 'plan-install', 'Install preflight', [
        { id: 'resolve', label: 'Resolve repository and selector', weight: 1 },
        { id: 'preflight', label: 'Stage, inspect, and verify dependencies', weight: 4 },
        { id: 'plan', label: 'Create install plan', weight: 1 },
      ])
    }
    try {
      if (!isPlainObject(input)) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Install plan input must be an object')
      const repo = parseGitHubRepositoryUrl(input.url)
      target.repoUrl = repo.canonicalRepoUrl
      subdirectory = normalizeSubdirectory(input.subdirectory)
      normalizeSelectorInput({ refKind: input.refKind, ref: input.ref })
      this._progressStep(progressId, 'resolve', 'running', 'Reading GitHub repository metadata and resolving the selector')
      this._progressLog(progressId, 'manager', `Resolving ${repo.canonicalRepoUrl} (${input.refKind ?? 'default branch'} ${typeof input.ref === 'string' && input.ref.trim() !== '' ? input.ref.trim() : ''})`)
      const repoInfo = await this.github.getRepository(repo)
      const resolved = await resolveSelector(this.github, repo, repoInfo, { refKind: input.refKind, ref: input.ref })
      selector = resolved.selector
      target.commit = resolved.commit
      this._progressStep(progressId, 'resolve', 'done', `${resolved.selector.kind} ${resolved.selector.value ?? ''} -> ${resolved.commit.slice(0, 12)}`)
      this._progressLog(progressId, 'manager', `Resolved ${selector.kind} ${selector.value ?? ''} to commit ${resolved.commit}`)

      const exemptions = await this._exemptions()
      this._progressStep(progressId, 'preflight', 'running', 'Inspecting the bundle manifest')
      const cloneCandidates = this._gitCandidates(repo)
      const manifestsWithLifecycleScripts = []
      let release = null
      if (selector.kind === 'release') {
        try {
          release = typeof input.ref === 'string' && input.ref.trim() !== ''
            ? await this.github.getReleaseByTag(repo, selector.value)
            : await this.github.getLatestRelease(repo)
        } catch (error) {
          if (!(error instanceof PluginError) || error.code !== ERROR_CODES.RELEASE_NOT_FOUND) throw error
          release = null
        }
      }
      let releaseAsset = null
      let preflight
      if (release !== null) {
        this._progressLog(progressId, 'manager', `Reading the manifest for release ${selector.value} through the GitHub API; no Git fetch is needed for a release package.`)
        const releasePreflight = await this._preflightGitHub({
          github: this.github,
          repo,
          commit: resolved.commit,
          subdirectory,
          profile: this.profile,
          runtimeVersion: this.runtimeVersion,
          exemptions,
          platform: this.platform,
          ignoreCompatibility,
        })
        manifestsWithLifecycleScripts.push({
          manifest: {
            name: releasePreflight.package.name,
            scripts: Object.fromEntries(releasePreflight.scriptRisks.map(script => [script.name, script.command])),
          },
          commit: resolved.commit,
        })
        releaseAsset = this._releasePackageAsset(release, releasePreflight.package.name, releasePreflight.package.version)
        if (releaseAsset !== null) {
          preflight = releasePreflight
          this._progressLog(progressId, 'manager', `Release ${selector.value} provides package asset ${releaseAsset.name}; the release package will be installed instead of the Git source.`)
        }
      }
      let npmDetection = { candidate: null, warnings: [] }
      if (releaseAsset === null) {
        npmDetection = await this._detectNpmInstallCandidate(repo, resolved.commit, subdirectory, progressId, ignoreCompatibility)
        if (npmDetection.candidate !== null) {
          const npmPlan = await this._buildGitHubNpmInstallPlan({
            input, repo, repoInfo, selector, commit: resolved.commit, subdirectory,
            candidate: npmDetection.candidate, warnings: npmDetection.warnings,
            progressId, ignoreCompatibility, target,
          })
          if (npmPlan !== null) return npmPlan
        }
      }
      const npmFallbackWarnings = [...npmDetection.warnings]
      if (preflight === undefined) {
        preflight = await this._preflightInstall({
          commands: this.commands,
          repo,
          commit: resolved.commit,
          subdirectory,
          profile: this.profile,
          runtimeVersion: this.runtimeVersion,
          exemptions,
          platform: this.platform,
          ignoreCompatibility,
          cloneCandidates,
          ...(progressId === null ? {} : {
            onStage: (stage, detail) => {
              this._progressStep(progressId, 'preflight', 'running', detail)
              this._progressLog(progressId, 'manager', detail)
            },
            onOutput: (text, stream) => this._progressLog(progressId, stream, text),
          }),
        })
        if (preflight.scriptRisks.length > 0) {
          manifestsWithLifecycleScripts.push({
            manifest: {
              name: preflight.package.name,
              scripts: Object.fromEntries(preflight.scriptRisks.map(script => [script.name, script.command])),
            },
            commit: resolved.commit,
          })
        }
      }
      this._progressStep(progressId, 'preflight', 'done', `Verified ${preflight.package.name}@${preflight.package.version}`)
      this._progressLog(progressId, 'manager', `Preflight passed for ${preflight.package.name}@${preflight.package.version} (${preflight.compatibility.status})`)
      this._progressStep(progressId, 'plan', 'running', 'Checking installed bundles and creating the one-time confirmation')
      const pkg = preflight.package
      target.bundleName = pkg.name
      target.version = pkg.version
      if (pkg.name === SELF_NAME) {
        throw new PluginError(ERROR_CODES.INVALID_INPUT, 'This plugin is not self-updated or reinstalled through its own workflow')
      }
      let selectedMirror = null
      let resolvedInstallSpec
      let officialInstallSpec
      let installSpec
      if (releaseAsset !== null) {
        officialInstallSpec = releaseAsset.browser_download_url
        resolvedInstallSpec = officialInstallSpec
        const selectedDownload = await this._selectDownloadSource(officialInstallSpec, {
          owner: repo.owner,
          repo: repo.repo,
          tag: selector.value,
          file: releaseAsset.name,
        }, progressId)
        selectedMirror = selectedDownload.mirror
        installSpec = selectedDownload.url
        this._progressLog(progressId, 'manager', `Release package download: ${installSpec}`)
      } else {
        selectedMirror = preflight.mirror ?? null
        const fetchUrl = typeof preflight.fetchUrl === 'string' && preflight.fetchUrl !== '' ? preflight.fetchUrl : repo.cloneUrl
        resolvedInstallSpec = pinnedInstallSpec(repo, resolved.commit, subdirectory)
        officialInstallSpec = pinnedInstallSpec(repo, resolved.commit, subdirectory)
        installSpec = selectedMirror === null
          ? officialInstallSpec
          : pinnedMirrorInstallSpec(fetchUrl, resolved.commit, subdirectory)
        if (selectedMirror !== null) {
          this._progressLog(progressId, 'manager', `Using domestic mirror ${selectedMirror.name} for the install spec: ${installSpec}`)
        } else if (cloneCandidates.length > 1) {
          this._progressLog(progressId, 'manager', 'No enabled domestic mirror served this repository; using the official GitHub source.')
        }
      }
      const bundles = await this._listBundles()
      const earlyPendingBuilds = await this._predictPendingBuilds(manifestsWithLifecycleScripts, resolvedInstallSpec)
      const recordedPendingBuilds = await this._recordedPendingBuilds()
      const planPendingBuilds = [...new Set([...earlyPendingBuilds, ...recordedPendingBuilds])]
      const existing = bundles.find(bundle => bundle.name === pkg.name && (bundle.installed === true || bundle.enabled === true))
      if (existing !== undefined) {
        throw new PluginError(ERROR_CODES.ALREADY_INSTALLED, `Plugin ${pkg.name} is already installed or enabled`, {
          bundleName: pkg.name,
          installedVersion: existing.version ?? null,
          installedSource: existing.source ?? null,
        })
      }
      const installedNames = new Set(bundles.filter(bundle => bundle.installed === true).map(bundle => bundle.name))
      for (const record of this.store.listSources()) {
        if (!installedNames.has(record.bundleName)) continue
        if (record.owner.toLowerCase() === repo.owner.toLowerCase()
          && record.repo.toLowerCase() === repo.repo.toLowerCase()
          && record.subdirectory.toLowerCase() === subdirectory.toLowerCase()) {
          throw new PluginError(ERROR_CODES.ALREADY_INSTALLED, 'An installed bundle already tracks this GitHub repository and subdirectory', {
            bundleName: record.bundleName,
          })
        }
      }

      operationId = randomUUID()
      const planDigest = digest({
        repoUrl: repo.canonicalRepoUrl, commit: resolved.commit, subdirectory,
        packageName: pkg.name, packageVersion: pkg.version, installSpec, selector,
      })
      const stateDigest = this._stateDigest(bundles, pkg.name)
      const now = isoNow(this.clock)
      const usingReleaseAsset = releaseAsset !== null
      const notes = [usingReleaseAsset
        ? 'Release package asset install: manifest and declared patch files were read through the GitHub Contents API; no repository code was executed and the isolated dependency probe did not run.'
        : 'Preflight passed in a private temporary directory; dependency scripts were disabled.']
      if (preflight.compatibility.status === 'exempted') notes.push('The exact package version uses a DSH version exemption.')
      if (preflight.compatibility.status === 'incompatible-ignored') notes.push('DSH compatibility was explicitly ignored; the plugin declares Host requirements this DSH version does not satisfy.')
      if (preflight.scriptRisks.length > 0) notes.push(`Declared lifecycle scripts require separate Host approval: ${preflight.scriptRisks.map(item => item.name).join(', ')}`)
      const operation = {
        ...this._baseOperation('install', target, selector, subdirectory),
        id: operationId,
        stateDigest,
        planDigest,
        notes,
      }
      await this.store.putOperation(operation)

      const plan = {
        schemaVersion: 1,
        repo: {
          owner: repo.owner,
          repo: repo.repo,
          canonicalRepoUrl: repo.canonicalRepoUrl,
          defaultBranch: repoInfo.defaultBranch,
        },
        selector,
        commit: resolved.commit,
        subdirectory,
        installSpec,
        officialInstallSpec,
        mirror: this._mirrorSummary(selectedMirror),
        releasePackage: releaseAsset === null ? null : { tag: selector.value, assetName: releaseAsset.name },
        pendingBuilds: planPendingBuilds,
        package: pkg,
        patches: preflight.patches,
        compatibility: preflight.compatibility,
        ignoreCompatibility: ignoreCompatibility === true,
        dependencyResolution: preflight.dependencyResolution ?? null,
        scriptRisks: preflight.scriptRisks,
        riskList: preflight.riskList,
        warnings: [
          ...(preflight.compatibility.status === 'exempted' || preflight.compatibility.status === 'incompatible-ignored'
            ? [preflight.compatibility.warning]
            : []),
          ...(usingReleaseAsset
            ? ['The GitHub release provides a package asset; the release package will be installed instead of the Git source. The isolated dependency probe is skipped for release package installs.']
            : []),
          ...npmFallbackWarnings,
          ...(releaseAsset === null && npmDetection.candidate === null
            ? await this._gitBuildOutputWarnings(repo, resolved.commit, subdirectory)
            : []),
        ],
        createdAt: now,
      }
      const confirmation = this._issueToken('install', operationId, { plan }, stateDigest, planDigest)
      this._progressStep(progressId, 'plan', 'done', 'Confirmation token issued')
      this._progressLog(progressId, 'manager', `Install plan ready for ${pkg.name}@${pkg.version}.`)
      this._progressFinish(progressId, 'succeeded', null, { operationId, packageName: pkg.name, version: pkg.version })
      return { plan, ...confirmation }
    } catch (error) {
      const failure = asPluginError(error)
      if (operationId !== null) {
        const existing = this.store.getOperation(operationId)
        if (existing?.status === 'planned') {
          const now = isoNow(this.clock)
          await this.store.updateOperation(operationId, current => ({
            ...current,
            status: 'failed',
            updatedAt: now,
            finishedAt: now,
            error: { code: failure.code, message: auditText(failure.message, 2000) },
          })).catch(() => {})
        }
      } else {
        const record = await this._recordFailedPlan('install', target, selector, subdirectory, failure)
        operationId = record?.id ?? null
      }
      this._progressFinish(progressId, 'failed', failure)
      throw this._attachOperationId(failure, operationId)
    }
  }

  /**
   * Check whether the selected GitHub commit also publishes an npm package that can be
   * installed instead of the Git source. Only an exact, verifiable match is accepted:
   * the npm manifest must point back to this repository (and match gitHead when present),
   * declare a DSH bundle, satisfy compatibility/platform checks, and carry the same
   * version as the repository package.json. Any mismatch returns a warning and the
   * caller falls back to the Git source.
   */
  async _detectNpmInstallCandidate(repo, commit, subdirectory, progressId, ignoreCompatibility) {
    if (typeof this.github.getRepositoryFile !== 'function') return { candidate: null, warnings: [] }
    const prefix = subdirectory === '' ? '' : subdirectory + '/'
    let file
    try {
      file = await this.github.getRepositoryFile(repo, commit, prefix + 'package.json', { maxBytes: 512 * 1024 })
    } catch {
      return { candidate: null, warnings: [] }
    }
    if (file === null) return { candidate: null, warnings: [] }
    let manifest
    try {
      manifest = JSON.parse(file.content)
    } catch {
      return { candidate: null, warnings: [] }
    }
    if (!isPlainObject(manifest) || !isPlainObject(manifest.dsh) || !isPlainObject(manifest.dsh.bundle)) {
      return { candidate: null, warnings: [] }
    }
    let packageName
    try {
      packageName = normalizePackageName(manifest.name)
    } catch {
      return { candidate: null, warnings: [] }
    }
    const repoVersion = typeof manifest.version === 'string' ? manifest.version.trim() : ''
    if (repoVersion === '') return { candidate: null, warnings: [] }
    let packument
    try {
      packument = await fetchNpmPackument(this._npmFetch, packageName, { registries: this._npmRegistryUrls() })
    } catch {
      return { candidate: null, warnings: [] }
    }
    const versions = isPlainObject(packument?.versions) ? packument.versions : {}
    const npmManifest = isPlainObject(versions[repoVersion]) ? versions[repoVersion] : null
    if (npmManifest === null) {
      return {
        candidate: null,
        warnings: [`npm package ${packageName} has no published version ${repoVersion} matching the repository; falling back to the Git source.`],
      }
    }
    const repositoryText = typeof npmManifest.repository === 'string'
      ? npmManifest.repository
      : isPlainObject(npmManifest.repository) && typeof npmManifest.repository.url === 'string'
        ? npmManifest.repository.url
        : ''
    const npmRepo = githubRepositoryFromMetadata(repositoryText, npmManifest.homepage)
    const hasRepository = repositoryText.trim() !== ''
    const hasGitHead = typeof npmManifest.gitHead === 'string' && npmManifest.gitHead.trim() !== ''
    if (!hasRepository && !hasGitHead) {
      return {
        candidate: null,
        warnings: [`npm package ${packageName}@${repoVersion} has no repository or gitHead metadata to verify against this GitHub source; falling back to the Git source.`],
      }
    }
    if (npmRepo === null || npmRepo.canonicalRepoUrl.toLowerCase() !== repo.canonicalRepoUrl.toLowerCase()) {
      return {
        candidate: null,
        warnings: [`npm package ${packageName}@${repoVersion} points to a different repository; falling back to the Git source.`],
      }
    }
    let npmWarnings = []
    if (hasGitHead && npmManifest.gitHead.trim().toLowerCase() !== commit.toLowerCase()) {
      // gitHead can lag behind the branch head when maintainers publish without re-tagging
      // metadata. The repository match plus the exact version equality with the checked-out
      // package.json still prove identity, so accept with an explicit warning instead of
      // rejecting the faster npm install path.
      npmWarnings = [`npm package ${packageName}@${repoVersion} carries gitHead ${npmManifest.gitHead.trim().slice(0, 12)} while the selected commit is ${commit.slice(0, 12)}; repository and version both match, so the npm package is treated as this source.`]
    }
    const exemptions = await this._exemptions()
    let selected
    try {
      selected = selectRegistryInstallVersion(packument, repoVersion, {
        runtimeVersion: this.runtimeVersion,
        exemptions,
        ignoreCompatibility,
        platform: this.platform,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return {
        candidate: null,
        warnings: [`npm package ${packageName}@${repoVersion} cannot be installed from the registry (${auditText(reason, 300)}); falling back to the Git source.`],
      }
    }
    let summary
    try {
      summary = inspectBundleManifest(selected.manifest, {
        platform: this.platform,
        runtimeVersion: this.runtimeVersion,
        exemptions,
        ignoreCompatibility,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return {
        candidate: null,
        warnings: [`npm package ${packageName}@${repoVersion} failed manifest inspection (${auditText(reason, 300)}); falling back to the Git source.`],
      }
    }
    this._progressLog(progressId, 'manager', `npm package ${packageName}@${repoVersion} matches this GitHub repository; it will be installed from ${packument._registry} instead of the Git source.`)
    return {
      candidate: { packageName, version: repoVersion, manifest: selected.manifest, summary, registry: packument._registry },
      warnings: npmWarnings,
    }
  }

  /** Warn when package.json main/exports reference files that are not committed to the repository. */
  async _missingRepositoryBuildOutputs(repo, commit, subdirectory) {
    if (typeof this.github.getRepositoryFile !== 'function') return []
    const prefix = subdirectory === '' ? '' : subdirectory + '/'
    let manifest
    try {
      const file = await this.github.getRepositoryFile(repo, commit, prefix + 'package.json', { maxBytes: 512 * 1024 })
      manifest = file === null ? null : JSON.parse(file.content)
    } catch {
      return []
    }
    if (!isPlainObject(manifest)) return []
    const candidates = []
    const add = value => {
      if (typeof value !== 'string') return
      const normalized = value.replace(/^\.\//, '').replace(/^\//, '')
      if (normalized === '' || normalized.length > 300 || normalized.includes('..') || candidates.includes(normalized)) return
      if (!/\.(?:[cm]?js|json|node)$/i.test(normalized)) return
      candidates.push(normalized)
    }
    add(manifest.main)
    add(manifest.module)
    const visitExports = value => {
      if (typeof value === 'string') add(value)
      else if (Array.isArray(value)) value.forEach(visitExports)
      else if (isPlainObject(value)) Object.values(value).forEach(visitExports)
    }
    visitExports(manifest.exports)
    const missing = []
    for (const relative of candidates.slice(0, 8)) {
      try {
        const found = await this.github.getRepositoryFile(repo, commit, prefix + relative, { maxBytes: 4096 })
        if (found === null) missing.push(relative)
      } catch {
        // An unreadable path is treated as unknown rather than missing.
      }
    }
    return missing
  }

  /** Build a Git-source install plan for a GitHub URL whose repository also publishes an npm package. */
  async _buildGitHubNpmInstallPlan({ repo, repoInfo, selector, commit, subdirectory, candidate, warnings, progressId, ignoreCompatibility, target }) {
    const { packageName, version, manifest, summary, registry } = candidate
    this._progressStep(progressId, 'preflight', 'running', 'Inspecting the published npm bundle manifest')
    const scriptRisks = summary.scriptRisks
    const pendingBuilds = []
    if (scriptRisks.length > 0 && !(await this._allowBuildsAlreadyApproved(packageName))) pendingBuilds.push(packageName)
    for (const key of await this._recordedPendingBuilds()) {
      if (!pendingBuilds.includes(key)) pendingBuilds.push(key)
    }
    const bundles = await this._listBundles()
    const existing = bundles.find(item => item.name === summary.name && (item.installed === true || item.enabled === true))
    if (existing !== undefined) {
      throw new PluginError(ERROR_CODES.ALREADY_INSTALLED, `Plugin ${summary.name} is already installed or enabled`, {
        bundleName: summary.name,
        installedVersion: existing.version ?? null,
        installedSource: existing.source ?? null,
      })
    }
    if (summary.name === SELF_NAME) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'This plugin is not self-updated or reinstalled through its own workflow')
    }
    this._progressStep(progressId, 'preflight', 'done', `Verified ${summary.name}@${version}`)
    this._progressStep(progressId, 'plan', 'running', 'Checking installed bundles and creating the one-time confirmation')
    const installSpec = `${packageName}@${version}`
    const bundle = {
      name: summary.name,
      version: summary.version,
      description: summary.description,
      author: summary.author,
      repository: summary.repository,
      homepage: summary.homepage,
      metadata: summary.metadata,
      hasClient: summary.hasClient,
      platforms: summary.platforms,
      dependencies: summary.dependencies,
      optionalDependencies: summary.optionalDependencies,
      peerDependencies: summary.peerDependencies,
    }
    const planWarnings = [
      ...warnings,
      'This GitHub repository also publishes an npm package at the selected commit; the npm package will be installed from the registry instead of the Git source.',
      'Registry preflight read the published package metadata; dependencies and lifecycle scripts are resolved when the installer runs.',
    ]
    if (summary.compatibility.status === 'exempted' || summary.compatibility.status === 'incompatible-ignored') {
      planWarnings.push(summary.compatibility.warning)
    }
    const risks = [...summary.risks]
    if (summary.compatibility.status === 'exempted') risks.push({ id: 'host-version-exemption', severity: 'high', message: summary.compatibility.warning })
    if (summary.compatibility.status === 'incompatible-ignored') risks.push({ id: 'host-version-ignored', severity: 'high', message: summary.compatibility.warning })
    const now = isoNow(this.clock)
    const operationId = randomUUID()
    const planDigest = digest({
      repoUrl: repo.canonicalRepoUrl, commit, subdirectory, selector,
      packageName, version, installSpec, registry, packageVersion: version, compatibility: summary.compatibility.status,
    })
    const stateDigest = this._stateDigest(bundles, summary.name)
    const operation = {
      ...this._baseOperation('install', target, selector, subdirectory),
      id: operationId,
      stateDigest,
      planDigest,
      notes: [
        'The selected GitHub commit publishes an npm package with matching repository metadata; the npm package is installed from the registry.',
      ],
    }
    await this.store.putOperation(operation)
    const plan = {
      schemaVersion: 1,
      installSource: 'registry',
      registry,
      repo: {
        owner: repo.owner,
        repo: repo.repo,
        canonicalRepoUrl: repo.canonicalRepoUrl,
        defaultBranch: repoInfo.defaultBranch,
      },
      selector,
      commit,
      subdirectory,
      installSpec,
      officialInstallSpec: installSpec,
      mirror: null,
      releasePackage: null,
      pendingBuilds,
      package: bundle,
      patches: [],
      compatibility: summary.compatibility,
      ignoreCompatibility,
      dependencyResolution: null,
      scriptRisks,
      riskList: risks,
      warnings: planWarnings,
      createdAt: now,
    }
    const confirmation = this._issueToken('install', operationId, { plan }, stateDigest, planDigest)
    this._progressStep(progressId, 'plan', 'done', 'Confirmation token issued')
    this._progressLog(progressId, 'manager', `Install plan ready for ${bundle.name}@${bundle.version} from ${registry}.`)
    this._progressFinish(progressId, 'succeeded', null, { operationId, packageName: bundle.name, version: bundle.version })
    return { plan, ...confirmation }
  }

  /** Warnings when a Git install would reference build outputs that are absent from the repository. */
  async _gitBuildOutputWarnings(repo, commit, subdirectory) {
    const missing = await this._missingRepositoryBuildOutputs(repo, commit, subdirectory)
    if (missing.length === 0) return []
    return [`Repository does not include build outputs referenced by package.json (${missing.join(', ')}); installing from Git source may fail to load the plugin.`]
  }

  /**
   * Claim and validate a one-time confirmation token. The caller must be inside the
   * serial queue; the token is marked used before any mutation begins.
   */
  async _claimToken(token, kind) {
    if (typeof token !== 'string' || token.length < 16 || token.length > 200) {
      throw new PluginError(ERROR_CODES.CONFIRMATION_INVALID, 'Confirmation token is missing or invalid')
    }
    const record = this._tokens.get(token)
    if (record === undefined || record.kind !== kind) {
      throw new PluginError(ERROR_CODES.CONFIRMATION_INVALID, 'Confirmation token is invalid for this operation')
    }
    if (record.status === 'used') {
      throw new PluginError(ERROR_CODES.CONFIRMATION_USED, 'This confirmation token has already been used', { operationId: record.operationId })
    }
    if (record.status === 'invalidated') {
      throw new PluginError(ERROR_CODES.CONFIRMATION_INVALID, 'This confirmation token was invalidated', { operationId: record.operationId })
    }
    const now = this.clock()
    if (now > record.expiresAt) {
      record.status = 'invalidated'
      const error = new PluginError(ERROR_CODES.CONFIRMATION_EXPIRED, 'Confirmation token has expired; create a new plan', {
        expiresAt: new Date(record.expiresAt).toISOString(), operationId: record.operationId,
      })
      await this._expirePlannedOperation(record.operationId, error)
      throw error
    }
    const bundles = await this._listBundles()
    const targetBundleName = kind === 'install'
      ? record.payload.plan.package.name
      : kind === 'backfill'
        ? record.payload.record.bundleName
        : record.payload.plan.bundleName
    if (this._stateDigest(bundles, targetBundleName) !== record.stateDigest) {
      record.status = 'invalidated'
      const error = new PluginError(ERROR_CODES.CONFIRMATION_STATE_CHANGED, 'Profile or source state changed after this plan was created; create a new plan', { operationId: record.operationId })
      await this._expirePlannedOperation(record.operationId, error)
      throw error
    }
    record.status = 'used'
    return { record, bundles }
  }

  async _expirePlannedOperation(operationId, error) {
    const current = this.store.getOperation(operationId)
    if (current?.status !== 'planned') return
    const now = isoNow(this.clock)
    await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'expired',
      phase: 'confirm',
      updatedAt: now,
      finishedAt: now,
      error: { code: error.code, message: auditText(error.message, 2000) },
      notes: this._withNotes(record, [`Confirmation invalidated: ${error.code}`]),
    })).catch(() => {})
  }

  _nativeSnapshot(result) {
    const pendingBuilds = Array.isArray(result?.pendingBuilds)
      ? result.pendingBuilds.filter(item => typeof item === 'string').slice(0, 200)
      : []
    const diagnostic = result?.packageResult?.output ?? result?.error?.diagnostic ?? result?.diagnostic ?? null
    return {
      application: typeof result?.application === 'string' ? result.application : null,
      changed: typeof result?.changed === 'boolean' ? result.changed : null,
      restartRequired: result?.application === 'restart-required',
      nativeStage: typeof result?.stage === 'string' ? result.stage : null,
      nativeCode: typeof result?.error?.code === 'string' ? result.error.code : null,
      pendingBuilds,
      logPath: typeof result?.packageResult?.logPath === 'string' ? result.packageResult.logPath : null,
      diagnosticTail: typeof diagnostic === 'string' && diagnostic !== '' ? auditText(diagnostic, 4000) : null,
    }
  }

  _nativeExceptionError(error) {
    const message = error instanceof Error ? error.message : String(error)
    const nativeCode = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : null
    if (/\b(?:EACCES|EPERM)\b|permission denied/i.test(message)) {
      return new PluginError(ERROR_CODES.PERMISSION_DENIED, 'The Host process could not write the Profile due to filesystem permissions', {
        stage: 'native-plugin-manager', nativeCode, diagnostic: auditText(message, 800),
      })
    }
    return new PluginError(ERROR_CODES.NATIVE_INSTALL_FAILED, `DSH pluginManager threw while installing: ${auditText(message, 500)}`, {
      stage: 'native-plugin-manager', nativeCode, diagnostic: auditText(message, 800),
    })
  }

  _nativeFailureError(result, snapshot) {
    if (snapshot.pendingBuilds.length > 0) {
      return new PluginError(
        ERROR_CODES.BUILD_APPROVAL_REQUIRED,
        'Installation is waiting for explicit build-script approval through the Host; no approval was granted automatically',
        { pendingBuilds: snapshot.pendingBuilds, nativeCode: snapshot.nativeCode, logPath: snapshot.logPath },
      )
    }
    const nativeCode = snapshot.nativeCode
    const diagnostic = result?.error?.diagnostic ?? snapshot.diagnosticTail ?? ''
    if (nativeCode === 'already-installed') {
      return new PluginError(ERROR_CODES.ALREADY_INSTALLED, 'DSH pluginManager refused the installation because the package is already installed', { nativeCode })
    }
    if (nativeCode === 'incompatible-version') {
      return new PluginError(ERROR_CODES.INCOMPATIBLE_DSH, 'DSH pluginManager refused the installation as incompatible with this Host', {
        nativeCode, incompatible: result?.error?.incompatible ?? null,
      })
    }
    if (nativeCode === 'unsupported-platform') {
      return new PluginError(ERROR_CODES.PLATFORM_UNSUPPORTED, 'DSH pluginManager refused the installation for this platform', { nativeCode })
    }
    if (nativeCode === 'not-bundle') {
      return new PluginError(ERROR_CODES.NOT_A_BUNDLE, 'DSH pluginManager refused the installation because the package is not a bundle', { nativeCode })
    }
    if (/\b(?:EACCES|EPERM)\b|permission denied/i.test(diagnostic)) {
      return new PluginError(ERROR_CODES.PERMISSION_DENIED, 'The Host process could not write the Profile due to filesystem permissions', {
        stage: 'native-plugin-manager', nativeCode, diagnostic: auditText(diagnostic, 800),
      })
    }
    if (this._isNetworkDiagnostic(diagnostic)) {
      return new PluginError(
        ERROR_CODES.NETWORK_FAILED,
        'Package download failed because the network connection to the package source was reset or timed out. Check the configured domestic mirrors or retry when the network is stable.',
        {
          stage: 'native-install',
          nativeCode,
          nativeStage: result?.stage ?? null,
          failedAt: result?.failedAt ?? null,
          logPath: snapshot.logPath,
          diagnostic: auditText(diagnostic, 1000),
        },
      )
    }
    return new PluginError(ERROR_CODES.NATIVE_INSTALL_FAILED, 'DSH pluginManager did not install the package', {
      nativeCode,
      nativeStage: result?.stage ?? null,
      failedAt: result?.failedAt ?? null,
      logPath: snapshot.logPath,
      diagnostic: auditText(diagnostic, 1000),
    })
  }

  /** Whether package-manager diagnostics describe a transient network failure. */
  _isNetworkDiagnostic(text) {
    if (typeof text !== 'string' || text === '') return false
    return /(?:\bECONNRESET\b|\bETIMEDOUT\b|\bECONNREFUSED\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\bEPIPE\b|fetch failed|socket hang up|network error|request to .* failed|Client network socket disconnected|TLS handshake timeout|getaddrinfo)/i.test(text)
  }

  _installSourceRecord(plan, now, installSpecOverride = null) {
    const pkg = plan.package
    return {
      bundleName: pkg.name,
      packageName: pkg.name,
      canonicalRepoUrl: plan.repo.canonicalRepoUrl,
      owner: plan.repo.owner,
      repo: plan.repo.repo,
      subdirectory: plan.subdirectory,
      sourceKind: 'github-install',
      managed: true,
      selector: plan.selector,
      commit: plan.commit,
      tag: plan.selector.kind === 'tag' || plan.selector.kind === 'release' ? plan.selector.value : null,
      manifestVersion: pkg.version,
      installSpec: typeof installSpecOverride === 'string' ? installSpecOverride : plan.installSpec,
      installedAt: now,
      sourceRecordedAt: now,
      updatedAt: now,
      verifiedAt: now,
      verification: {
        manifestName: pkg.name,
        manifestVersion: pkg.version,
        installedVersion: pkg.version,
        versionMatches: true,
        matchedBy: 'name-and-version',
        ref: plan.selector.value,
        refKind: plan.selector.kind,
      },
      metadata: pkg.metadata,
    }
  }

  /**
   * Compensate a native install that left the expected bundle in the Profile.
   * Uses only pluginManager.removeBundle and verifies the native list afterwards.
   */
  async _compensateInstall(operation, plan, originalError, snapshot) {
    await this.store.updateOperation(operation.id, record => ({
      ...record,
      phase: 'rollback',
      updatedAt: isoNow(this.clock),
      result: snapshot,
      rollback: { status: 'pending', error: null },
      notes: this._withNotes(record, [`Compensation started after ${originalError.code}.`]),
    }))
    let removeResult
    let removeThrew = null
    try {
      removeResult = await this.pluginManager.removeBundle(plan.package.name)
    } catch (error) {
      removeThrew = this._nativeExceptionError(error)
    }
    let bundles = null
    try {
      bundles = await this._listBundles()
    } catch (error) {
      this.logger.warn?.('could not verify rollback state', error)
    }
    const remaining = bundles?.find(bundle => bundle.name === plan.package.name)
    const clean = bundles !== null && (remaining === undefined || (remaining.installed !== true && remaining.enabled !== true))
    const removed = clean && removeThrew === null
    let finalError = originalError
    let rollback
    let note
    if (removed) {
      rollback = { status: 'succeeded', error: null }
      note = 'Compensating removeBundle verified that no effective installed registration remains.'
    } else {
      const errorPayload = removeThrew === null
        ? { code: ERROR_CODES.ROLLBACK_FAILED, message: 'Compensating removeBundle did not clear the native registration' }
        : { code: removeThrew.code, message: auditText(removeThrew.message, 500) }
      rollback = { status: 'failed', error: errorPayload }
      finalError = new PluginError(
        ERROR_CODES.ROLLBACK_FAILED,
        'Installation failed and compensating cleanup did not complete; inspect the native bundle state before retrying',
        {
          originalError: originalError.code,
          rollbackCode: errorPayload.code,
          rollbackMessage: errorPayload.message,
          nativeState: remaining === undefined ? 'absent' : { installed: remaining.installed === true, enabled: remaining.enabled === true, version: remaining.version ?? null },
          removeApplication: removeResult?.application ?? null,
        },
      )
      note = 'Compensating removeBundle did not verify a clean state; rollback is marked failed.'
    }
    const finishedAt = isoNow(this.clock)
    const updated = await this.store.updateOperation(operation.id, record => ({
      ...record,
      status: 'failed',
      phase: 'rollback',
      finishedAt,
      updatedAt: finishedAt,
      result: snapshot,
      rollback,
      error: { code: finalError.code, message: auditText(finalError.message, 2000) },
      notes: this._withNotes(record, [note]),
    }))
    this.logger.warn?.('github plugin install failed; compensation status', rollback.status, finalError.code)
    finalError.details = {
      ...finalError.details,
      operationId: operation.id,
      rollbackStatus: updated.rollback.status,
      originalError: originalError.code,
    }
    throw finalError
  }

  confirmInstall(token, options = {}) {
    return this._enqueue(() => this._confirmInstall(token, isPlainObject(options) ? options : {}))
  }

  async _confirmInstall(token, options = {}) {
    const progressId = typeof options.progressId === 'string' && options.progressId.length > 0 && options.progressId.length <= 200
      ? options.progressId
      : null
    if (progressId !== null) {
      this._progressStart(progressId, 'confirm-install', 'Install plugin', [
        { id: 'claim', label: 'Validate confirmation token and profile state', weight: 1 },
        { id: 'install', label: 'Install package through DSH pluginManager', weight: 5 },
        { id: 'verify', label: 'Verify installed bundle and persist source record', weight: 2 },
      ])
    }
    let approvedBuilds = []
    try {
      approvedBuilds = this._normalizeApprovedBuilds(options.approvedBuilds)
    } catch (error) {
      this._progressFinish(progressId, 'failed', asPluginError(error))
      throw error
    }
    let claimed
    try {
      claimed = await this._claimToken(token, 'install')
    } catch (error) {
      this._progressFinish(progressId, 'failed', asPluginError(error))
      throw error
    }
    this._progressStep(progressId, 'claim', 'done', 'Confirmation accepted')
    const { operationId } = claimed.record
    const { plan } = claimed.record.payload
    const ignoreCompatibility = plan.ignoreCompatibility === true || options.ignoreCompatibility === true
    const operation = this.store.getOperation(operationId)
    if (operation === undefined || operation.status !== 'planned') {
      throw new PluginError(ERROR_CODES.CONFIRMATION_INVALID, 'The audit record for this plan is unavailable')
    }
    const startedAt = isoNow(this.clock)
    await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'running',
      phase: 'confirm',
      updatedAt: startedAt,
      error: null,
      notes: this._withNotes(record, [
        'Confirmed by an authenticated owner connection.',
        ...(approvedBuilds.length > 0 ? [`Owner approved pending build scripts: ${approvedBuilds.join(', ')}`] : []),
      ]),
    }))
    this._progressStep(progressId, 'install', 'running', 'Starting the Host pluginManager installation')
    this._progressLog(progressId, 'manager', `Installing ${plan.package.name}@${plan.package.version} from ${plan.installSpec}`)
    if (ignoreCompatibility) {
      this._progressLog(progressId, 'manager', 'Compatibility override was requested for this install.')
    }
    if (approvedBuilds.length > 0) {
      this._progressLog(progressId, 'manager', `Owner approved pending build scripts: ${approvedBuilds.join(', ')}`)
    }
    const exemptionKey = `${plan.package.name}@${plan.package.version}`
    let grantedExemption = false
    if (ignoreCompatibility && typeof this.pluginManager.setVersionExemption === 'function') {
      const existingExemptions = await this._exemptions()
      const list = Array.isArray(existingExemptions[exemptionKey]) ? existingExemptions[exemptionKey] : []
      if (!list.includes(this.runtimeVersion)) {
        try {
          const exemptionResult = await this.pluginManager.setVersionExemption(exemptionKey, this.runtimeVersion, true, true)
          grantedExemption = true
          this._progressLog(progressId, 'manager', `Granted a DSH version exemption for ${exemptionKey} on ${this.runtimeVersion}.`)
          if (exemptionResult?.application === 'restart-required') {
            this._progressLog(progressId, 'manager', 'The Host reported the exemption takes effect after a restart.')
          }
        } catch (exemptionError) {
          this._progressLog(progressId, 'manager', `Could not grant a DSH version exemption: ${exemptionError instanceof Error ? exemptionError.message : String(exemptionError)}`)
        }
      }
    }

    const attempts = [{ spec: plan.installSpec, mirror: plan.mirror ?? null }]
    if (plan.mirror && typeof plan.officialInstallSpec === 'string' && plan.officialInstallSpec !== plan.installSpec) {
      attempts.push({ spec: plan.officialInstallSpec, mirror: null })
    }
    let nativeResult = null
    let thrown = null
    let snapshot = null
    let usedSpec = plan.installSpec
    for (let index = 0; index < attempts.length; index += 1) {
      const attempt = attempts[index]
      if (index > 0) {
        this._progressLog(progressId, 'manager', 'Domestic mirror installation failed; retrying with the official GitHub source.')
        this._progressStep(progressId, 'install', 'running', 'Domestic mirror failed; retrying from official GitHub')
      }
      const outcome = await this._installAttempt(
        attempt.spec,
        {
          expected: { name: plan.package.name, version: plan.package.version },
          ...(typeof plan.registry === 'string' && plan.registry !== '' ? { registry: plan.registry } : {}),
          ...(approvedBuilds.length > 0 ? { approvedBuilds } : {}),
        },
        progressId,
        'Installing',
      )
      nativeResult = outcome.result
      thrown = outcome.thrown
      snapshot = this._nativeSnapshot(nativeResult)
      usedSpec = attempt.spec
      const attemptSuccess = thrown === null && nativeResult !== null && nativeResult.error === undefined
        && (nativeResult.application === 'applied' || nativeResult.application === 'restart-required')
      if (attemptSuccess) break
      const canRetry = attempt.mirror !== null && index < attempts.length - 1 && this._isMirrorRetryableFailure(thrown, nativeResult)
      if (!canRetry) break
      const clean = await this._ensureBundleAbsentForRetry(plan.package.name)
      if (!clean) {
        this._progressLog(progressId, 'manager', 'Could not clear the failed domestic mirror installation; official retry was skipped.')
        break
      }
    }
    if (snapshot.logPath !== null) {
      this.progress.setLogPath(progressId, snapshot.logPath)
      this._progressLog(progressId, 'manager', `Host package manager log: ${snapshot.logPath}`)
    }
    this._progressStep(progressId, 'install', thrown === null && nativeResult !== null && nativeResult.error === undefined ? 'done' : 'failed',
      thrown !== null ? 'Native installer threw an error' : nativeResult?.error?.code ? `Native installer reported ${nativeResult.error.code}` : 'Native installation finished')
    this._progressStep(progressId, 'verify', 'running', 'Checking the installed bundle version and writing the source record')
    let afterBundles = null
    let listError = null
    try {
      afterBundles = await this._listBundles()
    } catch (error) {
      listError = error
    }
    const observed = afterBundles?.find(bundle => bundle.name === plan.package.name && bundle.installed === true)
    const verified = observed !== undefined && observed.version === plan.package.version
    const nativeSuccess = thrown === null && nativeResult !== null && nativeResult.error === undefined
      && (nativeResult.application === 'applied' || nativeResult.application === 'restart-required')

    if (nativeSuccess && verified) {
      const now = isoNow(this.clock)
      let sourceRecord = null
      if (plan.installSource !== 'registry' || (plan.repo !== undefined && plan.repo !== null)) {
        try {
          sourceRecord = this._installSourceRecord(plan, now, usedSpec)
          await this.store.putSource(sourceRecord)
        } catch (error) {
          const original = new PluginError(
            ERROR_CODES.SOURCE_RECORD_FAILED,
            'The plugin was installed but its source record could not be persisted; compensation will remove the unrecorded installation',
            { cause: auditText(error instanceof Error ? error.message : String(error), 500) },
            { cause: error },
          )
          if (nativeResult?.bundle === plan.package.name) {
            await this._compensateInstall(operation, plan, original, snapshot)
          }
          const finishedAt = isoNow(this.clock)
          await this.store.updateOperation(operationId, record => ({
            ...record, status: 'failed', phase: 'confirm', finishedAt, updatedAt: finishedAt, result: snapshot,
            rollback: { status: 'not-needed', error: null },
            error: { code: original.code, message: original.message },
            notes: this._withNotes(record, ['Source ledger write failed before compensation could be safely started.']),
          }))
          this._progressStep(progressId, 'verify', 'failed', original.code)
          this._progressFinish(progressId, 'failed', original, { operationId })
          throw this._attachOperationId(original, operationId)
        }
      }
      const notes = [plan.commit
        ? `Installed ${plan.package.name}@${plan.package.version} at ${plan.commit}.`
        : `Installed ${plan.package.name}@${plan.package.version} from the npm registry.`]
      if (usedSpec !== plan.installSpec) notes.push('The domestic mirror installation failed; the plugin was installed from the official GitHub source.')
      if (nativeResult.application === 'restart-required') notes.push('Native manager saved the installation; it is pending a Host restart before activation.')
      if (Array.isArray(nativeResult.warnings)) {
        for (const warning of nativeResult.warnings.slice(0, 5)) notes.push(`Native warning: ${auditText(warning, 240)}`)
      }
      const finishedAt = isoNow(this.clock)
      const completed = await this.store.updateOperation(operationId, record => ({
        ...record,
        status: 'succeeded',
        phase: 'confirm',
        finishedAt,
        updatedAt: finishedAt,
        result: snapshot,
        rollback: { status: 'not-needed', error: null },
        error: null,
        notes: this._withNotes(record, notes),
      }))
      this._progressStep(progressId, 'verify', 'done', `Verified ${plan.package.name}@${plan.package.version}`)
      this._progressLog(progressId, 'manager', `Installed ${plan.package.name}@${plan.package.version}.`)
      this._progressFinish(progressId, 'succeeded', null, { operationId, packageName: plan.package.name, version: plan.package.version, restartRequired: completed.result?.restartRequired === true })
      return {
        operationId,
        source: sourceRecord,
        bundle: {
          name: observed.name,
          version: observed.version ?? null,
          enabled: observed.enabled === true,
          source: observed.source ?? null,
          nativeUpdateKind: observed.update ?? null,
        },
        application: nativeResult.application,
        changed: nativeResult.changed === true,
        restartRequired: completed.result?.restartRequired === true,
      }
    }

    let failure
    if (thrown !== null) {
      failure = this._nativeExceptionError(thrown)
    } else if (nativeSuccess && !verified) {
      failure = new PluginError(ERROR_CODES.NATIVE_INSTALL_FAILED, 'Native install reported success but the expected installed bundle and version were not observed', {
        expectedVersion: plan.package.version,
        observedVersion: observed?.version ?? null,
        nativeCode: snapshot.nativeCode,
        logPath: snapshot.logPath,
        ...(listError === null ? {} : { verificationError: auditText(listError.message, 300) }),
      })
    } else {
      failure = this._nativeFailureError(nativeResult, snapshot)
    }

    // Only remove a package when this native call reports that it installed the target.
    // A concurrent installer may have won before our call; an already-installed refusal
    // must never remove the other caller's registration.
    if (nativeResult?.bundle === plan.package.name) {
      try {
        await this._compensateInstall(operation, plan, failure, snapshot)
      } catch (compensationError) {
        this._progressStep(progressId, 'verify', 'failed', asPluginError(compensationError).code)
        this._progressFinish(progressId, 'failed', asPluginError(compensationError), { operationId })
        throw compensationError
      }
    }
    if (grantedExemption && typeof this.pluginManager.setVersionExemption === 'function') {
      try {
        await this.pluginManager.setVersionExemption(exemptionKey, this.runtimeVersion, false, false)
        this._progressLog(progressId, 'manager', `Revoked the temporary DSH version exemption for ${exemptionKey} after the failed install.`)
      } catch {
        this._progressLog(progressId, 'manager', `Could not revoke the temporary DSH version exemption for ${exemptionKey}.`)
      }
    }

    const finishedAt = isoNow(this.clock)
    const result = await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'failed',
      phase: 'confirm',
      finishedAt,
      updatedAt: finishedAt,
      result: snapshot,
      rollback: { status: 'not-needed', error: null },
      error: { code: failure.code, message: auditText(failure.message, 2000) },
      notes: this._withNotes(record, [`Native install did not succeed: ${failure.code}. No compensating removal was required from the native result.`]),
    }))
    failure.details = { ...failure.details, operationId, rollbackStatus: result.rollback.status }
    this._progressStep(progressId, 'verify', 'failed', failure.code)
    this._progressFinish(progressId, 'failed', failure, { operationId, rollbackStatus: result.rollback.status })
    throw failure
  }

  // ---------------------------------------------------------------------------
  // Update: native target or managed GitHub source, then one-time confirmation
  // ---------------------------------------------------------------------------


  // ---------------------------------------------------------------------------
  // Self-update: replace this manager from its own GitHub release package
  // ---------------------------------------------------------------------------

  /**
  * Plan a self-update from the manager's own GitHub releases. The newest stable release
  * providing dsh-github-plugin-manager-<version>.tgz wins; a specific tag may be requested.
  * Read-only until confirmed.
  */
  async planSelfUpdate(input = {}) {
    return await this._enqueue(() => this._planSelfUpdate(isPlainObject(input) ? input : {}))
  }

  async _planSelfUpdate(input) {
    const progressId = typeof input.progressId === 'string' && input.progressId !== '' && input.progressId.length <= 200
      ? input.progressId
      : null
    const target = { bundleName: SELF_PACKAGE_NAME, repoUrl: null, commit: null, version: null }
    let operationId = null
    if (progressId !== null) {
      this._progressStart(progressId, 'plan-self-update', 'Self-update preflight', [
        { id: 'check', label: 'Read the installed manager and its releases', weight: 2 },
        { id: 'plan', label: 'Create the self-update plan', weight: 1 },
      ])
    }
    try {
      const bundles = await this._listBundles()
      const self = findSelfBundle(bundles)
      assertSelfRemovable(self)
      const installedVersion = typeof self.version === 'string' ? self.version : null
      if (installedVersion === null || semver.valid(installedVersion) === null) {
        throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, 'The installed manager has no semver version to compare against')
      }
      target.repoUrl = parseSelfUpdateRepoUrl(input.repoUrl).canonicalRepoUrl
      const repo = parseSelfUpdateRepoUrl(input.repoUrl)
      this._progressStep(progressId, 'check', 'running', 'Reading GitHub releases of the manager repository')
      this._progressLog(progressId, 'manager', `Checking self-update releases at ${repo.canonicalRepoUrl}`)
      let release = null
      if (typeof input.tag === 'string' && input.tag !== '') {
        release = await this.github.getReleaseByTag(repo, input.tag)
      } else {
        const releases = await this.github.listReleases(repo)
        release = chooseSelfUpdateRelease(releases, installedVersion, { allowPrerelease: input.allowPrerelease === true })
      }
      if (release === null) {
        throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, 'No newer self-update release is available', {
          installedVersion,
        })
      }
      const candidateVersion = String(release.tag_name ?? '').replace(/^[vV]/, '')
      const asset = selectSelfUpdateAsset(release, candidateVersion)
      if (asset === null) {
        throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, `Release ${release.tag_name} does not provide a ${SELF_PACKAGE_NAME}-${candidateVersion}.tgz package asset`, {
          tag: release.tag_name,
        })
      }
      if (semver.valid(candidateVersion) === null) {
        throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, 'The release tag does not carry a semver version', { tag: release.tag_name })
      }
      this._progressStep(progressId, 'check', 'done', `${SELF_PACKAGE_NAME}@${candidateVersion} (${release.tag_name})`)
      this._progressStep(progressId, 'plan', 'running', 'Creating the one-time confirmation')
      const officialInstallSpec = asset.browser_download_url
      const selected = await this._selectDownloadSource(officialInstallSpec, {
        owner: repo.owner,
        repo: repo.repo,
        tag: release.tag_name,
        file: asset.name,
      }, progressId)
      const warnings = []
      warnings.push('Confirming removes the currently installed manager and installs the release package; if the installation fails, the previous version is reinstalled best-effort.')
      warnings.push('After a self-update, restart DeepSeek Harness so the new version is loaded.')
      const now = isoNow(this.clock)
      operationId = randomUUID()
      const planDigest = digest({
        kind: 'self-update',
        installedVersion,
        toVersion: candidateVersion,
        tag: release.tag_name,
        asset: asset.name,
        installSpec: selected.url,
      })
      const stateDigest = this._stateDigest(bundles, SELF_PACKAGE_NAME)
      const operation = {
        ...this._baseOperation('update', target, null, ''),
        id: operationId,
        stateDigest,
        planDigest,
        notes: ['Self-update plan: the release package replaces the currently installed manager.'],
      }
      await this.store.putOperation(operation)
      const plan = {
        schemaVersion: 1,
        bundleName: SELF_PACKAGE_NAME,
        updateKind: 'self',
        fromVersion: installedVersion,
        toVersion: candidateVersion,
        installedSource: typeof self.source === 'string' ? self.source : null,
        tag: release.tag_name,
        releasePackage: { tag: release.tag_name, assetName: asset.name },
        repo: { owner: repo.owner, repo: repo.repo, canonicalRepoUrl: repo.canonicalRepoUrl },
        installSpec: selected.url,
        officialInstallSpec,
        mirror: this._mirrorSummary(selected.mirror),
        pendingBuilds: [],
        package: { name: SELF_PACKAGE_NAME, version: candidateVersion, metadata: { name: SELF_PACKAGE_NAME, version: candidateVersion, description: null, author: null, repository: repo.canonicalRepoUrl, homepage: null } },
        patches: [],
        compatibility: { status: 'compatible' },
        ignoreCompatibility: false,
        scriptRisks: [],
        riskList: [],
        warnings,
        createdAt: now,
      }
      const confirmation = this._issueToken('self-update', operationId, { plan }, stateDigest, planDigest)
      this._progressStep(progressId, 'plan', 'done', 'Confirmation token issued')
      this._progressLog(progressId, 'manager', `Self-update plan ready: ${installedVersion} -> ${candidateVersion}.`)
      this._progressFinish(progressId, 'succeeded', null, { operationId, bundleName: SELF_PACKAGE_NAME, toVersion: candidateVersion })
      return { plan, ...confirmation }
    } catch (error) {
      const failure = asPluginError(error)
      if (operationId !== null) {
        const existing = this.store.getOperation(operationId)
        if (existing?.status === 'planned') {
          const now = isoNow(this.clock)
          await this.store.updateOperation(operationId, current => ({
            ...current,
            status: 'failed',
            updatedAt: now,
            finishedAt: now,
            error: { code: failure.code, message: auditText(failure.message, 2000) },
          })).catch(() => {})
        }
      } else {
        const record = await this._recordFailedPlan('update', target, null, '', failure)
        operationId = record?.id ?? null
      }
      this._progressFinish(progressId, 'failed', failure)
      throw this._attachOperationId(failure, operationId)
    }
  }

  confirmSelfUpdate(token, options = {}) {
    return this._enqueue(() => this._confirmSelfUpdate(token, isPlainObject(options) ? options : {}))
  }

  async _confirmSelfUpdate(token, options = {}) {
    const progressId = typeof options.progressId === 'string' && options.progressId !== '' && options.progressId.length <= 200
      ? options.progressId
      : null
    if (progressId !== null) {
      this._progressStart(progressId, 'confirm-self-update', 'Self-update', [
        { id: 'claim', label: 'Validate the confirmation token', weight: 1 },
        { id: 'remove', label: 'Remove the currently installed manager', weight: 2 },
        { id: 'install', label: 'Install the release package', weight: 4 },
        { id: 'verify', label: 'Verify the new version', weight: 2 },
      ])
    }
    let claimed
    try {
      claimed = await this._claimToken(token, 'self-update')
    } catch (error) {
      this._progressFinish(progressId, 'failed', asPluginError(error))
      throw error
    }
    const { operationId } = claimed.record
    const { plan } = claimed.record.payload
    const bundlesNow = await this._listBundles()
    const self = findSelfBundle(bundlesNow)
    if (self === undefined || self === null || self.version !== plan.fromVersion) {
      const failure = new PluginError(ERROR_CODES.CONFIRMATION_STATE_CHANGED, 'The installed manager changed after this plan was created')
      this._progressFinish(progressId, 'failed', failure)
      throw failure
    }
    const startedAt = isoNow(this.clock)
    await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'running',
      phase: 'confirm',
      updatedAt: startedAt,
      error: null,
      notes: this._withNotes(record, ['Self-update confirmed by an authenticated owner connection.']),
    }))
    const previousSource = typeof self.source === 'string' && self.source !== '' ? self.source : plan.installedSource
    const previousEnabled = self.enabled === true
    let removal = null
    let removalThrown = null
    this._progressStep(progressId, 'remove', 'running', `Removing ${SELF_PACKAGE_NAME}@${plan.fromVersion}`)
    try {
      removal = await this.pluginManager.removeBundle(SELF_PACKAGE_NAME)
    } catch (error) {
      removalThrown = error
    }
    if (removal?.packageResult?.logPath) {
      this.progress.setLogPath(progressId, removal.packageResult.logPath)
    }
    if (removalThrown !== null || removal === null || removal.application === 'failed' || removal.application === 'cancelled') {
      const failure = removalThrown !== null
        ? this._nativeUpdateExceptionError(removalThrown)
        : removal === null
          ? new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'DSH pluginManager returned no remove result')
          : this._nativeUpdateFailureError(removal, this._nativeSnapshot(removal))
      return await this._finishSelfUpdateFailure(operationId, plan, failure, this._nativeSnapshot(removal), { status: 'not-needed', error: null }, ['Could not remove the installed manager; nothing was changed.'], progressId)
    }
    this._progressStep(progressId, 'remove', 'done', `Removed ${SELF_PACKAGE_NAME}@${plan.fromVersion}`)
    let installResult = null
    let installThrown = null
    let snapshot = null
    let usedSpec = plan.installSpec
    const attempts = [{ spec: plan.installSpec, mirror: plan.mirror ?? null }]
    if (plan.mirror && typeof plan.officialInstallSpec === 'string' && plan.officialInstallSpec !== plan.installSpec) {
      attempts.push({ spec: plan.officialInstallSpec, mirror: null })
    }
    for (let index = 0; index < attempts.length; index += 1) {
      const attempt = attempts[index]
      if (index > 0) {
        this._progressLog(progressId, 'manager', 'Domestic mirror installation failed; retrying with the official GitHub source.')
      }
      const outcome = await this._installAttempt(
        attempt.spec,
        {
          enabled: previousEnabled,
          expected: { name: SELF_PACKAGE_NAME, version: plan.toVersion },
        },
        progressId,
        `Installing ${SELF_PACKAGE_NAME}@${plan.toVersion}`,
      )
      installResult = outcome.result
      installThrown = outcome.thrown
      snapshot = this._nativeSnapshot(installResult)
      usedSpec = attempt.spec
      const applied = installThrown === null && installResult !== null && installResult.error === undefined
        && (installResult.application === 'applied' || installResult.application === 'restart-required')
      if (applied) break
      const canRetry = attempt.mirror !== null && index < attempts.length - 1 && this._isMirrorRetryableFailure(installThrown, installResult)
      if (!canRetry) break
      const clean = await this._ensureBundleAbsentForRetry(SELF_PACKAGE_NAME)
      if (!clean) break
    }
    if (snapshot.logPath !== null) this.progress.setLogPath(progressId, snapshot.logPath)
    const applied = installThrown === null && installResult !== null && installResult.error === undefined
      && (installResult.application === 'applied' || installResult.application === 'restart-required')
    this._progressStep(progressId, 'install', applied ? 'done' : 'failed',
      installThrown !== null ? 'Native installer threw an error' : installResult?.error?.code ? `Native installer reported ${installResult.error.code}` : 'Release package installed')
    this._progressStep(progressId, 'verify', 'running', 'Checking the installed manager version')
    let afterBundles = null
    try {
      afterBundles = await this._listBundles()
    } catch {
      afterBundles = null
    }
    const observed = afterBundles?.find(bundle => bundle.name === SELF_PACKAGE_NAME && bundle.installed === true)
    const verified = observed !== undefined && observed.version === plan.toVersion
    if (applied && verified) {
      const finishedAt = isoNow(this.clock)
      await this.store.updateOperation(operationId, record => ({
        ...record,
        status: 'succeeded',
        phase: 'confirm',
        finishedAt,
        updatedAt: finishedAt,
        result: snapshot,
        rollback: { status: 'not-needed', error: null },
        error: null,
        notes: this._withNotes(record, [
          `Self-updated ${SELF_PACKAGE_NAME} from ${plan.fromVersion} to ${plan.toVersion}.`,
          'Restart DeepSeek Harness to load the new version.',
        ]),
      }))
      this._progressStep(progressId, 'verify', 'done', `Verified ${SELF_PACKAGE_NAME}@${plan.toVersion}`)
      this._progressFinish(progressId, 'succeeded', null, { operationId, bundleName: SELF_PACKAGE_NAME, toVersion: plan.toVersion, restartRequired: true })
      return {
        operationId,
        bundle: {
          name: SELF_PACKAGE_NAME,
          version: observed.version ?? null,
          enabled: observed.enabled === true,
          source: observed.source ?? null,
        },
        update: {
          from: plan.fromVersion,
          to: plan.toVersion,
          step: 'install',
          application: installResult.application,
          changed: installResult.changed === true,
          restartRequired: installResult.application === 'restart-required',
        },
      }
    }
    const failure = installThrown !== null
      ? this._nativeUpdateExceptionError(installThrown)
      : installResult === null
        ? new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'DSH pluginManager returned no installation result')
        : applied && !verified
          ? new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'The release package installed, but the expected version was not observed', { expectedVersion: plan.toVersion, observedVersion: observed?.version ?? null })
          : this._nativeUpdateFailureError(installResult, snapshot)
    const rollback = previousSource !== null && /^https?:\/\//i.test(previousSource)
      ? { status: 'pending', error: null }
      : { status: 'not-needed', error: null }
    let restored = null
    if (rollback.status === 'pending') {
      this._progressLog(progressId, 'manager', `Attempting best-effort rollback to the previous package: ${previousSource}`)
      try {
        restored = await this.pluginManager.installBundle(previousSource, { enabled: previousEnabled, expected: { name: SELF_PACKAGE_NAME, version: plan.fromVersion } })
        rollback.status = restored?.application === 'applied' || restored?.application === 'restart-required' ? 'succeeded' : 'failed'
      } catch (rollbackError) {
        rollback.status = 'failed'
        rollback.error = auditText(rollbackError instanceof Error ? rollbackError.message : String(rollbackError), 500)
      }
    }
    return await this._finishSelfUpdateFailure(operationId, plan, failure, snapshot, rollback, [
      applied && !verified
        ? 'The release package installed, but verification failed; check the installed version manually.'
        : 'The release package installation failed.',
      rollback.status === 'succeeded' ? `Rolled back to the previous version ${plan.fromVersion}.` : null,
      rollback.status === 'failed' ? 'Automatic rollback did not complete; inspect the profile before retrying.' : null,
    ].filter(Boolean), progressId)
  }

  async _finishSelfUpdateFailure(operationId, plan, failure, snapshot, rollback, notes, progressId = null) {
    const now = isoNow(this.clock)
    await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'failed',
      phase: 'confirm',
      finishedAt: now,
      updatedAt: now,
      result: snapshot,
      rollback,
      error: { code: failure.code, message: auditText(failure.message, 2000) },
      notes: this._withNotes(record, notes),
    }))
    this._progressFinish(progressId, 'failed', failure, { operationId })
    failure.details = { ...failure.details, operationId }
    throw failure
  }
  async _updatableBundle(bundleName) {
    const bundles = await this._listBundles()
    const installed = bundles.find(bundle => bundle.name === bundleName && bundle.installed === true && bundle.availability === 'profile')
    if (installed === undefined) {
      throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, `Bundle is not an installed plugin in this Profile: ${bundleName}`)
    }
    if (installed.official === true || installed.readOnlyReason !== undefined || installed.removable === false || bundleName === SELF_NAME) {
      const reason = installed.official === true
        ? 'official'
        : bundleName === SELF_NAME
          ? 'self'
          : installed.readOnlyReason ?? 'not-removable'
      throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, `DSH does not allow this manager to update ${bundleName} (${reason})`, {
        bundleName,
        reason,
        readOnlyReason: installed.readOnlyReason ?? null,
        removable: installed.removable !== false,
      })
    }
    const updateKind = nativeUpdateKind(installed)
    return { bundles, installed, updateKind }
  }

  _manifestGitHubRepository(installed) {
    const manifest = readInstalledManifestSync(this.profile.dir, installed.name)
    if (manifest === null) return null
    const metadata = metadataOf(manifest)
    return githubRepositoryFromMetadata(metadata.repository, metadata.homepage)
  }

  _releasePackageAsset(release, packageName, version) {
    const assets = Array.isArray(release?.assets) ? release.assets : []
    const tarballs = assets.filter(asset =>
      asset !== null && asset.state === 'uploaded'
      && typeof asset.name === 'string'
      && typeof asset.browser_download_url === 'string'
      && /\.(?:tgz|tar\.gz)$/i.test(asset.name))
    if (tarballs.length === 0) return null
    const baseName = packageName.includes('/') ? packageName.slice(packageName.lastIndexOf('/') + 1) : packageName
    const expected = [`${baseName}-${version}.tgz`, `${baseName}-${version}.tar.gz`].map(name => name.toLowerCase())
    const exact = tarballs.find(asset => expected.includes(asset.name.toLowerCase()))
    if (exact !== undefined) return exact
    const matching = tarballs.filter(asset => {
      const name = asset.name.toLowerCase()
      return name.includes(baseName.toLowerCase()) && name.includes(version.toLowerCase())
    })
    return matching.length === 1 ? matching[0] : null
  }

  _rollbackInfoFor(installed) {
    const updateKind = nativeUpdateKind(installed)
    if (updateKind === 'registry') {
      return { source: `${installed.name}@${installed.version}`, exact: true }
    }
    if (typeof installed.source !== 'string' || installed.source.trim() === '') return null
    return { source: installed.source, exact: updateKind === 'git' }
  }

  _updateSourceCandidates(installed, updateKind) {
    const candidates = []
    const seen = new Set()
    const mirrors = this.store.listMirrors()
    const officialSource = isOfficialGitHubSource(installed.source)
    const add = candidate => {
      const key = candidate.kind === 'registry'
        ? 'registry'
        : candidate.kind === 'native-git'
          ? `native-git|${candidate.sourcePin.repo.canonicalRepoUrl.toLowerCase()}|${candidate.sourcePin.subdirectory}`
          : `github|${candidate.repo.canonicalRepoUrl.toLowerCase()}|${candidate.subdirectory}`
      if (seen.has(key)) return
      seen.add(key)
      candidates.push(candidate)
    }
    const record = this.store.getSource(installed.name)
    const nativePin = parseGitHubSourcePin(installed.source, mirrors)
    if (record !== undefined && record !== null) {
      const repo = parseGitHubRepositoryUrl(record.canonicalRepoUrl)
      const subdirectory = typeof record.subdirectory === 'string' ? record.subdirectory : ''
      const sameNative = (
        updateKind === 'git'
        && officialSource
        && nativePin !== null
        && repo.owner.toLowerCase() === nativePin.repo.owner.toLowerCase()
        && repo.repo.toLowerCase() === nativePin.repo.repo.toLowerCase()
        && subdirectory === nativePin.subdirectory
      )
      if (sameNative) add({ kind: 'native-git', sourcePin: nativePin })
      else add({ kind: 'github', repo, subdirectory, origin: 'record' })
    }
    if (updateKind === 'registry') add({ kind: 'registry' })
    if (updateKind === 'git' && nativePin !== null && officialSource) add({ kind: 'native-git', sourcePin: nativePin })
    if (updateKind !== 'git' || nativePin === null || !officialSource) {
      const nativeGithub = nativePin === null ? parseGitHubFromSource(installed.source, mirrors) : null
      if (nativePin !== null) {
        add({ kind: 'github', repo: nativePin.repo, subdirectory: nativePin.subdirectory, origin: 'native-source' })
      } else if (nativeGithub !== null) {
        add({ kind: 'github', repo: nativeGithub, subdirectory: '', origin: 'native-source' })
      }
    }
    const metadataRepo = this._manifestGitHubRepository(installed)
    if (metadataRepo !== null) add({ kind: 'github', repo: metadataRepo, subdirectory: '', origin: 'manifest' })
    if (candidates.length > 0) return candidates
    throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, 'No GitHub source is known for this plugin; use Change GitHub source first', {
      bundleName: installed.name,
    })
  }

  /**
   * Resolve the target commit for a GitHub-source update.
   * @param {{ repo: import('./url.js').GitHubRepository, subdirectory: string }} selection
   * @param {{ installSource?: 'release'|'source', version?: string, ignoreCompatibility?: boolean, progressId?: string | null }} options
   */
  async _planGitHubUpdate(installed, selection, targetKind, options = {}) {
    let installSource = options.installSource === 'source' ? 'source' : 'release'
    const ignoreCompatibility = options.ignoreCompatibility === true
    const progressId = typeof options.progressId === 'string' && options.progressId !== '' ? options.progressId : null
    const requestedVersion = typeof options.version === 'string' && options.version !== '' ? options.version : undefined
    const repoInfo = await this.github.getRepository(selection.repo)
    let release = null
    const explicitSelector = options.refKind !== undefined || options.ref !== undefined
    let commit
    let selector
    if (explicitSelector) {
      const resolved = await resolveSelector(this.github, selection.repo, repoInfo, { refKind: options.refKind, ref: options.ref })
      selector = resolved.selector
      commit = resolved.commit
      if (selector.kind === 'release') {
        try {
          release = selector.value === null
            ? await this.github.getLatestRelease(selection.repo)
            : await this.github.getReleaseByTag(selection.repo, selector.value)
        } catch (error) {
          if (!(error instanceof PluginError) || error.code !== ERROR_CODES.RELEASE_NOT_FOUND) throw error
          release = null
        }
      } else {
        installSource = 'source'
      }
    } else if (installSource === 'release') {
      try {
        if (requestedVersion !== undefined && typeof this.github.getReleaseByTag === 'function') {
          release = await this.github.getReleaseByTag(selection.repo, requestedVersion)
        } else {
          release = await this.github.getLatestRelease(selection.repo)
        }
      } catch (error) {
        if (!(error instanceof PluginError) || error.code !== ERROR_CODES.RELEASE_NOT_FOUND) throw error
        if (requestedVersion !== undefined) throw error
      }
    } else if (requestedVersion !== undefined) {
      release = { tag_name: requestedVersion }
    }
    if (!explicitSelector && installSource === 'source') {
      if (requestedVersion !== undefined) {
        commit = await this.github.resolveCommit(selection.repo, requestedVersion)
        selector = { kind: 'tag', value: requestedVersion }
      } else {
        commit = await this.github.resolveCommit(selection.repo, repoInfo.defaultBranch)
        selector = { kind: 'branch', value: repoInfo.defaultBranch }
      }
    } else if (!explicitSelector && release !== null) {
      commit = await this.github.resolveCommit(selection.repo, release.tag_name)
      selector = { kind: 'release', value: release.tag_name }
    } else if (!explicitSelector) {
      commit = await this.github.resolveCommit(selection.repo, repoInfo.defaultBranch)
      selector = { kind: 'branch', value: repoInfo.defaultBranch }
    }
    const exemptions = await this._exemptions()
    const preflight = await this._preflightGitHub({
      github: this.github,
      repo: selection.repo,
      commit,
      subdirectory: selection.subdirectory,
      profile: this.profile,
      runtimeVersion: this.runtimeVersion,
      exemptions,
      platform: this.platform,
      ignoreCompatibility,
    })
    const unscopedTail = name => {
      const at = typeof name === 'string' ? name.indexOf('/') : -1
      return at > 0 ? name.slice(at + 1) : name
    }
    const sameTail = unscopedTail(preflight.package.name).toLowerCase() === unscopedTail(installed.name).toLowerCase()
    if (preflight.package.name !== installed.name && !sameTail) {
      throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, 'The update candidate declares a different package name', {
        installedName: installed.name, candidateName: preflight.package.name, commit,
      })
    }
    const toBundleName = preflight.package.name
    if (semver.valid(preflight.package.version) === null) {
      throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, 'No newer package version is available at the GitHub source', {
        installedVersion: installed.version, candidateVersion: preflight.package.version, commit,
      })
    }
    const releaseAsset = installSource !== 'release' || release === null
      ? null
      : this._releasePackageAsset(release, installed.name, preflight.package.version)
    const officialInstallSpec = releaseAsset === null
      ? pinnedInstallSpec(selection.repo, commit, selection.subdirectory)
      : releaseAsset.browser_download_url
    let installSpec = officialInstallSpec
    let mirror = null
    if (releaseAsset !== null) {
      const selected = await this._selectDownloadSource(officialInstallSpec, {
        owner: selection.repo.owner,
        repo: selection.repo.repo,
        tag: selector.value,
        file: releaseAsset.name,
      }, progressId)
      installSpec = selected.url
      mirror = selected.mirror
    } else {
      const selected = await this._selectGitSource(selection.repo, progressId)
      if (selected.mirror !== null) {
        installSpec = pinnedMirrorInstallSpec(selected.url, commit, selection.subdirectory)
        mirror = selected.mirror
      }
    }
    const allMirrors = this.store.listMirrors()
    const installedSource = typeof installed.source === 'string' ? installed.source.trim() : ''
    const stripGitPlus = value => value.replace(/^git\+/i, '')
    const installedCanonical = installedSource === ''
      ? ''
      : stripGitPlus(canonicalizeMirroredUrl(installedSource, allMirrors) ?? installedSource)
    const sameTarget = installedSource !== ''
      && (installedSource === installSpec || installedCanonical === stripGitPlus(officialInstallSpec))
    if (installSource === 'release' && release !== null) {
      if (requestedVersion === undefined && sameTarget && preflight.package.version === installed.version) {
        throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, 'The installed plugin already uses the latest GitHub release', {
          installedVersion: installed.version, candidateVersion: preflight.package.version, commit,
        })
      }
      if (requestedVersion !== undefined && sameTarget && preflight.package.version === installed.version) {
        throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, 'The installed plugin already uses this GitHub release', {
          installedVersion: installed.version, candidateVersion: preflight.package.version, commit,
        })
      }
    } else if (!explicitSelector && requestedVersion === undefined && !semver.gt(preflight.package.version, installed.version)) {
      throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, 'No newer package version is available at the GitHub source', {
        installedVersion: installed.version, candidateVersion: preflight.package.version, commit,
      })
      }
    const planKind = (installSource === 'release' && release !== null) || targetKind !== 'git' || mirror !== null
      ? 'github'
      : 'git'
    const installCandidateSpec = planKind === 'git'
      ? pinnedInstallSpec(selection.repo, commit, selection.subdirectory)
      : installSpec
    const predictedPendingBuilds = await this._predictPendingBuilds([
      {
        manifest: {
          name: preflight.package.name,
          scripts: Object.fromEntries(preflight.scriptRisks.map(script => [script.name, script.command])),
        },
        commit,
      },
    ], installCandidateSpec)
    const recordedPendingBuilds = await this._recordedPendingBuilds()
    const planPendingBuilds = [...new Set([...predictedPendingBuilds, ...recordedPendingBuilds])]
    const warnings = []
    if (preflight.compatibility.status === 'exempted') warnings.push(preflight.compatibility.warning)
    if (preflight.compatibility.status === 'incompatible-ignored') warnings.push(preflight.compatibility.warning)
    warnings.push('Preflight read only the package manifest and patch files; dependencies and lifecycle scripts are resolved when the installer runs.')
    if (releaseAsset !== null) warnings.push(`The GitHub release ${selector.value} provides ${releaseAsset.name}; the release package will be installed instead of repository source.`)
    if (installSource === 'release' && release !== null && requestedVersion === undefined && !semver.gt(preflight.package.version, installed.version)) {
      warnings.push('The latest GitHub release is not newer than the installed version; confirming replaces the current installation with the published release.')
    }
    const rollback = planKind === 'github' ? this._rollbackInfoFor(installed) : null
    if (planKind === 'github') {
      if (rollback === null) {
        throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, 'Installed bundle has no source that could be restored if this update fails', {
          bundleName: installed.name,
        })
      }
      if (!rollback.exact) {
        warnings.push('The installed source is not version-pinned; if this update fails, rollback reinstalls from that source and verifies the restored version.')
      }
      if (selection.origin === 'manifest') {
        warnings.push('The GitHub source was inferred from installed package metadata; use Change GitHub source to confirm or change it.')
      }
      if (selection.origin === 'record') {
        const record = this.store.getSource(installed.name)
        if (record?.verification?.matchedBy === 'name-only' || record?.verification?.versionMatches === false) {
          warnings.push('This saved GitHub source was recorded with name-only evidence; the update target is verified anew from the repository.')
        }
      }
      warnings.push('Confirming this update installs the plugin from the GitHub source above and replaces its previous installation source.')
    }
    if (preflight.package.name !== installed.name) {
      warnings.push(`The installed bundle is named ${installed.name} while the repository declares ${preflight.package.name}; confirming removes the old bundle and installs it under the repository-declared name.`)
    }
    const plan = {
      schemaVersion: 1,
      bundleName: installed.name,
      toBundleName,
      updateKind: planKind,
      fromVersion: installed.version,
      toVersion: preflight.package.version,
      installedSource: installed.source ?? null,
      ...(planKind === 'github' ? { sourceOrigin: selection.origin } : {}),
      repo: {
        owner: selection.repo.owner,
        repo: selection.repo.repo,
        canonicalRepoUrl: selection.repo.canonicalRepoUrl,
        defaultBranch: repoInfo.defaultBranch,
      },
      selector,
      commit,
      subdirectory: selection.subdirectory,
      installSpec,
      officialInstallSpec,
      mirror: this._mirrorSummary(mirror),
      installSource,
      ignoreCompatibility,
      pendingBuilds: planPendingBuilds,
      ...(rollback === null ? {} : { rollbackSource: rollback.source, rollbackExact: rollback.exact }),
      package: preflight.package,
      patches: preflight.patches,
      compatibility: preflight.compatibility,
      scriptRisks: preflight.scriptRisks,
      riskList: preflight.riskList,
      warnings,
      createdAt: isoNow(this.clock),
    }
    return { plan, repoInfo, commit, selector }
  }

  async _planUpdateCandidate(installed, candidate, input) {
    if (candidate.kind === 'registry') {
      if (typeof this.pluginManager.listVersions !== 'function') {
        throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, 'This DSH Host cannot list registry versions for updates')
      }
      const ignoreCompatibility = input.ignoreCompatibility === true
      const installSource = input.installSource === 'source' ? 'source' : 'registry'
      let versions
      try {
        versions = await this.pluginManager.listVersions(installed.name)
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, `Could not read available versions: ${auditText(detail, 300)}`)
      }
      if (installSource === 'source') {
        const repo = this._manifestGitHubRepository(installed)
        if (repo === null) {
          throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, 'The installed package metadata names no public GitHub repository for source installation', {
            bundleName: installed.name,
          })
        }
        const built = await this._planGitHubUpdate(installed, { repo, subdirectory: '', origin: 'manifest' }, 'github', {
          installSource: 'source',
          version: input.version,
          ignoreCompatibility,
          progressId: input.progressId,
        })
        return {
          plan: built.plan,
          selector: built.plan.selector ?? null,
          subdirectory: built.plan.subdirectory ?? '',
        }
      }
      const selected = selectRegistryUpdateVersion(versions, installed.version, input.version, ignoreCompatibility)
      if (selected === null) {
        const details = isPlainObject(versions) && versions.status !== 'listed'
          ? { status: versions.status, problem: versions.problem ?? null, reason: versions.reason ?? null }
          : { status: isPlainObject(versions) ? versions.status ?? null : null }
        throw new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, ignoreCompatibility
          ? 'The requested registry version is not available as a bundle'
          : 'No newer stable compatible bundle version is available', {
          installedVersion: installed.version,
          ...(input.version === undefined ? {} : { requestedVersion: input.version }),
          ...details,
        })
      }
      return {
        plan: {
          schemaVersion: 1,
          bundleName: installed.name,
          updateKind: 'registry',
          fromVersion: installed.version,
          toVersion: selected.version,
          installedSource: installed.source ?? null,
          registry: isPlainObject(versions) && typeof versions.registry !== 'undefined' ? versions.registry : null,
          candidate: { version: selected.version, tags: Array.isArray(selected.tags) ? selected.tags.slice(0, 20) : [] },
          ignoreCompatibility,
          warnings: selected.incompatible !== undefined
            ? [`DSH compatibility was explicitly ignored for ${installed.name}@${selected.version}: ${JSON.stringify(selected.incompatible.requirements ?? {})} is not satisfied by DSH ${this.runtimeVersion}.`]
            : [],
          createdAt: isoNow(this.clock),
        },
        selector: null,
        subdirectory: '',
      }
    }
    if (candidate.kind === 'native-git') {
      const built = await this._planGitHubUpdate(installed, {
        repo: candidate.sourcePin.repo,
        subdirectory: candidate.sourcePin.subdirectory,
        origin: 'native-source',
      }, 'git', {
        installSource: input.installSource === 'source' ? 'source' : 'release',
        version: input.version,
        ignoreCompatibility: input.ignoreCompatibility === true,
        progressId: input.progressId,
      })
      return {
        plan: built.plan,
        selector: built.plan.selector ?? null,
        subdirectory: built.plan.subdirectory ?? '',
      }
    }
    const built = await this._planGitHubUpdate(installed, candidate, 'github', {
      installSource: input.installSource === 'source' ? 'source' : 'release',
      version: input.version,
      ignoreCompatibility: input.ignoreCompatibility === true,
      progressId: input.progressId,
      ...(candidate.origin === 'explicit' ? { refKind: input.refKind, ref: input.ref } : {}),
    })
    return {
      plan: built.plan,
      selector: built.plan.selector ?? null,
      subdirectory: built.plan.subdirectory ?? '',
    }
  }

  _nativeUpdateExceptionError(error) {
    const message = error instanceof Error ? error.message : String(error)
    const nativeCode = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : null
    if (/\b(?:EACCES|EPERM)\b|permission denied/i.test(message)) {
      return new PluginError(ERROR_CODES.PERMISSION_DENIED, 'The Host process could not write the Profile due to filesystem permissions', {
        stage: 'native-plugin-manager', nativeCode, diagnostic: auditText(message, 800),
      })
    }
    return new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, `DSH pluginManager threw while updating: ${auditText(message, 500)}`, {
      stage: 'native-plugin-manager', nativeCode, diagnostic: auditText(message, 800),
    })
  }

  _nativeUpdateFailureError(result, snapshot) {
    if (snapshot.pendingBuilds.length > 0) {
      return new PluginError(
        ERROR_CODES.BUILD_APPROVAL_REQUIRED,
        'Update is waiting for explicit build-script approval through the Host; no approval was granted automatically',
        { pendingBuilds: snapshot.pendingBuilds, nativeCode: snapshot.nativeCode, logPath: snapshot.logPath },
      )
    }
    const nativeCode = snapshot.nativeCode
    const diagnostic = result?.error?.diagnostic ?? snapshot.diagnosticTail ?? ''
    if (nativeCode === 'incompatible-version') {
      return new PluginError(ERROR_CODES.INCOMPATIBLE_DSH, 'DSH pluginManager refused the update target as incompatible with this Host', {
        nativeCode, incompatible: result?.error?.incompatible ?? null, logPath: snapshot.logPath,
      })
    }
    if (nativeCode === 'unsupported-platform') {
      return new PluginError(ERROR_CODES.PLATFORM_UNSUPPORTED, 'DSH pluginManager refused the update target for this platform', {
        nativeCode, logPath: snapshot.logPath,
      })
    }
    if (nativeCode === 'not-bundle') {
      return new PluginError(ERROR_CODES.NOT_A_BUNDLE, 'DSH pluginManager refused the update target because it is not a bundle', {
        nativeCode, logPath: snapshot.logPath,
      })
    }
    if (/\b(?:EACCES|EPERM)\b|permission denied/i.test(diagnostic)) {
      return new PluginError(ERROR_CODES.PERMISSION_DENIED, 'The Host process could not write the Profile due to filesystem permissions', {
        stage: 'native-plugin-manager', nativeCode, diagnostic: auditText(diagnostic, 800),
      })
    }
    if (nativeCode === 'invalid-spec') {
      return new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, 'DSH pluginManager refused the update target', {
        nativeCode, diagnostic: auditText(diagnostic, 1000), logPath: snapshot.logPath,
      })
    }
    if (this._isNetworkDiagnostic(diagnostic)) {
      return new PluginError(
        ERROR_CODES.NETWORK_FAILED,
        'Update package download failed because the network connection to the package source was reset or timed out. Check the configured domestic mirrors or retry when the network is stable.',
        {
          stage: 'native-update',
          nativeCode,
          nativeStage: result?.stage ?? null,
          logPath: snapshot.logPath,
          diagnostic: auditText(diagnostic, 1000),
        },
      )
    }
    return new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'DSH pluginManager did not replace the bundle with the requested version', {
      nativeCode,
      nativeStage: result?.stage ?? null,
      logPath: snapshot.logPath,
      diagnostic: auditText(diagnostic, 1000),
    })
  }

  async _updateSourceRecordAfterUpdate(plan, now, installSpecOverride = null) {
    if (plan.updateKind !== 'git' && plan.updateKind !== 'github') return null
    const record = this.store.getSource(plan.bundleName)
    if (record === undefined || record === null) return null
    if (
      typeof record.canonicalRepoUrl !== 'string'
      || record.canonicalRepoUrl.toLowerCase() !== plan.repo.canonicalRepoUrl.toLowerCase()
      || (record.subdirectory ?? '') !== plan.subdirectory
    ) return null
    const selector = plan.selector ?? null
    const renamed = typeof plan.toBundleName === 'string' && plan.toBundleName !== plan.bundleName
    const updated = {
      ...record,
      ...(renamed ? { bundleName: plan.toBundleName, packageName: plan.toBundleName } : {}),
      canonicalRepoUrl: plan.repo.canonicalRepoUrl,
      owner: plan.repo.owner,
      repo: plan.repo.repo,
      subdirectory: plan.subdirectory,
      commit: plan.commit,
      selector,
      tag: selector !== null && (selector.kind === 'tag' || selector.kind === 'release') ? selector.value : null,
      manifestVersion: plan.toVersion,
      installSpec: typeof installSpecOverride === 'string' ? installSpecOverride : plan.installSpec,
      updatedAt: now,
      verifiedAt: now,
      verification: {
        manifestName: plan.package.name,
        manifestVersion: plan.toVersion,
        installedVersion: plan.toVersion,
        versionMatches: true,
        matchedBy: 'name-and-version',
        ref: selector === null ? null : selector.value,
        refKind: selector === null ? null : selector.kind,
      },
      metadata: plan.package.metadata,
    }
    const saved = await this.store.putSource(updated)
    if (renamed) await this.store.deleteSource(plan.bundleName).catch(() => false)
    return saved
  }

  planUpdate(input) {
    return this._enqueue(() => this._planUpdate(input))
  }

  async _planUpdate(input) {
    const target = { bundleName: null, repoUrl: null, commit: null, version: null }
    let selector = null
    let subdirectory = ''
    let operationId = null
    const progressId = isPlainObject(input) && typeof input.progressId === 'string' && input.progressId.length > 0 && input.progressId.length <= 200
      ? input.progressId
      : null
    const ignoreCompatibility = isPlainObject(input) && input.ignoreCompatibility === true
    const installSource = isPlainObject(input) && input.installSource === 'source' ? 'source' : 'release'
    if (progressId !== null) {
      this._progressStart(progressId, 'plan-update', 'Update preflight', [
        { id: 'candidates', label: 'Inspect installed bundle and known sources', weight: 1 },
        { id: 'resolve', label: 'Resolve target version from release, source, or registry', weight: 2 },
        { id: 'preflight', label: 'Verify target manifest and patch files', weight: 2 },
        { id: 'plan', label: 'Create update plan', weight: 1 },
      ])
    }
    try {
      if (!isPlainObject(input)) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Update plan input must be an object')
      if (typeof input.bundleName !== 'string' || input.bundleName === '') throw new PluginError(ERROR_CODES.INVALID_INPUT, 'bundleName is required')
      if (input.version !== undefined && (typeof input.version !== 'string' || input.version === '')) {
        throw new PluginError(ERROR_CODES.INVALID_INPUT, 'version must be a non-empty string when supplied')
      }
      this._progressStep(progressId, 'candidates', 'running', 'Reading the installed bundle and update candidates')
      this._progressLog(progressId, 'manager', `Planning update for ${input.bundleName} (${installSource === 'source' ? 'source' : 'release'}${typeof input.version === 'string' ? ', version ' + input.version : ''}${ignoreCompatibility ? ', compatibility ignored' : ''})`)
      const { bundles, installed, updateKind } = await this._updatableBundle(input.bundleName)
      target.bundleName = installed.name
      if (typeof installed.version !== 'string' || semver.valid(installed.version) === null) {
        throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, 'Installed bundle has no semver version')
      }
      const candidates = this._updateSourceCandidates(installed, updateKind)
      if (typeof input.url === 'string' && input.url.trim() !== '') {
        const repo = parseGitHubRepositoryUrl(input.url)
        const explicitSubdirectory = normalizeSubdirectory(input.subdirectory)
        normalizeSelectorInput({ refKind: input.refKind, ref: input.ref })
        candidates.unshift({ kind: 'github', repo, subdirectory: explicitSubdirectory, origin: 'explicit' })
        target.repoUrl = repo.canonicalRepoUrl
      }
      this._progressStep(progressId, 'candidates', 'done', `${installed.name}@${installed.version} · ${candidates.length} source candidate(s)`)
      this._progressStep(progressId, 'resolve', 'running', 'Resolving the requested target version')
      let plan = null
      let firstUnavailable = null
      for (const candidate of candidates) {
        this._progressLog(progressId, 'manager', `Trying update candidate: ${candidate.kind}${candidate.repo ? ' ' + candidate.repo.canonicalRepoUrl : ''}`)
        try {
          const built = await this._planUpdateCandidate(installed, candidate, input)
          plan = built.plan
          selector = built.selector
          subdirectory = built.subdirectory
          break
        } catch (error) {
          const failure = asPluginError(error)
          if (failure.code !== ERROR_CODES.UPDATE_UNAVAILABLE || input.version !== undefined) throw failure
          if (firstUnavailable === null) firstUnavailable = failure
          this._progressLog(progressId, 'manager', `Candidate unavailable: ${failure.message}`)
        }
      }
      if (plan === null) {
        throw firstUnavailable ?? new PluginError(ERROR_CODES.UPDATE_UNAVAILABLE, 'No newer update target is available')
      }
      this._progressStep(progressId, 'resolve', 'done', `${plan.fromVersion} -> ${plan.toVersion}`)
      this._progressStep(progressId, 'preflight', 'done', `${plan.updateKind} target verified (${plan.compatibility?.status ?? 'compatible'})`)
      this._progressLog(progressId, 'manager', `Selected target ${plan.bundleName}@${plan.toVersion} via ${plan.updateKind}${plan.commit ? ' at ' + plan.commit : ''}`)
      this._progressStep(progressId, 'plan', 'running', 'Creating the one-time confirmation')
      if (plan.repo) {
        target.repoUrl = plan.repo.canonicalRepoUrl
        target.commit = plan.commit
      }
      target.version = plan.toVersion

      const stateDigest = this._stateDigest(bundles, installed.name)
      const planDigest = digest({
        bundleName: plan.bundleName,
        toBundleName: plan.toBundleName ?? null,
        updateKind: plan.updateKind,
        fromVersion: plan.fromVersion,
        toVersion: plan.toVersion,
        commit: plan.commit ?? null,
        selector: plan.selector ?? null,
        subdirectory: plan.subdirectory ?? '',
        installSpec: plan.installSpec ?? null,
        sourceOrigin: plan.sourceOrigin ?? null,
      })
      operationId = randomUUID()
      const notes = plan.updateKind === 'registry'
        ? ['Registry update candidate selected from the live version list.']
        : [
            'Preflight checked the bundle manifest and declared patch files through the GitHub API; no repository code was executed and no dependency probe ran.',
            ...(plan.scriptRisks.length > 0 ? [`Declared lifecycle scripts require separate Host approval: ${plan.scriptRisks.map(item => item.name).join(', ')}`] : []),
            ...(plan.updateKind === 'github'
              ? ['Confirmation replaces the installed bundle with the selected GitHub Git source; rollback reinstalls the previous installation source and verifies the restored version.']
              : []),
            ...(plan.ignoreCompatibility === true ? ['DSH compatibility was explicitly ignored for this update target.'] : []),
          ]
      const operation = {
        ...this._baseOperation('update', target, selector, subdirectory),
        id: operationId,
        stateDigest,
        planDigest,
        notes,
      }
      await this.store.putOperation(operation)
      const confirmation = this._issueToken('update', operationId, { plan }, stateDigest, planDigest)
      this._progressStep(progressId, 'plan', 'done', 'Confirmation token issued')
      this._progressLog(progressId, 'manager', `Update plan ready for ${plan.bundleName}@${plan.toVersion}.`)
      this._progressFinish(progressId, 'succeeded', null, { operationId, bundleName: plan.bundleName, toVersion: plan.toVersion })
      return { plan, ...confirmation }
    } catch (error) {
      const failure = asPluginError(error)
      if (operationId !== null) {
        const existing = this.store.getOperation(operationId)
        if (existing?.status === 'planned') {
          const now = isoNow(this.clock)
          await this.store.updateOperation(operationId, current => ({
            ...current,
            status: 'failed',
            updatedAt: now,
            finishedAt: now,
            error: { code: failure.code, message: auditText(failure.message, 2000) },
          })).catch(() => {})
        }
      } else {
        const record = await this._recordFailedPlan('update', target, selector, subdirectory, failure)
        operationId = record?.id ?? null
      }
      this._progressFinish(progressId, 'failed', failure)
      throw this._attachOperationId(failure, operationId)
    }
  }

  confirmUpdate(token, options = {}) {
    return this._enqueue(() => this._confirmUpdate(token, isPlainObject(options) ? options : {}))
  }

  async _confirmUpdate(token, options = {}) {
    const progressId = typeof options.progressId === 'string' && options.progressId.length > 0 && options.progressId.length <= 200
      ? options.progressId
      : null
    if (progressId !== null) {
      this._progressStart(progressId, 'confirm-update', 'Update plugin', [
        { id: 'claim', label: 'Validate confirmation token and profile state', weight: 1 },
      ])
    }
    let approvedBuilds = []
    try {
      approvedBuilds = this._normalizeApprovedBuilds(options.approvedBuilds)
    } catch (error) {
      this._progressFinish(progressId, 'failed', asPluginError(error))
      throw error
    }
    let claimed
    try {
      claimed = await this._claimToken(token, 'update')
    } catch (error) {
      this._progressFinish(progressId, 'failed', asPluginError(error))
      throw error
    }
    this._progressStep(progressId, 'claim', 'done', 'Confirmation accepted')
    const { operationId } = claimed.record
    const { plan } = claimed.record.payload
    if (progressId !== null) {
      const steps = []
      if (plan.updateKind === 'github') steps.push({ id: 'remove', label: 'Remove the installed bundle', weight: 1 })
      steps.push({ id: 'install', label: 'Install the target version', weight: 3 })
      if (plan.updateKind === 'github') steps.push({ id: 'rollback', label: 'Roll back to the previous version if needed', weight: 1 })
      steps.push({ id: 'verify', label: 'Verify the installed version and update the source record', weight: 1 })
      this.progress.start(progressId, { kind: 'confirm-update', title: `Update ${plan.bundleName} ${plan.fromVersion} -> ${plan.toVersion}`, steps })
    }
    const ignoreCompatibility = plan.ignoreCompatibility === true || options.ignoreCompatibility === true
    const operation = this.store.getOperation(operationId)
    if (operation === undefined || operation.status !== 'planned') {
      throw new PluginError(ERROR_CODES.CONFIRMATION_INVALID, 'The audit record for this update plan is unavailable')
    }
    const startedAt = isoNow(this.clock)
    await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'running',
      phase: 'confirm',
      updatedAt: startedAt,
      error: null,
      notes: this._withNotes(record, [
        'Update confirmed by an authenticated owner connection.',
        ...(approvedBuilds.length > 0 ? [`Owner approved pending build scripts: ${approvedBuilds.join(', ')}`] : []),
      ]),
    }))
    this._progressLog(progressId, 'manager', 'Starting the Host pluginManager update')
    if (plan.updateKind === 'github') {
      this._progressStep(progressId, 'remove', 'running', `Removing ${plan.bundleName}@${plan.fromVersion}`)
    } else {
      this._progressStep(progressId, 'install', 'running', `Updating ${plan.bundleName} to ${plan.toVersion}`)
    }
    this._progressLog(progressId, 'manager', `Updating ${plan.bundleName}: ${plan.fromVersion} -> ${plan.toVersion} via ${plan.updateKind}`)
    if (ignoreCompatibility) {
      this._progressLog(progressId, 'manager', 'Compatibility override was requested for this update.')
    }
    if (approvedBuilds.length > 0) {
      this._progressLog(progressId, 'manager', `Owner approved pending build scripts: ${approvedBuilds.join(', ')}`)
    }
    const exemptionKey = `${plan.bundleName}@${plan.toVersion}`
    let grantedExemption = false
    if (ignoreCompatibility && typeof this.pluginManager.setVersionExemption === 'function') {
      const existingExemptions = await this._exemptions()
      const list = Array.isArray(existingExemptions[exemptionKey]) ? existingExemptions[exemptionKey] : []
      if (!list.includes(this.runtimeVersion)) {
        try {
          const exemptionResult = await this.pluginManager.setVersionExemption(exemptionKey, this.runtimeVersion, true, true)
          grantedExemption = true
          this._progressLog(progressId, 'manager', `Granted a DSH version exemption for ${exemptionKey} on ${this.runtimeVersion}.`)
          if (exemptionResult?.application === 'restart-required') {
            this._progressLog(progressId, 'manager', 'The Host reported the exemption takes effect after a restart.')
          }
        } catch (exemptionError) {
          this._progressLog(progressId, 'manager', `Could not grant a DSH version exemption: ${exemptionError instanceof Error ? exemptionError.message : String(exemptionError)}`)
        }
      }
    }
    if (plan.updateKind === 'github') {
      try {
        const result = await this._confirmGitHubUpdate(operationId, plan, claimed.bundles, progressId, approvedBuilds)
        this._progressFinish(progressId, 'succeeded', null, { operationId, bundleName: plan.bundleName, toVersion: plan.toVersion })
        return result
      } catch (error) {
        const failure = asPluginError(error)
        if (grantedExemption && typeof this.pluginManager.setVersionExemption === 'function') {
          try {
            await this.pluginManager.setVersionExemption(exemptionKey, this.runtimeVersion, false, false)
            this._progressLog(progressId, 'manager', `Revoked the temporary DSH version exemption for ${exemptionKey} after the failed update.`)
          } catch {
            this._progressLog(progressId, 'manager', `Could not revoke the temporary DSH version exemption for ${exemptionKey}.`)
          }
        }
        this._progressFinish(progressId, 'failed', failure, { operationId })
        throw error
      }
    }

    let nativeUpdate = null
    let thrown = null
    const requestId = randomUUID()
    this._bindNativeRequest(requestId, progressId)
    try {
      const nativeOptions = { requestId }
      if (plan.updateKind === 'git') nativeOptions.spec = plan.installSpec
      else nativeOptions.registry = plan.registry ?? null
      if (approvedBuilds.length > 0) nativeOptions.approvedBuilds = approvedBuilds
      nativeUpdate = await this._withStoreSpeed(progressId, () => this.pluginManager.updateBundle(plan.bundleName, plan.toVersion, nativeOptions))
    } catch (error) {
      thrown = error
    } finally {
      this._releaseNativeRequest(requestId)
    }
    const stepResult = nativeUpdate && isPlainObject(nativeUpdate.result) ? nativeUpdate.result : null
    const snapshot = this._nativeSnapshot(stepResult)
    if (snapshot.logPath !== null) {
      this.progress.setLogPath(progressId, snapshot.logPath)
      this._progressLog(progressId, 'manager', `Host package manager log: ${snapshot.logPath}`)
    }
    const nativeStepOk = thrown === null && nativeUpdate !== null && nativeUpdate.step === 'install'
      && (nativeUpdate.result?.application === 'applied' || nativeUpdate.result?.application === 'restart-required')
    this._progressStep(progressId, 'install', nativeStepOk ? 'done' : 'failed',
      thrown !== null ? 'Native updater threw an error' : nativeUpdate?.step ? `Native update step: ${nativeUpdate.step}` : 'Native update finished')
    this._progressStep(progressId, 'verify', 'running', 'Checking the installed version and refreshing the source record')
    let afterBundles = null
    try {
      afterBundles = await this._listBundles()
    } catch (error) {
      afterBundles = null
    }
    const observed = afterBundles?.find(bundle => bundle.name === plan.bundleName && bundle.installed === true)
    const verified = observed !== undefined && observed.version === plan.toVersion
    const targetApplication = stepResult?.application
    const nativeSuccess = thrown === null && nativeUpdate !== null && nativeUpdate.step === 'install'
      && (targetApplication === 'applied' || targetApplication === 'restart-required')

    if (nativeSuccess && verified) {
      const finishedAt = isoNow(this.clock)
      let sourceRecord = null
      let sourceError = null
      try {
        sourceRecord = await this._updateSourceRecordAfterUpdate(plan, finishedAt)
      } catch (error) {
        sourceError = new PluginError(
          ERROR_CODES.SOURCE_RECORD_FAILED,
          'The plugin was updated, but the managed GitHub source record could not be updated',
          { cause: auditText(error instanceof Error ? error.message : String(error), 500) },
          { cause: error },
        )
      }
      const restore = nativeUpdate?.restore && isPlainObject(nativeUpdate.restore)
        ? { application: nativeUpdate.restore.application ?? null }
        : null
      const notes = [
        `Updated ${plan.bundleName} from ${plan.fromVersion} to ${plan.toVersion}.`,
        ...(Array.isArray(stepResult?.warnings) ? stepResult.warnings.slice(0, 5).map(warning => `Native warning: ${auditText(warning, 240)}`) : []),
      ]
      if (restore !== null) notes.push(`Native update result included a restore at ${String(restore.application)}.`)
      if (sourceError !== null) notes.push('The native update succeeded, but the managed GitHub source record update failed.')
      await this.store.updateOperation(operationId, record => ({
        ...record,
        status: sourceError === null ? 'succeeded' : 'needs-attention',
        phase: 'confirm',
        finishedAt,
        updatedAt: finishedAt,
        result: snapshot,
        rollback: { status: 'not-needed', error: null },
        error: sourceError === null ? null : { code: sourceError.code, message: auditText(sourceError.message, 2000) },
        notes: this._withNotes(record, notes),
      }))
      if (sourceError !== null) {
        this._progressStep(progressId, 'verify', 'failed', sourceError.code)
        this._progressFinish(progressId, 'failed', sourceError, { operationId, needsAttention: true })
        throw this._attachOperationId(sourceError, operationId)
      }
      this._progressStep(progressId, 'verify', 'done', `Verified ${plan.bundleName}@${plan.toVersion}`)
      this._progressLog(progressId, 'manager', `Updated ${plan.bundleName} to ${plan.toVersion}.`)
      this._progressFinish(progressId, 'succeeded', null, { operationId, bundleName: plan.bundleName, toVersion: plan.toVersion })
      return {
        operationId,
        source: sourceRecord,
        bundle: {
          name: observed.name,
          version: observed.version ?? null,
          enabled: observed.enabled === true,
          source: observed.source ?? null,
          nativeUpdateKind: observed.update ?? null,
        },
        update: {
          from: nativeUpdate.from ?? plan.fromVersion,
          to: nativeUpdate.to ?? plan.toVersion,
          step: nativeUpdate.step,
          application: targetApplication,
          changed: stepResult?.changed ?? null,
          restartRequired: targetApplication === 'restart-required',
          restored: restore !== null ? { application: restore.application } : null,
        },
      }
    }

    let failure
    if (thrown !== null) {
      failure = this._nativeUpdateExceptionError(thrown)
    } else if (nativeUpdate === null) {
      failure = new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'DSH pluginManager returned no update result')
    } else if (nativeSuccess && !verified) {
      failure = new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'Native update reported success but the expected installed version was not observed', {
        expectedVersion: plan.toVersion,
        observedVersion: observed?.version ?? null,
        nativeCode: snapshot.nativeCode,
        logPath: snapshot.logPath,
      })
    } else {
      failure = this._nativeUpdateFailureError(stepResult, snapshot)
      failure.details = { ...failure.details, updateStep: nativeUpdate.step }
    }
    failure.details = {
      ...failure.details,
      observedVersion: observed?.version ?? null,
    }
    const restoreResult = nativeUpdate?.restore && isPlainObject(nativeUpdate.restore) ? nativeUpdate.restore : null
    if (restoreResult !== null) {
      failure.details = {
        ...failure.details,
        restoreApplication: restoreResult.application ?? null,
        restoreError: restoreResult.error?.code ?? null,
      }
    }
    const finishedAt = isoNow(this.clock)
    const rollback = restoreResult === null
      ? { status: 'not-needed', error: null }
      : {
          status: restoreResult.application === 'applied' || restoreResult.application === 'restart-required' ? 'succeeded' : 'failed',
          error: restoreResult.application === 'applied' || restoreResult.application === 'restart-required'
            ? null
            : {
                code: restoreResult.error?.code ?? 'ROLLBACK_FAILED',
                message: auditText(restoreResult.error?.diagnostic ?? 'Native restore did not complete', 2000),
              },
        }
    await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'failed',
      phase: 'confirm',
      finishedAt,
      updatedAt: finishedAt,
      result: snapshot,
      rollback,
      error: { code: failure.code, message: auditText(failure.message, 2000) },
      notes: this._withNotes(record, [
        `Native update failed: ${failure.code}.`,
        ...(restoreResult === null ? [] : [`The native manager's reinstallation of the installed version reported ${String(restoreResult.application)}.`]),
      ]),
    }))
    failure.details = { ...failure.details, operationId, rollbackStatus: rollback.status }
    if (grantedExemption && typeof this.pluginManager.setVersionExemption === 'function') {
      try {
        await this.pluginManager.setVersionExemption(exemptionKey, this.runtimeVersion, false, false)
        this._progressLog(progressId, 'manager', `Revoked the temporary DSH version exemption for ${exemptionKey} after the failed update.`)
      } catch {
        this._progressLog(progressId, 'manager', `Could not revoke the temporary DSH version exemption for ${exemptionKey}.`)
      }
    }
    this._progressStep(progressId, 'verify', 'failed', failure.code)
    this._progressFinish(progressId, 'failed', failure, { operationId, rollbackStatus: rollback.status })
    throw failure
  }

  async _finishGitHubUpdateFailure(operationId, failure, snapshot, rollback, notes, progressId = null) {
    const finishedAt = isoNow(this.clock)
    const updated = await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'failed',
      phase: rollback.status === 'not-needed' ? 'confirm' : 'rollback',
      finishedAt,
      updatedAt: finishedAt,
      result: snapshot,
      rollback,
      error: { code: failure.code, message: auditText(failure.message, 2000) },
      notes: this._withNotes(record, notes),
    }))
    failure.details = { ...failure.details, operationId, rollbackStatus: updated.rollback.status }
    this._progressLog(progressId, 'manager', `GitHub update failed: ${failure.code} (rollback: ${updated.rollback.status})`)
    throw failure
  }

  async _confirmGitHubUpdate(operationId, plan, bundles, progressId = null, approvedBuilds = []) {
    const name = plan.bundleName
    const targetName = typeof plan.toBundleName === 'string' && plan.toBundleName !== '' ? plan.toBundleName : name
    const installed = bundles.find(bundle => bundle.name === name && bundle.installed === true)
    if (installed === undefined || installed.version !== plan.fromVersion) {
      const failure = new PluginError(ERROR_CODES.CONFIRMATION_STATE_CHANGED, 'Installed bundle changed after this update plan was created')
      return await this._finishGitHubUpdateFailure(operationId, failure, null, { status: 'not-needed', error: null }, [
        'GitHub update did not start because the installed bundle changed.',
      ])
    }
    if (installed.official === true || installed.readOnlyReason !== undefined || installed.removable === false || name === SELF_NAME) {
      const reason = installed.official === true
        ? 'official'
        : name === SELF_NAME
          ? 'self'
          : installed.readOnlyReason ?? 'not-removable'
      const failure = new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, `DSH does not allow this manager to update ${name} (${reason})`, {
        bundleName: name,
        reason,
        readOnlyReason: installed.readOnlyReason ?? null,
        removable: installed.removable !== false,
      })
      return await this._finishGitHubUpdateFailure(operationId, failure, null, { status: 'not-needed', error: null }, [
        'GitHub update did not start because the bundle is not replaceable through this manager.',
      ])
    }
    const previousEnabled = installed.enabled === true
    const rollbackInfo = this._rollbackInfoFor(installed)
    if (rollbackInfo === null) {
      const failure = new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, 'Installed bundle has no source that could be restored if this update fails', { bundleName: name })
      return await this._finishGitHubUpdateFailure(operationId, failure, null, { status: 'not-needed', error: null }, [
        'GitHub update did not start because no rollback source is known.',
      ])
    }

    let removal = null
    let removalThrown = null
    this._progressLog(progressId, 'manager', `Removing installed ${name}@${plan.fromVersion} before installing the target.`)
    this._progressStep(progressId, 'remove', 'running', `Removing ${name}@${plan.fromVersion}`)
    try {
      removal = await this.pluginManager.removeBundle(name)
    } catch (error) {
      removalThrown = error
    }
    if (removal?.packageResult?.logPath) {
      this.progress.setLogPath(progressId, removal.packageResult.logPath)
      this._progressLog(progressId, 'manager', `Host package manager log: ${removal.packageResult.logPath}`)
    }
    if (removalThrown !== null || removal === null || removal.application === 'failed' || removal.application === 'cancelled') {
      const removalSnapshot = this._nativeSnapshot(removal)
      const failure = removalThrown !== null
        ? this._nativeUpdateExceptionError(removalThrown)
        : removal === null
          ? new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'DSH pluginManager returned no remove result')
          : this._nativeUpdateFailureError(removal, removalSnapshot)
      this._progressLog(progressId, 'manager', `Could not remove ${name} before switching its GitHub update source.`)
      this._progressStep(progressId, 'remove', 'failed', 'Removal did not complete')
      return await this._finishGitHubUpdateFailure(operationId, failure, removalSnapshot, { status: 'not-needed', error: null }, [
        `Could not remove ${name} before switching its GitHub update source.`,
      ], progressId)
    }
    this._progressStep(progressId, 'remove', 'done', `Removed ${name}@${plan.fromVersion}`)

    const attempts = [{ spec: plan.installSpec, mirror: plan.mirror ?? null }]
    if (plan.mirror && typeof plan.officialInstallSpec === 'string' && plan.officialInstallSpec !== plan.installSpec) {
      attempts.push({ spec: plan.officialInstallSpec, mirror: null })
    }
    let installResult = null
    let installThrown = null
    let snapshot = null
    let usedSpec = plan.installSpec
    this._progressStep(progressId, 'install', 'running', `Installing ${targetName}@${plan.toVersion}`)
    for (let index = 0; index < attempts.length; index += 1) {
      const attempt = attempts[index]
      if (index > 0) {
        this._progressLog(progressId, 'manager', 'Domestic mirror installation failed; retrying with the official GitHub source.')
        this._progressStep(progressId, 'install', 'running', 'Domestic mirror failed; retrying from official GitHub')
      }
      const outcome = await this._installAttempt(
        attempt.spec,
        {
          enabled: previousEnabled,
          expected: { name: targetName, version: plan.toVersion },
          ...(approvedBuilds.length > 0 ? { approvedBuilds } : {}),
        },
        progressId,
        `Installing ${targetName}@${plan.toVersion}`,
      )
      installResult = outcome.result
      installThrown = outcome.thrown
      snapshot = this._nativeSnapshot(installResult)
      usedSpec = attempt.spec
      const attemptSuccess = installThrown === null && installResult !== null && installResult.error === undefined
        && (installResult.application === 'applied' || installResult.application === 'restart-required')
      if (attemptSuccess) break
      const canRetry = attempt.mirror !== null && index < attempts.length - 1 && this._isMirrorRetryableFailure(installThrown, installResult)
      if (!canRetry) break
      const clean = await this._ensureBundleAbsentForRetry(targetName)
      if (!clean) {
        this._progressLog(progressId, 'manager', 'Could not clear the failed domestic mirror installation; official retry was skipped.')
        break
      }
    }
    if (snapshot.logPath !== null) {
      this.progress.setLogPath(progressId, snapshot.logPath)
      this._progressLog(progressId, 'manager', `Host package manager log: ${snapshot.logPath}`)
    }
    let afterBundles = null
    let listError = null
    try {
      afterBundles = await this._listBundles()
    } catch (error) {
      listError = error
    }
    const observed = afterBundles?.find(bundle => bundle.name === targetName && bundle.installed === true)
    const targetApplied = installResult !== null && installResult.error === undefined
      && (installResult.application === 'applied' || installResult.application === 'restart-required')
    const verified = observed !== undefined && observed.version === plan.toVersion
    this._progressStep(progressId, 'install', installThrown === null && targetApplied ? 'done' : 'failed',
      installThrown !== null ? 'Native installer threw an error' : installResult?.error?.code ? `Native installer reported ${installResult.error.code}` : 'Target installation finished')

    if (installThrown === null && targetApplied && verified) {
      const finishedAt = isoNow(this.clock)
      let sourceRecord = null
      let sourceError = null
      try {
        sourceRecord = await this._updateSourceRecordAfterUpdate(plan, finishedAt, usedSpec)
      } catch (error) {
        sourceError = new PluginError(
          ERROR_CODES.SOURCE_RECORD_FAILED,
          'The plugin was updated, but the GitHub source record could not be updated',
          { cause: auditText(error instanceof Error ? error.message : String(error), 500) },
          { cause: error },
        )
      }
      const notes = [
        `Replaced ${name}@${plan.fromVersion} with ${targetName}@${plan.toVersion} from ${plan.repo.canonicalRepoUrl}@${plan.commit}.`,
        ...(targetName !== name ? [`The bundle name changed from ${name} to ${targetName}; the old scoped bundle was removed.`] : []),
        ...(usedSpec !== plan.installSpec ? ['The domestic mirror installation failed; the plugin was installed from the official GitHub source.'] : []),
        ...(installResult.application === 'restart-required' ? ['Native installer saved the target; the new version needs a Host restart before activation.'] : []),
        ...(Array.isArray(installResult.warnings) ? installResult.warnings.slice(0, 5).map(warning => `Native warning: ${auditText(warning, 240)}`) : []),
      ]
      if (sourceError !== null) notes.push('The bundle replacement succeeded, but the GitHub source record update failed.')
      await this.store.updateOperation(operationId, record => ({
        ...record,
        status: sourceError === null ? 'succeeded' : 'needs-attention',
        phase: 'confirm',
        finishedAt,
        updatedAt: finishedAt,
        result: snapshot,
        rollback: { status: 'not-needed', error: null },
        error: sourceError === null ? null : { code: sourceError.code, message: auditText(sourceError.message, 2000) },
        notes: this._withNotes(record, notes),
      }))
      if (sourceError !== null) {
        this._progressStep(progressId, 'verify', 'failed', sourceError.code)
        throw this._attachOperationId(sourceError, operationId)
      }
      this._progressStep(progressId, 'verify', 'done', `Verified ${targetName}@${plan.toVersion}`)
      this._progressLog(progressId, 'manager', `Replaced ${name}@${plan.fromVersion} with ${targetName}@${plan.toVersion}.`)
      return {
        operationId,
        source: sourceRecord,
        bundle: {
          name: observed.name,
          version: observed.version ?? null,
          enabled: observed.enabled === true,
          source: observed.source ?? null,
          nativeUpdateKind: observed.update ?? nativeUpdateKind(observed),
        },
        update: {
          from: plan.fromVersion,
          to: plan.toVersion,
          step: 'install',
          application: installResult.application,
          changed: installResult.changed === true,
          restartRequired: installResult.application === 'restart-required',
          restored: null,
        },
      }
    }

    let failure
    if (installThrown !== null) {
      failure = this._nativeUpdateExceptionError(installThrown)
    } else if (installResult === null) {
      failure = new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'DSH pluginManager returned no installation result')
    } else if (targetApplied && !verified) {
      failure = new PluginError(ERROR_CODES.NATIVE_UPDATE_FAILED, 'The update installed, but the expected installed version was not observed', {
        expectedVersion: plan.toVersion,
        observedVersion: observed?.version ?? null,
        nativeCode: snapshot.nativeCode,
        logPath: snapshot.logPath,
        ...(listError === null ? {} : { verificationError: auditText(listError.message, 300) }),
      })
    } else {
      failure = this._nativeUpdateFailureError(installResult, snapshot)
    }

    const targetMustBeRemoved = installResult?.bundle === name || observed?.installed === true
      || (afterBundles === null && installResult?.stage === 'enable')
    let cleanupFailure = null
    if (targetMustBeRemoved) {
      try {
        const cleanup = await this.pluginManager.removeBundle(name)
        if (cleanup.application === 'failed' || cleanup.application === 'cancelled') {
          const detail = cleanup.error?.diagnostic ?? cleanup.packageResult?.output ?? 'Removing the update target did not complete'
          cleanupFailure = new PluginError(ERROR_CODES.ROLLBACK_FAILED, 'The update target could not be removed during rollback', {
            stage: cleanup.stage ?? null,
            nativeCode: cleanup.error?.code ?? null,
            diagnostic: auditText(detail, 1000),
          })
        }
      } catch (error) {
        cleanupFailure = new PluginError(ERROR_CODES.ROLLBACK_FAILED, 'The update target could not be removed during rollback', {
          nativeCode: error && typeof error === 'object' && typeof error.code === 'string' ? error.code : null,
          diagnostic: auditText(error instanceof Error ? error.message : String(error), 1000),
        }, { cause: error })
      }
    }

    let rollback = { status: 'succeeded', error: null }
    let finalError = failure
    const notes = [`GitHub source update failed: ${failure.code}.`]
    if (cleanupFailure !== null) {
      rollback = { status: 'failed', error: { code: cleanupFailure.code, message: auditText(cleanupFailure.message, 2000) } }
      finalError = new PluginError(
        ERROR_CODES.ROLLBACK_FAILED,
        'The GitHub source update failed and the installed target could not be removed; inspect the bundle state before retrying',
        {
          originalError: failure.code,
          rollbackCode: cleanupFailure.code,
          rollbackMessage: cleanupFailure.message,
          targetRemoval: cleanupFailure.details?.diagnostic ?? null,
          nativeState: observed === undefined ? null : {
            installed: observed.installed === true,
            enabled: observed.enabled === true,
            version: observed.version ?? null,
          },
        },
      )
      notes.push('Rollback could not remove the target bundle; the previous version was not reinstalled.')
    } else {
      let restoreResult = null
      let restoreThrown = null
      this._progressStep(progressId, 'rollback', 'running', `Restoring ${name}@${plan.fromVersion}`)
      const restoreOptions = {
        enabled: previousEnabled,
        ...(rollbackInfo.exact ? { expected: { name, version: plan.fromVersion } } : {}),
      }
      try {
        restoreResult = await this.pluginManager.installBundle(rollbackInfo.source, restoreOptions)
      } catch (error) {
        restoreThrown = error
      }
      const restoreSnapshot = this._nativeSnapshot(restoreResult)
      let afterRestore = null
      let restoreListError = null
      try {
        afterRestore = await this._listBundles()
      } catch (error) {
        restoreListError = error
      }
      const restoredObserved = afterRestore?.find(bundle => bundle.name === name && bundle.installed === true)
      const restoredVersion = restoredObserved?.version ?? null
      const restoreApplied = restoreThrown === null && restoreResult !== null && restoreResult.error === undefined
        && (restoreResult.application === 'applied' || restoreResult.application === 'restart-required')
      const restored = restoreApplied && restoredObserved !== undefined && restoredVersion === plan.fromVersion
      const restoreApplication = restoreResult?.application ?? null
      if (restored) {
        this._progressStep(progressId, 'rollback', 'done', `Restored ${name}@${plan.fromVersion}`)
        notes.push('Rollback reinstalled the previous package from its saved source.')
        if (restoreApplication === 'restart-required') {
          notes.push('The reinstalled previous version needs a Host restart before it becomes active.')
        }
        failure.details = {
          ...failure.details,
          rollbackExact: rollbackInfo.exact,
          restoreApplication,
          restoredVersion,
          ...(restoreApplication === 'restart-required' ? { rollbackRestartRequired: true } : {}),
        }
      } else {
        this._progressStep(progressId, 'rollback', 'failed', 'Rollback did not restore the previous version')
        let rollbackFailure
        if (restoreThrown !== null) {
          rollbackFailure = this._nativeUpdateExceptionError(restoreThrown)
        } else if (restoreResult === null) {
          rollbackFailure = new PluginError(ERROR_CODES.ROLLBACK_FAILED, 'DSH pluginManager returned no rollback installation result')
        } else if (!restoreApplied) {
          rollbackFailure = this._nativeUpdateFailureError(restoreResult, restoreSnapshot)
        } else if (restoredObserved === undefined) {
          rollbackFailure = new PluginError(ERROR_CODES.ROLLBACK_FAILED, 'The previous package was not observed after rollback', {
            expectedVersion: plan.fromVersion,
            ...(restoreListError === null ? {} : { verificationError: auditText(restoreListError.message, 500) }),
          })
        } else {
          rollbackFailure = new PluginError(ERROR_CODES.ROLLBACK_FAILED, 'Rollback installed a different version than the previously installed version', {
            expectedVersion: plan.fromVersion,
            restoredVersion,
          })
        }
        rollback = { status: 'failed', error: { code: rollbackFailure.code, message: auditText(rollbackFailure.message, 2000) } }
        finalError = new PluginError(
          ERROR_CODES.ROLLBACK_FAILED,
          'The GitHub source update failed and restoring the previous installed version did not complete; inspect the bundle state before retrying',
          {
            originalError: failure.code,
            rollbackCode: rollbackFailure.code,
            rollbackMessage: rollbackFailure.message,
            restoreApplication,
            restoredVersion,
            expectedVersion: plan.fromVersion,
            rollbackExact: rollbackInfo.exact,
            ...(restoreListError === null ? {} : { restoreVerificationError: auditText(restoreListError.message, 500) }),
            nativeState: restoredObserved === undefined ? null : {
              installed: restoredObserved.installed === true,
              enabled: restoredObserved.enabled === true,
              version: restoredObserved.version ?? null,
            },
          },
        )
        notes.push('Rollback did not verify the previously installed version.')
      }
    }
    return await this._finishGitHubUpdateFailure(operationId, finalError, snapshot, rollback, notes, progressId)
  }

  // ---------------------------------------------------------------------------
  // Backfill: ledger-only source recording after candidate verification
  // ---------------------------------------------------------------------------

  planBackfill(input) {
    return this._enqueue(() => this._planBackfill(input))
  }

  async _planBackfill(input) {
    const target = { bundleName: null, repoUrl: null, commit: null, version: null }
    let selector = null
    let subdirectory = ''
    let operationId = null
    try {
      if (!isPlainObject(input)) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Backfill plan input must be an object')
      if (typeof input.bundleName !== 'string' || input.bundleName === '') throw new PluginError(ERROR_CODES.INVALID_INPUT, 'bundleName is required')
      if (input.subdirectory !== undefined && input.subdirectory !== '') {
        if (typeof input.subdirectory !== 'string') {
          throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'subdirectory must be a string when supplied')
        }
        subdirectory = normalizeSubdirectory(input.subdirectory)
      }
      target.bundleName = input.bundleName
      const bundles = await this._listBundles()
      const installed = bundles.find(bundle => bundle.name === input.bundleName && bundle.installed === true && bundle.availability === 'profile')
      if (installed === undefined) {
        throw new PluginError(ERROR_CODES.BACKFILL_TARGET_NOT_INSTALLED, `Bundle is not installed in this Profile: ${input.bundleName}`)
      }
      target.version = installed.version ?? null
      if (installed.official === true || input.bundleName === SELF_NAME) {
        throw new PluginError(ERROR_CODES.BACKFILL_NOT_ELIGIBLE, 'Official, installation-owned, and this manager\'s own bundles are not backfill candidates')
      }
      const installedManifest = readInstalledManifestSync(this.profile.dir, input.bundleName)
      if (installedManifest === null) {
        throw new PluginError(ERROR_CODES.BACKFILL_NOT_ELIGIBLE, 'The installed bundle manifest cannot be read from node_modules')
      }
      const metadata = metadataOf(installedManifest)
      const installedVersion = String(installed.version ?? installedManifest.version ?? '')
      if (installedVersion === '') throw new PluginError(ERROR_CODES.INVALID_MANIFEST, 'Installed bundle has no version')

      const repo = parseGitHubRepositoryUrl(input.url)
      target.repoUrl = repo.canonicalRepoUrl
      const repoInfo = await this.github.getRepository(repo)
      const resolved = await resolveSelector(this.github, repo, repoInfo, { refKind: input.refKind, ref: input.ref })
      selector = resolved.selector
      const commit = resolved.commit
      target.commit = commit
      const candidate = await this._preflightBackfill({
        github: this.github,
        commands: this.commands,
        repo,
        commit,
        subdirectory,
        profile: this.profile,
        runtimeVersion: this.runtimeVersion,
        platform: this.platform,
      })
      if (candidate.package.name !== installedManifest.name) {
        throw new PluginError(ERROR_CODES.BACKFILL_MISMATCH, 'Candidate repository package name does not match the installed plugin', {
          installedName: installedManifest.name,
          candidateName: candidate.package.name,
          commit,
        })
      }
      const candidateVersion = candidate.package.version
      const versionMatches = candidateVersion === installedVersion
      if (!versionMatches && input.allowVersionMismatch !== true) {
        throw new PluginError(
          ERROR_CODES.BACKFILL_MISMATCH,
          `Candidate default branch declares version ${candidateVersion}, while the installed plugin is ${installedVersion}; retry only with allowVersionMismatch=true to record name-only evidence`,
          {
            reason: 'version-mismatch', installedVersion, candidateVersion, commit,
            installedName: installedManifest.name, candidateName: candidate.package.name, canAllow: true,
          },
        )
      }

      const freshBundles = await this._listBundles()
      const freshTarget = freshBundles.find(bundle => bundle.name === input.bundleName && bundle.installed === true)
      if (freshTarget === undefined || freshTarget.version !== target.version) {
        throw new PluginError(ERROR_CODES.CONFIRMATION_STATE_CHANGED, 'Installed bundle changed while the backfill candidate was being verified')
      }
      const now = isoNow(this.clock)
      const sourceRecord = {
        bundleName: input.bundleName,
        packageName: installedManifest.name,
        canonicalRepoUrl: repo.canonicalRepoUrl,
        owner: repo.owner,
        repo: repo.repo,
        subdirectory,
        sourceKind: 'backfill',
        managed: false,
        selector: null,
        commit,
        tag: null,
        manifestVersion: installedVersion,
        installSpec: null,
        installedAt: null,
        sourceRecordedAt: now,
        updatedAt: now,
        verifiedAt: now,
        verification: {
          manifestName: candidate.package.name,
          manifestVersion: candidateVersion,
          installedVersion,
          versionMatches,
          matchedBy: versionMatches ? 'name-and-version' : 'name-only',
          ref: selector.value,
          refKind: selector.kind,
        },
        metadata,
      }
      const planDigest = digest({
        repoUrl: repo.canonicalRepoUrl, commit, bundleName: input.bundleName,
        packageName: installedManifest.name, installedVersion, candidateVersion, versionMatches, subdirectory, selector,
      })
      const stateDigest = this._stateDigest(freshBundles, input.bundleName)
      operationId = randomUUID()
      const operation = {
        ...this._baseOperation('backfill', target, selector, subdirectory),
        id: operationId,
        stateDigest,
        planDigest,
        notes: [
          'Backfill verifies repository and package identity only; it does not change the native source, installSpec, or plugin files.',
          ...(versionMatches ? [] : ['Candidate ref version differs from the installed version; name-only evidence requires explicit acknowledgement.']),
        ],
      }
      await this.store.putOperation(operation)
      const plan = {
        schemaVersion: 1,
        bundleName: input.bundleName,
        packageName: installedManifest.name,
        installedVersion,
        candidateVersion,
        versionMatches,
        allowVersionMismatch: input.allowVersionMismatch === true,
        repo: { owner: repo.owner, repo: repo.repo, canonicalRepoUrl: repo.canonicalRepoUrl, defaultBranch: repoInfo.defaultBranch },
        selector,
        commit,
        subdirectory,
        verification: sourceRecord.verification,
        metadata,
        sourceRecord,
        warnings: versionMatches ? [] : ['Only name-level evidence matches; the candidate repository version differs from the installed plugin.'],
        createdAt: now,
      }
      const confirmation = this._issueToken('backfill', operationId, { record: sourceRecord, plan }, stateDigest, planDigest)
      return { plan, ...confirmation }
    } catch (error) {
      const failure = asPluginError(error)
      if (operationId !== null) {
        const existing = this.store.getOperation(operationId)
        if (existing?.status === 'planned') {
          const now = isoNow(this.clock)
          await this.store.updateOperation(operationId, current => ({
            ...current, status: 'failed', updatedAt: now, finishedAt: now,
            error: { code: failure.code, message: auditText(failure.message, 2000) },
          })).catch(() => {})
        }
      } else {
        const record = await this._recordFailedPlan('backfill', target, selector, subdirectory, failure)
        operationId = record?.id ?? null
      }
      throw this._attachOperationId(failure, operationId)
    }
  }

  confirmBackfill(token) {
    return this._enqueue(() => this._confirmBackfill(token))
  }

  async _confirmBackfill(token) {
    const claimed = await this._claimToken(token, 'backfill')
    const { operationId } = claimed.record
    const { record: plannedRecord } = claimed.record.payload
    const operation = this.store.getOperation(operationId)
    if (operation === undefined || operation.status !== 'planned') {
      throw new PluginError(ERROR_CODES.CONFIRMATION_INVALID, 'The audit record for this backfill plan is unavailable')
    }
    const startedAt = isoNow(this.clock)
    await this.store.updateOperation(operationId, record => ({
      ...record, status: 'running', phase: 'confirm', updatedAt: startedAt, error: null,
      notes: this._withNotes(record, ['Backfill confirmed by an authenticated owner connection.']),
    }))
    const now = isoNow(this.clock)
    const sourceRecord = { ...plannedRecord, sourceRecordedAt: now, updatedAt: now, verifiedAt: now }
    try {
      await this.store.putSource(sourceRecord)
    } catch (error) {
      const failure = new PluginError(ERROR_CODES.SOURCE_RECORD_FAILED, 'The source ledger could not save the backfill record', {
        cause: auditText(error instanceof Error ? error.message : String(error), 500),
      }, { cause: error })
      const finishedAt = isoNow(this.clock)
      await this.store.updateOperation(operationId, record => ({
        ...record, status: 'failed', phase: 'confirm', updatedAt: finishedAt, finishedAt,
        error: { code: failure.code, message: failure.message },
      }))
      throw this._attachOperationId(failure, operationId)
    }
    const finishedAt = isoNow(this.clock)
    await this.store.updateOperation(operationId, record => ({
      ...record,
      status: 'succeeded',
      phase: 'confirm',
      updatedAt: finishedAt,
      finishedAt,
      error: null,
      notes: this._withNotes(record, ['Backfill source record persisted; no plugin or Profile dependency file was changed by this workflow.']),
    }))
    return { operationId, source: sourceRecord, sourceRecord }
  }
}
