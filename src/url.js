import { ERROR_CODES, PluginError } from './errors.js'
import { canonicalizeMirroredUrl } from './mirrors.js'

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/
const SUBDIRECTORY_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/**
 * @typedef {{
 *   owner: string,
 *   repo: string,
 *   canonicalRepoUrl: string,
 *   cloneUrl: string,
 *   repoKey: string,
 * }} GitHubRepository
 */

function invalidUrl(message, detail = {}) {
  return new PluginError(ERROR_CODES.INVALID_GITHUB_URL, message, detail)
}

/**
 * Accept a canonical public GitHub repository URL only. Common copy-paste forms with
 * `.git`, a trailing slash, or `www.github.com` are normalized; credentials, queries,
 * fragments, non-GitHub hosts, encoded separators, and path traversal are rejected.
 *
 * @param {unknown} input
 * @returns {GitHubRepository}
 */
export function parseGitHubRepositoryUrl(input) {
  if (typeof input !== 'string') throw invalidUrl('GitHub repository URL must be a string')
  const raw = input.trim()
  if (raw === '' || raw.length > 2048) throw invalidUrl('GitHub repository URL is empty or too long')
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) throw invalidUrl('GitHub repository URL contains control characters or backslashes')
  if (/%2e|%2f|%5c/i.test(raw)) throw invalidUrl('GitHub repository URL must not contain encoded path segments')

  let url
  try {
    url = new URL(raw)
  } catch {
    throw invalidUrl('Invalid GitHub repository URL')
  }
  if (url.protocol !== 'https:') throw invalidUrl('Only https:// GitHub repository URLs are accepted')
  if (url.username !== '' || url.password !== '') throw invalidUrl('GitHub repository URL must not contain credentials')
  if (url.search !== '' || url.hash !== '') {
    throw invalidUrl('Put branch, tag, release, commit, and subdirectory in the form fields, not in the URL')
  }
  if (url.port !== '') throw invalidUrl('GitHub repository URL must not specify a port')

  const hostname = url.hostname.toLowerCase()
  if (hostname !== 'github.com' && hostname !== 'www.github.com') {
    throw invalidUrl('Only public repositories on github.com are supported')
  }

  // URL() resolves dot segments. Reject the raw spelling first so a traversal cannot
  // silently turn into a different, apparently valid owner/repository pair.
  const rawPath = raw.replace(/^https:\/\/[^/]+/i, '').split(/[?#]/, 1)[0]
  if (/\/\.{1,2}(?:\/|$)/.test(rawPath)) throw invalidUrl('GitHub repository URL must not contain path traversal segments')

  let pathname = url.pathname
  if (!pathname.startsWith('/')) throw invalidUrl('GitHub repository URL must name an owner and repository')
  pathname = pathname.replace(/\/+$/, '')
  const parts = pathname.split('/')
  if (parts.length !== 3 || parts[0] !== '' || parts[1] === '' || parts[2] === '') {
    throw invalidUrl('GitHub repository URL must have exactly the form https://github.com/owner/repo')
  }
  const owner = parts[1]
  let repo = parts[2]
  if (!OWNER_PATTERN.test(owner)) throw invalidUrl('Invalid GitHub owner name')
  if (/\.git$/i.test(repo)) repo = repo.slice(0, -4)
  if (!REPOSITORY_PATTERN.test(repo) || repo === '.' || repo === '..') throw invalidUrl('Invalid GitHub repository name')

  const canonicalRepoUrl = `https://github.com/${owner}/${repo}`
  return {
    owner,
    repo,
    canonicalRepoUrl,
    cloneUrl: `${canonicalRepoUrl}.git`,
    repoKey: `${owner.toLowerCase()}/${repo.toLowerCase()}`,
  }
}

/**
 * Validate and normalize a repository-relative plugin directory. Backslashes are accepted
 * as user input but normalized to `/`. The result never starts or ends with a slash.
 *
 * @param {unknown} input
 * @returns {string}
 */
export function normalizeSubdirectory(input) {
  if (input === undefined) return ''
  if (typeof input !== 'string') {
    throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory must be a string')
  }
  if (input.length === 0 || input.length > 512 || /[\u0000-\u001f\u007f\\]/.test(input)) {
    throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory must be a non-empty relative path without backslashes or control characters')
  }
  if (input.startsWith('/') || input.endsWith('/')) {
    throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory must be a relative path without leading or trailing slashes')
  }
  if (input.includes('//')) throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory contains an empty path segment')
  const segments = input.split('/')
  if (segments.length > 32) throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory has too many path segments')
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory contains a traversal or empty segment', { segment })
    }
    if (segment.length > 200 || !SUBDIRECTORY_SEGMENT_PATTERN.test(segment) || /[. ]$/.test(segment)) {
      throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory must use portable ASCII path segments', { segment })
    }
    if (WINDOWS_RESERVED.test(segment)) {
      throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory contains a Windows-reserved path segment', { segment })
    }
  }
  if (input.length > 512) throw new PluginError(ERROR_CODES.INVALID_SUBDIRECTORY, 'Subdirectory is too long')
  return input
}

/**
 * Recognize GitHub repositories already recorded in a native pnpm install spec.
 * This is for display/scanning only and does not replace the native source field.
 *
 * @param {unknown} source
 * @param {readonly any[]} [mirrors] configured domestic mirrors, used to recognize mirrored URLs
 * @returns {GitHubRepository | null}
 */
export function parseGitHubFromSource(source, mirrors = []) {
  if (typeof source !== 'string') return null
  let value = source.trim()
  if (value === '') return null
  const fragment = value.indexOf('#')
  if (fragment !== -1) value = value.slice(0, fragment)
  const mirrored = canonicalizeMirroredUrl(value, mirrors)
    ?? canonicalizeMirroredUrl(value.replace(/^git\+/i, ''), mirrors)
  if (mirrored !== null) {
    try {
      return parseGitHubRepositoryUrl(mirrored.replace(/^git\+/i, ''))
    } catch {
      // Fall through to the direct parsing attempts below.
    }
  }
  try {
    if (/^github:/i.test(value)) {
      const rest = value.slice('github:'.length)
      return parseGitHubRepositoryUrl(`https://github.com/${rest}`)
    }
    if (/^git@github\.com:/i.test(value)) {
      return parseGitHubRepositoryUrl(`https://github.com/${value.replace(/^git@github\.com:/i, '')}`)
    }
    if (/^git:\/\/github\.com\//i.test(value)) {
      return parseGitHubRepositoryUrl(`https://github.com/${value.replace(/^git:\/\/github\.com\//i, '')}`)
    }
    value = value.replace(/^git\+/i, '')
    return parseGitHubRepositoryUrl(value)
  } catch {
    return null
  }
}

/**
 * Read the pinned commit and repository directory from an installed GitHub Git source.
 *
 * The accepted fragment shape matches the one DSH uses for Git updates: exactly
 * one full commit and at most one `path:` parameter. Other Git hosts return null
 * here so the caller can report that this manager cannot resolve their update.
 *
 * @param {unknown} source
 * @param {readonly any[]} [mirrors]
 * @returns {{ repo: GitHubRepository, commit: string, subdirectory: string } | null}
 */
export function parseGitHubSourcePin(source, mirrors = []) {
  if (typeof source !== 'string') return null
  const repo = parseGitHubFromSource(source, mirrors)
  if (repo === null) return null
  const hash = source.indexOf('#')
  if (hash === -1) return null
  const parameters = source.slice(hash + 1).split('&')
  const paths = parameters.filter(part => part.startsWith('path:'))
  const others = parameters.filter(part => !part.startsWith('path:'))
  if (paths.length > 1 || others.length !== 1 || !/^[0-9a-f]{40}$/i.test(others[0])) return null
  let subdirectory = ''
  if (paths.length === 1) {
    const rawPath = paths[0].slice('path:'.length).replace(/^\/+|\/+$/g, '')
    try {
      subdirectory = normalizeSubdirectory(rawPath)
    } catch {
      return null
    }
  }
  return { repo, commit: others[0].toLowerCase(), subdirectory }
}

/**
 * Whether a saved source is an official GitHub address (shorthand or github.com URL),
 * as opposed to a domestic-mirror-translated URL.
 * @param {unknown} source
 */
export function isOfficialGitHubSource(source) {
  if (typeof source !== 'string') return false
  const value = source.trim().replace(/^git\+/i, '')
  return /^(?:github:|https?:\/\/(?:www\.)?github\.com\/|git@github\.com:|git:\/\/github\.com\/)/i.test(value)
}

/**
 * Derive a candidate GitHub repository from conventional manifest metadata. This is
 * only a candidate: the separate verification step must confirm the package identity.
 *
 * @param {string | null | undefined} repository
 * @param {string | null | undefined} homepage
 * @returns {GitHubRepository | null}
 */
export function githubRepositoryFromMetadata(repository, homepage) {
  for (const candidate of [repository, homepage]) {
    if (typeof candidate !== 'string' || candidate.trim() === '') continue
    let value = candidate.trim().replace(/^git\+/i, '')
    if (/^git@github\.com:/i.test(value)) value = `https://github.com/${value.replace(/^git@github\.com:/i, '')}`
    if (/^git:\/\/github\.com\//i.test(value)) value = value.replace(/^git:\/\//i, 'https://')
    const hash = value.indexOf('#')
    if (hash !== -1) value = value.slice(0, hash)
    try {
      return parseGitHubRepositoryUrl(value)
    } catch {
      // Try the next metadata field.
    }
  }
  return null
}

/** Build the pinned Git install spec consumed by DSH/pnpm. */
export function pinnedInstallSpec(repo, commit, subdirectory = '') {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('pinnedInstallSpec requires a full lowercase SHA-1 commit')
  return `${repo.cloneUrl}#${commit}${subdirectory === '' ? '' : `&path:/${subdirectory}`}`
}

/**
 * Build a pinned Git install spec for a mirror-translated clone URL. Domestic mirror
 * URLs usually have more than two path segments, which DSH's Git spec parser only accepts
 * through the explicit git+https:// transport prefix.
 * @param {string} cloneUrl
 * @param {string} commit
 * @param {string} [subdirectory]
 */
export function pinnedMirrorInstallSpec(cloneUrl, commit, subdirectory = '') {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('pinnedMirrorInstallSpec requires a full lowercase SHA-1 commit')
  if (typeof cloneUrl !== 'string' || cloneUrl === '') throw new Error('pinnedMirrorInstallSpec requires a clone URL')
  const base = /^git\+/i.test(cloneUrl) ? cloneUrl : `git+${cloneUrl}`
  return `${base}#${commit}${subdirectory === '' ? '' : `&path:/${subdirectory}`}`
}
