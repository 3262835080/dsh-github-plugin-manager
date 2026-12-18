import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../../client.js', import.meta.url), 'utf8')

function loadClient() {
  let definition
  const context = {
    window: {
      __ModuleLoader__: {
        load(value) {
          definition = value
        },
      },
    },
  }
  vm.createContext(context)
  vm.runInContext(source, context, { filename: 'client.js' })
  assert.equal(definition?.id, 'dsh-github-plugin-manager')
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props, children }),
    useCallback: value => value,
    useEffect: () => {},
    useMemo: value => value(),
    useState: initial => [initial, () => {}],
  }
  return definition.factory(name => {
    if (name === 'react') return React
    throw new Error(`Unexpected client module dependency: ${name}`)
  })
}

test('GitHub manager client registers both slots and keeps locale dictionaries in parity', () => {
  const plugin = loadClient()
  assert.deepEqual([...plugin.inject], ['slots', 'locale'])

  let dictionaries
  const registrations = []
  const ctx = {
    effect(callback) {
      return callback()
    },
    locale: {
      register(namespace, value) {
        dictionaries = { namespace, value }
        return () => {}
      },
      bind() {
        return key => key
      },
    },
    slots: {
      inject(owner, callback) {
        return callback()
      },
      register(config, component) {
        registrations.push({ config, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)

  assert.equal(dictionaries.namespace, 'dsh-github-plugin-manager')
  assert.deepEqual(Object.keys(dictionaries.value.zh).sort(), Object.keys(dictionaries.value.en).sort())
  assert.deepEqual(
    registrations.map(item => item.config.id),
    ['github-manager', 'github-source'],
  )
  assert.deepEqual(
    registrations.map(item => item.config.name),
    ['plugins.tab', 'plugins.detail.section'],
  )
  for (const registration of registrations) {
    assert.equal(typeof registration.component, 'function')
  }

  const usedLiteralKeys = new Set(
    [...source.matchAll(/\bt\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match => match[1]),
  )
  for (const key of usedLiteralKeys) {
    assert.ok(Object.hasOwn(dictionaries.value.en, key), `English dictionary is missing ${key}`)
    assert.ok(Object.hasOwn(dictionaries.value.zh, key), `Chinese dictionary is missing ${key}`)
  }
  for (const key of [
    'button.install',
    'button.setSource',
    'button.update',
    'install.plan.title',
    'backfill.plan.title',
    'update.plan.title',
    'button.changeSource',
    'source.record.nativeHelp',
    'install.ref.placeholder.required',
    'install.successRestart',
    'install.successRestartBody',
    'update.successRestart',
    'update.successRestartBody',
    'update.plan.compatibility',
    'update.plan.risks',
    'update.plan.sourceOrigin',
    'update.plan.installedSource',
    'update.plan.rollback',
    'update.plan.rollbackExact',
    'update.plan.rollbackBestEffort',
    'update.warning.preflightScope',
    'update.warning.bestEffortRollback',
    'update.warning.manifestSource',
    'update.warning.nameOnlySource',
    'update.warning.sourceSwitch',
    'updateKind.github',
    'sourceOrigin.record',
    'sourceOrigin.native-source',
    'sourceOrigin.manifest',
    'error.nativeCode',
    'error.logPath',
    'error.rollback',
    'error.diagnostic',
    'error.originalError',
    'error.rollbackMessage',
    'error.restore',
    'error.expectedVersion',
    'error.restoredVersion',
    'error.nativeState',
    'error.rollbackExact',
    'row.notRemovable',
  ]) {
    assert.ok(Object.hasOwn(dictionaries.value.en, key), `Expected English locale key ${key}`)
  }
})

test('source and update actions render for every listed third-party plugin', () => {
  assert.doesNotMatch(source, /if \(!entry \|\| !entry\.nativeUpdateEligible/)
  assert.doesNotMatch(source, /const linkable = .*entry\.hasGithubSource !== true/)
  assert.doesNotMatch(source, /entry\.hasGithubSource !== true \|\| \(entry\.nativeUpdateEligible/)
  assert.ok(source.includes('const linkable = entry.installed === true && entry.official !== true && entry.name !== SELF_NAME;'))
})

test('a failed update keeps its local error instead of immediately reloading the row away', () => {
  const start = source.indexOf('function UpdateAction')
  const end = source.indexOf('function EntryRow', start)
  assert.ok(start !== -1 && end > start)
  const updateAction = source.slice(start, end)
  assert.equal((updateAction.match(/onDone\(\)/g) ?? []).length, 1)
})
