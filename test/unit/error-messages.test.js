import assert from 'node:assert/strict'
import test from 'node:test'
import { translateMessageToZh } from '../../src/error-messages.js'
import { PluginError, errorPayload } from '../../src/errors.js'

test('static error messages translate exactly', () => {
  assert.equal(translateMessageToZh('bundleName is required'), '缺少 bundleName')
  assert.equal(translateMessageToZh('The installed plugin already uses the latest GitHub release'), '已安装插件已经是最新 GitHub 发布版本')
  assert.equal(translateMessageToZh('Package does not declare dsh.bundle.patch and is not a DSH bundle'), '该包未声明 dsh.bundle.patch，不是 DSH 插件包')
})

test('dynamic error messages translate through patterns', () => {
  assert.equal(
    translateMessageToZh('Plugin my-plugin@1.0.0 is already installed or enabled'),
    '插件 my-plugin@1.0.0 已安装或已启用',
  )
  assert.equal(
    translateMessageToZh('GitHub API rate limit reached; retry after 2026-12-17T18:27:29.000Z'),
    'GitHub API 配额已用尽，请在 2026-12-17T18:27:29.000Z 之后重试（建议配置国内源的 API 模板）',
  )
  assert.equal(
    translateMessageToZh('GitHub API returned HTTP 403'),
    'GitHub API 返回 HTTP 403',
  )
  assert.equal(
    translateMessageToZh('DSH does not allow this manager to update @scope/name (self)'),
    'DSH 不允许本管理器更新 @scope/name（self）',
  )
})

test('untranslatable diagnostics return null', () => {
  assert.equal(translateMessageToZh('npm ERR! some raw output'), null)
  assert.equal(translateMessageToZh(''), null)
})

test('errorPayload carries messageZh when translatable', () => {
  const error = new PluginError('ALREADY_INSTALLED', 'bundleName is required')
  const payload = errorPayload(error)
  assert.equal(payload.messageZh, '缺少 bundleName')
  const raw = new PluginError('NATIVE_INSTALL_FAILED', 'spawn pnpm ENOENT')
  assert.equal('messageZh' in errorPayload(raw), false)
})
