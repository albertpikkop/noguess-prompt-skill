// A Codex stand-in with the fake Google Sheets connector and its sheets, in a throwaway folder.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

export const HEAD = ['Date', 'Supplier', 'Item', 'Qty', 'Amount']
export const SHEETS = () => ({
  sheets: [
    { id: 'SHEETSTOCK2026AAAAAAAAAA', name: 'Stock 2026', tabs: [
      { name: 'Purchases', headers: HEAD, rows: [] },
      // Column A (Date) stays empty for the ten rows after the first one.
      { name: 'Ledger', headers: HEAD, rows: [['01-12-2026', 'Example Traders', 'Boxes', '10', '2100'], ...Array.from({ length: 10 }, (_, i) => ['', 'Example Traders', `Item ${i + 1}`, '1', '100'])] },
      // Two columns with the same name.
      { name: 'Dupes', headers: ['Date', 'Item', 'Amount', 'Amount'], rows: [] },
      // Real number and date columns, as an owner's sheet usually has them.
      // A new tab: no filled cells yet, so no column has a kind.
      { name: 'Customers', headers: ['Name', 'Mobile', 'Pin', 'Amount', 'Code'], rows: [] },
      { name: 'Typed', headers: HEAD, types: { Date: 'DATE', Qty: 'NUMBER', Amount: 'NUMBER' }, rows: [[{ n: 46357, fmt: 'DATE' }, 'Example Traders', 'Boxes', { n: 10, fmt: 'NUMBER' }, { n: 2100, fmt: 'NUMBER' }]] },
    ] },
    { id: 'SHEETSTOCK2026COPYAAAAAA', name: 'Stock 2026 copy', tabs: [{ name: 'Purchases', headers: HEAD, rows: [] }] },
    { id: 'SHEETSTOCK2025AAAAAAAAAA', name: 'Stock 2025', trashed: true, tabs: [{ name: 'Purchases', headers: HEAD, rows: [] }] },
    { id: 'SHEETTWINONEAAAAAAAAAAAA', name: 'Orders', tabs: [{ name: 'Orders', headers: HEAD, rows: [] }] },
    { id: 'SHEETTWINTWOAAAAAAAAAAAA', name: 'Orders', tabs: [{ name: 'Orders', headers: HEAD, rows: [] }] },
  ],
})

// A folder with the stand-in installed as a Codex program, its plan and its sheets.
export function codexWithSheets({ plan = {}, state = SHEETS() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake connector '))
  for (const f of ['codex-stand-in.mjs', 'fake-sheets-connector.mjs']) fs.copyFileSync(path.join(here, f), path.join(dir, f))
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}')
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan))
  fs.writeFileSync(path.join(dir, 'sheets-state.json'), JSON.stringify(state))
  return {
    dir,
    js: path.join(dir, 'codex-stand-in.mjs'),
    state: () => JSON.parse(fs.readFileSync(path.join(dir, 'sheets-state.json'), 'utf8')),
    setPlan: p => fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(p)),
    calls: () => { try { return fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)) } catch { return [] } },
  }
}
