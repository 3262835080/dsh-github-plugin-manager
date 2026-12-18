import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { ERROR_CODES } from '../../src/errors.js'
import { ManagerStore } from '../../src/store.js'
import { preflightBackfillCandidate } from '../../src/staging.js'
import {
  createMemoryDomain, fakeGitHub, FakePluginManager, makeBundle, samplePreflight, temporaryDirectory, writeInstalledPlugin,
} from '../helpers.js'

const sha = '1234567890abcdef1234567890abcdef12345678'
const repoUrl = 'https://github.com/example/github-fixture-plugin'

function setupController(overrides = {}) {
  let now = Date.parse('2026-12-15T03:00:00.000Z')
  const domain = overrides.domain ?? createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => now })
  const manager = overrides.manager ?? new FakePluginManager({ bundles: [] })
  const github = overrides.github ?? fakeGitHub({ commit: sha })
  const preflightCalls = []
  const controller = new GitHubPluginManager({
    pluginManager: manager,
    store,
    github,
    commands: { async run() { throw new Error('unexpected real subprocess call') } },
    profile: overrides.profile ?? { dir: overrides.profileDir ?? 'unused', packageManager: undefined },
    runtimeVersion: '0.3.0-rc.2',
    clock: () => now,
    confirmationTtlMs: overrides.confirmationTtlMs ?? 60000,
    preflightInstallFn: overrides.preflightInstallFn ?? (async options => {
      preflightCalls.push(options)
      return samplePreflight()
    }),
    preflightBackfillFn: overrides.preflightBackfillFn ?? (async options => {
      preflightCalls.push(options)
      return { package: { name: 'registry-plugin', version: '1.0.0', metadata: { name: 'registry-plugin', version: '1.0.0', description: 'Fixture', author: null, repository: null, homepage: null } }, patches: [], scriptRisks: [] }
    }),
    preflightGitHubFn: overrides.preflightGitHubFn ?? (async options => {
      preflightCalls.push(options)
      return samplePreflight()
    }),
  })
  return {
    controller, manager, store, domain, github, preflightCalls,
    now: () => new Date(now).toISOString(),
    advance(ms) { now += ms },
  }
}

test('install plan is read-only until a valid one-time token is confirmed', async () => {
  const t = setupController()
  const planned = await t.controller.planInstall({ url: repoUrl })
  assert.equal(planned.plan.commit, sha)
  assert.equal(planned.plan.installSpec, `https://github.com/example/github-fixture-plugin.git#${sha}`)
  assert.equal(planned.plan.package.version, '1.2.3')
  assert.match(planned.confirmationToken, /^[A-Za-z0-9_-]{32}$/)
  assert.equal(t.manager.calls.length, 0)
  assert.equal(t.store.getOperation(planned.operationId).status, 'planned')
  assert.equal(JSON.stringify([...t.domain._dump('operations'), ...t.domain._dump('sources')]).includes(planned.confirmationToken), false)

  const confirmed = await t.controller.confirmInstall(planned.confirmationToken)
  assert.equal(t.manager.calls.length, 1)
  assert.deepEqual(t.manager.calls[0].options.expected, { name: 'github-fixture-plugin', version: '1.2.3' })
  assert.equal(t.manager.calls[0].options.approvedBuilds, undefined)
  assert.equal(confirmed.source.canonicalRepoUrl, repoUrl)
  assert.equal(confirmed.source.commit, sha)
  assert.equal(confirmed.source.installedAt, t.now())
  assert.equal(confirmed.source.installedAt, confirmed.source.sourceRecordedAt)
  assert.equal(confirmed.source.sourceKind, 'github-install')
  assert.equal(t.store.getOperation(planned.operationId).status, 'succeeded')
  assert.equal(t.store.getOperation(planned.operationId).rollback.status, 'not-needed')
  assert.equal(t.store.listSources().length, 1)
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken), error => error.code === ERROR_CODES.CONFIRMATION_USED)
})

test('a duplicate install is refused and audited without a native call', async () => {
  const manager = new FakePluginManager({ bundles: [makeBundle('github-fixture-plugin', { version: '1.0.0' })] })
  const t = setupController({ manager })
  await assert.rejects(t.controller.planInstall({ url: repoUrl }), error => error.code === ERROR_CODES.ALREADY_INSTALLED && Boolean(error.details.operationId))
  assert.equal(manager.calls.length, 0)
  const failed = t.store.listOperations()[0]
  assert.equal(failed.kind, 'install')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error.code, ERROR_CODES.ALREADY_INSTALLED)
  assert.equal(failed.rollback.status, 'not-needed')
})

test('expired, reused, and state-staled tokens cannot reach the native installer', async () => {
  const expired = setupController({ confirmationTtlMs: 100 })
  const first = await expired.controller.planInstall({ url: repoUrl })
  expired.advance(101)
  await assert.rejects(expired.controller.confirmInstall(first.confirmationToken), error => error.code === ERROR_CODES.CONFIRMATION_EXPIRED)
  assert.equal(expired.manager.calls.length, 0)
  assert.equal(expired.store.getOperation(first.operationId).status, 'expired')

  const changed = setupController()
  const second = await changed.controller.planInstall({ url: repoUrl })
  changed.manager.bundles.push(makeBundle('another-plugin'))
  await assert.rejects(changed.controller.confirmInstall(second.confirmationToken), error => error.code === ERROR_CODES.CONFIRMATION_STATE_CHANGED)
  assert.equal(changed.manager.calls.length, 0)
  assert.equal(changed.store.getOperation(second.operationId).status, 'expired')

  const epoch = setupController()
  const third = await epoch.controller.planInstall({ url: repoUrl })
  epoch.controller.noteExternalChange()
  await assert.rejects(epoch.controller.confirmInstall(third.confirmationToken), error => error.code === ERROR_CODES.CONFIRMATION_STATE_CHANGED)
  assert.equal(epoch.manager.calls.length, 0)
})

test('a failed activation that leaves an installed bundle triggers verified removeBundle compensation', async () => {
  const manager = new FakePluginManager({
    installBehavior: async (mgr, spec, options) => {
      const { name, version } = options.expected
      mgr.bundles.push(makeBundle(name, { version, enabled: false, source: spec }))
      return {
        changed: true, application: 'failed', stage: 'enable', target: name, enabled: false, bundle: name, version,
        error: { code: 'operation-error', diagnostic: 'activation failed' },
        packageResult: { exitCode: 0, output: 'activation failed', truncated: false, logPath: '/native/log/pnpm.log' },
      }
    },
  })
  const t = setupController({ manager })
  const planned = await t.controller.planInstall({ url: repoUrl })
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken), error => {
    assert.equal(error.code, ERROR_CODES.NATIVE_INSTALL_FAILED)
    assert.equal(error.details.operationId, planned.operationId)
    assert.equal(error.details.rollbackStatus, 'succeeded')
    return true
  })
  assert.deepEqual(manager.calls.map(call => call.method), ['installBundle', 'removeBundle'])
  assert.equal(t.store.listSources().length, 0)
  assert.equal(manager.bundles.some(bundle => bundle.name === 'github-fixture-plugin'), false)
  const audit = t.store.getOperation(planned.operationId)
  assert.equal(audit.status, 'failed')
  assert.equal(audit.phase, 'rollback')
  assert.equal(audit.rollback.status, 'succeeded')
  assert.equal(audit.result.logPath, '/native/log/pnpm.log')
})

test('failed compensation is reported as ROLLBACK_FAILED and keeps the real residual state visible', async () => {
  const manager = new FakePluginManager({
    installBehavior: async (mgr, spec, options) => {
      const { name, version } = options.expected
      mgr.bundles.push(makeBundle(name, { version, enabled: false, source: spec }))
      return {
        changed: true, application: 'failed', stage: 'enable', target: name, bundle: name, version,
        error: { code: 'operation-error', diagnostic: 'activation failed' },
        packageResult: { exitCode: 0, output: 'activation failed', truncated: false, logPath: '/native/log/pnpm.log' },
      }
    },
    removeBehavior: async (mgr, name) => ({
      changed: false, application: 'failed', stage: 'remove', target: name,
      error: { code: 'operation-error', diagnostic: 'cannot remove while locked' },
    }),
  })
  const t = setupController({ manager })
  const planned = await t.controller.planInstall({ url: repoUrl })
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken), error => {
    assert.equal(error.code, ERROR_CODES.ROLLBACK_FAILED)
    assert.equal(error.details.originalError, ERROR_CODES.NATIVE_INSTALL_FAILED)
    assert.equal(error.details.rollbackStatus, 'failed')
    return true
  })
  assert.equal(manager.bundles.some(bundle => bundle.name === 'github-fixture-plugin'), true, 'residual state is not hidden')
  const audit = t.store.getOperation(planned.operationId)
  assert.equal(audit.status, 'failed')
  assert.equal(audit.rollback.status, 'failed')
  assert.equal(audit.error.code, ERROR_CODES.ROLLBACK_FAILED)
})

test('pending build scripts are surfaced for separate approval and never auto-approved', async () => {
  const manager = new FakePluginManager({
    installBehavior: async () => ({
      changed: false, application: 'failed', stage: 'install', target: 'github-fixture-plugin',
      error: { code: 'operation-error', diagnostic: 'Ignored build scripts: native-addon' },
      pendingBuilds: ['native-addon'],
      packageResult: { exitCode: 1, output: 'Ignored build scripts: native-addon', truncated: false, logPath: '/native/log/build.log' },
    }),
  })
  const t = setupController({ manager })
  const planned = await t.controller.planInstall({ url: repoUrl })
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken), error => {
    assert.equal(error.code, ERROR_CODES.BUILD_APPROVAL_REQUIRED)
    assert.deepEqual(error.details.pendingBuilds, ['native-addon'])
    return true
  })
  assert.equal(manager.calls.length, 1)
  assert.equal(manager.calls[0].options.approvedBuilds, undefined)
  assert.deepEqual(t.store.getOperation(planned.operationId).result.pendingBuilds, ['native-addon'])
  assert.equal(t.store.getOperation(planned.operationId).rollback.status, 'not-needed')
})

test('an already-installed native refusal never removes a concurrent installer\'s registration', async () => {
  const manager = new FakePluginManager({
    installBehavior: async mgr => {
      // Another writer wins after our confirmation was issued and before the native call.
      mgr.bundles.push(makeBundle('github-fixture-plugin', { source: 'github:other/source' }))
      return {
        changed: false, application: 'failed', stage: 'install', target: 'github-fixture-plugin',
        error: { code: 'already-installed', diagnostic: 'already installed' },
        packageResult: { exitCode: 1, output: 'already installed', truncated: false, logPath: '/native/log/x.log' },
      }
    },
  })
  const t = setupController({ manager })
  const planned = await t.controller.planInstall({ url: repoUrl })
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken), error => error.code === ERROR_CODES.ALREADY_INSTALLED)
  assert.equal(manager.calls.some(call => call.method === 'removeBundle'), false)
  assert.equal(manager.bundles.some(bundle => bundle.name === 'github-fixture-plugin'), true)
  assert.equal(t.store.getOperation(planned.operationId).rollback.status, 'not-needed')
})

async function hashInstalledFiles(dir) {
  const files = ['package.json', 'lib/index.js', 'cordis.patch.yml']
  const hash = createHash('sha256')
  for (const name of files) hash.update(name).update(await readFile(path.join(dir, name)))
  return hash.digest('hex')
}

test('backfill is ledger-only, persists across store reopen, records no fabricated install time, and leaves plugin files untouched', async () => {
  const profileDir = await temporaryDirectory()
  try {
    const installedDir = await writeInstalledPlugin(profileDir, {
      name: 'registry-plugin', version: '1.0.0', description: 'Fixture', author: { name: 'Fixture Author' },
      repository: { url: 'git+https://github.com/acme/registry-plugin.git' },
    }, { 'lib/index.js': 'export const unchanged = true\n', 'cordis.patch.yml': '- insert: []\n' })
    const beforeHash = await hashInstalledFiles(installedDir)
    const manager = new FakePluginManager({
      bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    })
    const domain = createMemoryDomain()
    const t = setupController({ manager, domain, profileDir, github: fakeGitHub({ commit: sha }) })
    const planned = await t.controller.planBackfill({ bundleName: 'registry-plugin', url: 'https://github.com/acme/registry-plugin' })
    assert.equal(planned.plan.versionMatches, true)
    assert.equal(planned.plan.packageName, 'registry-plugin')
    assert.equal(planned.plan.metadata.author, 'Fixture Author')
    assert.equal(t.manager.calls.length, 0)
    const confirmed = await t.controller.confirmBackfill(planned.confirmationToken)
    assert.equal(confirmed.source.installedAt, null)
    assert.equal(confirmed.source.sourceRecordedAt, t.now())
    assert.equal(confirmed.source.sourceKind, 'backfill')
    assert.equal(confirmed.source.managed, false)
    assert.equal(confirmed.source.selector, null)
    assert.equal(confirmed.source.commit, sha)
    assert.equal(t.manager.calls.length, 0)
    assert.equal(t.manager.bundles[0].source, 'registry-plugin@^1.0.0')
    assert.equal(await hashInstalledFiles(installedDir), beforeHash)
    assert.equal(await hashInstalledFiles(installedDir), beforeHash)

    const reopened = new ManagerStore(domain, { clock: () => Date.parse(t.now()) })
    const persisted = reopened.getSource('registry-plugin')
    assert.equal(persisted.sourceRecordedAt, t.now())
    assert.equal(persisted.installedAt, null)
    assert.equal(reopened.getOperation(planned.operationId).status, 'succeeded')
    await assert.rejects(t.controller.confirmBackfill(planned.confirmationToken), error => error.code === ERROR_CODES.CONFIRMATION_USED)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('backfill requires an explicit acknowledgement for a version mismatch and never mutates installed files', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'registry-plugin', version: '1.0.0' }, { 'lib/index.js': 'same\n' })
    const manager = new FakePluginManager({ bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0' })] })
    const t = setupController({
      manager, profileDir, github: fakeGitHub({ commit: sha }),
      preflightBackfillFn: async () => ({ package: { name: 'registry-plugin', version: '2.0.0', metadata: { name: 'registry-plugin', version: '2.0.0', description: null, author: null, repository: null, homepage: null } }, patches: [], scriptRisks: [] }),
    })
    await assert.rejects(t.controller.planBackfill({ bundleName: 'registry-plugin', url: 'https://github.com/acme/registry-plugin' }), error => {
      assert.equal(error.code, ERROR_CODES.BACKFILL_MISMATCH)
      assert.equal(error.details.reason, 'version-mismatch')
      assert.equal(error.details.canAllow, true)
      return true
    })
    const planned = await t.controller.planBackfill({ bundleName: 'registry-plugin', url: 'https://github.com/acme/registry-plugin', allowVersionMismatch: true })
    assert.equal(planned.plan.versionMatches, false)
    assert.equal(planned.plan.verification.matchedBy, 'name-only')
    const confirmed = await t.controller.confirmBackfill(planned.confirmationToken)
    assert.equal(confirmed.source.verification.versionMatches, false)
    assert.equal(confirmed.source.verification.matchedBy, 'name-only')
    assert.equal(confirmed.source.installedAt, null)
    assert.equal(manager.calls.length, 0)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('backfill can create an overriding sidecar record for a bundle that already has native GitHub provenance', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'registry-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('registry-plugin', { source: `https://github.com/acme/registry-plugin.git#${sha}`, update: 'git' })],
    })
    const t = setupController({ manager, profileDir })
    const planned = await t.controller.planBackfill({ bundleName: 'registry-plugin', url: 'https://github.com/acme/registry-plugin' })
    assert.equal(planned.plan.packageName, 'registry-plugin')
    const confirmed = await t.controller.confirmBackfill(planned.confirmationToken)
    assert.equal(confirmed.source.sourceKind, 'backfill')
    assert.equal(confirmed.source.canonicalRepoUrl, 'https://github.com/acme/registry-plugin')
    assert.equal(confirmed.source.managed, false)
    assert.equal(manager.bundles[0].source, `https://github.com/acme/registry-plugin.git#${sha}`)
    assert.equal(manager.calls.length, 0)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('backfill accepts an explicit package subdirectory and records it', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'registry-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    })
    const t = setupController({ manager, profileDir })
    const planned = await t.controller.planBackfill({
      bundleName: 'registry-plugin',
      url: 'https://github.com/acme/registry-plugin',
      subdirectory: 'packages/plugin',
    })
    assert.equal(planned.plan.subdirectory, 'packages/plugin')
    assert.equal(t.preflightCalls.at(-1).subdirectory, 'packages/plugin')
    const confirmed = await t.controller.confirmBackfill(planned.confirmationToken)
    assert.equal(confirmed.source.subdirectory, 'packages/plugin')
    assert.equal(t.store.getSource('registry-plugin').subdirectory, 'packages/plugin')
    assert.equal(manager.bundles[0].source, 'registry-plugin@^1.0.0')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('backfill accepts an explicit tag selector and records it as the verification ref', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'registry-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    })
    const tagSha = 'abcdefabcdefabcdefabcdefabcdefabcdefabcd'
    const t = setupController({
      manager,
      profileDir,
      github: fakeGitHub({
        commit: tagSha,
        async resolveCommit(_repo, ref) {
          assert.equal(ref, 'v1.0.0')
          return tagSha
        },
      }),
    })
    const planned = await t.controller.planBackfill({
      bundleName: 'registry-plugin',
      url: 'https://github.com/acme/registry-plugin',
      refKind: 'tag',
      ref: 'v1.0.0',
    })
    assert.deepEqual(planned.plan.selector, { kind: 'tag', value: 'v1.0.0' })
    assert.equal(planned.plan.commit, tagSha)
    assert.equal(planned.plan.verification.ref, 'v1.0.0')
    assert.equal(planned.plan.verification.refKind, 'tag')
    const confirmed = await t.controller.confirmBackfill(planned.confirmationToken)
    assert.deepEqual(confirmed.source.verification.refKind, 'tag')
    assert.equal(confirmed.source.verification.ref, 'v1.0.0')
    assert.equal(confirmed.source.commit, tagSha)
    assert.equal(manager.bundles[0].source, 'registry-plugin@^1.0.0')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('registry update plans the newest stable compatible version and confirms through the native update API', async () => {
  const manager = new FakePluginManager({
    bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    versionLists: {
      'registry-plugin': {
        status: 'listed',
        installed: '1.0.0',
        registry: 'https://registry.example',
        attempts: [],
        versions: [
          { version: '2.1.0', bundle: true, prerelease: true, tags: ['beta'] },
          { version: '2.0.0', bundle: true, prerelease: false, tags: [] },
          { version: '1.5.0', bundle: true, prerelease: false, tags: [] },
        ],
        omitted: 2,
      },
    },
  })
  const t = setupController({ manager })
  const planned = await t.controller.planUpdate({ bundleName: 'registry-plugin' })
  assert.equal(planned.plan.updateKind, 'registry')
  assert.equal(planned.plan.fromVersion, '1.0.0')
  assert.equal(planned.plan.toVersion, '2.0.0')
  assert.equal(planned.plan.registry, 'https://registry.example')
  assert.equal(manager.calls.filter(call => call.method === 'updateBundle').length, 0)
  assert.equal(t.store.getOperation(planned.operationId).kind, 'update')
  assert.equal(t.store.getOperation(planned.operationId).status, 'planned')

  const confirmed = await t.controller.confirmUpdate(planned.confirmationToken)
  assert.equal(confirmed.update.from, '1.0.0')
  assert.equal(confirmed.update.to, '2.0.0')
  assert.equal(confirmed.bundle.version, '2.0.0')
  const updateCall = manager.calls.find(call => call.method === 'updateBundle')
  assert.equal(updateCall.name, 'registry-plugin')
  assert.equal(updateCall.version, '2.0.0')
  assert.equal(updateCall.options.registry, 'https://registry.example')
  assert.equal(t.store.getOperation(planned.operationId).status, 'succeeded')
  await assert.rejects(t.controller.confirmUpdate(planned.confirmationToken), error => error.code === ERROR_CODES.CONFIRMATION_USED)
})

test('registry update is unavailable when only a prerelease newer version is advertised', async () => {
  const manager = new FakePluginManager({
    bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    versionLists: {
      'registry-plugin': {
        status: 'listed',
        installed: '1.0.0',
        registry: null,
        attempts: [],
        versions: [{ version: '2.0.0-beta.1', bundle: true, prerelease: true, tags: ['next'] }],
        omitted: 0,
      },
    },
  })
  const t = setupController({ manager })
  await assert.rejects(t.controller.planUpdate({ bundleName: 'registry-plugin' }), error => {
    assert.equal(error.code, ERROR_CODES.UPDATE_UNAVAILABLE)
    assert.equal(error.details.operationId !== undefined, true)
    return true
  })
  assert.equal(manager.calls.filter(call => call.method === 'updateBundle').length, 0)
  const failed = t.store.listOperations()[0]
  assert.equal(failed.kind, 'update')
  assert.equal(failed.status, 'failed')
})

test('Git update resolves the GitHub default branch with a new pinned spec and refreshes a managed source record', async () => {
  const oldCommit = 'b'.repeat(40)
  const source = `https://github.com/example/github-fixture-plugin.git#${oldCommit}&path:/packages/plugin`
  const manager = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', { version: '1.0.0', source, update: 'git' })],
  })
  const t = setupController({ manager, github: fakeGitHub({ commit: sha }) })
  await t.store.putSource({
    bundleName: 'github-fixture-plugin',
    packageName: 'github-fixture-plugin',
    canonicalRepoUrl: 'https://github.com/example/github-fixture-plugin',
    owner: 'example',
    repo: 'github-fixture-plugin',
    subdirectory: 'packages/plugin',
    sourceKind: 'github-install',
    managed: true,
    selector: { kind: 'tag', value: 'v1.0.0' },
    commit: oldCommit,
    tag: 'v1.0.0',
    manifestVersion: '1.0.0',
    installSpec: source,
    installedAt: '2026-12-15T03:00:00.000Z',
    sourceRecordedAt: '2026-12-15T03:00:00.000Z',
    updatedAt: '2026-12-15T03:00:00.000Z',
    verifiedAt: '2026-12-15T03:00:00.000Z',
    verification: {
      manifestName: 'github-fixture-plugin',
      manifestVersion: '1.0.0',
      installedVersion: '1.0.0',
      versionMatches: true,
      matchedBy: 'name-and-version',
      ref: 'v1.0.0',
      refKind: 'tag',
    },
    metadata: {
      name: 'github-fixture-plugin',
      version: '1.0.0',
      description: 'Fixture plugin',
      author: 'Fixture Author',
      repository: 'https://github.com/example/github-fixture-plugin',
      homepage: null,
    },
  })
  const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
  assert.equal(planned.plan.updateKind, 'git')
  assert.equal(planned.plan.fromVersion, '1.0.0')
  assert.equal(planned.plan.toVersion, '1.2.3')
  assert.equal(planned.plan.commit, sha)
  assert.equal(planned.plan.subdirectory, 'packages/plugin')
  assert.equal(planned.plan.selector.kind, 'branch')
  assert.equal(planned.plan.selector.value, 'main')
  assert.equal(planned.plan.installSpec, `https://github.com/example/github-fixture-plugin.git#${sha}&path:/packages/plugin`)
  assert.equal(t.preflightCalls.at(-1).subdirectory, 'packages/plugin')
  assert.equal(manager.calls.filter(call => call.method === 'updateBundle').length, 0)

  const confirmed = await t.controller.confirmUpdate(planned.confirmationToken)
  assert.equal(confirmed.update.step, 'install')
  assert.equal(confirmed.bundle.version, '1.2.3')
  const updateCall = manager.calls.find(call => call.method === 'updateBundle')
  assert.equal(updateCall.version, '1.2.3')
  assert.equal(updateCall.options.spec, planned.plan.installSpec)
  const sourceRecord = t.store.getSource('github-fixture-plugin')
  assert.equal(sourceRecord.commit, sha)
  assert.equal(sourceRecord.manifestVersion, '1.2.3')
  assert.equal(sourceRecord.selector.kind, 'branch')
  assert.equal(sourceRecord.selector.value, 'main')
  assert.equal(sourceRecord.tag, null)
  assert.equal(sourceRecord.installedAt, '2026-12-15T03:00:00.000Z')
  assert.equal(t.store.getOperation(planned.operationId).status, 'succeeded')
})

test('a GitHub release package asset is preferred over repository source, including when it replaces a newer source install', async () => {
  const oldCommit = 'b'.repeat(40)
  const releaseUrl = 'https://github.com/example/github-fixture-plugin/releases/download/v1.2.3/github-fixture-plugin-1.2.3.tgz'
  const manager = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', {
      version: '1.3.0',
      source: `https://github.com/example/github-fixture-plugin.git#${oldCommit}`,
      update: 'git',
    })],
  })
  const t = setupController({
    manager,
    github: fakeGitHub({
      commit: sha,
      getLatestRelease: async () => ({
        tag_name: 'v1.2.3',
        assets: [{
          name: 'github-fixture-plugin-1.2.3.tgz',
          state: 'uploaded',
          browser_download_url: releaseUrl,
        }],
      }),
    }),
  })
  const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
  assert.equal(planned.plan.updateKind, 'github')
  assert.equal(planned.plan.fromVersion, '1.3.0')
  assert.equal(planned.plan.toVersion, '1.2.3')
  assert.deepEqual(planned.plan.selector, { kind: 'release', value: 'v1.2.3' })
  assert.equal(planned.plan.installSpec, releaseUrl)
  assert.equal(planned.plan.rollbackSource, `https://github.com/example/github-fixture-plugin.git#${oldCommit}`)
  assert.equal(planned.plan.rollbackExact, true)
  assert.ok(planned.plan.warnings.some(warning => warning.includes('release package will be installed')))
  assert.ok(planned.plan.warnings.some(warning => warning.includes('not newer than the installed version')))
  assert.equal(manager.calls.filter(call => ['removeBundle', 'installBundle', 'updateBundle'].includes(call.method)).length, 0)

  const confirmed = await t.controller.confirmUpdate(planned.confirmationToken)
  assert.equal(confirmed.update.to, '1.2.3')
  const calls = manager.calls.filter(call => ['removeBundle', 'installBundle', 'updateBundle'].includes(call.method))
  assert.deepEqual(calls.map(call => call.method), ['removeBundle', 'installBundle'])
  assert.equal(calls[1].spec, releaseUrl)
  assert.deepEqual(calls[1].options.expected, { name: 'github-fixture-plugin', version: '1.2.3' })
  const installed = manager.bundles.find(bundle => bundle.name === 'github-fixture-plugin')
  assert.equal(installed.version, '1.2.3')
  assert.equal(installed.source, releaseUrl)
})

test('a saved GitHub source replaces a file-installed bundle through a confirmed custom update', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' }, { 'index.js': 'export function apply() {}\n' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'file:C:\\tmp\\github-fixture-plugin-1.0.0.tgz',
        enabled: false,
      })],
    })
    const t = setupController({
      manager,
      profileDir,
      github: fakeGitHub({ commit: sha }),
      preflightBackfillFn: async () => ({
        package: {
          name: 'github-fixture-plugin',
          version: '1.0.0',
          metadata: { name: 'github-fixture-plugin', version: '1.0.0', description: null, author: null, repository: null, homepage: null },
        },
        patches: [],
        scriptRisks: [],
      }),
    })
    const backfill = await t.controller.planBackfill({
      bundleName: 'github-fixture-plugin',
      url: 'https://github.com/acme/github-fixture-plugin',
    })
    await t.controller.confirmBackfill(backfill.confirmationToken)

    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.updateKind, 'github')
    assert.equal(planned.plan.sourceOrigin, 'record')
    assert.equal(planned.plan.fromVersion, '1.0.0')
    assert.equal(planned.plan.toVersion, '1.2.3')
    assert.equal(planned.plan.installSpec, `https://github.com/acme/github-fixture-plugin.git#${sha}`)
    assert.equal(t.preflightCalls.at(-1).repo.canonicalRepoUrl, 'https://github.com/acme/github-fixture-plugin')
    assert.equal(t.preflightCalls.at(-1).subdirectory, '')
    const sourceSwitch = planned.plan.warnings.find(warning => warning.includes('replaces its previous installation source'))
    assert.ok(sourceSwitch)

    const confirmed = await t.controller.confirmUpdate(planned.confirmationToken)
    assert.equal(confirmed.update.to, '1.2.3')
    const calls = manager.calls.filter(call => ['removeBundle', 'installBundle', 'updateBundle'].includes(call.method))
    assert.deepEqual(calls.map(call => call.method), ['removeBundle', 'installBundle'])
    assert.equal(calls[1].spec, planned.plan.installSpec)
    assert.equal(calls[1].options.enabled, false)
    const installed = manager.bundles.find(bundle => bundle.name === 'github-fixture-plugin')
    assert.equal(installed.version, '1.2.3')
    assert.equal(installed.source, planned.plan.installSpec)
    assert.equal(installed.enabled, false)
    const record = t.store.getSource('github-fixture-plugin')
    assert.equal(record.commit, sha)
    assert.equal(record.manifestVersion, '1.2.3')
    assert.equal(record.installSpec, planned.plan.installSpec)
    assert.equal(t.store.getOperation(planned.operationId).status, 'succeeded')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('a GitHub update can resolve a source from installed package metadata when no native target or saved source exists', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, {
      name: 'github-fixture-plugin',
      version: '1.0.0',
      repository: { type: 'git', url: 'git+https://github.com/acme/github-fixture-plugin.git' },
    })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'file:C:\\tmp\\github-fixture-plugin-1.0.0.tgz',
        enabled: false,
      })],
    })
    const t = setupController({ manager, profileDir, github: fakeGitHub({ commit: sha }) })
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.updateKind, 'github')
    assert.equal(planned.plan.sourceOrigin, 'manifest')
    assert.ok(planned.plan.warnings.some(warning => warning.includes('inferred from installed package metadata')))
    const confirmed = await t.controller.confirmUpdate(planned.confirmationToken)
    assert.equal(confirmed.update.to, '1.2.3')
    assert.equal(confirmed.source, null)
    assert.equal(t.store.getSource('github-fixture-plugin'), undefined)
    assert.equal(manager.bundles.find(bundle => bundle.name === 'github-fixture-plugin').version, '1.2.3')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('a failed GitHub source update reinstalls the previous file source', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' }, { 'index.js': 'export function apply() {}\n' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'file:C:\\tmp\\github-fixture-plugin-1.0.0.tgz',
        enabled: false,
      })],
    })
    const t = setupController({
      manager,
      profileDir,
      github: fakeGitHub({ commit: sha }),
      preflightBackfillFn: async () => ({
        package: {
          name: 'github-fixture-plugin',
          version: '1.0.0',
          metadata: { name: 'github-fixture-plugin', version: '1.0.0', description: null, author: null, repository: null, homepage: null },
        },
        patches: [],
        scriptRisks: [],
      }),
    })
    const backfill = await t.controller.planBackfill({
      bundleName: 'github-fixture-plugin',
      url: 'https://github.com/acme/github-fixture-plugin',
    })
    await t.controller.confirmBackfill(backfill.confirmationToken)
    manager.installBehavior = async (fake, spec, options) => {
      if (options?.expected?.version === '1.2.3') {
        return {
          changed: false,
          application: 'failed',
          stage: 'install',
          target: 'github-fixture-plugin',
          error: { code: 'operation-error', diagnostic: 'simulated target installation failure' },
          packageResult: { exitCode: 1, output: 'simulated target installation failure', truncated: false, logPath: '/test/log/install.log' },
        }
      }
      const name = 'github-fixture-plugin'
      const version = '1.0.0'
      fake.bundles.push(makeBundle(name, { version, source: spec, enabled: options?.enabled !== false }))
      return {
        changed: true,
        application: 'applied',
        stage: 'enable',
        target: name,
        enabled: options?.enabled !== false,
        bundle: name,
        version,
        packageResult: { exitCode: 0, output: 'restored', truncated: false, logPath: '/test/log/install.log' },
      }
    }
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    await assert.rejects(t.controller.confirmUpdate(planned.confirmationToken), error => {
      assert.equal(error.code, ERROR_CODES.NATIVE_UPDATE_FAILED)
      assert.equal(error.details.rollbackStatus, 'succeeded')
      return true
    })
    const installed = manager.bundles.find(bundle => bundle.name === 'github-fixture-plugin')
    assert.equal(installed.version, '1.0.0')
    assert.equal(installed.source, 'file:C:\\tmp\\github-fixture-plugin-1.0.0.tgz')
    assert.equal(installed.enabled, false)
    assert.equal(t.store.getOperation(planned.operationId).status, 'failed')
    assert.equal(t.store.getOperation(planned.operationId).rollback.status, 'succeeded')
    assert.equal(t.store.getSource('github-fixture-plugin').manifestVersion, '1.0.0')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('a GitHub source update whose rollback installs a different version reports rollback failure', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'github:acme/github-fixture-plugin',
        enabled: true,
      })],
    })
    manager.installBehavior = async (fake, spec, options) => {
      if (options?.expected?.version === '1.2.3') {
        return {
          changed: false,
          application: 'failed',
          stage: 'install',
          target: 'github-fixture-plugin',
          error: { code: 'operation-error', diagnostic: 'simulated target installation failure' },
          packageResult: { exitCode: 1, output: 'simulated target installation failure', truncated: false, logPath: '/test/log/install.log' },
        }
      }
      const name = 'github-fixture-plugin'
      const version = '1.1.0'
      fake.bundles.push(makeBundle(name, { version, source: spec, enabled: options?.enabled !== false }))
      return {
        changed: true,
        application: 'applied',
        stage: 'enable',
        target: name,
        enabled: options?.enabled !== false,
        bundle: name,
        version,
        packageResult: { exitCode: 0, output: 'restored unexpected version', truncated: false, logPath: '/test/log/install.log' },
      }
    }
    const t = setupController({ manager, profileDir, github: fakeGitHub({ commit: sha }) })
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.rollbackExact, false)
    await assert.rejects(t.controller.confirmUpdate(planned.confirmationToken), error => {
      assert.equal(error.code, ERROR_CODES.ROLLBACK_FAILED)
      assert.equal(error.details.rollbackStatus, 'failed')
      assert.equal(error.details.expectedVersion, '1.0.0')
      assert.equal(error.details.restoredVersion, '1.1.0')
      return true
    })
    const installed = manager.bundles.find(bundle => bundle.name === 'github-fixture-plugin')
    assert.equal(installed.version, '1.1.0')
    assert.equal(t.store.getOperation(planned.operationId).rollback.status, 'failed')
    assert.equal(t.store.getSource('github-fixture-plugin'), undefined)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('rollback for a registry-installed bundle reinstalls the exact previous version', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'github-fixture-plugin@^1.0.0',
        enabled: true,
        update: 'registry',
      })],
    })
    manager.installBehavior = async (fake, spec, options) => {
      if (options?.expected?.version === '1.2.3') {
        return {
          changed: false,
          application: 'failed',
          stage: 'install',
          target: 'github-fixture-plugin',
          error: { code: 'operation-error', diagnostic: 'simulated target installation failure' },
          packageResult: { exitCode: 1, output: 'simulated target installation failure', truncated: false, logPath: '/test/log/install.log' },
        }
      }
      const name = 'github-fixture-plugin'
      const version = '1.0.0'
      fake.bundles.push(makeBundle(name, { version, source: 'github-fixture-plugin@^1.0.0', enabled: options?.enabled !== false }))
      return {
        changed: true,
        application: 'applied',
        stage: 'enable',
        target: name,
        enabled: options?.enabled !== false,
        bundle: name,
        version,
        packageResult: { exitCode: 0, output: 'restored', truncated: false, logPath: '/test/log/install.log' },
      }
    }
    const t = setupController({
      manager,
      profileDir,
      github: fakeGitHub({ commit: sha }),
      preflightBackfillFn: async () => ({
        package: {
          name: 'github-fixture-plugin',
          version: '1.0.0',
          metadata: { name: 'github-fixture-plugin', version: '1.0.0', description: null, author: null, repository: null, homepage: null },
        },
        patches: [],
        scriptRisks: [],
      }),
    })
    const backfill = await t.controller.planBackfill({
      bundleName: 'github-fixture-plugin',
      url: 'https://github.com/acme/github-fixture-plugin',
    })
    await t.controller.confirmBackfill(backfill.confirmationToken)
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.rollbackExact, true)
    assert.equal(planned.plan.rollbackSource, 'github-fixture-plugin@1.0.0')
    await assert.rejects(t.controller.confirmUpdate(planned.confirmationToken), error => {
      assert.equal(error.code, ERROR_CODES.NATIVE_UPDATE_FAILED)
      assert.equal(error.details.rollbackStatus, 'succeeded')
      return true
    })
    const installCalls = manager.calls.filter(call => call.method === 'installBundle')
    assert.equal(installCalls.length, 2)
    assert.deepEqual(installCalls[1].options.expected, { name: 'github-fixture-plugin', version: '1.0.0' })
    assert.equal(manager.bundles.find(bundle => bundle.name === 'github-fixture-plugin').version, '1.0.0')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('update planning explains that a GitHub source must be set when no native target or known repository exists', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'file:C:\\tmp\\github-fixture-plugin-1.0.0.tgz',
        enabled: false,
      })],
    })
    const t = setupController({ manager, profileDir, github: fakeGitHub({ commit: sha }) })
    await assert.rejects(t.controller.planUpdate({ bundleName: 'github-fixture-plugin' }), error => {
      assert.equal(error.code, ERROR_CODES.UPDATE_NOT_ELIGIBLE)
      assert.match(error.message, /GitHub source/)
      return true
    })
    assert.equal(manager.calls.length, 0)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('an unpinned native GitHub source is used for a GitHub update when no native update target is available', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'github:acme/github-fixture-plugin',
        enabled: true,
      })],
    })
    const t = setupController({ manager, profileDir, github: fakeGitHub({ commit: sha }) })
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.updateKind, 'github')
    assert.equal(planned.plan.sourceOrigin, 'native-source')
    assert.equal(planned.plan.toVersion, '1.2.3')
    assert.equal(manager.calls.filter(call => call.method === 'updateBundle').length, 0)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('a saved GitHub source overrides a native registry update candidate', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'github-fixture-plugin@^1.0.0',
        enabled: true,
        update: 'registry',
      })],
    })
    const t = setupController({
      manager,
      profileDir,
      github: fakeGitHub({ commit: sha }),
      preflightBackfillFn: async () => ({
        package: {
          name: 'github-fixture-plugin',
          version: '1.0.0',
          metadata: { name: 'github-fixture-plugin', version: '1.0.0', description: null, author: null, repository: null, homepage: null },
        },
        patches: [],
        scriptRisks: [],
      }),
    })
    const backfill = await t.controller.planBackfill({
      bundleName: 'github-fixture-plugin',
      url: 'https://github.com/acme/github-fixture-plugin',
    })
    await t.controller.confirmBackfill(backfill.confirmationToken)
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.updateKind, 'github')
    assert.equal(planned.plan.sourceOrigin, 'record')
    assert.equal(planned.plan.toVersion, '1.2.3')
    assert.equal(manager.calls.filter(call => call.method === 'listVersions').length, 0)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('a saved GitHub source with no newer target falls back to a native registry update', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'github-fixture-plugin@^1.0.0',
        enabled: true,
        update: 'registry',
      })],
      versionLists: {
        'github-fixture-plugin': {
          status: 'listed',
          installed: '1.0.0',
          registry: null,
          attempts: [],
          versions: [{ version: '2.0.0', bundle: true, prerelease: false, tags: [] }],
          omitted: 0,
        },
      },
    })
    const t = setupController({
      manager,
      profileDir,
      github: fakeGitHub({ commit: sha }),
      preflightBackfillFn: async () => ({
        package: {
          name: 'github-fixture-plugin',
          version: '1.0.0',
          metadata: { name: 'github-fixture-plugin', version: '1.0.0', description: null, author: null, repository: null, homepage: null },
        },
        patches: [],
        scriptRisks: [],
      }),
      preflightGitHubFn: async () => samplePreflight({ name: 'github-fixture-plugin', version: '1.0.0' }),
    })
    const backfill = await t.controller.planBackfill({
      bundleName: 'github-fixture-plugin',
      url: 'https://github.com/acme/github-fixture-plugin',
    })
    await t.controller.confirmBackfill(backfill.confirmationToken)
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.updateKind, 'registry')
    assert.equal(planned.plan.toVersion, '2.0.0')
    assert.equal(manager.calls.filter(call => call.method === 'listVersions').length, 1)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('a native registry with no newer target falls back to a manifest GitHub source', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, {
      name: 'github-fixture-plugin',
      version: '1.0.0',
      repository: { type: 'git', url: 'git+https://github.com/acme/github-fixture-plugin.git' },
    })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'github-fixture-plugin@^1.0.0',
        enabled: true,
        update: 'registry',
      })],
    })
    const t = setupController({ manager, profileDir, github: fakeGitHub({ commit: sha }) })
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.updateKind, 'github')
    assert.equal(planned.plan.sourceOrigin, 'manifest')
    assert.equal(planned.plan.toVersion, '1.2.3')
    assert.equal(manager.calls.filter(call => call.method === 'listVersions').length, 1)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('update planning reports why a bundle cannot be replaced instead of a generic refusal', async () => {
  const readOnly = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', {
      source: 'file:C:\\tmp\\github-fixture-plugin-1.0.0.tgz',
      readOnlyReason: 'management-required',
    })],
  })
  const readOnlyController = setupController({ manager: readOnly, profileDir: 'unused' })
  await assert.rejects(readOnlyController.controller.planUpdate({ bundleName: 'github-fixture-plugin' }), error => {
    assert.equal(error.code, ERROR_CODES.UPDATE_NOT_ELIGIBLE)
    assert.match(error.message, /management-required/)
    assert.equal(error.details.reason, 'management-required')
    return true
  })
  const notRemovable = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', {
      source: 'file:C:\\tmp\\github-fixture-plugin-1.0.0.tgz',
      removable: false,
    })],
  })
  const notRemovableController = setupController({ manager: notRemovable, profileDir: 'unused' })
  await assert.rejects(notRemovableController.controller.planUpdate({ bundleName: 'github-fixture-plugin' }), error => {
    assert.equal(error.code, ERROR_CODES.UPDATE_NOT_ELIGIBLE)
    assert.match(error.message, /not-removable/)
    assert.equal(error.details.removable, false)
    return true
  })
})

test('a saved source subdirectory drives a packed GitHub update target', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'github-fixture-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'file:C:\\tmp\\github-fixture-plugin-1.0.0.tgz',
        enabled: true,
      })],
    })
    const t = setupController({
      manager,
      profileDir,
      github: fakeGitHub({ commit: sha }),
      preflightBackfillFn: async () => ({
        package: {
          name: 'github-fixture-plugin',
          version: '1.0.0',
          metadata: { name: 'github-fixture-plugin', version: '1.0.0', description: null, author: null, repository: null, homepage: null },
        },
        patches: [],
        scriptRisks: [],
      }),
    })
    const backfill = await t.controller.planBackfill({
      bundleName: 'github-fixture-plugin',
      url: 'https://github.com/acme/github-fixture-plugin',
      subdirectory: 'packages/plugin',
    })
    await t.controller.confirmBackfill(backfill.confirmationToken)
    const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin' })
    assert.equal(planned.plan.updateKind, 'github')
    assert.equal(planned.plan.subdirectory, 'packages/plugin')
    assert.equal(planned.plan.installSpec, `https://github.com/acme/github-fixture-plugin.git#${sha}&path:/packages/plugin`)
    assert.equal(t.preflightCalls.at(-1).subdirectory, 'packages/plugin')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('backfill can replace an existing sidecar source record without touching the installed plugin', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'registry-plugin', version: '1.0.0' }, { 'lib/index.js': 'same\n' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    })
    const t = setupController({ manager, profileDir, github: fakeGitHub({ commit: sha }) })
    const first = await t.controller.planBackfill({
      bundleName: 'registry-plugin',
      url: 'https://github.com/acme/registry-plugin',
    })
    await t.controller.confirmBackfill(first.confirmationToken)
    assert.equal(t.store.getSource('registry-plugin').repo, 'registry-plugin')

    const second = await t.controller.planBackfill({
      bundleName: 'registry-plugin',
      url: 'https://github.com/acme/registry-plugin-fork',
    })
    const confirmed = await t.controller.confirmBackfill(second.confirmationToken)
    assert.equal(confirmed.source.canonicalRepoUrl, 'https://github.com/acme/registry-plugin-fork')
    assert.equal(t.store.getSource('registry-plugin').repo, 'registry-plugin-fork')
    assert.equal(manager.calls.filter(call => call.method === 'installBundle' || call.method === 'updateBundle' || call.method === 'removeBundle').length, 0)
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('default backfill verification reads the manifest through the GitHub Contents API without a Git fetch', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, { name: 'registry-plugin', version: '1.0.0' })
    const manager = new FakePluginManager({
      bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0' })],
    })
    const files = {
      'package.json': JSON.stringify({
        name: 'registry-plugin',
        version: '1.0.0',
        description: 'Remote fixture',
        author: 'Fixture Author',
        type: 'module',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      }),
      'cordis.patch.yml': '- insert:\n    - id: remote-fixture\n      name: fixture\n',
    }
    const github = {
      ...fakeGitHub({ commit: sha }),
      async getRepositoryFile(_repo, _ref, filePath) {
        if (files[filePath] === undefined) return null
        const bytes = Buffer.from(files[filePath], 'utf8')
        return { path: filePath, sha: 'file-sha', size: bytes.length, bytes, content: files[filePath] }
      },
    }
    const t = setupController({ manager, profileDir, github, preflightBackfillFn: preflightBackfillCandidate })
    const planned = await t.controller.planBackfill({
      bundleName: 'registry-plugin',
      url: 'https://github.com/acme/registry-plugin',
    })
    assert.equal(planned.plan.packageName, 'registry-plugin')
    assert.equal(planned.plan.candidateVersion, '1.0.0')
    assert.equal(planned.plan.verification.matchedBy, 'name-and-version')
    const confirmed = await t.controller.confirmBackfill(planned.confirmationToken)
    assert.equal(confirmed.source.verification.manifestVersion, '1.0.0')
    assert.equal(confirmed.source.verification.matchedBy, 'name-and-version')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})
