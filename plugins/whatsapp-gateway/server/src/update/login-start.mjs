#!/usr/bin/env node
// The login start, copied to <gateway folder>/bin/wa-login.mjs, OUTSIDE the launcher folder that
// an update swaps. Node's own modules only. When the launcher folder is missing or broken (a power
// cut between the two renames of an update, or a rename Windows refused), the kept copy goes back
// first; a half-done update is undone; then the assistant's own login start runs as before.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const home = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const L = path.join(home, 'launcher')
const U = path.join(home, '.update')
const entry = dir => path.join(dir, 'bin', 'wa-assistant.js')
const env = { ...process.env, WA_GATEWAY_HOME: process.env.WA_GATEWAY_HOME || home }
const note = line => { try { fs.mkdirSync(U, { recursive: true }); fs.appendFileSync(path.join(U, 'update.log'), JSON.stringify({ t: new Date().toISOString(), event: 'login-start', line }) + '\n') } catch {} }

if (!fs.existsSync(entry(L))) {
  // The old version first (known to work), else the new one a stopped rollback had moved aside.
  for (const from of [path.join(U, 'launcher.prev'), path.join(U, 'launcher.bad')]) {
    if (!fs.existsSync(entry(from))) continue
    try {
      if (fs.existsSync(L)) fs.renameSync(L, path.join(U, `launcher.broken-${Date.now()}`))
      fs.renameSync(from, L)
      note(`launcher put back from ${path.basename(from)}`)
      break
    } catch (e) { note(`could not put back ${path.basename(from)}: ${e.message}`) }
  }
}

let journal = null
try { journal = JSON.parse(fs.readFileSync(path.join(U, 'state.json'), 'utf8')).journal } catch {}
if (journal && fs.existsSync(path.join(L, 'src', 'update', 'run.js'))) {
  const r = spawnSync(process.execPath, [path.join(L, 'src', 'update', 'run.js'), '--recover'], { env, stdio: 'ignore', windowsHide: true, timeout: 15 * 60 * 1000 })
  note(`recover ended ${r.status}`)
}

if (!fs.existsSync(entry(L))) { note('no launcher to start'); process.exit(1) }
const r = spawnSync(process.execPath, [entry(L), ...process.argv.slice(2)], { env, stdio: 'inherit', windowsHide: true })
process.exit(r.status ?? 1)
