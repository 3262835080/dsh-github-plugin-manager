import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import test from 'node:test'
import { nativeUpdateKind } from '../../src/native-update.js'
import { scanBundles } from '../../src/scanner.js'
import { ManagerStore, operationRecordSchema, sourceStorageKey } from '../../src/store.js'
import { createMemoryDomain, makeBundle, temporaryDirectory, writeInstalledPlugin } from '../helpers.js'

const sha = 'a'.repeat(40)

test('native update eligibility distinguishes pinned Git, registry, and unsupported sources', () => {
  const base = { installed: true, availability: 'profile', official: false, version: '1.0.0' }
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: `https://github.com/a/p.git#${sha}` }), 'git')
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: `github:a/p#${sha}&path:/packages/p` }), 'git')
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: 'p@^1.0.0' }), 'registry')
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: '@scope/p@1.2.3' }), null, 'name does not match the dependency')
  assert.equal(nativeUpdateKind({ ...base, name: '@scope/p', source: '@scope/p@1.2.3' }), 'registry')
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: 'github:a/p' }), null)
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: 'file:/tmp/p' }), null)
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: 'p@^1.0.0', official: true }), null)
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: 'p@^1.0.0', version: 'next' }), null)
  assert.equal(nativeUpdateKind({ ...base, name: 'p', source: 'p@^1.0.0', update: 'git' }), 'git')
})

test('scan reports native sources, metadata candidates, and backfill need without writing', async () => {
  const profileDir = await temporaryDirectory()
  try {
    await writeInstalledPlugin(profileDir, {
      name: 'registry-plugin', version: '1.0.0', description: 'From npm', author: 'Author A', repository: { url: 'git+https://github.com/acme/registry-plugin.git' },
    })
    await writeInstalledPlugin(profileDir, {
      name: '@scope/github-plugin', version: '2.0.0', homepage: 'https://github.com/acme/github-plugin#readme',
    })
    await writeInstalledPlugin(profileDir, { name: 'local-plugin', version: '3.0.0' })
    await writeInstalledPlugin(profileDir, { name: 'dsh-github-plugin-manager', version: '0.1.0' })
    const bundles = [
      makeBundle('registry-plugin', { source: 'registry-plugin@^1.0.0', update: 'registry' }),
      makeBundle('@scope/github-plugin', { source: `https://github.com/acme/github-plugin.git#${sha}`, update: 'git' }),
      makeBundle('local-plugin', { source: 'file:/tmp/local-plugin' }),
      makeBundle('dsh-github-plugin-manager', { source: 'file:/tmp/manager' }),
      makeBundle('official-plugin', { official: true, source: 'official-plugin@^1.0.0' }),
      makeBundle('not-installed', { installed: false, availability: 'missing' }),
    ]
    const scan = scanBundles({ bundles, profileDir })
    assert.equal(scan.summary.installedTotal, 5)
    assert.equal(scan.summary.thirdParty, 3)
    assert.equal(scan.summary.withNativeGithubSource, 1)
    assert.equal(scan.summary.needingBackfill, 2)
    assert.equal(scan.summary.nativeUpdateEligible, 2)

    const registry = scan.entries.find(entry => entry.name === 'registry-plugin')
    assert.equal(registry.needsBackfill, true)
    assert.equal(registry.nativeUpdateKind, 'registry')
    assert.equal(registry.metadata.author, 'Author A')
    assert.equal(registry.suggestedRepository.url, 'https://github.com/acme/registry-plugin')
    assert.equal(registry.suggestedRepository.from, 'manifest.repository')
    const local = scan.entries.find(entry => entry.name === 'local-plugin')
    assert.equal(local.metadata.author, null)
    assert.equal(local.suggestedRepository, null)
    const self = scan.entries.find(entry => entry.name === 'dsh-github-plugin-manager')
    assert.equal(self.isSelf, true)
    assert.equal(self.thirdParty, false)
    assert.equal(self.needsBackfill, false)
    const github = scan.entries.find(entry => entry.name === '@scope/github-plugin')
    assert.equal(github.hasGithubSource, true)
    assert.equal(github.needsBackfill, false)
    assert.equal(github.githubSourceUrl, 'https://github.com/acme/github-plugin')
  } finally {
    await rm(profileDir, { recursive: true, force: true })
  }
})

test('a source record suppresses backfill need without changing native source facts', () => {
  const scan = scanBundles({
    bundles: [makeBundle('p', { version: '1.0.0', source: 'p@^1.0.0' })],
    profileDir: 'unused',
    manifestReader: () => ({ name: 'p', version: '1.0.0' }),
    sources: [{ bundleName: 'p', sourceKind: 'backfill' }],
  })
  assert.equal(scan.entries[0].source, 'p@^1.0.0')
  assert.equal(scan.entries[0].hasSourceRecord, true)
  assert.equal(scan.entries[0].needsBackfill, false)
})

test('scan exposes a pinned native GitHub subdirectory for source-change prefill', () => {
  const scan = scanBundles({
    bundles: [makeBundle('p', { version: '1.0.0', source: `github:a/p#${sha}&path:/packages/p` })],
    profileDir: 'unused',
    manifestReader: () => ({ name: 'p', version: '1.0.0' }),
  })
  assert.equal(scan.entries[0].nativeGithubSubdirectory, 'packages/p')
})

function operationRecord(id, status) {
  return {
    id, kind: 'install', phase: 'plan', status, createdAt: '2026-12-15T00:00:00.000Z', updatedAt: '2026-12-15T00:00:00.000Z',
    finishedAt: null, target: { bundleName: 'p', repoUrl: null, commit: null, version: null }, selector: null, subdirectory: '',
    stateDigest: null, planDigest: null, result: null, rollback: { status: 'not-needed', error: null }, error: null, notes: [],
  }
}

test('startup reconciliation expires unconfirmed plans and flags interrupted work', async () => {
  const domain = createMemoryDomain()
  const store = new ManagerStore(domain, { clock: () => Date.parse('2026-12-15T01:00:00Z') })
  await store.putOperation(operationRecordSchema.parse(operationRecord('planned', 'planned')))
  const running = operationRecord('running', 'running')
  running.phase = 'confirm'
  running.rollback = { status: 'pending', error: null }
  await store.putOperation(operationRecordSchema.parse(running))
  await store.putOperation(operationRecordSchema.parse(operationRecord('done', 'succeeded')))
  assert.equal(await store.reconcileOnStartup(), 2)
  assert.equal(store.getOperation('planned').status, 'expired')
  assert.equal(store.getOperation('planned').error.code, 'CONFIRMATION_EXPIRED')
  assert.equal(store.getOperation('running').status, 'needs-attention')
  assert.equal(store.getOperation('running').error.code, 'RECOVERY_REQUIRED')
  assert.equal(store.getOperation('done').status, 'succeeded')
  assert.equal(await store.reconcileOnStartup(), 0)
})

test('operation history is bounded and schema-rejects extra fields such as a token', async () => {
  const domain = createMemoryDomain()
  const store = new ManagerStore(domain, { maxOperations: 2, clock: () => Date.parse('2026-12-15T00:00:00Z') })
  for (const [index, id] of ['a', 'b', 'c'].entries()) {
    const record = operationRecord(id, 'succeeded')
    record.createdAt = `2026-12-15T00:0${index}:00.000Z`
    record.updatedAt = record.createdAt
    await store.putOperation(operationRecordSchema.parse(record))
  }
  assert.equal(store.listOperations().length, 2)
  assert.throws(() => operationRecordSchema.parse({ ...operationRecord('d', 'planned'), confirmationToken: 'secret' }))
})
