import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { describeBundleManifest, inspectBundleManifest, parsePackageManifest } from './manifest.js'
import { ERROR_CODES, PluginError, asPluginError } from './errors.js'
import { auditText, isPathWithin, isPlainObject, toSpecifierPath } from './util.js'

const GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null'
const GIT_ENV = Object.freeze({
  GIT_CONFIG_COUNT: '0',
  GIT_CONFIG_GLOBAL,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  GCM_INTERACTIVE: 'never',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_LFS_SKIP_SMUDGE: '1',
  GIT_HTTP_LOW_SPEED_LIMIT: '1000',
  GIT_HTTP_LOW_SPEED_TIME: '15',
  LC_ALL: 'C',
})
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const MAX_PATCH_BYTES = 1024 * 1024

const LIMITS = Object.freeze({
  gitInitMs: 20000,
  gitFetchMs: 90000,
  gitMirrorFetchMs: 30000,
  gitCheckoutMs: 45000,
  dependencyInstallMs: 180000,
})

/**
 * Probe whether a Git URL is reachable and serves a HEAD reference. Used to pick an
 * available domestic mirror before planning; failures are reported, never thrown.
 * @param {{ run: (request: any) => Promise<any> }} commands
 * @param {string} url
 * @param {{ timeoutMs?: number, cwd?: string, signal?: AbortSignal }} [options]
 */
export async function probeGitMirror(commands, url, options = {}) {
  try {
    const result = await commands.run({
      argv: ['git', 'ls-remote', url, 'HEAD'],
      cwd: options.cwd ?? os.tmpdir(),
      env: GIT_ENV,
      timeoutMs: options.timeoutMs ?? 8000,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
    return {
      ok: result.exitCode === 0 && result.timedOut !== true && result.aborted !== true,
      exitCode: result.exitCode ?? null,
      timedOut: result.timedOut === true,
      diagnostic: auditText(`${result.stderr}\n${result.stdout}`, 400).trim() || null,
    }
  } catch (error) {
    return {
      ok: false,
      exitCode: null,
      timedOut: false,
      diagnostic: auditText(error instanceof Error ? error.message : String(error), 400),
    }
  }
}

function stagingFailure(message, details = {}, cause) {
  return new PluginError(ERROR_CODES.STAGING_FAILED, message, details, cause === undefined ? {} : { cause })
}

function manifestFailure(message, details = {}) {
  return new PluginError(ERROR_CODES.INVALID_MANIFEST, message, details)
}

function looksLikeNetworkFailure(text) {
  return /(?:could not resolve host|failed to connect|connection timed out|operation timed out|unable to access.*(?:timed out|connection)|early eof|connection reset|recv failure|network is unreachable|temporary failure in name resolution|err_pnpm_meta_fetch|err_pnpm_tarball_fetch|enotfound|etimedout|econnreset|eai_again)/i.test(text)
}

function gitResultFailure(result, what, details = {}) {
  const output = auditText(`${result.stderr}\n${result.stdout}`, 1500).trim()
  if (result.timedOut) {
    return new PluginError(
      ERROR_CODES.NETWORK_FAILED,
      `${what} timed out`,
      { stage: details.stage ?? 'git-fetch', reason: 'timeout', ...details },
    )
  }
  if (details.fetch === true && /(?:could not read username|terminal prompts disabled|authentication failed|repository not found|not found)/i.test(output)) {
    return new PluginError(ERROR_CODES.REPOSITORY_NOT_FOUND_OR_ACCESS_DENIED, 'GitHub repository could not be read by the unauthenticated Git fetch', { stage: 'git-fetch' })
  }
  if (details.fetch === true && looksLikeNetworkFailure(output)) {
    return new PluginError(ERROR_CODES.NETWORK_FAILED, `${what} failed because the network was unavailable`, { stage: 'git-fetch', reason: 'network-error' })
  }
  return stagingFailure(`${what} failed${result.exitCode === null ? '' : ` with exit code ${result.exitCode}`}`, {
    stage: details.stage ?? 'git-checkout',
    ...(details.fetch === true ? { fetch: true } : {}),
    diagnostic: output || null,
  })
}

async function runGit(commands, args, options) {
  try {
    return await commands.run({
      argv: ['git', ...args],
      cwd: options.cwd,
      env: GIT_ENV,
      timeoutMs: options.timeoutMs,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onOutput ? { onOutput: options.onOutput } : {}),
    })
  } catch (error) {
    throw asPluginError(error, ERROR_CODES.STAGING_FAILED, 'Git command could not start')
  }
}

async function gitChecked(commands, args, options, what) {
  const result = await runGit(commands, args, options)
  if (result.aborted) throw stagingFailure(`${what} was aborted`, { stage: options.stage ?? 'git-checkout' })
  if (result.exitCode !== 0 || result.timedOut) {
    throw gitResultFailure(result, what, { stage: options.stage, fetch: options.fetch })
  }
  return result
}

/**
 * Read a regular file only if its real path stays inside expectedRoot. Returns bytes and digest.
 * @param {string} expectedRoot
 * @param {string} candidate
 * @param {number} maxBytes
 * @param {string} label
 */
async function readContainedFile(expectedRoot, candidate, maxBytes, label) {
  let actual
  try {
    actual = await realpath(candidate)
  } catch (error) {
    if (error?.code === 'ENOENT') throw manifestFailure(`${label} does not exist`)
    throw stagingFailure(`Could not resolve ${label}`, { stage: 'staging-read' }, error)
  }
  if (!isPathWithin(expectedRoot, actual)) {
    throw new PluginError(ERROR_CODES.PATH_OUTSIDE_ROOT, `${label} resolves outside its package directory`, { label })
  }
  let info
  try {
    info = await stat(actual)
  } catch (error) {
    throw stagingFailure(`Could not stat ${label}`, { stage: 'staging-read' }, error)
  }
  if (!info.isFile()) throw manifestFailure(`${label} is not a regular file`)
  if (info.size > maxBytes) throw manifestFailure(`${label} exceeds the ${maxBytes}-byte preflight limit`)
  let bytes
  try {
    bytes = await readFile(actual)
  } catch (error) {
    throw stagingFailure(`Could not read ${label}`, { stage: 'staging-read' }, error)
  }
  return {
    absolutePath: actual,
    text: bytes.toString('utf8'),
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

/**
 * Fetch exactly one commit into a private temporary directory and check it out with
 * no user/system Git config and no hooks. No repository code is executed.
 *
 * @param {{
 *   commands: { run: (request: any) => Promise<any> },
 *   repo: import('./url.js').GitHubRepository,
 *   commit: string,
 *   subdirectory: string,
 *   signal?: AbortSignal,
 *   onOutput?: (text: string, stream: 'stdout'|'stderr') => void,
 *   cloneCandidates?: readonly { url: string, mirror?: any }[],
 * }} options
 */
export async function stageRepository(options) {
  const { commands, repo, commit, subdirectory } = options
  const onOutput = options.onOutput
  if (!/^[0-9a-f]{40}$/.test(commit)) throw stagingFailure('A full lowercase 40-character commit is required for staging', { stage: 'staging-input' })
  const candidates = Array.isArray(options.cloneCandidates) && options.cloneCandidates.length > 0
    ? options.cloneCandidates.filter(candidate => candidate && typeof candidate.url === 'string' && candidate.url !== '')
    : [{ url: repo.cloneUrl, mirror: null }]
  const signal = options.signal
  let chosen = null
  let lastFetchError = null
  const attempts = []
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index]
    const isMirror = candidate.mirror !== null && candidate.mirror !== undefined
    // Every fetch attempt gets its own fresh repository. A failed or timed-out fetch can
    // leave .git/shallow.lock behind; retrying in the same directory would then fail with
    // "File exists" instead of falling back to the next mirror or official GitHub.
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-gh-manager-'))
    const hooksDir = path.join(tempDir, '.dsh-empty-git-hooks')
    const common = { cwd: tempDir, ...(signal ? { signal } : {}), ...(onOutput ? { onOutput } : {}) }
    try {
      await mkdir(hooksDir, { recursive: true, mode: 0o700 })
      await gitChecked(commands, ['init', '--quiet'], { ...common, timeoutMs: LIMITS.gitInitMs, stage: 'git-init' }, 'git init')
      await gitChecked(commands, ['config', 'core.hooksPath', hooksDir], { ...common, timeoutMs: LIMITS.gitInitMs, stage: 'git-config' }, 'git config hooks path')
      await gitChecked(commands, ['config', 'core.autocrlf', 'false'], { ...common, timeoutMs: LIMITS.gitInitMs, stage: 'git-config' }, 'git config line endings')
      if (process.platform === 'win32') {
        await gitChecked(commands, ['config', 'core.symlinks', 'false'], { ...common, timeoutMs: LIMITS.gitInitMs, stage: 'git-config' }, 'git config symlinks')
      }
      if (isMirror) {
        const message = `Trying domestic mirror ${candidate.mirror.name ?? candidate.mirror.id ?? ''} for ${repo.canonicalRepoUrl} (git fetch)`
        options.onStage?.('preflight', message)
        onOutput?.(`${message}\n`, 'stdout')
      }
      await gitChecked(
        commands,
        ['fetch', '--progress', '--no-tags', '--depth=1', candidate.url, commit],
        { ...common, timeoutMs: isMirror ? LIMITS.gitMirrorFetchMs : LIMITS.gitFetchMs, stage: 'git-fetch', fetch: true },
        'git fetch',
      )
      chosen = { tempDir, candidate, common }
      break
    } catch (error) {
      await rm(tempDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => {})
      const failure = asPluginError(error, ERROR_CODES.STAGING_FAILED, 'Git fetch failed')
      const sourceName = isMirror ? (candidate.mirror.name ?? candidate.mirror.id ?? 'domestic mirror') : 'official GitHub'
      attempts.push({ source: sourceName, message: failure.message, code: failure.code })
      lastFetchError = error
      if (index >= candidates.length - 1) {
        const finalError = asPluginError(error, ERROR_CODES.STAGING_FAILED, 'Staging failed')
        if (attempts.length > 1) {
          finalError.message = `${finalError.message}; sources tried: ${attempts.map(item => `${item.source}: ${item.message}`).join('; ')}`
          finalError.details = { ...finalError.details, fetchAttempts: attempts }
        }
        throw finalError
      }
      const message = `${isMirror ? 'Domestic mirror' : 'GitHub source'} fetch failed; trying the next source: ${auditText(failure.message, 300)}`
      options.onStage?.('preflight', message)
      onOutput?.(`${message}\n`, 'stderr')
    }
  }
  if (chosen === null) {
    throw asPluginError(lastFetchError ?? stagingFailure('No Git source was available', { stage: 'git-fetch' }), ERROR_CODES.STAGING_FAILED, 'Staging failed')
  }
  const { tempDir, candidate, common } = chosen
  try {
    await gitChecked(
      commands,
      ['checkout', '--quiet', '--force', '--detach', 'FETCH_HEAD'],
      { ...common, timeoutMs: LIMITS.gitCheckoutMs, stage: 'git-checkout' },
      'git checkout',
    )
    const head = await gitChecked(
      commands,
      ['rev-parse', '--verify', 'HEAD'],
      { ...common, timeoutMs: LIMITS.gitInitMs, stage: 'git-verify' },
      'git rev-parse',
    )
    if (head.stdout.trim().toLowerCase() !== commit) {
      throw stagingFailure('Checked out commit did not match the pinned commit', { stage: 'git-verify' })
    }

    const repoRoot = await realpath(tempDir)
    let pluginDir
    try {
      const resolved = subdirectory === '' ? repoRoot : path.resolve(repoRoot, ...subdirectory.split('/'))
      if (!isPathWithin(repoRoot, resolved)) {
        throw new PluginError(ERROR_CODES.PATH_OUTSIDE_ROOT, 'Plugin subdirectory resolves outside the staged repository', { subdirectory })
      }
      pluginDir = await realpath(resolved)
    } catch (error) {
      if (error instanceof PluginError) throw error
      throw manifestFailure(`Plugin subdirectory does not exist in the checked-out commit: ${subdirectory}`, { subdirectory })
    }
    if (!isPathWithin(repoRoot, pluginDir)) {
      throw new PluginError(ERROR_CODES.PATH_OUTSIDE_ROOT, 'Plugin subdirectory resolves outside the staged repository', { subdirectory })
    }
    const directoryInfo = await stat(pluginDir)
    if (!directoryInfo.isDirectory()) throw manifestFailure('Plugin subdirectory is not a directory', { subdirectory })

    const manifestRead = await readContainedFile(pluginDir, path.join(pluginDir, 'package.json'), MAX_MANIFEST_BYTES, 'package.json')
    const manifest = parsePackageManifest(manifestRead.text)
    return {
      tempDir,
      repoRoot,
      pluginDir,
      manifest,
      manifestRead,
      commit,
      fetchUrl: candidate.url,
      mirror: candidate.mirror ?? null,
    }
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => {})
    throw asPluginError(error, ERROR_CODES.STAGING_FAILED, 'Staging failed')
  }
}

async function readPatchFiles(pluginDir, patchPaths) {
  const results = []
  for (const relative of patchPaths) {
    const candidate = path.resolve(pluginDir, relative)
    if (!isPathWithin(pluginDir, candidate)) {
      throw new PluginError(ERROR_CODES.PATH_OUTSIDE_ROOT, 'A bundle patch path resolves outside the package directory', { patch: relative })
    }
    const read = await readContainedFile(pluginDir, candidate, MAX_PATCH_BYTES, `bundle patch ${relative}`)
    if (read.text.trim() === '') throw manifestFailure(`Bundle patch is empty: ${relative}`)
    results.push({ path: path.relative(pluginDir, candidate).replaceAll('\\', '/'), bytes: read.bytes, sha256: read.sha256 })
  }
  return results
}

function pmInvocation(profile) {
  const pm = profile?.packageManager
  if (pm && typeof pm.command === 'string' && pm.command.trim() !== '') {
    return { command: pm.command, args: Array.isArray(pm.args) ? pm.args : [], env: isPlainObject(pm.env) ? pm.env : {} }
  }
  return { command: 'pnpm', args: [], env: {} }
}

/**
 * Resolve the candidate package only inside a fresh probe directory as a file dependency.
 * Lifecycle scripts are disabled; peer auto-install is disabled to mirror DSH profiles.
 */
async function verifyDependenciesInIsolation({ commands, profile, pluginDir, manifest, onOutput }) {
  const pm = pmInvocation(profile)
  const probeDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-gh-manager-probe-'))
  try {
    onOutput?.('Resolving runtime dependencies in an isolated temporary directory with lifecycle scripts disabled.\n', 'stdout')
    await writeFile(path.join(probeDir, 'package.json'), `${JSON.stringify({
      name: 'dsh-gh-plugin-preflight-probe',
      version: '0.0.0',
      private: true,
      dependencies: { [manifest.name]: `file:${toSpecifierPath(pluginDir)}` },
    }, null, 2)}\n`, 'utf8')
    let result
    try {
      result = await commands.run({
        argv: [
          pm.command,
          ...pm.args,
          'install',
          '--ignore-scripts',
          '--config.lockfile=false',
          '--config.auto-install-peers=false',
          '--reporter=append-only',
        ],
        cwd: probeDir,
        env: { ...pm.env, CI: 'true' },
        timeoutMs: LIMITS.dependencyInstallMs,
        ...(onOutput ? { onOutput } : {}),
      })
    } catch (error) {
      throw new PluginError(
        ERROR_CODES.DEPENDENCY_CHECK_UNAVAILABLE,
        `Dependency preflight could not start the package manager: ${error instanceof Error ? error.message : String(error)}`,
        { stage: 'dependency-resolution', packageManager: pm.command, scriptsDisabled: true },
        { cause: error },
      )
    }
    const output = auditText(`${result.stderr}\n${result.stdout}`, 2000).trim()
    if (result.timedOut) {
      throw new PluginError(ERROR_CODES.NETWORK_FAILED, 'Dependency preflight timed out in its isolated directory', { stage: 'dependency-resolution', reason: 'timeout' })
    }
    if (result.exitCode !== 0) {
      if (looksLikeNetworkFailure(output)) {
        throw new PluginError(ERROR_CODES.NETWORK_FAILED, 'Dependency preflight could not reach its package source', { stage: 'dependency-resolution', reason: 'network-error', diagnostic: output })
      }
      throw new PluginError(ERROR_CODES.DEPENDENCY_RESOLUTION_FAILED, 'Dependencies could not be resolved in the isolated preflight directory', { stage: 'dependency-resolution', exitCode: result.exitCode, diagnostic: output })
    }
    const installedManifest = path.join(probeDir, 'node_modules', ...manifest.name.split('/'), 'package.json')
    let installedVersion
    try {
      installedVersion = JSON.parse(await readFile(installedManifest, 'utf8')).version
    } catch (error) {
      throw new PluginError(ERROR_CODES.DEPENDENCY_RESOLUTION_FAILED, 'Dependency preflight completed without the candidate package', { stage: 'dependency-resolution' }, { cause: error })
    }
    if (installedVersion !== manifest.version) {
      throw new PluginError(ERROR_CODES.DEPENDENCY_RESOLUTION_FAILED, 'Dependency preflight resolved a different candidate version', { stage: 'dependency-resolution', expected: manifest.version, actual: installedVersion })
    }
    return {
      status: 'passed',
      scriptsDisabled: true,
      isolated: true,
      packageManager: path.basename(pm.command),
      resolvedVersion: installedVersion,
      outputTail: output ? auditText(output, 800) : null,
    }
  } finally {
    await rm(probeDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => {})
  }
}

/**
 * Full preflight for an install plan. Nothing in the DSH profile is written here.
 *
 * @param {{
 *   github: import('./github-client.js').GitHubClient,
 *   commands: { run: (request: any) => Promise<any> },
 *   repo: import('./url.js').GitHubRepository,
 *   commit: string,
 *   subdirectory: string,
 *   profile: any,
 *   runtimeVersion: string,
 *   exemptions?: Readonly<Record<string, readonly string[]>>,
 *   platform?: NodeJS.Platform,
 *   signal?: AbortSignal,
 *   ignoreCompatibility?: boolean,
 *   onOutput?: (text: string, stream: 'stdout'|'stderr') => void,
 *   onStage?: (stage: string, detail?: string) => void,
 *   cloneCandidates?: readonly { url: string, mirror?: any }[],
 * }} options
 */
export async function preflightInstall(options) {
  options.onStage?.('preflight', 'Staging the pinned commit in a private temporary directory')
  const staged = await stageRepository(options)
  try {
    options.onStage?.('preflight', 'Inspecting the bundle manifest, platform, and DSH compatibility')
    const summary = inspectBundleManifest(staged.manifest, {
      platform: options.platform ?? process.platform,
      runtimeVersion: options.runtimeVersion,
      exemptions: options.exemptions ?? {},
      ignoreCompatibility: options.ignoreCompatibility === true,
    })
    options.onStage?.('preflight', 'Reading declared bundle patch files')
    const patches = await readPatchFiles(staged.pluginDir, summary.patchPaths)
    options.onStage?.('preflight', 'Resolving runtime dependencies in an isolated directory')
    const dependencyResolution = await verifyDependenciesInIsolation({
      commands: options.commands,
      profile: options.profile,
      pluginDir: staged.pluginDir,
      manifest: staged.manifest,
      onOutput: options.onOutput,
    })
    const risks = [...summary.risks]
    if (summary.compatibility.status === 'exempted') {
      risks.push({ id: 'host-version-exemption', severity: 'high', message: summary.compatibility.warning })
    }
    if (summary.compatibility.status === 'incompatible-ignored') {
      risks.push({ id: 'host-version-ignored', severity: 'high', message: summary.compatibility.warning })
    }
    return {
      package: {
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
      },
      patches,
      compatibility: summary.compatibility,
      scriptRisks: summary.scriptRisks,
      dependencyResolution,
      riskList: risks,
      fetchUrl: staged.fetchUrl,
      mirror: staged.mirror,
    }
  } finally {
    await rm(staged.tempDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => {})
  }
}

function normalizeRemoteBundlePath(value) {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\u0000')) return null
  if (/^(?:[\\/]|[A-Za-z]:)/.test(value)) return null
  const normalized = path.posix.normalize(value.replaceAll('\\', '/'))
  if (normalized === '' || normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null
  return normalized
}

/**
 * Verify that a backfill candidate is a readable bundle with the installed package name.
 * It reads only package.json and declared patch files through the GitHub Contents API.
 * This deliberately avoids cloning the repository, does not require compatibility
 * (source backfill is provenance only), and does not run the dependency probe or any
 * repository code.
 *
 * @param {{
 *   github: import('./github-client.js').GitHubClient,
 *   repo: import('./url.js').GitHubRepository,
 *   commit: string,
 *   subdirectory: string,
 * }} options
 */
export async function preflightBackfillCandidate(options) {
  if (!/^[0-9a-f]{40}$/.test(options.commit)) {
    throw stagingFailure('A full lowercase 40-character commit is required for backfill verification', { stage: 'backfill-input' })
  }
  if (!options.github || typeof options.github.getRepositoryFile !== 'function') {
    throw stagingFailure('Backfill verification requires a GitHub client', { stage: 'backfill-input' })
  }
  let prefix = ''
  if (options.subdirectory !== '') {
    const normalized = normalizeRemoteBundlePath(options.subdirectory)
    if (normalized === null || normalized.endsWith('/')) {
      throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Repository subdirectory must be a normalized relative POSIX path', {
        subdirectory: options.subdirectory,
      })
    }
    prefix = normalized + '/'
  }
  const manifestFile = await options.github.getRepositoryFile(
    options.repo,
    options.commit,
    prefix + 'package.json',
    { maxBytes: MAX_MANIFEST_BYTES },
  )
  if (manifestFile === null) {
    throw new PluginError(ERROR_CODES.BACKFILL_MISMATCH, `Candidate repository has no package.json at ${prefix || 'its root'}`, {
      packageName: null,
      subdirectory: options.subdirectory,
    })
  }
  const manifest = parsePackageManifest(manifestFile.content)
  let data
  try {
    data = describeBundleManifest(manifest)
  } catch (error) {
    if (error instanceof PluginError && error.code === ERROR_CODES.NOT_A_BUNDLE) {
      throw new PluginError(ERROR_CODES.BACKFILL_MISMATCH, 'Candidate repository does not contain a DSH bundle package', { packageName: manifest.name })
    }
    throw error
  }
  const patches = []
  for (const relative of data.patchPaths) {
    const normalized = normalizeRemoteBundlePath(relative)
    if (normalized === null) {
      throw new PluginError(ERROR_CODES.PATH_OUTSIDE_ROOT, 'A bundle patch path resolves outside the package directory', { patch: relative })
    }
    const file = await options.github.getRepositoryFile(
      options.repo,
      options.commit,
      prefix + normalized,
      { maxBytes: MAX_PATCH_BYTES },
    )
    if (file === null) throw manifestFailure(`Bundle patch does not exist in the repository: ${relative}`)
    if (file.content.trim() === '') throw manifestFailure(`Bundle patch is empty: ${relative}`)
    patches.push({
      path: normalized,
      bytes: file.size,
      sha256: createHash('sha256').update(file.bytes).digest('hex'),
    })
  }
  return {
    package: { name: data.name, version: data.version, metadata: data.metadata },
    patches,
    scriptRisks: data.scriptRisks,
  }
}

/**
 * Inspect a GitHub bundle package without cloning its repository. Only the manifest
 * and declared patch files are read through the Contents API; dependency resolution
 * and lifecycle scripts are left to the native installer and are not run here.
 *
 * @param {{
 *   github: import('./github-client.js').GitHubClient,
 *   repo: import('./url.js').GitHubRepository,
 *   commit: string,
 *   subdirectory: string,
 *   runtimeVersion: string,
 *   exemptions?: Readonly<Record<string, readonly string[]>>,
 *   platform?: NodeJS.Platform,
 *   ignoreCompatibility?: boolean,
 * }} options
 */
export async function preflightGitHubTarget(options) {
  if (!/^[0-9a-f]{40}$/.test(options.commit)) {
    throw stagingFailure('A full lowercase 40-character commit is required for GitHub verification', { stage: 'preflight-input' })
  }
  if (!options.github || typeof options.github.getRepositoryFile !== 'function') {
    throw stagingFailure('GitHub verification requires a GitHub client', { stage: 'preflight-input' })
  }
  let prefix = ''
  if (options.subdirectory !== '') {
    const normalized = normalizeRemoteBundlePath(options.subdirectory)
    if (normalized === null || normalized.endsWith('/')) {
      throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Repository subdirectory must be a normalized relative POSIX path', {
        subdirectory: options.subdirectory,
      })
    }
    prefix = normalized + '/'
  }
  const manifestFile = await options.github.getRepositoryFile(
    options.repo,
    options.commit,
    prefix + 'package.json',
    { maxBytes: MAX_MANIFEST_BYTES },
  )
  if (manifestFile === null) {
    throw manifestFailure(`Repository has no package.json at ${prefix || 'its root'}`, { subdirectory: options.subdirectory })
  }
  const manifest = parsePackageManifest(manifestFile.content)
  const summary = inspectBundleManifest(manifest, {
    platform: options.platform ?? process.platform,
    runtimeVersion: options.runtimeVersion,
    exemptions: options.exemptions ?? {},
    ignoreCompatibility: options.ignoreCompatibility === true,
  })
  const patches = []
  for (const relative of summary.patchPaths) {
    const normalized = normalizeRemoteBundlePath(relative)
    if (normalized === null) {
      throw new PluginError(ERROR_CODES.PATH_OUTSIDE_ROOT, 'A bundle patch path resolves outside the package directory', { patch: relative })
    }
    const file = await options.github.getRepositoryFile(
      options.repo,
      options.commit,
      prefix + normalized,
      { maxBytes: MAX_PATCH_BYTES },
    )
    if (file === null) throw manifestFailure(`Bundle patch does not exist in the repository: ${relative}`)
    if (file.content.trim() === '') throw manifestFailure(`Bundle patch is empty: ${relative}`)
    patches.push({
      path: normalized,
      bytes: file.size,
      sha256: createHash('sha256').update(file.bytes).digest('hex'),
    })
  }
  const risks = [...summary.risks]
  if (summary.compatibility.status === 'exempted') {
    risks.push({ id: 'host-version-exemption', severity: 'high', message: summary.compatibility.warning })
  }
  if (summary.compatibility.status === 'incompatible-ignored') {
    risks.push({ id: 'host-version-ignored', severity: 'high', message: summary.compatibility.warning })
  }
  return {
    package: {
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
    },
    patches,
    compatibility: summary.compatibility,
    scriptRisks: summary.scriptRisks,
    riskList: risks,
  }
}

/** Read one installed bundle manifest from a profile for a read-only scan. */
export function readInstalledManifestSync(profileDir, bundleName) {
  if (typeof bundleName !== 'string' || !/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(bundleName)) return null
  try {
    return JSON.parse(readFileSync(path.join(profileDir, 'node_modules', ...bundleName.split('/'), 'package.json'), 'utf8'))
  } catch {
    return null
  }
}
