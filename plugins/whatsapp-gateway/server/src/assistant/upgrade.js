// Moving a student from an assistant their own Codex built inside ~/.whatsapp-gateway/<name> to
// this one: copy that folder first, carry over its name, sheets and rules, show the owner, stop
// the old one only after the owner's yes so only one answers, and keep a way back.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { writePrivateFile, ensurePrivateDir } from '../../lib/paths.js'
import { readJson } from './home.js'
import { redact } from './redact.js'
import { findOldStarts, switchOffStarts, restoreStarts } from './old-starts.js'

// The gateway's own folders; anything else with files in it may be the owner's own agent.
export const GATEWAY_FOLDERS = new Set(['app', 'auth', 'bin', 'launcher', 'logs', 'media', 'src', 'tmp', 'assistant'])
const TEXT = new Set(['.json', '.md', '.txt', '.js', '.mjs', '.cjs', '.py', '.yaml', '.yml', '.toml', '.ini', '.ts'])
const SECRET = /(^\.env|secret|token|credential|auth|key)/i
const SHEET = /https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})[^\s"'<>)]*/g
const NAME_KEYS = /"(?:assistantName|assistant_name|botName|bot_name|agentName|agent_name|name)"\s*:\s*"([^"]{2,40})"/
const TAB_KEYS = /"(?:tab|tabName|tab_name|sheetName|sheet_name|worksheet)"\s*:\s*"([^"]{1,60})"/g

export function backupRoot(home = os.homedir()) { return path.join(home, '.whatsapp-gateway-backups') }

export function findOwnAgents(gatewayHome) {
  let names = []
  try { names = fs.readdirSync(gatewayHome, { withFileTypes: true }) } catch { return [] }
  return names
    .filter(d => d.isDirectory() && !d.name.startsWith('.') && !GATEWAY_FOLDERS.has(d.name) && !/^auth\./.test(d.name) && !/\.tmp-/.test(d.name))
    .map(d => ({ name: d.name, dir: path.join(gatewayHome, d.name) }))
    .filter(a => { try { return fs.readdirSync(a.dir).length > 0 } catch { return false } })
}

function textFiles(dir, out = [], depth = 0) {
  if (depth > 4 || out.length > 300) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink() || e.name === 'node_modules' || e.name.startsWith('.git')) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) textFiles(p, out, depth + 1)
    else if (TEXT.has(path.extname(e.name).toLowerCase()) && !SECRET.test(e.name) && fs.statSync(p).size < 512 * 1024) out.push(p)
  }
  return out
}

// What the old assistant knew: its name, the sheets it wrote to (link and tab), and its rules.
// ID numbers are hidden; secrets files are not read.
// Files about the business itself (a business plan, what the shop sells, prices, an about page):
// read into memory so the assistant knows the shop from the first message.
const BUSINESS_FILE = /business|plan|about|shop|store|company|profile|product|price|catalog|menu|service|faq|skill|context|knowledge/i
const BUSINESS_MAX_LINES = 60
const RULE_FILE = /rule|instruction|prompt|agents?\.md/i
const NOTE_FILE = /memory|notes?/i

function businessLines(text) {
  return text.split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:#+|[-*•]|\d+[.)])\s*/, '').trim())
    .filter(l => l.length >= 4 && !/^[-=_*|`]+$/.test(l))
    .map(l => redact(l.slice(0, 300)))
}

export function scanAgent(dir) {
  const found = { name: null, sheets: new Map(), rules: [], notes: [], business: [] }
  for (const f of textFiles(dir)) {
    const text = fs.readFileSync(f, 'utf8')
    if (!found.name && f.endsWith('.json')) found.name = text.match(NAME_KEYS)?.[1] || null
    const tabs = [...text.matchAll(TAB_KEYS)].map(m => m[1])
    for (const m of text.matchAll(SHEET)) {
      const s = found.sheets.get(m[1]) || { link: m[0], tabs: new Set() }
      tabs.forEach(t => s.tabs.add(t))
      found.sheets.set(m[1], s)
    }
    if (BUSINESS_FILE.test(path.basename(f)) && /\.(md|txt)$/i.test(f)) {
      for (const l of businessLines(text)) if (found.business.length < BUSINESS_MAX_LINES) found.business.push(l)
    } else if (/\.(md|txt)$/i.test(f) && (RULE_FILE.test(path.basename(f)) || NOTE_FILE.test(path.basename(f)))) {
      // A rules or instructions file holds rules; a memory or notes file holds facts it wrote
      // down ("Raju pays on Fridays"), kept as notes, not as orders.
      const into = RULE_FILE.test(path.basename(f)) ? found.rules : found.notes
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.{6,200})$/)
        if (m && into.length < 40) into.push(redact(m[1].trim()))
      }
    }
  }
  return { name: found.name, sheets: [...found.sheets.values()].map(s => ({ link: s.link, tabs: [...s.tabs] })), rules: [...new Set(found.rules)], notes: [...new Set(found.notes)], business: [...new Set(found.business)] }
}

// Processes whose command line names the old folder (that is how a Codex-built agent runs).
export function processesUsing(dir, { platform = process.platform, run = spawnSync } = {}) {
  let rows = []
  if (platform === 'win32') {
    const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', windowsHide: true, timeout: 30000 })
    try { rows = [].concat(JSON.parse(r.stdout || '[]')).map(p => ({ pid: p.ProcessId, command: p.CommandLine || '' })) } catch {}
  } else {
    const r = run('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 30000 })
    rows = String(r.stdout || '').split('\n').map(l => l.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean).map(m => ({ pid: Number(m[1]), command: m[2] }))
  }
  return rows.filter(p => p.pid !== process.pid && namesFolder(p.command, dir, platform))
}

// The command line names this folder itself, not a longer one (".../sunny" is not ".../sunny2").
// Windows: any case, either slash.
export function namesFolder(command, dir, platform = process.platform) {
  const norm = t => (platform === 'win32' ? String(t).replace(/\//g, '\\').toLowerCase() : String(t))
  const d = norm(dir).replace(/[\\/]+$/, '')
  const esc = d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`${esc}(?=[\\\\/"'\\s]|$)`).test(norm(command))
}

const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, '-').slice(0, 19)

// Step 1, safe to run any time: copy each old assistant folder and write what was found.
// only: the owner named one old assistant ("move Sunny to the new assistant"); the others stay.
export function prepareUpgrade({ P, home = os.homedir(), now = new Date(), procs = processesUsing, starts = dir => findOldStarts(dir), only = null }) {
  const agents = findOwnAgents(P.gatewayHome).filter(a => !only || sameName(only, a.name) || sameName(only, scanAgent(a.dir).name))
  const plan = agents.map(a => {
    const backup = path.join(backupRoot(home), `${a.name}-${stamp(now)}`)
    ensurePrivateDir(path.dirname(backup)) // the copy holds the old agent's notes: owner only
    fs.cpSync(a.dir, backup, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false })
    return { ...a, backup, found: scanAgent(a.dir), processes: procs(a.dir), starts: starts(a.dir) }
  })
  // A move already in place keeps its way back: what it stopped and switched off then.
  const earlier = moveInPlace(P)
  writePrivateFile(path.join(P.dir, 'upgrade.json'), JSON.stringify({ at: now.toISOString(), plan, ...(earlier && { applied: earlier.applied, stopped: earlier.stopped, startsOff: earlier.startsOff }) }, null, 2) + '\n')
  return plan
}

// "Sunny", "sunny", "Sunny bot" and the folder "sunny-bot" are one name; "Sun" is not.
const plainName = x => String(x || '').toLowerCase().replace(/\b(bot|agent|assistant)\b/g, '').replace(/[^\p{L}\p{N}]+/gu, '')
export const sameName = (a, b) => !!plainName(a) && plainName(a) === plainName(b)

// The record of a move that was made and not undone, or null.
function moveInPlace(P) {
  const saved = readJson(path.join(P.dir, 'upgrade.json'), null)
  return saved?.applied && !saved.undone ? { applied: saved.applied, stopped: saved.stopped || [], startsOff: saved.startsOff || [] } : null
}

const uniqueBy = (list, key) => [...new Map(list.map(x => [key(x), x])).values()]

export function describePlan(plan, { moving = false } = {}) {
  if (!plan.length) return 'No other assistant folder was found in the WhatsApp gateway folder. Nothing to upgrade.'
  const lines = []
  for (const a of plan) {
    lines.push(`Old assistant "${a.name}" (${a.dir})`, `  Copied first to: ${a.backup}`)
    lines.push(`  Name: ${a.found.name || '(none found)'}`)
    lines.push(`  Sheets: ${a.found.sheets.length ? a.found.sheets.map(s => `${s.link}${s.tabs.length ? ` (tabs: ${s.tabs.join(', ')})` : ''}`).join('; ') : '(none found)'}`)
    lines.push(`  Rules: ${a.found.rules.length ? '' : '(none found)'}`, ...a.found.rules.map(r => `    - ${r}`))
    if (a.found.notes?.length) lines.push('  Notes:', ...a.found.notes.map(r => `    - ${r}`))
    lines.push(`  About the business: ${a.found.business?.length ? `${a.found.business.length} lines, starting "${a.found.business[0].slice(0, 80)}"` : '(none found)'}`)
    lines.push(`  Running now: ${a.processes.length ? a.processes.map(p => `pid ${p.pid}`).join(', ') : 'no'}`)
    lines.push(`  Starts by itself through: ${a.starts?.length ? a.starts.map(x => (x.kind === 'task' ? `scheduled task "${x.name}"` : x.file)).join('; ') : 'nothing found'}`)
  }
  if (moving) return lines.join('\n')
  lines.push('', 'Nothing was changed in the old folder. To switch: "wa-assistant upgrade --yes" stops the old one (if running), carries these over and switches this assistant on. "wa-assistant back" undoes it.')
  return lines.join('\n')
}

// Step 2, after the owner's yes: carry over, stop the old one, remember how to start it again.
// The old assistant's processes are listed again here (a number saved hours ago may belong to
// another program by now) and each must be gone before this returns; failed lists those that are not.
export async function applyUpgrade({ P, memory, kill = pid => process.kill(pid), offStarts = switchOffStarts, procs = processesUsing, waitMs = 6000 }) {
  const saved = readJson(path.join(P.dir, 'upgrade.json'), null)
  if (!saved?.plan?.length) throw new Error('Run "wa-assistant upgrade" first: it copies the old assistant and shows what it found.')
  let name = null
  const stopped = []
  const startsOff = []
  for (const a of saved.plan) {
    // Its own start first, so nothing starts it again once it is stopped.
    startsOff.push(...offStarts(a.starts || [], a.backup))
    name = name || a.found.name
    memory.remember((a.found.business || []).map(text => ({ kind: 'business', text })))
    memory.remember(a.found.rules.map(text => ({ kind: 'rule', text })))
    memory.remember((a.found.notes || []).map(text => ({ kind: 'other', text })))
    memory.remember(a.found.sheets.map(s => ({ kind: 'other', text: `The old assistant "${a.name}" wrote to ${s.link}${s.tabs.length ? ` (tabs: ${s.tabs.join(', ')})` : ''}. Connect it to write rows: ask Codex "connect my sheet to my WhatsApp assistant".` })))
    for (const p of procs(a.dir)) { try { kill(p.pid) } catch {} stopped.push({ ...p, dir: a.dir }) }
  }
  let left = []
  for (let t = 0; t <= waitMs; t += 300) {
    left = saved.plan.flatMap(a => procs(a.dir))
    if (!left.length) break
    await new Promise(r => setTimeout(r, 300))
  }
  // A second move (the old one already stopped by the first) adds to the way back, never replaces it.
  const earlier = moveInPlace(P) || { stopped: [], startsOff: [] }
  const allStopped = uniqueBy([...earlier.stopped, ...stopped], p => `${p.dir}\n${p.command}`)
  const allOff = uniqueBy([...earlier.startsOff, ...startsOff], x => JSON.stringify(x))
  writePrivateFile(path.join(P.dir, 'upgrade.json'), JSON.stringify({ ...saved, applied: new Date().toISOString(), stopped: allStopped, startsOff: allOff }, null, 2) + '\n')
  return { name, stopped, startsOff, failed: left }
}

// "ps" shows a command line without its quotes ("/x/Student Home/bot.js" looks like two words).
// The words are joined back wherever the joined text is a file or folder that exists.
export function argvFromLine(line, exists = fs.existsSync) {
  const words = String(line).trim().split(/ +/)
  const out = []
  for (let i = 0; i < words.length;) {
    let end = i
    for (let j = i + 1; j < words.length; j++) if (exists(words.slice(i, j + 1).join(' '))) end = j
    out.push(words.slice(i, end + 1).join(' '))
    i = end + 1
  }
  return out
}

export function windowsStartScript(p) {
  const lines = ['@echo off', 'chcp 65001 >nul']
  if (p.dir) lines.push(`cd /d "${p.dir}"`)
  lines.push(p.command)
  return lines.join('\r\n') + '\r\n'
}

// The way back: this assistant off (done by the caller), the old one started again as it ran.
export function undoUpgrade({ P, platform = process.platform, onStarts = restoreStarts }) {
  const saved = readJson(path.join(P.dir, 'upgrade.json'), null)
  const live = saved?.undone ? { startsOff: [], stopped: [] } : saved
  const restored = onStarts(live?.startsOff || [], { platform })
  const started = []
  for (const p of live?.stopped || []) {
    if (platform === 'win32') {
      // The command line goes into a small .cmd file as it was, so its quotes stay intact
      // ("cmd /c <line>" would strip them and break paths with spaces).
      const file = path.join(P.dir, `start-old-${started.length + 1}.cmd`)
      fs.writeFileSync(file, windowsStartScript(p), 'utf8')
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:WA_OLD_CMD -WindowStyle Hidden'], { env: { ...process.env, WA_OLD_CMD: file }, windowsHide: true, timeout: 30000 })
      if (r.status === 0) started.push(p.command)
    } else {
      const [cmd, ...args] = argvFromLine(p.command)
      spawn(cmd, args, { detached: true, stdio: 'ignore', cwd: p.dir }).unref()
      started.push(p.command)
    }
  }
  // Done once: a second "back" must not start the old one twice.
  if (saved?.applied && !saved.undone) writePrivateFile(path.join(P.dir, 'upgrade.json'), JSON.stringify({ ...saved, undone: new Date().toISOString() }, null, 2) + '\n')
  return { started, restored, backups: (saved?.plan || []).map(a => a.backup) }
}
