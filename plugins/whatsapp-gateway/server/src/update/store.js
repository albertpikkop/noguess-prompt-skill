// The updater's own files, all in <gateway folder>/.update (a dot folder: never taken for an
// agent the owner built). state.json holds the replay floor, the owner's on/off choice, and the
// journal of an update under way, so a power cut at any step is undone at the next start.
import fs from 'node:fs'
import path from 'node:path'
import { gatewayHome, ensurePrivateDir, writePrivateFile } from '../../lib/paths.js'

export function updatePaths(home = gatewayHome()) {
  const dir = path.join(home, '.update')
  return {
    home,
    dir,
    state: path.join(dir, 'state.json'),
    lock: path.join(dir, 'run.lock'),
    log: path.join(dir, 'update.log'),
    outLog: path.join(dir, 'update.out.log'),
    staged: v => path.join(dir, `staged-${v}`),
    prev: path.join(dir, 'launcher.prev'),
    bad: path.join(dir, 'launcher.bad'),
    prevSkill: path.join(dir, 'skill.prev'),
    launcher: path.join(home, 'launcher'),
  }
}

export const EMPTY = Object.freeze({ auto: true, told: false, lastLook: null, retryAfter: null, failing: null, floor: null, refused: [], interrupted: {}, journal: null, notice: null, requested: null, last: null })

// A file a power cut damaged: the copy from the save before is used.
export function loadUpdate(U) {
  for (const f of [U.state, `${U.state}.bak`]) {
    try {
      const s = JSON.parse(fs.readFileSync(f, 'utf8'))
      if (s && typeof s === 'object') return { ...EMPTY, ...s }
    } catch {}
  }
  return { ...EMPTY }
}

// Returns the new state with `change` applied and saved (a function gets the current state).
// The assistant (a line said, "stop updates") and the updater write this file from two processes:
// each read-and-write holds state.lock, so neither ever writes over the other's change (the
// journal above all). A lock left by a process that died is taken over after two seconds.
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

// Windows refuses to open (EPERM, EACCES) a file another process is deleting at that moment: the
// lock is just being let go, so that is waited out like a held lock.
const BUSY = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY'])
const dropStateLock = lock => { try { fs.rmSync(lock, { force: true }) } catch {} }

function withStateLock(U, fn) {
  ensurePrivateDir(U.dir)
  const lock = `${U.state}.lock`
  const until = Date.now() + 8000
  for (;;) {
    try { fs.closeSync(fs.openSync(lock, 'wx', 0o600)); break } catch (e) {
      if (!BUSY.has(e.code)) throw e
      // 8 s at most, whatever the reason: a lock that cannot be taken is said, never waited on forever.
      if (Date.now() > until) throw new Error(`${path.basename(lock)} could not be taken (${e.code}); nothing was changed`)
      let age = 0
      try { age = Date.now() - fs.statSync(lock).mtimeMs } catch { pause(5); continue }
      if (age > 2000) dropStateLock(lock)
      pause(5)
    }
  }
  try { return fn() } finally { dropStateLock(lock) }
}

export function saveUpdate(U, change) {
  return withStateLock(U, () => {
    const cur = loadUpdate(U)
    const next = { ...cur, ...(typeof change === 'function' ? change(cur) : change) }
    writePrivateFile(`${U.state}.bak`, JSON.stringify(cur, null, 2) + '\n')
    writePrivateFile(U.state, JSON.stringify(next, null, 2) + '\n')
    return next
  })
}

// One line per event: versions, steps and errors, never message text.
export function updateLog(U) {
  return (event, fields = {}) => {
    try {
      ensurePrivateDir(U.dir)
      fs.appendFileSync(U.log, JSON.stringify({ t: new Date().toISOString(), event, ...fields }) + '\n', { mode: 0o600 })
    } catch {}
  }
}

export function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

// One updater at a time. The holder touches the lock every minute; a lock whose process is gone,
// or untouched for six hours (a number Windows gave to another program), is taken over.
export function takeLock(U, pid = process.pid) {
  ensurePrivateDir(U.dir)
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(U.lock, String(pid), { flag: 'wx', mode: 0o600 }); return true } catch (e) {
      if (e.code !== 'EEXIST') throw e
      let holder = 0, age = 0
      try { holder = Number(fs.readFileSync(U.lock, 'utf8')); age = Date.now() - fs.statSync(U.lock).mtimeMs } catch {}
      if (alive(holder) && age < 6 * 60 * 60 * 1000) return false
      fs.rmSync(U.lock, { force: true })
    }
  }
  return false
}

export function touchLock(U) { try { const t = new Date(); fs.utimesSync(U.lock, t, t) } catch {} }

export function dropLock(U, pid = process.pid) {
  try { if (Number(fs.readFileSync(U.lock, 'utf8')) === pid) fs.rmSync(U.lock, { force: true }) } catch {}
}
