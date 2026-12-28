// The learning loop's own files, next to memory.md in the assistant folder:
//   learn/learn.json   what was learned when (for "what did you learn" and "forget that"),
//                      the night it last ran, and whether the owner said "stop learning"
//   learn/checks.json  the owner's corrections, kept as small checks
//   learn/backups/     a copy of memory.md before each change (the newest few)
// Everything stays on this computer.
import fs from 'node:fs'
import path from 'node:path'
import { ensurePrivateDir, writePrivateFile } from '../../lib/paths.js'
import { readJson } from '../assistant/home.js'

export const KEEP_BACKUPS = 10
export const KEEP_HISTORY = 20
export const KEEP_CHECKS = 30

export function learnPaths(P) {
  const dir = path.join(P.dir, 'learn')
  return { dir, state: path.join(dir, 'learn.json'), checks: path.join(dir, 'checks.json'), backups: path.join(dir, 'backups'), work: path.join(dir, 'work') }
}

export function emptyLearnState() {
  return { paused: false, doneNight: null, night: null, lastT: 0, history: [], report: null }
}

// A damaged file (a cut-off write by another program, a hand edit) starts the learning afresh
// rather than stopping the assistant; memory.md itself is not touched.
function readOr(file, fallback) {
  try { return readJson(file, fallback) } catch { return fallback }
}

export function loadLearnState(L) {
  const s = readOr(L.state, null)
  return s && typeof s === 'object' ? { ...emptyLearnState(), ...s } : emptyLearnState()
}

export function saveLearnState(L, s) {
  const out = { ...s, history: (s.history || []).slice(-KEEP_HISTORY) }
  writePrivateFile(L.state, JSON.stringify(out, null, 2) + '\n')
  return out
}

export function loadChecks(L) {
  const c = readOr(L.checks, [])
  return Array.isArray(c) ? c : []
}

export function saveChecks(L, checks) {
  const out = checks.slice(-KEEP_CHECKS)
  writePrivateFile(L.checks, JSON.stringify(out, null, 2) + '\n')
  return out
}

// A file name that works on Windows too (no colons).
export const stamp = t => new Date(t).toISOString().replace(/[:.]/g, '-')

export function backupMemory(L, text, t) {
  ensurePrivateDir(L.backups)
  let file = path.join(L.backups, `memory-${stamp(t)}.md`)
  for (let n = 2; fs.existsSync(file); n++) file = path.join(L.backups, `memory-${stamp(t)}-${n}.md`)
  writePrivateFile(file, text)
  const all = fs.readdirSync(L.backups).filter(f => f.startsWith('memory-')).sort()
  for (const f of all.slice(0, -KEEP_BACKUPS)) fs.rmSync(path.join(L.backups, f), { force: true })
  return file
}
