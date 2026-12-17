// Linking (QR and pairing code) and the reconnect policy, against a mocked socket.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { makeGateway, openGateway, GROUP } from './helpers.js'

const tick = () => new Promise(r => setTimeout(r, 10))

test('socket options: full history kept, desktop browser, not marked online, link previews on', async () => {
  const { gw, sock } = await openGateway()
  const o = sock().opts
  assert.equal(o.syncFullHistory, true)
  assert.equal(o.shouldSyncHistoryMessage({ syncType: 2 }), true) // FULL is kept (Baileys drops it by default)
  assert.equal(o.markOnlineOnConnect, false)
  assert.equal(o.generateHighQualityLinkPreview, true)
  assert.equal(o.browser[1], 'Desktop')
  assert.equal(typeof o.getMessage, 'function')
  assert.equal(gw.state, 'open')
})

test('not linked: the service waits, and link returns the notice and a QR saved as PNG', async () => {
  const { gw, sockets, P } = makeGateway({ registered: false })
  await gw.start()
  assert.equal(gw.state, 'unlinked')
  assert.equal(sockets.length, 0)
  const pending = gw.link({ waitMs: 2000 })
  await tick()
  sockets[0].emitUpdate({ qr: 'QRDATA-1' })
  const r = await pending
  assert.match(r.notice, /unofficial/)
  assert.match(r.notice, /ban/)
  assert.equal(r.qrPng, P.qrPng)
  assert.equal(fs.readFileSync(P.qrPng, 'utf8'), 'PNG:QRDATA-1')
  if (process.platform !== 'win32') assert.equal(fs.statSync(P.qrPng).mode & 0o777, 0o600)
  assert.match(r.qrTerminal, /QRDATA-1/)
  assert.equal(gw.state, 'qr')
})

test('link with a phone number asks for a pairing code', async () => {
  const { gw, sockets } = makeGateway({ registered: false })
  await gw.start()
  const pending = gw.link({ phone: '+1 555 010 0001', waitMs: 2000 })
  await tick()
  sockets[0].emitUpdate({ qr: 'QRDATA-2' })
  const r = await pending
  assert.equal(r.pairingCode, 'ABCD1234')
  assert.deepEqual(sockets[0].calls.find(c => c[0] === 'requestPairingCode'), ['requestPairingCode', '15550100001'])
  assert.match(r.how, /phone number instead/)
})

test('QR codes running out before a scan stops, no endless loop', async () => {
  const { gw, sockets, pendingTimers } = makeGateway({ registered: false })
  await gw.start()
  const p = gw.link({ waitMs: 500 })
  await tick()
  sockets[0].emitUpdate({ qr: 'Q' })
  await p
  sockets[0].close(408)
  await tick()
  assert.equal(gw.state, 'unlinked')
  assert.equal(pendingTimers.length, 0)
  assert.equal((await gw.status()).linkExpired, true)
})

test('restart required after pairing reconnects at once', async () => {
  const { gw, sockets, pendingTimers } = makeGateway({ registered: false })
  await gw.start()
  await gw.connect()
  gw.auth.state.creds.registered = true
  sockets[0].close(515)
  await tick()
  assert.equal(pendingTimers.length, 1)
  assert.equal(pendingTimers[0].ms, 0)
  pendingTimers.shift().fn()
  await tick()
  assert.equal(sockets.length, 2)
})

test('a dropped connection reconnects with growing backoff, reset after it opens', async () => {
  const ctx = await openGateway()
  const delays = []
  for (let i = 0; i < 8; i++) {
    ctx.sock().close(408)
    await tick()
    assert.equal(ctx.gw.state, 'reconnecting')
    const t = ctx.pendingTimers.shift()
    delays.push(t.ms)
    t.fn()
    await tick()
  }
  // random() = 0.5 adds 500 ms of jitter
  assert.deepEqual(delays, [1500, 2500, 4500, 8500, 16500, 32500, 60500, 60500])
  ctx.sock().open()
  await tick()
  assert.equal(ctx.gw.state, 'open')
  ctx.sock().close(428)
  await tick()
  assert.equal(ctx.pendingTimers[0].ms, 1500)
  assert.equal((await ctx.gw.status()).reconnects, 9)
})

test('drop() cuts the gateway\'s own connection and the reconnect brings it back', async () => {
  const ctx = await openGateway()
  const first = ctx.sock()
  const r = ctx.gw.drop()
  assert.equal(r.dropped, true)
  assert.equal(first.ws.socket.terminated, true)
  await tick()
  assert.equal(ctx.gw.state, 'reconnecting')
  ctx.pendingTimers.shift().fn()
  await tick()
  assert.notEqual(ctx.sock(), first)
  ctx.sock().open()
  await tick()
  assert.equal(ctx.gw.state, 'open')
})

test('events from an old socket are ignored after a reconnect', async () => {
  const ctx = await openGateway()
  const old = ctx.sock()
  old.close(408)
  await tick()
  ctx.pendingTimers.shift().fn()
  await tick()
  ctx.sock().open()
  await tick()
  old.ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: GROUP, id: 'X' }, messageTimestamp: 1, message: { conversation: 'stale' } }] })
  assert.equal(ctx.store.counts().messages, 0)
})

test('logged out from the phone: stop, set the session aside, no reconnect', async () => {
  const ctx = await openGateway()
  fs.writeFileSync(`${ctx.P.auth}/auth.db`, 'x')
  ctx.sock().close(401)
  await tick()
  assert.equal(ctx.gw.state, 'logged_out')
  assert.equal(ctx.pendingTimers.length, 0)
  assert.equal(fs.existsSync(ctx.P.auth), false)
  assert.ok(fs.readdirSync(ctx.P.home).some(n => n.startsWith('auth.logged-out-')))
})

test('replaced by another client: stop', async () => {
  const ctx = await openGateway()
  ctx.sock().close(440)
  await tick()
  assert.equal(ctx.gw.state, 'replaced')
  assert.equal(ctx.pendingTimers.length, 0)
})

test('creds updates are saved', async () => {
  const ctx = await openGateway()
  ctx.sock().ev.emit('creds.update', {})
  assert.equal(ctx.saved.creds, 1)
})

test('opening refreshes every group into the store', async () => {
  const ctx = await openGateway()
  assert.ok(ctx.sock().calls.some(c => c[0] === 'groupFetchAllParticipating'))
  assert.equal(ctx.store.group(GROUP).subject, 'Test Group One')
})

test('stop ends the socket and does not reconnect', async () => {
  const ctx = await openGateway()
  await ctx.gw.stop()
  assert.equal(ctx.gw.state, 'stopped')
  assert.equal(ctx.pendingTimers.length, 0)
})
