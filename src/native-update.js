import semver from 'semver'

/**
 * Estimate the native `update` qualifier from the same public facts DSH exposes in
 * BundleInfo. The live pluginManager result is authoritative when it carries `update`;
 * this helper exists for the read-only offline profile scan and tests.
 *
 * @param {{
 *   name: string, version?: string, source?: string, official?: boolean, installed?: boolean,
 *   availability?: string, readOnlyReason?: string, update?: string,
 * }} bundle
 * @returns {'git'|'registry'|null}
 */
export function nativeUpdateKind(bundle) {
  if (bundle.update === 'git' || bundle.update === 'registry') return bundle.update
  if (!bundle.installed || bundle.availability !== 'profile' || bundle.official || bundle.readOnlyReason) return null
  if (typeof bundle.version !== 'string' || semver.valid(bundle.version) === null) return null
  const source = bundle.source
  if (typeof source !== 'string' || source === '') return null

  const hash = source.indexOf('#')
  if (hash !== -1 && /^(?:github|gitlab|bitbucket|gist):/i.test(source)
    || /^(?:git(?:\+[a-z]+)?:\/\/|git@)/i.test(source.split('#', 1)[0])
    || /^https?:\/\/[^/]+\/[^/]+\/[^/#]+/i.test(source.split('#', 1)[0])) {
    const fragment = hash === -1 ? '' : source.slice(hash + 1)
    const parts = fragment.split('&')
    const pathParts = parts.filter(part => part.startsWith('path:'))
    const others = parts.filter(part => !part.startsWith('path:'))
    if (hash !== -1 && pathParts.length <= 1 && others.length === 1 && /^[0-9a-f]{40}$/i.test(others[0])) return 'git'
  }

  // The remaining eligible form is a registry spec saved under the package's own name.
  // Non-registry protocols and aliases do not qualify.
  if (/^(?:file|link|workspace|npm|jsr|catalog|portal|patch|exec):/i.test(source)) return null
  const at = source.indexOf('@', 1)
  const name = at === -1 ? source : source.slice(0, at)
  const range = at === -1 ? undefined : source.slice(at + 1)
  if (name !== bundle.name) return null
  if (range === '' || (range !== undefined && range.includes(':'))) return null
  if (!/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(name)) return null
  return 'registry'
}
