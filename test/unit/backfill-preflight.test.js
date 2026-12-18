import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { ERROR_CODES } from '../../src/errors.js'
import { preflightBackfillCandidate, preflightGitHubTarget } from '../../src/staging.js'
import { parseGitHubRepositoryUrl } from '../../src/url.js'

const commit = 'a'.repeat(40)
const repo = parseGitHubRepositoryUrl('https://github.com/example/plugin')
const patch = '- insert:\n    - id: fixture-row\n      name: fixture\n'

function manifest(overrides = {}) {
  return {
    name: 'registry-plugin',
    version: '1.0.0',
    description: 'Remote fixture',
    author: 'Fixture Author',
    type: 'module',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    ...overrides,
  }
}

function remoteGithub(files) {
  const calls = []
  return {
    calls,
    async getRepositoryFile(_repo, _ref, filePath) {
      calls.push(filePath)
      const content = files[filePath]
      if (content === undefined) return null
      const bytes = Buffer.from(content, 'utf8')
      return { path: filePath, sha: 'file-sha', size: bytes.length, bytes, content }
    },
  }
}

function verify(files) {
  return preflightBackfillCandidate({
    github: remoteGithub(files),
    repo,
    commit,
    subdirectory: '',
  })
}

test('backfill verification reads only the manifest and patch files through the GitHub client', async () => {
  const github = remoteGithub({
    'package.json': JSON.stringify(manifest()),
    'cordis.patch.yml': patch,
  })
  const result = await preflightBackfillCandidate({ github, repo, commit, subdirectory: '' })
  assert.equal(result.package.name, 'registry-plugin')
  assert.equal(result.package.version, '1.0.0')
  assert.equal(result.package.metadata.author, 'Fixture Author')
  assert.equal(result.patches.length, 1)
  assert.equal(result.patches[0].path, 'cordis.patch.yml')
  assert.equal(result.patches[0].bytes, Buffer.byteLength(patch))
  assert.equal(result.patches[0].sha256, createHash('sha256').update(patch).digest('hex'))
  assert.deepEqual(github.calls, ['package.json', 'cordis.patch.yml'])
})

test('backfill verification refuses a missing manifest, a non-bundle, an escaping patch path, and a missing patch', async () => {
  await assert.rejects(verify({}), error => error.code === ERROR_CODES.BACKFILL_MISMATCH)
  await assert.rejects(
    verify({ 'package.json': JSON.stringify(manifest({ dsh: { client: { platform: 'web' } } })) }),
    error => error.code === ERROR_CODES.BACKFILL_MISMATCH,
  )
  await assert.rejects(
    verify({
      'package.json': JSON.stringify(manifest({ dsh: { bundle: { patch: '../outside.yml' } } })),
    }),
    error => error.code === ERROR_CODES.PATH_OUTSIDE_ROOT,
  )
  await assert.rejects(
    verify({ 'package.json': JSON.stringify(manifest()) }),
    error => error.code === ERROR_CODES.INVALID_MANIFEST,
  )
})

test('backfill verification accepts a package subdirectory', async () => {
  const github = remoteGithub({
    'packages/plugin/package.json': JSON.stringify(manifest()),
    'packages/plugin/cordis.patch.yml': patch,
  })
  const result = await preflightBackfillCandidate({
    github,
    repo,
    commit,
    subdirectory: 'packages/plugin',
  })
  assert.equal(result.package.name, 'registry-plugin')
  assert.equal(result.package.version, '1.0.0')
  assert.deepEqual(github.calls, ['packages/plugin/package.json', 'packages/plugin/cordis.patch.yml'])
})

test('GitHub target verification reads the package subdirectory through the API without running dependencies', async () => {
  const github = remoteGithub({
    'packages/plugin/package.json': JSON.stringify(manifest({ version: '2.0.0' })),
    'packages/plugin/cordis.patch.yml': patch,
  })
  const result = await preflightGitHubTarget({
    github,
    repo,
    commit,
    subdirectory: 'packages/plugin',
    runtimeVersion: '0.3.0-rc.2',
    platform: 'linux',
  })
  assert.equal(result.package.name, 'registry-plugin')
  assert.equal(result.package.version, '2.0.0')
  assert.equal(result.compatibility.status, 'compatible')
  assert.ok(result.riskList.some(risk => risk.id === 'host-code'))
  assert.equal(result.patches.length, 1)
  assert.equal(result.patches[0].path, 'cordis.patch.yml')
  assert.deepEqual(github.calls, ['packages/plugin/package.json', 'packages/plugin/cordis.patch.yml'])
})

test('GitHub target verification refuses a bundle incompatible with the running DSH version', async () => {
  const github = remoteGithub({
    'package.json': JSON.stringify(manifest({ engines: { dsh: '^0.2.0' } })),
    'cordis.patch.yml': patch,
  })
  await assert.rejects(
    preflightGitHubTarget({
      github,
      repo,
      commit,
      subdirectory: '',
      runtimeVersion: '0.3.0-rc.2',
      platform: 'linux',
    }),
    error => error.code === ERROR_CODES.INCOMPATIBLE_DSH,
  )
})
