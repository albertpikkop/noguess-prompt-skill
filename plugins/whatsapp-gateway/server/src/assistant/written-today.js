// The rows the assistant wrote today, kept in <assistant>/written-today.json and given to Codex
// each turn, so questions about today ("how many orders today", "total today") are counted from
// what was really written and read back. Only today's rows, the newest 200; ID numbers hidden.
import fs from 'node:fs'
import path from 'node:path'
import { writePrivateFile } from '../../lib/paths.js'
import { redact } from './redact.js'

const KEEP = 200
const fileOf = P => path.join(P.dir, 'written-today.json')
const dayOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function readList(P, now) {
  try {
    const saved = JSON.parse(fs.readFileSync(fileOf(P), 'utf8'))
    return saved?.day === dayOf(now) && Array.isArray(saved.rows) ? saved.rows : []
  } catch { return [] }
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
  const rows = [...readList(P, now), { sheet, tab, row, values: clean }].slice(-KEEP)
  writePrivateFile(fileOf(P), JSON.stringify({ day: dayOf(now), rows }))
}

/** The lines for the prompt. */
export const writtenLines = rows => (rows?.length
  ? rows.map(r => `"${r.sheet}" › ${r.tab}, row ${r.row}: ${Object.entries(r.values).map(([k, v]) => `${k} = ${v}`).join('; ')}`)
  : ['(none yet today)'])
