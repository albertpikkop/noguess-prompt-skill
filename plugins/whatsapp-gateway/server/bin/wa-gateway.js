#!/usr/bin/env node
// wa-gateway: the owner's command line for the WhatsApp gateway. No dependencies.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { spawn, spawnSync } from 'node:child_process'
import { paths as getPaths, ensurePrivateDir } from '../lib/paths.js'
import { ensureConfig, saveConfig, loadConfig, CAP_MOVED_NOTE } from '../lib/config.js'
import * as runtime from '../lib/runtime.js'

const [major] = process.versions.node.split('.').map(Number)
if (major < 20) {
  console.error(`Node.js 20 or newer is needed (this is ${process.version}). Install the LTS from nodejs.org.`)
  process.exit(1)
}

const args = process.argv.slice(2)
const cmd = args[0] || 'help'
const flag = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : undefined }
const P = getPaths()

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  return new Promise(r => rl.question(question, a => { rl.close(); r(a.trim()) }))
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
const print = o => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2))

async function link() {
  const { LINK_NOTICE } = await import('../lib/notice.js')
  console.log(LINK_NOTICE + '\n')
  if (process.stdin.isTTY && !flag('yes')) {
    const a = await ask('Type yes to link your own number: ')
    if (a.toLowerCase() !== 'yes') { console.log('Not linked.'); return }
  }
  const phone = flag('phone')
  let r = await runtime.rpc('link', phone && phone !== true ? { phone } : {}, { timeoutMs: 60000 })
  if (r.alreadyLinked) { console.log(`Already linked (${r.me}).`); return }
  if (r.pairingCode) console.log(`\nPairing code: ${r.pairingCode}\n${r.how}\n`)
  let lastQr = null
  for (let i = 0; i < 180; i++) {
    const s = await runtime.rpc('qr', {})
    if (s.state === 'open') {
      const st = await runtime.rpc('status', {})
      console.log(`\nLinked as ${st.me?.id || 'your number'}. History from the phone is arriving in the background; "wa-gateway status" shows progress.`)
      return
    }
    if (s.linkExpired || ['logged_out', 'forbidden'].includes(s.state)) {
      console.log('\nThe link codes ran out before the phone linked. Run "wa-gateway link" again when the phone is in your hand.')
      return
    }
    if (!phone && s.qrTerminal && s.qrTerminal !== lastQr) {
      lastQr = s.qrTerminal
      console.log(`\n${s.qrTerminal}\nScan with WhatsApp > Settings > Linked devices > Link a device. Also saved as ${s.qr}`)
    }
    await sleep(2000)
  }
  console.log('Stopped waiting. Run "wa-gateway status" to check.')
}

async function sending() {
  const sub = args[1] || 'status'
  const cfg = ensureConfig(P.config)
  if (sub === 'status') return print({ enabled: cfg.sending.enabled, dailyCap: Number(cfg.sending.dailyCap) || 0, dailyLimit: capText(cfg.sending.dailyCap), allowedChats: cfg.sending.allowedChats, delaySeconds: [cfg.sending.minDelaySeconds, cfg.sending.maxDelaySeconds] })
  if (sub === 'off') { cfg.sending.enabled = false; saveConfig(cfg, P.config); return console.log('Sending is OFF. The gateway is read-only.') }
  if (sub === 'on') {
    if (!process.stdin.isTTY) {
      console.error('Refused: switching sending on needs the owner at a terminal (an interactive prompt). Agents cannot do it for you.')
      process.exit(2)
    }
    console.log('Sending ON lets your AI agent send WhatsApp messages from your number.')
    console.log(`To other people: only chats you name, one at a time, paced ${cfg.sending.minDelaySeconds}-${cfg.sending.maxDelaySeconds} s apart${Number(cfg.sending.dailyCap) > 0 ? `, at most ${cfg.sending.dailyCap} a day` : ''}.`)
    console.log('In your own chat ("Message yourself") it answers at once, with no daily limit.')
    console.log('Bulk or unwanted messages to other people can get your number banned by WhatsApp.')
    const a = await ask('Type SEND ON to switch sending on: ')
    if (a !== 'SEND ON') { console.log('Unchanged: sending stays off.'); return }
    const cap = flag('cap')
    if (cap && cap !== true) {
      const n = parseInt(cap, 10)
      if (Number.isFinite(n) && n >= 0) cfg.sending.dailyCap = n
    }
    cfg.sending.enabled = true
    saveConfig(cfg, P.config)
    return console.log(`Sending is ON (daily cap for other people: ${capText(cfg.sending.dailyCap)}). "wa-gateway sending off" switches it off again.`)
  }
  console.error('Use: wa-gateway sending on|off|status [--cap N]   (N = 0: no daily cap, the default)')
}

function capText(cap) { return Number(cap) > 0 ? `${cap} a day` : 'none' }

function doctor() {
  const check = (bin, a = ['-version']) => spawnSync(bin, a, { shell: process.platform === 'win32', stdio: 'ignore', windowsHide: true }).status === 0
  const cfg = loadConfig(P.config)
  const out = {
    node: process.version,
    nodeOk: major >= 20,
    pdfPreviewFast: major > 22 || (major === 22 && Number(process.versions.node.split('.')[1]) >= 13),
    npm: check(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version']),
    ffmpeg: check(cfg.ffmpegPath),
    ffprobe: check(cfg.ffprobePath),
    pdftoppm: check('pdftoppm', ['-v']),
    folder: P.home,
    service: runtime.currentService() ? { pid: runtime.currentService().pid, version: runtime.currentService().version } : null,
  }
  if (!out.ffmpeg) out.ffmpegHow = process.platform === 'win32' ? 'winget install Gyan.FFmpeg (then reopen the terminal)' : process.platform === 'darwin' ? 'brew install ffmpeg' : 'sudo apt install ffmpeg'
  print(out)
}

async function install() {
  const inst = await import('../lib/install.js')
  // --lazy: no packages and no service now; the first tool call installs them.
  const lazy = !!flag('lazy')
  // Writes config.json once, or moves an older one forward (the old default cap of 40 becomes none).
  ensurePrivateDir(P.home)
  // On stderr, so the kit installers (which hide this command's stdout) still show it.
  try { ensureConfig(P.config, { onCapMoved: () => console.error(CAP_MOVED_NOTE) }) } catch (e) { console.error(`Note: ${e.message}. Fix or remove it; the install goes on.`) }
  if (!lazy) await runtime.ensureApp()
  const l = inst.installLauncher()
  const done = { launcher: l.launcher, command: l.command }
  if (flag('codex')) {
    done.codexMcp = inst.registerCodex(l.launcher)
    if (!flag('no-skill')) done.codexSkill = inst.installCodexSkill()
  }
  if (flag('claude')) done.claudeMcp = inst.registerClaude(l.launcher)
  if (!lazy) await runtime.ensureService()
  print(done)
  if (done.codexMcp && !done.codexMcp.ok) {
    console.error(`\nCodex was not set up: ${done.codexMcp.how}`)
    process.exitCode = 1
    return
  }
  console.log(`\nNext: restart your agent, then link with "${l.command} link" (or ask the agent to link WhatsApp).`)
}

const HELP = `wa-gateway: your WhatsApp as a linked device, for Claude Code and Codex.

  wa-gateway link [--phone +15550100]   link your own number (QR, or a pairing code with --phone)
  wa-gateway status                      linked? connected? history and sending state
  wa-gateway sending on|off|status       the owner's send switch (off by default) [--cap N, 0 = none]
  wa-gateway doctor                      check Node, ffmpeg and the PDF preview tools
  wa-gateway start | stop | restart      the background service
  wa-gateway run                         run the service in this terminal (foreground)
  wa-gateway drop                        drop the gateway's connection once, to test the reconnect
  wa-gateway unlink                      log this computer out of WhatsApp and forget the session
  wa-gateway install [--codex] [--claude] [--lazy]  set up the command and register the MCP server
  wa-gateway mcp                         the MCP server (agents start this themselves)

Folder: ${P.home}`

async function main() {
  switch (cmd) {
    case 'mcp': {
      const { runStdio } = await import('../lib/mcp.js')
      runStdio()
      import('../lib/install.js').then(i => i.installLauncher()).catch(() => {})
      return
    }
    case 'link': return link()
    case 'status': return print(await runtime.rpc('status', {}))
    case 'sending': return sending()
    case 'doctor': return doctor()
    case 'install': return install()
    case 'start': { const s = await runtime.ensureService(); return print({ running: true, pid: s.pid, port: s.port }) }
    case 'stop': {
      const s = runtime.currentService()
      if (!(await runtime.healthy(s))) return console.log('Not running.')
      await runtime.rpc('shutdown', {}, { start: false })
      return console.log('Stopped.')
    }
    case 'restart': {
      const s = runtime.currentService()
      if (await runtime.healthy(s)) { await runtime.rpc('shutdown', {}, { start: false }); await sleep(1500) }
      const n = await runtime.ensureService(); return print({ running: true, pid: n.pid })
    }
    case 'run': {
      const app = await runtime.ensureApp()
      const child = spawn(process.execPath, [path.join(app, 'src', 'service.js')], { stdio: 'inherit' })
      child.on('exit', code => process.exit(code ?? 0))
      return
    }
    case 'drop': return print(await runtime.rpc('drop', {}, { start: false }))
    case 'unlink': {
      if (process.stdin.isTTY && (await ask('Type unlink to log this computer out of WhatsApp: ')) !== 'unlink') return console.log('Unchanged.')
      return print(await runtime.rpc('unlink', {}))
    }
    case 'call': return print(await runtime.rpc(args[1], JSON.parse(args[2] || '{}')))
    default: console.log(HELP)
  }
}

main().catch(e => { console.error(e.code ? `[${e.code}] ${e.message}` : e.message); process.exit(1) })
