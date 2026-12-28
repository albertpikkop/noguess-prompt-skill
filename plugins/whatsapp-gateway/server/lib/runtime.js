// Installs the service's packages once per version (into <home>/app/<version>-<hash>) and
// keeps exactly one service running. No dependencies: runs before anything is installed.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { paths as getPaths, ensurePrivateDir } from './paths.js'
import { makeOwnedDir, removeOwned } from './owned.js'

export const SERVER_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const COPY = ['package.json', 'package-lock.json', 'src', 'lib', 'bin']

function listFiles(dir, base = dir) {
  const out = []
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) out.push(...listFiles(p, base))
    else out.push(p)
  }
  return out
}

export function appId(root = SERVER_ROOT) {
  const h = createHash('sha256')
  for (const item of COPY) {
    const p = path.join(root, item)
    if (!fs.existsSync(p)) continue
    const files = fs.statSync(p).isDirectory() ? listFiles(p) : [p]
    for (const f of files) { h.update(path.relative(root, f).split(path.sep).join('/')); h.update(fs.readFileSync(f)) }
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  return `${version}-${h.digest('hex').slice(0, 12)}`
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }

function runNpm(args, cwd, log) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
      cwd, shell: process.platform === 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', d => log(String(d)))
    child.stderr.on('data', d => log(String(d)))
    child.on('error', reject)
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`npm ${args.join(' ')} failed (exit ${code}). Is Node.js 20+ with npm installed? Details in the lines above.`)))
  })
}

async function withLock(lockFile, fn) {
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' }); break } catch (e) {
      if (e.code !== 'EEXIST') throw e
      const age = Date.now() - fs.statSync(lockFile).mtimeMs
      if (age > 10 * 60 * 1000) { fs.rmSync(lockFile, { force: true }); continue }
      if (i > 600) throw new Error('Another install has held the lock for too long.')
      await sleep(1000)
    }
  }
  try { return await fn() } finally { fs.rmSync(lockFile, { force: true }) }
}

// True when the service's packages are installed for this version.
export function appReady() {
  if (process.env.WA_GATEWAY_APP_DIR) return true
  return fs.existsSync(path.join(getPaths().app, appId(), '.ready'))
}

// Returns the folder the service runs from, installing it first when needed.
export async function ensureApp({ log = s => process.stderr.write(s) } = {}) {
  if (process.env.WA_GATEWAY_APP_DIR) return process.env.WA_GATEWAY_APP_DIR
  const P = getPaths()
  ensurePrivateDir(P.app)
  const id = appId()
  const dir = path.join(P.app, id)
  if (fs.existsSync(path.join(dir, '.ready'))) return dir
  return withLock(path.join(P.app, '.install.lock'), async () => {
    if (fs.existsSync(path.join(dir, '.ready'))) return dir
    const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`
    makeOwnedDir(tmp)
    for (const item of COPY) {
      const src = path.join(SERVER_ROOT, item)
      if (fs.existsSync(src)) fs.cpSync(src, path.join(tmp, item), { recursive: true })
    }
    log(`Installing the WhatsApp gateway's packages into ${dir} (first run only, about a minute)...\n`)
    const lock = fs.existsSync(path.join(tmp, 'package-lock.json'))
    try {
      await runNpm(lock ? ['ci', '--omit=dev', '--no-audit', '--no-fund'] : ['install', '--omit=dev', '--no-audit', '--no-fund'], tmp, log)
    } catch (e) { removeOwned(tmp, P.app); throw e }
    fs.writeFileSync(path.join(tmp, '.ready'), new Date().toISOString())
    const prev = removeOwned(dir, P.app)
    if (prev.reason) { removeOwned(tmp, P.app); throw new Error(`Not replacing ${dir}: ${prev.reason}.`) }
    fs.renameSync(tmp, dir)
    // Old versions: remove when nothing runs from them.
    for (const name of fs.readdirSync(P.app)) {
      const p = path.join(P.app, name)
      if (name === id || name.startsWith('.')) continue
      if (currentService()?.app === p) continue
      const r = removeOwned(p, P.app)
      if (r.reason) log(`Kept ${r.reason}\n`)
    }
    log('Packages installed.\n')
    return dir
  })
}

export function currentService() {
  const P = getPaths()
  try { return JSON.parse(fs.readFileSync(P.service, 'utf8')) } catch { return null }
}

export function request(info, method, urlPath, body, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null
    const req = http.request({
      host: '127.0.0.1', port: info.port, path: urlPath, method, timeout: timeoutMs,
      headers: { authorization: `Bearer ${info.token}`, 'content-type': 'application/json', ...(data ? { 'content-length': Buffer.byteLength(data) } : {}) },
    }, res => {
      let out = ''
      res.on('data', c => { out += c })
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(out || '{}') }) } catch { reject(new Error(`Bad reply from the gateway: ${out.slice(0, 200)}`)) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('The gateway did not answer in time.')))
    req.on('error', reject)
    if (data) req.write(data)
    req.end()
  })
}

export async function healthy(info) {
  if (!info?.port || !info?.token) return false
  try { const r = await request(info, 'GET', '/health', null, 3000); return r.status === 200 && r.body.ok } catch { return false }
}

// How to start the service so that it outlives the command that started it and holds none of
// that command's handles. On Windows a child started by Node inherits every inheritable handle
// of its parent, including the output pipe of whatever ran the installer (Codex reads it to the
// end), so a service started directly would keep that pipe open and the caller would wait for
// ever. There it is started through ShellExecute (Start-Process without -NoNewWindow, -Wait or
// redirection), which passes on no handles; paths travel in the environment, and the service
// writes its own startup errors to outLog (WA_GATEWAY_OUT_LOG).
export function serviceLaunch({ platform = process.platform, node = process.execPath, script, outLog, env = process.env }) {
  if (platform === 'win32') {
    const ps = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const cmd = "$ErrorActionPreference = 'Stop'; $p = Start-Process -FilePath $env:WA_GW_NODE -ArgumentList ('\"' + $env:WA_GW_SCRIPT + '\"') -WindowStyle Hidden -PassThru; [Console]::Out.Write($p.Id)"
    return {
      command: ps,
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
      options: { env: { ...env, WA_GW_NODE: node, WA_GW_SCRIPT: script, WA_GATEWAY_OUT_LOG: outLog }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 60000 },
    }
  }
  return { command: node, args: [script], options: { detached: true, windowsHide: true, env: { ...env } } }
}

// What the Windows start (PowerShell's Start-Process) did. A pid on stdout means the service was
// started, whatever came after: never start a second one. No pid: PowerShell's own error goes to
// the owner, and the service is started directly only when PowerShell itself could not run.
// A hang with no pid may still have started it, so the caller waits instead of starting another.
export function judgeWindowsStart(r) {
  const out = String(r.stdout || '').trim()
  if (/^\d+$/.test(out) && Number(out) > 0) return { started: true, pid: Number(out) }
  const code = r.error?.code
  if (code === 'ENOENT' || code === 'EACCES') return { started: false, fallback: true, error: r.error.message }
  if (code === 'ETIMEDOUT') return { started: false, fallback: false, wait: true, error: 'PowerShell did not answer in time' }
  const err = String(r.stderr || '').trim().split(/\r?\n/).slice(0, 6).join('\n')
  return { started: false, fallback: false, error: err || `PowerShell exited ${r.status} without starting the service` }
}

function startDetached({ script, outLog, log }) {
  const plan = serviceLaunch({ script, outLog })
  if (process.platform === 'win32') {
    const j = judgeWindowsStart(spawnSync(plan.command, plan.args, plan.options))
    if (j.started || j.wait) return
    if (!j.fallback) throw new Error(`Windows could not start the gateway service: ${j.error}`)
    log(`PowerShell is not available (${j.error}); starting the service directly.\n`)
  }
  const out = fs.openSync(outLog, 'a', 0o600)
  try {
    const child = spawn(process.execPath, [script], {
      detached: true, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env },
    })
    child.unref()
  } finally { fs.closeSync(out) }
}

function alive(pid) { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

// One start at a time per gateway folder. The lock file holds the holder's pid and time; a lock
// whose holder is gone, that is older than the longest start, or that was left half-written by
// a crash is taken over, so it never stays stuck.
const LOCK_MAX_MS = 90000
export async function withStartLock(home, fn) {
  const file = path.join(home, 'service-start.lock')
  ensurePrivateDir(home)
  for (let i = 0; ; i++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx', mode: 0o600 })
      break
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      let held = null
      let age = 0
      try { age = Date.now() - fs.statSync(file).mtimeMs; held = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
      const stale = held ? (!alive(held.pid) || Date.now() - held.at > LOCK_MAX_MS) : age > 5000
      if (stale) {
        // Only one waiter wins the rename; the others try again.
        try { fs.renameSync(file, `${file}.stale-${process.pid}-${Date.now()}`) } catch {}
        for (const f of fs.readdirSync(home)) if (f.startsWith('service-start.lock.stale-')) fs.rmSync(path.join(home, f), { force: true })
        continue
      }
      if (i > LOCK_MAX_MS / 100) throw new Error('Another start of the gateway service is taking too long.')
      await sleep(100)
    }
  }
  try { return await fn() } finally {
    try { if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) fs.rmSync(file, { force: true }) } catch {}
  }
}

// The reason a service that died while starting wrote to its log, for the error message.
function startFailure(outLog, from = 0) {
  try {
    const lines = fs.readFileSync(outLog).subarray(from).toString('utf8').trim().split(/\r?\n/)
    const i = lines.map(l => /could not start/i.test(l)).lastIndexOf(true)
    return i >= 0 ? lines.slice(i, i + 3).join(' ') : ''
  } catch { return '' }
}

// Make sure one service is running from the current app folder; start it if not.
export async function ensureService({ log = s => process.stderr.write(s) } = {}) {
  const app = await ensureApp({ log })
  const P = getPaths()
  const current = currentService()
  if (await healthy(current) && (!current.app || path.resolve(current.app) === path.resolve(app))) return current
  // Two starts at the same moment (the CLI, an agent, the installer) must give one service.
  return withStartLock(P.home, async () => {
    let info = currentService()
    if (await healthy(info)) {
      if (!info.app || path.resolve(info.app) === path.resolve(app)) return info
      log('A newer gateway version is installed: restarting the service.\n')
      await request(info, 'POST', '/rpc', { method: 'shutdown' }).catch(() => {})
      for (let i = 0; i < 50 && (await healthy(info)); i++) await sleep(200)
    }
    ensurePrivateDir(P.logs)
    const outLog = path.join(P.logs, 'service.out.log')
    const before = fs.existsSync(outLog) ? fs.statSync(outLog).size : 0
    startDetached({ script: path.join(app, 'src', 'service.js'), outLog, log })
    for (let i = 0; i < 150; i++) {
      await sleep(200)
      info = currentService()
      if (info && await healthy(info)) return info
      // It died while starting and said why: stop waiting and pass the reason on.
      if (i % 5 === 4 && fs.existsSync(outLog) && fs.statSync(outLog).size > before) {
        const why = startFailure(outLog, before)
        if (why) throw new Error(`The gateway service did not start: ${why} (log: ${outLog})`)
      }
    }
    throw new Error(`The gateway service did not start. Look at ${outLog} and ${P.log}.`)
  })
}

export async function rpc(method, params = {}, { timeoutMs = 120000, start = true, log } = {}) {
  let info = currentService()
  if (!(await healthy(info))) {
    if (!start) throw new Error('The gateway service is not running.')
    info = await ensureService({ log })
  }
  const r = await request(info, 'POST', '/rpc', { method, params }, timeoutMs)
  if (r.body.error) { const e = new Error(r.body.error); e.code = r.body.code; throw e }
  return r.body.result
}
