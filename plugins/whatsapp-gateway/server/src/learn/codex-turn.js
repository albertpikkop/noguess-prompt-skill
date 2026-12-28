// One Codex turn that answers with JSON to a given schema, locked down exactly like the
// assistant's own turns (brain.js): no session kept, no owner config or MCP servers, read-only,
// every tool switched off, an empty folder. Flags this Codex does not know are left out, as the
// assistant already found them.
import fs from 'node:fs'
import path from 'node:path'
import { ensurePrivateDir, writePrivateFile } from '../../lib/paths.js'
import { execArgs, retryStep } from '../assistant/brain.js'
import { runProgram } from '../assistant/codex.js'

export async function jsonTurn({ codex, settings, P, schema, prompt, run = runProgram, timeoutMs }) {
  if (!codex) throw new Error('Codex was not found on this computer')
  ensurePrivateDir(P.turns)
  const turnDir = fs.mkdtempSync(path.join(P.turns, 'learn-'))
  const dropped = [...(settings.codexDroppedFlags || [])]
  try {
    const schemaFile = path.join(turnDir, 'schema.json')
    const outFile = path.join(turnDir, 'out.json')
    writePrivateFile(schemaFile, JSON.stringify(schema))
    // The same retry rules as the assistant's own turns (brain.js retryStep): only optional flags and
    // features may be left out, never --disable or shell_tool, so tools never come on.
    let model = settings.model
    for (let attempt = 0; attempt < 16; attempt++) {
      const args = execArgs({ turnDir, schemaFile, outFile, model, effort: settings.effort, dropped })
      const r = await run(codex.command, [...codex.prefix, ...args], { input: prompt, timeoutMs: timeoutMs || settings.codexTimeoutMs, cwd: turnDir })
      if (r.code === 0 && fs.existsSync(outFile)) return parseJson(fs.readFileSync(outFile, 'utf8'))
      const step = retryStep(r, { ...settings, model, codexDroppedFlags: dropped })
      if (step?.fail) throw new Error(step.fail)
      if (step?.drop) { dropped.push(step.drop); continue }
      if (step?.model) { model = ''; continue }
      throw new Error(String(r.stderr || `Codex stopped (exit ${r.code})`).trim().split(/\r?\n/).at(-1).slice(0, 200))
    }
    throw new Error('Codex did not answer')
  } finally { fs.rmSync(turnDir, { recursive: true, force: true }) }
}

export function parseJson(text) {
  const t = String(text || '').trim()
  try { return JSON.parse(t) } catch {}
  const a = t.indexOf('{')
  const b = t.lastIndexOf('}')
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1))
  throw new Error('Codex gave no lessons')
}
