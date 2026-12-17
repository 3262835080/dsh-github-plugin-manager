import { ERROR_CODES, PluginError } from './errors.js'

export const REF_KINDS = Object.freeze(['branch', 'tag', 'release', 'commit'])
const FULL_SHA = /^[0-9a-f]{40}$/

function invalidRef(message, details = {}) {
  return new PluginError(ERROR_CODES.INVALID_REF, message, details)
}

function validateCommit(value) {
  if (!/^[0-9a-fA-F]{7,40}$/.test(value)) throw invalidRef('Commit must be 7 to 40 hexadecimal characters')
  return value.toLowerCase()
}

function validateNamedRef(value) {
  if (value.length > 255) throw invalidRef('Branch, tag, or release name is too long')
  if (value === '@' || value.startsWith('-') || /[\u0000-\u0020\u007f~^:?*[\\]/.test(value)) {
    throw invalidRef('Invalid branch, tag, or release name')
  }
  if (value.includes('..') || value.includes('@{') || value.includes('//') || value.startsWith('/') || value.endsWith('/')
    || value.endsWith('.') || value.endsWith('.lock')) {
    throw invalidRef('Invalid branch, tag, or release name')
  }
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.' || segment === '..' || segment.startsWith('.') || segment.endsWith('.lock')) {
      throw invalidRef('Invalid branch, tag, or release name')
    }
  }
  return value
}

/**
 * Validate a selector's kind and value without talking to GitHub.
 * Missing ref is allowed for branch (the repository default) and release (the latest release).
 *
 * @param {{ refKind?: unknown, ref?: unknown }} input
 * @returns {{ kind: 'branch'|'tag'|'release'|'commit', value: string|null }}
 */
export function normalizeSelectorInput(input) {
  const { refKind, ref } = input
  let kind = refKind
  if (kind === undefined || kind === null || kind === '') {
    if (ref !== undefined && ref !== null && ref !== '') {
      throw new PluginError(ERROR_CODES.INVALID_REF_KIND, 'Choose branch, tag, release, or commit when a ref is supplied', { refKind: null })
    }
    kind = 'branch'
  }
  if (!REF_KINDS.includes(kind)) {
    throw new PluginError(ERROR_CODES.INVALID_REF_KIND, 'refKind must be one of branch, tag, release, or commit', { refKind: String(kind).slice(0, 40) })
  }
  if (ref !== undefined && ref !== null && typeof ref !== 'string') throw invalidRef('ref must be a string')
  let value = typeof ref === 'string' ? ref.trim() : null
  if (value === '') value = null
  if (kind === 'branch' || kind === 'release') {
    if (value !== null) value = validateNamedRef(value)
    return { kind, value }
  }
  if (value === null) throw invalidRef(`${kind} requires a ref value`)
  return { kind, value: kind === 'commit' ? validateCommit(value) : validateNamedRef(value) }
}

/**
 * Resolve the user's selector using GitHub. Every result is pinned to a lowercase full SHA-1.
 *
 * @param {import('./github-client.js').GitHubClient} github
 * @param {import('./url.js').GitHubRepository} repo
 * @param {{ defaultBranch: string }} repoInfo
 * @param {{ refKind?: unknown, ref?: unknown }} input
 */
export async function resolveSelector(github, repo, repoInfo, input) {
  const selected = normalizeSelectorInput(input)
  if (selected.kind === 'branch') {
    const branch = selected.value ?? validateNamedRef(String(repoInfo.defaultBranch))
    const commit = await github.resolveCommit(repo, branch)
    return { selector: { kind: 'branch', value: branch }, commit }
  }
  if (selected.kind === 'tag') {
    const tag = selected.value
    const commit = await github.resolveCommit(repo, tag)
    return { selector: { kind: 'tag', value: tag }, commit }
  }
  if (selected.kind === 'commit') {
    const commit = await github.resolveCommit(repo, selected.value)
    if (!FULL_SHA.test(commit)) throw new PluginError(ERROR_CODES.GITHUB_API_ERROR, 'GitHub did not return a full commit SHA')
    return { selector: { kind: 'commit', value: selected.value }, commit }
  }
  const release = selected.value === null
    ? await github.getLatestRelease(repo)
    : await github.getReleaseByTag(repo, selected.value)
  if (typeof release.tag_name !== 'string') throw new PluginError(ERROR_CODES.RELEASE_NOT_FOUND, 'GitHub release has no tag name')
  const tag = validateNamedRef(release.tag_name)
  const commit = await github.resolveCommit(repo, tag)
  return { selector: { kind: 'release', value: tag }, commit }
}
