// Changes to memory.md, worked out on a copy: lessons are added with the assistant's own
// Memory (same headings, same ID-number hiding, same no-duplicates), outdated lines are taken
// out, and the file is kept small so every answer stays quick. Nothing here writes memory.md.
import fs from 'node:fs'
import path from 'node:path'
import { ensurePrivateDir } from '../../lib/paths.js'
import { Memory, SECTIONS } from '../assistant/memory.js'

// The file the assistant reads before every answer stays under this size.
export const MAX_MEMORY_CHARS = 6000
export const MAX_REMOVALS = 3
// Lesson kinds without their own heading (an older memory.js) go under "Other notes" with a label.
const FALLBACK = Object.freeze({ howto: 'How to: ', word: 'Voice word: ' })
const EDITABLE = ['rule', 'name', 'correction', 'row_format', 'other', 'howto', 'word']

export const norm = s => String(s).toLowerCase().replace(/^-\s*/, '').replace(/\s+/g, ' ').trim()

function sectionKeyOf(heading) {
  return Object.keys(SECTIONS).find(k => `## ${SECTIONS[k]}` === heading.trim()) || null
}

// Every "- line" with the heading it is under.
export function bullets(text) {
  const out = []
  let key = null
  for (const line of String(text).split('\n')) {
    if (line.startsWith('## ')) { key = sectionKeyOf(line); continue }
    if (line.startsWith('- ')) out.push({ key, text: line.slice(2).trim() })
  }
  return out
}

export function editableBullets(text) {
  return bullets(text).filter(b => EDITABLE.includes(b.key))
}

// Take out lines (exact, after spacing and case) under the headings lessons may touch.
export function removeLines(text, lines) {
  const wanted = new Set(lines.map(norm).filter(Boolean))
  const removed = []
  let key = null
  const kept = String(text).split('\n').filter(line => {
    if (line.startsWith('## ')) { key = sectionKeyOf(line); return true }
    if (line.startsWith('- ') && EDITABLE.includes(key) && wanted.has(norm(line))) {
      removed.push({ kind: key, text: line.slice(2).trim() })
      wanted.delete(norm(line))
      return false
    }
    return true
  })
  return { text: kept.join('\n'), removed }
}

function asNote(lesson) {
  if (SECTIONS[lesson.kind]) return { kind: lesson.kind, text: lesson.text }
  return { kind: 'other', text: `${FALLBACK[lesson.kind] || ''}${lesson.text}` }
}

// A scratch Memory over a copy of the text, so memory.js does the adding exactly as it does
// for a rule the owner tells it.
function scratch(workDir, text) {
  ensurePrivateDir(workDir)
  const dir = fs.mkdtempSync(path.join(workDir, 'edit-'))
  const file = path.join(dir, 'memory.md')
  fs.writeFileSync(file, text, { mode: 0o600 })
  return { mem: new Memory({ memory: file, conversation: path.join(dir, 'conversation.jsonl') }), done: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

// Returns the new text and what really changed. `add` must already be checked by guard.js.
export function applyEdits(text, { add = [], remove = [] }, { workDir, maxChars = MAX_MEMORY_CHARS } = {}) {
  const r = removeLines(text, remove.slice(0, MAX_REMOVALS))
  const s = scratch(workDir, r.text)
  const added = []
  const tooBig = []
  try {
    for (const l of add) {
      const before = s.mem.read()
      const got = s.mem.remember([asNote(l)])
      if (!got.length) continue
      if (s.mem.read().length > maxChars) { s.mem.write(before); tooBig.push(l); continue }
      added.push({ kind: l.kind, text: got[0].text })
    }
    return { text: s.mem.read(), added, removed: r.removed, tooBig }
  } finally { s.done() }
}

// The reverse of one change: what it added goes, what it took out comes back.
export function undoEdits(text, change, opts) {
  const back = (change.removed || []).map(x => ({ kind: x.kind, text: x.text }))
  const add = (change.added || []).map(a => (SECTIONS[a.kind] ? a.text : `${FALLBACK[a.kind] || ''}${a.text}`))
  const r = removeLines(text, add)
  return applyEdits(r.text, { add: back }, { ...opts, maxChars: Infinity })
}
