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
import { findOwnAgents, scanAgent, prepareUpgrade, describePlan, applyUpgrade, undoUpgrade, processesUsing, sameName } from '../src/assistant/upgrade.js'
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
    // The login entry runs the starter outside the launcher folder (src/update/login-start.mjs).
    assert.match(fs.readFileSync(start, 'utf8'), /wa-login\.mjs" ensure|wa-login\.mjs<\/string><string>ensure/)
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
  assert.equal(win, '@echo off\r\nchcp 65001 >nul\r\nstart "" /min "C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\A B\\.whatsapp-gateway\\launcher\\bin\\wa-assistant.js" ensure\r\n')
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
  fs.writeFileSync(path.join(dir, 'memory.md'), '- Raju pays on Fridays\n')
  fs.writeFileSync(path.join(dir, 'business-plan.md'), '# Sunny Traders\n\n1. What we sell: rice, dal and sugar in boxes, wholesale.\n2. Customers: about 40 shops in Exampur.\n---\n')
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET=do-not-read')
  fs.writeFileSync(path.join(dir, 'bot.js'), '// the old bot\n')
  return dir
}

test('upgrade: copies the old assistant first, finds its name, sheet and rules (no ID numbers), changes nothing in it', async () => {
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
  assert.deepEqual(found.notes, ['Raju pays on Fridays'], 'a fact it wrote down is a note, not an order')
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
  // The processes are listed again at the switch; only what runs then is stopped, and checked gone.
  let running = [{ pid: 999998, command: `node ${dir}/bot.js` }]
  const r = await applyUpgrade({ P, memory, kill: pid => { killed.push(pid); running = [] }, procs: () => running, offStarts: () => [] })
  assert.deepEqual(r.failed, [])
  assert.equal(r.name, 'Sunny')
  assert.deepEqual(killed, [999998], 'not the number saved when the plan was made')
  const text = memory.read()
  assert.match(text, /- Always reply in Hindi/)
  assert.match(text, /## Other notes\n(?:.*\n)*- Raju pays on Fridays/)
  assert.match(text, /## About the business\n- Sunny Traders\n- What we sell: rice, dal and sugar/)
  assert.match(text, /old assistant "sunny" wrote to https:\/\/docs\.google\.com\/spreadsheets\/d\/1AbC/)
  assert.doesNotMatch(text, /7305|do-not-read/)
  assert.ok(fs.existsSync(path.join(dir, 'bot.js')), 'the old folder stays as it was')
})

test('a second move keeps the way back of the first, and "back" restores it once', async () => {
  const home = tmpHome()
  const P = assistantPaths(home)
  ensureFolders(P)
  const dir = oldAgent(P.gatewayHome)
  const memory = new Memory(P)
  memory.ensure({ name: 'Assistant' })
  const start = { kind: 'file', from: '/fake/Startup/sunny.cmd', to: '/fake/backup/sunny.cmd' }
  let running = [{ pid: 999998, command: `node ${dir}/bot.js` }]
  prepareUpgrade({ P, home, now: new Date('2026-12-28T10:00:00Z'), procs: () => running, starts: () => [start] })
  await applyUpgrade({ P, memory, kill: () => { running = [] }, procs: () => running, offStarts: s => s })
  // The same move again: the old one is already stopped and its start already off.
  prepareUpgrade({ P, home, now: new Date('2026-12-28T10:05:00Z'), procs: () => running, starts: () => [] })
  await applyUpgrade({ P, memory, kill: () => {}, procs: () => running, offStarts: s => s })
  const saved = JSON.parse(fs.readFileSync(path.join(P.dir, 'upgrade.json'), 'utf8'))
  assert.deepEqual(saved.stopped.map(p => p.command), [`node ${dir}/bot.js`])
  assert.deepEqual(saved.startsOff, [start])
  const restored = []
  const first = undoUpgrade({ P, platform: 'win32', onStarts: s => { restored.push(...s); return s.map(x => x.from) } })
  assert.deepEqual(first.restored, ['/fake/Startup/sunny.cmd'])
  const second = undoUpgrade({ P, platform: 'win32', onStarts: s => { restored.push(...s); return s.map(x => x.from) } })
  assert.deepEqual(second.started, [])
  assert.deepEqual(restored, [start], 'started again once, not twice')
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

test('a move when WhatsApp does not work changes nothing: the old assistant keeps running, one plain line', { timeout: 180000 }, async () => {
  const { env, P } = studentHome()
  ensureFolders(P)
  fs.writeFileSync(P.settings, JSON.stringify({ voice: { autoSetup: false } }))
  const dir = oldAgent(P.gatewayHome)
  fs.writeFileSync(path.join(dir, 'bot.js'), 'setInterval(() => {}, 1000)\n')
  const { spawn } = await import('node:child_process')
  const oldBot = spawn(process.execPath, [path.join(dir, 'bot.js')], { detached: true, stdio: 'ignore' })
  oldBot.unref()
  const codex = fakeCodexInstall(path.dirname(env.HOME))
  try {
    assert.match(cli(env, 'upgrade').stdout, /Running now: pid \d+/)
    // The gateway is not running here: nobody would answer, so the old one is not touched.
    const r = cli(env, 'upgrade', '--yes', '--codex', codex)
    assert.equal(r.status, 3, r.stdout + r.stderr)
    assert.match(r.stdout, /Nothing was changed: The WhatsApp gateway is not running on this computer\. So Sunny keeps answering as before\./)
    assert.match(r.stdout, /What to do: /)
    assert.equal(alive(oldBot.pid), true, 'the old one still runs')
    assert.notEqual(JSON.parse(fs.readFileSync(P.settings, 'utf8')).enabled, true, 'this assistant is not on')
  } finally {
    try { process.kill(oldBot.pid) } catch {}
    cli(env, 'off')
    gwcli(env, 'stop')
  }
})

test('"move Sunny to the new assistant": only an old assistant with that name is moved', { timeout: 180000 }, async () => {
  for (const [a, b] of [['Sunny', 'sunny'], ['sunny bot', 'Sunny'], ['Sunny', 'sunny-bot'], ['SUNNY', 'Sunny Assistant']]) assert.equal(sameName(a, b), true, `${a} = ${b}`)
  for (const [a, b] of [['Sun', 'Sunny'], ['Raju', 'Sunny'], ['bot', 'agent'], ['', 'sunny']]) assert.equal(sameName(a, b), false, `${a} != ${b}`)
  const { env, P, home } = studentHome()
  ensureFolders(P)
  fs.writeFileSync(P.settings, JSON.stringify({ voice: { autoSetup: false } }))
  oldAgent(P.gatewayHome)
  const codex = fakeCodexInstall(path.dirname(env.HOME))
  const backups = () => (fs.existsSync(path.join(home, '.whatsapp-gateway-backups')) ? fs.readdirSync(path.join(home, '.whatsapp-gateway-backups')) : [])
  // Another name: nothing is copied, stopped or switched on.
  const other = cli(env, 'upgrade', '--from', 'Raju', '--yes', '--codex', codex)
  assert.equal(other.status, 3, other.stdout + other.stderr)
  assert.match(other.stdout, /Nothing was changed: there is no old assistant called "Raju" here \(found: sunny\)\./)
  assert.deepEqual(backups(), [])
  // Its own name (as found in its files, any case): the copy is made in the same run, then the
  // usual safety check (here WhatsApp is not running, so it stops before touching the old one).
  const named = cli(env, 'upgrade', '--from', 'SUNNY', '--yes', '--codex', codex)
  assert.equal(named.status, 3, named.stdout + named.stderr)
  assert.match(named.stdout, /Name: Sunny/)
  assert.doesNotMatch(named.stdout, /To switch:/, 'no second question to the owner')
  assert.match(named.stdout, /Nothing was changed: The WhatsApp gateway is not running/)
  assert.equal(backups().length, 1)
  assert.notEqual(JSON.parse(fs.readFileSync(P.settings, 'utf8')).enabled, true)
  cli(env, 'off')
})

test('a process of the old assistant that will not stop is reported, so the move does not stay', async () => {
  const { P } = studentHome()
  ensureFolders(P)
  const dir = oldAgent(P.gatewayHome)
  prepareUpgrade({ P, procs: () => [], starts: () => [] })
  const memory = new Memory(P)
  memory.ensure({ name: 'Assistant' })
  const stuck = [{ pid: 999997, command: `node ${dir}/bot.js` }]
  const r = await applyUpgrade({ P, memory, kill: () => { throw new Error('EPERM') }, procs: () => stuck, offStarts: () => [], waitMs: 600 })
  assert.deepEqual(r.failed.map(p => p.pid), [999997])
})

test('the copy of an old assistant goes next to the gateway folder (WA_GATEWAY_HOME), never to the real home', () => {
  const base = tmpHome()
  const P = assistantPaths(path.join(base, 'elsewhere', '.whatsapp-gateway'))
  ensureFolders(P)
  oldAgent(P.gatewayHome)
  const plan = prepareUpgrade({ P, procs: () => [], starts: () => [] })
  assert.equal(path.dirname(plan[0].backup), path.join(base, 'elsewhere', '.whatsapp-gateway-backups'))
  assert.ok(fs.existsSync(plan[0].backup))
})
