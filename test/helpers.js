import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ERROR_CODES, PluginError } from '../src/errors.js'

export async function temporaryDirectory(prefix = 'dsh-gh-test-') {
  return await mkdtemp(path.join(os.tmpdir(), prefix))
}

/** A JSON-round-tripping in-memory stand-in for Domain<S> for controller tests. */
export function createMemoryDomain() {
  const tables = new Map()
  const tableFor = name => {
    if (!tables.has(name)) {
      const map = new Map()
      tables.set(name, {
        map,
        handle: {
          get: key => map.has(key) ? structuredClone(map.get(key)) : undefined,
          entries: () => [...map.entries()].map(([key, value]) => [key, structuredClone(value)])[Symbol.iterator](),
          keys: () => [...map.keys()][Symbol.iterator](),
          get size() { return map.size },
          async put(key, value) { map.set(key, structuredClone(value)) },
          async delete(key) { return map.delete(key) },
          async deleteMany(keys) {
            let count = 0
            for (const key of keys) if (map.delete(key)) count += 1
            return count
          },
          async update(key, change) {
            if (!map.has(key)) throw Object.assign(new Error(`missing-key: ${key}`), { code: 'missing-key' })
            const next = structuredClone(change(structuredClone(map.get(key))))
            map.set(key, next)
            return structuredClone(next)
          },
        },
      })
    }
    return tables.get(name).handle
  }
  return {
    table: tableFor,
    _dump(name) { return [...(tables.get(name)?.map ?? new Map()).entries()].map(([key, value]) => [key, structuredClone(value)]) },
  }
}

export function makeBundle(name, overrides = {}) {
  return {
    name,
    version: '1.0.0',
    description: '',
    enabled: true,
    installed: true,
    availability: 'profile',
    official: false,
    removable: true,
    source: 'example@1.0.0',
    rows: [],
    overrides: [],
    ...overrides,
  }
}

export class FakePluginManager {
  constructor(options = {}) {
    this.bundles = options.bundles ?? []
    this.exemptions = options.exemptions ?? {}
    this.installBehavior = options.installBehavior
    this.removeBehavior = options.removeBehavior
    this.versionLists = options.versionLists ?? {}
    this.updateBehavior = options.updateBehavior
    this.calls = []
  }

  async listBundles() {
    return structuredClone(this.bundles)
  }

  async listVersionExemptions() {
    return { exemptions: this.exemptions, warnings: [] }
  }

  async listVersions(name) {
    this.calls.push({ method: 'listVersions', name })
    const configured = this.versionLists[name]
    if (configured !== undefined) return structuredClone(configured)
    const bundle = this.bundles.find(item => item.name === name)
    return {
      status: 'listed', installed: bundle?.version ?? '', registry: null, attempts: [], versions: [], omitted: 0,
    }
  }

  async installBundle(spec, options) {
    this.calls.push({ method: 'installBundle', spec, options: structuredClone(options) })
    if (this.installBehavior !== undefined) return await this.installBehavior(this, spec, options)
    const name = options.expected.name
    const version = options.expected.version
    this.bundles.push(makeBundle(name, {
      version, source: spec, enabled: options.enabled !== false, update: 'git', readOnlyReason: undefined,
    }))
    return {
      changed: true, application: 'applied', stage: 'enable', target: name, enabled: true,
      bundle: name, version, packageResult: { exitCode: 0, output: 'installed', truncated: false, logPath: '/test/log/pnpm.log' },
    }
  }

  async removeBundle(name) {
    this.calls.push({ method: 'removeBundle', name })
    if (this.removeBehavior !== undefined) return await this.removeBehavior(this, name)
    const index = this.bundles.findIndex(bundle => bundle.name === name)
    if (index !== -1) this.bundles.splice(index, 1)
    return {
      changed: index !== -1, application: 'applied', stage: 'remove', target: name, enabled: false,
      packageResult: { exitCode: 0, output: 'removed', truncated: false, logPath: '/test/log/remove.log' },
    }
  }

  async updateBundle(name, version, options) {
    this.calls.push({ method: 'updateBundle', name, version, options: structuredClone(options) })
    if (this.updateBehavior !== undefined) return await this.updateBehavior(this, name, version, options)
    const bundle = this.bundles.find(item => item.name === name)
    if (bundle === undefined) {
      return {
        from: '', to: version, step: 'check',
        result: { changed: false, application: 'failed', stage: 'install', target: name, error: { code: 'invalid-spec', diagnostic: 'not installed' } },
      }
    }
    const from = bundle.version
    bundle.version = version
    if (typeof options?.spec === 'string' && options.spec !== '') bundle.source = options.spec
    return {
      from, to: version, step: 'install',
      result: {
        changed: true, application: 'applied', stage: 'install', target: name, enabled: bundle.enabled === true,
        bundle: name, version,
        packageResult: { exitCode: 0, output: 'updated', truncated: false, logPath: '/test/log/update.log' },
      },
    }
  }
}

export function samplePreflight(overrides = {}) {
  const name = overrides.name ?? 'github-fixture-plugin'
  const version = overrides.version ?? '1.2.3'
  return {
    package: {
      name, version,
      description: 'Fixture plugin',
      author: 'Fixture Author',
      repository: `https://github.com/example/${name}`,
      homepage: null,
      metadata: {
        name, version, description: 'Fixture plugin', author: 'Fixture Author',
        repository: `https://github.com/example/${name}`, homepage: null,
      },
      hasClient: false,
      platforms: null,
      dependencies: {}, optionalDependencies: {}, peerDependencies: {},
    },
    patches: [{ path: 'cordis.patch.yml', bytes: 42, sha256: 'a'.repeat(64) }],
    compatibility: { status: 'compatible', runtimeVersion: '0.3.0-rc.2', requirements: {} },
    scriptRisks: [],
    dependencyResolution: {
      status: 'passed', scriptsDisabled: true, isolated: true, packageManager: 'pnpm',
      resolvedVersion: version, outputTail: null,
    },
    riskList: [{ id: 'host-code', severity: 'high', message: 'Host code' }],
    ...overrides,
  }
}

export function fakeGitHub(overrides = {}) {
  const calls = []
  return {
    calls,
    async getRepository(repo) {
      calls.push(['getRepository', repo.owner, repo.repo])
      return { owner: repo.owner, repo: repo.repo, defaultBranch: 'main', canonicalRepoUrl: repo.canonicalRepoUrl, description: null }
    },
    async resolveCommit(repo, ref) {
      calls.push(['resolveCommit', ref])
      return overrides.commit ?? '1234567890abcdef1234567890abcdef12345678'
    },
    async getLatestRelease() { throw new PluginError(ERROR_CODES.RELEASE_NOT_FOUND, 'GitHub repository has no published latest release') },
    async getReleaseByTag() { throw new Error('not implemented in fake') },
    ...overrides,
  }
}

export async function writeInstalledPlugin(profileDir, manifest, files = {}) {
  const dir = path.join(profileDir, 'node_modules', ...manifest.name.split('/'))
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(manifest, null, 2), 'utf8')
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, content, 'utf8')
  }
  return dir
}
