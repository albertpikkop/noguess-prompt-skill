#!/usr/bin/env node
// The updater, run as its own background process (started by the assistant, never by hand):
// undo an update a power cut left half done, then, once a day or when the owner asked, look for a
// newer signed release of this repo and install it while nobody is chatting.
//   node run.js [--now]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gatewayHome } from '../../lib/paths.js'
import { markOwned, removeOwned } from '../../lib/owned.js'
import { updatePaths, loadUpdate, saveUpdate, updateLog, takeLock, dropLock, touchLock } from './store.js'
import { shippedKey, verifyEnvelope, acceptable, checkBundle, unpackBundle, versionOfPlugin } from './release.js'
import { sourceConfig, findRelease, safeFetch, envelopeUrl, bundleUrl } from './source.js'
import { maxVersion } from './semver.js'
import { install, rollback } from './apply.js'
import { realOps } from './ops.js'
import { SAY } from './words.js'

export const DAY_MS = 20 * 60 * 60 * 1000 // "once a day", a little early so the hour does not drift
const REQUEST_MS = 15 * 60 * 1000
// A failure that is not the release's own (no internet, the service not answering, packages that
// would not install): looked at again after this long, not a day later. The hourly look of the
// assistant brings it; never a tight loop, and the release is not marked as bad.
export const RETRY_MS = 55 * 60 * 1000
// The same version failing this many times in a row (a bundle that never matches its signature,
// packages that never install) is then looked at once a day again, not every hour without end.
export const QUICK_TRIES = 3
const BUNDLE_MAX = 60 * 1024 * 1024

function installedVersion(U) {
  try { return JSON.parse(fs.readFileSync(path.join(U.launcher, 'package.json'), 'utf8')).version } catch { return null }
}

// A journal whose updater is gone: the computer went off, or the process was killed. Undo it.
// Called with the lock held, so no other updater is working on it.
export async function recover({ U, ops, waits }) {
  const j = loadUpdate(U).journal
  if (!j) return null
  // The install line was run by hand since: what is there now is neither version. Leave it.
  const now = installedVersion(U)
  if (now && now !== j.from && now !== j.to) {
    ops.log('recover-skip', { now, from: j.from, to: j.to })
    saveUpdate(U, { journal: null })
    return null
  }
  ops.log('recover', { phase: j.phase, from: j.from, to: j.to })
  return rollback({ U, ops, waits, reason: 'interrupted', transient: true })
}

async function waitIdle(ops, forced) {
  if (!ops.assistantOn()) return true
  // Asked in the chat: the request itself is being answered; wait for that turn to end.
  for (let i = 0; i < (forced ? 90 : 1); i++) {
    if (!ops.assistantBusy(forced ? 0 : undefined)) return true
    await ops.sleep(2000)
  }
  return false
}

export async function look({ U, ops, env = process.env, fetchImpl, waits, now = Date.now(), forced = false, interruptAt = null, key = shippedKey() }) {
  const st = loadUpdate(U)
  const tell = text => { if (forced) saveUpdate(U, { notice: text }) }
  const looked = () => saveUpdate(U, { lastLook: new Date(now).toISOString(), retryAfter: null })
  // version: the release that failed, counted; none (no internet before any release was found):
  // always an hour later, as nothing is downloaded.
  const later = (version = null) => {
    const count = version ? (st.failing?.version === version ? st.failing.count : 0) + 1 : 0
    const failing = version ? { version, count } : st.failing
    if (version && count >= QUICK_TRIES) return saveUpdate(U, { lastLook: new Date(now).toISOString(), retryAfter: null, failing })
    return saveUpdate(U, { lastLook: null, retryAfter: new Date(now + RETRY_MS).toISOString(), failing })
  }
  if (!forced && !st.auto) return { result: 'off' }
  if (!forced && st.retryAfter && now < Date.parse(st.retryAfter)) return { result: 'not-due' }
  if (!forced && !st.retryAfter && st.lastLook && now - Date.parse(st.lastLook) < DAY_MS) return { result: 'not-due' }
  if (!key) { tell(SAY.noKey); return { result: 'no-key' } }
  const from = installedVersion(U)
  if (!from) return { result: 'no-launcher' }
  const floor = maxVersion(st.floor, from)
  const config = sourceConfig(env)
  let rel
  try { rel = await findRelease({ config, floor, refused: st.refused, fetchImpl }) } catch (e) {
    ops.log('look-failed', { err: e.message })
    later()
    tell(SAY.notNow)
    return { result: 'offline' }
  }
  if (!rel) {
    saveUpdate(U, { failing: null })
    looked()
    tell(SAY.latest(from))
    return { result: 'latest', version: from }
  }
  const service = await ops.serviceInfo()
  if (!service.up || !(await waitIdle(ops, forced))) {
    if (!service.up) later()
    if (forced) tell(SAY.notNow)
    return { result: service.up ? 'busy' : 'no-service' }
  }
  looked()
  const staged = U.staged(rel.version)
  // Set once the bundle matches what the release key signed: a fault after that is in the real
  // release itself, so it is kept as refused. Before it (a bad signature, a tag that does not
  // match, a cut-off download) it may not be our release at all, and the real one may still come.
  let signedContent = false
  try {
    const manifest = acceptable(verifyEnvelope(await safeFetch(envelopeUrl(config, rel), { config, fetchImpl }), key), { floor, refused: st.refused })
    if (manifest.version !== rel.version) throw Object.assign(new Error('the signed version is not the tagged one'), { code: 'REFUSED' })
    const buf = checkBundle(await safeFetch(bundleUrl(config, rel), { config, fetchImpl, maxBytes: BUNDLE_MAX, timeoutMs: 10 * 60 * 1000 }), manifest)
    signedContent = true
    removeOwned(staged, U.dir)
    fs.rmSync(staged, { recursive: true, force: true })
    unpackBundle(buf, staged)
    if (versionOfPlugin(staged) !== manifest.version) throw Object.assign(new Error('the bundle holds another version'), { code: 'REFUSED' })
    markOwned(staged)
    markOwned(path.join(staged, 'server'))
  } catch (e) {
    fs.rmSync(staged, { recursive: true, force: true })
    // No internet, or a download cut off halfway (the bundle then does not match): try later.
    if (e.code !== 'REFUSED' || e.transient) {
      ops.log('download-failed', { version: rel.version, err: e.message })
      later(rel.version)
      tell(SAY.notNow)
      return { result: 'offline', why: e.message }
    }
    if (signedContent) saveUpdate(U, s => ({ refused: [...new Set([...(s.refused || []), rel.version])] }))
    saveUpdate(U, { last: { at: new Date(now).toISOString(), result: 'refused', to: rel.version, why: e.message } })
    ops.log('refused', { version: rel.version, err: e.message, kept: signedContent })
    tell(SAY.refused(rel.version))
    return { result: 'refused', why: e.message }
  }
  const prep = ops.prepareApp(path.join(staged, 'server'))
  if (!prep.ok) {
    fs.rmSync(staged, { recursive: true, force: true })
    ops.log('prepare-failed', { version: rel.version, out: prep.out })
    later(rel.version)
    tell(SAY.notNow)
    return { result: 'prepare-failed' }
  }
  // Downloads and packages can take minutes: the owner may have started chatting meanwhile.
  if (!(await waitIdle(ops, forced))) {
    fs.rmSync(staged, { recursive: true, force: true })
    saveUpdate(U, { lastLook: null })
    return { result: 'busy' }
  }
  let before
  try {
    const s = await ops.status()
    const assistant = ops.assistantOn()
    before = { service: true, assistant, linked: s.linked, state: s.state, sending: s.sending, checks: assistant ? ops.quickCheck() : null }
  } catch (e) {
    fs.rmSync(staged, { recursive: true, force: true })
    ops.log('status-failed', { version: rel.version, err: e.message })
    later(rel.version)
    tell(SAY.notNow)
    return { result: 'no-service', why: e.message }
  }
  return install({ U, staged, from, to: rel.version, before, ops, waits, forced, interruptAt })
}

export async function runUpdate({ home = gatewayHome(), forced = false, recoverOnly = false, env = process.env, ops, fetchImpl, waits, key } = {}) {
  const U = updatePaths(home)
  const log = updateLog(U)
  const o = ops || realOps({ home, log })
  if (!takeLock(U)) return { result: 'already-running' }
  const fresh = setInterval(() => touchLock(U), 60000)
  fresh.unref()
  try {
    const rec = await recover({ U, ops: o, waits })
    if (rec) return rec
    if (recoverOnly) return { result: 'nothing-to-undo' }
    const st = loadUpdate(U)
    const asked = forced || (st.requested && Date.now() - Date.parse(st.requested) < REQUEST_MS)
    if (st.requested) saveUpdate(U, { requested: null })
    return await look({ U, ops: o, env, fetchImpl, waits, forced: !!asked, interruptAt: env.WA_GATEWAY_UPDATE_TEST_CUT || null, key: key === undefined ? shippedKey() : key })
  } catch (e) {
    log('error', { err: e.message })
    return { result: 'error', why: e.message }
  } finally { clearInterval(fresh); dropLock(U) }
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)) } catch { return false } }
if (process.argv[1] && isMain()) {
  process.umask(0o077)
  const r = await runUpdate({ forced: process.argv.includes('--now'), recoverOnly: process.argv.includes('--recover') })
  process.stdout.write(JSON.stringify(r) + '\n')
}
