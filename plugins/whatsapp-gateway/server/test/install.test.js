// Setup helpers: the stable launcher and command, Codex registration without the codex CLI,
// and the first-use message while packages install.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpHome } from './helpers.js'
import { createMcp } from '../lib/mcp.js'

async function withEnv(vars, fn) {
  const old = {}
  for (const [k, v] of Object.entries(vars)) { old[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try { return await fn() } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
}

test('installLauncher copies the zero-dependency launcher and writes the wa-gateway command for Mac and Windows', async () => {
  const home = tmpHome()
  await withEnv({ WA_GATEWAY_HOME: home }, async () => {
    const inst = await import('../lib/install.js')
    const r = inst.installLauncher()
    assert.ok(fs.existsSync(path.join(home, 'launcher', 'bin', 'wa-gateway.js')))
    assert.ok(fs.existsSync(path.join(home, 'launcher', 'package-lock.json')))
    assert.ok(!fs.existsSync(path.join(home, 'launcher', 'node_modules')))
    const sh = fs.readFileSync(path.join(home, 'bin', 'wa-gateway'), 'utf8')
    const cmd = fs.readFileSync(path.join(home, 'bin', 'wa-gateway.cmd'), 'utf8')
    assert.match(sh, /exec node ".*wa-gateway\.js" "\$@"/)
    assert.match(cmd, /node ".*wa-gateway\.js" %\*/)
    assert.equal(r.launcher, path.join(home, 'launcher', 'bin', 'wa-gateway.js'))
  })
})

test('registerCodex writes config.toml when there is no codex CLI, and replaces its own entry only', async () => {
  const codex = tmpHome()
  fs.writeFileSync(path.join(codex, 'config.toml'), 'model = "x"\n\n[mcp_servers.whatsapp]\ncommand = "old"\nargs = ["a", "b"]\n\n[mcp_servers.other]\ncommand = "keep"\n')
  await withEnv({ CODEX_HOME: codex, PATH: '/nonexistent' }, async () => {
    const inst = await import('../lib/install.js')
    const r = inst.registerCodex('/x/launcher/bin/wa-gateway.js')
    assert.equal(r.ok, true)
    const text = fs.readFileSync(path.join(codex, 'config.toml'), 'utf8')
    assert.equal((text.match(/\[mcp_servers\.whatsapp\]/g) || []).length, 1)
    assert.match(text, /args = \["\/x\/launcher\/bin\/wa-gateway\.js", "mcp"\]/)
    assert.match(text, /\[mcp_servers\.other\]\ncommand = "keep"/)
    assert.match(text, /model = "x"/)
    assert.doesNotMatch(text, /command = "old"/)
  })
})

test('first tool call before packages are installed answers at once and starts the setup', async () => {
  const out = []
  let installs = 0
  const mcp = createMcp({ write: m => out.push(m), ready: () => false, install: async () => { installs++ }, call: async () => { throw new Error('must not be called') } })
  await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whatsapp_status', arguments: {} } })
  await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whatsapp_status', arguments: {} } })
  assert.equal(installs, 1, 'one setup, however many calls')
  assert.equal(out[0].result.isError, true)
  assert.match(out[0].result.content[0].text, /installing its packages for the first time/)
})
