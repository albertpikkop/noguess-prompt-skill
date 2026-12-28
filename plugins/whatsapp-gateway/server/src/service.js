// The long-running gateway service: one per computer, shared by every agent.
//   node src/service.js            (normally started for you by the MCP server or the CLI)
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pino from 'pino'
import qrcode from 'qrcode'
import * as baileys from 'baileys'
import { paths as getPaths, ensurePrivateDir, writePrivateFile, lockDown } from '../lib/paths.js'
import { ensureConfig, loadConfig } from '../lib/config.js'
import { Store } from './store.js'
import { MediaPrep } from './media.js'
import { Gateway } from './gateway.js'
import { createApi } from './api.js'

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
for (const d of [P.home, P.logs, P.media, P.tmp]) ensurePrivateDir(d)
const cfg0 = ensureConfig(P.config)

const logger = pino({ level: cfg0.logLevel || 'info' }, pino.destination({ dest: P.log, sync: false, mkdir: true }))

// One service per gateway folder.
function alive(pid) { try { process.kill(pid, 0); return true } catch { return false } }
if (fs.existsSync(P.service)) {
  try {
    const old = JSON.parse(fs.readFileSync(P.service, 'utf8'))
    if (old.pid && old.pid !== process.pid && alive(old.pid)) {
      console.error(`The gateway is already running (pid ${old.pid}).`)
      process.exit(0)
    }
  } catch {}
}

let cached = cfg0
let cachedAt = 0
function getConfig() {
  // Read at most once a second, so the owner's edits take effect without a restart.
  if (Date.now() - cachedAt > 1000) {
    try { cached = loadConfig(P.config) } catch (e) { logger.error({ err: e.message }, 'config unreadable; keeping the last good one') }
    cachedAt = Date.now()
  }
  return cached
}

const store = new Store(P.db)
const media = new MediaPrep({ ffmpeg: cfg0.ffmpegPath, ffprobe: cfg0.ffprobePath, tmpDir: P.tmp, logger })

async function authFactory() {
  ensurePrivateDir(P.auth)
  const a = await baileys.useSqliteAuthState({ dbPath: path.join(P.auth, 'auth.db') })
  lockDown(P.auth)
  return a
}

const gw = new Gateway({ baileys, store, getConfig, freshConfig: () => loadConfig(P.config), paths: P, logger, qrcode, authFactory, media })
gw.version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
gw.on('state', s => {
  logger.info({ state: s }, 'state')
  if (s === 'open') lockDown(P.auth)
})

try {
  const v = await Promise.race([baileys.fetchLatestBaileysVersion(), new Promise(r => setTimeout(() => r(null), 5000))])
  if (v?.version) gw.waVersion = v.version
} catch {}

const token = randomBytes(24).toString('hex')
let server
async function shutdown(code = 0) {
  logger.info('shutting down')
  try { await gw.stop() } catch {}
  try { server?.close() } catch {}
  try { store.close() } catch {}
  try {
    const cur = JSON.parse(fs.readFileSync(P.service, 'utf8'))
    if (cur.pid === process.pid) fs.rmSync(P.service, { force: true })
  } catch {}
  setTimeout(() => process.exit(code), 100)
}

server = createApi(gw, { token, logger, onShutdown: () => shutdown(0) })
server.listen(0, '127.0.0.1', async () => {
  const { port } = server.address()
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  writePrivateFile(P.service, JSON.stringify({ pid: process.pid, port, token, version: pkg.version, app: path.dirname(path.dirname(fileURLToPath(import.meta.url))), startedAt: new Date().toISOString() }, null, 2))
  logger.info({ port }, 'gateway api listening')
  await gw.start().catch(e => logger.error({ err: e.message }, 'start failed'))
})

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
// Up: from here on a stray error is logged and the service keeps serving.
process.off('uncaughtException', startFatal)
process.off('unhandledRejection', startFatal)
process.on('unhandledRejection', e => logger.error({ err: e?.message || String(e) }, 'unhandled rejection'))
// Keep serving: a stray error inside the WhatsApp library must not take the gateway down.
process.on('uncaughtException', e => logger.error({ err: e?.stack || String(e) }, 'uncaught exception'))
