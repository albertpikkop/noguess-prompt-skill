// "Check yourself": every part of the assistant tested, the result in plain words, and what to
// do about anything missing. The same check answers "wa-assistant check" in a terminal and
// "check yourself" in the owner's own chat.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loginStatus, runProgram } from './codex.js'
import { running } from './control.js'
import { hasAutostart } from './autostart.js'
import { loadState } from './state.js'
import { findOwnAgents, movedAgentDirs } from './upgrade.js'

export const VOICE_CHECK_CLIP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'voice-check.ogg')
const VOICE_CHECK_WORDS = ['नमस्ते', 'तीन', 'ऑर्डर', 'आर्डर', 'namaste', 'order', 'teen']

const ok = (part, say) => ({ part, ok: true, say })
const bad = (part, say, fix) => ({ part, ok: false, say, fix })

async function whatsapp(rpc) {
  let st
  try { st = await rpc('status', {}) } catch (e) {
    // The assistant never starts the gateway itself (only the gateway's own starters do).
    if (/not running/i.test(e.message)) return [bad('WhatsApp', 'The WhatsApp gateway is not running on this computer.', 'Restart the computer (with the assistant on, it starts by itself at login), or ask Codex: "start my WhatsApp gateway".')]
    return [bad('WhatsApp', `The WhatsApp gateway does not answer (${e.message}).`, 'Ask Codex: "restart my WhatsApp gateway".')]
  }
  const out = []
  if (st.state === 'open') out.push(ok('WhatsApp', 'WhatsApp is linked and connected.'))
  else if (!st.linked) out.push(bad('WhatsApp', 'WhatsApp is not linked to this computer.', 'Ask Codex: "link my WhatsApp".'))
  else out.push(bad('WhatsApp', `WhatsApp is linked but not connected right now (${st.state}).`, 'Keep the computer online; it reconnects by itself. Still not after a few minutes: ask Codex "restart my WhatsApp gateway".'))
  out.push(st.sending?.enabled ? ok('Sending', 'Sending is on, so I can answer in your own chat.')
    : bad('Sending', 'Sending is off, so I cannot answer in your own chat.', 'In a terminal, type: wa-gateway sending on  (only you can switch it on).'))
  if (st.state === 'open') out.push(st.sending?.selfChat?.length ? ok('Your own chat', 'I know your own chat ("Message yourself").') : bad('Your own chat', 'I do not know your own chat yet.', 'Wait a minute after WhatsApp connects, then check again.'))
  return out
}

async function codex(parts, { quick, codexRun }) {
  if (!parts.codex) return [bad('Codex', 'I cannot find Codex on this computer.', 'Install Codex and sign in with ChatGPT, or tell Codex: "switch on my WhatsApp assistant" so it gives its own path.')]
  const login = await loginStatus(parts.codex, codexRun)
  if (!login.ok) return [bad('Codex', login.why, 'Open Codex and sign in with your ChatGPT account.')]
  const out = [ok('Codex', 'Codex is here and signed in with your ChatGPT plan.')]
  if (quick) return out
  const t = Date.now()
  try {
    const a = await parts.brain.answer({ items: [{ kind: 'text', text: 'This is a self-check. Reply with the single word OK.' }], images: [], memory: '', conversation: [] })
    out.push(a.reply ? ok('Codex answers', `Codex answered in ${Math.round((Date.now() - t) / 1000)} s.`) : bad('Codex answers', 'Codex gave an empty answer.', 'Try again in a minute.'))
  } catch (e) { out.push(bad('Codex answers', `Codex did not answer: ${e.message}.`, 'Try again in a minute; a usage limit clears by itself.')) }
  return out
}

async function voiceIn(parts, { quick, codexRun = runProgram }) {
  // WhatsApp voice notes need no ffmpeg (they are decoded in Node); the test note proves it.
  const v = parts.voice
  const r = v.ready()
  if (!r.ok) return [bad('Voice notes', `Voice notes are not set up yet (missing ${r.missing.join(' and ')}).`, 'Say "fix yourself" here, or ask Codex to run: wa-assistant voice setup')]
  if (quick) return [ok('Voice notes', `Voice notes: ready (${v.modelName()}).`)]
  const t = Date.now()
  try {
    const h = await v.transcribe(VOICE_CHECK_CLIP, { seconds: 3 })
    const secs = Math.round((Date.now() - t) / 100) / 10
    const heard = VOICE_CHECK_WORDS.some(w => h.text.toLowerCase().includes(w.toLowerCase()))
    return [heard ? ok('Voice notes', `Voice notes work: a 3-second test note took ${secs} s ("${h.text}").`) : bad('Voice notes', `The test voice note came out wrong ("${h.text}").`, 'Say "fix yourself" to download the speech model again.')]
  } catch (e) { return [bad('Voice notes', `Voice notes failed: ${e.message}.`, 'Say "fix yourself", or ask Codex to run: wa-assistant voice setup')] }
}

async function voiceOut(parts, { quick }) {
  const e = parts.voice.ttsEngine()
  if (!e) return [bad('Spoken answers', 'This computer has no voice for spoken answers; I answer in text.', 'Nothing to do: text answers work.')]
  if (quick) return [ok('Spoken answers', 'Spoken answers: the computer\'s own voice.')]
  try {
    const r = await parts.voice.speak('नमस्ते')
    fs.rmSync(r.file, { force: true })
    const hindi = /hi-|lekha|kalpana|hemant|swara/i.test(r.voice || (e.kind === 'say' ? 'Lekha' : ''))
    return [hindi ? ok('Spoken answers', `Spoken answers work (${r.voice || 'Lekha'}).`)
      : bad('Spoken answers', `Spoken answers work, but with ${r.voice || 'an English voice'}: Hindi will sound wrong.`, 'For a Hindi voice: Windows Settings > Time & language > Language & region > Add a language > Hindi, with "Text-to-speech" ticked. Then check again.')]
  } catch (err) { return [bad('Spoken answers', `Spoken answers failed: ${err.message}.`, 'Text answers still work.')] }
}

async function memoryAndSheets(parts, { quick }) {
  const out = []
  const text = parts.memory.read()
  out.push(text ? ok('Memory', `Memory file is readable (${(text.match(/^- /gm) || []).length} lines of notes): ${parts.memory.P.memory}`) : bad('Memory', 'The memory file is missing.', 'Ask Codex to run: wa-assistant on'))
  const list = parts.sheets.list()
  if (!list.length) out.push(ok('Sheets', 'No Google Sheet connected yet (only needed to write rows).'))
  for (const sh of list) {
    if (quick) { out.push(ok('Sheets', `Sheet "${sh.name}" is connected.`)); continue }
    if (sh.via === 'drive') {
      try {
        const info = await parts.sheets.drive.read(sh)
        out.push(ok('Sheets', `Sheet "${info.name}" answers through Google Drive in Codex (tabs: ${info.tabs.map(t => t.name).join(', ')}).`))
      } catch (e) { out.push(bad('Sheets', `Sheet "${sh.name}" does not answer through Google Drive in Codex: ${e.message}.`, 'Open the Codex app on the computer and check that Google Drive is connected (Settings > Apps), then write here: check yourself')) }
      continue
    }
    try {
      const full = parts.sheets.data().sheets.find(s => s.id === sh.id)
      const info = await parts.sheets.call(full.scriptUrl, { op: 'info' })
      out.push(ok('Sheets', `Sheet "${info.name}" answers (tabs: ${info.tabs.map(t => t.name).join(', ')}).`))
    } catch (e) { out.push(bad('Sheets', `Sheet "${sh.name}" does not answer: ${e.message}.`, 'Ask Codex: "connect my sheet to my WhatsApp assistant" and paste the script again.')) }
  }
  return out
}

function runningParts(P, settings, { fromChat }) {
  const out = []
  const state = loadState(P, Date.now())
  if (state.paused) out.push(bad('One assistant', state.paused.why, 'Stop the other assistant, then ask Codex to run: wa-assistant on'))
  // A folder whose assistant was moved here (and not moved back) stays, but is not a second one.
  const moved = movedAgentDirs(P)
  const own = findOwnAgents(P.gatewayHome).filter(o => !moved.has(o.dir))
  if (own.length) out.push(bad('One assistant', `Another assistant folder is here: ${own.map(o => o.name).join(', ')}. If it still answers, two would answer you.`, 'Ask Codex: "upgrade my WhatsApp assistant" (it copies the old one first, and there is a way back).'))
  if (fromChat) return out
  if (!settings.enabled) out.push(bad('Switched on', 'The assistant is switched off.', 'Ask Codex: "switch on my WhatsApp assistant".'))
  else if (!running(P)) out.push(bad('Running', 'The assistant is switched on but not running.', 'Ask Codex to run: wa-assistant start'))
  else out.push(ok('Running', 'The assistant is running.'))
  out.push(hasAutostart() ? ok('Starts with the computer', 'It starts by itself when you log in.') : bad('Starts with the computer', 'It does not start by itself when you log in.', 'Ask Codex to run: wa-assistant on'))
  return out
}

export async function runChecks({ P, settings, rpc, parts, quick = false, fromChat = false, codexRun = runProgram }) {
  const node = Number(process.versions.node.split('.')[0]) >= 20 ? [ok('Node.js', `Node.js ${process.version}.`)] : [bad('Node.js', `Node.js ${process.version} is too old.`, 'Install the LTS from nodejs.org.')]
  const groups = await Promise.all([
    whatsapp(rpc), codex(parts, { quick, codexRun }), voiceIn(parts, { quick, codexRun }), voiceOut(parts, { quick }), memoryAndSheets(parts, { quick }),
  ])
  return [...node, ...groups.flat(), ...runningParts(P, settings, { fromChat })]
}

export function formatChecks(results) {
  const lines = results.map(r => (r.ok ? `✅ ${r.say}` : `❌ ${r.say}\n   What to do: ${r.fix}`))
  const missing = results.filter(r => !r.ok).length
  lines.push(missing ? `${missing} ${missing === 1 ? 'part needs' : 'parts need'} attention (above). Everything else works.` : 'Every part works.')
  return lines.join('\n')
}
