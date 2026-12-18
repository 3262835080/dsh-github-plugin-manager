import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { ERROR_CODES } from '../../src/errors.js'
import { RPC_PATH, handleRpcRequest } from '../../src/rpc.js'
import { ManagerStore } from '../../src/store.js'
import { createMemoryDomain, fakeGitHub, FakePluginManager, makeBundle } from '../helpers.js'

const selfTag = 'v0.2.0'
const selfVersion = '0.2.0'
const selfAsset = { name: 'dsh-github-plugin-manager-0.2.0.tgz', state: 'uploaded', browser_download_url: 'https://github.com/3262835080/dsh-github-plugin-manager/releases/download/v0.2.0/dsh-github-plugin-manager-0.2.0.tgz' }

function setup(overrides = {}) {
  let now = Date.parse('2026-12-18T04:00:00.000Z')
  const domain = createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => now })
  const self = makeBundle('dsh-github-plugin-manager', {
    version: overrides.selfVersion ?? '0.1.2',
    source: overrides.selfSource ?? 'file:C:/tmp/dsh-github-plugin-manager-0.1.2.tgz',
    removable: overrides.removable ?? true,
    official: false,
  })
  const manager = overrides.manager ?? new FakePluginManager({ bundles: [self] })
  const github = overrides.github ?? fakeGitHub({
    listReleases: async () => overrides.releases ?? [{ tag_name: selfTag, prerelease: false, draft: false, assets: [selfAsset] }],
    getReleaseByTag: async (_repo, tag) => {
      if (tag !== selfTag) { const e = new Error('not found'); e.code = 'RELEASE_NOT_FOUND'; throw e }
      return { tag_name: selfTag, prerelease: false, draft: false, assets: [selfAsset] }
    },
  })
  const controller = new GitHubPluginManager({
    pluginManager: manager,
    store,
    github,
    commands: { async run() { throw new Error('unexpected subprocess call') } },
    profile: { dir: 'unused', packageManager: undefined },
    runtimeVersion: '0.3.0-rc.2',
    clock: () => now,
    confirmationTtlMs: 60000,
    preflightInstallFn: async () => { throw new Error('not used') },
    preflightBackfillFn: async () => { throw new Error('not used') },
    preflightGitHubFn: async () => { throw new Error('not used') },
  })
  return { controller, manager, store }
}

test('planSelfUpdate offers the newest release package newer than the installed version', async () => {
  const t = setup()
  const planned = await t.controller.planSelfUpdate({})
  assert.equal(planned.plan.updateKind, 'self')
  assert.equal(planned.plan.bundleName, 'dsh-github-plugin-manager')
  assert.equal(planned.plan.fromVersion, '0.1.2')
  assert.equal(planned.plan.toVersion, '0.2.0')
  assert.equal(planned.plan.installSpec, selfAsset.browser_download_url)
  assert.ok(planned.plan.warnings.some(warning => warning.includes('restart')))
  assert.equal(t.store.getOperation(planned.operationId).kind, 'update')
})

test('planSelfUpdate is unavailable when only the installed version exists', async () => {
  const t = setup({ releases: [{ tag_name: 'v0.1.2', prerelease: false, draft: false, assets: [] }] })
  await assert.rejects(t.controller.planSelfUpdate({}), error => error.code === ERROR_CODES.UPDATE_UNAVAILABLE)
})

test('planSelfUpdate refuses a release without a matching tgz asset', async () => {
  const t = setup({ releases: [{ tag_name: 'v0.3.0', prerelease: false, draft: false, assets: [{ name: 'notes.md', state: 'uploaded', browser_download_url: 'https://example.com/notes.md' }] }] })
  await assert.rejects(t.controller.planSelfUpdate({}), error => error.code === ERROR_CODES.UPDATE_UNAVAILABLE && error.details.tag === 'v0.3.0')
})

test('confirmSelfUpdate removes the manager, installs the release package, and verifies', async () => {
  const calls = []
  const manager = new FakePluginManager({
    bundles: [makeBundle('dsh-github-plugin-manager', { version: '0.1.2', source: 'file:C:/tmp/old.tgz' })],
    installBehavior: (mgr, spec, options) => {
      calls.push({ spec, expected: options.expected })
      mgr.bundles = mgr.bundles.filter(b => b.name !== 'dsh-github-plugin-manager')
      mgr.bundles.push(makeBundle('dsh-github-plugin-manager', { version: '0.2.0', source: spec }))
      return { changed: true, application: 'applied', stage: 'enable', target: 'dsh-github-plugin-manager', enabled: true, bundle: 'dsh-github-plugin-manager', version: '0.2.0', packageResult: { exitCode: 0, output: 'ok', truncated: false, logPath: '/test/log.log' } }
    },
  })
  const t = setup({ manager })
  const planned = await t.controller.planSelfUpdate({})
  const confirmed = await t.controller.confirmSelfUpdate(planned.confirmationToken)
  assert.equal(confirmed.bundle.version, '0.2.0')
  assert.equal(confirmed.update.from, '0.1.2')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].expected, { name: 'dsh-github-plugin-manager', version: '0.2.0' })
  assert.equal(calls[0].spec, selfAsset.browser_download_url)
})

test('a failed self-update release install rolls back best-effort to an http previous source', async () => {
  const manager = new FakePluginManager({
    bundles: [makeBundle('dsh-github-plugin-manager', { version: '0.1.2', source: 'https://example.com/old/0.1.2.tgz' })],
    installBehavior: (mgr, spec, options) => {
      if (String(spec).includes('0.2.0')) {
        mgr.bundles = mgr.bundles.filter(b => b.name !== 'dsh-github-plugin-manager')
        return { changed: false, application: 'failed', stage: 'install', target: 'dsh-github-plugin-manager', error: { code: 'download-failed', diagnostic: 'ETIMEDOUT' }, packageResult: { exitCode: 1, output: 'x', truncated: false, logPath: '/l' } }
      }
      mgr.bundles.push(makeBundle('dsh-github-plugin-manager', { version: '0.1.2', source: spec }))
      return { changed: true, application: 'applied', stage: 'enable', target: 'dsh-github-plugin-manager', bundle: 'dsh-github-plugin-manager', version: '0.1.2', packageResult: { exitCode: 0, output: 'ok', truncated: false, logPath: '/l' } }
    },
  })
  const t = setup({ manager })
  const planned = await t.controller.planSelfUpdate({})
  await assert.rejects(t.controller.confirmSelfUpdate(planned.confirmationToken), error => error.code === ERROR_CODES.NATIVE_UPDATE_FAILED || error.code === ERROR_CODES.NETWORK_FAILED)
  const operation = t.store.getOperation(planned.operationId)
  assert.equal(operation.status, 'failed')
  assert.equal(operation.rollback.status, 'succeeded')
})

test('self-update actions are exposed over RPC', async () => {
  const controller = {
    runtimeVersion: 'test',
    async planSelfUpdate(input) { return { plan: { updateKind: 'self', bundleName: 'dsh-github-plugin-manager' }, confirmationToken: 'tok' } },
    async confirmSelfUpdate(token, options) { return { update: { from: '0.1.2', to: '0.2.0' } } },
  }
  const request = body => new Request('http://127.0.0.1' + RPC_PATH, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const planned = await (await handleRpcRequest(request({ action: 'plan-self-update', progressId: 'p1', ignored: true }), controller)).json()
  assert.equal(planned.ok, true)
  const confirmed = await (await handleRpcRequest(request({ action: 'confirm-self-update', token: 'tok' }), controller)).json()
  assert.equal(confirmed.ok, true)
})
