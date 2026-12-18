import assert from 'node:assert/strict'
import test from 'node:test'
import { ERROR_CODES } from '../../src/errors.js'
import { GitHubClient } from '../../src/github-client.js'
import { parseGitHubRepositoryUrl } from '../../src/url.js'

const repo = parseGitHubRepositoryUrl('https://github.com/example/plugin')

function jsonResponse(status, body, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers })
}

test('API requests try configured mirrors first and fall back to official GitHub on failure', async () => {
  const calls = []
  const client = new GitHubClient({
    apiMirrors: () => [{ name: 'API mirror', apiTemplate: 'https://api.mirror.example{path}', enabled: true }],
    fetchFn: async (url) => {
      calls.push(url)
      if (url.startsWith('https://api.mirror.example/')) return jsonResponse(502, { message: 'bad gateway' })
      return jsonResponse(200, { name: 'plugin', owner: { login: 'example' }, default_branch: 'main', private: false })
    },
  })
  const info = await client.getRepository(repo)
  assert.equal(info.defaultBranch, 'main')
  assert.deepEqual(calls, [
    'https://api.mirror.example/repos/example/plugin',
    'https://api.github.com/repos/example/plugin',
  ])
})

test('a mirror 404 also falls through to the official GitHub API', async () => {
  const calls = []
  const client = new GitHubClient({
    apiMirrors: () => [{ name: 'API mirror', apiTemplate: 'https://api.mirror.example{path}', enabled: true }],
    fetchFn: async (url) => {
      calls.push(url)
      if (url.startsWith('https://api.mirror.example/')) return jsonResponse(404, { message: 'Not Found' })
      return jsonResponse(200, { name: 'plugin', owner: { login: 'example' }, default_branch: 'main', private: false })
    },
  })
  const info = await client.getRepository(repo)
  assert.equal(info.defaultBranch, 'main')
  assert.equal(calls.length, 2)
  assert.ok(calls[1].startsWith('https://api.github.com/'))
})

test('a working mirror answer is used without contacting official GitHub', async () => {
  const calls = []
  const client = new GitHubClient({
    apiMirrors: () => [{ name: 'API mirror', apiTemplate: 'https://api.mirror.example{path}', enabled: true }],
    fetchFn: async (url) => {
      calls.push(url)
      return jsonResponse(200, { name: 'plugin', owner: { login: 'example' }, default_branch: 'trunk', private: false })
    },
  })
  const info = await client.getRepository(repo)
  assert.equal(info.defaultBranch, 'trunk')
  assert.deepEqual(calls, ['https://api.mirror.example/repos/example/plugin'])
})

test('a mirror returning non-JSON HTML falls through to the official API', async () => {
  const calls = []
  const client = new GitHubClient({
    apiMirrors: () => [{ name: 'API mirror', prefix: 'https://proxy.example/', enabled: true, apiTemplate: 'https://proxy.example/{url}' }],
    fetchFn: async (url) => {
      calls.push(url)
      if (url.includes('proxy.example')) return new Response('<html>proxy error</html>', { status: 200 })
      return jsonResponse(200, { name: 'plugin', owner: { login: 'example' }, default_branch: 'main', private: false })
    },
  })
  const info = await client.getRepository(repo)
  assert.equal(info.defaultBranch, 'main')
  assert.equal(calls.length, 2)
  assert.equal(calls[0], 'https://proxy.example/https://api.github.com/repos/example/plugin')
})

test('all mirrors failing with 404 still reports a missing repository via official GitHub', async () => {
  const client = new GitHubClient({
    apiMirrors: () => [{ name: 'API mirror', apiTemplate: 'https://api.mirror.example{path}', enabled: true }],
    fetchFn: async () => jsonResponse(404, { message: 'Not Found' }),
  })
  await assert.rejects(client.getRepository(repo), error => error.code === ERROR_CODES.REPOSITORY_NOT_FOUND_OR_ACCESS_DENIED)
})
