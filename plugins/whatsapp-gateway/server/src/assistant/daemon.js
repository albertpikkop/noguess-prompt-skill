// The background assistant: one per computer. Started by "wa-assistant on", at login, and when
// an agent starts the WhatsApp tools. Uses only Node itself and the gateway's local service.
import fs from 'node:fs'
import { writePrivateFile } from '../../lib/paths.js'
import { redact } from './redact.js'
import { gatewayRpc } from './gateway-rpc.js'
import * as runtime from '../../lib/runtime.js'
import { assistantPaths, ensureFolders, loadSettings, updateSettings, makeLog } from './home.js'
import { running, codeVersion, startDetached, VOICE_SETUP } from './control.js'
import { buildAssistant, buildParts } from './wire.js'
import { runChecks, formatChecks } from './check.js'
import { repair } from './repair.js'
import { startUpdates } from '../update/hook.js'
import { Learner } from '../learn/learner.js'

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
const sleep = ms => new Promise(r => setTimeout(r, ms))
// Two started at the same moment (login start and the agent's tools): both write, then each looks
// again; the one whose number is not in the record leaves. No lock file that could stop a start.
const otherOwner = () => { const r = running(P); return r && r.pid !== process.pid ? r : null }
writeRun({ starting: true })
await sleep(1500)
if (otherOwner()) { console.error(`The assistant is already running (pid ${otherOwner().pid}).`); process.exit(0) }
writeRun({ starting: true })
// Turn folders left by a run that was stopped mid-turn (they may hold a photo or a voice note).
for (const f of fs.existsSync(P.turns) ? fs.readdirSync(P.turns) : []) fs.rmSync(`${P.turns}/${f}`, { recursive: true, force: true })
process.on('exit', () => { try { const r = JSON.parse(fs.readFileSync(P.run, 'utf8')); if (r.pid === process.pid) fs.rmSync(P.run, { force: true }) } catch {} })
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0))
process.on('unhandledRejection', e => log('unhandled', { err: e?.message || String(e) }))
process.on('uncaughtException', e => log('uncaught', { err: e?.message || String(e) }))

const settings = loadSettings(P)
const rpc = gatewayRpc(runtime)
const onSettings = c => updateSettings(c, P)
const commands = {
  check: async () => formatChecks(await runChecks({ P, settings: loadSettings(P), rpc, parts: buildParts({ P, settings: loadSettings(P), onSettings }), fromChat: true })),
  fix: async () => repair({ P, settings: loadSettings(P), rpc, parts: buildParts({ P, settings: loadSettings(P), onSettings }), onSettings, startVoice: () => startDetached(VOICE_SETUP, `${P.logs}/voice-setup.log`, { cwd: P.dir }) }),
}
const a = buildAssistant({ P, settings, rpc, log, onSettings, commands })
// Self-update: once a day while the owner is not chatting, and "update yourself" / "stop updates".
const updates = startUpdates({ P, log, say: t => a.say(t), busy: () => !!(a.state.inflight || (a.pending && Date.now() - a.pending.at < 30 * 60 * 1000)) })
commands.text = t => updates.command(t)
// The learning loop: its night's work runs alongside the answers (started, not waited for).
const learner = new Learner({ P, brain: a.brain, memory: a.memory, codex: buildParts({ P, settings, onSettings }).codex, settings, log })
commands.learn = t => learner.command(t)
log('daemon-start', { pid: process.pid, version })
// Voice notes are on by default: fetch what they need in the background when it is missing.
if (settings.voice.autoSetup && !buildParts({ P, settings, onSettings }).voice.ready().ok) startDetached(VOICE_SETUP, `${P.logs}/voice-setup.log`, { cwd: P.dir })

// The heartbeat goes on during a long Codex turn too.
setInterval(() => {
  const other = otherOwner()
  if (other) { log('daemon-stop', { reason: 'another assistant', pid: other.pid }); process.exit(0) }
  writeRun(a.status())
}, 5000)
for (;;) {
  const s = loadSettings(P)
  if (!s.enabled) { log('daemon-stop', { reason: 'switched off' }); process.exit(0) }
  try { await a.tick() } catch (e) { log('tick-error', { err: redact(e.message) }); await sleep(5000) }
  try { learner.idle({ say: t => a.say(t), busy: !!a.state.inflight || !!a.state.paused || (!!a.pending && Date.now() - a.pending.at < 30 * 60 * 1000) }) } catch (e) { log('learn-error', { err: e.message }) }
  await sleep(s.pollMs)
}
