import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { ManagerStore } from '../../src/store.js'
import { createMemoryDomain, fakeGitHub, FakePluginManager, makeBundle, samplePreflight } from '../helpers.js'

const sha = '1234567890abcdef1234567890abcdef12345678'
const repoUrl = 'https://github.com/example/github-fixture-plugin'

const repoManifest = {
  name: 'github-fixture-plugin',
  version: '1.2.3',
  dsh: { bundle: { patch: 'cordis.patch.yml' } },
  engines: { dsh: '>=0.3.0-0 <0.4.0-0' },
}

function npmFetchFor(versions) {
  const calls = []
  const fetchFn = async url => {
    calls.push(String(url))
    return new Response(JSON.stringify({ name: 'github-fixture-plugin', 'dist-tags': { latest: Object.keys(versions).at(-1) }, versions }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  fetchFn.calls = calls
  return fetchFn
}

function npmManifest(overrides = {}) {
  return {
    name: 'github-fixture-plugin',
    version: '1.2.3',
    dsh: { bundle: { patch: 'cordis.patch.yml' } },
    engines: { dsh: '>=0.3.0-0 <0.4.0-0' },
    repository: { type: 'git', url: 'git+https://github.com/example/github-fixture-plugin.git' },
    gitHead: sha,
    ...overrides,
  }
}

function setup(overrides = {}) {
  let now = Date.parse('2026-12-16T03:00:00.000Z')
  const domain = createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => now })
  const manager = overrides.manager ?? new FakePluginManager({ bundles: [] })
  const github = overrides.github ?? fakeGitHub({
    commit: sha,
    getRepositoryFile: async (_repo, _ref, filePath) => filePath === 'package.json'
      ? { path: filePath, sha: null, size: 200, bytes: Buffer.from(JSON.stringify(repoManifest)), content: JSON.stringify(repoManifest) }
      : null,
  })
  const controller = new GitHubPluginManager({
    pluginManager: manager,
    store,
    github,
    npmFetchFn: overrides.npmFetchFn,
    commands: { async run() { throw new Error('unexpected subprocess call') } },
    profile: { dir: 'unused', packageManager: undefined },
    runtimeVersion: '0.3.0-rc.2',
    clock: () => now,
    confirmationTtlMs: 60000,
    preflightInstallFn: overrides.preflightInstallFn ?? (async () => samplePreflight()),
    preflightBackfillFn: async () => { throw new Error('not used') },
    preflightGitHubFn: overrides.preflightGitHubFn ?? (async () => samplePreflight()),
  })
  return { controller, store, manager, domain }
}

test('a GitHub URL whose commit is published as an npm package plans a registry install', async () => {
  const npmFetch = npmFetchFor({ '1.2.3': npmManifest() })
  const t = setup({ npmFetchFn: npmFetch })
  const planned = await t.controller.planInstall({ url: repoUrl, refKind: 'branch', ref: 'main' })
  assert.equal(planned.plan.installSource, 'registry')
  assert.equal(planned.plan.registry, 'https://registry.npmjs.org/')
  assert.equal(planned.plan.installSpec, 'github-fixture-plugin@1.2.3')
  assert.equal(planned.plan.repo.canonicalRepoUrl, repoUrl)
  assert.equal(planned.plan.commit, sha)
  assert.deepEqual(planned.plan.selector, { kind: 'branch', value: 'main' })
  assert.equal(planned.plan.package.version, '1.2.3')
  assert.ok(planned.plan.warnings.some(warning => warning.includes('npm package')))
  const confirmed = await t.controller.confirmInstall(planned.confirmationToken)
  const installCall = t.manager.calls.find(call => call.method === 'installBundle')
  assert.equal(installCall.spec, 'github-fixture-plugin@1.2.3')
  assert.equal(installCall.options.registry, 'https://registry.npmjs.org/')
  assert.equal(confirmed.bundle.version, '1.2.3')
})

test('a stale npm gitHead still auto-selects npm when repository and version match', async () => {
  const npmFetch = npmFetchFor({ '1.2.3': npmManifest({ gitHead: 'f'.repeat(40) }) })
  const t = setup({ npmFetchFn: npmFetch })
  const planned = await t.controller.planInstall({ url: repoUrl })
  assert.equal(planned.plan.installSource, 'registry')
  assert.equal(planned.plan.installSpec, 'github-fixture-plugin@1.2.3')
  assert.ok(planned.plan.warnings.some(warning => warning.includes('gitHead') && warning.includes('treated as this source')))
})

test('an npm package pointing at another repository is not auto-selected', async () => {
  const npmFetch = npmFetchFor({ '1.2.3': npmManifest({ repository: { type: 'git', url: 'git+https://github.com/other/repo.git' } }) })
  const t = setup({ npmFetchFn: npmFetch })
  const planned = await t.controller.planInstall({ url: repoUrl })
  assert.equal(planned.plan.installSource, undefined)
  assert.ok(planned.plan.warnings.some(warning => warning.includes('different repository')))
})

test('missing repository and gitHead metadata does not auto-select npm', async () => {
  const manifest = npmManifest()
  delete manifest.repository
  delete manifest.gitHead
  const npmFetch = npmFetchFor({ '1.2.3': manifest })
  const t = setup({ npmFetchFn: npmFetch })
  const planned = await t.controller.planInstall({ url: repoUrl })
  assert.equal(planned.plan.installSource, undefined)
  assert.ok(planned.plan.warnings.some(warning => warning.includes('no repository or gitHead metadata')))
})

test('a Git fallback warns when package.json build outputs are not committed', async () => {
  const manifest = { ...repoManifest, main: 'lib/index.js' }
  const github = fakeGitHub({
    commit: sha,
    getRepositoryFile: async (_repo, _ref, filePath) => filePath === 'package.json'
      ? { path: filePath, sha: null, size: 200, bytes: Buffer.from(JSON.stringify(manifest)), content: JSON.stringify(manifest) }
      : null,
  })
  const npmFetch = npmFetchFor({ '9.9.9': npmManifest({ version: '9.9.9', gitHead: 'f'.repeat(40) }) })
  const t = setup({ github, npmFetchFn: npmFetch })
  const planned = await t.controller.planInstall({ url: repoUrl })
  assert.ok(planned.plan.warnings.some(warning => warning.includes('build outputs') && warning.includes('lib/index.js')))
})

test('planUpdate accepts an explicit GitHub URL and ref selector', async () => {
  const oldCommit = 'b'.repeat(40)
  const source = `https://github.com/example/github-fixture-plugin.git#${oldCommit}`
  const manager = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', { version: '1.0.0', source, update: 'git' })],
  })
  const t = setup({ manager })
  const planned = await t.controller.planUpdate({
    bundleName: 'github-fixture-plugin',
    url: repoUrl,
    refKind: 'tag',
    ref: 'v1.1.0',
  })
  assert.equal(planned.plan.updateKind, 'github')
  assert.equal(planned.plan.repo.canonicalRepoUrl, repoUrl)
  assert.equal(planned.plan.commit, sha)
  assert.deepEqual(planned.plan.selector, { kind: 'tag', value: 'v1.1.0' })
  assert.equal(planned.plan.toVersion, '1.2.3')
  assert.equal(planned.plan.installSpec, `https://github.com/example/github-fixture-plugin.git#${sha}`)
})

test('planUpdate rejects a malformed explicit URL before any GitHub call', async () => {
  const manager = new FakePluginManager({
    bundles: [makeBundle('github-fixture-plugin', { version: '1.0.0', source: `https://github.com/example/github-fixture-plugin.git#${'b'.repeat(40)}`, update: 'git' })],
  })
  const t = setup({ manager })
  await assert.rejects(t.controller.planUpdate({ bundleName: 'github-fixture-plugin', url: 'not a url' }), error => error.code === 'INVALID_GITHUB_URL')
})

test('planUpdate tolerates a scoped installed name matching the repository tail', async () => {
  const oldCommit = 'b'.repeat(40)
  const source = `https://github.com/example/github-fixture-plugin.git#${oldCommit}`
  const manager = new FakePluginManager({
    bundles: [makeBundle('@example/github-fixture-plugin', { version: '1.0.0', source, update: 'git' })],
  })
  const t = setup({ manager })
  const planned = await t.controller.planUpdate({
    bundleName: '@example/github-fixture-plugin',
    url: repoUrl,
    refKind: 'tag',
    ref: 'v1.1.0',
  })
  assert.equal(planned.plan.updateKind, 'github')
  assert.equal(planned.plan.bundleName, '@example/github-fixture-plugin')
  assert.equal(planned.plan.toBundleName, 'github-fixture-plugin')
  assert.ok(planned.plan.warnings.some(warning => warning.includes('repository-declared name')))
})
