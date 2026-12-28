// The student's computer for one rehearsal round: a throwaway home folder whose path has spaces
// and a non-English user name, the gateway installed the way a student installs it, a fake
// linked WhatsApp, Codex (a stand-in), and an old assistant the student's Codex built by hand.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { shown } from './fake-sheets-connector.mjs'
import { WIN, studentEnv, runCommand, runPowerShell, startBackground, waitFor, control, sleep, killHard, alive } from './lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const SERVER = path.resolve(here, '..', '..')
export const OLD_NAME = 'Munshi'
export const OLD_FOLDER = 'Munshi Bot'
export const SHEET_IDS = ['STOCK2026AAAAAAAAAAAAAAAA', 'STOCK2025AAAAAAAAAAAAAAAA', 'STOCK2026BBBBBBBBBBBBBBBB']
// A made-up member number in the old memory: the move must hide it.
export const FAKE_ID_NUMBER = '9999 8888 7777'

// The user folder name. Default "विद्यार्थी घर": a Hindi user name with a space.
// REHEARSAL_USER picks another one, for example "Rehearsal User".
export const USER_NAME = process.env.REHEARSAL_USER || 'विद्यार्थी घर'

export function makeStudent({ runDir, src, port, mainSrc }) {
  // Under a folder with spaces, like "C:\Users\<name>".
  const home = path.join(runDir, 'Rehearsal Users', USER_NAME)
  const W = path.join(home, '.whatsapp-gateway')
  const env = studentEnv(home, WIN ? { WA_GATEWAY_SRC: src } : { WA_GATEWAY_APP_DIR: SERVER })
  fs.mkdirSync(W, { recursive: true })
  const startup = path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
  const ctl = control(port)
  const s = { home, W, env, startup, ctl, port, src, logs: path.join(runDir, 'logs'), pids: {} }
  fs.mkdirSync(s.logs, { recursive: true })

  // Codex where npm puts it on Windows (%APPDATA%\npm\codex.cmd + node_modules), or a file elsewhere.
  if (WIN) {
    const npm = path.join(env.APPDATA, 'npm')
    s.codexDir = path.join(npm, 'node_modules', '@openai', 'codex', 'bin')
    fs.mkdirSync(s.codexDir, { recursive: true })
    fs.copyFileSync(path.join(here, 'codex-stand-in.mjs'), path.join(s.codexDir, 'codex.js'))
    fs.copyFileSync(path.join(here, 'fake-sheets-connector.mjs'), path.join(s.codexDir, 'fake-sheets-connector.mjs'))
    fs.writeFileSync(path.join(s.codexDir, 'package.json'), '{"type":"module"}')
    s.codexJs = path.join(s.codexDir, 'codex.js')
    s.codex = path.join(npm, 'codex.cmd')
    fs.writeFileSync(s.codex, '@echo off\r\nnode "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
  } else {
    s.codexDir = path.join(home, 'codex-bin')
    fs.mkdirSync(s.codexDir, { recursive: true })
    s.codexJs = path.join(s.codexDir, 'codex')
    fs.copyFileSync(path.join(here, 'codex-stand-in.mjs'), s.codexJs)
    fs.copyFileSync(path.join(here, 'fake-sheets-connector.mjs'), path.join(s.codexDir, 'fake-sheets-connector.mjs'))
    fs.chmodSync(s.codexJs, 0o755)
    s.codex = s.codexJs
  }
  s.plan = p => fs.writeFileSync(path.join(s.codexDir, 'plan.json'), JSON.stringify(p))
  s.calls = () => { try { return fs.readFileSync(path.join(s.codexDir, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) } catch { return [] } }
  s.plan({ mode: 'ok' })
  // The student's Google Drive as the (fake) connector sees it: the sheet the old agent writes to,
  // a copy with nearly the same name, and last year's sheet in the trash.
  const HEAD = ['Date', 'Supplier', 'Item', 'Qty', 'Amount']
  s.driveState = path.join(s.codexDir, 'sheets-state.json')
  fs.writeFileSync(s.driveState, JSON.stringify({ sheets: [
    { id: SHEET_IDS[0], name: 'Stock 2026', tabs: [{ name: 'Purchases', headers: HEAD, rows: [] }, { name: 'Sales', headers: HEAD, rows: [] }] },
    { id: SHEET_IDS[2], name: 'Stock 2026 copy', tabs: [{ name: 'Purchases', headers: HEAD, rows: [] }] },
    { id: SHEET_IDS[1], name: 'Stock 2025 (old)', trashed: true, tabs: [{ name: 'Purchases', headers: HEAD, rows: [] }] },
  ] }))
  // Rows as { column: text } (cells are text or { n } numbers in the fake).
  // A cell as the sheet shows it: a date cell as dd-mm-yyyy, a number as its digits.
  const text = c => shown(c)
  s.driveRows = () => Object.fromEntries(JSON.parse(fs.readFileSync(s.driveState, 'utf8')).sheets.map(x => [x.name, x.tabs.flatMap(t => t.rows.map(r => (Array.isArray(r) ? Object.fromEntries(t.headers.map((h, i) => [h, text(r[i])])) : r)))]))

  s.wa = (args, opts) => WIN
    ? runCommand(path.join(W, 'bin', 'wa-assistant.cmd'), args, env, opts)
    : runCommand(process.execPath, [path.join(SERVER, 'bin', 'wa-assistant.js'), ...args], env, opts)
  // The install line the skill gives Codex ("irm <install.ps1> | iex"), read from a checkout
  // instead of the internet: the script text piped into iex under Windows PowerShell.
  s.install = (from = src) => {
    if (!WIN) return { code: 0, out: 'not on Windows: the checkout is the app (WA_GATEWAY_APP_DIR)', secs: 0 }
    const script = path.join(from, 'plugins', 'whatsapp-gateway', 'install.ps1')
    const e = { ...env, WA_GATEWAY_SRC: from }
    return runPowerShell(`Get-Content -Raw -Encoding UTF8 -LiteralPath '${script.replace(/'/g, "''")}' | Invoke-Expression`, e, { timeoutMs: 900000 })
  }
  s.installedBefore = () => (mainSrc ? s.install(mainSrc) : { code: 0, out: 'no earlier version given', secs: 0 })
  s.gw = (args, opts) => WIN
    ? runCommand(path.join(W, 'bin', 'wa-gateway.cmd'), args, env, opts)
    : runCommand(process.execPath, [path.join(SERVER, 'bin', 'wa-gateway.js'), ...args], env, opts)
  // The newest installed app folder (the one the real service would run from).
  s.appDir = () => {
    if (!WIN) return SERVER
    const apps = path.join(W, 'app')
    const ready = fs.existsSync(apps) ? fs.readdirSync(apps).filter(n => fs.existsSync(path.join(apps, n, '.ready'))) : []
    const t = n => fs.statSync(path.join(apps, n, '.ready')).mtimeMs
    return ready.length ? path.join(apps, ready.sort((a, b) => t(a) - t(b)).at(-1)) : SERVER
  }
  s.startWhatsApp = async () => {
    s.pids.service = startBackground(process.execPath, [path.join(here, 'fake-service.mjs'), W, String(port), s.appDir()], env, path.join(s.logs, 'fake-service.log'))
    const up = await waitFor(async () => (await ctl.state())?.state === 'open', { timeoutMs: 60000 })
    if (!up) throw new Error(`the fake WhatsApp did not come up: ${fs.readFileSync(path.join(s.logs, 'fake-service.log'), 'utf8').slice(-800)}`)
  }
  // Power cut: the service dies without cleaning up (its service.json stays behind).
  s.killWhatsApp = async () => { killHard(s.pids.service); await waitFor(() => !alive(s.pids.service), { timeoutMs: 15000 }) }
  s.oldDir = path.join(W, OLD_FOLDER)
  s.oldStart = path.join(startup, `${OLD_FOLDER}.cmd`)
  s.newStart = WIN ? path.join(startup, 'WhatsApp assistant.cmd') : (process.platform === 'darwin' ? path.join(home, 'Library', 'LaunchAgents', 'com.whatsapp-gateway.assistant.plist') : path.join(home, '.config', 'autostart', 'whatsapp-assistant.desktop'))
  return s
}

// The old assistant: its own settings, memory, rules, a sheet it wrote to, and its login start.
export function makeOldAgent(s) {
  const d = s.oldDir
  fs.mkdirSync(path.join(d, 'sheets'), { recursive: true })
  fs.copyFileSync(path.join(here, 'old-agent.mjs'), path.join(d, 'bot.mjs'))
  fs.copyFileSync(path.join(here, 'keeper.mjs'), path.join(d, 'keeper.mjs'))
  fs.writeFileSync(path.join(d, 'package.json'), '{"type":"module","private":true}\n')
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ assistantName: OLD_NAME, sheet: `https://docs.google.com/spreadsheets/d/${SHEET_IDS[0]}/edit#gid=0`, tab: 'Purchases', language: 'hinglish' }, null, 2))
  fs.writeFileSync(path.join(d, 'memory.md'), [
    '# What Munshi knows', '',
    '- Bills from Example Traders go in Stock 2026, tab Purchases',
    '- Never write in Stock 2025 (old): that is last year',
    `- Shop member card number ${FAKE_ID_NUMBER}`,
    '- Answer in Hinglish, short',
  ].join('\n') + '\n')
  fs.writeFileSync(path.join(d, 'rules.txt'), '1. Show the row before writing it\n2. Amounts in rupees, no paise\n')
  fs.writeFileSync(path.join(d, 'sheets', 'ledger.csv'), 'Date,Supplier,Item,Qty,Amount\n20-12-2026,Example Traders,Boxes,10,2100\n')
  if (WIN) {
    fs.mkdirSync(s.startup, { recursive: true })
    // As a Codex-built start usually looks: node with the full path, a minimised window, and a
    // loop that starts the bot again whenever it stops.
    fs.writeFileSync(s.oldStart, `@echo off\r\nchcp 65001 >nul\r\nstart "" /min "${process.execPath}" "${path.join(d, 'keeper.mjs')}"\r\n`, 'utf8')
  }
}

// What the computer does at login: every entry in the Startup folder (Windows). Elsewhere the
// assistant's own login entry is run the same way ("wa-assistant ensure").
export function login(s) {
  const ran = []
  if (WIN) {
    for (const f of fs.existsSync(s.startup) ? fs.readdirSync(s.startup) : []) {
      if (!/\.(cmd|bat)$/i.test(f)) continue
      const r = runCommand('cmd.exe', ['/d', '/c', path.join(s.startup, f)], s.env, { timeoutMs: 120000 })
      ran.push({ file: f, code: r.code, out: r.out.trim().slice(-400) })
    }
  } else if (fs.existsSync(s.newStart)) {
    const r = runCommand(process.execPath, [path.join(SERVER, 'bin', 'wa-assistant.js'), 'ensure'], s.env)
    ran.push({ file: path.basename(s.newStart), code: r.code, out: r.out.trim().slice(-400) })
  }
  return ran
}

export function startOldByHand(s) {
  s.pids.old = startBackground(process.execPath, [path.join(s.oldDir, 'keeper.mjs')], s.env, path.join(s.logs, 'old-agent.out.log'))
}

export async function shutDown(s) {
  try { s.wa(['off'], { timeoutMs: 60000 }) } catch {}
  for (const pid of Object.values(s.pids)) killHard(pid)
  await s.ctl.quit()
  await sleep(500)
}
