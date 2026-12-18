import assert from 'node:assert/strict'
import test from 'node:test'
import { RPC_PATH, handleRpcRequest } from '../../src/rpc.js'

test('the authenticated RPC route exposes the update plan and confirmation actions', async () => {
  const calls = []
  const controller = {
    runtimeVersion: 'test',
    async planUpdate(input) {
      calls.push(['planUpdate', input])
      return { plan: { toVersion: '2.0.0' }, confirmationToken: 'plan-token' }
    },
    async confirmUpdate(token) {
      calls.push(['confirmUpdate', token])
      return { operationId: 'update-operation' }
    },
  }
  const planRequest = new Request(`http://127.0.0.1${RPC_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'plan-update', bundleName: 'registry-plugin', version: '2.0.0', ignored: true }),
  })
  const planResponse = await handleRpcRequest(planRequest, controller)
  assert.equal(planResponse.status, 200)
  assert.deepEqual(await planResponse.json(), {
    ok: true,
    result: { plan: { toVersion: '2.0.0' }, confirmationToken: 'plan-token' },
  })
  assert.deepEqual(calls[0], ['planUpdate', { bundleName: 'registry-plugin', version: '2.0.0' }])

  const confirmRequest = new Request(`http://127.0.0.1${RPC_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'confirm-update', token: 'plan-token' }),
  })
  const confirmResponse = await handleRpcRequest(confirmRequest, controller)
  assert.deepEqual(await confirmResponse.json(), {
    ok: true,
    result: { operationId: 'update-operation' },
  })
  assert.deepEqual(calls[1], ['confirmUpdate', 'plan-token'])
})

test('the authenticated RPC route forwards source subdirectory input for backfill planning', async () => {
  const calls = []
  const controller = {
    runtimeVersion: 'test',
    async planBackfill(input) {
      calls.push(input)
      return { plan: { subdirectory: 'packages/plugin' }, confirmationToken: 'source-token' }
    },
  }
  const request = new Request(`http://127.0.0.1${RPC_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      action: 'plan-backfill',
      bundleName: 'registry-plugin',
      url: 'https://github.com/acme/registry-plugin',
      subdirectory: 'packages/plugin',
      allowVersionMismatch: true,
      ignored: 'not-forwarded',
    }),
  })
  const response = await handleRpcRequest(request, controller)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    ok: true,
    result: { plan: { subdirectory: 'packages/plugin' }, confirmationToken: 'source-token' },
  })
  assert.deepEqual(calls, [{
    bundleName: 'registry-plugin',
    url: 'https://github.com/acme/registry-plugin',
    subdirectory: 'packages/plugin',
    allowVersionMismatch: true,
  }])
})
