import { ERROR_CODES, PluginError } from './errors.js'
import { parseGitHubRepositoryUrl } from './url.js'

/** The manager's own package name; the self-update flow updates exactly this bundle. */
export const SELF_PACKAGE_NAME = 'dsh-github-plugin-manager'

/** Default GitHub repository consulted for self-update releases. */
export const SELF_UPDATE_REPO_URL = 'https://github.com/3262835080/dsh-github-plugin-manager'

/** Minimum gap between the installed version and the candidate for an update offer. */
const MAX_RELEASES = 50

function invalid(message, details = {}) {
  return new PluginError(ERROR_CODES.INVALID_INPUT, message, details)
}

/** Parse and normalize the configured self-update repository URL. */
export function parseSelfUpdateRepoUrl(raw) {
  const value = typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : SELF_UPDATE_REPO_URL
  return parseGitHubRepositoryUrl(value)
}

/**
 * Pick the release asset that provides this manager's own package at the exact version.
 * Mirrors the release-package matching used for normal installs.
 */
export function selectSelfUpdateAsset(release, version) {
  const assets = Array.isArray(release?.assets) ? release.assets : []
  const tarballs = assets.filter(asset =>
    asset !== null && asset.state === 'uploaded'
    && typeof asset.name === 'string'
    && typeof asset.browser_download_url === 'string'
    && /\.(?:tgz|tar\.gz)$/i.test(asset.name))
  const baseName = SELF_PACKAGE_NAME
  const expected = [`${baseName}-${version}.tgz`, `${baseName}-${version}.tar.gz`].map(name => name.toLowerCase())
  const exact = tarballs.find(asset => expected.includes(asset.name.toLowerCase()))
  if (exact !== undefined) return exact
  const matching = tarballs.filter(asset => {
    const name = asset.name.toLowerCase()
    return name.includes(baseName.toLowerCase()) && name.includes(version.toLowerCase())
  })
  return matching.length === 1 ? matching[0] : null
}

/**
 * Compare the installed version against the release: returns the release to update to or null.
 * Prereleases are skipped unless requested; the newest stable release newer than installed wins.
 */
export function chooseSelfUpdateRelease(releases, installedVersion, { allowPrerelease = false, requestedTag = undefined } = {}) {
  const list = Array.isArray(releases) ? releases.filter(release => release !== null && typeof release.tag_name === 'string' && release.draft !== true) : []
  if (requestedTag !== undefined) {
    const exact = list.find(release => release.tag_name === requestedTag)
    return exact ?? null
  }
  const candidates = list
    .filter(release => allowPrerelease || release.prerelease !== true)
    .map(release => ({ release, version: String(release.tag_name ?? '').replace(/^[vV]/, '') }))
    .filter(entry => semverValid(entry.version) !== null && semverGt(entry.version, installedVersion))
  return candidates.length > 0 ? candidates[0].release : null
}

// Local minimal semver helpers to keep this module dependency-free.
function semverValid(value) {
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value) ? value : null
}

function compareVersions(a, b) {
  const pa = a.split('-')[0].split('.').map(Number)
  const pb = b.split('-')[0].split('.').map(Number)
  for (let index = 0; index < 3; index += 1) {
    if ((pa[index] ?? 0) !== (pb[index] ?? 0)) return (pa[index] ?? 0) - (pb[index] ?? 0)
  }
  const preA = a.includes('-') ? a.split('-')[1] : null
  const preB = b.includes('-') ? b.split('-')[1] : null
  if (preA === null && preB !== null) return 1
  if (preA !== null && preB === null) return -1
  if (preA === null && preB === null) return 0
  return preA < preB ? -1 : preA > preB ? 1 : 0
}

function semverGt(a, b) {
  return compareVersions(a, b) > 0
}

/** Read this manager's own installed version from the Host bundle list. */
export function findSelfBundle(bundles) {
  const list = Array.isArray(bundles) ? bundles : []
  return list.find(bundle => bundle !== null && bundle.name === SELF_PACKAGE_NAME && bundle.installed === true && bundle.availability === 'profile') ?? null
}

/** Guard: the self bundle must be replaceable through the native plugin manager. */
export function assertSelfRemovable(bundle) {
  if (bundle === null) {
    throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, `${SELF_PACKAGE_NAME} is not installed in this Profile`)
  }
  if (bundle.official === true || bundle.readOnlyReason !== undefined || bundle.removable === false) {
    const reason = bundle.official === true ? 'official' : bundle.readOnlyReason ?? 'not-removable'
    throw new PluginError(ERROR_CODES.UPDATE_NOT_ELIGIBLE, `DSH does not allow this manager to self-update (${reason})`, {
      reason,
      readOnlyReason: bundle.readOnlyReason ?? null,
    })
  }
}

export { MAX_RELEASES }
