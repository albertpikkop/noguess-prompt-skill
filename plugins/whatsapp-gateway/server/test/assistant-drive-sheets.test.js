// Sheets through the owner's Google Drive connector in Codex: one locked-down Codex turn per call.
// A fake run() stands in for Codex; the connector's own behaviour is tested in test/rehearsal.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpHome } from './helpers.js'
import { DriveSheets, driveArgs, drivePrompt, toolCalls, DRIVE_APP, MARKER } from '../src/assistant/drive-sheets.js'
import { reachOldSheets } from '../src/assistant/move-sheets.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'

const SHEET = { id: 'SHEETORDERS', name: 'Orders Dec', url: 'https://docs.google.com/spreadsheets/d/SHEETORDERS/edit', tabs: [{ name: 'Orders', headers: ['Date', 'Customer', 'Amount'] }], via: 'drive' }
const event = (tool, status = 'completed') => JSON.stringify({ type: 'item.completed', item: { type: 'mcp_tool_call', server: 'codex_apps', tool, status } })

function drive(reply) {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const calls = []
  const run = async (cmd, args, opts) => {
    calls.push({ args, input: opts.input })
    const { answer, events = [] } = reply(opts.input)
    fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify(answer))
    return { code: 0, stdout: events.join('\n'), stderr: '' }
  }
  return { d: new DriveSheets({ P, settings: structuredClone(SETTINGS_DEFAULTS), codex: { command: 'codex', prefix: [] }, run }), calls }
}
const ok = extra => ({ ok: true, error: null, detail: null, sheet: { id: 'SHEETORDERS', name: 'Orders Dec', url: SHEET.url, trashed: false }, tab: 'Orders', row: 7, readBack: null, tabs: null, ...extra })

test('the sheet turn: shell, web search and other apps off; only the named Drive tools on; nothing from the chat', () => {
  const a = driveArgs({ turnDir: '/t', schemaFile: '/t/s.json', outFile: '/t/o.json', model: 'm', effort: 'low' })
  const off = a.flatMap((x, i) => (x === '--disable' ? [a[i + 1]] : []))
  for (const f of ['shell_tool', 'unified_exec', 'browser_use', 'computer_use', 'plugins', 'memories']) assert.ok(off.includes(f), f)
  assert.ok(!off.includes('apps'), 'apps stay on for this turn only')
  const c = a.flatMap((x, i) => (x === '-c' ? [a[i + 1]] : []))
  assert.ok(c.includes('web_search="disabled"'))
  assert.ok(c.includes('apps._default.enabled=false'))
  assert.ok(c.includes(`apps.${DRIVE_APP}.default_tools_enabled=false`))
  assert.ok(c.includes(`apps.${DRIVE_APP}.tools.batch_update_spreadsheet.enabled=true`))
  assert.ok(!c.some(x => /delete|trash|update_file|share/.test(x)))
  assert.equal(a[a.indexOf('--sandbox') + 1], 'read-only')
  assert.ok(a.includes('--json'))
  const p = drivePrompt({ op: 'append', sheet: { id: 'X' }, tab: 'Orders', headers: ['Date'], values: { Date: '=HYPERLINK("x")' } })
  assert.ok(p.startsWith(MARKER))
  assert.match(p, /stringValue/)
  assert.match(p, /never as a formula/)
})

test('a row is "written" only when the write tool ran once and no other changing tool ran', async () => {
  const good = drive(() => ({ answer: ok({ readBack: [{ column: 'Customer', value: 'Ravi' }] }), events: [event('get_spreadsheet_metadata'), event('batch_update_spreadsheet'), event('get_spreadsheet_cells')] }))
  const r = await good.d.append(SHEET, 'Orders', { Customer: 'Ravi' })
  assert.deepEqual(r, { row: 7, readBack: { Customer: 'Ravi' } })
  assert.ok(!good.calls[0].input.includes('hello from the chat'))
  for (const [events, why] of [
    [[event('get_spreadsheet_cells')], /did not confirm the write/],
    [[event('batch_update_spreadsheet'), event('batch_update_spreadsheet')], /wrote 2 times/],
    [[event('batch_update_spreadsheet'), event('update_file')], /used update_file/],
  ]) {
    const bad = drive(() => ({ answer: ok({ readBack: [{ column: 'Customer', value: 'Ravi' }] }), events }))
    await assert.rejects(bad.d.append(SHEET, 'Orders', { Customer: 'Ravi' }), why)
  }
  const other = drive(() => ({ answer: ok({ sheet: { id: 'OTHER', name: 'Orders Dec (old)', url: 'u', trashed: false } }), events: [event('batch_update_spreadsheet')] }))
  await assert.rejects(other.d.append(SHEET, 'Orders', { Customer: 'Ravi' }), /another sheet/)
})

test('connector missing or a trashed sheet: a plain reason; the move then changes nothing', async () => {
  const missing = drive(() => ({ answer: { ok: false, error: 'connector_missing', detail: null, sheet: null, tab: null, row: null, readBack: null, tabs: null } }))
  await assert.rejects(missing.d.read({ id: 'SHEETORDERS' }), /Google Drive is not connected in Codex/)
  const trashed = drive(() => ({ answer: ok({ sheet: { id: 'SHEETORDERS', name: 'Orders Dec', url: SHEET.url, trashed: true }, tabs: [] }) }))
  await assert.rejects(trashed.d.read({ id: 'SHEETORDERS' }), /in the Google Drive trash/)
  const plan = [{ name: 'sunny', found: { sheets: [{ link: SHEET.url, tabs: ['Orders'] }] } }]
  const no = await reachOldSheets(plan, trashed.d)
  assert.equal(no.ok, false)
  assert.match(no.why, /trash/)
  const yes = await reachOldSheets(plan, drive(() => ({ answer: ok({ tabs: [{ name: 'Orders', headers: ['Date', 'Customer', 'Amount'] }] }) })).d)
  assert.equal(yes.ok, true)
  assert.deepEqual(yes.reached[0].tabs, [{ name: 'Orders', headers: ['Date', 'Customer', 'Amount'] }])
  const elsewhere = await reachOldSheets(plan, drive(() => ({ answer: ok({ sheet: { id: 'OTHER', name: 'x', url: 'u', trashed: false }, tabs: [] }) })).d)
  assert.match(elsewhere.why, /opened as another file/)
})

test('toolCalls reads only completed MCP tool calls from the event stream', () => {
  const out = toolCalls(['not json', event('batch_update_spreadsheet'), JSON.stringify({ type: 'item.started', item: { type: 'mcp_tool_call', tool: 'x' } }), event('fetch', 'failed')].join('\n'))
  assert.deepEqual(out, [{ tool: 'batch_update_spreadsheet', status: 'completed' }, { tool: 'fetch', status: 'failed' }])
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
