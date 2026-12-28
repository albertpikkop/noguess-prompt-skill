// The assistant's memory: ID numbers never stored, a rule written down when told once, the
// conversation kept short and across restarts. Every person and number here is invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpHome } from './helpers.js'
import { redact, hasIdNumber } from '../src/assistant/redact.js'
import { assistantPaths, ensureFolders } from '../src/assistant/home.js'
import { Memory } from '../src/assistant/memory.js'

test('redact hides ID-card style numbers but keeps phone numbers, amounts and dates', () => {
  const cases = [
    ['Member no 7305 1846 2290 please', 'Member no [ID number hidden] please'],
    ['aadhaar 730518462290', 'aadhaar [ID number hidden]'],
    ['PAN ABCPE1234F ok', 'PAN [ID number hidden] ok'],
    ['pan abcpe1234f', 'pan [ID number hidden]'],
    ['voter XYZ1234567', 'voter [ID number hidden]'],
    ['passport K1234567', 'passport [ID number hidden]'],
    ['licence MH12 2011 0012345', 'licence [ID number hidden]'],
    ['GSTIN 27ABCPE1234F1Z5', 'GSTIN [ID number hidden]'],
    ['a/c 001234567890123', 'a/c [ID number hidden]'],
  ]
  for (const [a, b] of cases) assert.equal(redact(a), b, a)
  const keep = ['call +91 98765 43210', 'phone 9876543210', 'total 4,250 rupees', 'DOB 14/03/1991', 'order 12345', 'invoice INV-2026-0042']
  for (const k of keep) assert.equal(redact(k), k, k)
  assert.equal(hasIdNumber('my number is 7305 1846 2290'), true)
  assert.equal(hasIdNumber('call 9876543210'), false)
})

test('a rule told once is written down in memory.md under its heading, without ID numbers, and read back after a restart', () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const m = new Memory(P)
  m.ensure({ name: 'Sarthi' })
  const added = m.remember([
    { kind: 'rule', text: 'Always write dates as dd/mm/yyyy' },
    { kind: 'name', text: 'Pinky = Priya Example, the shop manager' },
    { kind: 'correction', text: 'Card of Meera Testwala has member no 7305 1846 2290' },
  ])
  assert.equal(added.length, 3)
  const again = new Memory(P)
  const text = again.read()
  assert.match(text, /## Rules\n- Always write dates as dd\/mm\/yyyy/)
  assert.match(text, /## Names\n- Pinky = Priya Example/)
  assert.doesNotMatch(text, /7305/)
  assert.match(text, /\[ID number hidden\]/)
  assert.match(text, /Name: Sarthi/)
  // The same rule twice is kept once.
  assert.equal(again.remember([{ kind: 'rule', text: 'always write dates as dd/mm/yyyy' }]).length, 0)
})

test('the owner may edit memory.md by hand; their edits are kept when the assistant adds a line', () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const m = new Memory(P)
  m.ensure({ name: 'Sarthi' })
  fs.writeFileSync(P.memory, m.read().replace('## Rules\n', '## Rules\n- Never write on Sundays\n'))
  m.remember([{ kind: 'rule', text: 'Reply in Hindi' }])
  const text = m.read()
  assert.match(text, /- Never write on Sundays\n- Reply in Hindi/)
})

test('a sheet is listed in memory by name, link, tab and columns', () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const m = new Memory(P)
  m.ensure({ name: 'Sarthi' })
  m.setSheets([{ name: 'Customers 2026', url: 'https://docs.google.com/spreadsheets/d/EXAMPLE/edit', tabs: [{ name: 'Members', headers: ['Name', 'DOB', 'City'] }] }])
  const text = m.read()
  assert.match(text, /## Sheets \(set by the assistant when you connect one\)\n- "Customers 2026" https:\/\/docs\.google\.com\/spreadsheets\/d\/EXAMPLE\/edit\n  - tab "Members": Name \| DOB \| City/)
  m.setSheets([])
  assert.match(m.read(), /## Sheets[^\n]*\n- none yet/)
})

test('the conversation survives a restart, keeps only the newest lines, and hides ID numbers', () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const m = new Memory(P, { keepLines: 10 })
  for (let i = 0; i < 25; i++) m.addTurn('owner', `message ${i}`)
  m.addTurn('owner', 'number 7305 1846 2290')
  m.addTurn('assistant', 'Noted.')
  const again = new Memory(P, { keepLines: 10 })
  const recent = again.recent(5)
  assert.equal(recent.length, 5)
  assert.equal(recent.at(-1).text, 'Noted.')
  assert.equal(recent.at(-2).text, 'number [ID number hidden]')
  assert.ok(fs.readFileSync(P.conversation, 'utf8').trim().split('\n').length <= 12)
  assert.doesNotMatch(fs.readFileSync(P.conversation, 'utf8'), /7305/)
})

test('ID numbers written in Devanagari or Gurmukhi digits, or with dots, are hidden too', async () => {
  const { redact, HIDDEN } = await import('../src/assistant/redact.js')
  assert.equal(redact('आधार १२३४ ५६७८ ९०१२ है'), `आधार ${HIDDEN} है`)
  assert.equal(redact('੧੨੩੪੫੬੭੮੯੦੧੨'), HIDDEN)
  assert.equal(redact('card 4111.1111.1111.1111 ok'), `card ${HIDDEN} ok`)
  assert.equal(redact('phone ९८७६५४३२१० ok'), 'phone ९८७६५४३२१० ok', 'a 10-digit phone number stays')
  assert.equal(redact('date 12.12.2026, ₹1,200'), 'date 12.12.2026, ₹1,200')
})
