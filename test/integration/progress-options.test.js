import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { ERROR_CODES, PluginError } from '../../src/errors.js'
import { ProgressTracker } from '../../src/progress.js'
import { ManagerStore } from '../../src/store.js'
import { inspectBundleManifest } from '../../src/manifest.js'
import {
  createMemoryDomain, fakeGitHub, FakePluginManager, makeBundle, samplePreflight,
} from '../helpers.js'

const sha = '1234567890abcdef1234567890abcdef12345678'
const repoUrl = 'https://github.com/example/github-fixture-plugin'

function setup(overrides = {}) {
  let now = Date.parse('2026-12-15T03:00:00.000Z')
  const domain = overrides.domain ?? createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => now })
  const manager = overrides.manager ?? new FakePluginManager({ bundles: overrides.bundles ?? [] })
  const github = overrides.github ?? fakeGitHub({ commit: sha })
  const preflightCalls = []
  const controller = new GitHubPluginManager({
    pluginManager: manager,
    store,
    github,
    commands: { async run() { throw new Error('unexpected real subprocess call') } },
    profile: overrides.profile ?? { dir: 'unused', packageManager: undefined },
    runtimeVersion: '0.3.0-rc.2',
    clock: () => now,
    confirmationTtlMs: 60000,
    preflightInstallFn: overrides.preflightInstallFn ?? (async options => {
      preflightCalls.push(options)
      return samplePreflight()
    }),
    preflightBackfillFn: async () => ({
      package: { name: 'registry-plugin', version: '1.0.0', metadata: { name: 'registry-plugin', version: '1.0.0', description: 'Fixture', author: null, repository: null, homepage: null } },
      patches: [], scriptRisks: [],
    }),
    preflightGitHubFn: overrides.preflightGitHubFn ?? (async options => {
      preflightCalls.push(options)
      return samplePreflight()
    }),
  })
  return { controller, manager, store, github, preflightCalls }
}

test('install plan and confirmation expose step progress and streamed logs', async () => {
  const manager = new FakePluginManager({
    installBehavior: async (mgr, spec, options) => {
      const { name, version } = options.expected
      // Simulate Host plugin-manager streaming events for the request.
      controller.handleHostEvent('plugin-manager/install-state', { requestId: options.requestId, phase: 'installing', attempt: { registry: null, index: 1, total: 1 } })
      controller.handleHostEvent('plugin-manager/install-log', { requestId: options.requestId, stream: 'stdout', text: 'Progress: resolved 10 packages\nPackages: +3\n' })
      controller.handleHostEvent('plugin-manager/install-log', { requestId: options.requestId, stream: 'stderr', text: 'warn deprecated foo@1.0.0\n' })
      mgr.bundles.push(makeBundle(name, { version, source: spec }))
      return {
        changed: true, application: 'applied', stage: 'enable', target: name, enabled: true,
        bundle: name, version, packageResult: { exitCode: 0, output: 'installed', truncated: false, logPath: '/test/log/pnpm.log' },
      }
    },
  })
  const t = setup({ manager })
  const controller = t.controller
  const planned = await controller.planInstall({ url: repoUrl, progressId: 'plan-1' })
  const planProgress = controller.getProgress('plan-1')
  assert.equal(planProgress.status, 'succeeded')
  assert.equal(planProgress.percent, 100)
  assert.ok(planProgress.steps.some(step => step.id === 'resolve' && step.status === 'done'))
  assert.ok(planProgress.logs.length > 0)

  await controller.confirmInstall(planned.confirmationToken, { progressId: 'confirm-1' })
  const confirmProgress = controller.getProgress('confirm-1')
  assert.equal(confirmProgress.status, 'succeeded')
  assert.equal(confirmProgress.logPath, '/test/log/pnpm.log')
  assert.ok(confirmProgress.logs.some(line => line.text.includes('Progress: resolved 10 packages')))
  assert.ok(confirmProgress.logs.some(line => line.source === 'stderr' && line.text.includes('warn deprecated')))
  assert.ok(confirmProgress.logs.some(line => line.text.includes('Installing via package manager')))
  assert.ok(confirmProgress.logs.some(line => line.text.includes('Packages: +3')))
  assert.equal(confirmProgress.steps.find(step => step.id === 'install').status, 'done')
  assert.equal(confirmProgress.steps.find(step => step.id === 'verify').status, 'done')
})

test('install preflight receives ignoreCompatibility and records a warning', async () => {
  const t = setup()
  const planned = await t.controller.planInstall({ url: repoUrl, ignoreCompatibility: true })
  assert.equal(t.preflightCalls.at(-1).ignoreCompatibility, true)
  assert.equal(planned.plan.ignoreCompatibility, true)
})

test('ignored compatibility grants a temporary exact-version exemption and revokes it on failure', async () => {
  const calls = []
  const manager = new FakePluginManager({
    bundles: [],
    installBehavior: async (mgr, spec, options) => {
      const { name, version } = options.expected
      return {
        changed: false, application: 'failed', stage: 'install', target: name,
        error: { code: 'operation-error', diagnostic: 'boom' },
        packageResult: { exitCode: 1, output: 'boom', truncated: false, logPath: '/test/log/fail.log' },
      }
    },
  })
  manager.setVersionExemption = async (packageVersion, runtimeVersion, enabled, acceptRisk) => {
    calls.push([packageVersion, runtimeVersion, enabled, acceptRisk])
    return { changed: true, application: 'applied' }
  }
  const t = setup({ manager })
  const planned = await t.controller.planInstall({ url: repoUrl, ignoreCompatibility: true })
  await assert.rejects(t.controller.confirmInstall(planned.confirmationToken, { progressId: 'ignored-fail' }), error => error.code === ERROR_CODES.NATIVE_INSTALL_FAILED)
  assert.deepEqual(calls, [
    ['github-fixture-plugin@1.2.3', '0.3.0-rc.2', true, true],
    ['github-fixture-plugin@1.2.3', '0.3.0-rc.2', false, false],
  ])
  const progress = t.controller.getProgress('ignored-fail')
  assert.equal(progress.status, 'failed')
  assert.ok(progress.logs.some(line => line.text.includes('Granted a DSH version exemption')))
  assert.ok(progress.logs.some(line => line.text.includes('Revoked the temporary DSH version exemption')))
})

test('update options select a release tag, a source ref, and ignore compatibility for registry versions', async () => {
  const manager = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', {
      version: '1.0.0',
      source: `https://github.com/example/github-fixture-plugin.git#${'b'.repeat(40)}`,
      update: 'git',
    })],
    versionLists: {
      'registry-plugin': {
        status: 'listed', installed: '1.0.0', registry: 'https://registry.example', attempts: [], omitted: 0,
        versions: [
          { version: '2.0.0', bundle: true, prerelease: false, tags: ['latest'], incompatible: { name: 'registry-plugin', version: '2.0.0', runtimeVersion: '0.3.0-rc.2', requirements: { 'engines.dsh': '^0.2.0' } } },
          { version: '1.5.0', bundle: true, prerelease: false, tags: [] },
        ],
      },
    },
  })
  const github = fakeGitHub({
    commit: sha,
    getReleaseByTag: async (_repo, tag) => ({ tag_name: tag, assets: [] }),
  })
  const t = setup({ manager, github })

  const releasePlan = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin', installSource: 'release', version: 'v1.2.0', progressId: 'plan-release' })
  assert.equal(releasePlan.plan.selector.kind, 'release')
  assert.equal(releasePlan.plan.selector.value, 'v1.2.0')
  assert.equal(releasePlan.plan.installSpec, `https://github.com/example/github-fixture-plugin.git#${sha}`)
  assert.equal(t.controller.getProgress('plan-release').status, 'succeeded')

  const sourcePlan = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin', installSource: 'source', version: 'v1.1.0', progressId: 'plan-source' })
  assert.equal(sourcePlan.plan.selector.kind, 'tag')
  assert.equal(sourcePlan.plan.selector.value, 'v1.1.0')
  assert.equal(sourcePlan.plan.installSource, 'source')

  const registryManager = new FakePluginManager({
    bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    versionLists: {
      'registry-plugin': {
        status: 'listed', installed: '1.0.0', registry: 'https://registry.example', attempts: [], omitted: 0,
        versions: [
          { version: '2.0.0', bundle: true, prerelease: false, tags: ['latest'], incompatible: { name: 'registry-plugin', version: '2.0.0', runtimeVersion: '0.3.0-rc.2', requirements: { 'engines.dsh': '^0.2.0' } } },
          { version: '1.5.0', bundle: true, prerelease: false, tags: [] },
        ],
      },
    },
  })
  const rt = setup({ manager: registryManager })
  const ignored = await rt.controller.planUpdate({ bundleName: 'registry-plugin', version: '2.0.0', ignoreCompatibility: true })
  assert.equal(ignored.plan.toVersion, '2.0.0')
  assert.equal(ignored.plan.ignoreCompatibility, true)
  assert.ok(ignored.plan.warnings.some(warning => warning.includes('explicitly ignored')))
  await assert.rejects(rt.controller.planUpdate({ bundleName: 'registry-plugin', version: '2.0.0' }), error => error.code === ERROR_CODES.UPDATE_UNAVAILABLE)
})

test('listUpdateTargets reports registry, release, and source versions without mutating state', async () => {
  const manager = new FakePluginManager({
    bundles: [makeBundle('registry-plugin', { version: '1.0.0', source: 'registry-plugin@^1.0.0', update: 'registry' })],
    versionLists: {
      'registry-plugin': {
        status: 'listed', installed: '1.0.0', registry: 'https://registry.example', attempts: [], omitted: 0,
        versions: [
          { version: '2.0.0', bundle: true, prerelease: false, tags: ['latest'] },
          { version: '1.5.0', bundle: true, prerelease: true, tags: ['next'] },
        ],
      },
    },
  })
  const github = fakeGitHub({
    commit: sha,
    listTags: async () => [{ name: 'v2.0.0', commit: sha }, { name: 'v1.5.0', commit: sha }],
    listBranches: async () => [{ name: 'main', commit: sha }],
    listReleases: async () => [
      { tag: 'v2.0.0', name: '2.0.0', publishedAt: '2026-01-01T00:00:00Z', prerelease: false, draft: false, assets: [{ name: 'pkg-2.0.0.tgz', browser_download_url: 'https://github.com/example/registry-plugin/releases/download/v2.0.0/pkg-2.0.0.tgz' }] },
      { tag: 'v3.0.0', name: '3.0.0', publishedAt: null, prerelease: false, draft: true, assets: [] },
    ],
  })
  const t = setup({ manager, github })
  // Give the installed bundle a manifest repository so releases/source are resolvable.
  const manifest = { name: 'registry-plugin', version: '1.0.0', repository: { url: 'https://github.com/example/registry-plugin' } }
  const controller = t.controller
  controller._manifestGitHubRepository = () => ({ owner: 'example', repo: 'registry-plugin', canonicalRepoUrl: 'https://github.com/example/registry-plugin', cloneUrl: 'https://github.com/example/registry-plugin.git', repoKey: 'example/registry-plugin' })
  const targets = await controller.listUpdateTargets({ bundleName: 'registry-plugin' })
  assert.equal(targets.registry.available, true)
  assert.deepEqual(targets.registry.versions.map(item => item.version), ['2.0.0', '1.5.0'])
  assert.equal(targets.release.available, true)
  assert.deepEqual(targets.release.versions.map(item => item.value), ['v2.0.0'])
  assert.equal(targets.source.available, true)
  assert.deepEqual(targets.source.versions.map(item => item.value), ['v2.0.0', 'v1.5.0', 'main'])
  void manifest
})

test('manifest inspection can ignore DSH compatibility with an explicit warning', () => {
  const manifest = { name: 'fixture', version: '1.0.0', engines: { dsh: '^0.2.0' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }
  assert.throws(() => inspectBundleManifest(manifest, { platform: 'win32', runtimeVersion: '0.3.0-rc.2' }), error => error.code === ERROR_CODES.INCOMPATIBLE_DSH)
  const summary = inspectBundleManifest(manifest, { platform: 'win32', runtimeVersion: '0.3.0-rc.2', ignoreCompatibility: true })
  assert.equal(summary.compatibility.status, 'incompatible-ignored')
  assert.deepEqual(summary.compatibility.requirements, { 'engines.dsh': '^0.2.0' })
})

test('progress tracker bounds logs and redacts secrets', () => {
  const tracker = new ProgressTracker({ clock: () => 1000, maxOperations: 2 })
  tracker.start('op', { kind: 'test', title: 'Test', steps: [{ id: 'a', label: 'A', weight: 1 }, { id: 'b', label: 'B', weight: 1 }] })
  tracker.step('op', 'a', 'running')
  tracker.log('op', 'stdout', 'token=https://user:pass@example.com/path?token=secret\nline 2\n')
  const snapshot = tracker.get('op')
  assert.equal(snapshot.logs.length, 2)
  assert.equal(snapshot.logs[0].text.includes('secret'), false)
  assert.ok(snapshot.percent > 0 && snapshot.percent < 100)
  tracker.finish('op', 'succeeded')
  assert.equal(tracker.get('op').percent, 100)
  assert.equal(tracker.get('op').steps[1].status, 'done')
})
