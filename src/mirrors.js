import { randomUUID } from 'node:crypto'
import { ERROR_CODES, PluginError } from './errors.js'
import { isPlainObject } from './util.js'

const MAX_MIRROR_URL_LENGTH = 1024
const PLACEHOLDER_PATTERN = /\{([a-zA-Z]+)\}/g
const GIT_PLACEHOLDERS = new Set(['url', 'owner', 'repo', 'host'])
const DOWNLOAD_PLACEHOLDERS = new Set(['url', 'owner', 'repo', 'tag', 'file'])
const API_PLACEHOLDERS = new Set(['url', 'path'])

function invalidMirror(message, details = {}) {
  return new PluginError(ERROR_CODES.INVALID_MIRROR, message, details)
}

function sampleValues() {
  return {
    url: 'https://github.com/owner/repo',
    owner: 'owner',
    repo: 'repo',
    host: 'github.com',
    tag: 'v1.0.0',
    file: 'plugin-1.0.0.tgz',
    path: '/repos/owner/repo',
  }
}

function validateHttpUrl(value, label) {
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw invalidMirror(`${label} is not a valid http(s) URL`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw invalidMirror(`${label} must use http or https`)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw invalidMirror(`${label} must not contain credentials`)
  }
  return parsed
}

/**
 * Validate and normalize a mirror proxy prefix, e.g. https://ghproxy.net/.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeMirrorPrefix(raw) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw invalidMirror('Mirror prefix must be a string')
  const value = raw.trim()
  if (value === '') return null
  if (value.length > MAX_MIRROR_URL_LENGTH) throw invalidMirror('Mirror prefix is too long')
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) throw invalidMirror('Mirror prefix must not contain whitespace, control characters, or backslashes')
  if (value.includes('{') || value.includes('}')) throw invalidMirror('Mirror prefix is a plain URL; put placeholders in the template fields instead')
  if (value.includes('#') || value.includes('?')) throw invalidMirror('Mirror prefix must not contain a query or fragment')
  const parsed = validateHttpUrl(value, 'Mirror prefix')
  let href = parsed.href
  if (!href.endsWith('/')) href += '/'
  return href
}

/**
 * Validate a template string containing supported placeholders.
 * @param {unknown} raw
 * @param {string} field
 * @param {ReadonlySet<string>} allowed
 * @returns {string | null}
 */
export function normalizeMirrorTemplate(raw, field, allowed) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw invalidMirror(`${field} must be a string`)
  const value = raw.trim()
  if (value === '') return null
  if (value.length > MAX_MIRROR_URL_LENGTH) throw invalidMirror(`${field} is too long`)
  if (/[\u0000-\u001f\u007f\s\\#]/.test(value)) throw invalidMirror(`${field} must not contain whitespace, control characters, backslashes, or fragments`)
  const remaining = value.replace(PLACEHOLDER_PATTERN, (match, name) => {
    if (!allowed.has(name)) throw invalidMirror(`Unsupported placeholder {${name}} in ${field}`)
    return 'placeholder'
  })
  if (remaining.includes('{') || remaining.includes('}')) throw invalidMirror(`Malformed placeholder in ${field}`)
  const names = new Set([...value.matchAll(PLACEHOLDER_PATTERN)].map(match => match[1]))
  if (names.size === 0) throw invalidMirror(`${field} must contain at least one placeholder`)
  if (field === 'gitTemplate' && !names.has('url') && !(names.has('owner') && names.has('repo'))) {
    throw invalidMirror('gitTemplate must contain {url} or both {owner} and {repo}')
  }
  if (field === 'downloadTemplate' && !names.has('url') && !(names.has('owner') && names.has('repo'))) {
    throw invalidMirror('downloadTemplate must contain {url} or both {owner} and {repo}')
  }
  if (field === 'apiTemplate' && !names.has('url') && !names.has('path')) {
    throw invalidMirror('apiTemplate must contain {url} or {path}')
  }
  const samples = sampleValues()
  const rendered = value.replace(PLACEHOLDER_PATTERN, (_match, name) => samples[name] ?? 'placeholder')
  validateHttpUrl(rendered, field)
  return value
}

function defaultMirrorName(source) {
  if (typeof source !== 'string') return 'mirror'
  const sample = source.replace(PLACEHOLDER_PATTERN, 'x')
  try {
    return new URL(sample).hostname || 'mirror'
  } catch {
    return 'mirror'
  }
}

function normalizeEnabled(value, fallback) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw invalidMirror('enabled must be a boolean')
  return value
}

/**
 * Build or update one persisted mirror record from validated user input.
 * @param {unknown} input
 * @param {{ existing?: any, now: string }} options
 */
export function buildMirrorRecord(input, options = {}) {
  if (!isPlainObject(input)) throw invalidMirror('Mirror input must be an object')
  const existing = options.existing ?? null
  const now = options.now ?? new Date().toISOString()
  const has = key => Object.hasOwn(input, key)
  const prefix = has('prefix') ? normalizeMirrorPrefix(input.prefix) : (existing?.prefix ?? null)
  const gitTemplate = has('gitTemplate')
    ? normalizeMirrorTemplate(input.gitTemplate, 'gitTemplate', GIT_PLACEHOLDERS)
    : (existing?.gitTemplate ?? null)
  const downloadTemplate = has('downloadTemplate')
    ? normalizeMirrorTemplate(input.downloadTemplate, 'downloadTemplate', DOWNLOAD_PLACEHOLDERS)
    : (existing?.downloadTemplate ?? null)
  const apiTemplate = has('apiTemplate')
    ? normalizeMirrorTemplate(input.apiTemplate, 'apiTemplate', API_PLACEHOLDERS)
    : (existing?.apiTemplate ?? null)
  if (prefix === null && gitTemplate === null && downloadTemplate === null && apiTemplate === null) {
    throw invalidMirror('A mirror needs a prefix URL or at least one template')
  }
  let name = existing?.name ?? ''
  if (has('name')) {
    if (typeof input.name !== 'string') throw invalidMirror('Mirror name must be a string')
    name = input.name.trim()
  }
  if (name === '') name = defaultMirrorName(prefix ?? gitTemplate ?? downloadTemplate ?? apiTemplate)
  if (name.length > 80) throw invalidMirror('Mirror name is too long (maximum 80 characters)')
  const enabled = normalizeEnabled(input.enabled, existing?.enabled ?? true)
  return {
    id: existing?.id ?? randomUUID(),
    name,
    enabled,
    prefix,
    gitTemplate,
    downloadTemplate,
    apiTemplate,
    order: typeof existing?.order === 'number' ? existing.order : 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
}

function renderTemplate(template, values) {
  const rendered = template.replace(PLACEHOLDER_PATTERN, (match, name) => {
    if (Object.hasOwn(values, name)) return values[name]
    return match
  })
  validateHttpUrl(rendered, 'Rendered mirror URL')
  return rendered
}

function templateFor(mirror, field) {
  if (!mirror || mirror.enabled === false) return null
  if (field === 'gitTemplate' && typeof mirror.gitTemplate === 'string' && mirror.gitTemplate !== '') return mirror.gitTemplate
  if (field === 'downloadTemplate' && typeof mirror.downloadTemplate === 'string' && mirror.downloadTemplate !== '') return mirror.downloadTemplate
  if (field === 'apiTemplate' && typeof mirror.apiTemplate === 'string' && mirror.apiTemplate !== '') return mirror.apiTemplate
  if ((field === 'gitTemplate' || field === 'downloadTemplate') && typeof mirror.prefix === 'string' && mirror.prefix !== '') {
    return `${mirror.prefix}{url}`
  }
  return null
}

/** Whether this mirror can rewrite Git repository URLs. */
export function mirrorHasGit(mirror) {
  return templateFor(mirror, 'gitTemplate') !== null
}

/** Whether this mirror can rewrite download (release asset / archive) URLs. */
export function mirrorHasDownload(mirror) {
  return templateFor(mirror, 'downloadTemplate') !== null
}

/** Whether this mirror can proxy GitHub API requests. */
export function mirrorHasApi(mirror) {
  return templateFor(mirror, 'apiTemplate') !== null
}

/**
 * Translate a GitHub repository clone URL through one mirror. Returns null when the
 * mirror has no Git capability or the rendered URL is invalid.
 * @param {any} mirror
 * @param {{ cloneUrl: string, owner: string, repo: string }} repo
 * @returns {string | null}
 */
export function mirrorGitUrl(mirror, repo) {
  const template = templateFor(mirror, 'gitTemplate')
  if (template === null) return null
  try {
    return renderTemplate(template, {
      url: repo.cloneUrl,
      owner: repo.owner,
      repo: repo.repo,
      host: 'github.com',
      path: `/${repo.owner}/${repo.repo}`,
    })
  } catch {
    return null
  }
}

/**
 * Translate a GitHub download URL (release asset, archive) through one mirror.
 * @param {any} mirror
 * @param {string} originalUrl
 * @param {{ owner?: string, repo?: string, tag?: string, file?: string }} [info]
 * @returns {string | null}
 */
export function mirrorDownloadUrl(mirror, originalUrl, info = {}) {
  const template = templateFor(mirror, 'downloadTemplate')
  if (template === null) return null
  try {
    return renderTemplate(template, {
      url: originalUrl,
      owner: info.owner ?? '',
      repo: info.repo ?? '',
      host: 'github.com',
      tag: info.tag ?? '',
      file: info.file ?? '',
    })
  } catch {
    return null
  }
}

/**
 * Translate a GitHub API URL through one mirror.
 * @param {any} mirror
 * @param {string} officialUrl
 * @param {string} pathnameWithQuery
 * @returns {string | null}
 */
export function mirrorApiUrl(mirror, officialUrl, pathnameWithQuery) {
  const template = templateFor(mirror, 'apiTemplate')
  if (template === null) return null
  try {
    const rendered = renderTemplate(template, { url: officialUrl, path: pathnameWithQuery })
    return rendered === officialUrl ? null : rendered
  } catch {
    return null
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function reverseTemplate(template, base) {
  const parts = template.split(/(\{[a-zA-Z]+\})/g)
  let pattern = '^'
  const names = []
  for (const part of parts) {
    const match = /^\{([a-zA-Z]+)\}$/.exec(part)
    if (match) {
      const name = match[1]
      if (name === 'url') pattern += '(https?://[^\\s]+)'
      else if (name === 'path') pattern += '(/[^?#]*)'
      else pattern += '([^/?#]+)'
      names.push(name)
    } else {
      pattern += escapeRegExp(part)
    }
  }
  pattern += '$'
  let result
  try {
    result = new RegExp(pattern).exec(base)
  } catch {
    return null
  }
  if (result === null) return null
  const values = {}
  for (let index = 0; index < names.length; index += 1) values[names[index]] = result[index + 1]
  if (typeof values.url === 'string' && values.url.startsWith('https://github.com/')) return values.url
  if (typeof values.owner === 'string' && typeof values.repo === 'string') {
    return `https://github.com/${values.owner}/${values.repo}${typeof values.path === 'string' ? values.path : ''}`
  }
  return null
}

/**
 * Reverse one mirror-translated URL back to its canonical github.com URL.
 * Handles an optional leading git+ prefix and preserves the fragment.
 * @param {string} url
 * @param {readonly any[]} mirrors
 * @returns {string | null}
 */
export function canonicalizeMirroredUrl(url, mirrors) {
  if (typeof url !== 'string' || url === '') return null
  const prefixed = /^git\+/i.test(url)
  const raw = prefixed ? url.slice(4) : url
  const hashAt = raw.indexOf('#')
  const base = hashAt === -1 ? raw : raw.slice(0, hashAt)
  const fragment = hashAt === -1 ? '' : raw.slice(hashAt)
  for (const mirror of mirrors ?? []) {
    if (!mirror || typeof mirror !== 'object') continue
    const templates = []
    if (typeof mirror.gitTemplate === 'string' && mirror.gitTemplate !== '') templates.push(mirror.gitTemplate)
    else if (typeof mirror.prefix === 'string' && mirror.prefix !== '') templates.push(`${mirror.prefix}{url}`)
    if (typeof mirror.downloadTemplate === 'string' && mirror.downloadTemplate !== '') templates.push(mirror.downloadTemplate)
    if (typeof mirror.apiTemplate === 'string' && mirror.apiTemplate !== '') templates.push(mirror.apiTemplate)
    for (const template of templates) {
      const canonical = reverseTemplate(template, base)
      if (canonical !== null) return `${prefixed ? 'git+' : ''}${canonical}${fragment}`
    }
  }
  return null
}

/**
 * Whether a URL looks like a GitHub-hosted URL (repository, release asset, or API).
 * @param {unknown} url
 */
export function isGitHubHostedUrl(url) {
  if (typeof url !== 'string') return false
  try {
    const parsed = new URL(url.replace(/^git\+/i, ''))
    return parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com'
  } catch {
    return false
  }
}

/**
 * Probe whether a translated download URL is served. Uses a ranged GET and cancels the
 * body immediately so only response headers matter. Never throws.
 * @param {typeof fetch} fetchFn
 * @param {string} url
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 */
export async function probeDownloadUrl(fetchFn, url, options = {}) {
  if (typeof fetchFn !== 'function') return { ok: false, status: null, error: 'fetch is unavailable' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000)
  const signal = options.signal === undefined ? controller.signal : AbortSignal.any([controller.signal, options.signal])
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { range: 'bytes=0-0', 'user-agent': 'dsh-github-plugin-manager/0.1.0' },
      redirect: 'follow',
      signal,
    })
    const status = response.status
    try {
      await response.body?.cancel?.()
    } catch {
      // Cancelling the probe body is best-effort.
    }
    return { ok: status >= 200 && status < 400, status, error: null }
  } catch (error) {
    return {
      ok: false,
      status: null,
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    clearTimeout(timer)
  }
}
