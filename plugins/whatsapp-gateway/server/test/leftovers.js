// Services and assistants the tests started in their throwaway homes, found by the files they
// write (service.json, assistant/run.json) and stopped. No test may leave one running: each test
// file stops its own when it ends, also after a failure, and test/run.js fails the suite when one
// is still there at the end.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

// The names of the throwaway homes the tests make in the temp folder.
export const TEST_HOME_PREFIXES = ['wa-gw-test-', 'wa assist rpc ']
const RECORDS = new Set(['service.json', 'run.json'])
const MAX_DEPTH = 6

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

// A pid in an old record may belong to another program by now: on Mac and Linux only a Node
// process is stopped. Windows has no quick way to read a command line, and its pids are reused
// late; the homes looked at are only those of this run.
function isNode(pid) {
  if (process.platform === 'win32') return true
  const r = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' })
  return r.status === 0 && /node/i.test(r.stdout)
}

function records(dir, depth = 0, out = []) {
  if (depth > MAX_DEPTH) return out
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory() && !e.isSymbolicLink() && e.name !== 'node_modules') records(p, depth + 1, out)
    else if (e.isFile() && RECORDS.has(e.name)) out.push(p)
  }
  return out
}

// Every live process named in a record under these homes: [{ pid, record }].
export function findLeftovers(homes) {
  const found = new Map()
  for (const home of homes) {
    for (const record of records(home)) {
      let pid = 0
      try { pid = Number(JSON.parse(fs.readFileSync(record, 'utf8')).pid) } catch { continue }
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && !found.has(pid) && alive(pid) && isNode(pid)) found.set(pid, { pid, record })
    }
  }
  return [...found.values()]
}

const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

// Stops them: asked first, then forced after two seconds. Synchronous, so it also runs on exit.
export function stopLeftovers(list) {
  for (const { pid } of list) { try { process.kill(pid) } catch {} }
  for (let i = 0; i < 20 && list.some(l => alive(l.pid)); i++) pause(100)
  for (const { pid } of list) { if (alive(pid)) { try { process.kill(pid, 'SIGKILL') } catch {} } }
  return list
}

// The test homes in the temp folder made since `since` (ms).
export function testHomesSince(since, tmp = os.tmpdir()) {
  let names = []
  try { names = fs.readdirSync(tmp) } catch { return [] }
  return names
    .filter(n => TEST_HOME_PREFIXES.some(p => n.startsWith(p)))
    .map(n => path.join(tmp, n))
    .filter(p => { try { return fs.statSync(p).birthtimeMs >= since || fs.statSync(p).ctimeMs >= since } catch { return false } })
}

// Each test file: the homes it made are looked at when it ends, also after a failure. What was
// still running is stopped, said on stderr, and written down for test/run.js to fail the suite.
const homes = new Set()
let hooked = false
export function watchHome(dir) {
  homes.add(dir)
  if (hooked) return dir
  hooked = true
  process.on('exit', () => {
    const left = stopLeftovers(findLeftovers([...homes]))
    if (!left.length) return
    const file = path.basename(process.argv[process.argv.length - 1] || 'a test file')
    const lines = left.map(l => `left running by ${file}: pid ${l.pid} (${l.record})`)
    process.stderr.write(`${lines.join('\n')}\n`)
    if (process.env.WA_GW_TEST_LEFTOVERS) { try { fs.appendFileSync(process.env.WA_GW_TEST_LEFTOVERS, `${lines.join('\n')}\n`) } catch {} }
  })
  return dir
}
