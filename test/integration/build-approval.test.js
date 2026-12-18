import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { ERROR_CODES } from '../../src/errors.js'
import { ManagerStore } from '../../src/store.js'
import {
  createMemoryDomain, fakeGitHub, FakePluginManager, makeBundle, samplePreflight,
} from '../helpers.js'

const sha = '1234567890abcdef1234567890abcdef12345678'
const repoUrl = 'https://github.com/example/github-fixture-plugin'

function setup(overrides = {}) {
  let now = Date.parse('2026-12-16T03:00:00.000Z')
  const domain = overrides.domain ?? createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => now })
  const manager = overrides.manager ?? new FakePluginManager({ bundles: overrides.bundles ?? [] })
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
    preflightInstallFn: async () => samplePreflight(),
    preflightBackfillFn: async () => ({ package: { name: 'registry-plugin', version: '1.0.0', metadata: { name: 'registry-plugin', version: '1.0.0', description: 'Fixture', author: null, repository: null, homepage: null } }, patches: [], scriptRisks: [] }),
    preflightGitHubFn: async () => samplePreflight(),
  })
  return { controller, manager, store, domain, github }
}

test('install approval retries with the owner-approved pending build script', async () => {
  const pending = ['dsh-auto-review-plugin@https://codeload.github.com/Xinlong-Wu/dsh-auto-review/tar.gz/8a4b122454451a2ed390755c11627a27c86365b4']
  let attempts = 0
  const manager = new FakePluginManager({
    bundles: [],
    installBehavior: async (mgr, spec, options) => {
      attempts += 1
      if (attempts === 1) {
        return {
          changed: false, application: 'failed', stage: 'install', target: 'github-fixture-plugin',
          error: { code: 'operation-error', diagnostic: 'ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED' },
          pendingBuilds: pending,
          packageResult: { exitCode: 1, output: 'blocked', truncated: false, logPath: '/test/log/build.log' },
        }
      }
      const { name, version } = options.expected
      mgr.bundles.push(makeBundle(name, { version, source: spec }))
      return {
        changed: true, application: 'applied', stage: 'enable', target: name, enabled: true, bundle: name, version,
        packageResult: { exitCode: 0, output: 'installed', truncated: false, logPath: '/test/log/build.log' },
      }
    },
  })
  const t = setup({ manager })
  const planned = await t.controller.planInstall({ url: repoUrl })
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken), error => {
    assert.equal(error.code, ERROR_CODES.BUILD_APPROVAL_REQUIRED)
    assert.deepEqual(error.details.pendingBuilds, pending)
    return true
  })
  assert.equal(manager.calls[0].options.approvedBuilds, undefined, 'approval is never automatic')

  const replanned = await t.controller.planInstall({ url: repoUrl })
  const confirmed = await t.controller.confirmInstall(replanned.confirmationToken, { approvedBuilds: pending, progressId: 'approve-install' })
  assert.equal(attempts, 2)
  assert.deepEqual(manager.calls.at(-1).options.approvedBuilds, pending)
  assert.equal(confirmed.bundle.version, '1.2.3')
  assert.equal(t.controller.getProgress('approve-install').status, 'succeeded')
})

test('invalid approvedBuilds input is rejected before any native call', async () => {
  const t = setup()
  const planned = await t.controller.planInstall({ url: repoUrl })
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken, { approvedBuilds: 'not-an-array' }), error => error.code === ERROR_CODES.INVALID_INPUT)
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken, { approvedBuilds: [''] }), error => error.code === ERROR_CODES.INVALID_INPUT)
  assert.equal(t.manager.calls.length, 0)
})

test('native update forwards owner-approved pending build scripts', async () => {
  const pending = ['native-addon']
  let updates = 0
  const manager = new FakePluginManager({
    bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    versionLists: {
      'registry-plugin': {
        status: 'listed', installed: '1.0.0', registry: 'https://registry.example', attempts: [], omitted: 0,
        versions: [{ version: '2.0.0', bundle: true, prerelease: false, tags: ['latest'] }],
      },
    },
    updateBehavior: async (mgr, name, version, options) => {
      updates += 1
      if (updates === 1) {
        return {
          from: '1.0.0', to: version, step: 'install',
          result: {
            changed: false, application: 'failed', stage: 'install', target: name,
            error: { code: 'operation-error', diagnostic: 'Ignored build scripts: native-addon' },
            pendingBuilds: pending,
            packageResult: { exitCode: 1, output: 'Ignored build scripts: native-addon', truncated: false, logPath: '/test/log/update-build.log' },
          },
        }
      }
      const bundle = mgr.bundles.find(item => item.name === name)
      bundle.version = version
      return {
        from: '1.0.0', to: version, step: 'install',
        result: {
          changed: true, application: 'applied', stage: 'install', target: name, enabled: true, bundle: name, version,
          packageResult: { exitCode: 0, output: 'updated', truncated: false, logPath: '/test/log/update-build.log' },
        },
      }
    },
  })
  const t = setup({ manager })
  const planned = await t.controller.planUpdate({ bundleName: 'registry-plugin' })
  await assert.rejects(t.controller.confirmUpdate(planned.confirmationToken), error => {
    assert.equal(error.code, ERROR_CODES.BUILD_APPROVAL_REQUIRED)
    assert.deepEqual(error.details.pendingBuilds, pending)
    return true
  })
  const replanned = await t.controller.planUpdate({ bundleName: 'registry-plugin' })
  const result = await t.controller.confirmUpdate(replanned.confirmationToken, { approvedBuilds: pending })
  assert.equal(result.update.to, '2.0.0')
  assert.deepEqual(manager.calls.filter(call => call.method === 'updateBundle').at(-1).options.approvedBuilds, pending)
})

test('install plan predicts pnpm allowBuilds keys for Git-hosted packages with lifecycle scripts', async () => {
  const { writeFile, mkdir } = await import('node:fs/promises')
  const { temporaryDirectory } = await import('../helpers.js')
  const profileDir = await temporaryDirectory()
  await writeFile(
    profileDir + '/pnpm-workspace.yaml',
    'packages:\n  - .\nallowBuilds:\n  dsh-auto-review-plugin@https://codeload.github.com/Xinlong-Wu/dsh-auto-review/tar.gz/8a4b122454451a2ed390755c11627a27c86365b4: set this to true or false\n',
    'utf8',
  )
  const t = setup({
    profile: { dir: profileDir, packageManager: undefined },
  })
  t.controller._preflightInstall = async () => samplePreflight({
    package: {
      ...samplePreflight().package,
      name: 'dsh-auto-review-plugin',
      version: '0.5.0',
    },
    scriptRisks: [{ name: 'prepare', command: 'pnpm build' }],
  })
  const planned = await t.controller.planInstall({ url: 'https://github.com/Xinlong-Wu/dsh-auto-review' })
  assert.ok(Array.isArray(planned.plan.pendingBuilds))
  assert.ok(planned.plan.pendingBuilds.includes('dsh-auto-review-plugin@https://codeload.github.com/Xinlong-Wu/dsh-auto-review/tar.gz/8a4b122454451a2ed390755c11627a27c86365b4'))
})

test('a reloaded controller rejects queued work with HOST_RELOADED instead of a closed-domain internal error', async () => {
  const t = setup()
  t.controller.dispose()
  await assert.rejects(t.controller.planInstall({ url: repoUrl }), error => error.code === ERROR_CODES.HOST_RELOADED)
})
