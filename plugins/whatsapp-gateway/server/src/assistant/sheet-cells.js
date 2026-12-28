// The cells of one new row, in the kind each column already holds, so totals and sorting keep
// working: a number column gets a number, a date column a real date in its own format, anything
// unclear plain text (text is never run as a formula). The program decides this, not the model.

const DAY_MS = 86400000
const EPOCH = Date.UTC(1899, 11, 30) // day 0 of a Google Sheets date
const MONEY_NAME = /card|cash|upi|paid|amount|amt|total|price|rate|fee|balance|rs\b|₹/i
const ID_NAME = /phone|mobile|whats ?app|\bid\b|\bno\.?$|number|pin|gst|pan|aadh?aar|account|card|invoice|bill|order/i
const LOOK_BACK = 3 // the last filled cells of a column that decide its kind

export const keyOf = h => String(h ?? '').trim().toLowerCase()

// A clean number: digits, Indian or Western commas, one decimal point, a leading rupee sign or minus.
export function cleanNumber(text) {
  const t = String(text ?? '').trim().replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/\s*\/-$/, '')
  if (!/^-?(\d+|\d{1,3}(,\d{2})*,\d{3}|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(t)) return null
  const digits = t.replace(/^-/, '')
  if (/^0\d/.test(digits)) return null // a leading zero is an id or a code, never an amount
  if (digits.replace(/\D/g, '').length > 15) return null // more digits than a sheet keeps exactly
  const n = Number(t.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

// A clear date with a year, day first (Indian order): 28-12-2026, 28/12/2026, 28.12.2026, 2026-12-28.
export function clearDate(text) {
  const t = String(text ?? '').trim()
  let m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  const [d, mo, y] = m ? [m[1], m[2], m[3]] : (m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)) ? [m[3], m[2], m[1]] : []
  if (!y) return null
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d))
  const back = new Date(ms)
  if (back.getUTCDate() !== Number(d) || back.getUTCMonth() !== Number(mo) - 1) return null
  return Math.round((ms - EPOCH) / DAY_MS)
}

const isDateFormat = f => /^DATE/.test(String(f?.type || ''))
// The date format a typed date shows in: the order of the owner's own text.
export const datePattern = text => (/^\d{4}-/.test(String(text)) ? 'yyyy-mm-dd' : `dd${String(text).match(/[-/.]/)?.[0] || '-'}mm${String(text).match(/[-/.]/)?.[0] || '-'}yyyy`)
const DATE_COL = /date|dated|\bday\b|\bdob\b|birth|tarikh|tareekh|\bdin\b/i

// A date with no year ("28/12") in a date column gets the current year, so the owner sees the
// full date before the yes.
export function withYear(column, value, now = new Date()) {
  const m = String(value ?? '').trim().match(/^(\d{1,2})([-/.])(\d{1,2})$/)
  if (!m || !DATE_COL.test(String(column ?? '')) || Number(m[3]) > 12 || Number(m[1]) > 31) return value
  // The year that puts the date nearest to today ("31/12" typed on 2 January is last year's).
  const y = now.getFullYear()
  const year = [y - 1, y, y + 1].reduce((best, c) => (Math.abs(new Date(c, Number(m[3]) - 1, Number(m[1])) - now) < Math.abs(new Date(best, Number(m[3]) - 1, Number(m[1])) - now) ? c : best), y)
  return `${m[1]}${m[2]}${m[3]}${m[2]}${year}`
}

// A column's kind from its last filled cells: 'date' (with its format), 'number', 'text', or
// 'empty' when the column holds nothing yet. Cells without a kind (a plain grid) count as text.
export function columnKind(cells) {
  const filled = cells.filter(c => c && !(c.text === '' && c.kind === 'empty'))
  if (!filled.length) return { kind: 'empty' }
  const last = filled.slice(-LOOK_BACK)
  // Plain text cells with no kind: the column's look decides, and anything unclear is guessed
  // value by value (a clean amount a number, a clear date a date), never text by default.
  if (last.every(c => c.kind === 'plain')) {
    if (last.every(c => clearDate(c.text) != null)) return { kind: 'date', format: { type: 'DATE', pattern: datePattern(last.at(-1).text) } }
    if (last.every(c => cleanNumber(c.text) != null)) return { kind: 'number', format: null }
    return { kind: 'guess' }
  }
  if (last.every(c => c.kind === 'number' && isDateFormat(c.format))) return { kind: 'date', format: last.at(-1).format }
  if (last.every(c => c.kind === 'number' && !isDateFormat(c.format))) return { kind: 'number', format: last.at(-1).format || null }
  return { kind: 'text' }
}

// One cell of the new row and what must read back: { cell, want: { kind, value } }.
export function typedCell(text, column, header) {
  const s = String(text ?? '')
  const asText = { cell: { userEnteredValue: { stringValue: s } }, want: { kind: 'text', value: s } }
  if (column.kind === 'date') {
    const serial = clearDate(s)
    if (serial == null) return asText
    return { cell: { userEnteredValue: { numberValue: serial }, userEnteredFormat: { numberFormat: column.format } }, want: { kind: 'number', value: serial } }
  }
  if (column.kind === 'empty' || column.kind === 'guess') return guessCell(s, header, asText)
  const n = cleanNumber(s)
  if (n == null) return asText
  if (column.kind === 'number') return { cell: { userEnteredValue: { numberValue: n }, ...(column.format ? { userEnteredFormat: { numberFormat: column.format } } : {}) }, want: { kind: 'number', value: n } }
  return asText
}

// A column that holds nothing yet, or plain cells of no clear kind: a clear date becomes a date,
// a clean amount a number; phone, pin, ids and leading zeros stay text.
function guessCell(s, header, asText) {
  const serial = clearDate(s)
  if (serial != null) return { cell: { userEnteredValue: { numberValue: serial }, userEnteredFormat: { numberFormat: { type: 'DATE', pattern: datePattern(s) } } }, want: { kind: 'number', value: serial } }
  const n = cleanNumber(s)
  const money = MONEY_NAME.test(String(header ?? '')) && !/no\.?$|number|\bid\b/i.test(String(header ?? ''))
  if (n != null && (money || !ID_NAME.test(String(header ?? ''))) && s.replace(/\D/g, '').length < 10) return { cell: { userEnteredValue: { numberValue: n } }, want: { kind: 'number', value: n } }
  return asText
}

// A raw cell from a cells result, as { text, kind, value, format }.
export function readCell(c) {
  if (c == null) return { text: '', kind: 'empty', value: null, format: null }
  if (typeof c !== 'object') return { text: String(c), kind: c === '' ? 'empty' : 'plain', value: String(c), format: null }
  const v = c.effectiveValue || c.userEnteredValue
  const format = c.effectiveFormat?.numberFormat || c.userEnteredFormat?.numberFormat || null
  let kind = 'plain'
  let value = c.formattedValue ?? null
  if (v && typeof v === 'object') {
    if (typeof v.numberValue === 'number') { kind = 'number'; value = v.numberValue }
    else if (v.stringValue != null) { kind = 'text'; value = String(v.stringValue) }
    else if (typeof v.boolValue === 'boolean') { kind = 'bool'; value = v.boolValue }
  }
  const text = c.formattedValue != null ? String(c.formattedValue) : value == null ? '' : String(value)
  if (text === '' && kind === 'plain') kind = 'empty'
  return { text, kind, value, format }
}

// Does a read-back cell hold what was written, by value and kind? A plain grid has no kind, so
// its text must equal what was asked for.
export function sameCell(got, want, asked) {
  if (got.kind === 'plain' || got.kind === 'empty') {
    if (want.kind === 'text') return got.text.trim() === String(want.value).trim()
    return got.kind === 'plain' && (cleanNumber(got.text) === want.value || clearDate(got.text) === want.value || got.text.trim() === String(asked ?? '').trim())
  }
  if (want.kind === 'number') return got.kind === 'number' && Math.abs(got.value - want.value) < 1e-9
  return (got.kind === 'text' ? got.value : got.text).trim() === String(want.value).trim()
}

// Said before the yes and in the move report when new rows will go under something far below.
export const gapLine = row => `There is something in row ${row} far below your list, so new rows go under it. Clear that cell if you want rows right under the list.`
