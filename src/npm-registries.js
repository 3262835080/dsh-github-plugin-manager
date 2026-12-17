import { randomUUID } from 'node:crypto'
import { ERROR_CODES, PluginError } from './errors.js'
import { isPlainObject } from './util.js'

const MAX_REGISTRY_URL_LENGTH = 1024

/** Built-in npm registries used when the user has not configured any. */
export const DEFAULT_NPM_REGISTRIES = Object.freeze([
  Object.freeze({ id: 'npmjs', name: 'npm official', url: 'https://registry.npmjs.org/', enabled: true }),
  Object.freeze({ id: 'npmmirror', name: 'npmmirror', url: 'https://registry.npmmirror.com/', enabled: true }),
])

function invalidRegistry(message, details = {}) {
  return new PluginError(ERROR_CODES.INVALID_MIRROR, message, details)
}

/** Validate and normalize one npm registry URL (http/https, no credentials, trailing slash). */
export function normalizeNpmRegistryUrl(raw) {
  if (typeof raw !== 'string') throw invalidRegistry('npm registry URL must be a string')
  const value = raw.trim()
  if (value === '' || value.length > MAX_REGISTRY_URL_LENGTH) throw invalidRegistry('npm registry URL is empty or too long')
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) throw invalidRegistry('npm registry URL must not contain whitespace, control characters, or backslashes')
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw invalidRegistry('npm registry URL is not a valid http(s) URL')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw invalidRegistry('npm registry URL must use http or https')
  if (parsed.username !== '' || parsed.password !== '') throw invalidRegistry('npm registry URL must not contain credentials')
  if (parsed.search !== '' || parsed.hash !== '') throw invalidRegistry('npm registry URL must not contain a query or fragment')
  if (!parsed.pathname.endsWith('/')) parsed.pathname += '/'
  return parsed.href
}

function defaultNameFor(url) {
  try {
    return new URL(url).hostname || 'npm registry'
  } catch {
    return 'npm registry'
  }
}

function normalizeEnabled(value, fallback) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw invalidRegistry('enabled must be a boolean')
  return value
}

/** Build or update one persisted npm registry record from validated input. */
export function buildNpmRegistryRecord(input, options = {}) {
  if (!isPlainObject(input)) throw invalidRegistry('npm registry input must be an object')
  const existing = options.existing ?? null
  const now = options.now ?? new Date().toISOString()
  const has = key => Object.hasOwn(input, key)
  const url = has('url') ? normalizeNpmRegistryUrl(input.url) : existing?.url
  if (typeof url !== 'string' || url === '') throw invalidRegistry('npm registry URL is required')
  let name = existing?.name ?? ''
  if (has('name')) {
    if (typeof input.name !== 'string') throw invalidRegistry('npm registry name must be a string')
    name = input.name.trim()
  }
  if (name === '') name = defaultNameFor(url)
  if (name.length > 80) throw invalidRegistry('npm registry name is too long (maximum 80 characters)')
  const enabled = normalizeEnabled(input.enabled, existing?.enabled ?? true)
  return {
    id: existing?.id ?? randomUUID(),
    name,
    url,
    enabled,
    order: typeof existing?.order === 'number' ? existing.order : 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
}

/** Default records seeded into an empty npm registry table. */
export function defaultNpmRegistryRecords(now) {
  return DEFAULT_NPM_REGISTRIES.map((entry, index) => ({
    ...entry,
    order: index + 1,
    createdAt: now,
    updatedAt: now,
  }))
}
