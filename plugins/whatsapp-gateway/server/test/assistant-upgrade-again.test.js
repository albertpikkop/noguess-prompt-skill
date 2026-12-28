// After "back", the old plan is spent: a bare "upgrade --yes" must not move over with it, because
// its record still says "undone" and a later "back" would then do nothing. A fresh "upgrade"
// (a new copy of the old folder) makes a plan that moves and goes back again. Invented names only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpHome } from './helpers.js'
import { assistantPaths, ensureFolders } from '../src/assistant/home.js'
import { applyUpgrade, undoUpgrade, prepareUpgrade, movedAgentDirs, planNotReady } from '../src/assistant/upgrade.js'
import { Memory } from '../src/assistant/memory.js'

function home() {
  const h = tmpHome()
  const P = ensureFolders(assistantPaths(path.join(h, '.whatsapp-gateway')))
  const dir = path.join(P.gatewayHome, 'sunny')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'bot.js'), '')
  const memory = new Memory(P)
  memory.ensure({ name: 'Helper' })
  return { P, dir, memory, home: h }
}

test('after "back", a bare "upgrade --yes" with the old plan is refused; a fresh plan moves and goes back again', async () => {
  const h = home()
  let list = [{ pid: 901, ppid: 1, command: `node ${h.dir}/bot.js` }]
  const procs = () => list
  const opts = { P: h.P, memory: h.memory, procs, offStarts: () => [], waitMs: 300 }
  prepareUpgrade({ P: h.P, home: h.home, procs, starts: () => [] })
  assert.equal(planNotReady(h.P), null)
  await applyUpgrade({ ...opts, kill: () => { list = [] } })
  const started = []
  undoUpgrade({ P: h.P, procs: () => list, start: p => { started.push(p.command); list = [{ pid: 902, ppid: 1, command: p.command }]; return true } })
  assert.equal(started.length, 1)
  assert.deepEqual([...movedAgentDirs(h.P)], [])

  assert.match(planNotReady(h.P), /wa-assistant upgrade/)
  await assert.rejects(applyUpgrade({ ...opts, kill: () => { list = [] } }), /wa-assistant upgrade/)
  assert.equal(list.length, 1, 'the old one was not stopped')

  prepareUpgrade({ P: h.P, home: h.home, now: new Date(Date.now() + 2000), procs, starts: () => [] })
  assert.equal(planNotReady(h.P), null)
  await applyUpgrade({ ...opts, kill: () => { list = [] } })
  assert.deepEqual([...movedAgentDirs(h.P)], [h.dir])
  const again = []
  undoUpgrade({ P: h.P, procs: () => list, start: p => { again.push(p.command); return true } })
  assert.equal(again.length, 1, '"back" starts the old one again')
})

test('no plan at all: the same plain line', () => {
  const h = home()
  fs.rmSync(path.join(h.P.dir, 'upgrade.json'), { force: true })
  assert.match(planNotReady(h.P), /wa-assistant upgrade/)
})
