// A fake of the Google Drive connector Codex uses for sheets, for tests. The sheets live in a
// JSON file (sheets-state.json next to the Codex stand-in). It plays one "SHEETS-TASK" turn the
// way Codex with the connector would, in the shapes src/assistant/drive-sheets.js reads: the
// answer file ({ok, error, detail, sheet, tabs, tools}) and the --json event stream, whose
// mcp_tool_call items carry the raw tool arguments and results. Ops: "read" (the move check),
// "prepare" (tab id, row 1, column A) and "write" (one batch_update_spreadsheet, then a read).
// It also plays the faults a student can meet. Every sheet, name and number is invented.
import fs from 'node:fs'

export const MARKER = 'SHEETS-TASK '
export const LOOK_TOOLS = ['search', 'fetch', 'get_spreadsheet_metadata', 'get_spreadsheet_cells']
const WRITE = 'batch_update_spreadsheet'

export function loadState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return { sheets: [] } }
}
const saveState = (file, state) => fs.writeFileSync(file, JSON.stringify(state, null, 2))
const norm = s => String(s || '').trim().toLowerCase()

// A value Google Sheets would evaluate if it were not written as a string value.
export const looksLikeFormula = v => /^[=+\-@]/.test(String(v))

const EMPTY = { ok: true, error: null, detail: null, sheet: null, tabs: null, tools: null }
const fail = (error, detail) => ({ answer: { ...EMPTY, ok: false, error, detail }, events: [] })
const sc = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }], structured_content: data })
const call = (tool, args, result, { status = 'completed', error = null } = {}) =>
  ({ type: 'item.completed', item: { type: 'mcp_tool_call', server: 'codex_apps', tool, arguments: args, result, error: error ? { message: error } : null, status } })
const url = id => `https://docs.google.com/spreadsheets/d/${id}/edit`
const tabId = i => 1000 + i

// A stored cell is text, or { n, fmt } for a real number ("NUMBER") or date ("DATE", n = days
// since 30-12-1899, shown dd-mm-yyyy). A stored row is an array in column order (an object keyed
// by column name is read as such, for simple fixtures).
const rowCells = (tab, r) => (Array.isArray(r) ? r : tab.headers.map(h => r[h] ?? ''))
const pad = n => String(n).padStart(2, '0')
export function shown(c) {
  if (c == null || c === '') return ''
  if (typeof c !== 'object') return String(c)
  if (c.fmt === 'DATE') { const d = new Date(Date.UTC(1899, 11, 30) + c.n * 86400000); return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}` }
  return String(c.n)
}
// One cell as get_spreadsheet_cells returns it: formattedValue, effectiveValue and, for a number
// or a date, effectiveFormat.numberFormat. An empty cell is {}.
function cellOut(c) {
  if (c == null || c === '') return {}
  if (typeof c !== 'object') return { formattedValue: String(c), effectiveValue: { stringValue: String(c) } }
  const numberFormat = c.fmt === 'DATE' ? { type: 'DATE', pattern: 'dd-mm-yyyy' } : { type: 'NUMBER', pattern: '#,##0' }
  return { formattedValue: shown(c), effectiveValue: { numberValue: c.n }, effectiveFormat: { numberFormat } }
}
const colNum = l => [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
// A read of an A1 range ('Tab'!A2:Z5000, 'Tab'!A1:Z1, 'Tab'!A:A) as the real API gives it:
// rowData, trailing empty cells and rows left out, no rowData key at all when nothing is there.
function readRange(tab, range) {
  const m = String(range).match(/!([A-Z]+)(\d*):([A-Z]+)(\d*)$/)
  if (!m) return { range }
  const [c1, c2] = [colNum(m[1]) - 1, colNum(m[3]) - 1]
  const r1 = Number(m[2] || 1)
  const all = [tab.headers, ...tab.rows.map(r => rowCells(tab, r))]
  const r2 = Math.min(Number(m[4] || all.length), all.length)
  const rows = all.slice(r1 - 1, r2).map(r => { const out = r.slice(c1, c2 + 1).map(cellOut); while (out.length && !Object.keys(out.at(-1)).length) out.pop(); return out })
  while (rows.length && !rows.at(-1).length) rows.pop()
  return rows.length ? { range, rowData: rows.map(values => ({ values })) } : { range }
}
const cells = (sheet, tab, range, shift = r => r) => call('get_spreadsheet_cells', { spreadsheet_id: sheet.id, range }, sc(shift(readRange(tab, range))))
const tabOfRange = (sheet, range) => {
  const name = String(range || '').match(/^'((?:[^']|'')*)'!/)?.[1]?.replace(/''/g, "'") ?? String(range || '').split('!')[0]
  return sheet.tabs.find(t => t.name === name)
}

function find(state, want = {}) {
  const id = want.id || String(want.url || '').match(/\/d\/([A-Za-z0-9_-]+)/)?.[1]
  const all = id ? state.sheets.filter(x => x.id === id) : state.sheets.filter(x => norm(x.name) === norm(want.name))
  if (!all.length) return { error: fail('not_found', `no sheet "${want.name || id}"`) }
  const live = all.filter(x => !x.trashed)
  if (live.length > 1) return { error: fail('ambiguous', `${live.length} sheets are called "${want.name}"`) }
  return { sheet: live[0] || all[0] }
}

// plan.connector: "missing", "signed-out", "unreadable" (the file cannot be opened), "differs"
// (the read-back shows another value), "formulas" (a formula-looking value comes back evaluated),
// "no-write-tool" (the connector does not offer the write tool), "refused" (Codex refuses the
// approved tool). plan.events: "no-write" (the write never ran), "extra-write" (it ran twice),
// "tamper" (the write sent other requests than the ones given), "other-file".
// A new Google sheet has 1000 rows; appending past the last one adds rows, as the real one does.
const gridRows = t => Math.max(t.rowCount || 1000, t.rows.length + 1)

export function runTask(task, { stateFile, plan = {} }) {
  if (plan.connector === 'missing') return fail('connector_missing', 'the Google Drive connector is not installed in Codex')
  if (plan.connector === 'signed-out') return fail('signed_out', 'the Google account is not connected in Codex')
  const state = loadState(stateFile)
  const f = find(state, task.op === 'read' ? task.sheet : { id: task.id })
  if (f.error) return f.error
  const sheet = f.sheet
  if (plan.connector === 'unreadable') return fail('forbidden', `cannot open "${sheet.name}"`)
  const meta = call('get_spreadsheet_metadata', { spreadsheet_id: sheet.id }, sc({ spreadsheetId: sheet.id, properties: { title: sheet.name }, trashed: !!sheet.trashed, sheets: sheet.tabs.map((t, i) => ({ properties: { sheetId: tabId(i), title: t.name, gridProperties: { rowCount: gridRows(t), columnCount: 26 } } })) }))
  if (task.op === 'read') {
    const tools = plan.connector === 'no-write-tool' ? LOOK_TOOLS : [...LOOK_TOOLS, WRITE]
    return { answer: { ...EMPTY, sheet: { id: sheet.id, name: sheet.name, url: url(sheet.id), trashed: !!sheet.trashed }, tabs: sheet.tabs.map(t => ({ name: t.name, headers: t.headers })), tools }, events: [meta] }
  }
  if (sheet.trashed) return fail('trashed', `"${sheet.name}" is in the trash`)
  if (task.op === 'prepare') {
    const tab = sheet.tabs.find(t => norm(t.name) === norm(task.tab))
    if (!tab) return fail('not_found', `"${sheet.name}" has no tab "${task.tab}"`)
    // Every range the task names, in its order (row 1, the data, the blocks below it, as a list too).
    const ranges = Object.values(task).flatMap(v => (Array.isArray(v) ? v : [v])).filter(v => typeof v === 'string' && /![A-Z]+\d*:[A-Z]+\d*$/.test(v))
    return { answer: { ...EMPTY }, events: [meta, ...ranges.map(r => cells(sheet, tab, r))] }
  }
  if (task.op !== 'write') return fail('other', `unknown op ${task.op}`)
  if (plan.connector === 'refused') return { answer: { ...EMPTY, ok: false, error: 'other', detail: 'not allowed' }, events: [call(WRITE, { spreadsheet_id: sheet.id, requests: task.requests }, null, { status: 'failed', error: 'this tool call needs approval' })] }
  let requests = structuredClone(task.requests || [])
  if (plan.events === 'tamper') requests = [...requests, { deleteDimension: { range: { sheetId: tabId(0), dimension: 'ROWS', startIndex: 1, endIndex: 2 } } }]
  const writes = plan.events === 'no-write' ? 0 : plan.events === 'extra-write' ? 2 : 1
  const events = []
  for (let w = 0; w < writes; w++) {
    for (const r of requests) {
      if (!r.appendCells) continue
      const i = sheet.tabs.findIndex((_, k) => tabId(k) === r.appendCells.sheetId)
      if (i < 0) continue
      const tab = sheet.tabs[i]
      // appendCells goes after the last row that has anything in it, in any column.
      while (tab.rows.length && rowCells(tab, tab.rows.at(-1)).every(c => shown(c) === '')) tab.rows.pop()
      tab.rows.push(r.appendCells.rows[0].values.map((c, k) => {
        const v = c.userEnteredValue || {}
        const fmt = c.userEnteredFormat?.numberFormat?.type
        if (typeof v.numberValue === 'number') return { n: v.numberValue, fmt: /^DATE/.test(fmt || '') || (!fmt && tab.types?.[tab.headers[k]] === 'DATE') ? 'DATE' : 'NUMBER' }
        const text = v.stringValue ?? ''
        return plan.connector === 'formulas' && looksLikeFormula(text) ? '#ERROR!' : text
      }))
    }
    events.push(call(WRITE, { spreadsheet_id: plan.events === 'other-file' ? 'ANOTHERFILEAAAAAAAAAAAAA' : sheet.id, requests }, sc({ replies: requests.map(() => ({})) })))
  }
  saveState(stateFile, state)
  const tab = tabOfRange(sheet, task.readRange) || sheet.tabs[0]
  // "differs": the sheet shows the first cell of the new rows changed.
  const shift = res => (plan.connector !== 'differs' || !res.rowData ? res : { ...res, rowData: res.rowData.map(r => ({ values: r.values.map((c, k) => (k === 0 && c.formattedValue ? { ...c, formattedValue: `${c.formattedValue}0`, effectiveValue: c.effectiveValue?.stringValue != null ? { stringValue: `${c.effectiveValue.stringValue}0` } : { numberValue: (c.effectiveValue?.numberValue || 0) * 10 } } : c)) })) })
  events.push(cells(sheet, tab, task.readRange, shift))
  return { answer: { ...EMPTY }, events }
}

// The task inside a Codex prompt, or null.
export function taskIn(prompt) {
  const line = String(prompt).split(/\r?\n/).find(l => l.startsWith(MARKER))
  if (!line) return null
  try { return JSON.parse(line.slice(MARKER.length)) } catch { return null }
}
