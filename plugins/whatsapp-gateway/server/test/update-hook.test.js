// The updater inside the assistant: "update yourself", "stop updates" and "start updates" in the
// owner's own chat (fake WhatsApp, real gateway code, Codex never asked), one line said once, the
// first-time line on how to stop, and no look while the owner is chatting. Names are invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openGateway, seedHistory, makeConfig, tmpHome, ME } from './helpers.js'
import { dispatch } from '../src/api.js'
import { Assistant } from '../src/assistant/assistant.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'
import { Memory } from '../src/assistant/memory.js'
import { startUpdates } from '../src/update/hook.js'
import { updateCommand, SAY } from '../src/update/words.js'
import { updatePaths, loadUpdate, saveUpdate } from '../src/update/store.js'

const T0 = 1765200000

test('update words are whole messages only', () => {
  for (const [t, k] of [['update yourself', 'now'], ['Update yourself!', 'now'], ['khud ko update karo', 'now'], ['stop updates', 'stop'], ['Stop updates.', 'stop'], ['update band karo', 'stop'], ['start updates', 'start'], ['अपडेट बंद करो', 'stop']]) assert.equal(updateCommand(t), k, t)
  for (const t of ['update yourself tomorrow', 'please stop updates after friday', 'what is the update on order 12', '', null, 'x'.repeat(500)]) assert.equal(updateCommand(t), null, String(t))
})

function hooks({ busy = () => false, key = () => 'KEY' } = {}) {
  const home = tmpHome()
  const P = ensureFolders(assistantPaths(home))
  const said = []
  const spawned = []
  const h = startUpdates({ P, say: async t => { said.push(t) }, busy, key, spawnRun: () => spawned.push(Date.now()), firstMs: 1e9, everyMs: 1e9, noticeMs: 1e9 })
  return { h, P, U: updatePaths(home), said, spawned }
}

test('the first start says once how to stop updates; a left line is said once', async () => {
  const s = hooks()
  await s.h.speak()
  await s.h.speak()
  assert.deepEqual(s.said, [SAY.howToStop])
  saveUpdate(s.U, { notice: SAY.updated('9.1.0') })
  await s.h.speak()
  await s.h.speak()
  assert.deepEqual(s.said, [SAY.howToStop, SAY.updated('9.1.0')])
  s.h.stop()
})

test('without a release key it says nothing about updates', async () => {
  const s = hooks({ key: () => null })
  await s.h.speak()
  assert.deepEqual(s.said, [])
  assert.equal(await s.h.command('update yourself'), SAY.noKey)
  assert.equal(s.spawned.length, 0)
  s.h.stop()
})

test('no look and no line while the owner is chatting', async () => {
  let busy = true
  const s = hooks({ busy: () => busy })
  assert.equal(s.h.kick('hourly'), false)
  await s.h.speak()
  assert.deepEqual(s.said, [])
  busy = false
  assert.equal(s.h.kick('hourly'), true)
  assert.equal(s.spawned.length, 1)
  s.h.stop()
})

test('stop, start and update yourself change only the updater', async () => {
  const s = hooks()
  assert.equal(await s.h.command('stop updates'), SAY.stopped)
  assert.equal(loadUpdate(s.U).auto, false)
  assert.equal(await s.h.command('start updates'), SAY.started)
  assert.equal(loadUpdate(s.U).auto, true)
  assert.equal(await s.h.command('update yourself'), SAY.looking)
  assert.ok(loadUpdate(s.U).requested)
  assert.equal(s.spawned.length, 1)
  assert.equal(await s.h.command('hello'), null)
  s.h.stop()
})

test('in the self-chat: the reply goes to the owner and Codex is not asked', async () => {
  const home = tmpHome()
  const g = await openGateway({ config: makeConfig({ sending: { enabled: true } }), home })
  seedHistory(g.gw)
  const P = ensureFolders(assistantPaths(home))
  const calls = []
  const memory = new Memory(P)
  memory.ensure({ name: 'Helper' })
  const spawned = []
  const commands = {}
  const clock = { now: (T0 + 100) * 1000 }
  const a = new Assistant({ rpc: (m, p) => dispatch(g.gw, m, p), brain: { answer: async i => { calls.push(i); return { reply: 'brain', unsure: [], remember: [] } } }, sheets: null, voice: null, P, settings: { ...structuredClone(SETTINGS_DEFAULTS), enabled: true }, memory, now: () => clock.now, log: () => {}, commands })
  const updates = startUpdates({ P, say: t => a.say(t), busy: () => !!(a.state.inflight || a.pending), key: () => 'KEY', spawnRun: () => spawned.push(1), firstMs: 1e9, everyMs: 1e9, noticeMs: 1e9 })
  commands.text = t => updates.command(t)
  await a.tick()
  g.gw.onMessages({ type: 'notify', messages: [{ key: { remoteJid: ME, fromMe: true, id: 'U1' }, messageTimestamp: T0 + 50, message: { conversation: 'stop updates' } }] })
  clock.now = (T0 + 70) * 1000
  await a.tick()
  await a.tick()
  // A forwarded "update yourself" is someone else's text, not an order.
  g.gw.onMessages({ type: 'notify', messages: [{ key: { remoteJid: ME, fromMe: true, id: 'U2' }, messageTimestamp: T0 + 80, message: { extendedTextMessage: { text: 'start updates', contextInfo: { isForwarded: true, forwardingScore: 1 } } } }] })
  clock.now = (T0 + 100) * 1000
  await a.tick()
  await a.tick()
  assert.equal(loadUpdate(updatePaths(home)).auto, false)
  const toMe = g.sock().sent.filter(s => s.jid === ME).map(s => s.content.text)
  assert.equal(toMe[0], SAY.stopped)
  assert.ok(!toMe.includes(SAY.started))
  assert.equal(loadUpdate(updatePaths(home)).auto, false)
  // The updater's own line is the assistant's own message: never taken for another assistant.
  saveUpdate(updatePaths(home), { notice: SAY.updated('9.1.0') })
  await updates.speak()
  assert.ok(a.state.ours.length >= 2)
  updates.stop()
  await g.close?.()
})

test('a line that could not be sent (WhatsApp away) is kept for the next try', async () => {
  const home = tmpHome()
  const P = ensureFolders(assistantPaths(home))
  let fail = true
  const said = []
  const h = startUpdates({ P, say: async t => { if (fail) throw new Error('not connected'); said.push(t) }, key: () => 'KEY', spawnRun: () => {}, firstMs: 1e9, everyMs: 1e9, noticeMs: 1e9, retryMs: 0 })
  saveUpdate(updatePaths(home), { told: true, notice: SAY.updated('9.1.0') })
  await h.speak()
  assert.equal(loadUpdate(updatePaths(home)).notice, SAY.updated('9.1.0'))
  fail = false
  await h.speak()
  await h.speak()
  assert.deepEqual(said, [SAY.updated('9.1.0')])
  h.stop()
})
