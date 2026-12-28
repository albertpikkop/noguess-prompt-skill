// The long-running gateway service: one per computer, shared by every agent.
//   node src/service.js            (normally started for you by the MCP server or the CLI)
// This file only uses Node itself and lib/paths.js, so that every later failure (a broken
// config.json, a module that will not load or link) is caught and its reason written to
// logs/service.out.log. It then takes the one-service lock and loads the service proper.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { paths as getPaths, ensurePrivateDir } from '../lib/paths.js'

process.umask(0o077)
const P = getPaths()
const OUT_LOG = process.env.WA_GATEWAY_OUT_LOG || path.join(P.logs, 'service.out.log')

// Until it is up, any error stops it with the reason written to service.out.log itself: on
// Windows Node would print it to a hidden console, and the owner would find an empty log.
function startFatal(e) {
  try {
    fs.mkdirSync(path.dirname(OUT_LOG), { recursive: true })
    fs.appendFileSync(OUT_LOG, `${new Date().toISOString()} The gateway service could not start: ${e?.stack || e}\n`)
  } catch {}
  process.exit(1)
}
process.on('uncaughtException', startFatal)
process.on('unhandledRejection', startFatal)

// Started on Windows with no handles of its own (see serviceLaunch): write its own output to the log.
if (process.env.WA_GATEWAY_OUT_LOG) {
  try {
    const fd = fs.openSync(process.env.WA_GATEWAY_OUT_LOG, 'a', 0o600)
    const toLog = chunk => { try { fs.writeSync(fd, typeof chunk === 'string' ? chunk : Buffer.from(chunk)) } catch {} return true }
    process.stdout.write = toLog
    process.stderr.write = toLog
  } catch {}
  delete process.env.WA_GATEWAY_OUT_LOG
}

// One service per gateway folder: an exclusive SQLite transaction on a small file of its own,
// held for the life of the process. The operating system lets go of it when the process ends,
// however it ends, so there is no pid or age to judge and nothing that can stay stuck. Taken
// before anything opens auth.db or store.db. A second service exits quietly; whoever started it
// finds the running one in service.json. It waits a few seconds first: a service that is
// shutting down has already removed service.json but holds the lock until its process ends.
const LOCK_WAIT_MS = 5000
async function takeServiceLock() {
  ensurePrivateDir(P.home)
  const { default: Database } = await import('better-sqlite3')
  const db = new Database(path.join(P.home, 'service.lock'), { timeout: LOCK_WAIT_MS })
  try {
    db.exec('BEGIN EXCLUSIVE')
  } catch (e) {
    db.close()
    if (e.code === 'SQLITE_BUSY' || e.code === 'SQLITE_LOCKED') return null
    if (e.code === 'SQLITE_NOTADB') throw new Error(`${path.join(P.home, 'service.lock')} is not the gateway's lock file; delete it and start again.`)
    throw e
  }
  return db
}

const lock = await takeServiceLock()
if (!lock) {
  console.log(`${new Date().toISOString()} Another gateway service is already running for ${P.home}; this one leaves it be.`)
  process.exit(0)
}
globalThis.waGatewayServiceLock = lock // held until the process ends

// A service from before this lock (0.1.0, 0.2.0) does not hold it: leave one that is still
// running alone. Running means its pid is alive AND it answers /health on its port with its
// token and pid, so a pid reused by another program (after a reboot) cannot block every start.
// A service.json written under the lock is from a service that has ended (this one holds the
// lock now).
function alive(pid) { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
function answers(info) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port: info.port, path: '/health', timeout: 3000, headers: { authorization: `Bearer ${info.token}` } }, res => {
      let out = ''
      res.on('data', c => { out += c })
      res.on('end', () => { try { const b = JSON.parse(out); resolve(res.statusCode === 200 && b.ok === true && b.pid === info.pid) } catch { resolve(false) } })
    })
    // No answer in time: something is listening there and may be the old service, busy. Leave it.
    req.on('timeout', () => { req.destroy(); resolve(true) })
    req.on('error', () => resolve(false))
  })
}
let old = null
try { old = JSON.parse(fs.readFileSync(P.service, 'utf8')) } catch {}
if (old && !old.serviceLock && old.pid && old.pid !== process.pid && alive(old.pid) && old.port && await answers(old)) {
  console.error(`The gateway is already running (pid ${old.pid}).`)
  process.exit(0)
}

await import('./service-main.js')

// Up: from here on a stray error is logged and the service keeps serving (service-main.js).
process.off('uncaughtException', startFatal)
process.off('unhandledRejection', startFatal)
