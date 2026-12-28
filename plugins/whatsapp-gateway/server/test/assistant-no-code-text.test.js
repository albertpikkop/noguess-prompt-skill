// When Codex's own files are gone (an app update half done), Node prints "Cannot find module"
// with "code: 'MODULE_NOT_FOUND'". The reply is the plain Codex-missing line, never that text.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpHome } from './helpers.js'
import { CodexBrain } from '../src/assistant/brain.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'
import { failed } from '../src/assistant/words.js'
import { DriveSheets } from '../src/assistant/drive-sheets.js'

const NODE_GONE = [
  'node:internal/modules/cjs/loader:1228',
  '  throw err;',
  '  ^',
  '',
  "Error: Cannot find module 'C:\\Users\\Asha\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'",
  '    at Module._resolveFilename (node:internal/modules/cjs/loader:1225:15)',
  '    at node:internal/main/run_main_module:28:49 {',
  "  code: 'MODULE_NOT_FOUND',",
  '  requireStack: []',
  '}',
  '',
  'Node.js v22.24.0',
].join('\n')
const input = { items: [{ kind: 'text', text: 'hi' }], images: [], memory: '', conversation: [], name: 'Helper' }
const codeText = /MODULE_NOT_FOUND|code:|requireStack|[{}]|node:internal/

test('Codex files gone: found again when it moved, else the plain Codex-missing line', async () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const old = { command: 'node', prefix: ['/old/codex.js'], file: '/old/codex.js' }
  const moved = { command: 'node', prefix: ['/new/codex.js'], file: '/new/codex.js' }
  const run = async (cmd, args) => {
    if (args[0] === '/old/codex.js') return { code: 1, stdout: '', stderr: NODE_GONE }
    fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify({ reply: 'hello again' }))
    return { code: 0, stdout: '', stderr: '' }
  }
  const settings = structuredClone(SETTINGS_DEFAULTS)
  const b = new CodexBrain({ codex: old, settings, P, run, find: () => moved })
  assert.equal((await b.answer(input)).reply, 'hello again')

  const gone = new CodexBrain({ codex: old, settings, P, run, find: () => null })
  const e = await gone.answer(input).then(() => null, x => x)
  assert.match(e.message, /Codex was not found on this computer/)
  const line = failed(e.message)
  assert.match(line, /Codex is missing on this computer/)
  assert.doesNotMatch(line, codeText)
})

test('any failure line: no raw code text, even from an error nobody mapped', () => {
  for (const why of [NODE_GONE, "Codex stopped: Error: boom { code: 'EACCES', errno: -13 }", "spawn EPERM (code: 'EPERM',)"]) {
    const line = failed(why)
    assert.doesNotMatch(line, codeText, line)
    assert.ok(line.length < 400)
  }
})

test('a line with words is kept: a sign-in or limit error still gets its own plain line', () => {
  assert.match(failed('ERROR: 401 Unauthorized'), /signed out/)
  assert.match(failed('stream error: usage limit reached'), /limit/)
  assert.match(failed('Error: something odd happened'), /something odd happened/)
})

test('Codex files gone during a sheet turn: the plain Codex-missing words, no code text, no path', async () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const SHEET = { id: 'SHEETX', name: 'Orders', url: 'https://docs.google.com/spreadsheets/d/SHEETX/edit', tabs: [{ name: 'Orders', headers: ['Item'] }], via: 'drive' }
  for (const brain of [null, { locate: () => null }]) {
    const d = new DriveSheets({ P, settings: structuredClone(SETTINGS_DEFAULTS), codex: { command: 'node', prefix: ['/old/codex.js'], file: '/old/codex.js' }, run: async () => ({ code: 1, stdout: '', stderr: NODE_GONE }), brain })
    const e = await d.append(SHEET, 'Orders', { Item: 'Tea' }).then(() => null, x => x)
    assert.match(e.message, /Codex was not found on this computer/)
    assert.doesNotMatch(e.message, /Node\.js|Asha|codex\.js|MODULE/)
  }
})
