import { ERROR_CODES, PluginError } from './errors.js'
import { auditText } from './util.js'
import { mirrorApiUrl } from './mirrors.js'

const FULL_SHA = /^[0-9a-f]{40}$/

function notFoundOrDenied(message = 'GitHub repository was not found or is not accessible without credentials', details = {}) {
  return new PluginError(ERROR_CODES.REPOSITORY_NOT_FOUND_OR_ACCESS_DENIED, message, details)
}

/**
 * Small unauthenticated GitHub REST client. No PAT is read or stored. Failures preserve
 * rate-limit reset information so callers do not retry in a loop.
 */
export class GitHubClient {
  /**
   * @param {{
   *   fetchFn?: typeof fetch,
   *   apiBase?: string,
   *   timeoutMs?: number,
   *   now?: () => number,
   *   userAgent?: string,
   *   apiMirrors?: () => readonly any[],
   * }} [options]
   */
  constructor(options = {}) {
    this.fetchFn = options.fetchFn ?? globalThis.fetch
    if (typeof this.fetchFn !== 'function') throw new Error('A fetch implementation is required')
    this.apiBase = (options.apiBase ?? 'https://api.github.com').replace(/\/+$/, '')
    this.timeoutMs = options.timeoutMs ?? 15000
    this.now = options.now ?? Date.now
    this.userAgent = options.userAgent ?? 'dsh-github-plugin-manager/0.1.2'
    this.apiMirrors = options.apiMirrors ?? (() => [])
    this.cache = new Map()
  }

  _apiMirrorCandidates(officialUrl, pathname) {
    let mirrors = []
    try {
      const value = this.apiMirrors()
      if (Array.isArray(value)) mirrors = value
    } catch {
      mirrors = []
    }
    const candidates = []
    const seen = new Set()
    for (const mirror of mirrors.slice(0, 8)) {
      const url = mirrorApiUrl(mirror, officialUrl, pathname)
      if (url === null || url === officialUrl || seen.has(url)) continue
      seen.add(url)
      candidates.push(url)
    }
    return candidates
  }

  /**
   * One JSON request against one API base URL. Returns { nullValue: true } when the
   * caller's nullOn status applies, otherwise { data, etag }.
   */
  async _requestJsonAt(url, headers, options, timeoutMs, cached) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const signal = options.signal === undefined ? controller.signal : AbortSignal.any([controller.signal, options.signal])
    let response
    try {
      response = await this.fetchFn(url, { method: 'GET', headers, signal, redirect: 'follow' })
    } catch (error) {
      const timedOut = controller.signal.aborted
      throw new PluginError(
        ERROR_CODES.NETWORK_FAILED,
        timedOut
          ? `GitHub API request timed out after ${timeoutMs} ms`
          : `GitHub API network request failed: ${auditText(error instanceof Error ? error.message : String(error), 300)}`,
        { stage: 'github-api', reason: timedOut ? 'timeout' : 'network-error' },
        { cause: error },
      )
    } finally {
      clearTimeout(timer)
    }

    const status = response.status
    const remaining = response.headers?.get?.('x-ratelimit-remaining') ?? null
    const resetEpoch = Number(response.headers?.get?.('x-ratelimit-reset') ?? Number.NaN)
    const retryAfterSec = Number(response.headers?.get?.('retry-after') ?? Number.NaN)
    if (status === 429 || (status === 403 && (remaining === '0' || Number.isFinite(retryAfterSec)))) {
      const resetMs = Number.isFinite(resetEpoch) ? resetEpoch * 1000 : Number.isFinite(retryAfterSec) ? this.now() + retryAfterSec * 1000 : null
      const resetAt = resetMs === null ? null : new Date(resetMs).toISOString()
      throw new PluginError(
        ERROR_CODES.GITHUB_RATE_LIMITED,
        resetAt === null
          ? 'GitHub API rate limit reached; wait before retrying'
          : `GitHub API rate limit reached; retry after ${resetAt}`,
        { status, resetAt },
      )
    }
    if (options.nullOn?.includes(status)) {
      await response.body?.cancel?.().catch?.(() => {})
      return { nullValue: true }
    }
    if (status === 304 && cached !== undefined) return { data: cached.data, etag: cached.etag ?? null }
    if (status === 401 || status === 403) {
      throw new PluginError(ERROR_CODES.GITHUB_ACCESS_DENIED, 'GitHub denied the unauthenticated API request', { status })
    }
    if (!response.ok) {
      let body = ''
      try {
        body = await response.text()
      } catch {
        // The status is enough for the stable failure below.
      }
      throw new PluginError(
        ERROR_CODES.GITHUB_API_ERROR,
        `GitHub API returned HTTP ${status}`,
        { status, response: auditText(body, 500) },
      )
    }
    let text
    try {
      text = await response.text()
    } catch (error) {
      throw new PluginError(
        ERROR_CODES.NETWORK_FAILED,
        'GitHub API response body could not be read',
        { stage: 'github-api', reason: 'network-error' },
        { cause: error },
      )
    }
    if (Buffer.byteLength(text, 'utf8') > 4 * 1024 * 1024) {
      throw new PluginError(ERROR_CODES.GITHUB_API_ERROR, 'GitHub API response was unexpectedly large', { status })
    }
    let data
    try {
      data = JSON.parse(text)
    } catch {
      throw new PluginError(ERROR_CODES.GITHUB_API_ERROR, 'GitHub API returned a non-JSON response', { status })
    }
    return { data, etag: response.headers?.get?.('etag') ?? null }
  }

  /**
   * Request one GitHub API pathname. Configured API mirrors are asked first in order;
   * failures (network, rate limit, refusal, 404, non-JSON) fall through to the next
   * mirror and finally to the official GitHub API base.
   * @param {string} pathname
   * @param {{ signal?: AbortSignal, nullOn?: readonly number[] }} [options]
   */
  async requestJson(pathname, options = {}) {
    const officialUrl = new URL(pathname, `${this.apiBase}/`).href
    const cached = this.cache.get(officialUrl)
    const candidates = [...this._apiMirrorCandidates(officialUrl, pathname), officialUrl]
    let lastError = null
    for (let index = 0; index < candidates.length; index += 1) {
      const url = candidates[index]
      const isOfficial = index === candidates.length - 1
      const headers = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': this.userAgent,
      }
      if (cached?.etag) headers['If-None-Match'] = cached.etag
      const timeoutMs = isOfficial ? this.timeoutMs : Math.min(this.timeoutMs, 8000)
      try {
        const outcome = await this._requestJsonAt(url, headers, options, timeoutMs, cached)
        if (outcome.nullValue === true) {
          if (isOfficial) return null
          continue
        }
        if (outcome.etag) {
          if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value)
          this.cache.set(officialUrl, { etag: outcome.etag, data: outcome.data })
        }
        return outcome.data
      } catch (error) {
        lastError = error
        if (isOfficial || options.signal?.aborted === true) throw error
        // As API mirrors do not always proxy api.github.com, invisible failures fall through.
      }
    }
    throw lastError ?? new PluginError(ERROR_CODES.NETWORK_FAILED, 'GitHub API request failed')
  }

  /** @param {import('./url.js').GitHubRepository} repo */
  async getRepository(repo) {
    let data
    try {
      data = await this.requestJson(`/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`, { nullOn: [404] })
    } catch (error) {
      if (error instanceof PluginError && error.code === ERROR_CODES.GITHUB_ACCESS_DENIED) throw notFoundOrDenied()
      throw error
    }
    if (data === null || data.private === true || typeof data.default_branch !== 'string') {
      throw notFoundOrDenied()
    }
    const owner = data.owner?.login
    const name = data.name
    if (typeof owner !== 'string' || typeof name !== 'string'
      || owner.toLowerCase() !== repo.owner.toLowerCase() || name.toLowerCase() !== repo.repo.toLowerCase()) {
      throw notFoundOrDenied('GitHub repository identity changed or did not match the requested URL')
    }
    return {
      owner: repo.owner,
      repo: repo.repo,
      defaultBranch: data.default_branch,
      canonicalRepoUrl: repo.canonicalRepoUrl,
      description: typeof data.description === 'string' ? data.description : null,
    }
  }

  /**
   * Read one text file at a repository revision through the public Contents API.
   * Missing or non-file entries return null so callers can report their own refusal.
   * @param {import('./url.js').GitHubRepository} repo
   * @param {string} ref
   * @param {string} filePath
   * @param {{ maxBytes?: number, signal?: AbortSignal }} [options]
   */
  async getRepositoryFile(repo, ref, filePath, options = {}) {
    if (typeof ref !== 'string' || ref === '' || /[\u0000\r\n]/.test(ref)) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'A repository revision is required to read a file')
    }
    if (
      typeof filePath !== 'string' || filePath === '' || filePath.startsWith('/')
      || filePath.includes('\\') || filePath.includes('\u0000')
    ) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Repository file path must be a relative POSIX path')
    }
    const segments = filePath.split('/')
    if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Repository file path must be a normalized relative POSIX path')
    }
    const encodedPath = segments.map(encodeURIComponent).join('/')
    let data
    try {
      data = await this.requestJson(
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
        {
          nullOn: [404],
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        },
      )
    } catch (error) {
      if (error instanceof PluginError && error.code === ERROR_CODES.GITHUB_ACCESS_DENIED) {
        throw notFoundOrDenied('GitHub repository file was not found or is not accessible without credentials')
      }
      throw error
    }
    if (data === null || data.type !== 'file') return null
    if (data.encoding !== 'base64' || typeof data.content !== 'string') {
      throw new PluginError(ERROR_CODES.GITHUB_API_ERROR, 'GitHub Contents API returned an unsupported file payload', { file: filePath })
    }
    const bytes = Buffer.from(data.content, 'base64')
    const maxBytes = options.maxBytes ?? 2 * 1024 * 1024
    if (bytes.byteLength > maxBytes) {
      throw new PluginError(
        ERROR_CODES.GITHUB_API_ERROR,
        'Repository file exceeds the allowed size',
        { file: filePath, size: bytes.byteLength, maxBytes },
      )
    }
    return {
      path: filePath,
      sha: typeof data.sha === 'string' ? data.sha : null,
      size: bytes.byteLength,
      bytes,
      content: bytes.toString('utf8'),
    }
  }

  /**
   * Resolve a branch, tag, release tag, short commit, or full commit to a full SHA-1.
   * @param {import('./url.js').GitHubRepository} repo
   * @param {string} ref
   * @param {string} [notFoundCode]
   */
  async resolveCommit(repo, ref, notFoundCode = ERROR_CODES.REF_NOT_FOUND) {
    const encodedRef = ref.split('/').map(encodeURIComponent).join('/')
    let data
    try {
      data = await this.requestJson(
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/commits/${encodedRef}`,
        { nullOn: [404, 422] },
      )
    } catch (error) {
      if (error instanceof PluginError && error.code === ERROR_CODES.GITHUB_ACCESS_DENIED) {
        throw notFoundOrDenied()
      }
      throw error
    }
    if (data === null) throw new PluginError(notFoundCode, `GitHub ref was not found: ${ref}`, { ref })
    const sha = data?.sha
    if (typeof sha !== 'string' || !FULL_SHA.test(sha.toLowerCase())) {
      throw new PluginError(ERROR_CODES.GITHUB_API_ERROR, 'GitHub returned an invalid commit identifier')
    }
    return sha.toLowerCase()
  }

  /** @param {import('./url.js').GitHubRepository} repo */
  async getLatestRelease(repo) {
    let data
    try {
      data = await this.requestJson(
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/releases/latest`,
        { nullOn: [404] },
      )
    } catch (error) {
      if (error instanceof PluginError && error.code === ERROR_CODES.GITHUB_ACCESS_DENIED) throw notFoundOrDenied()
      throw error
    }
    if (data === null || typeof data.tag_name !== 'string' || data.tag_name === '') {
      throw new PluginError(ERROR_CODES.RELEASE_NOT_FOUND, 'GitHub repository has no published latest release')
    }
    return data
  }

  /**
   * @param {import('./url.js').GitHubRepository} repo
   * @param {string} tag
   */
  async getReleaseByTag(repo, tag) {
    let data
    try {
      data = await this.requestJson(
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/releases/tags/${encodeURIComponent(tag)}`,
        { nullOn: [404] },
      )
    } catch (error) {
      if (error instanceof PluginError && error.code === ERROR_CODES.GITHUB_ACCESS_DENIED) throw notFoundOrDenied()
      throw error
    }
    if (data === null) throw new PluginError(ERROR_CODES.RELEASE_NOT_FOUND, `GitHub release was not found: ${tag}`, { tag })
    return data
  }

  /**
   * List published releases for version selection. Returns an empty list when none exist.
   * @param {import('./url.js').GitHubRepository} repo
   */
  async listReleases(repo) {
    let data
    try {
      data = await this.requestJson(
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/releases?per_page=100`,
        { nullOn: [404] },
      )
    } catch (error) {
      if (error instanceof PluginError && error.code === ERROR_CODES.GITHUB_ACCESS_DENIED) throw notFoundOrDenied()
      throw error
    }
    if (!Array.isArray(data)) return []
    return data
      .filter(release => release !== null && typeof release === 'object' && typeof release.tag_name === 'string' && release.tag_name !== '')
      .map(release => ({
        tag: release.tag_name,
        name: typeof release.name === 'string' && release.name !== '' ? release.name : release.tag_name,
        publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
        prerelease: release.prerelease === true,
        draft: release.draft === true,
        assets: Array.isArray(release.assets) ? release.assets : [],
      }))
  }

  /**
   * List repository tags for source version selection.
   * @param {import('./url.js').GitHubRepository} repo
   */
  async listTags(repo) {
    let data
    try {
      data = await this.requestJson(
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/tags?per_page=100`,
        { nullOn: [404] },
      )
    } catch (error) {
      if (error instanceof PluginError && error.code === ERROR_CODES.GITHUB_ACCESS_DENIED) throw notFoundOrDenied()
      throw error
    }
    if (!Array.isArray(data)) return []
    return data
      .filter(tag => tag !== null && typeof tag === 'object' && typeof tag.name === 'string' && tag.name !== '')
      .map(tag => ({ name: tag.name, commit: typeof tag.commit?.sha === 'string' ? tag.commit.sha : null }))
  }

  /**
   * List repository branches for source version selection.
   * @param {import('./url.js').GitHubRepository} repo
   */
  async listBranches(repo) {
    let data
    try {
      data = await this.requestJson(
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/branches?per_page=100`,
        { nullOn: [404] },
      )
    } catch (error) {
      if (error instanceof PluginError && error.code === ERROR_CODES.GITHUB_ACCESS_DENIED) throw notFoundOrDenied()
      throw error
    }
    if (!Array.isArray(data)) return []
    return data
      .filter(branch => branch !== null && typeof branch === 'object' && typeof branch.name === 'string' && branch.name !== '')
      .map(branch => ({ name: branch.name, commit: typeof branch.commit?.sha === 'string' ? branch.commit.sha : null }))
  }
}
