// Runs every test file, the same way on Mac, Windows and Linux (no shell globbing needed).
// The gateway's files run one at a time, as before; the assistant's files share no state, so they
// run at the same time as each other and as the gateway's.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { findLeftovers, stopLeftovers, testHomesSince } from './leftovers.js'

const dir = path.dirname(fileURLToPath(import.meta.url))
const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.js')).sort().map(f => path.join(dir, f))
const assistant = files.filter(f => path.basename(f).startsWith('assistant-'))
const gateway = files.filter(f => !assistant.includes(f))
const parallel = Math.max(2, Math.min(4, (os.availableParallelism?.() || 2)))

function run(list, concurrency) {
  return new Promise(resolve => {
    if (!list.length) return resolve(0)
    const child = spawn(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...list], { stdio: 'inherit', env: { ...process.env, WA_GW_TEST_LEFTOVERS: leftFile } })
    child.on('exit', code => resolve(code ?? 1))
  })
}

// Every service and assistant a test started must be stopped by the end: one still running (each
// test file stops its own on exit and writes it down; a last look finds any other) fails the suite.
const since = Date.now() - 1000
// No test writes into the real home: the backups folder there (the one a move of an old assistant
// writes) must have no new entry. Only looked at, never changed.
const realBackups = path.join(os.userInfo().homedir, '.whatsapp-gateway-backups')
const entries = () => { try { return fs.readdirSync(realBackups) } catch { return [] } }
const backupsBefore = new Set(entries())
const leftFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wa-gw-run-')), 'left-running.txt')
const codes = await Promise.all([run(gateway, 1), run(assistant, parallel)])
const written = fs.existsSync(leftFile) ? fs.readFileSync(leftFile, 'utf8').trim().split('\n').filter(Boolean) : []
const last = stopLeftovers(findLeftovers(testHomesSince(since))).map(l => `left running: pid ${l.pid} (${l.record})`)
fs.rmSync(path.dirname(leftFile), { recursive: true, force: true })
if (written.length || last.length) {
  console.error(`\nFAIL: tests left ${written.length + last.length} service or assistant process(es) running (now stopped):\n${[...written, ...last].join('\n')}`)
}
const intoRealHome = entries().filter(e => !backupsBefore.has(e))
if (intoRealHome.length) console.error(`\nFAIL: tests wrote into the real home: ${intoRealHome.map(e => path.join(realBackups, e)).join(', ')}`)
process.exit(codes.every(c => c === 0) && !written.length && !last.length && !intoRealHome.length ? 0 : 1)
