import { createHash } from 'node:crypto'
import path from 'node:path'

/** Recursively stable JSON for digests. Arrays preserve their order. */
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter(key => value[key] !== undefined).sort()
    return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return 'null'
}

/** SHA-256 hex digest. */
export function digest(value) {
  const text = typeof value === 'string' ? value : canonicalJson(value)
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Whether value is a plain JSON object. */
export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Limit text to its final max characters, marking truncation. */
export function tailText(value, max = 4000) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  if (text.length <= max) return text
  return `…${text.slice(-(max - 1))}`
}

/** Remove common credential-bearing URL forms from diagnostics kept by the plugin. */
export function redactSecrets(value) {
  return String(value ?? '')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:token|access_token|sig|signature|key|password)=)[^&#\s]+/gi, '$1[redacted]')
    .replace(/(\b(?:authorization|bearer)\s*[:=]?\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
}

/** Bound and redact a diagnostic before storing it in the audit ledger. */
export function auditText(value, max = 4000) {
  return tailText(redactSecrets(value), max)
}

/** ISO timestamp from a clock, always UTC. */
export function isoNow(clock) {
  return new Date(clock()).toISOString()
}

/** Normalize package.json author without guessing from unrelated fields. */
export function normalizeAuthor(author) {
  if (typeof author === 'string') return author.trim() || null
  if (isPlainObject(author) && typeof author.name === 'string') return author.name.trim() || null
  return null
}

/** Normalize the common repository forms without turning them into a GitHub URL here. */
export function repositoryUrlOf(value) {
  if (typeof value === 'string') return value.trim() || null
  if (isPlainObject(value) && typeof value.url === 'string') return value.url.trim() || null
  return null
}

/** Metadata read from a package manifest; missing fields remain null. */
export function metadataOf(manifest) {
  return {
    name: typeof manifest?.name === 'string' ? manifest.name : null,
    version: typeof manifest?.version === 'string' ? manifest.version : null,
    description: typeof manifest?.description === 'string' ? manifest.description : null,
    author: normalizeAuthor(manifest?.author),
    repository: repositoryUrlOf(manifest?.repository),
    homepage: typeof manifest?.homepage === 'string' ? manifest.homepage.trim() || null : null,
  }
}

/**
 * Whether child resolves within parent. Windows checks are case-insensitive and treat both
 * separators as path separators through the platform path implementation.
 */
export function isPathWithin(parent, child, platform = process.platform) {
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  let base = pathApi.resolve(parent)
  let candidate = pathApi.resolve(child)
  if (platform === 'win32') {
    base = base.toLowerCase()
    candidate = candidate.toLowerCase()
  }
  const relative = pathApi.relative(base, candidate)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(relative))
}

/** Safe display form of an input URL for audit records; strips credentials, query, and fragment. */
export function safeAuditUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value.trim())
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

/** Normalize Windows separators for use in POSIX-like file dependency specifiers. */
export function toSpecifierPath(value) {
  return value.replaceAll('\\', '/')
}

/** Check a delayed promise while preserving the original reason. */
export function withTimeout(promise, timeoutMs, onTimeout) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}
