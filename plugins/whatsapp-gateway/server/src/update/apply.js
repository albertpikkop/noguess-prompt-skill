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

const INTERRUPTS_BEFORE_REFUSING = 2

export const skillDir = () => path.join(codexHome(), 'skills', 'whatsapp-gateway')

// Windows can hold a folder for a moment (a virus scan); try a rename again for up to ten seconds.
async function rename(from, to, sleep) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to) } catch (e) {
      if (i >= 50 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e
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
  fs.cpSync(from, to, { recursive: true })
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
  drop(U.prev, U.dir)
  drop(U.bad, U.dir)
  saveUpdate(U, { journal: { phase: 'swapping', from, to, pid: process.pid, at: new Date().toISOString(), before, forced } })
  if (before.assistant) await ops.stopAssistant()
  fs.rmSync(U.prevSkill, { recursive: true, force: true })
  if (fs.existsSync(path.join(skillDir(), 'SKILL.md'))) fs.cpSync(skillDir(), U.prevSkill, { recursive: true })
  await rename(U.launcher, U.prev, ops.sleep)
  cut('between-renames')
  await rename(path.join(staged, 'server'), U.launcher, ops.sleep)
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
  let bad = await checkService({ ops, before, version: to, waits })
  if (!bad && before.assistant) {
    const r = ops.startAssistant()
    if (!r.ok) ops.log('assistant-start', { ok: false, out: r.out })
    bad = await checkAssistant({ ops, waits })
  }
  if (bad) {
    ops.log('check-failed', { to, why: bad.why })
    return rollback({ U, ops, waits, reason: bad.why, transient: !!bad.transient })
  }
  const ended = before.service ? ops.endExtraServices() : []
  if (ended.length) ops.log('extra-services-ended', { pids: ended })
  drop(U.prev, U.dir)
  fs.rmSync(U.prevSkill, { recursive: true, force: true })
  fs.rmSync(staged, { recursive: true, force: true })
  saveUpdate(U, s => ({ journal: null, floor: maxVersion(s.floor, to), notice: before.assistant ? SAY.updated(to) : null, last: { at: new Date().toISOString(), result: 'updated', from, to } }))
  ops.log('updated', { from, to })
  return { result: 'updated', from, to }
}

// Back to the version in the journal. Safe to run again after another cut.
export async function rollback({ U, ops, waits, reason, transient }) {
  const st = loadUpdate(U)
  const j = st.journal
  if (!j) return { result: 'nothing-to-undo' }
  const { before, from, to } = j
  if (before.assistant) await ops.stopAssistant()
  if (fs.existsSync(U.prev)) {
    if (fs.existsSync(U.launcher)) { drop(U.bad, U.dir); await rename(U.launcher, U.bad, ops.sleep) }
    await rename(U.prev, U.launcher, ops.sleep)
    if (fs.existsSync(path.join(U.prevSkill, 'SKILL.md'))) copySkill(U.prevSkill, skillDir())
  }
  const svc = before.service ? await ops.serviceInfo().catch(() => ({ up: false })) : null
  if (before.service && !(svc.up && svc.version === from)) {
    const r = ops.restartService()
    if (!r.ok) ops.log('service-restart', { ok: false, out: r.out, back: true })
  }
  let stuck = before.service ? await checkService({ ops, before: { ...before, state: null }, version: from, waits }) : null
  if (!stuck && before.assistant) {
    ops.startAssistant()
    stuck = await checkAssistant({ ops, waits })
  }
  for (const d of [U.bad]) { try { drop(d, U.dir) } catch {} }
  fs.rmSync(U.prevSkill, { recursive: true, force: true })
  fs.rmSync(U.staged(to), { recursive: true, force: true })
  const tries = (st.interrupted?.[to] || 0) + (reason === 'interrupted' ? 1 : 0)
  const refuse = !transient || tries >= INTERRUPTS_BEFORE_REFUSING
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
