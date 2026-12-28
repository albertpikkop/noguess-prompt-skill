// One Codex call per batch, with the student's own Codex sign-in and plan:
//   codex exec --ephemeral --ignore-user-config -s read-only -C <empty turn folder>
//              --disable shell_tool --disable apps ... -i <photo>... --output-schema <file> -o <file> -
// --ephemeral: Codex keeps no session file (no copy of an ID card in its history).
// --ignore-user-config: no MCP servers and none of the owner's own Codex settings, so this call
// cannot reach WhatsApp or other tools. Shell, browser, computer use, plugins, apps and memories
// are switched off too, so text hidden in a photo cannot make Codex read files on this computer:
// it sees only the prompt and the photos it is given.
// The conversation and memory come from the assistant's own files, so a restart loses nothing.
import fs from 'node:fs'
import path from 'node:path'
import { codeLine } from './words.js'
import { ensurePrivateDir, writePrivateFile } from '../../lib/paths.js'
import { ANSWER_SCHEMA, buildPrompt } from './prompt.js'
import { runProgram, findCodex } from './codex.js'

// Left out (and remembered) when this Codex does not know them; the rest are required.
// --disable is required: without it Codex's shell could read files on this computer.
const OPTIONAL = ['--output-schema', '--no-read-memories', '--ignore-rules', '--model', '--effort']
// A feature this Codex does not know cannot be on, so its name is left out; but a Codex with no
// "shell_tool" switch may well have a shell, so then it is not used at all.
const MUST_SWITCH_OFF = ['shell_tool']
// Every tool Codex could use on this computer. One this Codex does not know is left out (and remembered).
export const DISABLED_FEATURES = ['shell_tool', 'unified_exec', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser', 'image_generation', 'plugins', 'memories', 'apps']

export function execArgs({ turnDir, schemaFile, outFile, images = [], model, effort, dropped = [] }) {
  const has = f => !dropped.includes(f)
  const args = ['exec']
  for (const i of images) args.push('--image', i)
  args.push('--ephemeral', '--ignore-user-config', '--skip-git-repo-check', '--sandbox', 'read-only', '--cd', turnDir)
  if (has('--disable')) for (const f of DISABLED_FEATURES) if (has(`feature:${f}`)) args.push('--disable', f)
  if (has('--no-read-memories')) args.push('--no-read-memories')
  if (has('--ignore-rules')) args.push('--ignore-rules')
  if (model && has('--model')) args.push('--model', model)
  if (effort && has('--effort')) args.push('--effort', effort)
  if (has('--output-schema')) args.push('--output-schema', schemaFile)
  args.push('--output-last-message', outFile, '-')
  return args
}

// Which flag this Codex refused, if any ("unexpected argument '--x' found").
export function refusedFlag(stderr) {
  const m = String(stderr).match(/unexpected argument '(--[a-z-]+)'/i) || String(stderr).match(/unrecognized (?:option|argument) '?(--[a-z-]+)/i)
  return m ? m[1] : null
}

// Which feature name this Codex does not know ("Unknown feature flag: x"), if any.
export function unknownFeature(stderr) {
  return String(stderr).match(/unknown feature(?: flag)?:? '?([a-z0-9_]+)/i)?.[1] || null
}

// What to do after a Codex call that did not answer: the same steps the brain takes, shared with
// the sheet turns. { drop } = run again without that flag or feature, { model } = run again on the
// account's own model, { fail } = stop with that reason, null = no known way around it.
export function retryStep(r, settings) {
  const dropped = settings.codexDroppedFlags || []
  const feature = unknownFeature(r.stderr)
  if (feature && MUST_SWITCH_OFF.includes(feature)) return { fail: 'this Codex cannot switch off its shell, so I do not use it; ask Codex to run "codex update"' }
  if (feature && DISABLED_FEATURES.includes(feature) && !dropped.includes(`feature:${feature}`)) return { drop: `feature:${feature}` }
  const flag = refusedFlag(r.stderr)
  if (flag && OPTIONAL.includes(flag) && !dropped.includes(flag)) return { drop: flag }
  if (flag) return { fail: `this Codex is too old (it does not know ${flag}); ask Codex to run "codex update"` }
  if (settings.model && modelRefused(r.stderr)) return { model: true }
  return null
}

const modelRefused = stderr => /model/i.test(stderr) && /(not supported|does not exist|not found|unknown|not available|invalid)/i.test(stderr)

function fill(o) {
  const x = o && typeof o === 'object' ? o : {}
  return {
    reply: typeof x.reply === 'string' ? x.reply : '',
    unsure: Array.isArray(x.unsure) ? x.unsure.map(String) : [],
    remember: Array.isArray(x.remember) ? x.remember.filter(n => n && typeof n.text === 'string') : [],
    sheetWrites: (Array.isArray(x.sheetWrites) ? x.sheetWrites : x.sheetWrite ? [x.sheetWrite] : []).filter(w => w && typeof w === 'object' && Array.isArray(w.values)).slice(0, 10),
    sendToOther: x.sendToOther && typeof x.sendToOther === 'object' ? x.sendToOther : null,
    voiceReply: x.voiceReply === true, heardUnclear: x.heardUnclear === true, identityDocument: x.identityDocument === true,
  }
}

// The answer from what Codex wrote: the JSON object, or the first {...} in the text when this
// Codex had no --output-schema.
export function parseAnswer(text) {
  const t = String(text || '').trim()
  try { return fill(JSON.parse(t)) } catch {}
  const a = t.indexOf('{')
  const b = t.lastIndexOf('}')
  if (a >= 0 && b > a) { try { return fill(JSON.parse(t.slice(a, b + 1))) } catch {} }
  if (t) return fill({ reply: t })
  throw new Error('Codex gave no answer')
}

// Codex itself is not there: the program is gone (ENOENT), or Node runs a launcher whose files an
// app update took away ("Cannot find module", code MODULE_NOT_FOUND).
export const codexGone = r => (r.code === -1 && /ENOENT/.test(r.stderr)) || /Cannot find module|MODULE_NOT_FOUND/.test(r.stderr || '')

function shortWhy(r) {
  const line = String(r.stderr || '').split(/\r?\n/).map(s => s.trim()).filter(s => !codeLine(s) && /error|not|fail|limit|stopped|sign/i.test(s)).at(-1)
  return (line || `Codex stopped (exit ${r.code})`).replace(/\s+/g, ' ').slice(0, 200)
}

export class CodexBrain {
  constructor({ codex, settings, P, run = runProgram, onSettings = () => {}, find = findCodex }) {
    Object.assign(this, { codex, settings, P, run, onSettings, find })
  }

  // Codex again, wherever it is now (an app update can move it): the saved path first, then the
  // usual places.
  locate() {
    return this.find({ settings: this.settings }) || (this.settings.codexPath ? this.find({ settings: { ...this.settings, codexPath: '' } }) : null)
  }

  drop(what) {
    this.settings = { ...this.settings, codexDroppedFlags: [...this.settings.codexDroppedFlags, what] }
    this.onSettings({ codexDroppedFlags: this.settings.codexDroppedFlags })
  }

  async answer(input) {
    if (!this.codex) this.codex = this.locate()
    if (!this.codex) throw new Error('Codex was not found on this computer')
    ensurePrivateDir(this.P.turns)
    const turnDir = fs.mkdtempSync(path.join(this.P.turns, 'turn-'))
    try {
      const schemaFile = path.join(turnDir, 'answer-schema.json')
      const outFile = path.join(turnDir, 'answer.json')
      writePrivateFile(schemaFile, JSON.stringify(ANSWER_SCHEMA))
      const prompt = buildPrompt(input)
      for (let attempt = 0; attempt < 4 + DISABLED_FEATURES.length; attempt++) {
        const args = execArgs({ turnDir, schemaFile, outFile, images: input.images, model: this.settings.model, effort: this.settings.effort, dropped: this.settings.codexDroppedFlags })
        const r = await this.run(this.codex.command, [...this.codex.prefix, ...args], { input: prompt, timeoutMs: this.settings.codexTimeoutMs, cwd: turnDir })
        if (r.code === 0 && fs.existsSync(outFile)) return parseAnswer(fs.readFileSync(outFile, 'utf8'))
        if (codexGone(r)) {
          const again = this.locate()
          if (again && again.file !== this.codex.file) { this.codex = again; continue }
          this.codex = null
          throw new Error('Codex was not found on this computer')
        }
        const feature = unknownFeature(r.stderr)
        if (feature && MUST_SWITCH_OFF.includes(feature)) throw new Error(`this Codex cannot switch off its shell, so I do not use it; ask Codex to run "codex update"`)
        if (feature && DISABLED_FEATURES.includes(feature) && !this.settings.codexDroppedFlags.includes(`feature:${feature}`)) {
          this.drop(`feature:${feature}`)
          continue
        }
        const flag = refusedFlag(r.stderr)
        if (flag && OPTIONAL.includes(flag) && !this.settings.codexDroppedFlags.includes(flag)) {
          this.drop(flag)
          continue
        }
        if (flag) throw new Error(`this Codex is too old (it does not know ${flag}); ask Codex to run "codex update"`)
        if (this.settings.model && modelRefused(r.stderr)) {
          this.settings = { ...this.settings, model: '', effort: '' }
          this.onSettings({ model: '', effort: '' })
          continue
        }
        throw new Error(shortWhy(r))
      }
      throw new Error('Codex did not answer')
    } finally {
      fs.rmSync(turnDir, { recursive: true, force: true })
    }
  }
}
