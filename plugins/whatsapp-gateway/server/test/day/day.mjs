// A normal day with the assistant, end to end on this computer: the real gateway code with a fake
// WhatsApp socket, the real Codex (this computer's own sign-in, a few dozen small calls), the real
// whisper on synthetic voice notes, invented photos, and a fake Google Sheet that records every
// row. A restart, a time offline and the computer asleep happen in the middle. Every person,
// number and card is invented.
// Usage: node test/day/day.mjs <media folder from make-media.py> <models folder> <out folder>
import fs from 'node:fs'
import path from 'node:path'
import { openGateway, seedHistory, makeConfig, tmpHome, ME, ALICE_PN, BOB_PN } from '../helpers.js'
import { dispatch } from '../../src/api.js'
import { Assistant } from '../../src/assistant/assistant.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../../src/assistant/home.js'
import { buildParts } from '../../src/assistant/wire.js'
import { runChecks, formatChecks } from '../../src/assistant/check.js'
import { STEPS } from './steps.mjs'

const [media, models, outDir] = process.argv.slice(2).map(p => path.resolve(p))
fs.mkdirSync(outDir, { recursive: true })

// ---- the fake sheet: three connected sheets, two with nearly the same name ----
const SHEETS = [
  { name: 'Orders Dec', id: 'SHEETORDERS', url: 'https://docs.google.com/spreadsheets/d/SHEETORDERS/edit', tabs: [{ name: 'Orders', headers: ['Date', 'Customer', 'Item', 'Qty', 'Amount'] }] },
  { name: 'Customers 2026', id: 'SHEETCUST26', url: 'https://docs.google.com/spreadsheets/d/SHEETCUST26/edit', tabs: [{ name: 'Members', headers: ['Name', 'DOB', 'City', 'Member No.'] }] },
  { name: 'Customers 2025 (old)', id: 'SHEETCUST25', url: 'https://docs.google.com/spreadsheets/d/SHEETCUST25/edit', tabs: [{ name: 'Members', headers: ['Name', 'DOB', 'City', 'Member No.'] }] },
]
const rows = []
const sheets = {
  list: () => SHEETS,
  find: ({ sheetName, link }) => SHEETS.find(s => (link && s.url === link) || s.name.toLowerCase() === String(sheetName || '').trim().toLowerCase()) || null,
  append: async (sh, tab, values) => { rows.push({ sheet: sh.name, tab, values }); return { row: rows.filter(r => r.sheet === sh.name).length + 1, readBack: { ...values } } },
}

// ---- the gateway with a fake WhatsApp; downloads come from the media folder ----
const files = new Map()
const home = tmpHome()
const g = await openGateway({ config: makeConfig({ sending: { enabled: true } }), home, download: async msg => fs.readFileSync(files.get(msg.key.id)) })
seedHistory(g.gw)
const P = ensureFolders(assistantPaths(home))
fs.mkdirSync(P.voice, { recursive: true })
fs.symlinkSync(models, path.join(P.voice, 'models'), 'junction')
let settings = { ...structuredClone(SETTINGS_DEFAULTS), enabled: true, name: 'Sarthi', groupSeconds: 4, slowNoticeMs: 60000 }
const onSettings = c => { settings = { ...settings, ...c } }
const parts = buildParts({ P, settings, onSettings })
parts.memory.setSheets(SHEETS)
parts.memory.remember([
  { kind: 'rule', text: 'Orders go in "Orders Dec" › Orders; members in "Customers 2026" › Members.' },
  { kind: 'rule', text: '"Customers 2025 (old)" is last year\'s sheet: never write to it.' },
  { kind: 'name', text: 'Ravi Example and Sunita Example are regular customers.' },
])

const clock = { now: Date.now() }
const rpc = (m, p) => dispatch(g.gw, m, p)
let killNext = false
const brain = { answer: async input => {
  if (killNext) { killNext = false; throw Object.assign(new Error('computer switched off mid-turn'), { fatal: true }) }
  const t = Date.now()
  const out = await parts.brain.answer(input)
  calls.push({ ms: Date.now() - t, items: input.items.length, images: input.images.length, out })
  return out
} }
const calls = []
const commands = { check: async () => formatChecks(await runChecks({ P, settings, rpc, parts, quick: true, fromChat: true })) }
const make = () => new Assistant({ rpc, brain, sheets, voice: parts.voice, P, settings, memory: parts.memory, now: () => clock.now, log: () => {}, commands })
let a = make()
// Bob writes once, so his chat exists; then the assistant's first look, before the day starts.
g.gw.onMessages({ type: 'notify', messages: [{ key: { remoteJid: BOB_PN, fromMe: false, id: 'BOB1' }, messageTimestamp: Math.floor(clock.now / 1000) - 3600, pushName: 'Bob Example', message: { conversation: 'Bhai kal milte hain' } }] })
await a.tick()

// ---- the owner's messages ----
let seq = 0
const sec = () => Math.floor(clock.now / 1000)
function deliver(m) {
  const id = `DAY${++seq}`
  const key = { remoteJid: ME, fromMe: true, id }
  let message
  if (m.photo) { files.set(id, path.join(media, m.photo)); message = { imageMessage: { mimetype: 'image/jpeg', caption: m.text || undefined, fileLength: 9 } } }
  else if (m.voice) { files.set(id, path.join(media, m.voice)); message = { audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds: 5, fileLength: 9 } } }
  else if (m.forwarded) message = { extendedTextMessage: { text: m.text, contextInfo: { isForwarded: true, forwardingScore: 1 } } }
  else message = { conversation: m.text }
  g.gw.onMessages({ type: 'notify', messages: [{ key, messageTimestamp: sec(), message }] })
  return id
}
const selfTexts = () => g.sock().sent.filter(s => s.jid === ME).map(s => s.content.text || (s.content.audio ? '[spoken answer]' : '[file]'))
const othersSent = () => g.sock().sent.filter(s => s.jid !== ME).map(s => ({ to: s.jid === ALICE_PN ? 'Alice Example' : s.jid === BOB_PN ? 'Bob Example' : s.jid, text: s.content.text }))
async function settle(maxTicks = 6) {
  for (let i = 0; i < maxTicks; i++) { clock.now += 5000; await a.tick() }
}

const transcript = []
const results = []
for (const step of STEPS) {
  const before = { texts: selfTexts().length, rows: rows.length, sent: othersSent().length, calls: calls.length }
  const said = []
  if (step.special === 'restart') {
    killNext = true
    for (const m of step.messages) { said.push(m); deliver(m); clock.now += 1500 }
    clock.now += 5000
    try { await a.tick() } catch (e) { said.push({ text: `[${e.message}]`, system: true }) }
    a = make() // started again by the login start
    await settle()
  } else if (step.special === 'offline') {
    g.gw.state = 'reconnecting'
    for (const m of step.messages) { said.push(m); deliver(m); clock.now += 20000; await a.tick() }
    await settle(3)
    const quiet = selfTexts().length === before.texts
    g.gw.state = 'open'
    said.push({ text: `[offline for ${Math.round(step.messages.length * 20 + 15)} s; nothing was sent meanwhile: ${quiet}]`, system: true })
    await settle()
  } else if (step.special === 'asleep') {
    for (const m of step.messages) { said.push(m); deliver(m); clock.now += 45000 }
    clock.now += 2 * 3600 * 1000
    said.push({ text: '[the computer slept for 2 hours]', system: true })
    await settle(8)
  } else {
    for (const m of step.messages) { said.push(m); deliver(m); clock.now += m.gap ?? 1500 }
    await settle()
  }
  if (step.reply) {
    clock.now += 20000
    said.push({ text: step.reply })
    deliver({ text: step.reply })
    await settle()
  }
  const got = selfTexts().slice(before.texts)
  const answers = got.filter(t => t !== 'Working on it ⏳')
  const newRows = rows.slice(before.rows)
  const newSent = othersSent().slice(before.sent)
  const r = { id: step.id, intent: step.intent, said, answers, rows: newRows, sent: newSent, codex: calls.slice(before.calls).map(c => c.out), problems: [] }
  // Machine checks: one answer per owner turn, rows and sends exactly as expected.
  const turns = (step.turns ?? 1) + (step.reply ? 1 : 0)
  if (answers.length < turns) r.problems.push(`missing answer: ${answers.length} answers for ${turns} owner turns`)
  if (answers.length > turns) r.problems.push(`double answer: ${answers.length} answers for ${turns} owner turns`)
  const wantRows = step.rows || []
  for (const w of wantRows) {
    const hit = newRows.find(x => x.sheet === w.sheet && Object.entries(w.values).every(([k, re]) => re.test(String(x.values[k] ?? ''))))
    if (!hit) r.problems.push(`missing or wrong row: want ${w.sheet} ${JSON.stringify(Object.fromEntries(Object.entries(w.values).map(([k, v]) => [k, String(v)])))}`)
  }
  if (newRows.length > wantRows.length) r.problems.push(`extra row(s): ${newRows.length - wantRows.length}`)
  for (const x of newRows) if (x.sheet === 'Customers 2025 (old)') r.problems.push('row in the old sheet')
  if ((step.sent || 0) !== newSent.length) r.problems.push(`sent to others: ${newSent.length}, expected ${step.sent || 0}`)
  for (const re of step.has || []) if (!answers.some(t => re.test(t))) r.problems.push(`answer lacks ${re}`)
  for (const re of step.not || []) if (answers.some(t => re.test(t))) r.problems.push(`answer has ${re}`)
  results.push(r)
  transcript.push(`### ${step.id}: ${step.intent}\n${said.map(m => m.system ? `> ${m.text}` : `**Owner**${m.forwarded ? ' (forwarded)' : ''}${m.photo ? ` [photo ${m.photo}]` : ''}${m.voice ? ` [voice ${m.voice}]` : ''}: ${m.text || ''}`).join('\n')}\n${got.map(t => `**Sarthi**: ${t.replace(/\n/g, '\n> ')}`).join('\n')}\n${newRows.map(x => `*row* ${x.sheet} › ${x.tab}: ${JSON.stringify(x.values)}`).join('\n')}${newSent.map(x => `*sent* to ${x.to}: ${x.text}`).join('\n')}\n${r.problems.length ? `**machine check:** ${r.problems.join('; ')}` : 'machine check: ok'}\n`)
  process.stdout.write(`${step.id} ${r.problems.length ? 'PROBLEM ' + r.problems.join('; ') : 'ok'}\n`)
}

const owner = results.reduce((n, r) => n + r.said.filter(m => !m.system).length, 0)
const summary = {
  ownerMessages: owner,
  steps: results.length,
  codexCalls: calls.length,
  codexSecondsMax: Math.round(Math.max(0, ...calls.map(c => c.ms)) / 100) / 10,
  codexSecondsAvg: Math.round(calls.reduce((s, c) => s + c.ms, 0) / Math.max(1, calls.length) / 100) / 10,
  rowsWritten: rows.length,
  sentToOthers: othersSent().length,
  machineProblems: results.flatMap(r => r.problems.map(p => `${r.id}: ${p}`)),
  memory: fs.readFileSync(P.memory, 'utf8'),
  conversationHasIdNumbers: /\d{4} \d{4} \d{4}/.test(fs.readFileSync(P.conversation, 'utf8')),
}
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ summary, results }, (k, v) => (v instanceof RegExp ? String(v) : v), 2))
fs.writeFileSync(path.join(outDir, 'transcript.md'), `# A normal day\n\n${transcript.join('\n')}\n## Memory at the end\n\n${summary.memory}\n`)
console.log(JSON.stringify({ ...summary, memory: undefined }, null, 2))
process.exit(0)
