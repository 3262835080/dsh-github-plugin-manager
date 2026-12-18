import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { ERROR_CODES } from '../../src/errors.js'
import { RPC_PATH, handleRpcRequest } from '../../src/rpc.js'
import { ManagerStore } from '../../src/store.js'
import { createMemoryDomain, fakeGitHub, FakePluginManager } from '../helpers.js'

function packument(versions, tags = { latest: Object.keys(versions).at(-1) }) {
  return {
    name: '@xiaoso/dsh-tool-plus',
    'dist-tags': tags,
    versions: Object.fromEntries(Object.entries(versions).map(([version, manifest]) => [version, {
      name: '@xiaoso/dsh-tool-plus', version, ...manifest,
    }])),
  }
}

function npmFetch(packumentValue) {
  const calls = []
  const fetchFn = async (url) => {
    calls.push(url)
    if (String(url).includes('dsh-tool-plus')) {
      return new Response(JSON.stringify(packumentValue), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 404 })
  }
  fetchFn.calls = calls
  return fetchFn
}

function setup(overrides = {}) {
  let now = Date.parse('2026-12-16T03:00:00.000Z')
  const domain = createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => now })
  const manager = overrides.manager ?? new FakePluginManager({ bundles: [] })
  const controller = new GitHubPluginManager({
    pluginManager: manager,
    store,
    github: fakeGitHub(),
    npmFetchFn: overrides.npmFetchFn,
    commands: { async run() { throw new Error('unexpected subprocess call') } },
    profile: overrides.profile ?? { dir: 'unused', packageManager: undefined },
    runtimeVersion: '0.3.0-rc.2',
    clock: () => now,
    confirmationTtlMs: 60000,
    preflightInstallFn: async () => { throw new Error('not used') },
    preflightBackfillFn: async () => { throw new Error('not used') },
    preflightGitHubFn: async () => { throw new Error('not used') },
  })
  return { controller, manager, store }
}

const compatibleManifest = {
  description: 'Tool plus fixture',
  dsh: { bundle: { patch: './cordis.patch.yml' } },
  engines: { dsh: '>=0.3.0-0 <0.4.0-0' },
  repository: { type: 'git', url: 'git+https://github.com/xiaoso456/dsh-tool-plus.git' },
}

test('listRegistryOptions returns published versions with bundle and compatibility facts', async () => {
  const value = packument({
    '0.3.0': compatibleManifest,
    '0.3.1': compatibleManifest,
    '0.4.0-beta.0': { ...compatibleManifest, engines: { dsh: '>=0.4.0' } },
    '0.2.0': { description: 'old', dsh: {} },
  }, { latest: '0.3.1', beta: '0.4.0-beta.0' })
  const t = setup({ npmFetchFn: npmFetch(value) })
  const result = await t.controller.listRegistryOptions({ packageName: '@xiaoso/dsh-tool-plus' })
  assert.equal(result.packageName, '@xiaoso/dsh-tool-plus')
  assert.equal(result.registry, 'https://registry.npmjs.org/')
  assert.equal(result.latest, '0.3.1')
  assert.deepEqual(result.versions.map(version => version.version), ['0.4.0-beta.0', '0.3.1', '0.3.0', '0.2.0'])
  assert.equal(result.versions[0].prerelease, true)
  assert.equal(result.versions[0].bundle, true)
  assert.equal(result.versions[0].incompatible.requirements['engines.dsh'], '>=0.4.0')
  assert.equal(result.versions[3].bundle, false)
  assert.equal(result.versions[2].incompatible, null)
})

test('registry install plan selects the requested version, confirms via native install, and writes no GitHub source record', async () => {
  const value = packument({
    '0.3.0': compatibleManifest,
    '0.3.1': compatibleManifest,
  }, { latest: '0.3.1' })
  const t = setup({ npmFetchFn: npmFetch(value) })
  const planned = await t.controller.planInstall({ packageName: '@xiaoso/dsh-tool-plus', version: '0.3.1' })
  assert.equal(planned.plan.installSource, 'registry')
  assert.equal(planned.plan.installSpec, '@xiaoso/dsh-tool-plus@0.3.1')
  assert.equal(planned.plan.package.version, '0.3.1')
  assert.equal(planned.plan.registry, 'https://registry.npmjs.org/')
  assert.equal(t.manager.calls.length, 0)
  const confirmed = await t.controller.confirmInstall(planned.confirmationToken)
  assert.equal(t.manager.calls[0].method, 'installBundle')
  assert.equal(t.manager.calls[0].spec, '@xiaoso/dsh-tool-plus@0.3.1')
  assert.equal(confirmed.bundle.name, '@xiaoso/dsh-tool-plus')
  assert.equal(confirmed.bundle.version, '0.3.1')
  assert.equal(confirmed.source, null)
  assert.equal(t.store.getSource('@xiaoso/dsh-tool-plus'), undefined)
  assert.equal(t.store.getOperation(planned.operationId).status, 'succeeded')
})

test('registry install rejects incompatible versions unless compatibility is ignored and rejects non-bundle packages', async () => {
  const value = packument({
    '0.3.1': compatibleManifest,
    '0.4.0': { ...compatibleManifest, engines: { dsh: '>=0.4.0' } },
    '0.2.0': { description: 'not a bundle' },
  }, { latest: '0.4.0' })
  const t = setup({ npmFetchFn: npmFetch(value) })
  await assert.rejects(t.controller.planInstall({ packageName: '@xiaoso/dsh-tool-plus' }), error => error.code === ERROR_CODES.INCOMPATIBLE_DSH)
  await assert.rejects(t.controller.planInstall({ packageName: '@xiaoso/dsh-tool-plus', version: '0.2.0' }), error => error.code === ERROR_CODES.NOT_A_BUNDLE)
  const ignored = await t.controller.planInstall({ packageName: '@xiaoso/dsh-tool-plus', ignoreCompatibility: true })
  assert.equal(ignored.plan.package.version, '0.4.0')
  assert.equal(ignored.plan.compatibility.status, 'incompatible-ignored')
})

test('registry install rejects an invalid package name and the RPC route exposes the registry actions', async () => {
  const t = setup({ npmFetchFn: npmFetch(packument({ '0.3.1': compatibleManifest })) })
  await assert.rejects(t.controller.planInstall({ packageName: 'not a package name' }), error => error.code === ERROR_CODES.INVALID_INPUT)
  const calls = []
  const controller = {
    runtimeVersion: 'test',
    async listRegistryOptions(input) {
      calls.push(['listRegistryOptions', input])
      return { packageName: input.packageName, registry: 'https://registry.npmjs.org/', latest: '0.3.1', versions: [] }
    },
    async planInstall(input) {
      calls.push(['planInstall', input])
      return { plan: { installSource: 'registry' }, confirmationToken: 'token' }
    },
  }
  const listRequest = new Request('http://127.0.0.1' + RPC_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'list-registry-options', packageName: '@xiaoso/dsh-tool-plus', ignored: true }),
  })
  const listResponse = await handleRpcRequest(listRequest, controller)
  assert.equal(listResponse.status, 200)
  assert.equal((await listResponse.json()).ok, true)
  const planRequest = new Request('http://127.0.0.1' + RPC_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'plan-install', packageName: '@xiaoso/dsh-tool-plus', version: '0.3.1', ignored: true }),
  })
  const planResponse = await handleRpcRequest(planRequest, controller)
  assert.equal(planResponse.status, 200)
  assert.deepEqual(calls, [
    ['listRegistryOptions', { packageName: '@xiaoso/dsh-tool-plus' }],
    ['planInstall', { packageName: '@xiaoso/dsh-tool-plus', version: '0.3.1' }],
  ])
})
