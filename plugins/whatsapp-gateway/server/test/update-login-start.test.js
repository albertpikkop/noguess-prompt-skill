// The login start lives outside the launcher folder (<gateway folder>/bin/wa-login.mjs), so a
// launcher folder that is missing (a power cut between the two renames of an update, or a rename
// Windows refused) is put back from the kept copy, a half-done update is undone, and the assistant
// starts. And a rollback whose second rename fails puts the new folder back rather than none.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { tmpHome } from './helpers.js'
import { installLoginStarter, LOGIN_STARTER } from '../src/update/login.js'
import { autostartContent } from '../src/assistant/autostart.js'
import { rollback } from '../src/update/apply.js'
import { updatePaths, saveUpdate, loadUpdate } from '../src/update/store.js'
import { fakeHome, fakeOps } from './update-helpers.js'

// A launcher folder whose two entry points only note that they ran.
function fakeLauncher(dir, tag, marks) {
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'src', 'update'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'bin', 'wa-assistant.js'), `require('fs').appendFileSync(${JSON.stringify(marks)}, '${tag} ' + process.argv.slice(2).join(' ') + '\\n')\n`)
  fs.writeFileSync(path.join(dir, 'src', 'update', 'run.js'), `require('fs').appendFileSync(${JSON.stringify(marks)}, '${tag} run ' + process.argv.slice(2).join(' ') + '\\n')\n`)
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"commonjs"}')
}

function home() {
  const H = path.join(tmpHome(), 'Student Home', '.whatsapp-gateway')
  fs.mkdirSync(path.join(H, '.update'), { recursive: true })
  const marks = path.join(H, 'marks.txt')
  const starter = installLoginStarter(H)
  const login = () => spawnSync(process.execPath, [starter, 'ensure'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, WA_GATEWAY_HOME: H } })
  const said = () => (fs.existsSync(marks) ? fs.readFileSync(marks, 'utf8').trim().split('\n') : [])
  return { H, marks, starter, login, said }
}

test('the login entry points at the starter outside the launcher', () => {
  const h = home()
  assert.equal(h.starter, path.join(h.H, 'bin', LOGIN_STARTER))
  assert.match(autostartContent({ platform: 'linux', node: '/n', script: h.starter }), /wa-login\.mjs" ensure/)
})

test('power cut between the two renames of an update: the kept launcher goes back, the update is undone, the assistant starts', () => {
  const h = home()
  fakeLauncher(path.join(h.H, '.update', 'launcher.prev'), 'old', h.marks)
  saveUpdate(updatePaths(h.H), { journal: { phase: 'swapping', from: '9.0.0', to: '9.1.0', pid: 999999, at: new Date().toISOString(), before: {} } })
  const r = h.login()
  assert.equal(r.status, 0, r.stderr)
  assert.ok(fs.existsSync(path.join(h.H, 'launcher', 'bin', 'wa-assistant.js')))
  assert.ok(!fs.existsSync(path.join(h.H, '.update', 'launcher.prev')))
  assert.deepEqual(h.said(), ['old run --recover', 'old ensure'])
})

test('a rollback that stopped after its first rename: the new launcher is put back, then the update is undone', () => {
  const h = home()
  fakeLauncher(path.join(h.H, '.update', 'launcher.bad'), 'new', h.marks)
  saveUpdate(updatePaths(h.H), { journal: { phase: 'checking', from: '9.0.0', to: '9.1.0', pid: 999999, at: new Date().toISOString(), before: {} } })
  assert.equal(h.login().status, 0)
  assert.deepEqual(h.said(), ['new run --recover', 'new ensure'])
})

test('a normal login: no journal, the launcher as it is, only ensure', () => {
  const h = home()
  fakeLauncher(path.join(h.H, 'launcher'), 'cur', h.marks)
  fakeLauncher(path.join(h.H, '.update', 'launcher.prev'), 'old', h.marks)
  assert.equal(h.login().status, 0)
  assert.deepEqual(h.said(), ['cur ensure'])
  assert.ok(fs.existsSync(path.join(h.H, '.update', 'launcher.prev')), 'a copy is left alone when the launcher is fine')
})

test('rollback: when the old folder cannot go back, the new one is put back and the journal stays', async () => {
  const f = fakeHome('9.1.0')
  process.env.CODEX_HOME = f.codex
  const U = updatePaths(f.home)
  fs.mkdirSync(path.join(U.prev, 'src'), { recursive: true })
  fs.writeFileSync(path.join(U.prev, 'package.json'), JSON.stringify({ version: '9.0.0' }))
  saveUpdate(U, { journal: { phase: 'checking', from: '9.0.0', to: '9.1.0', pid: 999999, at: new Date().toISOString(), before: { service: true, assistant: true, linked: false, state: null, sending: false } } })
  const ops = fakeOps(f.home)
  ops.renameSync = (from, to) => { if (from === U.prev) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); return fs.renameSync(from, to) }
  const waits = { serviceMs: 20, linkMs: 20, assistantMs: 20, settleMs: 0 }
  const r = await rollback({ U, ops, waits, reason: 'test', transient: false })
  assert.equal(r.result, 'rollback-pending')
  assert.equal(JSON.parse(fs.readFileSync(path.join(U.launcher, 'package.json'), 'utf8')).version, '9.1.0')
  assert.ok(fs.existsSync(U.prev))
  assert.ok(loadUpdate(U).journal)
  delete ops.renameSync
  const again = await rollback({ U, ops, waits, reason: 'test', transient: false })
  assert.equal(again.result, 'rolled-back')
  assert.equal(JSON.parse(fs.readFileSync(path.join(U.launcher, 'package.json'), 'utf8')).version, '9.0.0')
})
