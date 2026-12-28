// A damaged run.json, state.json or settings.json (a power cut mid-write) never leaves the
// assistant dead: run.json counts as absent, the others fall back to their last good copy and the
// damaged file is kept aside. Run from the INSTALLED layout (wa-gateway install into a throwaway
// home, then the launcher's own wa-assistant). And the way back never starts a second copy of the
// old agent. Every name is invented; nothing links to WhatsApp.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { findLeftovers, stopLeftovers } from './leftovers.js'
import { assistantPaths, ensureFolders, loadSettings, saveSettings, readRecord } from '../src/assistant/home.js'
import { loadState, saveState } from '../src/assistant/state.js'
import { running } from '../src/assistant/control.js'
import { applyUpgrade, undoUpgrade, processesUsing, movedAgentDirs } from '../src/assistant/upgrade.js'
import { switchOffStarts } from '../src/assistant/old-starts.js'
import { Memory } from '../src/assistant/memory.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-codex.mjs')

function installed() {
  const home = path.join(tmpHome(), 'Student Home')
  fs.mkdirSync(home, { recursive: true })
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), XDG_CONFIG_HOME: path.join(home, '.config'),
    WA_GATEWAY_HOME: path.join(home, '.whatsapp-gateway'), CODEX_HOME: path.join(home, '.codex'), WA_GATEWAY_APP_DIR: ROOT,
  }
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'wa-gateway.js'), 'install', '--codex', '--lazy'], { env, encoding: 'utf8', timeout: 120000 })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const launcher = path.join(env.WA_GATEWAY_HOME, 'launcher', 'bin', 'wa-assistant.js')
  assert.ok(fs.existsSync(launcher))
  const cli = (...a) => spawnSync(process.execPath, [launcher, ...a], { env, encoding: 'utf8', timeout: 90000 })
  let codex
  if (process.platform === 'win32') {
    const bin = path.join(home, 'npm', 'node_modules', '@openai', 'codex', 'bin')
    fs.mkdirSync(bin, { recursive: true })
    fs.copyFileSync(FAKE, path.join(bin, 'codex.js'))
    fs.writeFileSync(path.join(bin, 'package.json'), '{"type":"module"}')
    fs.writeFileSync(path.join(home, 'npm', 'codex.cmd'), '@echo off\r\nnode "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
    codex = path.join(home, 'npm', 'codex.cmd')
  } else {
    codex = path.join(home, 'codex')
    fs.writeFileSync(codex, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 })
  }
  const P = ensureFolders(assistantPaths(env.WA_GATEWAY_HOME))
  return { env, cli, codex, P, home }
}

const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
// Both the assistant and the service that "on" started, even when run.json was the damaged file.
const stop = s => {
  spawnSync(process.execPath, [path.join(ROOT, 'bin', 'wa-gateway.js'), 'stop'], { env: s.env, encoding: 'utf8', timeout: 60000 })
  // A run.json damaged on purpose names no one until the assistant that takes over writes it
  // again (seconds on a slow machine): looked at until nothing has run for 3 s, 15 s at most.
  const end = Date.now() + 15000
  let quietSince = Date.now()
  while (Date.now() < end && Date.now() - quietSince < 3000) {
    const left = findLeftovers([s.home])
    if (left.length) { stopLeftovers(left); quietSince = Date.now() }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
  }
}
const damaged = (P, name) => fs.readdirSync(P.dir).filter(f => f.startsWith(`${name}.damaged-`))

test('installed: a damaged run.json does not stop "start", "ensure" or "on"; it counts as absent', { timeout: 180000 }, async () => {
  const s = installed()
  fs.writeFileSync(s.P.settings, JSON.stringify({ voice: { autoSetup: false } }))
  try {
    let r = s.cli('on', '--name', 'Test Helper', '--codex', s.codex)
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const first = JSON.parse(fs.readFileSync(s.P.run, 'utf8')).pid
    // Power cut mid-write: the record is cut off and the old process is gone.
    process.kill(first)
    for (let i = 0; i < 50 && alive(first); i++) await new Promise(res => setTimeout(res, 100))
    fs.writeFileSync(s.P.run, '{"pid": 12')
    r = s.cli('ensure')
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const again = JSON.parse(fs.readFileSync(s.P.run, 'utf8'))
    assert.ok(alive(again.pid) && again.pid !== first)
    fs.writeFileSync(s.P.run, '\u0000\u0000')
    r = s.cli('status')
    assert.equal(r.status, 0, r.stderr + r.stdout)
    r = s.cli('on', '--codex', s.codex)
    assert.equal(r.status, 0, r.stderr + r.stdout)
  } finally { stop(s) }
})

test('installed: a damaged state.json or settings.json falls back to the last good copy and is kept aside', { timeout: 180000 }, async () => {
  const s = installed()
  saveSettings({ enabled: true, name: 'Test Helper', codexPath: s.codex, voice: { autoSetup: false } }, s.P)
  saveSettings({ enabled: true, name: 'Test Helper', codexPath: s.codex, voice: { autoSetup: false } }, s.P)
  const pending = { kind: 'sheet', at: Date.now() }
  saveState(s.P, { ...loadState(s.P, Date.now()), action: pending, paused: { why: 'another assistant answered' } })
  saveState(s.P, { ...loadState(s.P, Date.now()), action: pending, paused: { why: 'another assistant answered' } })
  fs.writeFileSync(s.P.state, '{"since": 17')
  fs.writeFileSync(s.P.settings, '{"enabled": tr')
  // What it had to keep: the action under way and the pause.
  const st = loadState(s.P, Date.now())
  assert.deepEqual(st.action, pending)
  assert.equal(st.paused.why, 'another assistant answered')
  assert.equal(loadSettings(s.P).name, 'Test Helper')
  assert.equal(damaged(s.P, 'state.json').length, 1)
  assert.equal(damaged(s.P, 'settings.json').length, 1)
  try {
    const r = s.cli('ensure')
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.ok(running(s.P))
  } finally { stop(s) }
})

test('a run.json that cannot be read is absent to running()', () => {
  const P = ensureFolders(assistantPaths(path.join(tmpHome(), 'gw')))
  fs.writeFileSync(P.run, 'not json')
  assert.equal(running(P), null)
})

// The way back. procs/kill/start are stand-ins; ppid says who started whom.
function movedHome() {
  const home = tmpHome()
  const P = ensureFolders(assistantPaths(path.join(home, '.whatsapp-gateway')))
  const dir = path.join(P.gatewayHome, 'sunny')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'bot.js'), '')
  const plan = [{ name: 'sunny', dir, backup: path.join(home, 'backup'), found: { name: 'Sunny', sheets: [], rules: [] }, starts: [] }]
  fs.writeFileSync(path.join(P.dir, 'upgrade.json'), JSON.stringify({ at: new Date().toISOString(), plan }))
  const memory = new Memory(P)
  memory.ensure({ name: 'Helper' })
  return { P, dir, memory }
}

test('a refused stop is not recorded as stopped, and the way back starts nothing twice', async () => {
  const h = movedHome()
  const procs = () => [{ pid: 501, ppid: 1, command: `node ${h.dir}/bot.js` }]
  const r = await applyUpgrade({ P: h.P, memory: h.memory, kill: () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }) }, procs, offStarts: () => [], waitMs: 300 })
  assert.deepEqual(r.stopped, [])
  assert.equal(r.failed.length, 1)
  const started = []
  undoUpgrade({ P: h.P, procs, start: p => started.push(p.command) })
  assert.deepEqual(started, [])
})

test('a keep-alive wrapper restarts it: not moved, and the way back starts no second copy', async () => {
  const h = movedHome()
  let pid = 600
  const procs = () => [{ pid, ppid: 1, command: `node ${h.dir}/bot.js` }]
  const r = await applyUpgrade({ P: h.P, memory: h.memory, kill: () => { pid++ }, procs, offStarts: () => [], waitMs: 300 })
  assert.equal(r.failed.length, 1)
  const started = []
  undoUpgrade({ P: h.P, procs, start: p => started.push(p.command) })
  assert.deepEqual(started, [])
})

test('a wrapper and its child, both stopped: the way back starts only the wrapper', async () => {
  const h = movedHome()
  let list = [{ pid: 700, ppid: 1, command: `sh ${h.dir}/keep-alive.sh` }, { pid: 701, ppid: 700, command: `node ${h.dir}/bot.js` }]
  const r = await applyUpgrade({ P: h.P, memory: h.memory, kill: () => { list = [] }, procs: () => list, offStarts: () => [] })
  assert.equal(r.failed.length, 0)
  const started = []
  undoUpgrade({ P: h.P, procs: () => [], start: p => started.push(p.command) })
  assert.deepEqual(started, [`sh ${h.dir}/keep-alive.sh`])
})

test('the way-back record is written before anything is stopped', async () => {
  const h = movedHome()
  const seen = []
  const read = () => JSON.parse(fs.readFileSync(path.join(h.P.dir, 'upgrade.json'), 'utf8'))
  let list = [{ pid: 800, ppid: 1, command: `node ${h.dir}/bot.js` }]
  await applyUpgrade({
    P: h.P, memory: h.memory, procs: () => list, waitMs: 300,
    offStarts: () => { seen.push(['off', read().stopped?.length]); return [] },
    kill: () => { seen.push(['kill', read().stopped?.length]); list = [] },
  })
  assert.deepEqual(seen, [['off', 1], ['kill', 1]])
})

test('after a clean move the old folder is no longer reported as a second assistant', async () => {
  const h = movedHome()
  let list = [{ pid: 900, ppid: 1, command: `node ${h.dir}/bot.js` }]
  await applyUpgrade({ P: h.P, memory: h.memory, kill: () => { list = [] }, procs: () => list, offStarts: () => [] })
  assert.deepEqual([...movedAgentDirs(h.P)], [h.dir])
  undoUpgrade({ P: h.P, procs: () => [], start: () => {} })
  assert.deepEqual([...movedAgentDirs(h.P)], [])
})

test('PowerShell output is read as UTF-8 (a Hindi user name in the path), and a failed task switch-off is reported', () => {
  const dir = 'C:\\Users\\राम\\.whatsapp-gateway\\sunny'
  const calls = []
  const run = (cmd, a) => { calls.push(a.join(' ')); return { status: 0, stdout: JSON.stringify([{ ProcessId: 7, ParentProcessId: 1, CommandLine: `node ${dir}\\bot.js` }]) } }
  assert.deepEqual(processesUsing(dir, { platform: 'win32', run }).map(p => [p.pid, p.ppid]), [[7, 1]])
  assert.match(calls[0], /OutputEncoding/)
  const failed = []
  const done = switchOffStarts([{ kind: 'task', name: 'Sunny bot', taskPath: '\\' }], tmpHome(), { platform: 'win32', run: () => ({ status: 1, stderr: 'Access is denied.' }), failed })
  assert.deepEqual(done, [])
  assert.equal(failed.length, 1)
  assert.match(failed[0].why, /Access is denied/)
})

test('a read error that is not damage (EPERM for a moment) is tried again and never moves the file', () => {
  const P = ensureFolders(assistantPaths(path.join(tmpHome(), 'gw')))
  saveSettings({ enabled: true, name: 'Test Helper' }, P)
  let n = 0
  const flaky = f => { if (f === P.settings && n++ < 2) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); return fs.readFileSync(f, 'utf8') }
  assert.equal(readRecord(P.settings, {}, { read: flaky }).enabled, true)
  const stuck = () => { throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }) }
  assert.throws(() => readRecord(P.settings, {}, { read: stuck }), /could not be read/)
  assert.ok(fs.existsSync(P.settings))
  assert.deepEqual(damaged(P, 'settings.json'), [])
  assert.equal(loadSettings(P).enabled, true)
})

test('the first save already has a copy; damage after "off" stays off; no good copy at all is said, not switched off', () => {
  const P = ensureFolders(assistantPaths(path.join(tmpHome(), 'gw')))
  saveSettings({ enabled: true, name: 'Test Helper' }, P)
  fs.writeFileSync(P.settings, '{"enabled": tr')
  assert.equal(loadSettings(P).enabled, true)
  saveSettings({ ...loadSettings(P), enabled: false }, P)
  fs.writeFileSync(P.settings, '{"enabled": fa')
  assert.equal(loadSettings(P).enabled, false)
  fs.writeFileSync(P.settings, 'x')
  fs.writeFileSync(`${P.settings}.bak`, 'y')
  assert.throws(() => loadSettings(P), /not valid JSON/)
  assert.equal(fs.readFileSync(P.settings, 'utf8'), 'x', 'left in place for the owner to see')
})
