import assert from 'node:assert/strict'
import test from 'node:test'
import { RPC_PATH, handleRpcRequest } from '../../src/rpc.js'

function request(body) {
  return new Request('http://127.0.0.1' + RPC_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

test('mirror management actions are exposed over the authenticated RPC route', async () => {
  const calls = []
  const mirror = {
    id: 'm1', name: 'ghproxy', enabled: true, prefix: 'https://ghproxy.net/', gitTemplate: null,
    downloadTemplate: null, apiTemplate: null, createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z',
  }
  const controller = {
    runtimeVersion: 'test',
    listMirrors() {
      calls.push(['listMirrors'])
      return [mirror]
    },
    async saveMirror(input) {
      calls.push(['saveMirror', input])
      return { ...mirror, ...input }
    },
    async deleteMirror(input) {
      calls.push(['deleteMirror', input])
      return { id: input.id, deleted: true }
    },
  }
  const list = await handleRpcRequest(request({ action: 'mirrors' }), controller)
  assert.deepEqual(await list.json(), { ok: true, result: [mirror] })

  const save = await handleRpcRequest(request({
    action: 'save-mirror',
    name: 'ghproxy',
    prefix: 'https://ghproxy.net/',
    enabled: true,
    ignored: 'not-forwarded',
  }), controller)
  assert.equal((await save.json()).ok, true)
  assert.deepEqual(calls[1], ['saveMirror', { name: 'ghproxy', prefix: 'https://ghproxy.net/', enabled: true }])

  const remove = await handleRpcRequest(request({ action: 'delete-mirror', id: 'm1' }), controller)
  assert.deepEqual(await remove.json(), { ok: true, result: { id: 'm1', deleted: true } })
  assert.deepEqual(calls[2], ['deleteMirror', { id: 'm1' }])
})
