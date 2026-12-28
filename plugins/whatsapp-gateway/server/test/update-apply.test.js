// The whole update with the service and assistant as fakes and real folders: old to new, a broken
// release goes back by itself, a bad signature or an older signed release is refused, no internet
// halfway changes nothing, and a power cut at any step is undone at the next start. The owner's
// settings, memory, sheets, link and sending switch are never changed. Throwaway keys only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { runUpdate } from '../src/update/run.js'
import { updatePaths, loadUpdate, saveUpdate } from '../src/update/store.js'
import { SAY } from '../src/update/words.js'
import { markOwned } from '../lib/owned.js'
import { pluginCopy, makeRelease, releaseFiles, fakeFetch, fakeHome, fakeOps, ownUnchanged, newKeys, LOCAL } from './update-helpers.js'

const keys = newKeys()
const env = { WA_GATEWAY_UPDATE_SOURCE: LOCAL }
const rel = (v, opts = {}) => makeRelease(pluginCopy(v, { key: keys.publicKey, edit: opts.edit }), opts.privateKey || keys.privateKey)
const breaking = what => dir => { const pj = path.join(dir, 'server', 'package.json'); fs.writeFileSync(pj, JSON.stringify({ ...JSON.parse(fs.readFileSync(pj, 'utf8')), breaks: what })) }
const NEW = rel('9.1.0')
const version = dir => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version

function setup(v = '9.0.0', o) {
  const h = fakeHome(v)
  process.env.CODEX_HOME = h.codex
  return { ...h, U: updatePaths(h.home), ops: fakeOps(h.home, o) }
}

const waits = { serviceMs: 30, linkMs: 30, assistantMs: 30, settleMs: 0 }
const run = (h, files, opts = {}) => runUpdate({ home: h.home, env, ops: h.ops, key: keys.publicKey, fetchImpl: fakeFetch(files, opts.net), forced: opts.forced, waits })

test('old to new with the assistant running: swapped, checked, one line, nothing of the owner changed', async () => {
  const h = setup()
  const r = await run(h, releaseFiles([NEW]))
  assert.equal(r.result, 'updated', JSON.stringify(r))
  assert.equal(version(h.launcher), '9.1.0')
  assert.ok(fs.existsSync(path.join(h.launcher, 'src', 'update', 'run.js')))
  assert.match(fs.readFileSync(path.join(h.codex, 'skills', 'whatsapp-gateway', 'SKILL.md'), 'utf8'), /WhatsApp/)
  assert.deepEqual(h.ops.w.calls, ['startAssistant', 'prepareApp', 'stopAssistant', 'restartService', 'startAssistant', 'endExtraServices'])
  const st = loadUpdate(h.U)
  assert.equal(st.floor, '9.1.0')
  assert.equal(st.journal, null)
  assert.equal(st.notice, SAY.updated('9.1.0'))
  assert.ok(!fs.existsSync(h.U.prev) && !fs.existsSync(h.U.staged('9.1.0')))
  assert.ok(ownUnchanged(h.home, h.own))
  assert.equal(h.ops.w.st.sending, false)
  // The next look the same day does nothing; a forced one finds nothing newer.
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'not-due')
  assert.equal((await run(h, releaseFiles([NEW]), { forced: true })).result, 'latest')
})

for (const what of ['assistant', 'service', 'sending', 'check']) {
  test(`a release that breaks the ${what} goes back by itself and is not tried again`, async () => {
    const h = setup()
    const bad = rel('9.2.0', { edit: breaking(what) })
    const r = await run(h, releaseFiles([bad]))
    assert.equal(r.result, 'rolled-back', JSON.stringify(r))
    assert.equal(version(h.launcher), '9.0.0')
    assert.equal(fs.readFileSync(path.join(h.codex, 'skills', 'whatsapp-gateway', 'SKILL.md'), 'utf8'), 'old skill 9.0.0')
    assert.equal(h.ops.w.service.version, '9.0.0')
    assert.equal(h.ops.w.asst?.version, '9.0.0-id')
    const st = loadUpdate(h.U)
    assert.deepEqual(st.refused, ['9.2.0'])
    assert.equal(st.notice, null, 'a failed daily try is silent')
    assert.ok(ownUnchanged(h.home, h.own))
    saveUpdate(h.U, { lastLook: null })
    assert.equal((await run(h, releaseFiles([bad]))).result, 'latest')
  })
}

test('asked with "update yourself", a broken release is reported in one line', async () => {
  const h = setup()
  const r = await run(h, releaseFiles([rel('9.2.0', { edit: breaking('assistant') })]), { forced: true })
  assert.equal(r.result, 'rolled-back')
  assert.equal(loadUpdate(h.U).notice, SAY.wentBack('9.2.0', '9.0.0'))
})

test('WhatsApp not connecting again goes back; tried once more later, then skipped', async () => {
  const h = setup()
  const files = releaseFiles([rel('9.2.0', { edit: breaking('link') })])
  assert.equal((await run(h, files)).result, 'rolled-back')
  assert.deepEqual(loadUpdate(h.U).refused, [])
  saveUpdate(h.U, { lastLook: null })
  assert.equal((await run(h, files)).result, 'rolled-back')
  assert.deepEqual(loadUpdate(h.U).refused, ['9.2.0'])
})

test('a folder held open during the swap: back to the old version, tried again later', async () => {
  const h = setup()
  const staged = h.U.staged('9.1.0')
  // The staged folder cannot be moved into place (it is replaced by a file just before).
  const orig = h.ops.stopAssistant
  h.ops.stopAssistant = async () => { await orig(); if (fs.existsSync(path.join(staged, 'server'))) { fs.rmSync(path.join(staged, 'server'), { recursive: true }); fs.writeFileSync(path.join(staged, 'server'), 'x') } }
  const r = await run(h, releaseFiles([NEW]))
  h.ops.stopAssistant = orig
  assert.equal(r.result, 'rolled-back', JSON.stringify(r))
  assert.equal(version(h.launcher), '9.0.0')
  assert.equal(h.ops.w.asst?.version, '9.0.0-id')
  assert.deepEqual(loadUpdate(h.U).refused, [])
})

test('the owner started chatting during the download: nothing is swapped', async () => {
  const h = setup()
  const orig = h.ops.prepareApp
  h.ops.prepareApp = s => { h.ops.w.busy = true; return orig(s) }
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'busy')
  assert.equal(version(h.launcher), '9.0.0')
  assert.equal(loadUpdate(h.U).lastLook, null)
})

test('the install line run by hand after a cut: the leftover journal does not undo it', async () => {
  const h = setup()
  saveUpdate(h.U, { journal: { phase: 'checking', from: '8.0.0', to: '8.1.0', pid: 999999, at: new Date().toISOString(), before: { service: true, assistant: true } } })
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'updated')
})

test('a state file damaged by a power cut: the copy from the save before is used', async () => {
  const h = setup()
  saveUpdate(h.U, { auto: false })
  saveUpdate(h.U, { refused: ['9.9.9'] })
  fs.writeFileSync(h.U.state, '{"auto": tr')
  const st = loadUpdate(h.U)
  assert.equal(st.auto, false)
})

test('a bad signature, another key, or a replayed older signed release is refused; nothing changes', async () => {
  const h = setup('9.1.0')
  const forged = rel('9.3.0', { privateKey: newKeys().privateKey })
  assert.equal((await run(h, releaseFiles([forged]))).result, 'refused')
  const tampered = { ...rel('9.4.0') }
  tampered.envelope = Buffer.from(tampered.envelope.toString().replace('9.4.0', '9.4.1'))
  saveUpdate(h.U, { lastLook: null })
  assert.equal((await run(h, releaseFiles([tampered]))).result, 'refused')
  // An old signed release served under a new tag: the signed version does not match.
  const old = rel('9.0.5')
  saveUpdate(h.U, { lastLook: null })
  assert.equal((await run(h, releaseFiles([{ ...old, tag: 'wa-gateway-v9.5.0', version: '9.5.0' }]))).result, 'refused')
  // The same older release under its own tag is not even fetched.
  saveUpdate(h.U, { lastLook: null })
  assert.equal((await run(h, releaseFiles([old, NEW]))).result, 'latest')
  assert.equal(version(h.launcher), '9.1.0')
  assert.deepEqual(h.ops.w.calls, ['startAssistant'])
  assert.ok(ownUnchanged(h.home, h.own))
})

test('the floor holds after a downgrade by hand: a release older than one installed before is refused', async () => {
  const h = setup('9.0.0')
  saveUpdate(h.U, { floor: '9.1.0' })
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'latest')
})

test('no internet: before the look, halfway through the bundle, or for the packages; nothing changes', async () => {
  const h = setup()
  assert.equal((await run(h, releaseFiles([NEW]), { net: { offline: true } })).result, 'offline')
  assert.equal(loadUpdate(h.U).lastLook, null, 'an offline look is tried again within the hour')
  assert.ok(loadUpdate(h.U).retryAfter, 'and the hour is written down')
  saveUpdate(h.U, { retryAfter: null })
  assert.equal((await run(h, releaseFiles([NEW]), { net: { cutBundle: true } })).result, 'offline')
  assert.ok(!fs.existsSync(h.U.staged('9.1.0')))
  h.ops.w.npmOffline = true
  saveUpdate(h.U, { lastLook: null, retryAfter: null })
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'prepare-failed')
  assert.equal(version(h.launcher), '9.0.0')
  assert.deepEqual(loadUpdate(h.U).refused, [])
  h.ops.w.npmOffline = false
  saveUpdate(h.U, { lastLook: null, retryAfter: null })
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'updated')
})

test('nobody chatting: a daily look waits while the assistant is busy', async () => {
  const h = setup()
  h.ops.w.busy = true
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'busy')
  assert.equal(loadUpdate(h.U).lastLook, null)
  h.ops.w.busy = false
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'updated')
})

test('"stop updates": no daily look; "update yourself" still works', async () => {
  const h = setup()
  saveUpdate(h.U, { auto: false })
  assert.equal((await run(h, releaseFiles([NEW]))).result, 'off')
  assert.equal((await run(h, releaseFiles([NEW]), { forced: true })).result, 'updated')
})

test('a version with no release key never updates', async () => {
  const h = setup()
  const r = await runUpdate({ home: h.home, env, ops: h.ops, key: null, fetchImpl: fakeFetch(releaseFiles([NEW])) })
  assert.equal(r.result, 'no-key')
})

// The computer goes off at each step: the folders are as that step left them and the journal says
// where it was. The next start puts the old version back; after two cuts the release is skipped.
function cutAt(h, phase) {
  const staged = h.U.staged('9.1.0')
  fs.mkdirSync(path.join(staged, 'server', 'src'), { recursive: true })
  fs.writeFileSync(path.join(staged, 'server', 'package.json'), JSON.stringify({ version: '9.1.0' }))
  markOwned(path.join(staged, 'server'))
  fs.mkdirSync(h.U.prevSkill, { recursive: true })
  fs.writeFileSync(path.join(h.U.prevSkill, 'SKILL.md'), 'old skill 9.0.0')
  if (phase !== 'swapping') fs.renameSync(h.launcher, h.U.prev)
  if (!['swapping', 'between-renames'].includes(phase)) {
    fs.renameSync(path.join(staged, 'server'), h.launcher)
    fs.writeFileSync(path.join(h.codex, 'skills', 'whatsapp-gateway', 'SKILL.md'), 'new skill')
  }
  saveUpdate(h.U, { journal: { phase: phase === 'between-renames' ? 'swapping' : phase, from: '9.0.0', to: '9.1.0', pid: 999999, at: new Date().toISOString(), before: { service: true, assistant: true, linked: true, state: 'open', sending: false } } })
  h.ops.w.asst = null
  h.ops.w.service = { up: false }
}

for (const phase of ['swapping', 'between-renames', 'swapped', 'checking']) {
  test(`computer off while ${phase}: the next start goes back to the old version`, async () => {
    const h = setup()
    cutAt(h, phase)
    const r = await run(h, releaseFiles([NEW]))
    assert.equal(r.result, 'rolled-back', JSON.stringify(r))
    assert.equal(version(h.launcher), '9.0.0')
    assert.equal(fs.readFileSync(path.join(h.codex, 'skills', 'whatsapp-gateway', 'SKILL.md'), 'utf8'), 'old skill 9.0.0')
    assert.equal(h.ops.w.asst?.version, '9.0.0-id')
    assert.ok(!fs.existsSync(h.U.prev) && !fs.existsSync(h.U.bad))
    const st = loadUpdate(h.U)
    assert.equal(st.journal, null)
    assert.deepEqual(st.refused, [])
    assert.ok(ownUnchanged(h.home, h.own))
    // Not the release's fault: the next look installs it.
    assert.equal((await run(h, releaseFiles([NEW]))).result, 'updated')
  })
}

test('cut twice during the same release: it is skipped from then on', async () => {
  const h = setup()
  cutAt(h, 'checking')
  await run(h, releaseFiles([NEW]))
  cutAt(h, 'checking')
  await run(h, releaseFiles([NEW]))
  assert.deepEqual(loadUpdate(h.U).refused, ['9.1.0'])
})

test('two writers at once (the assistant saying a line while the updater installs) never lose the journal', async () => {
  const { spawn } = await import('node:child_process')
  const h = setup()
  saveUpdate(h.U, { journal: { phase: 'checking', from: '9.0.0', to: '9.1.0', before: { service: true } } })
  // Another process clears and sets "told" as fast as it can while this one updates the journal.
  const store = new URL('../src/update/store.js', import.meta.url).href
  const other = spawn(process.execPath, ['--input-type=module', '-e', `const s = await import(${JSON.stringify(store)}); const U = s.updatePaths(${JSON.stringify(h.home)}); for (let i = 0; i < 400; i++) s.saveUpdate(U, { told: i % 2 === 0 })`], { stdio: 'ignore' })
  for (let i = 0; i < 400; i++) saveUpdate(h.U, cur => ({ journal: { ...cur.journal, n: i } }))
  await new Promise(r => other.on('exit', r))
  const j = loadUpdate(h.U).journal
  assert.equal(j.n, 399)
  assert.deepEqual(j.before, { service: true })
})

test('a stale state lock that cannot be taken away ends in an error, never a hang', () => {
  const h = setup()
  saveUpdate(h.U, { told: true })
  const lock = `${h.U.state}.lock`
  fs.mkdirSync(path.join(lock, 'inside'), { recursive: true }) // rmSync without recursive refuses it
  const old = new Date(Date.now() - 60000)
  fs.utimesSync(lock, old, old)
  const t = Date.now()
  assert.throws(() => saveUpdate(h.U, { told: false }), /state\.json\.lock/)
  assert.ok(Date.now() - t < 15000)
  fs.rmSync(lock, { recursive: true, force: true })
})

test('after a rollback the old service slow to come back is restarted once more, and the assistant is started anyway', async () => {
  for (const comesBack of [true, false]) {
    const h = setup()
    const realRestart = h.ops.restartService
    let backTries = 0
    h.ops.restartService = () => {
      if (version(h.launcher) !== '9.0.0') return realRestart()
      // The old version: slow the first time; with comesBack false it never answers.
      backTries++
      if (backTries === 1 || !comesBack) { h.ops.w.calls.push('restartService'); h.ops.w.service = { up: false }; return { ok: false, out: 'slow' } }
      return realRestart()
    }
    const r = await run(h, releaseFiles([rel('9.2.0', { edit: breaking('assistant') })]))
    assert.equal(version(h.launcher), '9.0.0')
    assert.ok(backTries >= 2, 'the old service is tried again')
    assert.equal(h.ops.w.asst?.version, '9.0.0-id', 'the assistant is started on the old version')
    assert.equal(r.result, comesBack ? 'rolled-back' : 'stuck')
  }
})

test('a refused release is said as refused, not as no internet; kept as refused only when it is really ours', async () => {
  // Signed with another key: not ours, so not kept (the real one may still come), but said.
  const h = setup('9.1.0')
  const forged = rel('9.3.0', { privateKey: newKeys().privateKey })
  const r = await runUpdate({ home: h.home, env, ops: h.ops, key: keys.publicKey, fetchImpl: fakeFetch(releaseFiles([forged])), forced: true, waits })
  assert.equal(r.result, 'refused')
  assert.equal(loadUpdate(h.U).notice, SAY.refused('9.3.0'))
  assert.deepEqual(loadUpdate(h.U).refused, [])
  // Signed by the release key but broken inside: kept as refused and not fetched again.
  const broken = rel('9.4.0', { edit: dir => fs.rmSync(path.join(dir, 'server', 'src', 'assistant', 'daemon.js')) })
  saveUpdate(h.U, { lastLook: null, notice: null })
  const r2 = await runUpdate({ home: h.home, env, ops: h.ops, key: keys.publicKey, fetchImpl: fakeFetch(releaseFiles([broken])), forced: true, waits })
  assert.equal(r2.result, 'refused', JSON.stringify(r2))
  assert.deepEqual(loadUpdate(h.U).refused, ['9.4.0'])
  assert.equal(loadUpdate(h.U).notice, SAY.refused('9.4.0'))
  saveUpdate(h.U, { lastLook: null })
  assert.equal((await run(h, releaseFiles([broken]))).result, 'latest')
})

test('a failure that is not the release\'s own (the service did not answer its status) does not use up the day: looked at again an hour later, and it lands', async () => {
  const { look } = await import('../src/update/run.js')
  const h = setup()
  const files = releaseFiles([NEW])
  const realStatus = h.ops.status
  h.ops.status = async () => { throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) }
  const t0 = Date.now()
  const at = ms => look({ U: h.U, ops: h.ops, env, fetchImpl: fakeFetch(files), waits, key: keys.publicKey, now: t0 + ms })
  assert.equal((await at(0)).result, 'no-service')
  let st = loadUpdate(h.U)
  assert.deepEqual(st.refused, [])
  assert.equal(version(h.launcher), '9.0.0')
  assert.equal((await at(10 * 60 * 1000)).result, 'not-due', 'no tight loop')
  h.ops.status = realStatus
  assert.equal((await at(61 * 60 * 1000)).result, 'updated')
  assert.equal(version(h.launcher), '9.1.0')
  st = loadUpdate(h.U)
  assert.equal(st.retryAfter ?? null, null)
  assert.equal((await at(62 * 60 * 1000)).result, 'not-due', 'then once a day again')
})

test('packages that would not install, or a download cut off, are looked at again an hour later too', async () => {
  const { look } = await import('../src/update/run.js')
  const h = setup()
  h.ops.w.npmOffline = true
  const t0 = Date.now()
  const at = ms => look({ U: h.U, ops: h.ops, env, fetchImpl: fakeFetch(releaseFiles([NEW])), waits, key: keys.publicKey, now: t0 + ms })
  assert.equal((await at(0)).result, 'prepare-failed')
  assert.equal((await at(30 * 60 * 1000)).result, 'not-due')
  h.ops.w.npmOffline = false
  assert.equal((await at(61 * 60 * 1000)).result, 'updated')
})

test('the same version failing again and again (a bundle that never matches, packages that never install) falls back to once a day', async () => {
  const { look, QUICK_TRIES, RETRY_MS, DAY_MS } = await import('../src/update/run.js')
  const hour = RETRY_MS + 60 * 1000
  for (const [why, fail, unfail, result] of [
    ['packages', h => { h.ops.w.npmOffline = true }, h => { h.ops.w.npmOffline = false }, 'prepare-failed'],
    ['bundle', () => ({ cutBundle: true }), () => null, 'offline'],
  ]) {
    const h = setup()
    let net = fail(h) || undefined
    const t0 = Date.now()
    const at = ms => look({ U: h.U, ops: h.ops, env, fetchImpl: fakeFetch(releaseFiles([NEW]), net), waits, key: keys.publicKey, now: t0 + ms })
    let t = 0
    for (let i = 1; i <= QUICK_TRIES; i++, t += hour) assert.equal((await at(t)).result, result, `${why}: try ${i} an hour after the last`)
    const lastTry = t - hour
    assert.equal(loadUpdate(h.U).failing.count, QUICK_TRIES)
    assert.equal((await at(lastTry + hour)).result, 'not-due', `${why}: after ${QUICK_TRIES} tries no longer every hour`)
    assert.equal((await at(lastTry + DAY_MS - 60 * 1000)).result, 'not-due', `${why}: not before the day`)
    assert.equal((await at(lastTry + DAY_MS + 60 * 1000)).result, result, `${why}: once a day it is still tried`)
    assert.equal((await at(lastTry + DAY_MS + hour)).result, 'not-due', `${why}: and then not an hour later`)
    assert.deepEqual(loadUpdate(h.U).refused, [], `${why}: never marked as bad`)
    net = unfail(h) || undefined
    assert.equal((await at(lastTry + 2 * DAY_MS + 2 * 60 * 1000)).result, 'updated', `${why}: lands when it works again`)
    assert.equal(loadUpdate(h.U).failing, null)
  }
})
