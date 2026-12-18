import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { RPC_PATH, handleRpcRequest } from '../../src/rpc.js'
import { ManagerStore } from '../../src/store.js'
import { buildNpmRegistryRecord, normalizeNpmRegistryUrl } from '../../src/npm-registries.js'
import { createMemoryDomain, fakeGitHub, FakePluginManager } from '../helpers.js'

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
    profile: { dir: 'unused', packageManager: undefined },
    runtimeVersion: '0.3.0-rc.2',
    clock: () => now,
    confirmationTtlMs: 60000,
    preflightInstallFn: async () => { throw new Error('not used') },
    preflightBackfillFn: async () => { throw new Error('not used') },
    preflightGitHubFn: async () => { throw new Error('not used') },
  })
  return { controller, store, manager, domain }
}

test('normalizeNpmRegistryUrl accepts http(s) URLs and rejects credentials and bad protocols', () => {
  assert.equal(normalizeNpmRegistryUrl('https://registry.npmmirror.com'), 'https://registry.npmmirror.com/')
  assert.equal(normalizeNpmRegistryUrl(' http://127.0.0.1:4873/npm/ '), 'http://127.0.0.1:4873/npm/')
  assert.throws(() => normalizeNpmRegistryUrl('ftp://example.com/'), /http or https/)
  assert.throws(() => normalizeNpmRegistryUrl('https://user:pass@example.com/'), /credentials/)
  assert.throws(() => normalizeNpmRegistryUrl('https://example.com/?x=1'), /query or fragment/)
  assert.throws(() => normalizeNpmRegistryUrl(''), /empty/)
})

test('buildNpmRegistryRecord fills a name from the URL and keeps order on edit', () => {
  const created = buildNpmRegistryRecord({ url: 'https://registry.npmmirror.com', enabled: true }, { now: '2026-12-16T00:00:00.000Z' })
  assert.equal(created.name, 'registry.npmmirror.com')
  assert.equal(created.url, 'https://registry.npmmirror.com/')
  const edited = buildNpmRegistryRecord({ name: 'Mirror', url: 'https://registry.npmmirror.com/', enabled: false }, { existing: { ...created, order: 3 }, now: '2026-12-17T00:00:00.000Z' })
  assert.equal(edited.id, created.id)
  assert.equal(edited.order, 3)
  assert.equal(edited.enabled, false)
  assert.equal(edited.name, 'Mirror')
})

test('npm registries seed defaults once and support create, edit, toggle, reorder, and delete', async () => {
  const t = setup()
  const seeded = await t.controller.listNpmRegistries()
  assert.deepEqual(seeded.map(record => record.url), ['https://registry.npmjs.org/', 'https://registry.npmmirror.com/'])
  assert.deepEqual(seeded.map(record => record.order), [1, 2])
  assert.equal((await t.controller.listNpmRegistries()).length, 2, 'seeding is idempotent')

  const added = await t.controller.saveNpmRegistry({ url: 'https://npm.example.test', name: 'Example' })
  assert.equal(added.order, 3)
  await assert.rejects(t.controller.saveNpmRegistry({ url: 'https://npm.example.test/' }), /already configured/)

  const edited = await t.controller.saveNpmRegistry({ id: added.id, name: 'Renamed', enabled: false })
  assert.equal(edited.name, 'Renamed')
  assert.equal(edited.enabled, false)
  assert.equal(edited.order, 3)

  const ordered = await t.controller.reorderNpmRegistries({ ids: [added.id, seeded[1].id, seeded[0].id] })
  assert.deepEqual(ordered.map(record => record.id), [added.id, seeded[1].id, seeded[0].id])
  assert.deepEqual(ordered.map(record => record.order), [1, 2, 3])
  await assert.rejects(t.controller.reorderNpmRegistries({ ids: [added.id] }), /every configured/)

  const removed = await t.controller.deleteNpmRegistry({ id: added.id })
  assert.equal(removed.deleted, true)
  assert.equal((await t.controller.listNpmRegistries()).length, 2)
})

test('npm metadata queries try enabled registries in configured order and skip disabled ones', async () => {
  const calls = []
  const fetchFn = async url => {
    calls.push(String(url))
    return new Response(JSON.stringify({ name: 'demo', 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { name: 'demo', version: '1.0.0', dsh: { bundle: {} } } } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const t = setup({ npmFetchFn: fetchFn })
  const seeded = await t.controller.listNpmRegistries()
  await t.controller.saveNpmRegistry({ id: seeded[0].id, enabled: false })
  const result = await t.controller.listRegistryOptions({ packageName: 'demo' })
  assert.equal(result.registry, 'https://registry.npmmirror.com/')
  assert.deepEqual(calls, ['https://registry.npmmirror.com/demo'])
})

test('registry installs pass the resolved registry to the native plugin manager', async () => {
  const manifest = { name: 'demo', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }
  const fetchFn = async () => new Response(JSON.stringify({ name: 'demo', 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': manifest } }), { status: 200, headers: { 'content-type': 'application/json' } })
  const manager = new FakePluginManager({ bundles: [] })
  const t = setup({ manager, npmFetchFn: fetchFn })
  const planned = await t.controller.planInstall({ packageName: 'demo' })
  assert.equal(planned.plan.registry, 'https://registry.npmjs.org/')
  await t.controller.confirmInstall(planned.confirmationToken)
  const installCall = manager.calls.find(call => call.method === 'installBundle')
  assert.equal(installCall.options.registry, 'https://registry.npmjs.org/')
})

test('npm registry actions are exposed over the authenticated RPC route', async () => {
  const calls = []
  const controller = {
    runtimeVersion: 'test',
    async listNpmRegistries() { return [{ id: 'a', url: 'https://registry.npmjs.org/' }] },
    async saveNpmRegistry(input) { calls.push(['save', input]); return { id: 'b', ...input } },
    async deleteNpmRegistry(input) { calls.push(['delete', input]); return { id: input.id, deleted: true } },
    async reorderNpmRegistries(input) { calls.push(['reorder', input]); return [] },
  }
  const request = body => new Request('http://127.0.0.1' + RPC_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const listed = await (await handleRpcRequest(request({ action: 'npm-registries' }), controller)).json()
  assert.equal(listed.ok, true)
  assert.equal(listed.result[0].id, 'a')
  await handleRpcRequest(request({ action: 'save-npm-registry', id: 'a', name: 'N', url: 'https://registry.npmjs.org/', enabled: true, ignored: true }), controller)
  await handleRpcRequest(request({ action: 'delete-npm-registry', id: 'a' }), controller)
  await handleRpcRequest(request({ action: 'reorder-npm-registries', ids: ['a', 'b'] }), controller)
  assert.deepEqual(calls, [
    ['save', { id: 'a', name: 'N', url: 'https://registry.npmjs.org/', enabled: true }],
    ['delete', { id: 'a' }],
    ['reorder', { ids: ['a', 'b'] }],
  ])
})
