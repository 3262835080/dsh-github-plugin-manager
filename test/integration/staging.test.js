import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ERROR_CODES } from '../../src/errors.js'
import { preflightInstall } from '../../src/staging.js'
import { createNodeCommands } from '../node-commands.js'
import { temporaryDirectory } from '../helpers.js'

const runtimeVersion = '0.3.0-rc.2'

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.platform() === 'win32' ? 'NUL' : '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
    },
  }).trim()
}

async function createFixtureRepo(base, pluginManifest, files = {}) {
  const repoDir = path.join(base, 'repo')
  await mkdir(repoDir, { recursive: true })
  git(['init', '--quiet', '--initial-branch=main'], repoDir)
  git(['config', 'user.name', 'Fixture Builder'], repoDir)
  git(['config', 'user.email', 'fixture@example.invalid'], repoDir)
  const pluginDir = path.join(repoDir, 'plugin')
  await mkdir(pluginDir, { recursive: true })
  await writeFile(path.join(pluginDir, 'package.json'), JSON.stringify(pluginManifest, null, 2) + '\n', 'utf8')
  await writeFile(path.join(pluginDir, 'cordis.patch.yml'), '- insert:\n    - id: fixture-row\n      name: fixture\n', 'utf8')
  await writeFile(path.join(pluginDir, 'index.js'), 'export function apply() {}\n', 'utf8')
  for (const [name, content] of Object.entries(files)) {
    const destination = path.join(pluginDir, name)
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, content, 'utf8')
  }
  git(['add', '-A'], repoDir)
  git(['commit', '--quiet', '-m', 'fixture'], repoDir)
  const commit = git(['rev-parse', 'HEAD'], repoDir)
  return {
    repoDir,
    commit,
    repo: {
      owner: 'fixture', repo: 'fixture', canonicalRepoUrl: 'https://github.com/fixture/fixture',
      cloneUrl: repoDir, repoKey: 'fixture/fixture',
    },
  }
}

function fixtureManifest(overrides = {}) {
  return {
    name: 'stage-fixture-plugin',
    version: '1.2.3',
    description: 'A staging fixture',
    author: 'Fixture Author',
    repository: { type: 'git', url: 'git+https://github.com/fixture/fixture.git' },
    type: 'module',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    ...overrides,
  }
}

test('real Git staging + real pnpm dependency probe accept a subdirectory bundle without running it', async () => {
  const base = await temporaryDirectory('dsh-gh-staging-fixture-')
  try {
    const fixture = await createFixtureRepo(base, fixtureManifest())
    const result = await preflightInstall({
      commands: createNodeCommands(), repo: fixture.repo, commit: fixture.commit, subdirectory: 'plugin',
      profile: {}, runtimeVersion, platform: process.platform,
    })
    assert.equal(result.package.name, 'stage-fixture-plugin')
    assert.equal(result.package.version, '1.2.3')
    assert.equal(result.package.author, 'Fixture Author')
    assert.equal(result.patches[0].path, 'cordis.patch.yml')
    assert.equal(result.patches[0].sha256, createHash('sha256').update('- insert:\n    - id: fixture-row\n      name: fixture\n').digest('hex'))
    assert.deepEqual(result.scriptRisks, [])
    assert.equal(result.dependencyResolution.status, 'passed')
    assert.equal(result.dependencyResolution.scriptsDisabled, true)
    assert.equal(result.dependencyResolution.isolated, true)
    assert.ok(result.riskList.some(risk => risk.id === 'host-code'))
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 2 })
  }
})

test('preflight rejects an incompatible Host requirement before any native installation could start', async () => {
  const base = await temporaryDirectory('dsh-gh-staging-fixture-')
  try {
    const fixture = await createFixtureRepo(base, fixtureManifest({ engines: { dsh: '^0.2.0' } }))
    await assert.rejects(preflightInstall({
      commands: createNodeCommands(), repo: fixture.repo, commit: fixture.commit, subdirectory: 'plugin',
      profile: {}, runtimeVersion, platform: process.platform,
    }), error => error.code === ERROR_CODES.INCOMPATIBLE_DSH && error.details.incompatible.requirements['engines.dsh'] === '^0.2.0')
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 2 })
  }
})

test('preflight rejects a bundle patch that escapes the plugin directory', async () => {
  const base = await temporaryDirectory('dsh-gh-staging-fixture-')
  try {
    const fixture = await createFixtureRepo(base, fixtureManifest({ dsh: { bundle: { patch: '../outside.yml' } } }))
    await assert.rejects(preflightInstall({
      commands: createNodeCommands(), repo: fixture.repo, commit: fixture.commit, subdirectory: 'plugin',
      profile: {}, runtimeVersion, platform: process.platform,
    }), error => error.code === ERROR_CODES.PATH_OUTSIDE_ROOT)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 2 })
  }
})

test('preflight dependency failure is classified and the temporary probe is cleaned up', async () => {
  const base = await temporaryDirectory('dsh-gh-staging-fixture-')
  try {
    const fixture = await createFixtureRepo(base, fixtureManifest({
      dependencies: { 'definitely-not-a-real-package-for-dsh-preflight-xyz': '99.99.99' },
    }))
    await assert.rejects(preflightInstall({
      commands: createNodeCommands(), repo: fixture.repo, commit: fixture.commit, subdirectory: 'plugin',
      profile: {}, runtimeVersion, platform: process.platform,
    }), error => error.code === ERROR_CODES.DEPENDENCY_RESOLUTION_FAILED
      && error.details.stage === 'dependency-resolution'
      && typeof error.details.diagnostic === 'string')
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 2 })
  }
})

test('a checked-out plugin path that resolves outside the repository is rejected', async () => {
  const base = await temporaryDirectory('dsh-gh-staging-fixture-')
  const outside = await temporaryDirectory('dsh-gh-staging-outside-')
  try {
    const fixture = await createFixtureRepo(base, fixtureManifest())
    const baseCommands = createNodeCommands()
    const commands = {
      async run(request) {
        const result = await baseCommands.run(request)
        if (request.argv[0] === 'git' && request.argv.includes('checkout') && result.exitCode === 0) {
          const plugin = path.join(request.cwd, 'plugin')
          await rm(plugin, { recursive: true, force: true })
          await symlink(outside, plugin, process.platform === 'win32' ? 'junction' : 'dir')
        }
        return result
      },
    }
    await assert.rejects(preflightInstall({
      commands, repo: fixture.repo, commit: fixture.commit, subdirectory: 'plugin',
      profile: {}, runtimeVersion, platform: process.platform,
    }), error => error.code === ERROR_CODES.PATH_OUTSIDE_ROOT)
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 2 })
    await rm(outside, { recursive: true, force: true, maxRetries: 2 })
  }
})
