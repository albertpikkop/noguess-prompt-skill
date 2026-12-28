// The update looks at the service (health), then installs the new version's packages, which
// blocks this process for minutes (npm install), then asks the service for its status. A
// connection kept open from the first call is dead by then (the service closes idle connections
// after 5 s), and reusing it gave "read ECONNRESET": the update stopped as "no-service". A real
// service in a throwaway home, a block longer than its keep-alive time, then the status call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { realOps } from '../src/update/ops.js'
import { rpc, request, healthy, currentService } from '../lib/runtime.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const CLI = path.join(ROOT, 'bin', 'wa-gateway.js')
const block = ms => spawnSync(process.execPath, ['-e', `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms})`])

test('health, then a block longer than the keep-alive time, then status: the status call still answers', { timeout: 120000 }, async () => {
  const base = tmpHome()
  const home = path.join(base, '.whatsapp-gateway')
  const env = { ...process.env, HOME: base, USERPROFILE: base, CODEX_HOME: path.join(base, '.codex'), WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }
  const saved = { WA_GATEWAY_HOME: process.env.WA_GATEWAY_HOME, CODEX_HOME: process.env.CODEX_HOME }
  const cli = (...a) => spawnSync(process.execPath, [CLI, ...a], { env, encoding: 'utf8', timeout: 90000 })
  try {
    const r = cli('start')
    assert.equal(r.status, 0, r.stderr)
    process.env.WA_GATEWAY_HOME = home
    process.env.CODEX_HOME = env.CODEX_HOME
    const ops = realOps({ home })
    assert.equal((await ops.serviceInfo()).up, true)
    block(6500) // like npm install: longer than the service's 5 s keep-alive
    const s = await ops.status()
    assert.equal(typeof s.sending, 'boolean')
    // The same for any call after a block (the assistant transcribing a long voice note first).
    await rpc('status', {}, { start: false })
    block(6500)
    assert.ok(await rpc('status', {}, { start: false }))
    // And with no second try at all: a call that sends is never tried again, so it must not need one.
    const info = currentService()
    assert.equal(await healthy(info), true)
    block(6500)
    assert.equal((await request(info, 'POST', '/rpc', { method: 'status', params: {} }, 15000)).status, 200)
  } finally {
    cli('stop')
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
})
