// The updater's few lines inside the running assistant: say what the updater left to say (once),
// start the updater in the background once an hour while the owner is not chatting (it decides
// itself whether a daily look is due), and answer "update yourself", "stop updates" and
// "start updates". It never blocks the assistant: every step is a quick file read or a spawn.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startDetached } from '../assistant/control.js'
import { hasAutostart, installAutostart } from '../assistant/autostart.js'
import { updatePaths, loadUpdate, saveUpdate } from './store.js'
import { shippedKey } from './release.js'
import { updateCommand, SAY } from './words.js'

export const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js')

export function startUpdates({ P, log = () => {}, say, busy = () => false, U = updatePaths(P.gatewayHome), spawnRun, key = shippedKey, firstMs = 30000, everyMs = 60 * 60 * 1000, noticeMs = 15000, retryMs = 10 * 60 * 1000 }) {
  const spawn = spawnRun || (() => startDetached(RUN, U.outLog, { cwd: P.dir, log: s => log('update-start', { out: String(s).trim() }) }))
  // A login entry from before the starter existed points into the launcher: point it at the starter.
  const refreshLogin = () => { try { if (hasAutostart()) installAutostart({}) } catch (e) { log('login-refresh-error', { err: e.message }) } }
  let saying = false
  let quietUntil = 0
  const kick = why => {
    if (busy()) return false
    try { spawn(); log('update-look', { why }); return true } catch (e) { log('update-start-error', { err: e.message }); return false }
  }
  // One line at a time, and only once: cleared before it is said, so a crash never repeats it.
  const speak = async () => {
    if (saying || busy() || Date.now() < quietUntil) return
    saying = true
    try {
      const st = loadUpdate(U)
      const line = st.notice || (!st.told && key() ? SAY.howToStop : null)
      if (!line) return
      saveUpdate(U, st.notice ? { notice: null } : { told: true })
      try { await say(line) } catch (e) {
        // Not sent (WhatsApp away): kept for the next try. Saved first, so a crash never repeats it.
        saveUpdate(U, cur => (st.notice ? { notice: cur.notice || st.notice } : { told: false }))
        throw e
      }
    } catch (e) { quietUntil = Date.now() + retryMs; log('update-say-error', { err: e.message }) } finally { saying = false }
  }
  const timers = [
    setTimeout(() => { refreshLogin(); speak(); kick('start') }, firstMs),
    setInterval(() => kick('hourly'), everyMs),
    setInterval(speak, noticeMs),
  ]
  for (const t of timers) t.unref?.()
  return {
    speak,
    kick,
    // The owner's own words in their own chat. null for anything that is not about updates.
    command: async text => {
      const kind = updateCommand(text)
      if (!kind) return null
      if (kind === 'stop') { saveUpdate(U, { auto: false, told: true }); log('update-auto', { on: false }); return SAY.stopped }
      if (kind === 'start') { saveUpdate(U, { auto: true, told: true }); log('update-auto', { on: true }); return SAY.started }
      if (!key()) return SAY.noKey
      saveUpdate(U, { requested: new Date().toISOString(), told: true })
      try { spawn() } catch (e) { log('update-start-error', { err: e.message }); return SAY.notNow }
      return SAY.looking
    },
    stop: () => { clearTimeout(timers[0]); clearInterval(timers[1]); clearInterval(timers[2]) },
  }
}
