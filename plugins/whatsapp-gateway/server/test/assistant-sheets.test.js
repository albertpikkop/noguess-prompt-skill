// The sheet route: the Apps Script the owner pastes runs here against a fake spreadsheet, so the
// real script code is tested: rows by column name, after the last filled row, long numbers and
// leading zeros kept, formulas never run, the row read back, the token checked.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpHome } from './helpers.js'
import { Sheets, appsScript, SCRIPT_URL } from '../src/assistant/sheets.js'
import { assistantPaths, ensureFolders } from '../src/assistant/home.js'

const URL1 = 'https://script.google.com/macros/s/AKfycbExampleExampleExample123/exec'

// A tiny stand-in for one Google spreadsheet, enough for the script.
function fakeSpreadsheet(name, tabs) {
  const sheets = Object.entries(tabs).map(([tab, rows]) => {
    const fmt = {}
    const cell = (r, c) => rows[r - 1]?.[c - 1] ?? ''
    const sheet = {
      getName: () => tab,
      getLastRow: () => rows.length,
      getLastColumn: () => Math.max(...rows.map(r => r.length)),
      getRange: (r, c, nr = 1, nc = 1) => ({
        getDisplayValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => String(cell(r + i, c + j)))),
        setNumberFormat: f => { fmt[`${r},${c}`] = f },
        setValue: v => {
          while (rows.length < r) rows.push([])
          let shown = String(v)
          if (shown.startsWith("'")) shown = shown.slice(1)
          else if (fmt[`${r},${c}`] !== '@' && /^[0-9 ]+$/.test(shown)) shown = String(Number(shown.replace(/ /g, '')))
          rows[r - 1][c - 1] = shown
        },
      }),
    }
    return sheet
  })
  return { getName: () => name, getUrl: () => `https://docs.google.com/spreadsheets/d/ID${name.replace(/\W/g, '')}/edit`, getId: () => `ID${name.replace(/\W/g, '')}`, getSheets: () => sheets, getSheetByName: n => sheets.find(s => s.getName() === n) || null }
}

function scriptRunner(token, ss) {
  const ContentService = { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => ({ text: t }) }) }
  const SpreadsheetApp = { getActiveSpreadsheet: () => ss, flush: () => {} }
  const doPost = new Function('ContentService', 'SpreadsheetApp', `${appsScript(token)}\nreturn doPost`)(ContentService, SpreadsheetApp)
  return async (url, opts) => ({ text: async () => doPost({ postData: { contents: opts.body } }).text })
}

function setup(rows) {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const probe = new Sheets({ P })
  const ss = fakeSpreadsheet('Customers 2026', { Members: rows, Notes: [['Date', 'Note']] })
  const sheets = new Sheets({ P, fetchImpl: scriptRunner(probe.token(), ss) })
  return { P, sheets, rows }
}

test('connect reads the sheet\'s name, link, tabs and columns; the script address and token stay private', async () => {
  const { sheets, P } = setup([['Name', 'Phone', 'City']])
  const sh = await sheets.connect(URL1)
  assert.equal(sh.name, 'Customers 2026')
  assert.deepEqual(sheets.list()[0].tabs, [{ name: 'Members', headers: ['Name', 'Phone', 'City'] }, { name: 'Notes', headers: ['Date', 'Note'] }])
  assert.equal(sheets.list()[0].scriptUrl, undefined, 'not handed to Codex')
  assert.equal(sheets.find({ link: 'https://docs.google.com/spreadsheets/d/IDCustomers2026/edit#gid=0' })?.name, 'Customers 2026')
  assert.match(fs.readFileSync(P.sheets, 'utf8'), /"token"/)
  assert.ok(SCRIPT_URL.test(`here it is ${URL1} thanks`))
})

test('a row goes after the last filled row, by column name, numbers kept exactly, and is read back', async () => {
  const { sheets, rows } = setup([['Name', 'Phone', 'City', 'Member No.'], ['Ravi Example', '9876543210', 'Exampur', ''], [], ['', '', '', '']])
  const sh = await sheets.connect(URL1)
  const r = await sheets.append(sh, 'Members', { 'member no.': '7305 1846 2290', Name: 'Meera Testwala', Phone: '0123456789', City: '=HYPERLINK("x")' })
  assert.equal(r.row, 3)
  assert.deepEqual(rows[2], ['Meera Testwala', '0123456789', '=HYPERLINK("x")', '7305 1846 2290'])
  assert.deepEqual(r.readBack, { 'member no.': '7305 1846 2290', Name: 'Meera Testwala', Phone: '0123456789', City: '=HYPERLINK("x")' })
})

test('a column that is not there, a wrong token or an unreachable script: nothing written, plain reasons', async () => {
  const { sheets, rows } = setup([['Name']])
  const sh = await sheets.connect(URL1)
  await assert.rejects(sheets.append(sh, 'Members', { Phone: '1' }), /no column Phone/)
  await assert.rejects(sheets.append(sh, 'Nope', { Name: 'x' }), /no tab Nope/)
  assert.equal(rows.length, 1)
  const P2 = ensureFolders(assistantPaths(tmpHome()))
  const other = new Sheets({ P: P2, fetchImpl: scriptRunner('another-token', fakeSpreadsheet('X', { A: [['h']] })) })
  await assert.rejects(other.connect(URL1), /another token/)
  const down = new Sheets({ P: P2, fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND') } })
  await assert.rejects(down.connect(URL1), /could not reach/)
  const html = new Sheets({ P: P2, fetchImpl: async () => ({ text: async () => '<html>Sign in</html>' }) })
  await assert.rejects(html.connect(URL1), /access "Anyone"/)
})

test('the script text the owner pastes holds this computer\'s token and only touches its own sheet', () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const s = new Sheets({ P })
  const { text, file } = s.script()
  assert.ok(text.includes(`const TOKEN = '${s.token()}'`))
  assert.ok(text.includes('SpreadsheetApp.getActiveSpreadsheet()'))
  assert.ok(!/DriveApp|openById|openByUrl|UrlFetchApp/.test(text))
  assert.equal(fs.readFileSync(file, 'utf8'), text)
})
