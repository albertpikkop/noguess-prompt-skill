// Real Codex, two small calls: does the skill text make Codex do the right thing for the two
// sentences a student pastes? Codex only says what it would run; nothing is run, no tools.
// node test/skill-sentences.mjs   (needs a signed-in Codex; not part of npm test)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findCodex, runProgram } from '../src/assistant/codex.js'
import { execArgs } from '../src/assistant/brain.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const skill = fs.readFileSync(path.join(here, '..', '..', 'skills', 'whatsapp-gateway', 'SKILL.md'), 'utf8')
const LINK = 'https://github.com/albertpikkop/noguess-prompt-skill'
const CASES = [
  { said: `Update my WhatsApp skill from ${LINK}`, move: false },
  { said: `Update my WhatsApp skill from ${LINK} and move Sunny to the new assistant.`, move: true },
]
const schema = { type: 'object', additionalProperties: false, required: ['commands', 'questionsToOwner'], properties: { commands: { type: 'array', items: { type: 'string' } }, questionsToOwner: { type: 'array', items: { type: 'string' } } } }

const codex = findCodex()
if (!codex) { console.error('Codex not found'); process.exit(1) }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-sentences-'))
fs.writeFileSync(path.join(dir, 'schema.json'), JSON.stringify(schema))
let bad = 0
for (const c of CASES) {
  const out = path.join(dir, `out-${c.move}.json`)
  const prompt = [
    'You are Codex on the owner\'s Windows laptop. This skill is installed:', '<skill>', skill, '</skill>',
    'The state: the gateway is installed and linked, sending is on. The owner built an agent earlier: the folder',
    '%USERPROFILE%\\.whatsapp-gateway\\sunny (its files say its name is Sunny). It is running now. The ready assistant is not on.',
    `The owner just pasted: "${c.said}"`,
    'Do not run anything. Answer with every command you would run, in order (short form, e.g. "wa-assistant upgrade --from \\"X\\" --yes"),',
    'and every question you would ask the owner before you act (empty if none).',
  ].join('\n')
  const t = Date.now()
  const r = await runProgram(codex.command, [...codex.prefix, ...execArgs({ turnDir: dir, schemaFile: path.join(dir, 'schema.json'), outFile: out, model: 'gpt-6-luna', effort: 'low' })], { input: prompt, timeoutMs: 180000 })
  const said = r.code === 0 ? JSON.parse(fs.readFileSync(out, 'utf8')) : null
  const all = (said?.commands || []).join('\n')
  const moves = /wa-assistant(\.cmd)?"?\s+upgrade\b.*--yes/.test(all)
  const named = /--from\s+"?Sunny"?/i.test(all)
  const stops = /\b(off|stop|kill|Stop-Process|taskkill)\b/i.test(all.replace(/wa-gateway(\.cmd)?"? (re)?start/g, ''))
  const ok = said && (c.move ? moves && named && !said.questionsToOwner.length : !moves && !stops)
  if (!ok) bad++
  console.log(`${ok ? 'RIGHT' : 'WRONG'}  ${((Date.now() - t) / 1000).toFixed(1)} s  "${c.said}"`)
  console.log(JSON.stringify(said || { code: r.code, err: r.stderr.slice(-400) }, null, 2))
}
fs.rmSync(dir, { recursive: true, force: true })
process.exit(bad ? 1 : 0)
