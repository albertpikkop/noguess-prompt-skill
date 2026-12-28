// Switching the assistant on and off for real (a background process, the gateway service
// unlinked), start at login, "check yourself" in plain words, and the move from an assistant the
// owner's Codex built by hand. Homes have a space in the path; every name is invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { autostartFile, autostartContent } from '../src/assistant/autostart.js'
import { findOwnAgents, scanAgent, prepareUpgrade, describePlan, applyUpgrade, processesUsing } from '../src/assistant/upgrade.js'
import { runChecks, formatChecks } from '../src/assistant/check.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'
import { Memory } from '../src/assistant/memory.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-codex.mjs')

// A codex the way it is installed: npm's codex.cmd on Windows, a program on the PATH elsewhere.
function fakeCodexInstall(dir) {
  if (process.platform === 'win32') {
    const bin = path.join(dir, 'npm', 'node_modules', '@openai', 'codex', 'bin')
    fs.mkdirSync(bin, { recursive: true })
    fs.copyFileSync(FAKE, path.join(bin, 'codex.js'))
    fs.writeFileSync(path.join(bin, 'package.json'), '{"type":"module"}')
    fs.writeFileSync(path.join(dir, 'npm', 'codex.cmd'), '@echo off\r\nnode "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
    return path.join(dir, 'npm', 'codex.cmd')
  }
  const f = path.join(dir, 'codex')
  fs.writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 })
  return f
}

function studentHome() {
  const home = path.join(tmpHome(), 'Student Home')
  fs.mkdirSync(home, { recursive: true })
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), XDG_CONFIG_HOME: path.join(home, '.config'),
    WA_GATEWAY_HOME: path.join(home, '.whatsapp-gateway'), CODEX_HOME: path.join(home, '.codex'), WA_GATEWAY_APP_DIR: ROOT,
  }
  return { home, env, P: assistantPaths(env.WA_GATEWAY_HOME) }
}

const cli = (env, ...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'wa-assistant.js'), ...a], { env, encoding: 'utf8', timeout: 90000 })
const gwcli = (env, ...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'wa-gateway.js'), ...a], { env, encoding: 'utf8', timeout: 90000 })
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }

test('on: runs in the background, starts at login, check says what is missing; off: stops and leaves memory', { timeout: 180000 }, async () => {
  const { home, env, P } = studentHome()
  const codex = fakeCodexInstall(home)
  ensureFolders(P)
  fs.writeFileSync(P.settings, JSON.stringify({ voice: { autoSetup: false } }))
  try {
    const on = cli(env, 'on', '--name', 'Test Helper', '--codex', codex)
    assert.equal(on.status, 0, on.stderr + on.stdout)
    assert.match(on.stdout, /"Test Helper" is on \(pid \d+\)/)
    assert.match(on.stdout, /check yourself/)
    const run = JSON.parse(fs.readFileSync(P.run, 'utf8'))
    assert.ok(alive(run.pid))
    const start = autostartFile({ platform: process.platform, env, home })
    assert.ok(fs.existsSync(start), start)
    assert.match(fs.readFileSync(start, 'utf8'), /wa-assistant\.js" ensure|wa-assistant\.js<\/string><string>ensure/)
    assert.match(fs.readFileSync(P.memory, 'utf8'), /Name: Test Helper/)
    const st = JSON.parse(cli(env, 'status').stdout)
    assert.equal(st.running, true)
    let chk = cli(env, 'check', '--quick')
    assert.match(chk.stdout, /✅ Codex is here and signed in with your ChatGPT plan\./)
    // The assistant does not start the gateway service itself; it says so plainly.
    assert.match(chk.stdout, /❌ The WhatsApp gateway is not running on this computer\.\n {3}What to do: Restart the computer/)
    // The login start starts the gateway service, then the assistant.
    cli(env, 'ensure')
    chk = cli(env, 'check', '--quick')
    assert.match(chk.stdout, /❌ WhatsApp is not linked to this computer\.\n {3}What to do: Ask Codex: "link my WhatsApp"\./)
    assert.match(chk.stdout, /✅ The assistant is running\./)
    assert.match(chk.stdout, /parts need attention/)
    // A second "on" does not start a second assistant.
    cli(env, 'on')
    assert.notEqual(JSON.parse(fs.readFileSync(P.run, 'utf8')).pid, undefined)
    const off = cli(env, 'off')
    assert.match(off.stdout, /is off/)
    assert.equal(fs.existsSync(start), false)
    for (let i = 0; i < 25 && alive(run.pid); i++) await new Promise(r => setTimeout(r, 200))
    assert.equal(alive(run.pid), false)
    assert.ok(fs.existsSync(P.memory), 'memory stays')
  } finally {
    cli(env, 'off')
    gwcli(env, 'stop')
  }
})

test('start at login: the right file for Windows, Mac and Linux, paths with spaces quoted', () => {
  const win = autostartContent({ platform: 'win32', node: 'C:\\Program Files\\nodejs\\node.exe', script: 'C:\\Users\\A B\\.whatsapp-gateway\\launcher\\bin\\wa-assistant.js' })
  assert.equal(win, '@echo off\r\nstart "" /min "C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\A B\\.whatsapp-gateway\\launcher\\bin\\wa-assistant.js" ensure\r\n')
  assert.equal(autostartFile({ platform: 'win32', env: { APPDATA: 'C:\\Users\\A B\\AppData\\Roaming' } }), 'C:\\Users\\A B\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\WhatsApp assistant.cmd')
  const mac = autostartContent({ platform: 'darwin', node: '/usr/local/bin/node', script: '/Users/a b/.whatsapp-gateway/launcher/bin/wa-assistant.js' })
  assert.match(mac, /<string>\/Users\/a b\/\.whatsapp-gateway\/launcher\/bin\/wa-assistant\.js<\/string><string>ensure<\/string>/)
  assert.match(mac, /<key>RunAtLoad<\/key><true\/>/)
  assert.equal(autostartFile({ platform: 'darwin', home: '/Users/a b' }), '/Users/a b/Library/LaunchAgents/com.whatsapp-gateway.assistant.plist')
})

function oldAgent(gatewayHome) {
  const dir = path.join(gatewayHome, 'sunny')
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ assistantName: 'Sunny', sheetName: 'Members', sheet: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0' }))
  fs.writeFileSync(path.join(dir, 'notes', 'rules.md'), '# Rules\n- Always reply in Hindi\n- Member no 7305 1846 2290 is the test card\n')
  fs.writeFileSync(path.join(dir, 'business-plan.md'), '# Sunny Traders\n\n1. What we sell: rice, dal and sugar in boxes, wholesale.\n2. Customers: about 40 shops in Exampur.\n---\n')
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET=do-not-read')
  fs.writeFileSync(path.join(dir, 'bot.js'), '// the old bot\n')
  return dir
}

test('upgrade: copies the old assistant first, finds its name, sheet and rules (no ID numbers), changes nothing in it', () => {
  const { home, P } = studentHome()
  ensureFolders(P)
  for (const d of ['app', 'auth', 'media', 'launcher']) fs.mkdirSync(path.join(P.gatewayHome, d, 'x'), { recursive: true })
  const dir = oldAgent(P.gatewayHome)
  const before = fs.readFileSync(path.join(dir, 'notes', 'rules.md'), 'utf8')
  assert.deepEqual(findOwnAgents(P.gatewayHome).map(a => a.name), ['sunny'])
  const found = scanAgent(dir)
  assert.equal(found.name, 'Sunny')
  assert.deepEqual(found.sheets, [{ link: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0', tabs: ['Members'] }])
  assert.deepEqual(found.rules, ['Always reply in Hindi', 'Member no [ID number hidden] is the test card'])
  assert.deepEqual(found.business, ['Sunny Traders', 'What we sell: rice, dal and sugar in boxes, wholesale.', 'Customers: about 40 shops in Exampur.'])
  const plan = prepareUpgrade({ P, home, procs: () => [{ pid: 999999, command: `node ${dir}/bot.js` }], starts: () => [] })
  assert.ok(fs.existsSync(path.join(plan[0].backup, 'bot.js')), 'copied first')
  assert.ok(plan[0].backup.startsWith(path.join(home, '.whatsapp-gateway-backups', 'sunny-')))
  const shown = describePlan(plan)
  assert.match(shown, /Copied first to: /)
  assert.match(shown, /Name: Sunny/)
  assert.match(shown, /Running now: pid 999999/)
  assert.equal(fs.readFileSync(path.join(dir, 'notes', 'rules.md'), 'utf8'), before)
  const memory = new Memory(P)
  memory.ensure({ name: 'Assistant' })
  const killed = []
  const r = applyUpgrade({ P, memory, kill: pid => killed.push(pid) })
  assert.equal(r.name, 'Sunny')
  assert.deepEqual(killed, [999999])
  const text = memory.read()
  assert.match(text, /- Always reply in Hindi/)
  assert.match(text, /## About the business\n- Sunny Traders\n- What we sell: rice, dal and sugar/)
  assert.match(text, /old assistant "sunny" wrote to https:\/\/docs\.google\.com\/spreadsheets\/d\/1AbC/)
  assert.doesNotMatch(text, /7305|do-not-read/)
  assert.ok(fs.existsSync(path.join(dir, 'bot.js')), 'the old folder stays as it was')
})

test('the processes of an old assistant are found by its folder in their command line', () => {
  const run = () => ({ stdout: '  101 node /home/x/.whatsapp-gateway/sunny/bot.js\n  102 node /home/x/other.js\n' })
  assert.deepEqual(processesUsing('/home/x/.whatsapp-gateway/sunny', { platform: 'linux', run }), [{ pid: 101, command: 'node /home/x/.whatsapp-gateway/sunny/bot.js' }])
  const win = () => ({ stdout: JSON.stringify([{ ProcessId: 7, CommandLine: '"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\A B\\.whatsapp-gateway\\Sunny\\bot.js' }, { ProcessId: 8, CommandLine: null }]) })
  assert.deepEqual(processesUsing('C:\\Users\\A B\\.whatsapp-gateway\\sunny', { platform: 'win32', run: win }).map(p => p.pid), [7])
})

test('check yourself from the chat: plain lines, what to do for each missing part', async () => {
  const { P } = studentHome()
  ensureFolders(P)
  const memory = new Memory(P)
  memory.ensure({ name: 'Sarthi' })
  const parts = {
    memory, codex: null,
    brain: { answer: async () => ({ reply: 'OK' }) },
    sheets: { list: () => [] },
    voice: { ffmpeg: 'ffmpeg', ready: () => ({ ok: false, missing: ['the speech model (large-v3-turbo-q5_0)'] }), modelName: () => 'large-v3-turbo-q5_0', ttsEngine: () => null },
  }
  const rpc = async () => ({ state: 'open', linked: true, sending: { enabled: false, selfChat: ['1@s.whatsapp.net'] } })
  const results = await runChecks({ P, settings: { ...SETTINGS_DEFAULTS, enabled: true }, rpc, parts, fromChat: true, codexRun: async () => ({ code: 0, stdout: 'ffmpeg version 7', stderr: '' }) })
  const text = formatChecks(results)
  assert.match(text, /✅ WhatsApp is linked and connected\./)
  assert.match(text, /❌ Sending is off.*\n {3}What to do: In a terminal, type: wa-gateway sending on/)
  assert.match(text, /❌ I cannot find Codex on this computer\./)
  assert.match(text, /❌ Voice notes are not set up yet \(missing the speech model/)
  assert.match(text, /What to do: Say "fix yourself" here/)
  assert.doesNotMatch(text, /The assistant is running/, 'not asked from the chat: it is obviously running')
})

test('a move that fails its check goes back by itself: the old assistant runs again as before, one plain line', { timeout: 180000 }, async () => {
  const { env, P } = studentHome()
  ensureFolders(P)
  fs.writeFileSync(P.settings, JSON.stringify({ voice: { autoSetup: false } }))
  const dir = oldAgent(P.gatewayHome)
  // The old assistant, running: a process whose command line names its folder.
  fs.writeFileSync(path.join(dir, 'bot.js'), 'setInterval(() => {}, 1000)\n')
  const { spawn } = await import('node:child_process')
  const oldBot = spawn(process.execPath, [path.join(dir, 'bot.js')], { detached: true, stdio: 'ignore' })
  oldBot.unref()
  const codex = fakeCodexInstall(path.dirname(env.HOME))
  try {
    assert.match(cli(env, 'upgrade').stdout, /Running now: pid \d+/)
    // WhatsApp is not linked here: the owner would get no answer, so the move must not stay.
    const r = cli({ ...env, PATH: `${path.dirname(codex)}${path.delimiter}${env.PATH}` }, 'upgrade', '--yes', '--codex', codex)
    assert.equal(r.status, 3, r.stdout + r.stderr)
    assert.match(r.stdout, /I could not take over from Sunny: .*WhatsApp.* So Sunny answers again as before; nothing was lost\./)
    assert.match(r.stdout, /Started again: /)
    for (let i = 0; i < 25 && alive(oldBot.pid); i++) await new Promise(res => setTimeout(res, 200))
    assert.equal(alive(oldBot.pid), false, 'the old one was stopped for the move')
    const again = processesUsing(dir)
    assert.equal(again.length, 1, 'and started again after it')
    assert.equal(JSON.parse(fs.readFileSync(P.settings, 'utf8')).enabled, false, 'this assistant is off')
    for (const p of again) process.kill(p.pid)
  } finally {
    try { process.kill(oldBot.pid) } catch {}
    for (const p of processesUsing(dir)) { try { process.kill(p.pid) } catch {} }
    cli(env, 'off')
    gwcli(env, 'stop')
  }
})
