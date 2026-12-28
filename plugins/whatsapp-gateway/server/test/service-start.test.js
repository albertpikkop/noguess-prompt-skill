// Starting the service: the Windows start is judged by a pid, a service that dies while starting
// leaves its reason in the log (or the terminal), and stop then start gives a new service.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { serviceLaunch, judgeWindowsStart } from '../lib/runtime.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const CLI = path.join(ROOT, 'bin', 'wa-gateway.js')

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

test('the Windows start is judged by a pid on stdout; a timeout waits; every other failure starts it directly with PowerShell\'s reason kept', () => {
  assert.deepEqual(judgeWindowsStart({ status: 0, stdout: '4242', stderr: '' }), { started: true, pid: 4242 })
  // a pid means the service was started, whatever happened after: never start a second one
  assert.deepEqual(judgeWindowsStart({ status: 1, stdout: '4242', stderr: 'later noise' }), { started: true, pid: 4242 })
  assert.deepEqual(judgeWindowsStart({ status: null, stdout: '4242', error: { code: 'ETIMEDOUT' } }), { started: true, pid: 4242 })
  // it hung with no pid: a service may still have started, so wait for it rather than start another
  const hung = judgeWindowsStart({ status: null, stdout: '', error: { code: 'ETIMEDOUT', message: 'spawnSync ETIMEDOUT' } })
  assert.equal(hung.started, false)
  assert.equal(hung.wait, true)
  assert.notEqual(hung.fallback, true)
  // anything else: start it directly, as before, and keep PowerShell's own words for the owner
  const refused = judgeWindowsStart({ status: 1, stdout: '', stderr: 'Start-Process : This command cannot be run because "x" is not found.\r\nAt line:1 char:40' })
  assert.equal(refused.fallback, true)
  assert.match(refused.error, /Start-Process : This command cannot be run/)
  for (const code of ['ENOENT', 'EACCES', 'EPERM', 'UNKNOWN']) {
    const j = judgeWindowsStart({ status: null, stdout: '', error: { code, message: `spawnSync powershell.exe ${code}` } })
    assert.equal(j.fallback, true, code)
    assert.match(j.error, new RegExp(code))
  }
  assert.equal(judgeWindowsStart({ status: 0, stdout: '', stderr: '' }).fallback, true, 'exit 0 with no pid is not a start')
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

test('wa-gateway run with a broken config.json prints the reason in the terminal', () => {
  const home = tmpHome()
  fs.writeFileSync(path.join(home, 'config.json'), '{ broken')
  const r = spawnSync(process.execPath, [CLI, 'run'], { env: { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }, encoding: 'utf8', timeout: 60000 })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /could not start/)
  assert.match(r.stderr, /config\.json is not valid JSON/)
})

const serviceJson = home => { try { return JSON.parse(fs.readFileSync(path.join(home, 'service.json'), 'utf8')) } catch { return null } }

test('an old service.json whose pid is alive but belongs to another user does not block the start (as on main)', async () => {
  const home = tmpHome()
  // pid 1 (init/launchd) on Mac and Linux, 4 (System) on Windows: alive, not ours
  const foreign = process.platform === 'win32' ? 4 : 1
  fs.writeFileSync(path.join(home, 'service.json'), JSON.stringify({ pid: foreign, port: 1, token: 'x', version: '0.2.0' }))
  const env = { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }
  try {
    const r = spawnSync(process.execPath, [CLI, 'start'], { env, encoding: 'utf8', timeout: 60000 })
    assert.equal(r.status, 0, r.stderr)
    const pid = JSON.parse(r.stdout).pid
    assert.notEqual(pid, foreign)
    assert.equal(serviceJson(home).pid, pid)
  } finally { spawnSync(process.execPath, [CLI, 'stop'], { env }) }
})

test('"wa-gateway stop" and then "start" at once give a new running service, 20 times', { skip: process.platform === 'win32' && 'counted by the Windows CI round' }, async () => {
  const home = tmpHome()
  const env = { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }
  const cli = (...a) => spawnSync(process.execPath, [CLI, ...a], { env, encoding: 'utf8', timeout: 90000 })
  try {
    let r = cli('start')
    assert.equal(r.status, 0, r.stderr)
    for (let i = 1; i <= Number(process.env.WA_STOP_START_ROUNDS || 20); i++) {
      const before = JSON.parse(r.stdout).pid
      assert.match(cli('stop').stdout, /Stopped/)
      r = cli('start')
      assert.equal(r.status, 0, `try ${i}: ${r.stderr}`)
      const pid = JSON.parse(r.stdout).pid
      assert.notEqual(pid, before, `try ${i}: a new service`)
      assert.deepEqual(serviceProcesses(home), [pid], `try ${i}: one service process`)
    }
  } finally { cli('stop') }
})

test('with a service running, a second "node src/service.js" ends within a few seconds and the first keeps answering', async () => {
  const home = tmpHome()
  const env = { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }
  try {
    const r = spawnSync(process.execPath, [CLI, 'start'], { env, encoding: 'utf8', timeout: 60000 })
    assert.equal(r.status, 0, r.stderr)
    const first = JSON.parse(r.stdout).pid
    const t0 = Date.now()
    const second = spawnSync(process.execPath, [path.join(ROOT, 'src', 'service.js')], { env, encoding: 'utf8', timeout: 20000 })
    const took = Date.now() - t0
    assert.equal(second.error, undefined, `the second service did not end: ${second.error}`)
    assert.equal(second.status, 0, second.stderr)
    assert.match(second.stderr, /already running/)
    assert.ok(took < 5000, `it took ${took} ms`)
    const st = spawnSync(process.execPath, [CLI, 'status'], { env, encoding: 'utf8', timeout: 30000 })
    assert.equal(st.status, 0, st.stderr)
    assert.equal(serviceJson(home).pid, first, 'the first service is still the one in service.json')
    assert.equal(spawnSync(process.execPath, [CLI, 'start'], { env, encoding: 'utf8', timeout: 30000 }).stdout.includes(`"pid": ${first}`), true, 'the first service still answers')
  } finally { spawnSync(process.execPath, [CLI, 'stop'], { env }) }
})
