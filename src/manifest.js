import semver from 'semver'
import { evaluateDshCompatibility, evaluatePlatform } from './compatibility.js'
import { ERROR_CODES, PluginError } from './errors.js'
import { auditText, isPlainObject, metadataOf, normalizeAuthor, repositoryUrlOf } from './util.js'

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
const LIFECYCLE_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare']

function invalid(message, details = {}) {
  return new PluginError(ERROR_CODES.INVALID_MANIFEST, message, details)
}

/**
 * Parse identity fields and reject a package.json that cannot describe a DSH bundle.
 * @param {string} text
 * @returns {Record<string, any>}
 */
export function parsePackageManifest(text) {
  let manifest
  try {
    manifest = JSON.parse(text)
  } catch {
    throw invalid('package.json is not valid JSON')
  }
  if (!isPlainObject(manifest)) throw invalid('package.json must contain a JSON object')
  if (typeof manifest.name !== 'string' || manifest.name.length > 214 || !PACKAGE_NAME.test(manifest.name)) {
    throw invalid('package.json must declare a valid npm package name')
  }
  if (typeof manifest.version !== 'string' || semver.valid(manifest.version) === null) {
    throw invalid('package.json must declare a valid semantic version')
  }
  return manifest
}

/**
 * Read bundle declarations without judging platform or Host version compatibility.
 * @param {Record<string, any>} manifest
 */
export function describeBundleManifest(manifest) {
  const dsh = manifest.dsh
  if (!isPlainObject(dsh) || !isPlainObject(dsh.bundle)) {
    throw new PluginError(ERROR_CODES.NOT_A_BUNDLE, 'Package does not declare dsh.bundle.patch and is not a DSH bundle')
  }
  const rawPatch = dsh.bundle.patch
  const patchPaths = typeof rawPatch === 'string' ? [rawPatch] : Array.isArray(rawPatch) ? rawPatch : null
  if (patchPaths === null || patchPaths.length === 0 || patchPaths.some(item => typeof item !== 'string' || item.trim() === '' || item.length > 512)) {
    throw invalid('dsh.bundle.patch must be a relative path or a non-empty array of relative paths')
  }
  if (patchPaths.some(item => item.includes('\0') || /^(?:[\\/]|[A-Za-z]:)/.test(item))) {
    throw invalid('dsh.bundle.patch paths must be relative to the package directory')
  }

  const scripts = isPlainObject(manifest.scripts) ? manifest.scripts : {}
  const scriptRisks = LIFECYCLE_SCRIPTS
    .filter(name => typeof scripts[name] === 'string' && scripts[name].trim() !== '')
    .map(name => ({ name, command: auditText(scripts[name], 240) }))

  const dependencies = isPlainObject(manifest.dependencies) ? manifest.dependencies : {}
  const optionalDependencies = isPlainObject(manifest.optionalDependencies) ? manifest.optionalDependencies : {}
  const peerDependencies = isPlainObject(manifest.peerDependencies) ? manifest.peerDependencies : {}
  const risks = [
    {
      id: 'host-code',
      severity: 'high',
      message: 'The bundle contributes Host code that runs in the DSH Host process with the Host user\'s privileges, outside the workspace sandbox.',
    },
  ]
  if (isPlainObject(dsh.client)) {
    risks.push({ id: 'client-code', severity: 'medium', message: 'The bundle contributes browser code to the DSH Web client.' })
  }
  if (scriptRisks.length > 0) {
    risks.push({
      id: 'install-scripts',
      severity: 'high',
      message: 'package.json declares lifecycle scripts; pnpm may require separate build-script approval before they run.',
      scripts: scriptRisks,
    })
  }
  if (Object.keys(dependencies).length + Object.keys(optionalDependencies).length > 0) {
    risks.push({
      id: 'dependencies',
      severity: 'info',
      message: 'The plugin adds runtime dependencies which are resolved during preflight and installed by DSH.',
      count: Object.keys(dependencies).length + Object.keys(optionalDependencies).length,
    })
  }
  if (isPlainObject(dsh.permissions)) {
    risks.push({
      id: 'nonstandard-permissions',
      severity: 'info',
      message: 'dsh.permissions is not a DSH permission declaration and is not enforced as a sandbox boundary.',
    })
  }

  return {
    name: manifest.name,
    version: manifest.version,
    description: typeof manifest.description === 'string' ? manifest.description : null,
    author: normalizeAuthor(manifest.author),
    repository: repositoryUrlOf(manifest.repository),
    homepage: typeof manifest.homepage === 'string' ? manifest.homepage : null,
    metadata: metadataOf(manifest),
    patchPaths: [...patchPaths],
    hasClient: isPlainObject(dsh.client),
    dependencies: Object.fromEntries(Object.entries(dependencies).map(([name, range]) => [name, String(range)])),
    optionalDependencies: Object.fromEntries(Object.entries(optionalDependencies).map(([name, range]) => [name, String(range)])),
    peerDependencies: Object.fromEntries(Object.entries(peerDependencies).map(([name, range]) => [name, String(range)])),
    scriptRisks,
    risks,
  }
}

/**
 * Read bundle declarations and produce a deterministic preflight summary.
 *
 * @param {Record<string, any>} manifest
 * @param {{ platform: string, runtimeVersion: string, exemptions?: Readonly<Record<string, readonly string[]>>, ignoreCompatibility?: boolean }} options
 */
export function inspectBundleManifest(manifest, options) {
  const summary = describeBundleManifest(manifest)
  const platforms = evaluatePlatform(manifest, options.platform)
  if (!platforms.supported) {
    throw new PluginError(
      ERROR_CODES.PLATFORM_UNSUPPORTED,
      `This bundle does not support the current Host platform (${options.platform})`,
      { platforms: platforms.platforms, current: options.platform },
    )
  }
  const compatibility = evaluateDshCompatibility(manifest, options.runtimeVersion, options.exemptions ?? {})
  if (compatibility !== undefined && !compatibility.exempted) {
    if (options.ignoreCompatibility !== true) {
      throw new PluginError(
        ERROR_CODES.INCOMPATIBLE_DSH,
        `Plugin ${compatibility.name}@${compatibility.version} is not compatible with DSH ${compatibility.runtimeVersion}`,
        { incompatible: compatibility },
      )
    }
  }
  return {
    ...summary,
    platforms: platforms.platforms,
    compatibility: compatibility === undefined
      ? { status: 'compatible', runtimeVersion: options.runtimeVersion, requirements: {} }
      : options.ignoreCompatibility === true
        ? {
            status: 'incompatible-ignored',
            runtimeVersion: compatibility.runtimeVersion,
            requirements: compatibility.requirements,
            warning: 'Compatibility was explicitly ignored for this install or update; the plugin declares Host requirements that this DSH version does not satisfy and running it may crash or lose data.',
          }
      : {
          status: 'exempted',
          runtimeVersion: compatibility.runtimeVersion,
          requirements: compatibility.requirements,
          warning: 'The exact installed package version has a Host version exemption; running it may still be unsafe.',
        },
  }
}
