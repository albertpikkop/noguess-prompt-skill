// Downloads what voice notes need, in the background ("wa-assistant on" starts it and answers at
// once). Writes its progress to logs/voice-setup.log in the assistant folder.
import fs from 'node:fs'
import { assistantPaths, ensureFolders, loadSettings, makeLog } from './home.js'
import { setupVoice } from './voice-files.js'

const P = ensureFolders(assistantPaths())
const logFile = process.env.WA_GATEWAY_OUT_LOG
delete process.env.WA_GATEWAY_OUT_LOG
const say = line => { try { fs.appendFileSync(logFile || `${P.logs}/voice-setup.log`, `${new Date().toISOString()} ${line}\n`) } catch {} }
const log = makeLog(P)
// One download at a time.
const lock = `${P.voice}/setup.lock`
try {
  const pid = Number(fs.readFileSync(lock, 'utf8'))
  if (pid && pid !== process.pid) { try { process.kill(pid, 0); process.exit(0) } catch (e) { if (e.code === 'EPERM') process.exit(0) } }
} catch {}
fs.writeFileSync(lock, String(process.pid))
process.on('exit', () => { try { if (fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.rmSync(lock, { force: true }) } catch {} })
try {
  const said = await setupVoice({ P, settings: loadSettings(P), onProgress: (got, all) => say(`downloading ${Math.round(got / 1e6)} of ${Math.round(all / 1e6)} MB`) })
  said.forEach(say)
  say('Voice notes are ready.')
  log('voice-setup', { ok: true })
} catch (e) {
  say(`Voice notes are not set up: ${e.message}`)
  log('voice-setup', { ok: false, err: e.message })
  process.exitCode = 1
}
