#!/usr/bin/env node
// wa-assistant: the owner's own WhatsApp assistant, in their own chat ("Message yourself").
// Codex names it and switches it on; everything else runs by itself. No dependencies.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { gatewayRpc } from '../src/assistant/gateway-rpc.js'
import * as runtime from '../lib/runtime.js'
import { assistantPaths, ensureFolders, loadSettings, updateSettings, makeLog } from '../src/assistant/home.js'
import { ensureRunning, stopDaemon, running, DAEMON } from '../src/assistant/control.js'
import { installAutostart, removeAutostart } from '../src/assistant/autostart.js'
import { buildParts } from '../src/assistant/wire.js'
import { runChecks, formatChecks } from '../src/assistant/check.js'
import { setupVoice } from '../src/assistant/voice-files.js'
import { launchFor } from '../src/assistant/codex.js'
import { prepareUpgrade, describePlan, applyUpgrade, undoUpgrade, findOwnAgents, movedAgentDirs } from '../src/assistant/upgrade.js'
import { loadState, saveState } from '../src/assistant/state.js'
import { reachOldSheets } from '../src/assistant/move-sheets.js'
import { gapLine } from '../src/assistant/sheet-cells.js'

const [major] = process.versions.node.split('.').map(Number)
if (major < 20) { console.error(`Node.js 20 or newer is needed (this is ${process.version}).`); process.exit(1) }

const args = process.argv.slice(2)
const cmd = args[0] || 'help'
const flag = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : undefined }
const P = assistantPaths()
const SELF = fileURLToPath(import.meta.url)
const rpc = gatewayRpc(runtime)

const TRY = 'In WhatsApp, open your own chat ("Message yourself") and write: hello. To test every part, write: check yourself.'

async function on() {
  ensureFolders(P)
  const change = { enabled: true }
  const name = flag('name')
  if (name && name !== true) change.name = String(name).trim().slice(0, 40)
  const codexPath = flag('codex')
  if (codexPath && codexPath !== true) {
    if (!fs.existsSync(codexPath) || !launchFor(codexPath)) { console.error(`Not switched on: ${codexPath} is not a Codex program on this computer.`); process.exit(1) }
    change.codexPath = codexPath
  }
  await stopDaemon(P)
  const settings = updateSettings(change, P)
  // Switched on (again): it starts from now. What was written while it was off or paused (maybe
  // answered by another assistant) is not answered as one big backlog.
  const state = loadState(P, Date.now())
  saveState(P, { ...state, paused: null, since: null, inflight: null, startedAt: Date.now() })
  const parts = buildParts({ P, settings })
  const auto = installAutostart({ script: SELF })
  const r = await ensureRunning(P)
  console.log(`The WhatsApp assistant "${settings.name}" is on (pid ${r.pid}). It starts by itself when you log in (${auto}).`)
  console.log(`Its memory is a plain file you can read: ${parts.memory.P.memory}`)
  if (!parts.voice.ready().ok) console.log('Voice notes: the speech model downloads in the background now (about 640 MB, once). "wa-assistant check" shows when it is ready.')
  const moved = movedAgentDirs(P)
  const own = findOwnAgents(P.gatewayHome).filter(o => !moved.has(o.dir))
  if (own.length) console.log(`Note: another assistant folder is here (${own.map(o => o.name).join(', ')}). If it still answers, run "wa-assistant upgrade" so only one answers.`)
  console.log(TRY)
}

async function off() {
  updateSettings({ enabled: false }, P)
  const stopped = await stopDaemon(P)
  removeAutostart()
  console.log(`The WhatsApp assistant is off${stopped ? '' : ' (it was not running)'}. Your memory, sheets and settings stay. "wa-assistant on" switches it on again.`)
}

async function status() {
  const s = loadSettings(P)
  const r = running(P)
  console.log(JSON.stringify({ name: s.name, enabled: s.enabled, running: !!r, pid: r?.pid || null, since: r?.startedAt || null, status: r?.status || null, folder: P.dir }, null, 2))
}

async function check() {
  const settings = loadSettings(P)
  const parts = buildParts({ P, settings, onSettings: c => updateSettings(c, P) })
  const results = await runChecks({ P, settings, rpc, parts, quick: !!flag('quick') })
  console.log(formatChecks(results))
  if (results.some(r => !r.ok)) process.exitCode = 1
}

async function voice() {
  if (args[1] !== 'setup') return console.error('Use: wa-assistant voice setup')
  ensureFolders(P)
  const log = makeLog(P)
  try {
    const said = await setupVoice({ P, settings: loadSettings(P), onProgress: (got, all) => console.log(`downloading ${Math.round(got / 1e6)} of ${Math.round(all / 1e6)} MB`) })
    said.forEach(l => console.log(l))
    console.log('Voice notes are ready.')
    log('voice-setup', { ok: true })
  } catch (e) {
    log('voice-setup', { ok: false, err: e.message })
    console.error(`Voice notes are not set up: ${e.message}`)
    process.exitCode = 1
  }
}

async function sheet() {
  ensureFolders(P)
  const parts = buildParts({ P, settings: loadSettings(P) })
  const url = args[1] === 'add' ? args[2] : null
  if (url) {
    try {
      const sh = await parts.sheets.connect(url)
      parts.memory.setSheets(parts.sheets.list())
      console.log(`Connected "${sh.name}": ${sh.tabs.map(t => `${t.name} (${t.headers.filter(Boolean).join(' | ')})`).join('; ')}`)
    } catch (e) { console.error(`Not connected: ${e.message}`); process.exitCode = 1 }
    return
  }
  const { file } = parts.sheets.script()
  console.log([
    'Connect a Google Sheet (two minutes, once per sheet; free, no API key):',
    '1. Open the sheet in the browser. Row 1 must hold the column names.',
    '2. Extensions > Apps Script. Delete what is there and paste everything from this file:',
    `   ${file}`,
    '3. Save. Deploy > New deployment > type: Web app. Execute as: Me. Who has access: Anyone. Deploy.',
    '4. Allow access when Google asks (your own account). Copy the Web app URL.',
    '5. Send that URL in your own WhatsApp chat, or run: wa-assistant sheet add <URL>',
    'The script can only add a row to that one sheet and read it back. Anyone without this computer\'s secret (inside the script) is refused.',
  ].join('\n'))
}

async function upgrade() {
  ensureFolders(P)
  const from = flag('from')
  if (!flag('yes')) {
    const plan = prepareUpgrade({ P, only: from && from !== true ? from : null })
    return console.log(describePlan(plan))
  }
  // "Move Sunny to the new assistant": the owner's own words are the yes, for that one only.
  // The copy is made and the old one looked at now, in the same run.
  if (from && from !== true) {
    const named = prepareUpgrade({ P, only: from })
    if (!named.length) {
      const here = findOwnAgents(P.gatewayHome).map(a => a.name)
      console.log(`Nothing was changed: there is no old assistant called "${from}" here${here.length ? ` (found: ${here.join(', ')})` : ''}.`)
      process.exitCode = 3
      return
    }
    console.log(describePlan(named, { moving: true }))
  } else if (!fs.existsSync(path.join(P.dir, 'upgrade.json'))) {
    console.log('Nothing was changed: run "wa-assistant upgrade" first (it copies the old assistant and shows what it found).')
    process.exitCode = 3
    return
  }
  // Before the old one is touched: the parts without which nobody would answer must work.
  const codexPath = flag('codex')
  if (codexPath && codexPath !== true) updateSettings({ codexPath }, P)
  const plan = JSON.parse(fs.readFileSync(path.join(P.dir, 'upgrade.json'), 'utf8')).plan || []
  const oldName = plan.find(a => a.found?.name)?.found.name || plan[0]?.name || 'the old assistant'
  const before = await runChecks({ P, settings: loadSettings(P), rpc, parts: buildParts({ P, settings: loadSettings(P) }) })
  const missing = before.filter(x => !x.ok && MUST_WORK.has(x.part) && x.part !== 'Running')
  if (missing.length) {
    console.log(`Nothing was changed: ${missing.map(b => b.say).join(' ')} So ${oldName} keeps answering as before.`)
    for (const b of missing) if (b.fix) console.log(`What to do: ${b.fix}`)
    process.exitCode = 3
    return
  }
  const parts = buildParts({ P, settings: loadSettings(P) })
  // The sheets it writes to every day: each must open through Google Drive in Codex first.
  const sheetsOk = await reachOldSheets(plan, parts.sheets.drive)
  if (!sheetsOk.ok) {
    console.log(`Nothing was changed: ${sheetsOk.why}. So ${oldName} keeps answering and writing to its sheets as before.`)
    console.log('What to do: open the Codex app on the computer, check that Google Drive is connected (Settings > Apps), then ask again.')
    process.exitCode = 3
    return
  }
  for (const s of sheetsOk.skipped) console.log(`Not used: ${s.link} (${s.why}).`)
  if (sheetsOk.gap) console.log(`"${sheetsOk.gap.sheet}" › ${sheetsOk.gap.tab}: ${gapLine(sheetsOk.gap.row)}`)
  if (sheetsOk.shape === 'typed') console.log('Google Drive in Codex gives each cell with its kind: new amounts and dates go in as numbers and dates, like the rows above them.')
  if (sheetsOk.shape === 'plain') console.log('Google Drive in Codex gives cells as plain text only: a clean amount goes in as a number and a clear date as a date; anything else as text.')
  for (const sh of sheetsOk.reached) parts.sheets.addDrive(sh)
  if (sheetsOk.reached.length) {
    parts.memory.setSheets(parts.sheets.list())
    console.log(`Sheets reached through Google Drive in Codex: ${sheetsOk.reached.map(s => `"${s.name}" (${s.tabs.map(t => t.name).join(', ')})`).join('; ')}.`)
  }
  const r = await applyUpgrade({ P, memory: parts.memory })
  const old = r.name || oldName
  if (r.failed.length) return backOut(old, `I could not stop it (still running: ${r.failed.map(p => `pid ${p.pid}`).join(', ')}).`)
  if (r.startsFailed?.length) return backOut(old, `I could not switch off its start at login (${r.startsFailed.map(s => `${s.name || s.file}: ${s.why}`).join('; ')}), so after a restart two would answer.`)
  console.log(`Carried over into ${parts.memory.P.memory}. Stopped: ${r.stopped.length ? r.stopped.map(p => `pid ${p.pid}`).join(', ') : 'nothing was running'}.${r.startsOff.length ? ` Its start at login is switched off (${r.startsOff.length}).` : ''}`)
  if (r.name && !flag('name')) args.push('--name', r.name)
  try { await on() } catch (e) { return backOut(old, `I did not start (${e.message})`) }
  // The move counts only when every part the owner needs works; else the old one runs again.
  const results = await runChecks({ P, settings: loadSettings(P), rpc, parts: buildParts({ P, settings: loadSettings(P) }) })
  const broken = results.filter(x => !x.ok && MUST_WORK.has(x.part))
  if (broken.length) return backOut(old, broken.map(b => b.say).join(' '), broken)
  console.log(formatChecks(results))
  console.log('Way back: "wa-assistant back".')
}

// Parts without which the owner gets no answer. Voice (it may still be downloading), sheets and
// spoken answers are not among them: they say so in the chat when they are needed.
const MUST_WORK = new Set(['WhatsApp', 'Sending', 'Codex', 'Codex answers', 'Running'])

// The move failed: this assistant off, the old one running again as before, one plain line.
async function backOut(old, why, broken = []) {
  await off()
  const r = undoUpgrade({ P })
  const line = `I could not take over from ${old}: ${why} So ${old} answers again as before; nothing was lost. ` +
    `(Main ${old} ke jagah nahi le paaya, isliye ${old} pehle ki tarah jawab dega; kuch nahi gaya.)`
  console.log(line)
  for (const b of broken) if (b.fix) console.log(`What to do: ${b.fix}`)
  console.log(r.started.length || r.restored.length ? `Started again: ${[...r.restored, ...r.started].join(' | ')}` : `${old} was not running before, so nothing had to be started again.`)
  try { await rpc('sendText', { chat: 'me', text: line, link_preview: false }) } catch {}
  process.exitCode = 3
}

async function back() {
  await off()
  const r = undoUpgrade({ P })
  if (r.restored.length) console.log(`Its start at login is back: ${r.restored.join(' | ')}`)
  console.log(r.started.length ? `Started the old assistant again: ${r.started.join(' | ')}` : 'There was no old assistant to start again (it was not running when you upgraded).')
  if (r.backups.length) console.log(`The copies stay at: ${r.backups.join(', ')}`)
}

// The login start: the gateway service first (nothing else starts it after the computer was
// switched on, until the owner opens Codex), then the assistant. The assistant itself never starts
// the service, so this is the one place at login that does.
async function ensureAtLogin() {
  if (!loadSettings(P).enabled) return
  const log = makeLog(P)
  try { await runtime.ensureService({ log: () => {} }) } catch (e) { log('login-gateway-error', { err: e.message }) }
  await ensureRunning(P)
}

const HELP = `wa-assistant: your own assistant in your WhatsApp chat ("Message yourself").

  wa-assistant on [--name "Name"] [--codex <path>]   switch it on (starts now and at every login)
  wa-assistant off                                    switch it off (memory and settings stay)
  wa-assistant check [--quick]                        test every part, in plain words
  wa-assistant status                                 running? since when?
  wa-assistant voice setup                            download what voice notes need (once)
  wa-assistant sheet [add <URL>]                      connect a Google Sheet
  wa-assistant upgrade [--yes]                        move from an assistant built by hand (copies it first)
  wa-assistant upgrade --from "Sunny" --yes           the owner said "move Sunny to the new assistant": copy, move, check
  wa-assistant back                                   undo the upgrade
  wa-assistant start | stop | run | ensure            the background assistant

Folder: ${P.dir}`

async function main() {
  switch (cmd) {
    case 'on': return on()
    case 'off': return off()
    case 'status': return status()
    case 'check': return check()
    case 'voice': return voice()
    case 'sheet': return sheet()
    case 'upgrade': return upgrade()
    case 'back': return back()
    case 'start': { const r = await ensureRunning(P); return console.log(`Running (pid ${r.pid}).`) }
    case 'stop': return console.log((await stopDaemon(P)) ? 'Stopped.' : 'Not running.')
    case 'ensure': return ensureAtLogin()
    case 'run': { const child = spawn(process.execPath, [DAEMON], { stdio: 'inherit' }); child.on('exit', c => process.exit(c ?? 0)); return }
    default: console.log(HELP)
  }
}

main().catch(e => { console.error(e.message); process.exit(1) })
