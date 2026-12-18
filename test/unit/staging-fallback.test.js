import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { stageRepository } from '../../src/staging.js'
import { parseGitHubRepositoryUrl } from '../../src/url.js'

const commit = '1234567890abcdef1234567890abcdef12345678'
const repo = parseGitHubRepositoryUrl('https://github.com/example/fixture')

test('a failed mirror fetch that leaves shallow.lock does not poison the official fallback attempt', async () => {
  const fetchCalls = []
  let lockSeenOnFallback = true
  const ok = { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, truncated: false }
  const commands = {
    async run(request) {
      const argv = request.argv
      const action = argv[1]
      if (action === 'init') {
        await mkdir(path.join(request.cwd, '.git'), { recursive: true })
        return ok
      }
      if (action === 'config') return ok
      if (action === 'fetch') {
        const url = argv[argv.length - 2]
        fetchCalls.push({ url, cwd: request.cwd })
        if (url.includes('mirror.example')) {
          // Simulate Git leaving a stale shallow lock after a failed shallow fetch.
          await writeFile(path.join(request.cwd, '.git', 'shallow.lock'), 'stale')
          return { ...ok, exitCode: 128, stderr: 'fatal: could not read from mirror' }
        }
        lockSeenOnFallback = existsSync(path.join(request.cwd, '.git', 'shallow.lock'))
        return ok
      }
      if (action === 'checkout') {
        await writeFile(path.join(request.cwd, 'package.json'), JSON.stringify({
          name: 'fixture-plugin', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } },
        }))
        await writeFile(path.join(request.cwd, 'cordis.patch.yml'), '- insert: []\n')
        return ok
      }
      if (action === 'rev-parse') return { ...ok, stdout: commit + '\n' }
      throw new Error('unexpected git command: ' + argv.join(' '))
    },
  }

  const staged = await stageRepository({
    commands,
    repo,
    commit,
    subdirectory: '',
    cloneCandidates: [
      { url: 'https://mirror.example/' + repo.cloneUrl, mirror: { id: 'm1', name: 'DomesticMirror' } },
      { url: repo.cloneUrl, mirror: null },
    ],
  })

  assert.equal(fetchCalls.length, 2)
  assert.notEqual(fetchCalls[0].cwd, fetchCalls[1].cwd, 'each candidate fetch must use a fresh temporary repository')
  assert.equal(lockSeenOnFallback, false, 'the fallback repository must not contain the failed attempt shallow.lock')
  assert.equal(staged.fetchUrl, repo.cloneUrl)
  assert.equal(staged.mirror, null)
  assert.equal(staged.manifest.name, 'fixture-plugin')
})
