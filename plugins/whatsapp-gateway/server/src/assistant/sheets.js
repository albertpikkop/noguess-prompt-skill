// The owner's Google Sheets, through a small Apps Script the owner pastes into each sheet
// (Extensions > Apps Script) and deploys as a web app. Free, no API key, no Google Cloud project,
// and the script can only touch the sheet it lives in, so a wrong sheet or one in the trash is
// never written. The assistant writes one row by column name and reads it back.
import { randomBytes } from 'node:crypto'
import { writePrivateFile } from '../../lib/paths.js'
import { readJson } from './home.js'

export const SCRIPT_URL = /https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec/

// The script the owner pastes. The token is this computer's own secret: only this assistant can
// use the web app, even though its address must be reachable without a Google sign-in.
export function appsScript(token) {
  return `// WhatsApp assistant: lets your assistant add one row at a time to THIS sheet and read it back.
// It cannot open any other file. Paste all of this, then Deploy > New deployment > Web app,
// Execute as: Me, Who has access: Anyone. Copy the Web app URL and send it in your own chat.
const TOKEN = '${token}';

function doPost(e) {
  const out = (o) => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.token !== TOKEN) return out({ ok: false, error: 'wrong token' });
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (req.op === 'info') return out({ ok: true, name: ss.getName(), url: ss.getUrl(), id: ss.getId(), tabs: ss.getSheets().map(tabInfo) });
    if (req.op === 'append') return out(append(ss, req.tab, req.values));
    return out({ ok: false, error: 'unknown op' });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  }
}

function tabInfo(sh) {
  const cols = Math.max(1, sh.getLastColumn());
  return { name: sh.getName(), headers: sh.getRange(1, 1, 1, cols).getDisplayValues()[0], lastRow: sh.getLastRow() };
}

function append(ss, tabName, values) {
  const sh = ss.getSheetByName(tabName);
  if (!sh) return { ok: false, error: 'no tab ' + tabName };
  const cols = Math.max(1, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, cols).getDisplayValues()[0];
  const idx = {};
  for (const k in values) {
    const i = headers.findIndex(h => String(h).trim().toLowerCase() === String(k).trim().toLowerCase());
    if (i < 0) return { ok: false, error: 'no column ' + k };
    idx[k] = i;
  }
  // The first row after the last one that has anything in these columns: rows stay together.
  const last = sh.getLastRow();
  let row = 2;
  if (last >= 2) {
    const data = sh.getRange(2, 1, last - 1, cols).getDisplayValues();
    for (let r = data.length - 1; r >= 0; r--) { if (data[r].some(v => String(v).trim() !== '')) { row = r + 3; break; } }
  }
  for (const k in values) {
    const cell = sh.getRange(row, idx[k] + 1);
    let v = String(values[k]);
    // Long numbers and numbers with a leading zero stay exactly as written (as text).
    if (/^[0-9][0-9 ]{9,}$/.test(v) || /^0[0-9]+$/.test(v)) cell.setNumberFormat('@');
    if (/^[=+@-]/.test(v)) v = "'" + v;
    cell.setValue(v);
  }
  SpreadsheetApp.flush();
  const back = sh.getRange(row, 1, 1, cols).getDisplayValues()[0];
  const readBack = {};
  for (const k in idx) readBack[k] = back[idx[k]];
  return { ok: true, row: row, readBack: readBack, sheet: ss.getName(), id: ss.getId(), tab: tabName };
}
`
}

export class Sheets {
  // drive: sheets the owner's Codex reaches through its Google Drive connector (see drive-sheets.js).
  constructor({ P, fetchImpl = globalThis.fetch, timeoutMs = 30000, drive = null }) {
    Object.assign(this, { P, fetchImpl, timeoutMs, drive })
  }

  data() { return readJson(this.P.sheets, { token: null, sheets: [] }) }
  save(d) { writePrivateFile(this.P.sheets, JSON.stringify(d, null, 2) + '\n') }

  token() {
    const d = this.data()
    if (d.token) return d.token
    const token = randomBytes(18).toString('hex')
    this.save({ ...d, token })
    return token
  }

  script() {
    const text = appsScript(this.token())
    writePrivateFile(this.P.sheetScript, text)
    return { text, file: this.P.sheetScript }
  }

  list() { return this.data().sheets.map(({ scriptUrl, ...rest }) => rest) }

  find({ sheetName, link }) {
    const id = String(link || '').match(/\/d\/([A-Za-z0-9_-]+)/)?.[1]
    const all = this.data().sheets
    return all.find(s => id && s.id === id) || all.find(s => s.name.toLowerCase() === String(sheetName || '').trim().toLowerCase()) || null
  }

  async call(scriptUrl, body) {
    const ctl = AbortSignal.timeout(this.timeoutMs)
    let res
    try {
      res = await this.fetchImpl(scriptUrl, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: this.token(), ...body }), redirect: 'follow', signal: ctl })
    } catch (e) { throw new Error(`could not reach the sheet's script (${e.message})`) }
    const text = await res.text()
    let j
    try { j = JSON.parse(text) } catch { throw new Error('the sheet\'s script did not answer as expected: is it deployed as a web app with access "Anyone"?') }
    if (!j.ok) throw new Error(j.error === 'wrong token' ? 'the sheet\'s script has another token: paste the script again from "connect my sheet"' : `the sheet said: ${j.error}`)
    return j
  }

  // A new or updated sheet from its web app address. Returns the sheet as stored.
  // A sheet that is already connected with another script address is not replaced unless asked
  // ({ replace: true }, after the owner's yes): then it returns { conflict: true, name }.
  async connect(scriptUrl, { replace = false } = {}) {
    const info = await this.call(scriptUrl, { op: 'info' })
    const sheet = { name: info.name, url: info.url, id: info.id, tabs: info.tabs.map(t => ({ name: t.name, headers: t.headers.map(h => String(h).trim()) })), scriptUrl }
    const d = this.data()
    const old = d.sheets.find(s => s.id === sheet.id)
    if (old && old.scriptUrl !== scriptUrl && !replace) return { conflict: true, name: old.name }
    this.save({ ...d, sheets: [...d.sheets.filter(s => s.id !== sheet.id), sheet] })
    return sheet
  }

  // A sheet reached through Google Drive in Codex, kept with the others (no script address).
  // A row far below the list that new rows go under (Google Drive sheets only), or null.
  gapOf(sheet, tab) {
    const full = this.list().find(s => s.id === sheet?.id)
    return full?.via === 'drive' && this.drive?.gapOf ? this.drive.gapOf(full.id, tab) : null
  }

  addDrive(sheet) {
    const d = this.data()
    const kept = { name: sheet.name, url: sheet.url, id: sheet.id, tabs: sheet.tabs || [], via: 'drive' }
    this.save({ ...d, sheets: [...d.sheets.filter(s => s.id !== sheet.id), kept] })
    return kept
  }

  async append(sheet, tab, values) {
    const full = this.data().sheets.find(s => s.id === sheet.id)
    if (!full) throw new Error(`"${sheet.name}" is no longer connected`)
    if (full.via === 'drive') {
      if (!this.drive) throw new Error('Google Drive in Codex is not available here')
      return this.drive.append(full, tab, values)
    }
    const r = await this.call(full.scriptUrl, { op: 'append', tab, values })
    // The same spreadsheet by its id; a new name only means the owner renamed it (older scripts
    // send the name alone: then the stored address, made for this one sheet, decides).
    if (r.id && r.id !== full.id) throw new Error(`the script answered for another spreadsheet ("${r.sheet}"); nothing more was written`)
    if (r.sheet && r.sheet !== full.name) {
      const d = this.data()
      this.save({ ...d, sheets: d.sheets.map(s => (s.id === full.id ? { ...s, name: r.sheet } : s)) })
    }
    return { row: r.row, readBack: r.readBack }
  }
}
