// Sending: the read-only guard, the allowlist, the daily cap, pacing and typing, replies,
// mentions and every attachment kind, against a mocked socket.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openGateway, seedHistory, makeConfig, ALICE_PN, ALICE_LID, BOB_PN, BOB_LID, GROUP, tmpHome } from './helpers.js'
import { makePdf, makeMedia } from './fixtures.js'

const ON = { sending: { enabled: true } }

test('read-only by default: send_text and send_file refuse before touching WhatsApp', async () => {
  const { gw, sock } = await openGateway()
  seedHistory(gw)
  await assert.rejects(gw.sendText({ chat: ALICE_PN, text: 'hi' }), e => e.code === 'read_only' && /owner/.test(e.message))
  await assert.rejects(gw.sendFile({ chat: ALICE_PN, path: '/does/not/matter.pdf' }), e => e.code === 'read_only')
  // Even for a chat that does not exist: the switch is checked first.
  await assert.rejects(gw.sendText({ chat: 'no such chat', text: 'hi' }), e => e.code === 'read_only')
  assert.equal(sock().sent.length, 0)
  assert.equal(sock().presence.length, 0)
})

test('switching sending on in config takes effect without a restart, and off again', async () => {
  const ctx = await openGateway()
  seedHistory(ctx.gw)
  ctx.cfgBox.value = makeConfig(ON)
  const r = await ctx.gw.sendText({ chat: ALICE_PN, text: 'hello' })
  assert.equal(r.sent, true)
  ctx.cfgBox.value = makeConfig()
  await assert.rejects(ctx.gw.sendText({ chat: ALICE_PN, text: 'again' }), e => e.code === 'read_only')
  assert.equal(ctx.sock().sent.length, 1)
})

test('allowlist: only listed chats can be sent to', async () => {
  const { gw, sock } = await openGateway({ config: makeConfig({ sending: { enabled: true, allowedChats: ['+1 555 010 0002'] } }) })
  seedHistory(gw)
  await gw.sendText({ chat: ALICE_LID, text: 'allowed through the LID alias' })
  await assert.rejects(gw.sendText({ chat: GROUP, text: 'no' }), e => e.code === 'not_allowed')
  assert.equal(sock().sent.length, 1)
})

test('daily cap: refuses once the cap is used, counts persist in the store', async () => {
  const { gw, sock, store } = await openGateway({ config: makeConfig({ sending: { enabled: true, dailyCap: 2 } }) })
  seedHistory(gw)
  await gw.sendText({ chat: ALICE_PN, text: 'one' })
  const r2 = await gw.sendText({ chat: ALICE_PN, text: 'two' })
  assert.equal(r2.sentToday, 2)
  await assert.rejects(gw.sendText({ chat: ALICE_PN, text: 'three' }), e => e.code === 'daily_cap' && /2 of 2/.test(e.message))
  assert.equal(sock().sent.length, 2)
  assert.equal(store.sendsToday(), 2)
})

test('pacing: random pause in the configured range, typing shown before the send, one at a time', async () => {
  const sleeps = []
  const { gw, sock } = await openGateway({
    config: makeConfig({ sending: { enabled: true, minDelaySeconds: 4, maxDelaySeconds: 12 } }),
    sleep: async ms => { sleeps.push(ms) },
  })
  seedHistory(gw)
  const order = []
  const s = sock()
  const origPresence = s.sendPresenceUpdate.bind(s)
  s.sendPresenceUpdate = async (st, j) => { order.push(`presence:${st}`); return origPresence(st, j) }
  const origSend = s.sendMessage.bind(s)
  s.sendMessage = async (...a) => { order.push('send'); return origSend(...a) }
  const [a, b] = await Promise.all([gw.sendText({ chat: ALICE_PN, text: 'first' }), gw.sendText({ chat: ALICE_PN, text: 'second' })])
  // random() is 0.5 in the tests: 4 + 0.5 * (12 - 4) = 8 s
  assert.equal(a.waitedMs, 8000)
  assert.equal(b.waitedMs, 8000)
  assert.equal(sleeps.reduce((x, y) => x + y, 0), 16000)
  assert.deepEqual(order, ['presence:composing', 'presence:paused', 'send', 'presence:composing', 'presence:paused', 'send'])
})

test('reply (quoted) and mentions in a LID group', async () => {
  const { gw, sock } = await openGateway({ config: makeConfig(ON) })
  seedHistory(gw)
  await gw.sendText({ chat: GROUP, text: 'see you @15550100003', reply_to: 'G1', mentions: ['+15550100003'] })
  const sent = sock().sent[0]
  assert.equal(sent.jid, GROUP)
  assert.equal(sent.options.quoted.key.id, 'G1')
  assert.deepEqual(sent.content.mentions, [BOB_LID])
  assert.equal(sent.content.text, `see you @${BOB_LID.split('@')[0]}`)
  await assert.rejects(gw.sendText({ chat: GROUP, text: 'x', reply_to: 'NOPE' }), /No stored message NOPE/)
})

test('mentions in a direct chat add the @number when missing; link preview can be turned off', async () => {
  const { gw, sock } = await openGateway({ config: makeConfig(ON) })
  seedHistory(gw)
  await gw.sendText({ chat: ALICE_PN, text: 'look https://example.com', mentions: [BOB_PN], link_preview: false })
  const c = sock().sent[0].content
  assert.deepEqual(c.mentions, [BOB_PN])
  assert.match(c.text, /@15550100003$/)
  assert.equal(c.linkPreview, null)
})

test('a new number is checked on WhatsApp first; empty text is refused', async () => {
  const { gw, sock } = await openGateway({ config: makeConfig(ON) })
  await assert.rejects(gw.sendText({ chat: '+1 555 010 9999', text: 'hi' }), /not on WhatsApp/)
  await assert.rejects(gw.sendText({ chat: ALICE_PN, text: '   ' }), /empty/)
  assert.equal(sock().sent.length, 0)
})

test('sending while disconnected says so', async () => {
  const ctx = await openGateway({ config: makeConfig(ON) })
  ctx.sock().close(408)
  await assert.rejects(ctx.gw.sendText({ chat: ALICE_PN, text: 'hi' }), /not connected/)
})

test('send_file: PDF as a document with name, first-page preview and page count', async () => {
  const dir = tmpHome()
  const pdf = path.join(dir, 'Quote 42.pdf')
  fs.writeFileSync(pdf, makePdf(3))
  const { gw, sock } = await openGateway({ config: makeConfig(ON) })
  const r = await gw.sendFile({ chat: ALICE_PN, path: pdf, caption: 'your quote' })
  assert.equal(r.kind, 'document')
  const c = sock().sent[0].content
  assert.equal(c.mimetype, 'application/pdf')
  assert.equal(c.fileName, 'Quote 42.pdf')
  assert.equal(c.caption, 'your quote')
  assert.equal(c.pageCount, 3)
  assert.ok(Buffer.from(c.jpegThumbnail, 'base64').subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), 'thumbnail is a JPEG')
  assert.ok(c.thumbnailWidth > 0 && c.thumbnailHeight > c.thumbnailWidth)
})

test('send_file: image, video, voice note, reply and caption mentions', async () => {
  const m = await makeMedia(tmpHome())
  const { gw, sock } = await openGateway({ config: makeConfig(ON) })
  seedHistory(gw)
  await gw.sendFile({ chat: ALICE_PN, path: m.png, caption: 'photo' })
  await gw.sendFile({ chat: ALICE_PN, path: m.jpg })
  await gw.sendFile({ chat: ALICE_PN, path: m.mp4, caption: 'clip', reply_to: 'A1' })
  const voice = await gw.sendFile({ chat: GROUP, path: m.wav, mentions: [] })
  await gw.sendFile({ chat: GROUP, path: m.png, caption: 'for you', mentions: [BOB_PN] })
  const [png, jpg, mp4, ogg, ment] = sock().sent
  assert.equal(png.content.mimetype, 'image/png')
  assert.ok(png.content.image.url.endsWith('.png'))
  assert.equal(jpg.content.mimetype, 'image/jpeg')
  assert.equal(mp4.content.mimetype, 'video/mp4')
  assert.ok(Buffer.from(mp4.content.jpegThumbnail, 'base64').length > 500)
  assert.equal(mp4.options.quoted.key.id, 'A1')
  assert.equal(ogg.content.ptt, true)
  assert.equal(ogg.content.mimetype, 'audio/ogg; codecs=opus')
  assert.equal(voice.kind, 'voice')
  assert.deepEqual(ment.content.mentions, [BOB_LID])
  assert.match(ment.content.caption, /@90000000000003/)
  // the converted voice note file was cleaned up after sending
  assert.equal(fs.existsSync(ogg.content.audio.url), false)
})

test('send_file without ffmpeg: video still goes inline without a thumbnail, audio goes as a file, warnings say why', async () => {
  const m = await makeMedia(tmpHome())
  const { gw, sock } = await openGateway({ config: makeConfig({ ...ON, ffmpegPath: '/nonexistent/ffmpeg' }) })
  const v = await gw.sendFile({ chat: ALICE_PN, path: m.mp4 })
  const a = await gw.sendFile({ chat: ALICE_PN, path: m.wav })
  const mov = await gw.sendFile({ chat: ALICE_PN, path: m.mov })
  assert.equal(v.kind, 'video')
  assert.equal(sock().sent[0].content.jpegThumbnail, '')
  assert.match(v.warnings.join(' '), /ffmpeg is not installed/)
  assert.equal(a.kind, 'audio')
  assert.equal(sock().sent[1].content.ptt, false)
  assert.equal(mov.kind, 'document')
})

test('send_file refuses a missing file', async () => {
  const { gw } = await openGateway({ config: makeConfig(ON) })
  await assert.rejects(gw.sendFile({ chat: ALICE_PN, path: '/nope/x.pdf' }), /No such file/)
})
