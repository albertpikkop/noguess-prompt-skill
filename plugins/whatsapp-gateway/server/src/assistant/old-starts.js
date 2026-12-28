// How an assistant the owner's Codex built by hand starts by itself: a file in the Startup folder
// (Windows), a LaunchAgent (Mac), an autostart entry (Linux), or a Windows scheduled task, that
// names its folder. The move switches these off (else the old one comes back after a restart and
// two assistants answer) and the way back switches them on again. No administrator rights: only
// the owner's own entries are touched.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { autostartFile } from './autostart.js'

// Built with this computer's own path rules (these folders are read and written here).
function startFolder({ platform, env, home }) {
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
  if (platform === 'darwin') return path.join(home, 'Library', 'LaunchAgents')
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart')
}

// Does this file name the folder? Shortcuts (.lnk) keep paths in UTF-16, scripts in UTF-8.
function names(file, dir, platform) {
  let b
  try { b = fs.readFileSync(file) } catch { return false }
  const want = platform === 'win32' ? dir.toLowerCase() : dir
  for (const text of [b.toString('utf8'), b.toString('utf16le')]) {
    if ((platform === 'win32' ? text.toLowerCase() : text).includes(want)) return true
  }
  return false
}

const PS_TASKS = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $ErrorActionPreference="SilentlyContinue"; Get-ScheduledTask | ForEach-Object { [pscustomobject]@{ name = $_.TaskName; path = $_.TaskPath; state = [string]$_.State; line = (($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments) $($_.WorkingDirectory)" }) -join " ") } } | ConvertTo-Json -Compress'

export function findOldStarts(dir, { platform = process.platform, env = process.env, home = os.homedir(), run = spawnSync } = {}) {
  const out = []
  const folder = startFolder({ platform, env, home })
  const ours = autostartFile({ platform, env, home })
  for (const f of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    const file = path.join(folder, f)
    if (file === ours || /whatsapp-gateway\.assistant|WhatsApp assistant\.cmd/i.test(f)) continue
    if (fs.statSync(file).isFile() && names(file, dir, platform)) out.push({ kind: 'file', file })
  }
  if (platform === 'win32') {
    const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_TASKS], { encoding: 'utf8', windowsHide: true, timeout: 60000 })
    let tasks = []
    try { tasks = [].concat(JSON.parse(r.stdout || '[]') || []) } catch {}
    for (const t of tasks) if (t && String(t.line || '').toLowerCase().includes(dir.toLowerCase()) && t.state !== 'Disabled') out.push({ kind: 'task', name: t.name, taskPath: t.path })
  }
  return out
}

function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  try { fs.renameSync(from, to) } catch { fs.copyFileSync(from, to); fs.rmSync(from, { force: true }) }
}

const uid = () => (typeof process.getuid === 'function' ? process.getuid() : 0)
const ps = (run, command, extra) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true, timeout: 60000, env: { ...process.env, ...extra } })

// Switch them off; returns what was done, for the way back. What could not be switched off goes
// into `failed` (with the reason), so the move can stop and say so.
export function switchOffStarts(starts, keepDir, { platform = process.platform, run = spawnSync, failed = [] } = {}) {
  const done = []
  for (const s of starts) {
    if (s.kind === 'file') {
      if (platform === 'darwin') run('launchctl', ['bootout', `gui/${uid()}`, s.file], { timeout: 30000 })
      const kept = path.join(keepDir, 'old-starts', path.basename(s.file))
      move(s.file, kept)
      done.push({ ...s, kept })
    } else if (s.kind === 'task') {
      const r = ps(run, 'Disable-ScheduledTask -TaskName $env:WA_TASK -TaskPath $env:WA_TASK_PATH | Out-Null', { WA_TASK: s.name, WA_TASK_PATH: s.taskPath || '\\' })
      if (r.status === 0) done.push(s)
      else failed.push({ ...s, why: String(r.stderr || r.stdout || `exit ${r.status}`).trim().split(/\r?\n/)[0] })
    }
  }
  return done
}

export function restoreStarts(done, { platform = process.platform, run = spawnSync } = {}) {
  const back = []
  for (const s of done || []) {
    if (s.kind === 'file' && fs.existsSync(s.kept)) {
      move(s.kept, s.file)
      if (platform === 'darwin') run('launchctl', ['bootstrap', `gui/${uid()}`, s.file], { timeout: 30000 })
      back.push(s.file)
    } else if (s.kind === 'task') {
      const r = ps(run, 'Enable-ScheduledTask -TaskName $env:WA_TASK -TaskPath $env:WA_TASK_PATH | Out-Null', { WA_TASK: s.name, WA_TASK_PATH: s.taskPath || '\\' })
      if (r.status === 0) back.push(`task ${s.name}`)
    }
  }
  return back
}
