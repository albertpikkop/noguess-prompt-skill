// Starting the service: the Windows start is judged by a pid, a service that dies while starting
// leaves its reason in the log, and starts at the same moment give one service.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { serviceLaunch, judgeWindowsStart } from '../lib/runtime.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const CLI = path.join(ROOT, 'bin', 'wa-gateway.js')
const sleep = ms => new Promise(r => setTimeout(r, ms))

function serviceProcesses(home) {
  // service.js processes started for this home only (its WA_GATEWAY_HOME is in the environment)
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
  const pids = r.stdout.split('\n').filter(l => l.includes(path.join(ROOT, 'src', 'service.js'))).map(l => Number(l.trim().split(/\s+/)[0]))
  return pids.filter(pid => {
    let env = ''
    try { env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8') } catch {
      env = spawnSync('ps', ['-Eww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout
    }
    return env.includes(`WA_GATEWAY_HOME=${home}`)
  })
}

test('Windows start command stops on any error and prints only the new pid', () => {
  const w = serviceLaunch({ platform: 'win32', node: 'C:\\n\\node.exe', script: 'C:\\a b\\service.js', outLog: 'C:\\l.log', env: { SystemRoot: 'C:\\Windows' } })
  const cmd = w.args.at(-1)
  assert.match(cmd, /^\$ErrorActionPreference = 'Stop';/)
  assert.match(cmd, /\[Console\]::Out\.Write\(\$p\.Id\)/)
})

test('the Windows start is judged by a pid on stdout and exit 0; PowerShell\'s error is kept; no second start after a real one', () => {
  assert.deepEqual(judgeWindowsStart({ status: 0, stdout: '4242', stderr: '' }), { started: true, pid: 4242 })
  // a pid means the service was started, whatever happened after: never start a second one
  assert.deepEqual(judgeWindowsStart({ status: 1, stdout: '4242', stderr: 'later noise' }), { started: true, pid: 4242 })
  assert.deepEqual(judgeWindowsStart({ status: null, stdout: '4242', error: { code: 'ETIMEDOUT' } }), { started: true, pid: 4242 })
  // exit 0 with no pid is not a start
  const nopid = judgeWindowsStart({ status: 0, stdout: '', stderr: '' })
  assert.equal(nopid.started, false)
  assert.equal(nopid.fallback, false)
  // PowerShell ran and refused: its own words go to the owner, and nothing else is started
  const refused = judgeWindowsStart({ status: 1, stdout: '', stderr: 'Start-Process : This command cannot be run because "x" is not found.\r\nAt line:1 char:40' })
  assert.equal(refused.started, false)
  assert.equal(refused.fallback, false)
  assert.match(refused.error, /Start-Process : This command cannot be run/)
  // PowerShell itself is missing: then, and only then, start it directly
  assert.deepEqual(judgeWindowsStart({ status: null, stdout: '', error: { code: 'ENOENT', message: 'spawnSync powershell.exe ENOENT' } }).fallback, true)
  // it hung with no pid: a service may still have started, so wait for it rather than start another
  const hung = judgeWindowsStart({ status: null, stdout: '', error: { code: 'ETIMEDOUT', message: 'spawnSync ETIMEDOUT' } })
  assert.equal(hung.started, false)
  assert.equal(hung.fallback, false)
  assert.equal(hung.wait, true)
})

test('a service that dies while starting leaves its reason in the log, also when started the Windows way', () => {
  for (const windowsWay of [false, true]) {
    const home = tmpHome()
    fs.writeFileSync(path.join(home, 'config.json'), '{ broken')
    const outLog = path.join(home, 'logs', 'service.out.log')
    fs.mkdirSync(path.dirname(outLog), { recursive: true })
    const env = { ...process.env, WA_GATEWAY_HOME: home }
    let r
    if (windowsWay) {
      // as on Windows: no stdio at all, the service writes its own output to WA_GATEWAY_OUT_LOG
      r = spawnSync(process.execPath, [path.join(ROOT, 'src', 'service.js')], { env: { ...env, WA_GATEWAY_OUT_LOG: outLog }, stdio: 'ignore' })
    } else {
      const fd = fs.openSync(outLog, 'a')
      r = spawnSync(process.execPath, [path.join(ROOT, 'src', 'service.js')], { env, stdio: ['ignore', fd, fd] })
      fs.closeSync(fd)
    }
    assert.notEqual(r.status, 0, 'it exits')
    const text = fs.readFileSync(outLog, 'utf8')
    assert.match(text, /could not start/i, `windowsWay=${windowsWay}: ${text}`)
    assert.match(text, /config\.json is not valid JSON/, `windowsWay=${windowsWay}`)
    assert.equal((text.match(/config\.json is not valid JSON/g) || []).length, 1, 'said once')
  }
})

test('wa-gateway start with a broken config.json fails with the reason, not only "did not start"', () => {
  const home = tmpHome()
  fs.writeFileSync(path.join(home, 'config.json'), '{ broken')
  const r = spawnSync(process.execPath, [CLI, 'start'], { env: { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }, encoding: 'utf8', timeout: 60000 })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /config\.json is not valid JSON/)
})

const SERVICE = path.join(ROOT, 'src', 'service.js')
const ROUNDS = Number(process.env.WA_START_ROUNDS || 3)

function runService(home, script = SERVICE) {
  return new Promise(resolve => {
    const c = spawn(process.execPath, [script], { env: { ...process.env, WA_GATEWAY_HOME: home }, stdio: 'ignore' })
    resolve(c)
  })
}
const exited = c => c.exitCode !== null || c.signalCode !== null
async function waitFor(fn, ms = 20000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (await fn()) return true
  return false
}
const serviceJson = home => { try { return JSON.parse(fs.readFileSync(path.join(home, 'service.json'), 'utf8')) } catch { return null } }

test('the service holds a lock the operating system frees: six at once give one, also after a killed one and with a leftover lock file', { skip: process.platform === 'win32' && 'counted by the Windows CI round' }, async () => {
  const home = tmpHome()
  for (let round = 0; round < ROUNDS; round++) {
    for (const state of ['clean', 'killed', 'leftover']) {
      const kids = await Promise.all([1, 2, 3, 4, 5, 6].map(() => runService(home)))
      try {
        assert.ok(await waitFor(() => { const live = kids.filter(k => !exited(k)); return live.length === 1 && serviceJson(home)?.pid === live[0].pid }), `${state} round ${round}: one service is left`)
        await sleep(500)
        const live = kids.filter(k => !exited(k))
        assert.equal(live.length, 1, `${state} round ${round}: ${live.length} running`)
        for (const k of kids.filter(exited)) assert.equal(k.exitCode, 0, 'the others leave quietly')
        assert.equal(serviceJson(home).pid, live[0].pid)
        // the next round starts from the state this one leaves
        if (state === 'clean') { live[0].kill('SIGKILL') } else { live[0].kill('SIGTERM') }
        await waitFor(() => exited(live[0]))
        if (state === 'killed') {
          // a lock file with a hot journal, as a crash in the middle of a write would leave it
          fs.writeFileSync(path.join(home, 'service.lock-journal'), Buffer.alloc(512, 1))
        }
      } finally { for (const k of kids) if (!exited(k)) k.kill('SIGKILL') }
    }
  }
  assert.ok(fs.existsSync(path.join(home, 'service.lock')))
})

test('a service from before the lock (0.1.0, 0.2.0) that is still running is left alone; a stale service.json is not', async () => {
  const home = tmpHome()
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
  try {
    fs.writeFileSync(path.join(home, 'service.json'), JSON.stringify({ pid: other.pid, port: 1, token: 'x', version: '0.2.0' }))
    const r = spawnSync(process.execPath, [SERVICE], { env: { ...process.env, WA_GATEWAY_HOME: home }, encoding: 'utf8', timeout: 30000 })
    assert.equal(r.status, 0, `${r.error || ''} ${r.stderr}`)
    assert.match(r.stderr, /already running/)
    // written under the lock: its service has ended, whatever process holds that pid now
    fs.writeFileSync(path.join(home, 'service.json'), JSON.stringify({ pid: other.pid, port: 1, token: 'x', version: '0.3.0', serviceLock: true }))
    const svc = await runService(home)
    try {
      assert.ok(await waitFor(() => serviceJson(home)?.pid === svc.pid), 'it starts')
    } finally { svc.kill('SIGKILL') }
  } finally { other.kill('SIGKILL') }
})

test('a module that will not load or link at service start leaves its reason in the log', () => {
  for (const [file, bad, reason] of [
    ['gateway.js', "import 'wa-gateway-no-such-package'\n", /wa-gateway-no-such-package/],
    ['store.js', "import { noSuchExport } from './api.js'\n", /noSuchExport/],
  ]) {
    const app = tmpHome()
    for (const d of ['src', 'lib']) fs.cpSync(path.join(ROOT, d), path.join(app, d), { recursive: true })
    fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(app, 'package.json'))
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(app, 'node_modules'), 'junction')
    const f = path.join(app, 'src', file)
    fs.writeFileSync(f, bad + fs.readFileSync(f, 'utf8'))
    const home = tmpHome()
    const outLog = path.join(home, 'logs', 'service.out.log')
    const r = spawnSync(process.execPath, [path.join(app, 'src', 'service.js')], { env: { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_OUT_LOG: outLog }, stdio: 'ignore', timeout: 30000 })
    assert.equal(r.status, 1, file)
    const text = fs.readFileSync(outLog, 'utf8')
    assert.match(text, /could not start/, file)
    assert.match(text, reason, `${file}: ${text}`)
  }
})

async function startAtOnce(env, n) {
  return Promise.all(Array.from({ length: n }, () => new Promise(resolve => {
    const c = spawn(process.execPath, [CLI, 'start'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    c.stdout.on('data', d => { out += d })
    c.stderr.on('data', d => { out += d })
    c.on('exit', code => resolve({ code, out }))
  })))
}

test('five "wa-gateway start" at the same moment give one service: from a clean state, after a killed service, with a leftover lock file', { skip: process.platform === 'win32' && 'counted by the Windows CI round' }, async () => {
  const home = tmpHome()
  const env = { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }
  try {
    for (let round = 0; round < ROUNDS; round++) {
      for (const state of ['clean', 'killed', 'leftover']) {
        const runs = await startAtOnce(env, 5)
        for (const r of runs) assert.equal(r.code, 0, `${state}: ${r.out}`)
        const pids = new Set(runs.map(r => JSON.parse(r.out.slice(r.out.indexOf('{'))).pid))
        assert.equal(pids.size, 1, `${state} round ${round}: every start reports the same service: ${[...pids]}`)
        await sleep(1000)
        const procs = serviceProcesses(home)
        assert.deepEqual(procs, [...pids], `${state} round ${round}: one service process runs: ${procs}`)
        const [pid] = pids
        if (state === 'clean') {
          process.kill(pid, 'SIGKILL') // leaves service.json and the lock file behind
        } else {
          spawnSync(process.execPath, [CLI, 'stop'], { env })
        }
        await waitFor(() => serviceProcesses(home).length === 0)
        if (state === 'killed') {
          // what a crash in the middle of a write leaves, and the start lock of an earlier build
          fs.writeFileSync(path.join(home, 'service.lock-journal'), Buffer.alloc(512, 1))
          fs.writeFileSync(path.join(home, 'service-start.lock'), JSON.stringify({ pid: process.pid, at: Date.now() }))
        }
      }
    }
  } finally {
    spawnSync(process.execPath, [CLI, 'stop'], { env })
  }
})
