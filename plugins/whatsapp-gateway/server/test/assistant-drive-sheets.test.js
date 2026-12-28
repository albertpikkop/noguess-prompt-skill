// Sheets through the owner's Google Drive connector in Codex: one locked-down Codex turn per call.
// A fake run() stands in for Codex; the connector's own behaviour is tested in test/rehearsal.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpHome } from './helpers.js'
import { DriveSheets, driveArgs, drivePrompt, toolCalls, appendRequest, DRIVE_APP, MARKER } from '../src/assistant/drive-sheets.js'
import { withYear, cleanNumber } from '../src/assistant/sheet-cells.js'
import { reachOldSheets } from '../src/assistant/move-sheets.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'

const SHEET = { id: 'SHEETORDERS', name: 'Orders Dec', url: 'https://docs.google.com/spreadsheets/d/SHEETORDERS/edit', tabs: [{ name: 'Orders', headers: ['Date', 'Customer', 'Amount'] }], via: 'drive' }
const call = (tool, args, result, status = 'completed', error = null) => JSON.stringify({ type: 'item.completed', item: { type: 'mcp_tool_call', server: 'codex_apps', tool, arguments: args, result, error: error ? { message: error } : null, status } })
const sc = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }], structured_content: data })
const event = tool => call(tool, {}, sc({}))
const taskOf = input => JSON.parse(input.split('\n')[0].slice(MARKER.length))

// A fake Google Sheet behind a fake Codex, shaped like Google: cells as rowData with
// formattedValue, effectiveValue and effectiveFormat.numberFormat; trailing empty cells and rows
// left out; an empty range has no rowData at all. Cells are given as text, or as raw cells.
const EPOCH = Date.UTC(1899, 11, 30)
const fmtDate = n => { const d = new Date(EPOCH + n * 86400000); return `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}` }
const asCell = v => (v && typeof v === 'object' ? v : v == null || v === '' ? {} : { formattedValue: String(v), effectiveValue: { stringValue: String(v) } })
const fromWrite = c => {
  const u = c.userEnteredValue
  if (!u) return {}
  if (u.stringValue != null) return asCell(u.stringValue)
  const f = c.userEnteredFormat?.numberFormat
  return { formattedValue: /^DATE/.test(f?.type || '') ? fmtDate(u.numberValue) : String(u.numberValue), effectiveValue: { numberValue: u.numberValue }, effectiveFormat: f ? { numberFormat: f } : undefined }
}
const textOf = c => c?.formattedValue ?? ''
// A cell with only a format (a column formatted down to row 1000) is kept by Google, like a value.
const trimRow = r => { const out = [...r]; while (out.length && !textOf(out.at(-1)) && !out.at(-1)?.effectiveFormat) out.pop(); return out }
function grid(rows, from, to, width) {
  const part = rows.slice(from - 1, to).map(r => trimRow(r.slice(0, width)))
  while (part.length && !part.at(-1).length) part.pop()
  return part.length ? { rowData: part.map(r => ({ values: r })) } : {}
}
const parseRange = r => { const m = r.match(/!([A-Z]+)(\d+):([A-Z]+)(\d+)$/); return { from: Number(m[2]), to: Number(m[4]), width: m[3].charCodeAt(0) - 64 } }

function stripFormats(g) {
  return JSON.parse(JSON.stringify(g, (k, v) => (k === 'effectiveFormat' ? undefined : v)))
}

function fakeDrive({ headers = ['Date', 'Customer', 'Amount'], rows = [['28/12', 'Ravi', '4,250']], tamper = null, read = null } = {}) {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const sheet = { cells: [headers, ...rows].map(r => r.map(asCell)) }
  Object.defineProperty(sheet, 'rows', { get: () => sheet.cells.map(r => r.map(textOf)) })
  const turns = []
  const run = async (cmd, args, opts) => {
    const t = taskOf(opts.input)
    turns.push({ t, args, input: opts.input })
    const events = []
    let answer = { ok: true, error: null, detail: null, sheet: null, tabs: null, tools: null }
    if (t.op === 'read') answer = read ? read(t).answer : { ...answer, sheet: { id: 'SHEETORDERS', name: 'Orders Dec', url: SHEET.url, trashed: false }, tabs: [{ name: 'Orders', headers }], tools: ['get_spreadsheet_metadata', 'batch_update_spreadsheet'] }
    if (t.op === 'read') events.push(call('get_spreadsheet_metadata', { spreadsheet_id: 'SHEETORDERS' }, sc({ spreadsheetId: 'SHEETORDERS' })))
    if (t.op === 'prepare') {
      events.push(call('get_spreadsheet_metadata', { spreadsheet_id: t.id }, sc({ spreadsheetId: t.id, sheets: [{ properties: { sheetId: 0, title: 'Notes' } }, { properties: { sheetId: 1234, title: 'Orders', gridProperties: { rowCount: Math.max(1000, sheet.cells.length) } } }] })))
      for (const range of [t.headerRange, t.columnRange, ...(t.belowRanges || [])].filter(Boolean)) {
        const { from, to, width } = parseRange(range)
        const g = grid(sheet.cells, from, to, width)
        // Rows below asked for values only: what a real read gives (a cell with only a format is empty).
        const valuesOnly = (t.belowRanges || []).includes(range) && t.belowFields && !t.belowFields.includes('effectiveFormat')
        const part = valuesOnly ? stripFormats(g) : g
        events.push(call('get_spreadsheet_cells', { spreadsheet_id: t.id, range }, sc({ range, ...part })))
      }
    }
    if (t.op === 'write') {
      let requests = t.requests
      if (tamper) requests = tamper(structuredClone(requests))
      events.push(call('batch_update_spreadsheet', { spreadsheet_id: t.id, requests }, sc({ replies: [{}] })))
      // appendCells goes after the last row with anything in any column.
      for (const r of requests) if (r.appendCells) {
        let end = sheet.cells.length
        while (end > 1 && !sheet.cells[end - 1].some(textOf)) end--
        sheet.cells.splice(end, 0, r.appendCells.rows[0].values.map(fromWrite))
      }
      const { from, to, width } = parseRange(t.readRange)
      events.push(call('get_spreadsheet_cells', { spreadsheet_id: t.id, range: t.readRange }, sc({ range: t.readRange, ...grid(sheet.cells, from, to, width) })))
    }
    fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify(answer))
    return { code: 0, stdout: events.join('\n'), stderr: '' }
  }
  return { d: new DriveSheets({ P, settings: structuredClone(SETTINGS_DEFAULTS), codex: { command: 'codex', prefix: [] }, run }), turns, sheet }
}

const num = (n, type = 'NUMBER', pattern) => ({ formattedValue: String(n), effectiveValue: { numberValue: n }, effectiveFormat: { numberFormat: { type, ...(pattern ? { pattern } : {}) } } })

test('the end of the data is found from every column, so an empty column A still confirms the row', async () => {
  const rows = [['28-12-2026', 'Tea', '40'], ...Array.from({ length: 10 }, (_, i) => ['', `Item ${i}`, '10'])]
  const f = fakeDrive({ headers: ['Date', 'Item', 'Amount'], rows })
  const r = await f.d.append(SHEET, 'Orders', { Item: 'Sugar', Amount: '55' })
  assert.equal(r.row, 13)
  assert.deepEqual(f.sheet.rows.at(-1), ['', 'Sugar', '55'])
  assert.equal(f.sheet.rows.length, 13, 'written once')
})

test('a column formatted down to row 1000: the end is the last row with a value, and the row is confirmed', async () => {
  const formatted = Array.from({ length: 990 }, () => [{}, {}, { effectiveFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0' } } }])
  const f = fakeDrive({ rows: [['28/12', 'Ravi', '4,250'], ...formatted] })
  const r = await f.d.append(SHEET, 'Orders', { Date: '29/12', Customer: 'Sunita', Amount: '1,600' })
  assert.equal(r.row, 3)
  assert.equal(r.checked, true)
  assert.deepEqual(f.sheet.rows[2], ['29/12', 'Sunita', '1,600'])
  // And again, from the kept end.
  const r2 = await f.d.append(SHEET, 'Orders', { Date: '29/12', Customer: 'Asha', Amount: '300' })
  assert.equal(r2.row, 4)
  assert.equal(r2.checked, true)
})

test('two columns with the same name: nothing written, the name is said', async () => {
  const f = fakeDrive({ headers: ['Date', 'Item', 'Amount', 'amount'] })
  await assert.rejects(f.d.append(SHEET, 'Orders', { Amount: '10' }), /two columns in row 1 are called "Amount".*nothing was written/)
  assert.equal(f.turns.filter(t => t.t.op === 'write').length, 0)
  // Names match without regard to case.
  const g = fakeDrive()
  await g.d.append(SHEET, 'Orders', { customer: 'Asha', AMOUNT: '5' })
  assert.deepEqual(g.sheet.rows.at(-1), ['', 'Asha', '5'])
})

test('each cell in the kind its column holds: numbers and dates stay numbers and dates', async () => {
  const D = (n, s) => ({ ...num(n, 'DATE', 'dd-mm-yyyy'), formattedValue: s })
  const rows = [[D(46383, '27-12-2026'), 'Tea', num(2), num(40)], [D(46383, '27-12-2026'), 'Milk', num(1), num(60)]]
  const f = fakeDrive({ headers: ['Date', 'Item', 'Qty', 'Amount'], rows })
  const r = await f.d.append(SHEET, 'Orders', { Date: '28/12/2026', Item: '=SUM(A1)', Qty: '20', Amount: '₹4,250' })
  const last = f.sheet.cells.at(-1)
  assert.equal(last[0].effectiveValue.numberValue, 46384)
  assert.equal(last[0].effectiveFormat.numberFormat.pattern, 'dd-mm-yyyy', "the column's own date format")
  assert.deepEqual(last[1].effectiveValue, { stringValue: '=SUM(A1)' }, 'never a formula')
  assert.equal(last[2].effectiveValue.numberValue, 20)
  assert.equal(last[3].effectiveValue.numberValue, 4250)
  assert.deepEqual(r.readBack, { Date: '28-12-2026', Item: '=SUM(A1)', Qty: '20', Amount: '4250' })
  const g = fakeDrive({ headers: ['Date', 'Item', 'Qty', 'Amount'], rows })
  await g.d.append(SHEET, 'Orders', { Date: '2026-12-28', Amount: '4,250 approx', Qty: '-5' })
  assert.equal(g.sheet.cells.at(-1)[0].effectiveValue.numberValue, 46384)
  assert.deepEqual(g.sheet.cells.at(-1)[3].effectiveValue, { stringValue: '4,250 approx' }, 'not a clean number: text')
  assert.equal(g.sheet.cells.at(-1)[2].effectiveValue.numberValue, -5)
  // A new, empty tab: an amount becomes a number; phone, pin and a leading zero stay text.
  const e = fakeDrive({ headers: ['Mobile', 'Pin', 'Code', 'Amount'], rows: [] })
  await e.d.append(SHEET, 'Orders', { Mobile: '9876543210', Pin: '110001', Code: '0042', Amount: '1600' })
  assert.deepEqual(e.sheet.cells.at(-1).map(c => Object.keys(c.effectiveValue)[0]), ['stringValue', 'stringValue', 'stringValue', 'numberValue'])
})

test('a write turn that did something else: the owner hears the sheet may have changed', async () => {
  const f = fakeDrive({ tamper: rq => [...rq, { deleteSheet: { sheetId: 0 } }] })
  await assert.rejects(f.d.append(SHEET, 'Orders', { Customer: 'Asha' }), /may have changed; please look at https:\/\/docs\.google\.com/)
})

test('each sheet turn: shell, web search and other apps off; only the tools it needs are approved', () => {
  const a = driveArgs({ turnDir: '/t', schemaFile: '/t/s.json', outFile: '/t/o.json', model: 'm', effort: 'low', approve: ['batch_update_spreadsheet', 'get_spreadsheet_cells'] })
  const off = a.flatMap((x, i) => (x === '--disable' ? [a[i + 1]] : []))
  for (const f of ['shell_tool', 'unified_exec', 'browser_use', 'computer_use', 'plugins', 'memories']) assert.ok(off.includes(f), f)
  assert.ok(!off.includes('apps'))
  const c = a.flatMap((x, i) => (x === '-c' ? [a[i + 1]] : []))
  for (const k of ['web_search="disabled"', 'apps._default.enabled=false', `apps.${DRIVE_APP}.default_tools_enabled=false`, `apps.${DRIVE_APP}.tools.batch_update_spreadsheet.approval_mode="approve"`]) assert.ok(c.includes(k), k)
  assert.ok(!c.some(x => /tools\.(get_spreadsheet_metadata|search|fetch)\./.test(x)), 'a write turn approves only the write and the read-back')
  assert.equal(a[a.indexOf('--sandbox') + 1], 'read-only')
  const look = driveArgs({ turnDir: '/t', schemaFile: '/t/s.json', outFile: '/t/o.json', approve: ['get_spreadsheet_metadata'] })
  assert.ok(look.includes(`apps.${DRIVE_APP}.destructive_enabled=false`))
  assert.ok(drivePrompt({ op: 'write', id: 'X', requests: [], readRange: 'r' }).startsWith(MARKER))
})

test('the program builds the write: one appendCells, plain text in row-1 order, never a formula', () => {
  const { requests, expected } = appendRequest(7, ['Date', 'Customer', '', 'Amount'], { Amount: '=HYPERLINK("x")', Customer: 'Ravi' })
  assert.deepEqual(requests, [{ appendCells: { sheetId: 7, rows: [{ values: [{}, { userEnteredValue: { stringValue: 'Ravi' } }, {}, { userEnteredValue: { stringValue: '=HYPERLINK("x")' } }] }], fields: 'userEnteredValue' } }])
  assert.deepEqual(expected, ['', 'Ravi', '', '=HYPERLINK("x")'])
  assert.throws(() => appendRequest(7, ['Date'], { Phone: '1' }), /no column "Phone"/)
})

test('a row is written only as built, into the right tab, and read back from the raw result', async () => {
  const f = fakeDrive()
  const r = await f.d.append(SHEET, 'Orders', { Customer: 'Sunita', Amount: '1,600', Date: '28/12' })
  assert.deepEqual(r, { row: 3, checked: true, readBack: { Date: '28/12', Customer: 'Sunita', Amount: '1,600' } })
  assert.deepEqual(f.sheet.rows.at(-1), ['28/12', 'Sunita', '1,600'])
  assert.equal(f.turns.find(t => t.t.op === 'write').t.requests[0].appendCells.sheetId, 1234, 'the Orders tab, not the first tab')
  for (const turn of f.turns) assert.ok(!/Ravi/.test(turn.input), 'no other rows or chat in the prompt')
  // Columns moved since the move: row 1 is read again, so values follow the sheet as it is now.
  const moved = fakeDrive({ headers: ['Customer', 'Date', 'Amount'] })
  await moved.d.append(SHEET, 'Orders', { Customer: 'Sunita', Amount: '1,600', Date: '28/12' })
  assert.deepEqual(moved.sheet.rows.at(-1), ['Sunita', '28/12', '1,600'])
})

test('a changed write, a write to another file, an extra delete or a wrong read-back: not confirmed, never written again', async () => {
  for (const [tamper, why] of [
    [q => [{ ...q[0] }, { deleteDimension: { range: { sheetId: 1234, dimension: 'ROWS', startIndex: 1, endIndex: 2 } } }], /not the one I built/],
    [q => { q[0].appendCells.rows[0].values.reverse(); return q }, /not the one I built/],
    [q => { q[0].appendCells.sheetId = 0; return q }, /not the one I built/],
  ]) {
    const f = fakeDrive({ tamper })
    await assert.rejects(f.d.append(SHEET, 'Orders', { Customer: 'Sunita', Amount: '1,600', Date: '28/12' }), e => why.test(e.message) && /please look at https:\/\/docs\.google\.com/.test(e.message))
    assert.equal(f.turns.filter(t => t.t.op === 'write').length, 1, 'no second write')
  }
})

test('connector missing, other tool names, a trashed sheet: plain reasons', async () => {
  const missing = fakeDrive({ read: () => ({ answer: { ok: false, error: 'connector_missing', detail: null, sheet: null, tabs: null, tools: null } }) })
  await assert.rejects(missing.d.read({ id: 'SHEETORDERS' }), /Google Drive is not connected in Codex/)
  const trashed = fakeDrive({ read: () => ({ answer: { ok: true, error: null, detail: null, sheet: { id: 'SHEETORDERS', name: 'x', url: 'u', trashed: true }, tabs: [], tools: ['batch_update_spreadsheet'] } }) })
  await assert.rejects(trashed.d.read({ id: 'SHEETORDERS' }), e => e.gone === 'trashed')
  const renamed = fakeDrive({ read: () => ({ answer: { ok: true, error: null, detail: null, sheet: { id: 'SHEETORDERS', name: 'x', url: 'u', trashed: false }, tabs: [], tools: ['spreadsheet_batch_update'] } }) })
  await assert.rejects(renamed.d.read({ id: 'SHEETORDERS' }), /does not offer batch_update_spreadsheet/)
})

test('a tool this turn approved but Codex still refused: the connector works differently, stop', async () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const run = async (cmd, args) => {
    fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], 'null')
    return { code: 0, stdout: call('get_spreadsheet_metadata', {}, null, 'failed', 'MCP tool call cancelled: interactive approval is unavailable in exec mode'), stderr: '' }
  }
  const d = new DriveSheets({ P, settings: structuredClone(SETTINGS_DEFAULTS), codex: { command: 'codex', prefix: [] }, run })
  await assert.rejects(d.read({ id: 'SHEETORDERS' }), /works differently \(Codex did not allow get_spreadsheet_metadata\)/)
  assert.deepEqual(toolCalls(call('codex_apps__google_drive_fetch', {}, null)).map(c => c.tool), ['fetch'])
})

test('toolCalls reads only completed MCP tool calls from the event stream', () => {
  const out = toolCalls(['not json', event('batch_update_spreadsheet'), JSON.stringify({ type: 'item.started', item: { type: 'mcp_tool_call', tool: 'x' } }), call('fetch', {}, null, 'failed')].join('\n'))
  assert.deepEqual(out.map(c => [c.tool, c.status]), [['batch_update_spreadsheet', 'completed'], ['fetch', 'failed']])
})

test('a renamed spreadsheet still takes its row (same id); another id is refused', async () => {
  const { Sheets } = await import('../src/assistant/sheets.js')
  const P = ensureFolders(assistantPaths(tmpHome()))
  const answerWith = j => async () => ({ text: async () => JSON.stringify(j) })
  const s = new Sheets({ P, fetchImpl: answerWith({ ok: true, row: 3, readBack: { Customer: 'Ravi' }, sheet: 'Orders 2027', id: 'A1' }) })
  s.save({ token: 't', sheets: [{ id: 'A1', name: 'Orders Dec', url: 'u', tabs: [], scriptUrl: 'https://script/x' }] })
  assert.deepEqual(await s.append({ id: 'A1', name: 'Orders Dec' }, 'Orders', { Customer: 'Ravi' }), { row: 3, readBack: { Customer: 'Ravi' } })
  assert.equal(s.list()[0].name, 'Orders 2027', 'the new name is kept')
  const old = new Sheets({ P, fetchImpl: answerWith({ ok: true, row: 4, readBack: {}, sheet: 'Renamed' }) })
  await old.append({ id: 'A1' }, 'Orders', {}) // an older script sends only the name
  const wrong = new Sheets({ P, fetchImpl: answerWith({ ok: true, row: 5, readBack: {}, sheet: 'Other', id: 'B2' }) })
  await assert.rejects(wrong.append({ id: 'A1' }, 'Orders', {}), /another spreadsheet/)
  // A Drive sheet goes through the connector, not a script.
  const viaDrive = new Sheets({ P, drive: { append: async (sh, tab, v) => ({ row: 9, readBack: v, via: sh.via }) } })
  viaDrive.addDrive(SHEET)
  assert.equal((await viaDrive.append(SHEET, 'Orders', { Customer: 'Ravi' })).via, 'drive')
})

test('the move: a trashed or deleted sheet is skipped and named; it stops only when the last-used sheet or every sheet fails', async () => {
  const home = tmpHome()
  const dir = `${home}/sunny`
  fs.mkdirSync(dir, { recursive: true })
  const OLD = 'https://docs.google.com/spreadsheets/d/SHEETOLD/edit'
  const NOW = SHEET.url
  fs.writeFileSync(`${dir}/old-notes.md`, `old list ${OLD}`)
  fs.utimesSync(`${dir}/old-notes.md`, new Date('2026-01-01'), new Date('2026-01-01'))
  fs.writeFileSync(`${dir}/settings.json`, JSON.stringify({ sheet: NOW }))
  const plan = [{ name: 'sunny', dir, found: { sheets: [{ link: OLD, tabs: [] }, { link: NOW, tabs: ['Orders'] }] } }]
  const tools = ['get_spreadsheet_metadata', 'batch_update_spreadsheet']
  const good = { ok: true, error: null, detail: null, sheet: { id: 'SHEETORDERS', name: 'Orders Dec', url: NOW, trashed: false }, tabs: [{ name: 'Orders', headers: ['Date', 'Customer', 'Amount'] }], tools }
  const trashedOld = { ok: true, error: null, detail: null, sheet: { id: 'SHEETOLD', name: 'Orders (old)', url: OLD, trashed: true }, tabs: [], tools }
  const down = { ok: false, error: 'signed_out', detail: null, sheet: null, tabs: null, tools: null }
  const by = pick => fakeDrive({ read: t => ({ answer: pick(t.sheet.id) }) }).d
  const r = await reachOldSheets(plan, by(id => (id === 'SHEETOLD' ? trashedOld : good)))
  assert.equal(r.ok, true)
  assert.deepEqual(r.reached.map(s => s.id), ['SHEETORDERS'])
  assert.equal(r.skipped[0].link, OLD)
  assert.match(r.skipped[0].why, /trash/)
  const r2 = await reachOldSheets(plan, by(id => (id === 'SHEETORDERS' ? down : trashedOld)))
  assert.equal(r2.ok, false)
  assert.match(r2.why, /the sheet it used last.*signed out/)
  assert.equal((await reachOldSheets(plan, by(id => (id === 'SHEETOLD' ? down : good)))).ok, true, 'an old sheet failing for another reason is skipped')
  // The sheet used last "not found" (Codex signed in to another Google account): nothing moves.
  const notFound = { ok: false, error: 'not_found', detail: null, sheet: null, tabs: null, tools: null }
  const r5 = await reachOldSheets(plan, by(id => (id === 'SHEETORDERS' ? notFound : good)))
  assert.equal(r5.ok, false)
  assert.match(r5.why, /the sheet it used last.*not found/)
  assert.equal((await reachOldSheets(plan, by(id => (id === 'SHEETOLD' ? notFound : good)))).ok, true, 'an older sheet not found is skipped')
  const r4 = await reachOldSheets(plan, by(() => trashedOld))
  assert.match(r4.why, /none of its sheets opens/)
  // Two sheets named in the same newest file: one not found, the other opens, so the move goes on
  // and names both. Neither opens: it stops and shows the links.
  const SECOND = 'https://docs.google.com/spreadsheets/d/SHEETSTOCK/edit'
  fs.writeFileSync(`${dir}/settings.json`, JSON.stringify({ sheet: NOW, stock: SECOND }))
  const both = [{ ...plan[0], found: { sheets: [...plan[0].found.sheets, { link: SECOND, tabs: [] }] } }]
  const stock = { ...good, sheet: { id: 'SHEETSTOCK', name: 'Stock', url: SECOND, trashed: false } }
  const r6 = await reachOldSheets(both, by(id => (id === 'SHEETORDERS' ? notFound : id === 'SHEETSTOCK' ? stock : trashedOld)))
  assert.equal(r6.ok, true)
  assert.deepEqual(r6.reached.map(x => x.id), ['SHEETSTOCK'])
  assert.ok(r6.skipped.some(x => x.link === NOW && /not found/.test(x.why)))
  const r7 = await reachOldSheets(both, by(id => (id === 'SHEETOLD' ? good : notFound)))
  assert.equal(r7.ok, false)
  assert.ok(r7.why.includes(NOW) && r7.why.includes(SECOND), 'the links are in the line')
  fs.writeFileSync(`${dir}/settings.json`, JSON.stringify({ sheet: NOW }))
  // The sheet in use opens, but its tab cannot be read the way a row needs: the move stops.
  const odd = fakeDrive({ read: t => ({ answer: t.sheet.id === 'SHEETOLD' ? trashedOld : good }) })
  const realRun = odd.d.run
  odd.d.run = async (c, a, o) => (taskOf(o.input).op === 'prepare' ? { code: 0, stdout: call('get_spreadsheet_metadata', {}, sc({})), stderr: '' } : realRun(c, a, o))
  const r8 = await reachOldSheets(plan, odd.d)
  assert.equal(r8.ok, false)
  assert.match(r8.why, /could not read its tab "Orders"/)
  const elsewhere = await reachOldSheets([{ ...plan[0], found: { sheets: [{ link: NOW, tabs: [] }] } }], by(() => ({ ...good, sheet: { id: 'OTHER', name: 'x', url: 'u', trashed: false } })))
  assert.match(elsewhere.why, /opened as another file/)
})

test('sheet turns handle an older Codex as the brain does: an unknown flag is dropped and the turn runs again', async () => {
  const f = fakeDrive()
  const realRun = f.d.run
  let first = true
  f.d.run = async (c, a, o) => {
    if (first && a.includes('--ignore-rules')) { first = false; return { code: 2, stdout: '', stderr: "error: unexpected argument '--ignore-rules' found" } }
    return realRun(c, a, o)
  }
  const r = await f.d.append(SHEET, 'Orders', { Customer: 'Asha' })
  assert.equal(r.row, 3)
  assert.ok(f.d.settings.codexDroppedFlags.includes('--ignore-rules'))
  f.d.run = async () => ({ code: 2, stdout: '', stderr: "error: unexpected argument '--sandbox' found" })
  await assert.rejects(f.d.append(SHEET, 'Orders', { Customer: 'Asha' }), /too old/)
})

test('a write turn is never run again, even when Codex stops after writing', async () => {
  const f = fakeDrive()
  const realRun = f.d.run
  let writes = 0
  f.d.run = async (c, a, o) => {
    const r = await realRun(c, a, o)
    if (taskOf(o.input).op !== 'write') return r
    writes++
    fs.rmSync(a[a.indexOf('--output-last-message') + 1], { force: true })
    return { code: -1, stdout: r.stdout, stderr: 'model: gpt-6-luna\nwarning: unknown config key\n(stopped after 120 s)' }
  }
  await assert.rejects(f.d.append(SHEET, 'Orders', { Customer: 'Asha' }))
  assert.equal(writes, 1)
  assert.equal(f.sheet.rows.length, 3, 'one row, never two')
  // A read turn that used the connector is not run again either; one refused at start-up is.
  let reads = 0
  const g = fakeDrive()
  g.d.run = async () => { reads++; return { code: 1, stdout: call('get_spreadsheet_metadata', {}, sc({})), stderr: 'model not available' } }
  await assert.rejects(g.d.append(SHEET, 'Orders', { Customer: 'Asha' }))
  assert.equal(reads, 1)
})

test('more than 15 digits stays text, even in a number column', async () => {
  const f = fakeDrive({ headers: ['Ref', 'Amount'], rows: [[num(5), num(10)]] })
  await f.d.append(SHEET, 'Orders', { Ref: '12345678901234567', Amount: '20' })
  assert.deepEqual(f.sheet.cells.at(-1)[0].effectiveValue, { stringValue: '12345678901234567' })
  assert.equal(f.sheet.cells.at(-1)[1].effectiveValue.numberValue, 20)
})

test('a big tab is read whole once, in blocks; after that only a window around the kept end', async () => {
  const rows = Array.from({ length: 450 }, (_, i) => [String(i), num(i)])
  const f = fakeDrive({ headers: ['Item', 'Amount'], rows })
  const r = await f.d.append(SHEET, 'Orders', { Item: 'x', Amount: '5' })
  assert.equal(r.row, 452)
  const firstRanges = f.turns.filter(t => t.t.op === 'prepare').map(t => t.t.columnRange || t.t.belowRanges.join(' '))
  assert.deepEqual(firstRanges, ["'Orders'!A2:Z201", "'Orders'!A202:Z401", "'Orders'!A402:Z601", "'Orders'!A452:Z951 'Orders'!A952:Z1000"], 'then everything below the end, once, in blocks')
  f.turns.length = 0
  const r2 = await f.d.append(SHEET, 'Orders', { Item: 'y', Amount: '6' })
  assert.equal(r2.row, 453)
  assert.deepEqual(f.turns.filter(t => t.t.op === 'prepare').map(t => [t.t.columnRange, ...(t.t.belowRanges || [])]), [["'Orders'!A449:Z502", "'Orders'!A503:Z1000"]], 'one small window and the rest below, in one turn')
  // Rows removed by hand since: the kept end is no longer the end, so the tab is read whole again.
  f.sheet.cells.splice(400, 30)
  f.turns.length = 0
  const r3 = await f.d.append(SHEET, 'Orders', { Item: 'z', Amount: '7' })
  assert.equal(r3.row, 424)
  assert.equal(f.turns.filter(t => t.t.op === 'prepare').length, 5)
})

test('a total far below the list: rows go under it, are confirmed there, and the owner is told before the yes', async () => {
  const rows = [['Tea', num(40)], ['Milk', num(60)], ...Array.from({ length: 30 }, () => []), ['Total', num(100)]]
  const f = fakeDrive({ headers: ['Item', 'Amount'], rows })
  const r = await f.d.append(SHEET, 'Orders', { Item: 'Sugar', Amount: '55' })
  assert.equal(r.row, 35, 'under the total, where Google puts it, and confirmed')
  assert.equal(f.d.gapOf('SHEETORDERS', 'Orders'), 34)
  assert.equal(f.sheet.rows.length, 35)
  // A blank row exactly at the end of a 200-row block: the data below still counts.
  const big = [...Array.from({ length: 199 }, (_, i) => [String(i), num(i)]), [], ['after', num(1)]]
  const g = fakeDrive({ headers: ['Item', 'Amount'], rows: big })
  assert.equal((await g.d.append(SHEET, 'Orders', { Item: 'x', Amount: '2' })).row, 203)
})

test('the kind found in the whole read is kept; Card, Cash, UPI or Paid amounts are numbers', async () => {
  const f = fakeDrive({ headers: ['Item', 'Card', 'Cash'], rows: [['Tea', num(40), num(10)]] })
  await f.d.append(SHEET, 'Orders', { Item: 'Milk', Card: '1,600' })
  assert.equal(f.sheet.cells.at(-1)[1].effectiveValue.numberValue, 1600)
  // Rows far apart: the window sees only Item, the Cash kind from the whole read is used.
  const e = fakeDrive({ headers: ['Item', 'UPI', 'Paid'], rows: [] })
  await e.d.append(SHEET, 'Orders', { Item: 'Tea', UPI: '1,600', Paid: '200' })
  assert.deepEqual(e.sheet.cells.at(-1).map(c => Object.keys(c.effectiveValue)[0]), ['stringValue', 'numberValue', 'numberValue'])
})

test('plain text cells without a kind: a clean amount and a clear date still go in as a number and a date', async () => {
  const f = fakeDrive({ headers: ['Date', 'Item', 'Amount'], rows: [['27/12/2026', 'Tea', '40']] })
  // The connector answers with a plain grid of strings.
  const realRun = f.d.run
  f.d.run = async (c, a, o) => {
    const r = await realRun(c, a, o)
    const plain = r.stdout.split('\n').map(line => {
      const e = JSON.parse(line)
      const sc0 = e.item.result?.structured_content
      if (e.item.tool !== 'get_spreadsheet_cells' || !sc0?.rowData) return line
      const values = sc0.rowData.map(rw => rw.values.map(c2 => c2.formattedValue ?? ''))
      return call('get_spreadsheet_cells', e.item.arguments, sc({ range: sc0.range, values }))
    })
    return { ...r, stdout: plain.join('\n') }
  }
  const r = await f.d.append(SHEET, 'Orders', { Date: '28/12/2026', Item: 'Milk', Amount: '4,250/-' })
  const last = f.sheet.cells.at(-1)
  assert.equal(last[0].effectiveValue.numberValue, 46384)
  assert.equal(last[0].effectiveFormat.numberFormat.pattern, 'dd/mm/yyyy')
  assert.equal(last[2].effectiveValue.numberValue, 4250)
  assert.equal(r.checked, true)
  assert.equal((await f.d.prepare(SHEET, 'Orders')).shape, 'plain')
})

test('the mask keeps every known format in the row; ranges match with or without quotes', async () => {
  const D = num(46383, 'DATE', 'dd-mm-yyyy')
  const f = fakeDrive({ headers: ['Date', 'Item', 'Amount'], rows: [[D, 'Tea', num(40, 'CURRENCY', '₹#,##0')]] })
  await f.d.append(SHEET, 'Orders', { Item: 'Milk', Amount: '50' })
  const sent = f.turns.find(t => t.t.op === 'write').t.requests[0].appendCells
  assert.equal(sent.fields, 'userEnteredValue,userEnteredFormat.numberFormat')
  assert.deepEqual(sent.rows[0].values[0], { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd-mm-yyyy' } } }, 'an empty cell keeps the date format')
  assert.equal(sent.rows[0].values[2].userEnteredFormat.numberFormat.type, 'CURRENCY')
  // A connector that echoes the range without quotes still counts.
  const g = fakeDrive()
  const realRun = g.d.run
  g.d.run = async (c, a, o) => { const r = await realRun(c, a, o); return { ...r, stdout: r.stdout.replace(/'Orders'!/g, 'Orders!') } }
  assert.equal((await g.d.append(SHEET, 'Orders', { Customer: 'Asha' })).row, 3)
})

test('a date with no year gets this year before the yes; 4,250/- is 4250', () => {
  const now = new Date('2026-12-28T10:00:00')
  assert.equal(withYear('Date', '28/12', now), '28/12/2026')
  assert.equal(withYear('Item', '1/2', now), '1/2', 'only in a date column')
  assert.equal(withYear('Date', '28/12/2025', now), '28/12/2025')
  assert.equal(withYear('Date', '31/12', new Date('2027-01-03T10:00:00')), '31/12/2026', 'early January: the year before')
  assert.equal(withYear('Date', '2/1', new Date('2026-12-30T10:00:00')), '2/1/2027', 'late December: the year after')
  assert.equal(cleanNumber('4,250/-'), 4250)
  assert.equal(cleanNumber('Rs 1,60,000'), 160000)
})

test('the line about something far below: only after 5 or more blank rows, and said again while it is true', async () => {
  // 30 blank rows, then a total: found, and still found after each new row goes under it.
  const rows = [['Tea', num(40)], ['Milk', num(60)], ...Array.from({ length: 30 }, () => []), ['Total', num(100)]]
  const f = fakeDrive({ headers: ['Item', 'Amount'], rows })
  assert.equal((await f.d.append(SHEET, 'Orders', { Item: 'Sugar', Amount: '55' })).row, 35)
  assert.equal(f.d.gapOf('SHEETORDERS', 'Orders'), 34)
  for (const [item, at] of [['Salt', 36], ['Rice', 37], ['Dal', 38], ['Oil', 39]]) {
    assert.equal((await f.d.append(SHEET, 'Orders', { Item: item, Amount: '5' })).row, at)
    assert.equal(f.d.gapOf('SHEETORDERS', 'Orders'), 34, `still said after ${item}`)
  }
  // The total taken away and its stretch filled in: no longer true, no longer said.
  for (let r = 4; r <= 34; r++) f.sheet.cells[r - 1] = [{ formattedValue: 'x', effectiveValue: { stringValue: 'x' } }]
  await f.d.append(SHEET, 'Orders', { Item: 'Ghee', Amount: '9' })
  assert.equal(f.d.gapOf('SHEETORDERS', 'Orders'), null)

  // Only 3 blank rows, or 1 blank row at the end of a 200-row block: near, not far: not said.
  const near = fakeDrive({ headers: ['Item', 'Amount'], rows: [['Tea', num(40)], [], [], [], ['Note', num(1)]] })
  await near.d.append(SHEET, 'Orders', { Item: 'x', Amount: '2' })
  assert.equal(near.d.gapOf('SHEETORDERS', 'Orders'), null)
  const big = [...Array.from({ length: 199 }, (_, i) => [String(i), num(i)]), [], ['after', num(1)]]
  const g = fakeDrive({ headers: ['Item', 'Amount'], rows: big })
  await g.d.append(SHEET, 'Orders', { Item: 'x', Amount: '2' })
  assert.equal(g.d.gapOf('SHEETORDERS', 'Orders'), null)
  // Exactly 5 blank rows: said.
  const five = fakeDrive({ headers: ['Item', 'Amount'], rows: [['Tea', num(40)], [], [], [], [], [], ['Total', num(40)]] })
  await five.d.append(SHEET, 'Orders', { Item: 'x', Amount: '2' })
  assert.equal(five.d.gapOf('SHEETORDERS', 'Orders'), 8)
})

test('everything below the end is read in blocks, so a 10,000-row tab with formatted columns is not refused', async () => {
  const fmt = { effectiveFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0' } } }
  const blank = Array.from({ length: 9990 }, () => [{ ...fmt }, { ...fmt }])
  blank[8000] = ['Total', num(100)] // row 8004, far below
  const f = fakeDrive({ headers: ['Item', 'Amount'], rows: [['Tea', num(40)], ['Milk', num(60)], ...blank] })
  const r = await f.d.append(SHEET, 'Orders', { Item: 'Sugar', Amount: '55' })
  assert.equal(r.row, 8005, 'under the total, where Google puts it')
  assert.equal(r.checked, true)
  assert.equal(f.d.gapOf('SHEETORDERS', 'Orders'), 8004)
  const ranges = f.turns.filter(t => t.t.op === 'prepare').flatMap(t => [t.t.columnRange, ...(t.t.belowRanges || [])].filter(Boolean))
  assert.ok(ranges.length > 3)
  for (const range of ranges) {
    const m = range.match(/A(\d+):Z(\d+)$/)
    assert.ok(Number(m[2]) - Number(m[1]) + 1 <= 500, `${range} is one block at most`)
  }
  const last = ranges.at(-1).match(/Z(\d+)$/)[1]
  assert.equal(Number(last), 9993, 'read to the end of the tab')
})

test('a Total row whose label sits in the date column does not make the dates text', async () => {
  const date = (n) => ({ formattedValue: String(n), effectiveValue: { numberValue: n }, effectiveFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } })
  const rows = [[date(46383), 'Tea', num(40)], [date(46384), 'Milk', num(60)], [{ formattedValue: 'Total', effectiveValue: { stringValue: 'Total' } }, '', num(100)]]
  const f = fakeDrive({ headers: ['Date', 'Item', 'Amount'], rows })
  await f.d.append(SHEET, 'Orders', { Date: '29/12/2026', Item: 'Sugar', Amount: '55' })
  const cell = f.sheet.cells.at(-1)[0]
  assert.equal(typeof cell.effectiveValue.numberValue, 'number', 'the date went in as a date')
  // And a total far below, read through the window: the same.
  const g = fakeDrive({ headers: ['Date', 'Item', 'Amount'], rows: [[date(46383), 'Tea', num(40)], ...Array.from({ length: 6 }, () => []), [{ formattedValue: 'Grand Total', effectiveValue: { stringValue: 'Grand Total' } }, '', num(40)]] })
  await g.d.append(SHEET, 'Orders', { Date: '29/12/2026', Item: 'a', Amount: '1' })
  await g.d.append(SHEET, 'Orders', { Date: '30/12/2026', Item: 'b', Amount: '2' })
  assert.equal(typeof g.sheet.cells.at(-1)[0].effectiveValue.numberValue, 'number')
})

test('a write turn that ends with "Cannot find module" is never run again, even when Codex is found at another path', async () => {
  const f = fakeDrive()
  const realRun = f.d.run
  let writes = 0
  f.d.run = async (c, a, o) => {
    if (taskOf(o.input).op === 'write') { writes++; return { code: 1, stdout: '', stderr: "Error: Cannot find module '/old/codex.js'\n  code: 'MODULE_NOT_FOUND'" } }
    return realRun(c, a, o)
  }
  f.d.brain = { locate: () => ({ command: 'codex', prefix: [], file: '/new/codex' }) }
  await assert.rejects(f.d.append(SHEET, 'Orders', { Customer: 'Asha', Amount: '5' }), /Codex was not found on this computer/)
  assert.equal(writes, 1, 'the write turn ran once')
})

test('rows below the list are read as values only (small), and never decide a column kind', async () => {
  const D = n => ({ formattedValue: String(n), effectiveValue: { numberValue: n }, effectiveFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } })
  const fmt = { effectiveFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } }
  // A date list, a long formatted stretch, a total, and rows already under the total.
  const rows = [[D(46383), 'Tea', num(40)], ...Array.from({ length: 400 }, () => [{ ...fmt }, {}, {}]), [{ formattedValue: 'Total', effectiveValue: { stringValue: 'Total' } }, '', num(40)], [D(46384), 'Milk', num(60)]]
  const f = fakeDrive({ headers: ['Date', 'Item', 'Amount'], rows })
  const r = await f.d.append(SHEET, 'Orders', { Date: '30/12/2026', Item: 'Sugar', Amount: '55' })
  assert.equal(r.row, 405)
  assert.equal(r.checked, true)
  assert.equal(typeof f.sheet.cells.at(-1)[0].effectiveValue.numberValue, 'number', 'the date still goes in as a date')
  const prep = f.turns.filter(t => t.t.op === 'prepare' && t.t.belowRanges?.length)
  assert.ok(prep.length >= 1)
  for (const t of prep) {
    assert.equal(t.t.belowFields, 'formattedValue,effectiveValue')
    assert.match(t.input, /the rows below, .*formattedValue and effectiveValue only/i)
  }
})
