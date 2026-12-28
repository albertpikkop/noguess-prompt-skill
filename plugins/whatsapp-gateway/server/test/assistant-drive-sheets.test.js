// Sheets through the owner's Google Drive connector in Codex: one locked-down Codex turn per call.
// A fake run() stands in for Codex; the connector's own behaviour is tested in test/rehearsal.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpHome } from './helpers.js'
import { DriveSheets, driveArgs, drivePrompt, toolCalls, appendRequest, DRIVE_APP, MARKER } from '../src/assistant/drive-sheets.js'
import { reachOldSheets } from '../src/assistant/move-sheets.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'

const SHEET = { id: 'SHEETORDERS', name: 'Orders Dec', url: 'https://docs.google.com/spreadsheets/d/SHEETORDERS/edit', tabs: [{ name: 'Orders', headers: ['Date', 'Customer', 'Amount'] }], via: 'drive' }
const call = (tool, args, result, status = 'completed', error = null) => JSON.stringify({ type: 'item.completed', item: { type: 'mcp_tool_call', server: 'codex_apps', tool, arguments: args, result, error: error ? { message: error } : null, status } })
const sc = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }], structured_content: data })
const event = tool => call(tool, {}, sc({}))
const taskOf = input => JSON.parse(input.split('\n')[0].slice(MARKER.length))

// A fake Google Sheet behind a fake Codex: it plays the connector calls a turn asks for.
function fakeDrive({ headers = ['Date', 'Customer', 'Amount'], rows = [['28/12', 'Ravi', '4,250']], tamper = null, read = null } = {}) {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const sheet = { rows: [headers, ...rows] }
  const turns = []
  const run = async (cmd, args, opts) => {
    const t = taskOf(opts.input)
    turns.push({ t, args, input: opts.input })
    const events = []
    let answer = { ok: true, error: null, detail: null, sheet: null, tabs: null, tools: null }
    if (t.op === 'read') answer = read ? read(t).answer : { ...answer, sheet: { id: 'SHEETORDERS', name: 'Orders Dec', url: SHEET.url, trashed: false }, tabs: [{ name: 'Orders', headers }], tools: ['get_spreadsheet_metadata', 'batch_update_spreadsheet'] }
    if (t.op === 'read') events.push(call('get_spreadsheet_metadata', { spreadsheet_id: 'SHEETORDERS' }, sc({ spreadsheetId: 'SHEETORDERS' })))
    if (t.op === 'prepare') {
      events.push(call('get_spreadsheet_metadata', { spreadsheet_id: t.id }, sc({ spreadsheetId: t.id, sheets: [{ properties: { sheetId: 0, title: 'Notes' } }, { properties: { sheetId: 1234, title: 'Orders' } }] })))
      events.push(call('get_spreadsheet_cells', { range: t.headerRange }, sc({ range: t.headerRange, values: [sheet.rows[0]] })))
      events.push(call('get_spreadsheet_cells', { range: t.columnRange }, sc({ range: t.columnRange, values: sheet.rows.map(r => [r[0]]) })))
    }
    if (t.op === 'write') {
      let requests = t.requests
      if (tamper) requests = tamper(structuredClone(requests))
      events.push(call('batch_update_spreadsheet', { spreadsheet_id: t.id, requests }, sc({ replies: [{}] })))
      for (const r of requests) if (r.appendCells) sheet.rows.push(r.appendCells.rows[0].values.map(c => c.userEnteredValue?.stringValue ?? ''))
      const from = Number(t.readRange.match(/!A(\d+):/)[1])
      events.push(call('get_spreadsheet_cells', { range: t.readRange }, sc({ range: t.readRange, values: sheet.rows.slice(from - 1, from + 5) })))
    }
    fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify(answer))
    return { code: 0, stdout: events.join('\n'), stderr: '' }
  }
  return { d: new DriveSheets({ P, settings: structuredClone(SETTINGS_DEFAULTS), codex: { command: 'codex', prefix: [] }, run }), turns, sheet }
}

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
  assert.deepEqual(r, { row: 3, readBack: { Date: '28/12', Customer: 'Sunita', Amount: '1,600' } })
  assert.deepEqual(f.sheet.rows.at(-1), ['28/12', 'Sunita', '1,600'])
  assert.equal(f.turns[1].t.requests[0].appendCells.sheetId, 1234, 'the Orders tab, not the first tab')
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
    assert.equal(f.turns.length, 2, 'no second write')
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
  const elsewhere = await reachOldSheets([{ ...plan[0], found: { sheets: [{ link: NOW, tabs: [] }] } }], by(() => ({ ...good, sheet: { id: 'OTHER', name: 'x', url: 'u', trashed: false } })))
  assert.match(elsewhere.why, /opened as another file/)
})
