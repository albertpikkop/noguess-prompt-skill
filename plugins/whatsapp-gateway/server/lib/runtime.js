// Installs the service's packages once per version (into <home>/app/<version>-<hash>) and
// keeps exactly one service running. No dependencies: runs before anything is installed.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { paths as getPaths, ensurePrivateDir } from './paths.js'
import { makeOwnedDir, removeOwned, whyNotOwned } from './owned.js'
import { copyTree } from './copy-tree.js'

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
      if (fs.existsSync(src)) copyTree(src, path.join(tmp, item))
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
    // Old versions: removed when nothing runs from them. Never a reason for this install to fail.
    try { removeOldApps({ app: P.app, keep: [id], skip: p => samePath(currentService()?.app, p), log }) } catch (e) { log(`Old versions not cleaned up: ${e.message}\n`) }
    log('Packages installed.\n')
    return dir
  })
}

// Old app folders, except `keep` (names) and what `skip` says. Each is first moved aside in one
// rename, which Windows refuses while a program has a file in it loaded (better_sqlite3.node):
// such a folder is kept whole and goes another time, never half deleted. A folder moved aside but
// not fully deleted (a virus scan holding a file) is finished on the next run.
export function removeOldApps({ app, keep = [], skip = () => false, log = () => {}, rename = fs.renameSync, rm = fs.rmSync }) {
  const gone = p => { try { rm(p, { recursive: true, force: true, maxRetries: 3 }); return true } catch { return false } }
  for (const name of fs.readdirSync(app)) {
    const p = path.join(app, name)
    if (name.startsWith('.retired-')) { gone(p); continue }
    if (keep.includes(name) || name.startsWith('.') || skip(p)) continue
    const why = whyNotOwned(p, app)
    if (why === 'missing') continue
    if (why) { log(`Kept ${p} ${why}; left untouched\n`); continue }
    const aside = path.join(app, `.retired-${name}-${Date.now()}`)
    try { rename(p, aside) } catch (e) { log(`Kept ${p}: in use (${e.code || e.message}); it goes another time.\n`); continue }
    gone(aside)
  }
}

// One folder, also when one of the two paths goes through a link (/var is /private/var on a Mac;
// a home folder on a linked drive). service.json holds the path the service resolved.
export function samePath(a, b) {
  if (!a || !b) return false
  const real = p => { try { return fs.realpathSync.native(p) } catch { return path.resolve(p) } }
  return real(a) === real(b)
}

export function currentService() {
  const P = getPaths()
  try { return JSON.parse(fs.readFileSync(P.service, 'utf8')) } catch { return null }
}

// Each call opens its own connection and closes it after (agent: false). Node 22 keeps
// connections open by default, and the service closes an idle one after 5 s: a call after this
// process was blocked for longer (npm install, a long voice note) reused a dead connection and got
// "read ECONNRESET".
export function request(info, method, urlPath, body, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null
    const req = http.request({
      host: '127.0.0.1', port: info.port, path: urlPath, method, timeout: timeoutMs, agent: false,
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

// Calls that only read: tried once more when the connection broke before an answer. Never a call
// that sends or changes anything (it may have been done already).
export const READ_METHODS = new Set(['status', 'listChats', 'listGroups', 'groupInfo', 'readMessages', 'searchMessages'])
const BROKEN = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED'])
export async function readRequest(info, method, urlPath, body, timeoutMs) {
  try { return await request(info, method, urlPath, body, timeoutMs) } catch (e) {
    if (!BROKEN.has(e.code) && !/socket hang up/i.test(e.message)) throw e
    return request(info, method, urlPath, body, timeoutMs)
  }
}

export async function healthy(info) {
  if (!info?.port || !info?.token) return false
  try { const r = await readRequest(info, 'GET', '/health', null, 3000); return r.status === 200 && r.body.ok } catch { return false }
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
// started: never start a second one. A timeout may have started it too, so the caller waits for
// it. Any other failure: start it directly, as before, and keep PowerShell's reason for the owner.
export function judgeWindowsStart(r) {
  const out = String(r.stdout || '').trim()
  if (/^\d+$/.test(out) && Number(out) > 0) return { started: true, pid: Number(out) }
  if (r.error?.code === 'ETIMEDOUT') return { started: false, wait: true, error: 'PowerShell did not answer in time' }
  const err = String(r.stderr || '').trim().split(/\r?\n/).slice(0, 6).join('\n')
  return { started: false, fallback: true, error: err || r.error?.message || `PowerShell exited ${r.status} without starting the service` }
}

// Returns { failed }: set when the direct start fails after this returns.
function startDetached({ script, outLog, log }) {
  const plan = serviceLaunch({ script, outLog })
  const state = { failed: '' }
  let psError = ''
  if (process.platform === 'win32') {
    const j = judgeWindowsStart(spawnSync(plan.command, plan.args, plan.options))
    if (j.wait) log(`${j.error}; waiting for the service to answer.\n`)
    if (j.started || j.wait) return state
    psError = j.error
    log(`Could not start the service through PowerShell (${psError}); starting it directly.\n`)
  }
  const out = fs.openSync(outLog, 'a', 0o600)
  try {
    const child = spawn(process.execPath, [script], {
      detached: true, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env },
    })
    child.on('error', e => { state.failed = `${psError ? `${psError}; then ` : ''}${e.message}` })
    child.unref()
    return state
  } catch (e) {
    throw new Error(`The gateway service could not start: ${psError ? `${psError}; then ` : ''}${e.message}`)
  } finally { fs.closeSync(out) }
}

function alive(pid) { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

// The reason a service that died while starting wrote to its log, for the error message.
function startFailure(outLog, from = 0) {
  try {
    const lines = fs.readFileSync(outLog).subarray(from).toString('utf8').trim().split(/\r?\n/)
    const i = lines.map(l => /could not start/i.test(l)).lastIndexOf(true)
    return i >= 0 ? lines.slice(i, i + 3).join(' ') : ''
  } catch { return '' }
}

// Ask a service to shut down and wait until its process has ended: until then it may still
// answer and still be named in service.json, so a start right after would find the dying one.
export async function stopService(info) {
  await request(info, 'POST', '/rpc', { method: 'shutdown' }).catch(() => {})
  for (let i = 0; i < 100 && (await healthy(info)); i++) await sleep(200)
  for (let i = 0; i < 100 && info.pid && alive(info.pid); i++) await sleep(200)
}

// Make sure one service is running from the current app folder; start it if not.
export async function ensureService({ log = s => process.stderr.write(s) } = {}) {
  const app = await ensureApp({ log })
  const P = getPaths()
  let info = currentService()
  if (await healthy(info)) {
    if (!info.app || samePath(info.app, app)) return info
    log('A newer gateway version is installed: restarting the service.\n')
    await request(info, 'POST', '/rpc', { method: 'shutdown' }).catch(() => {})
    for (let i = 0; i < 50 && (await healthy(info)); i++) await sleep(200)
  }
  ensurePrivateDir(P.logs)
  const outLog = path.join(P.logs, 'service.out.log')
  const before = fs.existsSync(outLog) ? fs.statSync(outLog).size : 0
  const started = startDetached({ script: path.join(app, 'src', 'service.js'), outLog, log })
  for (let i = 0; i < 150; i++) {
    await sleep(200)
    if (started.failed) throw new Error(`The gateway service could not start: ${started.failed}`)
    info = currentService()
    if (info && await healthy(info)) return info
    // It died while starting and said why: stop waiting and pass the reason on.
    if (i % 5 === 4 && fs.existsSync(outLog) && fs.statSync(outLog).size > before) {
      const why = startFailure(outLog, before)
      if (why) throw new Error(`The gateway service did not start: ${why} (log: ${outLog})`)
    }
  }
  throw new Error(`The gateway service did not start. Look at ${outLog} and ${P.log}.`)
}

export async function rpc(method, params = {}, { timeoutMs = 120000, start = true, log } = {}) {
  let info = currentService()
  if (!(await healthy(info))) {
    if (!start) throw new Error('The gateway service is not running.')
    info = await ensureService({ log })
  }
  const r = await (READ_METHODS.has(method) ? readRequest : request)(info, 'POST', '/rpc', { method, params }, timeoutMs)
  if (r.body.error) { const e = new Error(r.body.error); e.code = r.body.code; throw e }
  return r.body.result
}
