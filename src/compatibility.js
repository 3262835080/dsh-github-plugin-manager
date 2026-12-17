import semver from 'semver'
import { ERROR_CODES, PluginError } from './errors.js'
import { isPlainObject } from './util.js'

function invalidManifest(message) {
  return new PluginError(ERROR_CODES.INVALID_MANIFEST, message)
}

function satisfies(runtimeVersion, range) {
  return range.trim() !== '' && semver.satisfies(runtimeVersion, range, { includePrerelease: true })
}

/**
 * Mirror the documented DSH Host compatibility rule without importing private Host modules:
 * `engines.dsh` decides alone when present; otherwise all DSH peer dependencies must match.
 * Prereleases participate, and a saved exact-version exemption is reported (not hidden).
 *
 * @param {Record<string, unknown>} manifest
 * @param {string} runtimeVersion
 * @param {Readonly<Record<string, readonly string[]>>} [exemptions]
 * @returns {undefined | {name:string,version:string,runtimeVersion:string,requirements:Record<string,string>,exempted:boolean}}
 */
export function evaluateDshCompatibility(manifest, runtimeVersion, exemptions = {}) {
  if (typeof runtimeVersion !== 'string' || semver.valid(runtimeVersion) === null) {
    throw new Error(`Invalid DSH runtime version: ${String(runtimeVersion)}`)
  }
  if (!isPlainObject(manifest)) throw invalidManifest('Plugin manifest must be an object')

  /** @type {Record<string, string>} */
  let requirements = {}
  if (Object.hasOwn(manifest, 'engines')) {
    if (!isPlainObject(manifest.engines)) throw invalidManifest('Plugin manifest engines must be an object')
    if (Object.hasOwn(manifest.engines, 'dsh')) {
      const range = manifest.engines.dsh
      if (typeof range !== 'string') throw invalidManifest('Plugin manifest engines.dsh must be a string')
      if (!satisfies(runtimeVersion, range)) requirements['engines.dsh'] = range
    }
  }
  if (Object.keys(requirements).length === 0 && Object.hasOwn(manifest, 'engines')
    && Object.hasOwn(manifest.engines, 'dsh')) {
    return undefined
  }
  if (Object.keys(requirements).length === 0 && Object.hasOwn(manifest, 'peerDependencies')) {
    if (!isPlainObject(manifest.peerDependencies)) throw invalidManifest('Plugin manifest peerDependencies must be an object')
    for (const [name, rawRange] of Object.entries(manifest.peerDependencies)) {
      if (name !== '@deepseek-ai/dsh' && !name.startsWith('@deepseek-ai/dsh-')) continue
      if (typeof rawRange !== 'string') throw invalidManifest(`Plugin manifest peerDependencies[${JSON.stringify(name)}] must be a string`)
      const range = ['workspace:^', 'workspace:~', 'workspace:*'].includes(rawRange) ? runtimeVersion : rawRange
      if (!satisfies(runtimeVersion, range)) requirements[name] = rawRange
    }
  }
  if (Object.keys(requirements).length === 0) return undefined
  if (typeof manifest.name !== 'string' || manifest.name.trim() === ''
    || typeof manifest.version !== 'string' || manifest.version.trim() === '') {
    throw invalidManifest('Plugin manifest must declare name and version when DSH requirements are unmet')
  }
  const key = `${manifest.name}@${manifest.version}`
  const list = Object.hasOwn(exemptions, key) && Array.isArray(exemptions[key]) ? exemptions[key] : []
  return {
    name: manifest.name,
    version: manifest.version,
    runtimeVersion,
    requirements,
    exempted: list.includes(runtimeVersion),
  }
}

/**
 * Validate declared bundle platforms against the current Host.
 * @param {Record<string, unknown>} manifest
 * @param {string} platform
 */
export function evaluatePlatform(manifest, platform = process.platform) {
  const bundle = manifest?.dsh?.bundle
  if (!isPlainObject(bundle) || !Array.isArray(bundle.platforms)) return { supported: true, platforms: null }
  if (bundle.platforms.length === 0 || bundle.platforms.some(item => typeof item !== 'string' || item === '')) {
    throw invalidManifest('dsh.bundle.platforms must be a non-empty array of platform names')
  }
  return { supported: bundle.platforms.includes(platform), platforms: [...bundle.platforms] }
}
