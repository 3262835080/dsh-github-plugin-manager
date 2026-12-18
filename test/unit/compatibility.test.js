import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateDshCompatibility, evaluatePlatform } from '../../src/compatibility.js'
import { inspectBundleManifest } from '../../src/manifest.js'
import { ERROR_CODES } from '../../src/errors.js'

const runtime = '0.3.0-rc.2'
const base = {
  name: 'fixture-plugin', version: '1.0.0',
  dsh: { bundle: { patch: './cordis.patch.yml' } },
}

test('engines.dsh decides alone and recognizes prerelease ranges', () => {
  assert.equal(evaluateDshCompatibility({ ...base, engines: { dsh: '^0.3.0-rc.2' } }, runtime), undefined)
  const incompatible = evaluateDshCompatibility({
    ...base,
    engines: { dsh: '^0.2.0-rc.1' },
    peerDependencies: { '@deepseek-ai/dsh-tools': '^0.3.0-rc.2' },
  }, runtime)
  assert.deepEqual(incompatible?.requirements, { 'engines.dsh': '^0.2.0-rc.1' })
  assert.equal(incompatible?.exempted, false)
})

test('DSH peer dependencies decide only when engines.dsh is absent', () => {
  assert.equal(evaluateDshCompatibility({
    ...base,
    peerDependencies: { '@deepseek-ai/cordis': '^1.0.0', '@deepseek-ai/dsh-tools': '^0.3.0-rc.2' },
  }, runtime), undefined)
  const unmet = evaluateDshCompatibility({
    ...base,
    peerDependencies: { '@deepseek-ai/dsh-tools': '^0.2.0', '@deepseek-ai/dsh-commands': 'workspace:*' },
  }, runtime)
  assert.deepEqual(unmet?.requirements, { '@deepseek-ai/dsh-tools': '^0.2.0' })
})

test('exact name@version exemptions are reported, not silently swallowed', () => {
  const manifest = { ...base, engines: { dsh: '^0.2.0' } }
  const exempted = evaluateDshCompatibility(manifest, runtime, { 'fixture-plugin@1.0.0': [runtime] })
  assert.equal(exempted?.exempted, true)
  assert.equal(evaluateDshCompatibility(manifest, runtime, { 'fixture-plugin@1.0.0': ['0.3.0'] })?.exempted, false)
})

test('bundle platform checks and hosted manifest errors are explicit', () => {
  assert.deepEqual(evaluatePlatform({ ...base, dsh: { bundle: { patch: 'x', platforms: ['win32'] } } }, 'win32'), { supported: true, platforms: ['win32'] })
  assert.equal(evaluatePlatform({ ...base, dsh: { bundle: { patch: 'x', platforms: ['linux'] } } }, 'win32').supported, false)
  assert.throws(() => evaluatePlatform({ ...base, dsh: { bundle: { patch: 'x', platforms: [] } } }, 'win32'), error => error?.code === ERROR_CODES.INVALID_MANIFEST)
})

test('manifest inspection returns risk disclosures without treating dsh.permissions as a boundary', () => {
  const summary = inspectBundleManifest({
    ...base,
    description: 'fixture', author: 'Example Author',
    scripts: { postinstall: 'node install.js' },
    dependencies: { dep: '^1.0.0' },
    dsh: { bundle: { patch: './cordis.patch.yml', platforms: ['win32'] }, permissions: { network: true } },
  }, { platform: 'win32', runtimeVersion: runtime })
  assert.equal(summary.author, 'Example Author')
  assert.deepEqual(summary.scriptRisks.map(item => item.name), ['postinstall'])
  assert.deepEqual(summary.risks.map(item => item.id), ['host-code', 'install-scripts', 'dependencies', 'nonstandard-permissions'])
  assert.equal(summary.compatibility.status, 'compatible')
})

test('non-bundle, incompatible, and unsupported-platform packages are refused during preflight', () => {
  assert.throws(() => inspectBundleManifest({ name: 'x', version: '1.0.0', dsh: {} }, { platform: 'win32', runtimeVersion: runtime }), error => error?.code === ERROR_CODES.NOT_A_BUNDLE)
  assert.throws(() => inspectBundleManifest({ ...base, engines: { dsh: '^0.2.0' } }, { platform: 'win32', runtimeVersion: runtime }), error => error?.code === ERROR_CODES.INCOMPATIBLE_DSH && error.details.incompatible.requirements['engines.dsh'] === '^0.2.0')
  assert.throws(() => inspectBundleManifest({ ...base, dsh: { bundle: { patch: 'p', platforms: ['linux'] } } }, { platform: 'win32', runtimeVersion: runtime }), error => error?.code === ERROR_CODES.PLATFORM_UNSUPPORTED)
})
