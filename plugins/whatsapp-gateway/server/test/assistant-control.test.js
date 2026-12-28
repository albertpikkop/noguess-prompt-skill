// The run record: a record left by a run that ended (an old heartbeat) never counts as the
// assistant, so the assistant still starts and no unrelated program is stopped.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpHome } from './helpers.js'
import { assistantPaths, ensureFolders } from '../src/assistant/home.js'
import { running, stopDaemon, fresh, HEARTBEAT_STALE_MS } from '../src/assistant/control.js'
import { windowsStartScript, argvFromLine } from '../src/assistant/upgrade.js'

test('a run record with an old heartbeat is not the assistant, and stop does not kill that process', async () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const old = new Date(Date.now() - HEARTBEAT_STALE_MS - 1000).toISOString()
  // This test's own process stands in for "another program that got the old number".
  fs.writeFileSync(P.run, JSON.stringify({ pid: process.pid, heartbeat: old }))
  assert.equal(running(P), null)
  assert.equal(await stopDaemon(P), false)
  assert.equal(fs.existsSync(P.run), false, 'the stale record is cleared')
  fs.writeFileSync(P.run, JSON.stringify({ pid: process.pid, heartbeat: new Date().toISOString() }))
  assert.equal(running(P).pid, process.pid)
  assert.equal(fresh({ heartbeat: 'nonsense' }), false)
})

test('the way back on Windows keeps the old command line exactly, quotes and spaces included', () => {
  const command = '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Test Owner\\.whatsapp-gateway\\sunny\\bot.js" --quiet'
  const text = windowsStartScript({ command, dir: 'C:\\Users\\Test Owner\\.whatsapp-gateway\\sunny' })
  assert.equal(text, `@echo off\r\nchcp 65001 >nul\r\ncd /d "C:\\Users\\Test Owner\\.whatsapp-gateway\\sunny"\r\n${command}\r\n`)
  assert.equal(path.extname('start-old-1.cmd'), '.cmd')
})

test('a Mac or Linux command line without quotes is split back into its words where paths have spaces', () => {
  const real = new Set(['/usr/bin/node', '/x/Student Home/.whatsapp-gateway/sunny/bot.js'])
  assert.deepEqual(argvFromLine('/usr/bin/node /x/Student Home/.whatsapp-gateway/sunny/bot.js --quiet', f => real.has(f)), ['/usr/bin/node', '/x/Student Home/.whatsapp-gateway/sunny/bot.js', '--quiet'])
  assert.deepEqual(argvFromLine('node bot.js', () => false), ['node', 'bot.js'])
})
