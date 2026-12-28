// Installing a verified, unpacked release and going back by itself when it does not work.
// Order: journal first, assistant stopped, launcher folder swapped by two renames (the old one is
// kept), skill copied, service restarted and checked (version, link, sending unchanged), then the
// assistant started and checked. Any failed check, or a power cut seen at the next start: the old
// folder goes back and the old service and assistant are started again.
import fs from 'node:fs'
import path from 'node:path'
import { markOwned, removeOwned } from '../../lib/owned.js'
import { codexHome } from '../../lib/install.js'
import { loadUpdate, saveUpdate } from './store.js'
import { maxVersion } from './semver.js'
import { SAY } from './words.js'
import { copyTree } from '../../lib/copy-tree.js'

// A release that fails twice for reasons that may not be its own (power cut, no connection) is skipped.
const TRIES_BEFORE_REFUSING = 2

export const skillDir = () => path.join(codexHome(), 'skills', 'whatsapp-gateway')

// Windows can hold a folder for a moment (a virus scan); try a rename again for up to thirty seconds.
async function rename(from, to, sleep, mv = fs.renameSync) {
  for (let i = 0; ; i++) {
    try { return mv(from, to) } catch (e) {
      if (i >= 150 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e
      await sleep(200)
    }
  }
}

function drop(dir, root) {
  const r = removeOwned(dir, root)
  if (r.reason) throw new Error(r.reason)
}

function copySkill(from, to) {
  if (!fs.existsSync(path.join(from, 'SKILL.md'))) return false
  fs.mkdirSync(path.dirname(to), { recursive: true })
  const old = removeOwned(to, path.dirname(to))
  if (old.reason) return false // a folder the owner made: left alone, as the installer does
  copyTree(from, to)
  markOwned(to)
  return true
}

async function until(ops, ms, fn) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => null)
    if (v || Date.now() >= end) return v
    await ops.sleep(1000)
  }
}

// The service and the link after a swap, against how they were before.
// Returns null when fine, else { why, transient } (transient: not the release's fault).
export async function checkService({ ops, before, version, waits = {} }) {
  if (!before.service) return null
  const info = await until(ops, waits.serviceMs ?? 90000, async () => { const s = await ops.serviceInfo(); return s.up && s.version === version ? s : null })
  if (!info) return { why: `the service did not come back on version ${version}` }
  const st = await until(ops, 15000, () => ops.status())
  if (!st) return { why: 'the service does not answer status' }
  if (st.sending !== before.sending) return { why: 'the sending switch changed' }
  if (before.linked && !st.linked) return { why: 'WhatsApp is no longer linked' }
  if (before.state === 'open') {
    const open = await until(ops, waits.linkMs ?? 120000, async () => ((await ops.status()).state === 'open' ? true : null))
    if (!open) return { why: 'WhatsApp did not connect again', transient: true }
  }
  return null
}

// The assistant runs the new code and keeps its heartbeat for a while.
export async function checkAssistant({ ops, waits = {} }) {
  const want = ops.launcherVersion()
  const r = await until(ops, waits.assistantMs ?? 45000, async () => { const x = ops.assistantRunning(); return x && x.version === want ? x : null })
  if (!r) return { why: 'the assistant did not start on the new version' }
  await ops.sleep(waits.settleMs ?? 12000)
  const again = ops.assistantRunning()
  if (!again || again.pid !== r.pid || again.heartbeat === r.heartbeat) return { why: 'the assistant stopped after it started' }
  return null
}

export async function install({ U, staged, from, to, before, ops, waits, forced = false, interruptAt = null }) {
  const cut = phase => { if (interruptAt === phase) { ops.log('test-interrupt', { phase }); process.exit(99) } }
  // Left over from an earlier run with no journal: not needed by anything.
  drop(U.prev, U.dir)
  drop(U.bad, U.dir)
  saveUpdate(U, { journal: { phase: 'swapping', from, to, pid: process.pid, at: new Date().toISOString(), before, forced } })
  let bad
  try {
    if (before.assistant) await ops.stopAssistant()
    fs.rmSync(U.prevSkill, { recursive: true, force: true })
    if (fs.existsSync(path.join(skillDir(), 'SKILL.md'))) copyTree(skillDir(), U.prevSkill)
    await rename(U.launcher, U.prev, ops.sleep, ops.renameSync)
    cut('between-renames')
    await rename(path.join(staged, 'server'), U.launcher, ops.sleep, ops.renameSync)
    markOwned(U.launcher)
    saveUpdate(U, s => ({ journal: { ...s.journal, phase: 'swapped' } }))
    copySkill(path.join(staged, 'skills', 'whatsapp-gateway'), skillDir())
    cut('swapped')
    if (before.service) {
      const r = ops.restartService()
      if (!r.ok) ops.log('service-restart', { ok: false, out: r.out })
    }
    saveUpdate(U, s => ({ journal: { ...s.journal, phase: 'checking' } }))
    cut('checking')
    bad = await checkService({ ops, before, version: to, waits })
    if (!bad && before.assistant) {
      const r = ops.startAssistant()
      if (!r.ok) ops.log('assistant-start', { ok: false, out: r.out })
      bad = await checkAssistant({ ops, waits })
    }
    // The new version must pass at least every part of "check yourself" the old one passed.
    if (!bad && before.assistant && Number.isInteger(before.checks)) {
      const after = ops.quickCheck()
      if (after < before.checks) bad = { why: `"check yourself" passes ${after} parts, the old version ${before.checks}` }
    }
  } catch (e) {
    // A rename or copy that failed (a folder held open on Windows): back, and try again later.
    bad = { why: `a step failed: ${e.message}`, transient: true }
  }
  if (bad) {
    ops.log('check-failed', { to, why: bad.why })
    return rollback({ U, ops, waits, reason: bad.why, transient: !!bad.transient })
  }
  const ended = before.service ? ops.endExtraServices() : []
  if (ended.length) ops.log('extra-services-ended', { pids: ended })
  // Done first, then the clean-up: a cut while the old folder is being deleted changes nothing.
  saveUpdate(U, s => ({ journal: null, failing: null, floor: maxVersion(s.floor, to), notice: before.assistant ? SAY.updated(to) : null, last: { at: new Date().toISOString(), result: 'updated', from, to } }))
  ops.log('updated', { from, to })
  try { drop(U.prev, U.dir) } catch (e) { ops.log('cleanup', { err: e.message }) }
  fs.rmSync(U.prevSkill, { recursive: true, force: true })
  fs.rmSync(staged, { recursive: true, force: true })
  return { result: 'updated', from, to }
}

// Back to the version in the journal. Safe to run again after another cut.
export async function rollback({ U, ops, waits, reason, transient }) {
  const st = loadUpdate(U)
  const j = st.journal
  if (!j) return { result: 'nothing-to-undo' }
  const { from, to } = j
  // A journal without its record of before: go back with the service and the assistant both on.
  const before = j.before || { service: true, assistant: true, linked: false, state: null, sending: false }
  if (before.assistant) await ops.stopAssistant()
  if (fs.existsSync(U.prev)) {
    try {
      if (fs.existsSync(U.launcher)) { drop(U.bad, U.dir); await rename(U.launcher, U.bad, ops.sleep, ops.renameSync) }
      try { await rename(U.prev, U.launcher, ops.sleep, ops.renameSync) } catch (e) {
        // Never no launcher at all: the new one goes back in its place until the next try.
        if (!fs.existsSync(U.launcher) && fs.existsSync(U.bad)) await rename(U.bad, U.launcher, ops.sleep, ops.renameSync)
        throw e
      }
      if (fs.existsSync(path.join(U.prevSkill, 'SKILL.md'))) copySkill(U.prevSkill, skillDir())
    } catch (e) {
      // The journal stays: the next start tries again. The assistant is started on what is there.
      ops.log('rollback-retry', { err: e.message })
      if (before.assistant && fs.existsSync(U.launcher)) ops.startAssistant()
      return { result: 'rollback-pending', from, to, why: e.message }
    }
  }
  const svc = before.service ? await ops.serviceInfo().catch(() => ({ up: false })) : null
  if (before.service && !(svc.up && svc.version === from)) {
    const r = ops.restartService()
    if (!r.ok) ops.log('service-restart', { ok: false, out: r.out, back: true })
  }
  let stuck = before.service ? await checkService({ ops, before: { ...before, state: null }, version: from, waits }) : null
  // The old service slow to come back: restarted once more and waited for again.
  if (stuck && before.service) {
    ops.log('service-slow', { why: stuck.why })
    const r = ops.restartService()
    if (!r.ok) ops.log('service-restart', { ok: false, out: r.out, back: true, again: true })
    stuck = await checkService({ ops, before: { ...before, state: null }, version: from, waits })
  }
  // The assistant is started in any case: it waits for the service by itself and answers as soon
  // as it is there; left stopped, nobody would answer at all.
  if (before.assistant) {
    ops.startAssistant()
    const a = await checkAssistant({ ops, waits })
    stuck = stuck || a
  }
  for (const d of [U.bad]) { try { drop(d, U.dir) } catch {} }
  fs.rmSync(U.prevSkill, { recursive: true, force: true })
  fs.rmSync(U.staged(to), { recursive: true, force: true })
  const tries = (st.interrupted?.[to] || 0) + (transient ? 1 : 0)
  const refuse = !transient || tries >= TRIES_BEFORE_REFUSING
  const notice = stuck ? SAY.stuck : j.forced ? SAY.wentBack(to, from) : null
  saveUpdate(U, s => ({
    journal: null,
    refused: refuse ? [...new Set([...(s.refused || []), to])] : s.refused,
    interrupted: { ...s.interrupted, [to]: tries },
    notice: notice || s.notice,
    last: { at: new Date().toISOString(), result: stuck ? 'stuck' : 'rolled-back', from, to, why: reason },
  }))
  ops.log(stuck ? 'rollback-stuck' : 'rolled-back', { from, to, why: reason, stuck: stuck?.why || null, refused: refuse })
  return { result: stuck ? 'stuck' : 'rolled-back', from, to, why: reason }
}
