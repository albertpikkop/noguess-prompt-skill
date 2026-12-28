// memory.md: a small plain file the owner can read and edit (the assistant's name, which sheet
// is right, how rows look, names, rules, corrections), and conversation.jsonl: the running
// conversation, newest lines only. Both survive a restart. ID numbers are never written.
import fs from 'node:fs'
import { writePrivateFile } from '../../lib/paths.js'
import { redact } from './redact.js'

export const SECTIONS = Object.freeze({
  business: 'About the business',
  sheets: 'Sheets (set by the assistant when you connect one)',
  row_format: 'How rows look',
  name: 'Names',
  rule: 'Rules',
  correction: 'Corrections',
  other: 'Other notes',
  // Written only by the nightly lessons (src/learn), never by a turn's "remember".
  howto: 'How I do jobs you ask often',
  word: 'Words I hear in voice notes',
})

const ORDER = ['business', 'sheets', 'row_format', 'name', 'rule', 'correction', 'other', 'howto', 'word']

function template(name) {
  const lines = [
    '# My WhatsApp assistant: memory',
    '',
    'You may edit this file. The assistant reads it before every answer and adds a line when you',
    'tell it a rule, a name or a correction. ID numbers and other people\'s documents are never kept here.',
    '',
    `Name: ${name}`,
    '',
  ]
  for (const k of ORDER) lines.push(`## ${SECTIONS[k]}`, k === 'sheets' ? '- none yet' : '', '')
  return lines.join('\n').replace(/\n\n\n/g, '\n\n')
}

const norm = s => String(s).toLowerCase().replace(/\s+/g, ' ').trim()

export class Memory {
  constructor(P, { keepLines = 400 } = {}) {
    this.P = P
    this.keepLines = keepLines
  }

  read() {
    try { return fs.readFileSync(this.P.memory, 'utf8').replace(/^\uFEFF/, '') } catch { return '' }
  }

  write(text) { writePrivateFile(this.P.memory, text.endsWith('\n') ? text : `${text}\n`) }

  ensure({ name } = {}) {
    if (!this.read()) this.write(template(name || 'Assistant'))
    else if (name) this.setName(name)
    return this.read()
  }

  setName(name) {
    const text = this.read()
    const next = /^Name: .*$/m.test(text) ? text.replace(/^Name: .*$/m, `Name: ${name}`) : text.replace(/\n\n/, `\n\nName: ${name}\n\n`)
    if (next !== text) this.write(next)
  }

  name() { return (this.read().match(/^Name: (.+)$/m) || [])[1]?.trim() || null }

  // Lines under one heading, and where that block ends.
  section(text, key) {
    const head = `## ${SECTIONS[key]}`
    const at = text.indexOf(`${head}\n`)
    if (at < 0) return null
    const start = at + head.length + 1
    const next = text.indexOf('\n## ', start - 1)
    const end = next < 0 ? text.length : next + 1
    return { start, end, body: text.slice(start, end) }
  }

  withSection(text, key) {
    if (this.section(text, key)) return text
    return `${text.replace(/\n*$/, '\n\n')}## ${SECTIONS[key]}\n\n`
  }

  // Add each note under its heading. Returns the notes that were new (after hiding ID numbers).
  remember(notes = []) {
    let text = this.read() || template('Assistant')
    const added = []
    for (const n of notes) {
      const key = SECTIONS[n?.kind] && n.kind !== 'sheets' ? n.kind : 'other'
      const line = redact(String(n?.text || '').replace(/\s+/g, ' ').trim())
      if (!line) continue
      text = this.withSection(text, key)
      const s = this.section(text, key)
      const existing = s.body.split('\n').filter(l => l.startsWith('- ')).map(l => norm(l.slice(2)))
      if (existing.includes(norm(line))) continue
      const lines = s.body.replace(/\n+$/, '').split('\n').filter(l => l.trim() !== '')
      const body = [...lines, `- ${line}`].join('\n') + '\n\n'
      text = text.slice(0, s.start) + body + text.slice(s.end).replace(/^\n+/, '')
      added.push({ kind: key, text: line })
    }
    if (added.length) this.write(text)
    return added
  }

  // The connected sheets, by name, link, tab and columns. Only the assistant writes this block.
  setSheets(sheets) {
    let text = this.withSection(this.read() || template('Assistant'), 'sheets')
    const s = this.section(text, 'sheets')
    const lines = sheets.length ? sheets.flatMap(sh => [
      `- "${sh.name}" ${sh.url}`,
      ...(sh.tabs || []).map(t => `  - tab "${t.name}": ${(t.headers || []).filter(Boolean).join(' | ') || '(no column names in row 1)'}`),
    ]) : ['- none yet']
    text = text.slice(0, s.start) + lines.join('\n') + '\n\n' + text.slice(s.end).replace(/^\n+/, '')
    this.write(text)
  }

  addTurn(who, text, t = Date.now()) {
    const line = JSON.stringify({ t, who, text: redact(String(text ?? '')) })
    fs.appendFileSync(this.P.conversation, line + '\n', { mode: 0o600 })
    const all = fs.readFileSync(this.P.conversation, 'utf8').split('\n').filter(Boolean)
    if (all.length > this.keepLines + 2) writePrivateFile(this.P.conversation, all.slice(-this.keepLines).join('\n') + '\n')
  }

  recent(n = 16) {
    let all
    try { all = fs.readFileSync(this.P.conversation, 'utf8').split('\n').filter(Boolean) } catch { return [] }
    const out = []
    for (const l of all.slice(-n)) { try { out.push(JSON.parse(l)) } catch {} }
    return out
  }
}
