import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { runProgram } from '../src/assistant/codex.js'

// A child whose grandchild keeps the output pipe open: it exits, but 'close' never comes.
function fakeSpawn(calls) {
  return (command, args) => {
    calls.push([command, ...args])
    const child = new EventEmitter()
    if (command === 'taskkill') { setImmediate(() => calls.tree?.emit('exit', 1)); return child }
    Object.assign(child, { pid: 4242, stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: () => calls.push(['kill']) })
    calls.tree = child
    return child
  }
}

test('on Windows a stuck Codex is stopped with its whole tree, and the answer comes back without close', async () => {
  const calls = []
  const r = await runProgram('codex.cmd', ['exec'], { timeoutMs: 20, platform: 'win32', spawnFn: fakeSpawn(calls) })
  assert.deepEqual(calls.find(c => c[0] === 'taskkill'), ['taskkill', '/pid', '4242', '/T', '/F'])
  assert.ok(!calls.some(c => c[0] === 'kill'), 'not a plain kill that leaves codex.exe running')
  assert.match(r.stderr, /stopped after/)
  assert.equal(r.code, 1)
})

test('on Mac and Linux a stuck program gets a plain kill', async () => {
  const calls = []
  const spawnFn = fakeSpawn(calls)
  const p = runProgram('codex', ['exec'], { timeoutMs: 20, platform: 'darwin', spawnFn })
  setTimeout(() => calls.tree.emit('close', null), 60)
  const r = await p
  assert.ok(calls.some(c => c[0] === 'kill'))
  assert.ok(!calls.some(c => c[0] === 'taskkill'))
  assert.equal(r.code, -1)
})
