// Start, stop and find the one background assistant. On Windows it is started the way the gateway
// service is (PowerShell Start-Process, no handles passed on), so a Codex that runs
// "wa-assistant on" through a pipe gets its answer and is not kept waiting.
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { serviceLaunch, judgeWindowsStart, appId, SERVER_ROOT } from '../../lib/runtime.js'
import { assistantPaths, readJson, ensureFolders, loadSettings } from './home.js'

export const DAEMON = path.join(path.dirname(fileURLToPath(import.meta.url)), 'daemon.js')

export function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

// The running assistant writes a heartbeat every few seconds. An older one means the record is
// left from a run that ended (power cut, forced stop): Windows may since have given that process
// number to another program, which must neither count as the assistant nor be stopped.
export const HEARTBEAT_STALE_MS = 60000

export function fresh(r, now = Date.now()) {
  const t = Date.parse(r?.heartbeat || '')
  return Number.isFinite(t) && now - t < HEARTBEAT_STALE_MS
}

// The running assistant's own record (pid, version, heartbeat, status), or null.
// A run.json that cannot be read (cut off by a power cut) counts as absent: the running assistant
// rewrites it within seconds, and a start is never blocked by it.
export function running(P = assistantPaths(), now = Date.now()) {
  let r = null
  try { r = readJson(P.run, null) } catch {}
  return r && alive(r.pid) && fresh(r, now) ? r : null
}

export function codeVersion() { return appId(SERVER_ROOT) }

export const VOICE_SETUP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'voice-setup-run.js')

// Start a Node script in the background so that it holds none of this command's handles.
export function startDetached(script, outLog, { cwd, log = () => {} } = {}) {
  const plan = serviceLaunch({ script, outLog })
  if (process.platform === 'win32') {
    const j = judgeWindowsStart(spawnSync(plan.command, plan.args, plan.options))
    if (j.started || j.wait) return
    log(`Could not start it through PowerShell (${j.error}); starting it directly.\n`)
  }
  const out = fs.openSync(outLog, 'a', 0o600)
  try {
    const child = spawn(process.execPath, [script], { detached: true, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env }, cwd })
    child.unref()
  } finally { fs.closeSync(out) }
}

export function startDaemon(P = assistantPaths(), { log = () => {} } = {}) {
  ensureFolders(P)
  startDetached(DAEMON, P.outLog, { cwd: P.dir, log })
}

export async function stopDaemon(P = assistantPaths()) {
  const r = running(P)
  if (!r) { fs.rmSync(P.run, { force: true }); return false }
  try { process.kill(r.pid) } catch {}
  for (let i = 0; i < 50 && alive(r.pid); i++) await sleep(200)
  fs.rmSync(P.run, { force: true })
  return true
}

// Running from the current code, started if needed. Returns the run record.
export async function ensureRunning(P = assistantPaths(), { log = () => {}, waitMs = 15000 } = {}) {
  let r = running(P)
  if (r && r.version === codeVersion()) return r
  if (r) await stopDaemon(P)
  startDaemon(P, { log })
  for (let i = 0; i < waitMs / 200; i++) {
    await sleep(200)
    r = running(P)
    if (r) return r
  }
  let why = ''
  try { why = fs.readFileSync(P.outLog, 'utf8').trim().split(/\r?\n/).slice(-3).join(' ') } catch {}
  throw new Error(`The assistant did not start.${why ? ` ${why}` : ''} (log: ${P.outLog})`)
}

// For the MCP server and the login start: start it only when the owner switched it on.
export async function ensureIfOn(P = assistantPaths()) {
  if (!fs.existsSync(P.settings) || !loadSettings(P).enabled) return null
  return ensureRunning(P)
}
