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
  const preflightCalls = []
  const controller = new GitHubPluginManager({
    pluginManager: manager,
    store,
    github,
    commands: overrides.commands ?? { async run() { throw new Error('unexpected real subprocess call') } },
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
  return { controller, manager, store, domain, github, preflightCalls }
}

test('domestic mirrors persist in the store, can be edited, and can be deleted', async () => {
  const domain = createMemoryDomain()
  const t = setup({ domain })
  const created = await t.controller.saveMirror({ name: 'ghproxy', prefix: 'https://ghproxy.net' })
  assert.equal(created.prefix, 'https://ghproxy.net/')
  assert.equal(created.enabled, true)
  const updated = await t.controller.saveMirror({ id: created.id, enabled: false })
  assert.equal(updated.enabled, false)
  assert.equal(updated.name, 'ghproxy')
  assert.equal(updated.prefix, 'https://ghproxy.net/')

  const reopened = new ManagerStore(domain, { clock: Date.now })
  assert.equal(reopened.listMirrors().length, 1)
  assert.equal(reopened.getMirror(created.id).name, 'ghproxy')
  const deleted = await t.controller.deleteMirror({ id: created.id })
  assert.equal(deleted.deleted, true)
  assert.equal(reopened.listMirrors().length, 0)
  await assert.rejects(t.controller.saveMirror({ id: 'missing', name: 'x' }), error => error.code === ERROR_CODES.INVALID_MIRROR)
  await assert.rejects(t.controller.saveMirror({ name: 'none' }), error => error.code === ERROR_CODES.INVALID_MIRROR)
})

test('install plan receives domestic mirror candidates and records the translated spec with official fallback', async () => {
  const manager = new FakePluginManager({ bundles: [] })
  const calls = []
  let mirrorRecord = null
  const t = setup({
    manager,
    preflightInstallFn: async options => {
      calls.push(options)
      return samplePreflight({
        fetchUrl: 'https://mirror.example/' + repoUrl + '.git',
        mirror: mirrorRecord,
      })
    },
  })
  mirrorRecord = await t.controller.saveMirror({ name: 'FastMirror', prefix: 'https://mirror.example/' })
  const planned = await t.controller.planInstall({ url: repoUrl, progressId: 'mirror-plan' })
  const candidates = calls.at(-1).cloneCandidates
  assert.equal(candidates[0].url, 'https://mirror.example/' + repoUrl + '.git')
  assert.equal(candidates[0].mirror.id, mirrorRecord.id)
  assert.equal(candidates.at(-1).url, repoUrl + '.git')
  assert.equal(candidates.at(-1).mirror, null)
  assert.equal(planned.plan.mirror.name, 'FastMirror')
  assert.equal(planned.plan.installSpec, 'git+https://mirror.example/' + repoUrl + '.git#' + sha)
  assert.equal(planned.plan.officialInstallSpec, repoUrl + '.git#' + sha)
  assert.equal(t.controller.getProgress('mirror-plan').status, 'succeeded')
})

test('install uses the selected mirror spec and records that spec', async () => {
  const mirrorUrl = 'https://mirror.example/' + repoUrl + '.git'
  const t = setup()
  const mirror = await t.controller.saveMirror({ name: 'FastMirror', prefix: 'https://mirror.example/' })
  t.controller._preflightInstall = async () => samplePreflight({ fetchUrl: mirrorUrl, mirror })
  const planned = await t.controller.planInstall({ url: repoUrl })
  const confirmed = await t.controller.confirmInstall(planned.confirmationToken, { progressId: 'mirror-install' })
  const installCall = t.manager.calls.find(call => call.method === 'installBundle')
  assert.equal(installCall.spec, 'git+' + mirrorUrl + '#' + sha)
  assert.equal(confirmed.source.installSpec, 'git+' + mirrorUrl + '#' + sha)
  assert.equal(t.controller.getProgress('mirror-install').status, 'succeeded')
})

test('failed mirror install retries the official GitHub spec and records the official spec', async () => {
  const mirrorUrl = 'https://mirror.example/' + repoUrl + '.git'
  const mirrorSpec = 'git+' + mirrorUrl + '#' + sha
  const officialSpec = repoUrl + '.git#' + sha
  const installSpecs = []
  const manager = new FakePluginManager({
    bundles: [],
    installBehavior: async (mgr, spec, options) => {
      installSpecs.push(spec)
      if (spec === mirrorSpec) {
        return {
          changed: false, application: 'failed', stage: 'install', target: options.expected.name,
          error: { code: 'operation-error', diagnostic: 'mirror fetch failed' },
          packageResult: { exitCode: 1, output: 'mirror fetch failed', truncated: false, logPath: '/test/log/mirror.log' },
          failedAt: 'spec-host',
        }
      }
      const { name, version } = options.expected
      mgr.bundles.push(makeBundle(name, { version, source: spec }))
      return {
        changed: true, application: 'applied', stage: 'enable', target: name, enabled: true, bundle: name, version,
        packageResult: { exitCode: 0, output: 'installed', truncated: false, logPath: '/test/log/official.log' },
      }
    },
  })
  const t = setup({ manager })
  const mirror = await t.controller.saveMirror({ name: 'FastMirror', prefix: 'https://mirror.example/' })
  t.controller._preflightInstall = async () => samplePreflight({ fetchUrl: mirrorUrl, mirror })
  const planned = await t.controller.planInstall({ url: repoUrl })
  const confirmed = await t.controller.confirmInstall(planned.confirmationToken, { progressId: 'mirror-fallback' })
  assert.deepEqual(installSpecs, [mirrorSpec, officialSpec])
  assert.equal(confirmed.source.installSpec, officialSpec)
  assert.equal(t.manager.bundles.find(bundle => bundle.name === 'github-fixture-plugin').version, '1.2.3')
  const progress = t.controller.getProgress('mirror-fallback')
  assert.equal(progress.status, 'succeeded')
  assert.ok(progress.logs.some(line => line.text.includes('retrying with the official GitHub source')))
  assert.equal(progress.logPath, '/test/log/official.log')
})

test('source update probes mirrors in order, skips unavailable ones, and uses the first working mirror', async () => {
  const commands = {
    calls: [],
    async run(request) {
      this.calls.push(request.argv.join(' '))
      const args = request.argv.join(' ')
      if (args.includes('dead.example')) return { exitCode: 2, stdout: '', stderr: 'not found', timedOut: false, aborted: false, truncated: false }
      if (args.includes('good.example')) return { exitCode: 0, stdout: sha + '\tHEAD', stderr: '', timedOut: false, aborted: false, truncated: false }
      throw new Error('unexpected probe: ' + args)
    },
  }
  const source = 'https://github.com/example/github-fixture-plugin.git#' + 'b'.repeat(40)
  const manager = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', { version: '1.0.0', source, update: 'git' })],
  })
  const t = setup({ manager, commands })
  await t.controller.saveMirror({ name: 'DeadMirror', prefix: 'https://dead.example/' })
  await t.controller.saveMirror({ name: 'GoodMirror', prefix: 'https://good.example/' })
  const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin', installSource: 'source', progressId: 'mirror-update' })
  assert.equal(planned.plan.mirror.name, 'GoodMirror')
  assert.equal(planned.plan.installSpec, 'git+https://good.example/https://github.com/example/github-fixture-plugin.git#' + sha)
  assert.equal(planned.plan.officialInstallSpec, 'https://github.com/example/github-fixture-plugin.git#' + sha)
  assert.equal(planned.plan.updateKind, 'github', 'mirror origin differs, so the update uses remove+install instead of native git update')
  assert.ok(commands.calls.some(call => call.includes('dead.example')))
  assert.ok(commands.calls.some(call => call.includes('good.example')))
  const progress = t.controller.getProgress('mirror-update')
  assert.ok(progress.logs.some(line => line.text.includes('Using domestic mirror GoodMirror')))
})

test('source update falls back to the official GitHub spec when no mirror has the repository', async () => {
  const commands = {
    async run() {
      return { exitCode: 2, stdout: '', stderr: 'not found', timedOut: false, aborted: false, truncated: false }
    },
  }
  const source = 'https://github.com/example/github-fixture-plugin.git#' + 'b'.repeat(40)
  const manager = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', { version: '1.0.0', source, update: 'git' })],
  })
  const t = setup({ manager, commands })
  await t.controller.saveMirror({ name: 'DeadMirror', prefix: 'https://dead.example/' })
  const planned = await t.controller.planUpdate({ bundleName: 'github-fixture-plugin', installSource: 'source', progressId: 'mirror-update-official' })
  assert.equal(planned.plan.mirror, null)
  assert.equal(planned.plan.installSpec, 'https://github.com/example/github-fixture-plugin.git#' + sha)
  assert.equal(planned.plan.updateKind, 'git')
  const progress = t.controller.getProgress('mirror-update-official')
  assert.ok(progress.logs.some(line => line.text.includes('using official GitHub source')))
})

test('release asset updates use a mirror only when its download probe succeeds', async () => {
  const assetUrl = 'https://github.com/example/github-fixture-plugin/releases/download/v1.2.3/github-fixture-plugin-1.2.3.tgz'
  const mirrorUrl = 'https://dl.example/' + assetUrl
  const make = (probeStatus) => {
    const github = fakeGitHub({
      commit: sha,
      getLatestRelease: async () => ({
        tag_name: 'v1.2.3',
        assets: [{ name: 'github-fixture-plugin-1.2.3.tgz', state: 'uploaded', browser_download_url: assetUrl }],
      }),
      fetchFn: async url => new Response(null, { status: url === mirrorUrl ? probeStatus : 404 }),
    })
    const manager = new FakePluginManager({
      bundles: [makeBundle('github-fixture-plugin', {
        version: '1.0.0',
        source: 'https://github.com/example/github-fixture-plugin.git#' + 'b'.repeat(40),
        update: 'git',
      })],
    })
    return setup({ manager, github })
  }
  const ok = make(206)
  await ok.controller.saveMirror({ name: 'DownloadMirror', prefix: 'https://dl.example/' })
  const planned = await ok.controller.planUpdate({ bundleName: 'github-fixture-plugin', progressId: 'mirror-release' })
  assert.equal(planned.plan.mirror.name, 'DownloadMirror')
  assert.equal(planned.plan.installSpec, mirrorUrl)
  assert.equal(planned.plan.officialInstallSpec, assetUrl)

  const missing = make(404)
  await missing.controller.saveMirror({ name: 'DownloadMirror', prefix: 'https://dl.example/' })
  const official = await missing.controller.planUpdate({ bundleName: 'github-fixture-plugin', progressId: 'mirror-release-official' })
  assert.equal(official.plan.mirror, null)
  assert.equal(official.plan.installSpec, assetUrl)
})

test('release installs use the matching GitHub release package asset instead of a Git fetch', async () => {
  const assetUrl = 'https://github.com/example/github-fixture-plugin/releases/download/v1.2.3/github-fixture-plugin-1.2.3.tgz'
  const github = fakeGitHub({
    commit: sha,
    getLatestRelease: async () => ({
      tag_name: 'v1.2.3',
      assets: [{ name: 'github-fixture-plugin-1.2.3.tgz', state: 'uploaded', browser_download_url: assetUrl }],
    }),
  })
  const t = setup({
    github,
    preflightInstallFn: async () => { throw new Error('Git preflight must not run for a release package install') },
  })
  const planned = await t.controller.planInstall({ url: repoUrl, refKind: 'release', progressId: 'release-install' })
  assert.equal(planned.plan.selector.kind, 'release')
  assert.equal(planned.plan.installSpec, assetUrl)
  assert.equal(planned.plan.officialInstallSpec, assetUrl)
  assert.deepEqual(planned.plan.releasePackage, { tag: 'v1.2.3', assetName: 'github-fixture-plugin-1.2.3.tgz' })
  assert.ok(planned.plan.warnings.some(warning => warning.includes('release package')))
  const confirmed = await t.controller.confirmInstall(planned.confirmationToken)
  const installCall = t.manager.calls.find(call => call.method === 'installBundle')
  assert.equal(installCall.spec, assetUrl)
  assert.equal(confirmed.source.installSpec, assetUrl)
  const progress = t.controller.getProgress('release-install')
  assert.equal(progress.status, 'succeeded')
  assert.ok(progress.logs.some(line => line.text.includes('provides package asset')))
})

test('release package downloads use a working mirror and fall back to official GitHub on install failure', async () => {
  const assetUrl = 'https://github.com/example/github-fixture-plugin/releases/download/v1.2.3/github-fixture-plugin-1.2.3.tgz'
  const mirrorUrl = 'https://dl.example/' + assetUrl
  const installSpecs = []
  const manager = new FakePluginManager({
    bundles: [],
    installBehavior: async (mgr, spec, options) => {
      installSpecs.push(spec)
      if (spec === mirrorUrl) {
        return {
          changed: false, application: 'failed', stage: 'install', target: options.expected.name,
          error: { code: 'operation-error', diagnostic: 'mirror tarball download failed' },
          packageResult: { exitCode: 1, output: 'mirror tarball download failed', truncated: false, logPath: '/test/log/mirror-asset.log' },
        }
      }
      const { name, version } = options.expected
      mgr.bundles.push(makeBundle(name, { version, source: spec }))
      return {
        changed: true, application: 'applied', stage: 'enable', target: name, enabled: true, bundle: name, version,
        packageResult: { exitCode: 0, output: 'installed', truncated: false, logPath: '/test/log/asset.log' },
      }
    },
  })
  const github = fakeGitHub({
    commit: sha,
    getLatestRelease: async () => ({
      tag_name: 'v1.2.3',
      assets: [{ name: 'github-fixture-plugin-1.2.3.tgz', state: 'uploaded', browser_download_url: assetUrl }],
    }),
    fetchFn: async url => new Response(null, { status: url === mirrorUrl ? 206 : 404 }),
  })
  const t = setup({
    manager,
    github,
    preflightInstallFn: async () => { throw new Error('Git preflight must not run for a release package install') },
  })
  await t.controller.saveMirror({ name: 'DownloadMirror', prefix: 'https://dl.example/' })
  const planned = await t.controller.planInstall({ url: repoUrl, refKind: 'release' })
  assert.equal(planned.plan.mirror.name, 'DownloadMirror')
  assert.equal(planned.plan.installSpec, mirrorUrl)
  assert.equal(planned.plan.officialInstallSpec, assetUrl)
  const confirmed = await t.controller.confirmInstall(planned.confirmationToken, { progressId: 'release-mirror-fallback' })
  assert.deepEqual(installSpecs, [mirrorUrl, assetUrl])
  assert.equal(confirmed.source.installSpec, assetUrl)
  const progress = t.controller.getProgress('release-mirror-fallback')
  assert.equal(progress.status, 'succeeded')
  assert.ok(progress.logs.some(line => line.text.includes('retrying with the official GitHub source')))
})

test('reorderMirrors changes mirror priority order and rejects incomplete or duplicate ids', async () => {
  const t = setup()
  const first = await t.controller.saveMirror({ name: 'First', prefix: 'https://first.example/' })
  const second = await t.controller.saveMirror({ name: 'Second', prefix: 'https://second.example/' })
  const third = await t.controller.saveMirror({ name: 'Third', prefix: 'https://third.example/' })
  assert.deepEqual(t.controller.listMirrors().map(mirror => mirror.name), ['First', 'Second', 'Third'])
  const reordered = await t.controller.reorderMirrors({ ids: [third.id, first.id, second.id] })
  assert.deepEqual(reordered.map(mirror => mirror.name), ['Third', 'First', 'Second'])
  assert.deepEqual(reordered.map(mirror => mirror.order), [1, 2, 3])
  assert.deepEqual(t.controller.listMirrors().map(mirror => mirror.name), ['Third', 'First', 'Second'])
  await assert.rejects(t.controller.reorderMirrors({ ids: [first.id, second.id] }), error => error.code === ERROR_CODES.INVALID_INPUT)
  await assert.rejects(t.controller.reorderMirrors({ ids: [first.id, first.id, second.id] }), error => error.code === ERROR_CODES.INVALID_INPUT)
  await assert.rejects(t.controller.reorderMirrors({ ids: 'nope' }), error => error.code === ERROR_CODES.INVALID_INPUT)
})

test('listLogs and readLog expose only Host plugin manager logs and redact secrets', async () => {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const { temporaryDirectory } = await import('../helpers.js')
  const profileDir = await temporaryDirectory()
  const logDir = profileDir + '/.plugin-manager/logs/operation-abc123'
  await mkdir(logDir, { recursive: true })
  await writeFile(logDir + '/pnpm.log', 'line one\nhttps://user:secret@example.com/x?token=abc\nlast line\n', 'utf8')
  await mkdir(profileDir + '/.plugin-manager/logs/github-connection-xyz', { recursive: true })
  await writeFile(profileDir + '/.plugin-manager/logs/github-connection-xyz/git.log', 'git log output\n', 'utf8')
  const t = setup({ profile: { dir: profileDir, packageManager: undefined } })
  const logs = await t.controller.listLogs({ limit: 10 })
  assert.ok(logs.some(log => log.name === 'operation-abc123' && log.file === 'pnpm.log' && log.kind === 'pnpm'))
  assert.ok(logs.some(log => log.name === 'github-connection-xyz' && log.file === 'git.log' && log.kind === 'git'))
  const pnpmPath = logs.find(log => log.name === 'operation-abc123').path
  const content = await t.controller.readLog({ path: pnpmPath })
  assert.match(content.content, /last line/)
  assert.doesNotMatch(content.content, /secret/)
  const byName = await t.controller.readLog({ name: 'github-connection-xyz', file: 'git.log' })
  assert.match(byName.content, /git log output/)
  await assert.rejects(t.controller.readLog({ path: profileDir + '/package.json' }), error => error.code === ERROR_CODES.INVALID_INPUT)
  await assert.rejects(t.controller.readLog({ path: profileDir + '/.plugin-manager/logs/../../package.json' }), error => error.code === ERROR_CODES.INVALID_INPUT)
})
