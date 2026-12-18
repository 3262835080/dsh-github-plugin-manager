import { ERROR_CODES, PluginError, asPluginError, errorPayload } from './errors.js'
import { auditText, isPlainObject } from './util.js'

export const RPC_PATH = '/api/github-plugin-manager/rpc'
export const MAX_REQUEST_BYTES = 64 * 1024

function jsonResponse(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function pick(object, allowed) {
  return Object.fromEntries(allowed.filter(key => Object.hasOwn(object, key)).map(key => [key, object[key]]))
}

/**
 * Authenticated JSON action endpoint. Connection has already authenticated the owner
 * peer before this handler is invoked; there is no anonymous route here.
 *
 * @param {Request} request
 * @param {import('./controller.js').GitHubPluginManager} controller
 * @param {{ error?: (...args: any[]) => void }} [logger]
 */
export async function handleRpcRequest(request, controller, logger) {
  let body
  try {
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Content-Type must be application/json')
    }
    const text = await request.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_REQUEST_BYTES) {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Request body is too large')
    }
    try {
      body = JSON.parse(text)
    } catch {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Request body is not valid JSON')
    }
    if (!isPlainObject(body) || typeof body.action !== 'string') {
      throw new PluginError(ERROR_CODES.INVALID_INPUT, 'Request body must be an object with an action')
    }
    let value
    switch (body.action) {
      case 'health':
        value = { package: 'dsh-github-plugin-manager', phase: '1-2', runtimeVersion: controller.runtimeVersion }
        break
      case 'scan':
        value = await controller.scan()
        break
      case 'plan-install':
        value = await controller.planInstall(pick(body, ['url', 'packageName', 'version', 'refKind', 'ref', 'subdirectory', 'progressId', 'ignoreCompatibility']))
        break
      case 'confirm-install':
        value = await controller.confirmInstall(body.token, pick(body, ['progressId', 'ignoreCompatibility', 'approvedBuilds']))
        break
      case 'plan-update':
        value = await controller.planUpdate(pick(body, ['bundleName', 'version', 'installSource', 'ignoreCompatibility', 'progressId', 'url', 'refKind', 'ref', 'subdirectory']))
        break
      case 'confirm-update':
        value = await controller.confirmUpdate(body.token, pick(body, ['progressId', 'ignoreCompatibility', 'approvedBuilds']))
        break
      case 'plan-self-update':
        value = await controller.planSelfUpdate(pick(body, ['progressId', 'repoUrl', 'tag', 'allowPrerelease']))
        break
      case 'confirm-self-update':
        value = await controller.confirmSelfUpdate(body.token, pick(body, ['progressId']))
        break
      case 'list-update-targets':
        value = await controller.listUpdateTargets(pick(body, ['bundleName']))
        break
      case 'list-install-options':
        value = await controller.listInstallOptions(pick(body, ['url']))
        break
      case 'list-registry-options':
        value = await controller.listRegistryOptions(pick(body, ['packageName']))
        break
      case 'progress':
        value = controller.getProgress(body.id)
        break
      case 'plan-backfill':
        value = await controller.planBackfill(pick(body, ['bundleName', 'url', 'subdirectory', 'allowVersionMismatch', 'refKind', 'ref']))
        break
      case 'confirm-backfill':
        value = await controller.confirmBackfill(body.token)
        break
      case 'operations':
        value = controller.listOperations(typeof body.limit === 'number' ? body.limit : 100)
        break
      case 'sources':
        value = controller.listSources()
        break
      case 'mirrors':
        value = controller.listMirrors()
        break
      case 'save-mirror':
        value = await controller.saveMirror(pick(body, ['id', 'name', 'enabled', 'prefix', 'gitTemplate', 'downloadTemplate', 'apiTemplate']))
        break
      case 'delete-mirror':
        value = await controller.deleteMirror(pick(body, ['id']))
        break
      case 'reorder-mirrors':
        value = await controller.reorderMirrors(pick(body, ['ids']))
        break
      case 'npm-registries':
        value = await controller.listNpmRegistries()
        break
      case 'save-npm-registry':
        value = await controller.saveNpmRegistry(pick(body, ['id', 'name', 'url', 'enabled']))
        break
      case 'delete-npm-registry':
        value = await controller.deleteNpmRegistry(pick(body, ['id']))
        break
      case 'reorder-npm-registries':
        value = await controller.reorderNpmRegistries(pick(body, ['ids']))
        break
      case 'list-logs':
        value = await controller.listLogs(pick(body, ['limit']))
        break
      case 'read-log':
        value = await controller.readLog(pick(body, ['path', 'name', 'file', 'maxBytes']))
        break
      default:
        throw new PluginError(ERROR_CODES.INVALID_INPUT, `Unknown action: ${body.action.slice(0, 80)}`)
    }
    return jsonResponse(200, { ok: true, result: value })
  } catch (error) {
    const failure = asPluginError(error)
    if (failure.code === ERROR_CODES.INTERNAL_ERROR) {
      logger?.error?.('github-plugin-manager RPC internal error', auditText(failure.message, 1000))
    }
    return jsonResponse(200, { ok: false, error: errorPayload(failure) })
  }
}
