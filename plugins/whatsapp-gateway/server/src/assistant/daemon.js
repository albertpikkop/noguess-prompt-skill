// The background assistant: one per computer. Started by "wa-assistant on", at login, and when
// an agent starts the WhatsApp tools. Uses only Node itself and the gateway's local service.
import fs from 'node:fs'
import { writePrivateFile } from '../../lib/paths.js'
import * as runtime from '../../lib/runtime.js'
import { assistantPaths, ensureFolders, loadSettings, updateSettings, makeLog } from './home.js'
import { running, codeVersion, startDetached, VOICE_SETUP } from './control.js'
import { buildAssistant, buildParts } from './wire.js'
import { runChecks, formatChecks } from './check.js'
import { repair } from './repair.js'

process.umask(0o077)
const P = assistantPaths()
ensureFolders(P)

// Started on Windows with no handles (see serviceLaunch): write output to the log ourselves.
if (process.env.WA_GATEWAY_OUT_LOG) {
  try {
    const fd = fs.openSync(process.env.WA_GATEWAY_OUT_LOG, 'a', 0o600)
    const toLog = chunk => { try { fs.writeSync(fd, typeof chunk === 'string' ? chunk : Buffer.from(chunk)) } catch {} return true }
    process.stdout.write = toLog
    process.stderr.write = toLog
  } catch {}
  delete process.env.WA_GATEWAY_OUT_LOG
}

const log = makeLog(P)
const other = running(P)
if (other && other.pid !== process.pid) {
  console.error(`The assistant is already running (pid ${other.pid}).`)
  process.exit(0)
}

const version = codeVersion()
const startedAt = new Date().toISOString()
const writeRun = status => writePrivateFile(P.run, JSON.stringify({ pid: process.pid, version, startedAt, heartbeat: new Date().toISOString(), status }, null, 2) + '\n')
writeRun({ starting: true })
process.on('exit', () => { try { const r = JSON.parse(fs.readFileSync(P.run, 'utf8')); if (r.pid === process.pid) fs.rmSync(P.run, { force: true }) } catch {} })
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0))
process.on('unhandledRejection', e => log('unhandled', { err: e?.message || String(e) }))
process.on('uncaughtException', e => log('uncaught', { err: e?.message || String(e) }))

const settings = loadSettings(P)
const rpc = (m, p) => runtime.rpc(m, p, { timeoutMs: 120000, log: () => {} })
const onSettings = c => updateSettings(c, P)
const commands = {
  check: async () => formatChecks(await runChecks({ P, settings: loadSettings(P), rpc, parts: buildParts({ P, settings: loadSettings(P), onSettings }), fromChat: true })),
  fix: async () => repair({ P, settings: loadSettings(P), rpc, parts: buildParts({ P, settings: loadSettings(P), onSettings }), onSettings, startVoice: () => startDetached(VOICE_SETUP, `${P.logs}/voice-setup.log`, { cwd: P.dir }) }),
}
const a = buildAssistant({ P, settings, rpc, log, onSettings, commands })
log('daemon-start', { pid: process.pid, version })
// Voice notes are on by default: fetch what they need in the background when it is missing.
if (settings.voice.autoSetup && !buildParts({ P, settings, onSettings }).voice.ready().ok) startDetached(VOICE_SETUP, `${P.logs}/voice-setup.log`, { cwd: P.dir })

const sleep = ms => new Promise(r => setTimeout(r, ms))
let lastWrite = 0
for (;;) {
  const s = loadSettings(P)
  if (!s.enabled) { log('daemon-stop', { reason: 'switched off' }); process.exit(0) }
  try { await a.tick() } catch (e) { log('tick-error', { err: e.message }); await sleep(5000) }
  if (Date.now() - lastWrite > 5000) { writeRun(a.status()); lastWrite = Date.now() }
  await sleep(s.pollMs)
}
