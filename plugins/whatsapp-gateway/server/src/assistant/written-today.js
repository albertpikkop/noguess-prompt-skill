// The rows the assistant wrote today, kept in <assistant>/written-today.json and given to Codex
// each turn, so questions about today ("how many orders today", "total today") are counted from
// what was really written and read back. Only today's rows, the newest 500 (how many earlier
// ones were left out is kept and said); ID numbers hidden.
import fs from 'node:fs'
import path from 'node:path'
import { writePrivateFile } from '../../lib/paths.js'
import { redact } from './redact.js'

const KEEP = 500
const fileOf = P => path.join(P.dir, 'written-today.json')
const dayOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function readList(P, now) {
  let saved = null
  try { saved = JSON.parse(fs.readFileSync(fileOf(P), 'utf8')) } catch {}
  const today = saved?.day === dayOf(now) && Array.isArray(saved.rows)
  const rows = today ? saved.rows : []
  return today && Number.isInteger(saved.left) && saved.left > 0 ? Object.assign(rows, { left: saved.left }) : rows
}

/**
 * The rows written today, oldest first: [{ sheet, tab, row, values: { column: value } }].
 * @param {{ dir: string }} P
 * @param {Date} [now]
 */
export const writtenToday = (P, now = new Date()) => readList(P, now)

/**
 * Note one written row. A new day starts a new list.
 * @param {{ dir: string }} P
 * @param {{ sheet: string, tab: string, row: number, values: Record<string, string> }} entry
 * @param {Date} [now]
 */
export function noteWritten(P, { sheet, tab, row, values }, now = new Date()) {
  const clean = Object.fromEntries(Object.entries(values || {}).map(([k, v]) => [k, redact(String(v ?? ''))]))
  const before = readList(P, now)
  const all = [...before, { sheet, tab, row, values: clean }]
  const rows = all.slice(-KEEP)
  writePrivateFile(fileOf(P), JSON.stringify({ day: dayOf(now), rows, left: (before.left || 0) + all.length - rows.length }))
}

/** The lines for the prompt: one per row, each value quoted so a value over several lines stays one line. */
export function writtenLines(rows) {
  if (!rows?.length) return ['(none yet today)']
  const q = x => JSON.stringify(String(x ?? ''))
  const lines = rows.map(r => `${q(r.sheet)} › ${q(r.tab)}, row ${r.row}: ${Object.entries(r.values).map(([k, v]) => `${String(k).replace(/\s+/g, ' ')} = ${q(v)}`).join('; ')}`)
  return rows.left ? [`(${rows.left} earlier rows written today are not listed: say that a count or a total from this list leaves them out)`, ...lines] : lines
}
