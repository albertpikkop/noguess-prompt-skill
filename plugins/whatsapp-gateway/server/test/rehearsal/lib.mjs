// Helpers for the rehearsal: the student's computer (a throwaway home folder), the commands Codex
// runs, the fake phone, and waiting for answers. Nothing here touches the real home folder.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'

export const WIN = process.platform === 'win32'
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const WORKING = 'Working on it ⏳'

export async function waitFor(fn, { timeoutMs = 30000, everyMs = 250 } = {}) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) return null
    await sleep(everyMs)
  }
}

// The environment of the student's computer: every home path points into the throwaway folder.
export function studentEnv(home, extra = {}) {
  const env = { ...process.env, ...extra }
  for (const k of ['WA_GATEWAY_APP_DIR', 'WA_GATEWAY_OUT_LOG']) if (!(k in extra)) delete env[k]
  // No ffmpeg on the student's computer: every PATH folder that holds it is left out, except
  // node's own folder (the student has node; on a Mac both can sit in one folder).
  const key = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH'
  const sep = WIN ? ';' : ':'
  env[key] = String(env[key] || '').split(sep).filter(d => d && (path.resolve(d) === path.dirname(process.execPath) || !['ffmpeg', 'ffmpeg.exe'].some(f => fs.existsSync(path.join(d, f))))).join(sep)
  env.REHEARSAL_FFMPEG_ON_PATH = String(['ffmpeg', 'ffmpeg.exe'].some(f => env[key].split(sep).some(d => fs.existsSync(path.join(d, f)))))
  Object.assign(env, {
    HOME: home, USERPROFILE: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    WA_GATEWAY_HOME: path.join(home, '.whatsapp-gateway'), CODEX_HOME: path.join(home, '.codex'),
  })
  return env
}

// A command as Codex runs it on Windows: Windows PowerShell, output read through a pipe.
export function runCommand(file, args, env, { timeoutMs = 300000 } = {}) {
  const t = Date.now()
  let r
  if (WIN && /\.(cmd|ps1)$/i.test(file)) {
    const q = s => `'${String(s).replace(/'/g, "''")}'`
    const line = `& ${q(file)} ${args.map(q).join(' ')}; exit $LASTEXITCODE`
    r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', line], { env, encoding: 'utf8', timeout: timeoutMs, windowsHide: true })
  } else {
    r = spawnSync(file, args, { env, encoding: 'utf8', timeout: timeoutMs })
  }
  const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n(${r.error.message})` : ''}`
  return { code: r.status, out, secs: (Date.now() - t) / 1000 }
}

export function runPowerShell(line, env, { timeoutMs = 300000 } = {}) {
  const t = Date.now()
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', line], { env, encoding: 'utf8', timeout: timeoutMs, windowsHide: true })
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n(${r.error.message})` : ''}`, secs: (Date.now() - t) / 1000 }
}

export function startBackground(file, args, env, logFile) {
  const fd = fs.openSync(logFile, 'a')
  const child = spawn(file, args, { env, detached: true, stdio: ['ignore', fd, fd], windowsHide: true })
  child.unref()
  fs.closeSync(fd)
  return child.pid
}

export function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

export function killHard(pid) {
  if (!pid) return
  if (WIN) spawnSync('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { windowsHide: true })
  else { try { process.kill(pid, 'SIGKILL') } catch {} }
}

// Processes whose command line names this folder (how an agent built by hand shows up).
// PowerShell writes its output in the console's code page unless told otherwise: UTF-8 here, so a
// command line under a Hindi user name is matched as written.
export function processesNaming(dir) {
  if (WIN) {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', windowsHide: true, timeout: 60000 })
    let rows = []
    try { rows = [].concat(JSON.parse(r.stdout || '[]')) } catch {}
    return rows.filter(p => String(p.CommandLine || '').toLowerCase().includes(dir.toLowerCase()) && !/Get-CimInstance/.test(p.CommandLine)).map(p => p.ProcessId)
  }
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
  return String(r.stdout).split('\n').filter(l => l.includes(dir) && !l.includes(' ps ')).map(l => Number(l.trim().split(/\s+/)[0]))
}

// What a folder holds, file by file (hash), leaving out the files named in `skip`.
export function folderHash(dir, skip = new Set()) {
  const out = {}
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (skip.has(e.name)) continue
      if (e.isDirectory()) walk(p)
      else out[path.relative(dir, p).split(path.sep).join('/')] = createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16)
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return out
}

export const sameMap = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())

// The fake phone and the fake sheets, through the fake service's control port.
export function control(port) {
  const call = (method, p, body) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null
    const req = http.request({ host: '127.0.0.1', port, path: p, method, timeout: 15000, headers: data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {} }, res => {
      let s = ''
      res.on('data', c => { s += c })
      res.on('end', () => { try { resolve(JSON.parse(s)) } catch (e) { reject(e) } })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('control timeout')))
    req.end(data)
  })
  return {
    say: m => call('POST', '/say', m),
    sent: since => call('GET', `/sent?since=${since}`),
    net: online => call('POST', '/net', { online }),
    state: () => call('GET', '/state').catch(() => null),
    rows: () => call('GET', '/rows'),
    quit: () => call('GET', '/quit').catch(() => null),
    scriptUrl: id => `http://127.0.0.1:${port}/macros/s/${id}/exec`,
  }
}

// Which files differ between two folder hashes, in one short line.
export function mapDiff(a, b) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
  const only = (x, y) => keys.filter(k => k in x && !(k in y))
  const changed = keys.filter(k => k in a && k in b && a[k] !== b[k])
  return `extra ${JSON.stringify(only(a, b))}, missing ${JSON.stringify(only(b, a))}, changed ${JSON.stringify(changed)}`
}

// The processes whose command line names `dir`, with that command line (for a failure report).
export function commandsNaming(dir) {
  if (WIN) {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', windowsHide: true, timeout: 60000 })
    let rows = []
    try { rows = [].concat(JSON.parse(r.stdout || '[]')) } catch {}
    return rows.filter(p => String(p.CommandLine || '').toLowerCase().includes(dir.toLowerCase()) && !/Get-CimInstance/.test(p.CommandLine)).map(p => `${p.ProcessId} ${p.CommandLine}`)
  }
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
  return String(r.stdout).split('\n').filter(l => l.includes(dir) && !l.includes(' ps ')).map(l => l.trim())
}
