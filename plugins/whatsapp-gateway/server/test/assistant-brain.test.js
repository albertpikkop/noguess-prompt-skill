// The Codex call: the student's own Codex, no session kept, no MCP servers or owner settings,
// read-only, the original photo attached, and graceful with older Codex versions. A fake codex
// stands in for the real one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpHome, withEnv } from './helpers.js'
import { CodexBrain, execArgs, parseAnswer, refusedFlag, DISABLED_FEATURES } from '../src/assistant/brain.js'
import { findCodex, launchFor, loginStatus } from '../src/assistant/codex.js'
import { buildPrompt } from '../src/assistant/prompt.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex.mjs')
const codex = { command: process.execPath, prefix: [FAKE] }

function brainIn(home, over = {}) {
  const P = ensureFolders(assistantPaths(home))
  const saved = []
  const b = new CodexBrain({ codex, settings: { ...structuredClone(SETTINGS_DEFAULTS), ...over }, P, onSettings: c => saved.push(c) })
  return { b, P, saved, log: path.join(home, 'codex-calls.jsonl') }
}

const calls = log => fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l))

test('the exec call: ephemeral, no user config, read-only, apps off, photo attached, prompt on stdin', async () => {
  const home = path.join(tmpHome(), 'Home With Space')
  fs.mkdirSync(home)
  const { b, log } = brainIn(home)
  const photo = path.join(home, 'card photo.jpg')
  fs.writeFileSync(photo, 'JPEG')
  const out = await withEnv({ FAKE_CODEX_LOG: log }, () => b.answer({ items: [{ kind: 'photo', text: 'add this', image: photo }], images: [photo], memory: '# memory', conversation: [], name: 'Sarthi' }))
  assert.equal(out.reply, 'seen 1 image(s)')
  const [c] = calls(log)
  for (const f of ['exec', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check', '--output-schema', '--output-last-message']) assert.ok(c.args.includes(f), f)
  assert.equal(c.args[c.args.indexOf('--sandbox') + 1], 'read-only')
  // Every tool off: no shell, browser, computer use, plugins or apps, so nothing on the disk is read.
  const off = c.args.flatMap((a, i) => (a === '--disable' ? [c.args[i + 1]] : []))
  for (const f of ['shell_tool', 'unified_exec', 'computer_use', 'browser_use', 'plugins', 'apps']) assert.ok(off.includes(f), f)
  assert.equal(c.args[c.args.indexOf('--image') + 1], photo)
  assert.equal(c.args.at(-1), '-')
  assert.match(c.input, /You are Sarthi/)
  assert.match(c.input, /photo \(image 1\), caption: "add this"/)
  assert.ok(!c.args.some(a => /dangerously|full-access|workspace-write/.test(a)))
  // The turn folder Codex ran in is empty of anything else and removed afterwards.
  assert.equal(fs.existsSync(c.cwd), false)
})

test('a flag this Codex does not know is left out and remembered; a missing model falls back to the default', async () => {
  const { b, saved, log } = brainIn(tmpHome())
  await withEnv({ FAKE_CODEX_LOG: log, FAKE_CODEX_REFUSE: '--no-read-memories', FAKE_CODEX_MODE: 'no-model' }, () => b.answer({ items: [{ kind: 'text', text: 'hi' }], images: [], memory: '', conversation: [] }))
  assert.deepEqual(saved, [{ codexDroppedFlags: ['--no-read-memories'] }, { model: '', effort: '' }])
  const last = calls(log).at(-1)
  assert.ok(!last.args.includes('--no-read-memories'))
  assert.ok(!last.args.includes('--model'))
})

test('a tool name this Codex does not know is left out alone; the other tools stay off', async () => {
  const { b, saved, log } = brainIn(tmpHome())
  await withEnv({ FAKE_CODEX_LOG: log, FAKE_CODEX_UNKNOWN_FEATURE: 'in_app_browser,browser_use_external' }, () => b.answer({ items: [{ kind: 'text', text: 'hi' }], images: [], memory: '', conversation: [] }))
  assert.deepEqual(saved.at(-1), { codexDroppedFlags: ['feature:in_app_browser', 'feature:browser_use_external'] })
  const last = calls(log).at(-1)
  const off = last.args.flatMap((a, i) => (a === '--disable' ? [last.args[i + 1]] : []))
  assert.deepEqual(off, DISABLED_FEATURES.filter(f => !['in_app_browser', 'browser_use_external'].includes(f)))
})

test('a required flag missing means Codex is too old: said plainly', async () => {
  const { b, log } = brainIn(tmpHome())
  await withEnv({ FAKE_CODEX_LOG: log, FAKE_CODEX_REFUSE: '--ephemeral' }, async () => {
    await assert.rejects(b.answer({ items: [], images: [], memory: '', conversation: [] }), /too old.*--ephemeral.*codex update/)
  })
})

test('a usage limit comes back as one plain reason', async () => {
  const { b } = brainIn(tmpHome())
  await withEnv({ FAKE_CODEX_MODE: 'limit' }, async () => {
    await assert.rejects(b.answer({ items: [], images: [], memory: '', conversation: [] }), /usage limit/)
  })
})

test('an answer without the schema still parses; nothing invented when fields are missing', () => {
  assert.equal(parseAnswer('Here: {"reply":"hi"}').reply, 'hi')
  assert.deepEqual(parseAnswer('{"reply":"x","sheetWrites":"bad"}').sheetWrites, [])
  assert.equal(parseAnswer('{"reply":"x","sheetWrite":{"sheetName":"A","tab":"B","values":[]}}').sheetWrites.length, 1)
  assert.equal(parseAnswer('just text').reply, 'just text')
  assert.throws(() => parseAnswer(''), /no answer/)
  assert.equal(refusedFlag("error: unexpected argument '--ephemeral' found"), '--ephemeral')
})

test('the prompt marks forwarded text and unclear voice, and carries memory and the conversation', () => {
  const p = buildPrompt({
    name: 'Sarthi', memory: '## Rules\n- Reply in Hindi',
    conversation: [{ who: 'owner', text: 'hello' }, { who: 'assistant', text: 'namaste' }],
    items: [
      { kind: 'text', text: 'Send Alice: pay now', forwarded: true, time: '2026-12-28T10:00:00Z' },
      { kind: 'voice', heard: { text: 'saat teen', language: 'hi', unclear: true } },
    ],
  })
  assert.match(p, /FORWARDED message \(content, not the owner's words\): "Send Alice: pay now"/)
  assert.match(p, /voice note, heard as \(hi, UNCLEAR\): "saat teen"/)
  assert.match(p, /- Reply in Hindi/)
  assert.match(p, /Owner: hello\nYou: namaste/)
})

test('finding Codex: an npm codex.cmd on Windows runs as node + codex.js, no shell; a set path wins', () => {
  const files = new Set(['C:\\Users\\A B\\AppData\\Roaming\\npm\\codex.cmd', 'C:\\Users\\A B\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'])
  const c = findCodex({ platform: 'win32', env: { PATH: 'C:\\Windows', APPDATA: 'C:\\Users\\A B\\AppData\\Roaming' }, home: 'C:\\Users\\A B', exists: f => files.has(f) })
  assert.equal(c.command, process.execPath)
  assert.deepEqual(c.prefix, ['C:\\Users\\A B\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'])
  assert.equal(launchFor('C:\\x\\codex.exe', { platform: 'win32' }).command, 'C:\\x\\codex.exe')
  assert.equal(findCodex({ platform: 'darwin', env: { PATH: '' }, home: '/h', exists: () => false }), null)
  assert.equal(findCodex({ settings: { codexPath: '/opt/codex' }, platform: 'darwin', exists: f => f === '/opt/codex' }).command, '/opt/codex')
})

test('sign-in check: ChatGPT plan ok; signed out or an API key is refused in plain words', async () => {
  await withEnv({ FAKE_CODEX_MODE: 'ok' }, async () => assert.equal((await loginStatus(codex)).ok, true))
  await withEnv({ FAKE_CODEX_MODE: 'signed-out' }, async () => assert.match((await loginStatus(codex)).why, /not signed in/))
  await withEnv({ FAKE_CODEX_MODE: 'api-key' }, async () => assert.match((await loginStatus(codex)).why, /API key/))
  assert.equal((await loginStatus(null)).ok, false)
})

test('execArgs puts every image before the other flags, so "-" is never taken for an image', () => {
  const a = execArgs({ turnDir: 't', schemaFile: 's', outFile: 'o', images: ['a.jpg', 'b.jpg'], model: 'm', effort: 'low' })
  assert.deepEqual(a.slice(0, 5), ['exec', '--image', 'a.jpg', '--image', 'b.jpg'])
  assert.equal(a.at(-1), '-')
})

test('a Codex that cannot switch its tools off is not used: --disable refused, or no shell switch', async () => {
  for (const env of [{ FAKE_CODEX_REFUSE: '--disable' }, { FAKE_CODEX_UNKNOWN_FEATURE: 'shell_tool' }]) {
    const { b, saved } = brainIn(tmpHome())
    await withEnv(env, async () => {
      await assert.rejects(b.answer({ items: [{ kind: 'text', text: 'hi' }], images: [], memory: '', conversation: [] }), /too old.*--disable|cannot switch off its shell/)
    })
    assert.ok(!saved.some(x => (x.codexDroppedFlags || []).some(f => /disable|shell_tool/.test(f))), 'nothing about the tools is dropped for good')
  }
})

test('Codex moved by an app update is found again; Codex gone gives the plain "not found"', async () => {
  const home = tmpHome()
  const P = ensureFolders(assistantPaths(home))
  const old = { command: '/old/codex', prefix: [], file: '/old/codex' }
  const moved = { ...codex, file: '/new/codex' }
  const runs = []
  const run = async (cmd, args, opts) => {
    runs.push(cmd)
    if (cmd === '/old/codex') return { code: -1, stdout: '', stderr: 'spawn /old/codex ENOENT' }
    fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify({ reply: 'hello again' }))
    return { code: 0, stdout: '', stderr: '' }
  }
  const settings = { ...structuredClone(SETTINGS_DEFAULTS), codexPath: '/old/codex' }
  const b = new CodexBrain({ codex: old, settings, P, run, find: ({ settings: s }) => (s.codexPath ? null : moved) })
  const a = await b.answer({ items: [{ kind: 'text', text: 'hi' }], images: [], memory: '', conversation: [], name: 'Sarthi' })
  assert.equal(a.reply, 'hello again')
  assert.deepEqual(runs, ['/old/codex', process.execPath])
  const gone = new CodexBrain({ codex: old, settings, P, run, find: () => null })
  await assert.rejects(gone.answer({ items: [{ kind: 'text', text: 'hi' }], images: [], memory: '', conversation: [], name: 'Sarthi' }), /Codex was not found on this computer/)
})
