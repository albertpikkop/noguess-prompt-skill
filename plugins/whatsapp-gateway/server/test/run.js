// Runs every test file, the same way on Mac, Windows and Linux (no shell globbing needed).
// The gateway's files run one at a time, as before; the assistant's files share no state, so they
// run at the same time as each other and as the gateway's.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.js')).sort().map(f => path.join(dir, f))
const assistant = files.filter(f => path.basename(f).startsWith('assistant-'))
const gateway = files.filter(f => !assistant.includes(f))
const parallel = Math.max(2, Math.min(4, (os.availableParallelism?.() || 2)))

function run(list, concurrency) {
  return new Promise(resolve => {
    if (!list.length) return resolve(0)
    const child = spawn(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...list], { stdio: 'inherit' })
    child.on('exit', code => resolve(code ?? 1))
  })
}

const codes = await Promise.all([run(gateway, 1), run(assistant, parallel)])
process.exit(codes.every(c => c === 0) ? 0 : 1)
