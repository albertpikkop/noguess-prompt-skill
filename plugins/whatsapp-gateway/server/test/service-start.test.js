// Starting the service: the Windows start is judged by a pid, a service that dies while starting
// leaves its reason in the log, and starts at the same moment give one service.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { serviceLaunch, judgeWindowsStart, withStartLock } from '../lib/runtime.js'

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

test('start lock: one holder at a time; a lock left by a dead process or a crash does not stay stuck', async () => {
  const home = tmpHome()
  const order = []
  await Promise.all([1, 2, 3].map(n => withStartLock(home, async () => {
    order.push(`in${n}`); await sleep(50); order.push(`out${n}`)
  })))
  for (let i = 0; i < order.length; i += 2) assert.equal(order[i].slice(2), order[i + 1].slice(3), order.join(' '))
  const lock = path.join(home, 'service-start.lock')
  assert.equal(fs.existsSync(lock), false, 'released')
  // left behind by a process that died
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, at: Date.now() }))
  const t0 = Date.now()
  await withStartLock(home, async () => {})
  assert.ok(Date.now() - t0 < 3000, 'a dead holder is ignored')
  // left half-written by a crash long ago
  fs.writeFileSync(lock, '')
  const old = new Date(Date.now() - 60000)
  fs.utimesSync(lock, old, old)
  await withStartLock(home, async () => {})
  assert.equal(fs.existsSync(lock), false)
  // released even when the work throws
  await assert.rejects(withStartLock(home, async () => { throw new Error('boom') }), /boom/)
  assert.equal(fs.existsSync(lock), false)
})

test('five "wa-gateway start" at the same moment give one service', { skip: process.platform === 'win32' && 'counted by the Windows CI round' }, async () => {
  const home = tmpHome()
  const env = { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }
  const runs = await Promise.all([1, 2, 3, 4, 5].map(() => new Promise(resolve => {
    const c = spawn(process.execPath, [CLI, 'start'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    c.stdout.on('data', d => { out += d })
    c.on('exit', code => resolve({ code, out }))
  })))
  try {
    for (const r of runs) assert.equal(r.code, 0, r.out)
    const pids = new Set(runs.map(r => JSON.parse(r.out).pid))
    assert.equal(pids.size, 1, `every start reports the same service: ${[...pids]}`)
    await sleep(1500)
    const procs = serviceProcesses(home)
    assert.deepEqual(procs, [...pids], `one service process runs: ${procs}`)
  } finally {
    spawnSync(process.execPath, [CLI, 'stop'], { env })
  }
})
