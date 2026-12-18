import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSpeed, parseSpeedFromText } from '../../src/speed.js'
import { ProgressTracker } from '../../src/progress.js'

test('parseSpeedFromText reads Git and package manager transfer rates', () => {
  assert.equal(parseSpeedFromText('Receiving objects:  42% (120/285), 123.45 KiB | 456.00 KiB/s'), 466944)
  assert.equal(parseSpeedFromText('progress 1.5 MiB/s'), 1572864)
  assert.equal(parseSpeedFromText('done 456 bytes/s'), 456)
  assert.equal(parseSpeedFromText('no rate here'), null)
  assert.equal(parseSpeedFromText(''), null)
  assert.equal(parseSpeedFromText('0 KiB/s'), null)
})

test('formatSpeed renders readable units', () => {
  assert.equal(formatSpeed(512), '512 B/s')
  assert.equal(formatSpeed(1536), '1.5 KiB/s')
  assert.equal(formatSpeed(1024 * 1024 * 2.5), '2.5 MiB/s')
  assert.equal(formatSpeed(0), '')
  assert.equal(formatSpeed(null), '')
})

test('ProgressTracker records and exposes a download speed', () => {
  const progress = new ProgressTracker({ clock: () => Date.parse('2026-12-16T00:00:00.000Z') })
  progress.start('p1', { kind: 'install', title: 'Install', steps: [{ id: 'install', label: 'Install' }] })
  assert.equal(progress.get('p1').speed, null)
  progress.setSpeed('p1', 2048)
  assert.equal(progress.get('p1').speed, 2048)
  progress.setSpeed('p1', 0)
  assert.equal(progress.get('p1').speed, 2048, 'invalid values do not overwrite the last speed')
  progress.setSpeed('missing', 1000)
  progress.finish('p1', 'succeeded')
  assert.equal(progress.get('p1').status, 'succeeded')
})
