import assert from 'node:assert/strict'
import test from 'node:test'
import { ERROR_CODES } from '../../src/errors.js'
import {
  githubRepositoryFromMetadata,
  normalizeSubdirectory,
  parseGitHubFromSource,
  parseGitHubRepositoryUrl,
  parseGitHubSourcePin,
  pinnedInstallSpec,
} from '../../src/url.js'

function rejectsWithCode(fn, code) {
  assert.throws(fn, error => error?.code === code)
}

test('GitHub URLs accept only canonical public repository forms and normalize safe variants', () => {
  assert.deepEqual(parseGitHubRepositoryUrl('https://github.com/Owner/Repo'), {
    owner: 'Owner',
    repo: 'Repo',
    canonicalRepoUrl: 'https://github.com/Owner/Repo',
    cloneUrl: 'https://github.com/Owner/Repo.git',
    repoKey: 'owner/repo',
  })
  assert.equal(parseGitHubRepositoryUrl('https://www.github.com/Owner/Repo.git/').canonicalRepoUrl, 'https://github.com/Owner/Repo')
  assert.equal(parseGitHubRepositoryUrl('  https://github.com/a/b/  ').canonicalRepoUrl, 'https://github.com/a/b')
})

test('GitHub URLs reject credentials, other hosts, ambiguous paths and traversal', () => {
  const invalid = [
    '', 'not a url', 'http://github.com/owner/repo', 'ftp://github.com/owner/repo',
    'https://gitlab.com/owner/repo', 'https://user:pass@github.com/owner/repo',
    'https://github.com/owner/repo?token=x', 'https://github.com/owner/repo#readme',
    'https://github.com:8443/owner/repo', 'https://github.com/owner',
    'https://github.com/owner/repo/tree/main', 'https://github.com/owner/x/../repo',
    'https://github.com/owner/repo%2f..%2fother', 'https://github.com/-bad/repo',
    'https://github.com/owner/..', 'https://github.com/owner/repo\\..\\x',
    'https://github.com/owner/repo\nx', 'https://github.com/owner/%2e%2e',
  ]
  for (const input of invalid) rejectsWithCode(() => parseGitHubRepositoryUrl(input), ERROR_CODES.INVALID_GITHUB_URL)
})

test('subdirectories are portable, relative, and reject absolute or backslash forms', () => {
  assert.equal(normalizeSubdirectory(undefined), '')
  assert.equal(normalizeSubdirectory('packages/plugin'), 'packages/plugin')
  assert.equal(normalizeSubdirectory('packages/my_plugin-2.0'), 'packages/my_plugin-2.0')

  for (const input of ['', null, '/packages/plugin', 'packages/plugin/', 'packages\\plugin', '..', 'a/../b', 'a/./b', '../x', 'a//b', 'a/CON', 'a/aux.txt', 'a/b.', 'a/b ', 'a/foo:bar', 'a/foo%2fbar', 'a/foo?bar', 'a/foo#bar', 'a/b%2e%2e', 4]) {
    rejectsWithCode(() => normalizeSubdirectory(input), ERROR_CODES.INVALID_SUBDIRECTORY)
  }
})

test('install spec pins a full commit and carries the native path fragment', () => {
  const repo = parseGitHubRepositoryUrl('https://github.com/owner/repo')
  const sha = 'a'.repeat(40)
  assert.equal(pinnedInstallSpec(repo, sha), `https://github.com/owner/repo.git#${sha}`)
  assert.equal(pinnedInstallSpec(repo, sha, 'packages/plugin'), `https://github.com/owner/repo.git#${sha}&path:/packages/plugin`)
  assert.throws(() => pinnedInstallSpec(repo, 'abc'))
})

test('source and metadata helpers do not invent GitHub provenance', () => {
  assert.equal(parseGitHubFromSource('github:Owner/Repo')?.canonicalRepoUrl, 'https://github.com/Owner/Repo')
  assert.equal(parseGitHubFromSource('git+https://github.com/Owner/Repo.git#abc')?.canonicalRepoUrl, 'https://github.com/Owner/Repo')
  assert.equal(parseGitHubFromSource('dsh-obsidian@^1.0.0'), null)
  assert.equal(parseGitHubFromSource('https://example.com/owner/repo'), null)
  assert.equal(githubRepositoryFromMetadata('git+https://github.com/a/b.git', null)?.repo, 'b')
  assert.equal(githubRepositoryFromMetadata(null, 'https://github.com/a/b#readme')?.repo, 'b')
  assert.equal(githubRepositoryFromMetadata(null, null), null)
})

test('pinned GitHub source parsing keeps the commit and subdirectory needed for updates', () => {
  const sha = 'b'.repeat(40)
  const parsed = parseGitHubSourcePin(`github:Owner/Repo#${sha}&path:/packages/plugin`)
  assert.equal(parsed.repo.canonicalRepoUrl, 'https://github.com/Owner/Repo')
  assert.equal(parsed.commit, sha)
  assert.equal(parsed.subdirectory, 'packages/plugin')
  assert.equal(parseGitHubSourcePin(`https://github.com/Owner/Repo.git#${sha}`).subdirectory, '')
  assert.equal(parseGitHubSourcePin('https://github.com/Owner/Repo'), null)
  assert.equal(parseGitHubSourcePin(`github:Owner/Repo#${sha}&path:/../escape`), null)
  assert.equal(parseGitHubSourcePin('https://gitlab.com/Owner/Repo'), null)
})
