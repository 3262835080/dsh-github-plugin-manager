import assert from 'node:assert/strict'
import test from 'node:test'
import { ERROR_CODES } from '../../src/errors.js'
import { GitHubClient } from '../../src/github-client.js'
import { parseGitHubRepositoryUrl } from '../../src/url.js'

const repo = parseGitHubRepositoryUrl('https://github.com/example/plugin')

function response(status, body, headers = {}) {
  return new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers })
}

test('repository metadata is read with unauthenticated, versioned GitHub headers', async () => {
  let seen
  const client = new GitHubClient({
    fetchFn: async (url, init) => {
      seen = { url, init }
      return response(200, { name: 'plugin', owner: { login: 'example' }, default_branch: 'main', private: false })
    },
  })
  const info = await client.getRepository(repo)
  assert.equal(info.defaultBranch, 'main')
  assert.equal(seen.init.headers.Authorization, undefined)
  assert.equal(seen.init.headers.Accept, 'application/vnd.github+json')
  assert.equal(seen.init.method, 'GET')
  assert.match(seen.url, /\/repos\/example\/plugin$/)
})

test('repository 404 and 403 both use one non-leaking not-found-or-denied error', async () => {
  const notFound = new GitHubClient({ fetchFn: async () => response(404, { message: 'Not Found' }) })
  await assert.rejects(notFound.getRepository(repo), error => error?.code === ERROR_CODES.REPOSITORY_NOT_FOUND_OR_ACCESS_DENIED)
  const denied = new GitHubClient({ fetchFn: async () => response(403, { message: 'Forbidden' }, { 'x-ratelimit-remaining': '59' }) })
  await assert.rejects(denied.getRepository(repo), error => error?.code === ERROR_CODES.REPOSITORY_NOT_FOUND_OR_ACCESS_DENIED)
})

test('rate limits expose reset time and do not retry', async () => {
  let count = 0
  const client = new GitHubClient({
    now: () => Date.parse('2026-12-15T03:00:00Z'),
    fetchFn: async () => {
      count += 1
      return response(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.parse('2026-12-15T04:17:52Z') / 1000) })
    },
  })
  await assert.rejects(client.requestJson('/repos/example/plugin'), error => {
    assert.equal(error.code, ERROR_CODES.GITHUB_RATE_LIMITED)
    assert.equal(error.details.resetAt, '2026-12-15T04:17:52.000Z')
    assert.match(error.message, /2026-12-15T04:17:52/)
    return true
  })
  assert.equal(count, 1)
})

test('HTTP 429 Retry-After and network failures preserve their stage', async () => {
  const limited = new GitHubClient({
    now: () => Date.parse('2026-12-15T03:00:00Z'),
    fetchFn: async () => response(429, {}, { 'retry-after': '30' }),
  })
  await assert.rejects(limited.requestJson('/x'), error => error.code === ERROR_CODES.GITHUB_RATE_LIMITED && error.details.resetAt === '2026-12-15T03:00:30.000Z')

  const offline = new GitHubClient({ fetchFn: async () => { throw new TypeError('fetch failed') } })
  await assert.rejects(offline.requestJson('/x'), error => error.code === ERROR_CODES.NETWORK_FAILED && error.details.stage === 'github-api' && error.details.reason === 'network-error')
})

test('a timed-out GitHub request reports timeout, not an access refusal', async () => {
  const client = new GitHubClient({
    timeoutMs: 10,
    fetchFn: async (_url, init) => await new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    }),
  })
  await assert.rejects(client.requestJson('/x'), error => error.code === ERROR_CODES.NETWORK_FAILED && error.details.reason === 'timeout' && error.details.stage === 'github-api')
})

test('ETag revalidation returns cached data and malformed responses remain explicit errors', async () => {
  let count = 0
  let secondIfNoneMatch = null
  const client = new GitHubClient({
    fetchFn: async (_url, init) => {
      count += 1
      if (count === 1) return response(200, { ok: true }, { etag: '"abc"' })
      secondIfNoneMatch = init.headers['If-None-Match']
      return response(304)
    },
  })
  assert.deepEqual(await client.requestJson('/x'), { ok: true })
  assert.deepEqual(await client.requestJson('/x'), { ok: true })
  assert.equal(secondIfNoneMatch, '"abc"')

  const malformed = new GitHubClient({ fetchFn: async () => response(200, 'not json') })
  await assert.rejects(malformed.requestJson('/x'), error => error.code === ERROR_CODES.GITHUB_API_ERROR)
})

test('repository files are decoded from the Contents API with the pinned ref', async () => {
  const commit = 'abcdef0123456789abcdef0123456789abcdef01'
  const text = '{"name":"plugin"}\n'
  let seen
  const client = new GitHubClient({
    fetchFn: async (url, init) => {
      seen = { url, init }
      return response(200, {
        type: 'file',
        encoding: 'base64',
        sha: 'file-sha',
        size: Buffer.byteLength(text),
        content: Buffer.from(text, 'utf8').toString('base64'),
      })
    },
  })
  const file = await client.getRepositoryFile(repo, commit, 'package.json')
  assert.equal(file.path, 'package.json')
  assert.equal(file.sha, 'file-sha')
  assert.equal(file.size, Buffer.byteLength(text))
  assert.equal(file.content, text)
  assert.deepEqual(file.bytes, Buffer.from(text, 'utf8'))
  assert.match(seen.url, /\/repos\/example\/plugin\/contents\/package\.json\?ref=/)
  assert.ok(seen.url.includes(commit))
  assert.equal(seen.init.headers.Authorization, undefined)
  assert.equal(seen.init.headers.Accept, 'application/vnd.github+json')
})

test('missing or non-file entries return null and unsafe repository paths are refused', async () => {
  const missing = new GitHubClient({ fetchFn: async () => response(404, { message: 'Not Found' }) })
  assert.equal(await missing.getRepositoryFile(repo, 'a'.repeat(40), 'package.json'), null)
  const directory = new GitHubClient({ fetchFn: async () => response(200, { type: 'dir' }) })
  assert.equal(await directory.getRepositoryFile(repo, 'a'.repeat(40), 'src'), null)

  const unsafe = new GitHubClient({ fetchFn: async () => { throw new Error('fetch must not run') } })
  for (const path of ['../package.json', '/package.json', 'src//index.js', 'src\\index.js']) {
    await assert.rejects(
      unsafe.getRepositoryFile(repo, 'a'.repeat(40), path),
      error => error.code === ERROR_CODES.INVALID_INPUT,
    )
  }
})
