// Setup helpers: the stable launcher and command, Codex registration without the codex CLI,
// and the first-use message while packages install.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpHome, withEnv } from './helpers.js'
import { createMcp } from '../lib/mcp.js'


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
    assert.match(cmd, /node "%~dp0.*wa-gateway\.js" %\*/, 'the path is relative to the .cmd, so a non-English user name cannot be garbled')
    assert.ok(!cmd.includes(home), 'no absolute home path in the Windows shim')
    assert.equal(r.launcher, path.join(home, 'launcher', 'bin', 'wa-gateway.js'))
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

test('service launch on Windows goes through ShellExecute (Start-Process, no redirection), so the service holds none of the installer\'s handles', async () => {
  const { serviceLaunch } = await import('../lib/runtime.js')
  const w = serviceLaunch({ platform: 'win32', node: 'C:\\Program Files\\nodejs\\node.exe', script: 'C:\\Users\\A B\\.whatsapp-gateway\\app\\x\\src\\service.js', outLog: 'C:\\Users\\A B\\.whatsapp-gateway\\logs\\service.out.log', env: { SystemRoot: 'C:\\Windows', WA_GATEWAY_HOME: 'C:\\h' } })
  assert.equal(w.command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const cmd = w.args.at(-1)
  assert.match(cmd, /Start-Process/)
  assert.match(cmd, /-WindowStyle Hidden/)
  // any of these makes Start-Process use CreateProcess with inherited handles: none may appear
  assert.doesNotMatch(cmd, /NoNewWindow|RedirectStandard|-Wait/)
  // paths travel in the environment, never inside the command text (spaces, quotes)
  assert.doesNotMatch(cmd, /A B|nodejs/)
  assert.equal(w.options.env.WA_GW_NODE, 'C:\\Program Files\\nodejs\\node.exe')
  assert.equal(w.options.env.WA_GW_SCRIPT, 'C:\\Users\\A B\\.whatsapp-gateway\\app\\x\\src\\service.js')
  assert.equal(w.options.env.WA_GATEWAY_OUT_LOG, 'C:\\Users\\A B\\.whatsapp-gateway\\logs\\service.out.log')
  assert.equal(w.options.env.WA_GATEWAY_HOME, 'C:\\h')
  assert.deepEqual(w.options.stdio, ['ignore', 'pipe', 'pipe'])
  assert.equal(w.options.windowsHide, true)
  // Mac and Linux: a plain detached child with its output in the log file (fds do not leak there)
  const m = serviceLaunch({ platform: 'darwin', node: '/usr/bin/node', script: '/h/src/service.js', outLog: '/h/logs/service.out.log', env: {} })
  assert.equal(m.command, '/usr/bin/node')
  assert.deepEqual(m.args, ['/h/src/service.js'])
  assert.equal(m.options.detached, true)
})

test('the running app folder is known also through a link (/var is /private/var on a Mac)', async () => {
  const { samePath } = await import('../lib/runtime.js')
  const real = fs.realpathSync(tmpHome())
  const link = `${real}-link`
  fs.symlinkSync(real, link, 'junction')
  fs.mkdirSync(path.join(real, 'app', 'v1'), { recursive: true })
  assert.equal(samePath(path.join(link, 'app', 'v1'), path.join(real, 'app', 'v1')), true)
  assert.equal(samePath(path.join(link, 'app', 'v1'), path.join(real, 'app', 'v2')), false)
  assert.equal(samePath(undefined, path.join(real, 'app', 'v1')), false)
})
