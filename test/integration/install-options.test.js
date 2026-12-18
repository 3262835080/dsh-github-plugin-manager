import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubPluginManager } from '../../src/controller.js'
import { RPC_PATH, handleRpcRequest } from '../../src/rpc.js'
import { ManagerStore } from '../../src/store.js'
import { createMemoryDomain, fakeGitHub, FakePluginManager } from '../helpers.js'

function setup(overrides = {}) {
  let now = Date.parse('2026-12-16T03:00:00.000Z')
  const domain = overrides.domain ?? createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => now })
  const manager = overrides.manager ?? new FakePluginManager({ bundles: [] })
  const github = overrides.github ?? fakeGitHub()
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
  return { controller }
}

test('listInstallOptions lists branches, tags, and releases for a repository URL', async () => {
  const github = fakeGitHub({
    listBranches: async () => [{ name: 'main', commit: 'a'.repeat(40) }, { name: 'dev', commit: 'b'.repeat(40) }],
    listTags: async () => [{ name: 'v1.0.0', commit: 'c'.repeat(40) }, { name: 'v1.1.0', commit: 'd'.repeat(40) }],
    listReleases: async () => [
      { tag: 'v1.1.0', name: 'Release 1.1', publishedAt: '2026-12-01T00:00:00.000Z', prerelease: false, draft: false, assets: [] },
      { tag: 'v1.0.0', name: '', publishedAt: null, prerelease: true, draft: false, assets: [] },
      { tag: 'v2.0.0-draft', name: 'Draft', draft: true, assets: [] },
    ],
  })
  const t = setup({ github })
  const result = await t.controller.listInstallOptions({ url: 'https://github.com/example/github-fixture-plugin' })
  assert.equal(result.repo.canonicalRepoUrl, 'https://github.com/example/github-fixture-plugin')
  assert.equal(result.repo.defaultBranch, 'main')
  assert.deepEqual(result.branches.map(branch => branch.name), ['main', 'dev'])
  assert.deepEqual(result.tags.map(tag => tag.name), ['v1.0.0', 'v1.1.0'])
  assert.deepEqual(result.releases.map(release => release.tag), ['v1.1.0', 'v1.0.0'])
  assert.equal(result.releases[0].name, 'Release 1.1')
  assert.equal(result.releases[1].name, 'v1.0.0')
  assert.equal(result.releases[1].prerelease, true)
  assert.deepEqual(result.warnings, [])
})

test('listInstallOptions reports partial list failures as warnings', async () => {
  const github = fakeGitHub({
    listBranches: async () => { throw new Error('branches unavailable') },
    listTags: async () => [{ name: 'v1.0.0', commit: 'c'.repeat(40) }],
    listReleases: async () => [],
  })
  const t = setup({ github })
  const result = await t.controller.listInstallOptions({ url: 'https://github.com/example/github-fixture-plugin' })
  assert.deepEqual(result.branches, [])
  assert.deepEqual(result.tags.map(tag => tag.name), ['v1.0.0'])
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /^branches:/)
})

test('listInstallOptions rejects invalid URLs and the RPC route forwards the action', async () => {
  const t = setup()
  await assert.rejects(t.controller.listInstallOptions({ url: 'not a url' }), error => error.code === 'INVALID_GITHUB_URL')
  const calls = []
  const controller = {
    runtimeVersion: 'test',
    async listInstallOptions(input) {
      calls.push(input)
      return { repo: { canonicalRepoUrl: 'https://github.com/example/repo' }, branches: [], tags: [], releases: [], warnings: [] }
    },
  }
  const request = new Request('http://127.0.0.1' + RPC_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'list-install-options', url: 'https://github.com/example/repo', ignored: true }),
  })
  const response = await handleRpcRequest(request, controller)
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.deepEqual(calls, [{ url: 'https://github.com/example/repo' }])
})

test('listInstallOptions reports an npm package published by the default branch', async () => {
  const sha = 'c'.repeat(40)
  const manifest = {
    name: 'github-fixture-plugin', version: '1.2.3',
    dsh: { bundle: { patch: 'cordis.patch.yml' } },
    repository: { type: 'git', url: 'git+https://github.com/example/github-fixture-plugin.git' },
    gitHead: sha,
  }
  const github = fakeGitHub({
    commit: sha,
    getRepositoryFile: async (_repo, _ref, filePath) => filePath === 'package.json'
      ? { path: filePath, sha: null, size: 200, bytes: Buffer.from(JSON.stringify(manifest)), content: JSON.stringify(manifest) }
      : null,
  })
  const npmFetch = async () => new Response(JSON.stringify({
    name: 'github-fixture-plugin',
    'dist-tags': { latest: '1.2.3' },
    versions: { '1.2.3': manifest },
  }), { status: 200, headers: { 'content-type': 'application/json' } })
  const t = setup({ github })
  t.controller._npmFetch = npmFetch
  const result = await t.controller.listInstallOptions({ url: 'https://github.com/example/github-fixture-plugin' })
  assert.ok(result.npmPackage, 'npm hint should be present')
  assert.equal(result.npmPackage.packageName, 'github-fixture-plugin')
  assert.equal(result.npmPackage.version, '1.2.3')
  assert.equal(result.npmPackage.registry, 'https://registry.npmjs.org/')
})
