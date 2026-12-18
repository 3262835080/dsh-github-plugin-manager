/**
 * Stable, serializable failures for the GitHub plugin manager.
 * Codes are part of the host RPC surface; user-facing UI text is added in a later phase.
 */

import { translateMessageToZh } from './error-messages.js'

export const ERROR_CODES = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_GITHUB_URL: 'INVALID_GITHUB_URL',
  INVALID_REF_KIND: 'INVALID_REF_KIND',
  INVALID_REF: 'INVALID_REF',
  REF_NOT_FOUND: 'REF_NOT_FOUND',
  RELEASE_NOT_FOUND: 'RELEASE_NOT_FOUND',
  NOT_FOUND: 'NOT_FOUND',
  INVALID_SUBDIRECTORY: 'INVALID_SUBDIRECTORY',
  INVALID_MIRROR: 'INVALID_MIRROR',
  PATH_OUTSIDE_ROOT: 'PATH_OUTSIDE_ROOT',
  HOST_RELOADED: 'HOST_RELOADED',

  REPOSITORY_NOT_FOUND_OR_ACCESS_DENIED: 'REPOSITORY_NOT_FOUND_OR_ACCESS_DENIED',
  GITHUB_ACCESS_DENIED: 'GITHUB_ACCESS_DENIED',
  GITHUB_RATE_LIMITED: 'GITHUB_RATE_LIMITED',
  GITHUB_API_ERROR: 'GITHUB_API_ERROR',
  NETWORK_FAILED: 'NETWORK_FAILED',

  STAGING_FAILED: 'STAGING_FAILED',
  INVALID_MANIFEST: 'INVALID_MANIFEST',
  NOT_A_BUNDLE: 'NOT_A_BUNDLE',
  PLATFORM_UNSUPPORTED: 'PLATFORM_UNSUPPORTED',
  INCOMPATIBLE_DSH: 'INCOMPATIBLE_DSH',
  DEPENDENCY_CHECK_UNAVAILABLE: 'DEPENDENCY_CHECK_UNAVAILABLE',
  DEPENDENCY_RESOLUTION_FAILED: 'DEPENDENCY_RESOLUTION_FAILED',

  ALREADY_INSTALLED: 'ALREADY_INSTALLED',
  UPDATE_NOT_ELIGIBLE: 'UPDATE_NOT_ELIGIBLE',
  UPDATE_UNAVAILABLE: 'UPDATE_UNAVAILABLE',
  CONFIRMATION_INVALID: 'CONFIRMATION_INVALID',
  CONFIRMATION_EXPIRED: 'CONFIRMATION_EXPIRED',
  CONFIRMATION_USED: 'CONFIRMATION_USED',
  CONFIRMATION_STATE_CHANGED: 'CONFIRMATION_STATE_CHANGED',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  BUILD_APPROVAL_REQUIRED: 'BUILD_APPROVAL_REQUIRED',
  COMPATIBILITY_EXEMPTION_REQUIRED: 'COMPATIBILITY_EXEMPTION_REQUIRED',

  NATIVE_INSTALL_FAILED: 'NATIVE_INSTALL_FAILED',
  NATIVE_UPDATE_FAILED: 'NATIVE_UPDATE_FAILED',
  NATIVE_REMOVE_FAILED: 'NATIVE_REMOVE_FAILED',
  ROLLBACK_FAILED: 'ROLLBACK_FAILED',
  SOURCE_RECORD_FAILED: 'SOURCE_RECORD_FAILED',

  BACKFILL_NOT_ELIGIBLE: 'BACKFILL_NOT_ELIGIBLE',
  BACKFILL_MISMATCH: 'BACKFILL_MISMATCH',
  BACKFILL_TARGET_NOT_INSTALLED: 'BACKFILL_TARGET_NOT_INSTALLED',
  RECOVERY_REQUIRED: 'RECOVERY_REQUIRED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
})

/** An expected refusal with a stable code and structured, secret-free context. */
export class PluginError extends Error {
  /**
   * @param {string} code Stable error code from ERROR_CODES.
   * @param {string} message Concise diagnostic.
   * @param {Record<string, unknown>} [details] JSON-serializable, bounded context.
   * @param {{ cause?: unknown }} [options]
   */
  constructor(code, message, details = {}, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'PluginError'
    this.code = code
    this.details = details
  }
}

/**
 * Preserve a PluginError; turn an unexpected error into a stable generic error.
 * @param {unknown} error
 * @param {string} [fallbackCode]
 * @param {string} [context]
 * @returns {PluginError}
 */
export function asPluginError(error, fallbackCode = ERROR_CODES.INTERNAL_ERROR, context = '') {
  if (error instanceof PluginError) return error
  if (error && typeof error === 'object' && (error.name === 'DomainError' || error.code === 'closed')
    && typeof error.message === 'string' && error.message.includes("' is closed")) {
    return new PluginError(
      ERROR_CODES.HOST_RELOADED,
      'The GitHub manager plugin was reloaded while this operation was in progress. Refresh the plugin list and check the operation record before retrying.',
      { stage: 'host-reload' },
      { cause: error },
    )
  }
  const message = error instanceof Error ? error.message : String(error)
  return new PluginError(fallbackCode, context ? `${context}: ${message}` : message, {}, { cause: error })
}

/**
 * Convert a filesystem failure into a classified error, keeping the OS code out of the message body.
 * @param {unknown} error
 * @param {string} what
 * @param {string} [stage]
 * @returns {PluginError}
 */
export function fsError(error, what, stage = 'filesystem') {
  if (error instanceof PluginError) return error
  /** @type {NodeJS.ErrnoException} */
  const candidate = /** @type {NodeJS.ErrnoException} */ (error)
  const code = candidate?.code
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return new PluginError(ERROR_CODES.PERMISSION_DENIED, `${what}: the Host process lacks permission`, { stage, osCode: code }, { cause: error })
  }
  return new PluginError(ERROR_CODES.STAGING_FAILED, `${what}: ${candidate?.message ?? String(error)}`, { stage, ...(code ? { osCode: code } : {}) }, { cause: error })
}

/**
 * Error payload safe to send over the authenticated JSON route.
 * @param {PluginError} error
 */
export function errorPayload(error) {
  const messageZh = translateMessageToZh(error.message)
  return {
    code: error.code,
    message: error.message,
    ...(messageZh !== null && messageZh !== error.message ? { messageZh } : {}),
    details: error.details,
  }
}
