// The night turn of the learning loop is locked down like every other Codex turn: a Codex that
// refuses "--disable" or cannot switch off its shell is not used, never run with tools on.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpHome } from './helpers.js'
import { jsonTurn } from '../src/learn/codex-turn.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'

function setup(stderrFor) {
  const P = ensureFolders(assistantPaths(path.join(tmpHome(), 'gw')))
  const calls = []
  const run = async (cmd, args) => { calls.push(args); return { code: 2, stdout: '', stderr: stderrFor(args) } }
  return { P, calls, go: () => jsonTurn({ codex: { command: 'codex', prefix: [] }, settings: { ...SETTINGS_DEFAULTS }, P, schema: {}, prompt: 'night', run }) }
}

test('a Codex that refuses --disable is not used: no turn ever runs without it', async () => {
  const s = setup(() => "error: unexpected argument '--disable' found")
  await assert.rejects(s.go(), /too old|codex update/)
  assert.ok(s.calls.length >= 1)
  for (const a of s.calls) assert.ok(a.includes('--disable'), 'every attempt keeps --disable')
})

test('a Codex that does not know shell_tool is not used: the shell is never left on', async () => {
  const s = setup(() => 'Error: Unknown feature flag: shell_tool')
  await assert.rejects(s.go(), /cannot switch off its shell/)
  for (const a of s.calls) assert.ok(a.join(' ').includes('--disable shell_tool'))
})

test('an optional flag or another feature may still be left out', async () => {
  let n = 0
  const s = setup(args => (n++ === 0 ? 'Error: Unknown feature flag: browser_use' : args.includes('--effort') ? "error: unexpected argument '--effort' found" : 'other failure'))
  await assert.rejects(s.go(), /other failure/)
  const pairs = a => a.flatMap((x, i) => (x === '--disable' ? [a[i + 1]] : []))
  assert.ok(!pairs(s.calls.at(-1)).includes('browser_use'))
  assert.ok(pairs(s.calls.at(-1)).includes('shell_tool'))
  assert.ok(!s.calls.at(-1).includes('--effort'))
  assert.ok(s.calls.at(-1).join(' ').includes('--disable shell_tool'))
})
