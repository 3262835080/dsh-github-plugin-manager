import { readFile } from 'node:fs/promises'
import { createHostCommands } from './src/commands.js'
import { GitHubPluginManager } from './src/controller.js'
import { GitHubClient } from './src/github-client.js'
import { RPC_PATH, handleRpcRequest } from './src/rpc.js'
import { ManagerStore, managerDomainSpec } from './src/store.js'

export const name = 'github-plugin-manager'
export const inject = ['pluginManager', 'storageDomain', 'connection', 'profileContext', 'subprocess']

async function readRuntimeVersion(profile) {
  const manifest = JSON.parse(await readFile(profile.installAnchor, 'utf8'))
  if (typeof manifest?.version !== 'string' || manifest.version === '') {
    throw new Error('DSH installation manifest did not declare a runtime version')
  }
  return manifest.version
}

/**
 * Host entry for dsh-github-plugin-manager.
 * Public DSH pluginManager methods are the only way this plugin changes a Profile.
 */
export async function apply(ctx) {
  const domain = await ctx.storageDomain.open(managerDomainSpec)
  const store = new ManagerStore(domain)
  ctx.effect(() => () => domain.close(), 'github-plugin-manager: close storage domain')
  const runtimeVersion = await readRuntimeVersion(ctx.profileContext)
  const github = new GitHubClient({
    apiMirrors: () => store.listMirrors().filter(mirror => mirror.enabled === true && typeof mirror.apiTemplate === 'string' && mirror.apiTemplate !== ''),
  })
  const controller = new GitHubPluginManager({
    pluginManager: ctx.pluginManager,
    store,
    github,
    commands: createHostCommands(ctx.subprocess),
    profile: ctx.profileContext,
    runtimeVersion,
    logger: ctx.logger,
  })
  ctx.effect(() => () => controller.dispose(), 'github-plugin-manager: stop accepting work after dispose')
  await store.reconcileOnStartup()
  ctx.on('plugin-manager/changed', () => {
    controller.noteExternalChange()
  })
  for (const event of ['plugin-manager/install-log', 'plugin-manager/install-state', 'plugin-manager/update-state']) {
    ctx.on(event, payload => {
      try {
        controller.handleHostEvent(event, payload)
      } catch {
        // Progress forwarding must never break the Host plugin manager event pipeline.
      }
    })
  }
  ctx.effect(() => ctx.connection.fetch.register({
    path: RPC_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: request => handleRpcRequest(request, controller, ctx.logger),
  }), 'github-plugin-manager: authenticated RPC')
  ctx.logger?.info?.('github-plugin-manager: phase 1-2 host workflow ready')
}

export { GitHubPluginManager } from './src/controller.js'
export { RPC_PATH } from './src/rpc.js'
