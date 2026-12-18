import assert from 'node:assert/strict'
import test from 'node:test'
import { ERROR_CODES } from '../../src/errors.js'
import {
  buildMirrorRecord,
  canonicalizeMirroredUrl,
  mirrorApiUrl,
  mirrorDownloadUrl,
  mirrorGitUrl,
  normalizeMirrorPrefix,
  normalizeMirrorTemplate,
  probeDownloadUrl,
} from '../../src/mirrors.js'
import { parseGitHubFromSource, parseGitHubRepositoryUrl, parseGitHubSourcePin, pinnedMirrorInstallSpec } from '../../src/url.js'
import { scanBundles } from '../../src/scanner.js'
import { makeBundle } from '../helpers.js'

const now = '2026-12-16T00:00:00.000Z'
const repo = parseGitHubRepositoryUrl('https://github.com/acme/plugin')
const sha = 'a'.repeat(40)

test('mirror prefix normalization requires a plain http(s) URL and keeps a trailing slash', () => {
  assert.equal(normalizeMirrorPrefix('https://ghproxy.net'), 'https://ghproxy.net/')
  assert.equal(normalizeMirrorPrefix('https://ghproxy.net/base'), 'https://ghproxy.net/base/')
  assert.equal(normalizeMirrorPrefix(''), null)
  for (const bad of ['ftp://example.com/', 'https://user:pass@example.com/', 'https://example.com/?x=1', 'https://example.com/{url}', 'not a url', 'https://example.com/#x']) {
    assert.throws(() => normalizeMirrorPrefix(bad), error => error.code === ERROR_CODES.INVALID_MIRROR)
  }
})

test('mirror templates validate placeholders and rendered URLs', () => {
  assert.equal(normalizeMirrorTemplate('https://gh.proxy/{url}', 'gitTemplate', new Set(['url', 'owner', 'repo', 'host'])), 'https://gh.proxy/{url}')
  assert.equal(normalizeMirrorTemplate('https://gitclone.com/github.com/{owner}/{repo}.git', 'gitTemplate', new Set(['url', 'owner', 'repo', 'host'])), 'https://gitclone.com/github.com/{owner}/{repo}.git')
  assert.equal(normalizeMirrorTemplate('https://api.mirror{path}', 'apiTemplate', new Set(['url', 'path'])), 'https://api.mirror{path}')
  assert.throws(() => normalizeMirrorTemplate('https://x/{unknown}', 'gitTemplate', new Set(['url'])), error => error.code === ERROR_CODES.INVALID_MIRROR)
  assert.throws(() => normalizeMirrorTemplate('https://x/{owner}', 'gitTemplate', new Set(['url', 'owner', 'repo'])), error => error.code === ERROR_CODES.INVALID_MIRROR)
  assert.throws(() => normalizeMirrorTemplate('javascript:alert(1){url}', 'gitTemplate', new Set(['url'])), error => error.code === ERROR_CODES.INVALID_MIRROR)
})

test('buildMirrorRecord creates, edits, and validates records', () => {
  const record = buildMirrorRecord({ prefix: 'https://ghproxy.net' }, { now })
  assert.equal(record.name, 'ghproxy.net')
  assert.equal(record.prefix, 'https://ghproxy.net/')
  assert.equal(record.enabled, true)
  assert.equal(record.createdAt, now)
  const edited = buildMirrorRecord({ id: record.id, name: 'Mirror', enabled: false }, { existing: record, now: '2026-12-16T01:00:00.000Z' })
  assert.equal(edited.id, record.id)
  assert.equal(edited.prefix, record.prefix)
  assert.equal(edited.createdAt, now)
  assert.equal(edited.enabled, false)
  assert.equal(edited.updatedAt, '2026-12-16T01:00:00.000Z')
  assert.throws(() => buildMirrorRecord({ name: 'empty' }, { now }), error => error.code === ERROR_CODES.INVALID_MIRROR)
})

test('GitHub links translate through prefix and template mirrors', () => {
  const prefixMirror = buildMirrorRecord({ name: 'ghproxy', prefix: 'https://ghproxy.net/' }, { now })
  assert.equal(mirrorGitUrl(prefixMirror, repo), 'https://ghproxy.net/https://github.com/acme/plugin.git')
  assert.equal(
    mirrorDownloadUrl(prefixMirror, 'https://github.com/acme/plugin/releases/download/v1.2.3/plugin-1.2.3.tgz', { owner: 'acme', repo: 'plugin', tag: 'v1.2.3', file: 'plugin-1.2.3.tgz' }),
    'https://ghproxy.net/https://github.com/acme/plugin/releases/download/v1.2.3/plugin-1.2.3.tgz',
  )
  assert.equal(mirrorApiUrl(prefixMirror, 'https://api.github.com/repos/acme/plugin', '/repos/acme/plugin'), null)

  const templateMirror = buildMirrorRecord({
    name: 'tpl',
    gitTemplate: 'https://git.example/{owner}/{repo}.git',
    downloadTemplate: 'https://dl.example/{owner}/{repo}/{tag}/{file}',
    apiTemplate: 'https://api.example{path}',
  }, { now })
  assert.equal(mirrorGitUrl(templateMirror, repo), 'https://git.example/acme/plugin.git')
  assert.equal(
    mirrorDownloadUrl(templateMirror, 'https://github.com/acme/plugin/releases/download/v1.2.3/plugin-1.2.3.tgz', { owner: 'acme', repo: 'plugin', tag: 'v1.2.3', file: 'plugin-1.2.3.tgz' }),
    'https://dl.example/acme/plugin/v1.2.3/plugin-1.2.3.tgz',
  )
  assert.equal(mirrorApiUrl(templateMirror, 'https://api.github.com/repos/acme/plugin/contents/package.json?ref=a', '/repos/acme/plugin/contents/package.json?ref=a'), 'https://api.example/repos/acme/plugin/contents/package.json?ref=a')
})

test('mirror-translated installed sources are recognized back as canonical GitHub repositories', () => {
  const prefixMirror = buildMirrorRecord({ name: 'ghproxy', prefix: 'https://ghproxy.net' }, { now })
  const mirrors = [prefixMirror]
  const spec = 'git+https://ghproxy.net/https://github.com/acme/plugin.git#' + sha + '&path:/packages/plugin'
  assert.equal(canonicalizeMirroredUrl(spec, mirrors), 'git+https://github.com/acme/plugin.git#' + sha + '&path:/packages/plugin')
  const parsed = parseGitHubSourcePin(spec, mirrors)
  assert.equal(parsed.repo.canonicalRepoUrl, 'https://github.com/acme/plugin')
  assert.equal(parsed.commit, sha)
  assert.equal(parsed.subdirectory, 'packages/plugin')
  assert.equal(parseGitHubFromSource('https://ghproxy.net/https://github.com/acme/plugin.git', mirrors).canonicalRepoUrl, 'https://github.com/acme/plugin')
  assert.equal(parseGitHubFromSource(spec, []), null)
  assert.equal(pinnedMirrorInstallSpec('https://ghproxy.net/https://github.com/acme/plugin.git', sha, 'packages/plugin'), spec)
})

test('download URL probing treats 2xx/3xx as available and failures as unavailable', async () => {
  const ok = await probeDownloadUrl(async () => new Response(null, { status: 206 }), 'https://mirror/x')
  assert.equal(ok.ok, true)
  const missing = await probeDownloadUrl(async () => new Response(null, { status: 404 }), 'https://mirror/x')
  assert.equal(missing.ok, false)
  const failed = await probeDownloadUrl(async () => { throw new Error('network down') }, 'https://mirror/x')
  assert.equal(failed.ok, false)
})

test('scanner recognizes a mirror-installed bundle source when mirrors are supplied', () => {
  const mirrors = [buildMirrorRecord({ name: 'ghproxy', prefix: 'https://ghproxy.net' }, { now })]
  const scan = scanBundles({
    bundles: [makeBundle('p', {
      version: '1.0.0',
      source: 'git+https://ghproxy.net/https://github.com/acme/plugin.git#' + sha + '&path:/packages/plugin',
      update: 'git',
    })],
    profileDir: 'unused',
    manifestReader: () => ({ name: 'p', version: '1.0.0' }),
    mirrors,
  })
  assert.equal(scan.entries[0].hasGithubSource, true)
  assert.equal(scan.entries[0].githubSourceUrl, 'https://github.com/acme/plugin')
  assert.equal(scan.entries[0].nativeGithubSubdirectory, 'packages/plugin')
})
