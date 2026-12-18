import assert from 'node:assert/strict'
import test from 'node:test'
import { ERROR_CODES } from '../../src/errors.js'
import { normalizeSelectorInput, resolveSelector } from '../../src/selector.js'

test('install selector defaults to the repository default branch', () => {
  assert.deepEqual(normalizeSelectorInput({}), { kind: 'branch', value: null })
  assert.deepEqual(normalizeSelectorInput({ refKind: 'tag', ref: 'v1.2.3' }), { kind: 'tag', value: 'v1.2.3' })
  assert.deepEqual(normalizeSelectorInput({ refKind: 'commit', ref: 'ABCDEF1' }), { kind: 'commit', value: 'abcdef1' })
})

test('selector validation rejects missing kinds, missing required values, and malformed refs', () => {
  const invalidKind = [{ ref: 'main' }, { refKind: 'main', ref: 'main' }, { refKind: 'pull_request', ref: '1' }]
  for (const input of invalidKind) {
    assert.throws(() => normalizeSelectorInput(input), error => error?.code === ERROR_CODES.INVALID_REF_KIND)
  }
  const invalidRefs = [
    { refKind: 'tag' }, { refKind: 'commit' }, { refKind: 'branch', ref: 'a..b' },
    { refKind: 'branch', ref: 'a b' }, { refKind: 'branch', ref: 'a~1' }, { refKind: 'branch', ref: '-main' },
    { refKind: 'branch', ref: 'a//b' }, { refKind: 'branch', ref: 'a.lock' }, { refKind: 'commit', ref: 'xyz1234' },
  ]
  for (const input of invalidRefs) {
    assert.throws(() => normalizeSelectorInput(input), error => error?.code === ERROR_CODES.INVALID_REF)
  }
})

test('selector resolution pins branch, tag, release, and short commit to a full SHA', async () => {
  const sha = '1'.repeat(40)
  const calls = []
  const github = {
    async resolveCommit(repo, ref) {
      calls.push(['commit', ref])
      return sha
    },
    async getLatestRelease() {
      calls.push(['latestRelease'])
      return { tag_name: 'v2.0.0' }
    },
    async getReleaseByTag(repo, tag) {
      calls.push(['releaseByTag', tag])
      return { tag_name: tag }
    },
  }
  const repo = { owner: 'o', repo: 'r' }
  assert.deepEqual(await resolveSelector(github, repo, { defaultBranch: 'main' }, {}), { selector: { kind: 'branch', value: 'main' }, commit: sha })
  assert.deepEqual(await resolveSelector(github, repo, { defaultBranch: 'main' }, { refKind: 'release' }), { selector: { kind: 'release', value: 'v2.0.0' }, commit: sha })
  assert.equal((await resolveSelector(github, repo, { defaultBranch: 'main' }, { refKind: 'release', ref: 'v1.5.0' })).selector.value, 'v1.5.0')
  assert.equal((await resolveSelector(github, repo, { defaultBranch: 'main' }, { refKind: 'commit', ref: 'abc1234' })).commit, sha)
  assert.deepEqual(calls.slice(0, 4), [['commit', 'main'], ['latestRelease'], ['commit', 'v2.0.0'], ['releaseByTag', 'v1.5.0']])
})
