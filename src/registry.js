import semver from 'semver'
import { evaluateDshCompatibility } from './compatibility.js'
import { ERROR_CODES, PluginError } from './errors.js'
import { auditText, isPlainObject } from './util.js'

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
const DEFAULT_REGISTRIES = ['https://registry.npmjs.org/', 'https://registry.npmmirror.com/']
const REGISTRY_TIMEOUT_MS = 20000

/** Validate and normalize an npm package name (no version, no spec). */
export function normalizePackageName(value) {
  if (typeof value !== 'string') throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Package name must be a string')
  const name = value.trim()
  if (name === '' || name.length > 214 || !PACKAGE_NAME.test(name)) {
    throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Enter a valid npm package name such as dsh-plugin-name or @scope/plugin-name', { packageName: name.slice(0, 100) })
  }
  return name
}

function registryUrl(registry, name) {
  const base = registry.endsWith('/') ? registry : registry + '/'
  return base + encodeURIComponent(name)
}

/**
 * Fetch an npm packument for one package. Tries the official registry first,
 * then the configured fallbacks (npmmirror by default).
 * @param {typeof fetch} fetchFn
 * @param {string} name
 * @param {{ registries?: readonly string[], timeoutMs?: number }} [options]
 */
export async function fetchNpmPackument(fetchFn, name, options = {}) {
  if (typeof fetchFn !== 'function') {
    throw new PluginError(ERROR_CODES.NETWORK_FAILED, 'No fetch implementation is available to read the npm registry')
  }
  const registries = Array.isArray(options.registries) && options.registries.length > 0 ? options.registries : DEFAULT_REGISTRIES
  const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : REGISTRY_TIMEOUT_MS
  const attempts = []
  let lastError = null
  for (const registry of registries) {
    const url = registryUrl(registry, name)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers: { accept: 'application/json', 'user-agent': 'dsh-github-plugin-manager/0.1.0' },
        signal: controller.signal,
        redirect: 'follow',
      })
      if (response.status === 404) {
        await response.body?.cancel?.().catch?.(() => {})
        throw new PluginError(ERROR_CODES.NOT_FOUND, 'Package was not found on the npm registry', { packageName: name, registry })
      }
      if (!response.ok) {
        await response.body?.cancel?.().catch?.(() => {})
        throw new PluginError(ERROR_CODES.NETWORK_FAILED, 'npm registry returned HTTP ' + response.status, { packageName: name, registry, status: response.status })
      }
      const data = await response.json()
      if (!isPlainObject(data) || !isPlainObject(data.versions)) {
        throw new PluginError(ERROR_CODES.GITHUB_API_ERROR, 'npm registry returned an unexpected package document', { packageName: name, registry })
      }
      return { ...data, _registry: registry }
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? error.message : String(error)
      attempts.push(registry + ': ' + auditText(message, 200))
      if (error instanceof PluginError && error.code === ERROR_CODES.NOT_FOUND) break
    } finally {
      clearTimeout(timer)
    }
  }
  if (lastError instanceof PluginError && lastError.code === ERROR_CODES.NOT_FOUND) throw lastError
  throw new PluginError(
    ERROR_CODES.NETWORK_FAILED,
    'Could not reach the npm registry; sources tried: ' + attempts.join('; '),
    { packageName: name, registryAttempts: attempts },
    lastError === null ? {} : { cause: lastError },
  )
}

function versionEntries(packument) {
  const versions = isPlainObject(packument?.versions) ? packument.versions : {}
  const tags = isPlainObject(packument?.['dist-tags']) ? packument['dist-tags'] : {}
  const tagByVersion = new Map()
  for (const [tag, version] of Object.entries(tags)) {
    if (typeof version !== 'string') continue
    const list = tagByVersion.get(version) ?? []
    list.push(tag)
    tagByVersion.set(version, list)
  }
  return Object.entries(versions)
    .filter(([version, manifest]) => isPlainObject(manifest) && semver.valid(version) !== null)
    .map(([version, manifest]) => ({ version, manifest, tags: tagByVersion.get(version) ?? [] }))
}

/**
 * List installable versions of an npm package with bundle/compatibility facts.
 * @param {any} packument
 * @param {{ runtimeVersion: string, exemptions?: Readonly<Record<string, readonly string[]>> }} options
 */
export function listRegistryPackageVersions(packument, options) {
  const entries = versionEntries(packument)
  const described = entries.map(entry => {
    const manifest = entry.manifest
    const dsh = isPlainObject(manifest.dsh) ? manifest.dsh : null
    const bundle = dsh !== null && isPlainObject(dsh.bundle)
    let compatibility = null
    try {
      compatibility = evaluateDshCompatibility(manifest, options.runtimeVersion, options.exemptions ?? {}) ?? null
    } catch {
      compatibility = null
    }
    return {
      version: entry.version,
      tags: entry.tags.slice(0, 20),
      prerelease: semver.prerelease(entry.version) !== null,
      deprecated: typeof manifest.deprecated === 'string' ? manifest.deprecated : null,
      bundle,
      incompatible: compatibility === null || compatibility.exempted ? null : { requirements: compatibility.requirements, runtimeVersion: compatibility.runtimeVersion },
      description: typeof manifest.description === 'string' ? manifest.description : null,
    }
  })
  described.sort((a, b) => semver.rcompare(a.version, b.version))
  const tags = isPlainObject(packument?.['dist-tags']) ? packument['dist-tags'] : {}
  const latest = typeof tags.latest === 'string' && semver.valid(tags.latest) !== null ? tags.latest : (described[0]?.version ?? null)
  return { name: typeof packument?.name === 'string' ? packument.name : null, latest, versions: described }
}

/**
 * Resolve the exact version and manifest to install from a packument.
 * @param {any} packument
 * @param {string | undefined} requested
 * @param {{ runtimeVersion: string, exemptions?: Readonly<Record<string, readonly string[]>>, ignoreCompatibility?: boolean, platform?: string }} options
 */
export function selectRegistryInstallVersion(packument, requested, options) {
  const versions = isPlainObject(packument?.versions) ? packument.versions : {}
  const tags = isPlainObject(packument?.['dist-tags']) ? packument['dist-tags'] : {}
  let version
  if (typeof requested === 'string' && requested.trim() !== '') {
    version = requested.trim()
    if (semver.valid(version) === null) throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Version must be an exact semantic version', { version })
  } else {
    version = typeof tags.latest === 'string' && semver.valid(tags.latest) !== null ? tags.latest : null
  }
  if (version === null || !isPlainObject(versions[version])) {
    throw new PluginError(ERROR_CODES.RELEASE_NOT_FOUND, 'The requested package version is not published on the npm registry', {
      packageName: packument?.name ?? null, version: requested ?? null,
    })
  }
  const manifest = versions[version]
  if (!isPlainObject(manifest)) throw new PluginError(ERROR_CODES.INVALID_MANIFEST, 'The npm registry returned an invalid version manifest')
  const dsh = isPlainObject(manifest.dsh) ? manifest.dsh : null
  if (dsh === null || !isPlainObject(dsh.bundle)) {
    throw new PluginError(ERROR_CODES.NOT_A_BUNDLE, 'This npm package does not declare dsh.bundle and is not a DSH plugin bundle', {
      packageName: manifest.name ?? packument?.name ?? null, version,
    })
  }
  const compatibility = evaluateDshCompatibility(manifest, options.runtimeVersion, options.exemptions ?? {})
  if (compatibility !== undefined && !compatibility.exempted && options.ignoreCompatibility !== true) {
    throw new PluginError(
      ERROR_CODES.INCOMPATIBLE_DSH,
      `Plugin ${compatibility.name}@${compatibility.version} is not compatible with DSH ${compatibility.runtimeVersion}`,
      { incompatible: compatibility },
    )
  }
  const bundle = dsh.bundle
  const platforms = Array.isArray(bundle.platforms) ? bundle.platforms : null
  if (platforms !== null && platforms.length > 0 && typeof options.platform === 'string' && !platforms.includes(options.platform)) {
    throw new PluginError(
      ERROR_CODES.PLATFORM_UNSUPPORTED,
      `This bundle does not support the current Host platform (${options.platform})`,
      { platforms, current: options.platform },
    )
  }
  return { version, manifest }
}
