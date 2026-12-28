// Where the assistant keeps its files, and its settings. No dependencies.
// Everything lives in <gateway folder>/assistant: memory.md (the owner's to read and edit),
// conversation.jsonl, state.json, settings.json, sheets.json, voice/ and logs/.
import fs from 'node:fs'
import path from 'node:path'
import { gatewayHome, ensurePrivateDir, writePrivateFile } from '../../lib/paths.js'

export const FOLDER = 'assistant'

export function assistantPaths(home = gatewayHome()) {
  const dir = path.join(home, FOLDER)
  return {
    gatewayHome: home,
    dir,
    memory: path.join(dir, 'memory.md'),
    conversation: path.join(dir, 'conversation.jsonl'),
    state: path.join(dir, 'state.json'),
    settings: path.join(dir, 'settings.json'),
    sheets: path.join(dir, 'sheets.json'),
    sheetScript: path.join(dir, 'sheet-script.gs'),
    run: path.join(dir, 'run.json'),
    lock: path.join(dir, 'run.lock'),
    turns: path.join(dir, 'turns'),
    voice: path.join(dir, 'voice'),
    logs: path.join(dir, 'logs'),
    log: path.join(dir, 'logs', 'assistant.log'),
    outLog: path.join(dir, 'logs', 'assistant.out.log'),
  }
}

// What the owner gets without asking. `model` and `effort` keep each turn small on the plan;
// an empty model means Codex's own default.
export const SETTINGS_DEFAULTS = Object.freeze({
  enabled: false,
  name: 'Assistant',
  // Messages the owner sends within this many seconds of each other are answered together.
  groupSeconds: 4,
  // Poll the gateway this often for new messages in the owner's own chat.
  pollMs: 1500,
  // Say "working on it" when an answer takes longer than this.
  slowNoticeMs: 8000,
  codexPath: '',
  model: 'gpt-6-luna',
  effort: 'low',
  // Flags this Codex did not know; they are left out from then on.
  codexDroppedFlags: [],
  codexTimeoutMs: 180000,
  // autoSetup: download what voice notes need by itself (about 640 MB, once).
  voice: { model: '', language: 'auto', whisperPath: '', threads: 4, autoSetup: true, sayVoice: 'Lekha' },
  // Delete a photo the assistant fetched once the turn is over, when it was an ID card or
  // another person's document. The photo stays in WhatsApp itself.
  deleteDocumentPhotos: true,
})

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over
  const out = { ...base }
  for (const [k, v] of Object.entries(over || {})) out[k] = k in base ? merge(base[k], v) : v
  return out
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw new Error(`${path.basename(file)} is not valid JSON (${file}): ${e.message}`)
  }
}

// A record the assistant writes itself (settings.json, state.json). Only text that is not JSON
// counts as damage (a cut-off write, a bad hand edit): that file is kept aside as
// <name>.damaged-<time>, said on stderr, and the copy of the last save (<name>.bak) is put back.
// Any other read error (Windows gives EPERM for a moment while a file is replaced, a virus scan
// can too) is tried again and then thrown as before; it never moves a file. With no good copy at
// all, it is thrown too: never a silent fall back to the defaults (which mean "switched off").
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export function readRecord(file, fallback, { read = f => fs.readFileSync(f, 'utf8') } = {}) {
  let text
  for (let i = 0; ; i++) {
    try { text = read(file); break } catch (e) {
      if (e.code === 'ENOENT') return fallback
      if (i >= 5) throw new Error(`${path.basename(file)} could not be read (${file}): ${e.message}`)
      pause(50)
    }
  }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')) } catch (e) {
    let good = null, value
    try { good = read(`${file}.bak`); value = JSON.parse(good.replace(/^\uFEFF/, '')) } catch { good = null }
    if (good === null) throw new Error(`${path.basename(file)} is not valid JSON (${file}): ${e.message}`)
    const aside = `${file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`
    try { fs.renameSync(file, aside) } catch {}
    writePrivateFile(file, good)
    process.stderr.write(`${path.basename(file)} could not be read; kept as ${aside}, the copy of the last save is back in its place.\n`)
    return value
  }
}

// Write a record, then the same text as <name>.bak: a copy of the last save, from the first save on.
export function writeRecord(file, data) {
  writePrivateFile(file, data)
  try { writePrivateFile(`${file}.bak`, data) } catch {}
}

// Codex options that keep its tools off are never dropped, even when an earlier version saved
// them as dropped: without them Codex would run with its shell on.
const NEVER_DROPPED = new Set(['--disable', 'feature:shell_tool'])

export function loadSettings(P = assistantPaths()) {
  const s = merge(structuredClone(SETTINGS_DEFAULTS), readRecord(P.settings, {}) || {})
  return { ...s, codexDroppedFlags: (s.codexDroppedFlags || []).filter(f => !NEVER_DROPPED.has(f)) }
}

export function saveSettings(settings, P = assistantPaths()) {
  ensurePrivateDir(P.dir)
  writeRecord(P.settings, JSON.stringify(settings, null, 2) + '\n')
  return settings
}

// Returns a new settings object with `change` applied and saved.
export function updateSettings(change, P = assistantPaths()) {
  return saveSettings(merge(loadSettings(P), change), P)
}

export function ensureFolders(P = assistantPaths()) {
  for (const d of [P.dir, P.turns, P.voice, P.logs]) ensurePrivateDir(d)
  return P
}

// One line per event, no message text: ids, timings and errors only.
export function makeLog(P = assistantPaths()) {
  return (event, fields = {}) => {
    try {
      ensurePrivateDir(P.logs)
      fs.appendFileSync(P.log, JSON.stringify({ t: new Date().toISOString(), event, ...fields }) + '\n', { mode: 0o600 })
    } catch {}
  }
}
