// The long-running gateway service: one per computer, shared by every agent.
//   node src/service.js            (normally started for you by the MCP server or the CLI)
// This file only uses Node itself, so that every later failure (a broken
// config.json, a module that will not load or link) is caught and its reason written out.
// The service proper is src/service-main.js.
import fs from 'node:fs'
import path from 'node:path'

process.umask(0o077)

const WINDOWS_LOG = process.env.WA_GATEWAY_OUT_LOG

// Until it is up, any error stops it with the reason. Started detached, its stderr is
// service.out.log; under "wa-gateway run" it is the terminal. Started on Windows with no handles
// of its own (see serviceLaunch), Node would print to a hidden console, so it writes the log itself.
function startFatal(e) {
  const line = `${new Date().toISOString()} The gateway service could not start: ${e?.stack || e}\n`
  try {
    if (WINDOWS_LOG) {
      fs.mkdirSync(path.dirname(WINDOWS_LOG), { recursive: true })
      fs.appendFileSync(WINDOWS_LOG, line)
    } else {
      fs.writeSync(2, line)
    }
  } catch {}
  process.exit(1)
}
process.on('uncaughtException', startFatal)
process.on('unhandledRejection', startFatal)

// Started on Windows with no handles of its own: write its own output to the log.
if (WINDOWS_LOG) {
  try {
    const fd = fs.openSync(WINDOWS_LOG, 'a', 0o600)
    const toLog = chunk => { try { fs.writeSync(fd, typeof chunk === 'string' ? chunk : Buffer.from(chunk)) } catch {} return true }
    process.stdout.write = toLog
    process.stderr.write = toLog
  } catch {}
  delete process.env.WA_GATEWAY_OUT_LOG
}

await import('./service-main.js')

// Up: from here on a stray error is logged and the service keeps serving (service-main.js).
process.off('uncaughtException', startFatal)
process.off('unhandledRejection', startFatal)
