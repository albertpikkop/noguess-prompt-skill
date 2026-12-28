// The assistant asks the gateway every 1.5 s. It must never start the gateway service itself:
// during an update the service is down for a moment, and a second starter makes two services.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gatewayRpc } from '../src/assistant/gateway-rpc.js'
import { watchHome } from './leftovers.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('the assistant calls the gateway with starting switched off', async () => {
  const calls = []
  const runtime = { rpc: async (m, p, o) => { calls.push({ m, p, o }); return { ok: true } } }
  const rpc = gatewayRpc(runtime, { timeoutMs: 5000 })
  assert.deepEqual(await rpc('status', {}), { ok: true })
  assert.equal(calls[0].m, 'status')
  assert.equal(calls[0].o.start, false)
  assert.equal(calls[0].o.timeoutMs, 5000)
})

test('with no service running, the real runtime refuses and starts nothing', () => {
  const home = watchHome(fs.mkdtempSync(path.join(os.tmpdir(), 'wa assist rpc ')))
  const gw = path.join(home, '.whatsapp-gateway')
  const code = `import * as runtime from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'lib', 'runtime.js')).href)}
import { gatewayRpc } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'assistant', 'gateway-rpc.js')).href)}
gatewayRpc(runtime)('status', {}).then(() => console.log('ANSWERED'), e => console.log('REFUSED ' + e.message))`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, HOME: home, USERPROFILE: home, WA_GATEWAY_HOME: gw }, encoding: 'utf8', timeout: 30000,
  })
  assert.match(r.stdout, /REFUSED The gateway service is not running/)
  assert.equal(fs.existsSync(path.join(gw, 'logs', 'service.out.log')), false, 'no service was started')
  assert.equal(fs.existsSync(path.join(gw, 'service.json')), false)
  fs.rmSync(home, { recursive: true, force: true })
})
