// The real steps the updater takes on this computer: each a small function, so the tests can swap
// any of them. Everything new is run as a fresh Node process from the swapped launcher folder;
// this process never loads code from a folder that is being replaced.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { paths as gatewayPaths } from '../../lib/paths.js'
import { appId, currentService, healthy, readRequest } from '../../lib/runtime.js'
import { assistantPaths, loadSettings } from '../assistant/home.js'
import { running, stopDaemon } from '../assistant/control.js'
import { processesUsing } from '../assistant/upgrade.js'

const sleep = ms => new Promise(r => setTimeout(r, ms))

function node(args, { env = process.env, timeout = 600000 } = {}) {
  const r = spawnSync(process.execPath, args, { env, encoding: 'utf8', windowsHide: true, timeout, cwd: path.dirname(process.execPath) })
  const full = `${r.stdout || ''}${r.stderr || ''}`
  return { ok: r.status === 0, full, out: full.trim().split(/\r?\n/).slice(-4).join(' ').slice(0, 400) }
}

const slowPrepareMs = env => Math.min(Math.max(Number(env.WA_GATEWAY_UPDATE_TEST_SLOW_PREPARE_MS) || 0, 0), 120000)

export function realOps({ home, log = () => {} }) {
  const G = gatewayPaths(home)
  const A = assistantPaths(home)
  const launcher = path.join(home, 'launcher')
  const env = { ...process.env, WA_GATEWAY_HOME: home }
  return {
    sleep,
    log,
    launcherVersion: () => appId(launcher),
    assistantOn: () => fs.existsSync(A.settings) && !!loadSettings(A).enabled,
    // Run json from the running assistant: whether it is in the middle of something.
    assistantBusy: (quietMs = 10 * 60 * 1000) => {
      const r = running(A)
      let inflight = false
      try { inflight = !!JSON.parse(fs.readFileSync(A.state, 'utf8')).inflight } catch {}
      const last = Date.parse(r?.status?.lastAnswerAt || '')
      return !!(inflight || r?.status?.pending || r?.status?.starting || (Number.isFinite(last) && Date.now() - last < quietMs))
    },
    assistantRunning: () => { const r = running(A); return r ? { pid: r.pid, version: r.version, heartbeat: r.heartbeat } : null },
    stopAssistant: () => stopDaemon(A),
    startAssistant: () => node([path.join(launcher, 'bin', 'wa-assistant.js'), 'start'], { env, timeout: 60000 }),
    serviceInfo: async () => { const s = currentService(); return (await healthy(s)) ? { up: true, pid: s.pid, version: s.version, app: s.app } : { up: false } },
    status: async () => {
      const s = currentService()
      const r = await readRequest(s, 'POST', '/rpc', { method: 'status', params: {} }, 15000)
      if (r.body.error) throw new Error(r.body.error)
      const b = r.body.result || {}
      return { linked: !!b.linked, state: b.state || null, sending: !!b.sending?.enabled }
    },
    // How many parts of "check yourself" pass (quick: no Codex answer), from the launcher as it is
    // now; -1 when the check itself does not run.
    quickCheck: () => {
      const r = node([path.join(launcher, 'bin', 'wa-assistant.js'), 'check', '--quick'], { env, timeout: 120000 })
      return /Every part works|attention/.test(r.full) ? (r.full.match(/✅/g) || []).length : -1
    },
    restartService: () => node([path.join(launcher, 'bin', 'wa-gateway.js'), 'restart'], { env, timeout: 300000 }),
    // The new version's packages, installed next to the running one before anything is swapped.
    // This blocks: a real install takes longer than the service's keep-alive of 5 s. The tests set
    // WA_GATEWAY_UPDATE_TEST_SLOW_PREPARE_MS so that a quick cached install is just as slow.
    prepareApp: stagedServer => node(['--input-type=module', '-e', `const r = await import(${JSON.stringify(pathToFileURL(path.join(stagedServer, 'lib', 'runtime.js')).href)}); await r.ensureApp({ log: () => {} }); await new Promise(d => setTimeout(d, ${slowPrepareMs(env)}))`], { env }),
    // Exactly one service of ours: any other service process from the gateway's app folder ends.
    endExtraServices: () => {
      const keep = currentService()?.pid
      const extra = processesUsing(G.app).filter(p => /service(-main)?\.js/.test(p.command) && p.pid !== keep)
      for (const p of extra) { try { process.kill(p.pid) } catch {} }
      return extra.map(p => p.pid)
    },
  }
}
