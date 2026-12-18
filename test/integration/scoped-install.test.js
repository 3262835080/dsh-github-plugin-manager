import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { ERROR_CODES } from '../../src/errors.js'
import { ManagerStore, sourceStorageKey } from '../../src/store.js'
import {
  createMemoryDomain, fakeGitHub, FakePluginManager, samplePreflight,
} from '../helpers.js'

const sha = '1234567890abcdef1234567890abcdef12345678'
const repoUrl = 'https://github.com/example/github-fixture-plugin'

function setup(overrides = {}) {
  let now = Date.parse('2026-12-16T03:00:00.000Z')
  const domain = overrides.domain ?? createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => now })
  const manager = overrides.manager ?? new FakePluginManager({ bundles: [] })
  const github = overrides.github ?? fakeGitHub({ commit: sha })
  const controller = new GitHubPluginManager({
    pluginManager: manager,
    store,
    github,
    commands: { async run() { throw new Error('unexpected real subprocess call') } },
    profile: overrides.profile ?? { dir: 'unused', packageManager: undefined },
    runtimeVersion: '0.3.0-rc.2',
    clock: () => now,
    confirmationTtlMs: 60000,
    preflightInstallFn: overrides.preflightInstallFn ?? (async () => samplePreflight({ name: '@duke-dsh-plugins/dsh-agent-approval', version: '1.13.1' })),
    preflightBackfillFn: async () => ({ package: { name: 'registry-plugin', version: '1.0.0', metadata: { name: 'registry-plugin', version: '1.0.0', description: 'Fixture', author: null, repository: null, homepage: null } }, patches: [], scriptRisks: [] }),
    preflightGitHubFn: async () => samplePreflight(),
  })
  return { controller, manager, store, domain, github }
}

test('scoped bundle names map to path-safe source storage keys and round-trip through the store', async () => {
  const name = '@duke-dsh-plugins/dsh-agent-approval'
  const key = sourceStorageKey(name)
  assert.match(key, /^[a-zA-Z0-9_-]+$/)
  assert.equal(sourceStorageKey('plain-plugin'), 'plain-plugin')
  const domain = createMemoryDomain()
  const store = new ManagerStore(domain)
  const record = {
    bundleName: name,
    packageName: name,
    canonicalRepoUrl: 'https://github.com/MoonlitDropOfBlood/dsh-agent-approval',
    owner: 'MoonlitDropOfBlood',
    repo: 'dsh-agent-approval',
    subdirectory: '',
    sourceKind: 'github-install',
    managed: true,
    selector: { kind: 'release', value: 'v1.13.1' },
    commit: sha,
    tag: 'v1.13.1',
    manifestVersion: '1.13.1',
    installSpec: 'https://github.com/MoonlitDropOfBlood/dsh-agent-approval/releases/download/v1.13.1/duke-dsh-plugins-dsh-agent-approval-1.13.1.tgz',
    installedAt: '2026-12-16T12:00:00.000Z',
    sourceRecordedAt: '2026-12-16T12:00:00.000Z',
    updatedAt: '2026-12-16T12:00:00.000Z',
    verifiedAt: '2026-12-16T12:00:00.000Z',
    verification: {
      manifestName: name, manifestVersion: '1.13.1', installedVersion: '1.13.1', versionMatches: true,
      matchedBy: 'name-and-version', ref: 'v1.13.1', refKind: 'release',
    },
    metadata: { name, version: '1.13.1', description: null, author: null, repository: null, homepage: null },
  }
  await store.putSource(record)
  assert.deepEqual(store.getSource(name), record)
  assert.deepEqual(store.listSources().map(item => item.bundleName), [name])
  // Stored under the encoded key, not the raw scoped name.
  assert.equal(domain._dump('sources').some(([k]) => k === key), true)
  assert.equal(await store.deleteSource(name), true)
  assert.equal(store.getSource(name), undefined)
})

test('a scoped package install persists its source record instead of failing compensation', async () => {
  const t = setup()
  const planned = await t.controller.planInstall({ url: repoUrl })
  const confirmed = await t.controller.confirmInstall(planned.confirmationToken)
  assert.equal(confirmed.source.bundleName, '@duke-dsh-plugins/dsh-agent-approval')
  assert.equal(t.store.getSource('@duke-dsh-plugins/dsh-agent-approval').manifestVersion, '1.13.1')
  assert.equal(t.manager.calls.some(call => call.method === 'removeBundle'), false)
})

test('native install ECONNRESET diagnostics are classified as NETWORK_FAILED with log details', async () => {
  const diagnostic = '[WARN] HEAD https://github.com/x/y/releases/download/v1/x.tgz error (ECONNRESET). Will retry in 10 seconds.\n[WARN] HEAD ... error (ETIMEDOUT). Will retry in 1 minute. 1 retries left.\n[ERROR] fetch failed\nTypeError: fetch failed'
  const manager = new FakePluginManager({
    bundles: [],
    installBehavior: async () => ({
      changed: false, application: 'failed', stage: 'install', target: '@duke-dsh-plugins/dsh-agent-approval',
      error: { code: 'operation-error', diagnostic },
      packageResult: { exitCode: 1, output: diagnostic, truncated: false, logPath: '/test/log/net.log' },
    }),
  })
  const t = setup({ manager })
  const planned = await t.controller.planInstall({ url: repoUrl })
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken), error => {
    assert.equal(error.code, ERROR_CODES.NETWORK_FAILED)
    assert.equal(error.details.logPath, '/test/log/net.log')
    assert.match(error.message, /network/i)
    return true
  })
})
