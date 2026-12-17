// Every read tool, against a mocked socket and an in-memory store.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openGateway, makeGateway, seedHistory, textMsg, ALICE_PN, ALICE_LID, BOB_PN, BOB_LID, GROUP } from './helpers.js'

test('history at link time is stored: chats, contacts, messages, LID map; status and protocol messages skipped', async () => {
  const { gw, store } = await openGateway()
  seedHistory(gw)
  const c = store.counts()
  assert.equal(c.messages, 4)
  assert.equal(store.pnForLid(ALICE_LID), ALICE_PN)
  assert.equal(store.pnForLid(BOB_LID), BOB_PN)
  const st = await gw.status()
  assert.equal(st.state, 'open')
  assert.equal(st.linked, true)
  assert.equal(st.history.batches, 1)
  assert.equal(st.history.messages, 4)
  assert.equal(st.sending.enabled, false)
})

test('list_chats: newest first, filter by name, number and kind', async () => {
  const { gw } = await openGateway()
  seedHistory(gw)
  const all = gw.listChats({})
  assert.ok(all.length >= 2)
  assert.equal(all[0].id, GROUP)
  assert.equal(all[0].type, 'group')
  assert.deepEqual(gw.listChats({ kind: 'groups' }).map(c => c.id), [GROUP])
  assert.ok(gw.listChats({ kind: 'chats' }).every(c => c.type === 'chat'))
  assert.deepEqual(gw.listChats({ query: 'test group' }).map(c => c.id), [GROUP])
})

test('list_groups and group_info: members with numbers, names and admins', async () => {
  const { gw } = await openGateway()
  seedHistory(gw)
  const groups = await gw.listGroups({})
  assert.equal(groups.length, 1)
  assert.equal(groups[0].name, 'Test Group One')
  assert.equal(groups[0].members, 3)
  const info = await gw.groupInfo({ group: 'Test Group One' })
  assert.equal(info.id, GROUP)
  assert.equal(info.description, 'A group for tests')
  assert.equal(info.memberCount, 3)
  const bob = info.members.find(m => m.id === BOB_LID)
  assert.equal(bob.phone, '+15550100003')
  assert.equal(bob.admin, 'admin')
  assert.equal(bob.name, 'Bob Sample')
  await assert.rejects(gw.groupInfo({ group: ALICE_PN }), /not a group/)
})

test('group_info refresh asks WhatsApp again', async () => {
  const { gw, sock } = await openGateway()
  await gw.groupInfo({ group: GROUP, refresh: true })
  assert.ok(sock().calls.some(c => c[0] === 'groupMetadata' && c[1] === GROUP))
})

test('read_messages: one person under phone id and LID reads as one chat, oldest first', async () => {
  const { gw } = await openGateway()
  seedHistory(gw)
  const r = gw.readMessages({ chat: '+1 555 010 0002' })
  assert.equal(r.count, 2)
  assert.deepEqual(r.messages.map(m => m.id), ['A1', 'A2'])
  assert.equal(r.messages[1].from, 'me')
  assert.match(r.messages[0].from, /Alice Example/)
  const g = gw.readMessages({ chat: GROUP })
  assert.equal(g.messages[1].media.type, 'document')
  assert.equal(g.messages[1].media.name, 'price-list.pdf')
  const paged = gw.readMessages({ chat: GROUP, before: new Date(1765100004 * 1000).toISOString() })
  assert.deepEqual(paged.messages.map(m => m.id), ['G1'])
})

test('read_messages by name; unknown and ambiguous names explain themselves', async () => {
  const { gw } = await openGateway()
  seedHistory(gw)
  assert.equal(gw.readMessages({ chat: 'Test Group One' }).chat.id, GROUP)
  assert.throws(() => gw.readMessages({ chat: 'nobody like this' }), /No chat or group matches/)
  assert.throws(() => gw.readMessages({ chat: '' }), /Say which chat/)
})

test('search_messages: all words, across chats or in one chat, file names too', async () => {
  const { gw } = await openGateway()
  seedHistory(gw)
  assert.deepEqual(gw.searchMessages({ query: 'invoice attached' }).messages.map(m => m.id), ['A2'])
  assert.deepEqual(gw.searchMessages({ query: 'price-list' }).messages.map(m => m.id), ['G2'])
  assert.equal(gw.searchMessages({ query: 'meeting', chat: ALICE_PN }).count, 0)
  assert.equal(gw.searchMessages({ query: 'MEETING', chat: GROUP }).count, 1)
})

test('live messages are stored after the history', async () => {
  const { gw, store } = await openGateway()
  seedHistory(gw)
  gw.onMessages({ type: 'notify', messages: [textMsg({ chat: GROUP, id: 'L1', participant: ALICE_LID, text: 'new live one', ts: 1765100500, pushName: 'Alice Example' })] })
  assert.equal(store.counts().messages, 5)
  assert.equal(gw.readMessages({ chat: GROUP }).messages.at(-1).id, 'L1')
})

test('fetch_older_messages asks the phone with the oldest stored message and waits for the batch', async () => {
  const { gw, sock } = await openGateway()
  seedHistory(gw)
  sock().onHistoryRequest = () => gw.onHistory({ syncType: 3, messages: [textMsg({ chat: ALICE_PN, id: 'OLD1', text: 'an older one', ts: 1700000000 })] })
  const r = await gw.fetchOlderMessages({ chat: ALICE_PN, count: 80, waitSeconds: 2 })
  const call = sock().calls.find(c => c[0] === 'fetchMessageHistory')
  assert.equal(call[1], 50)
  assert.equal(call[2].id, 'A1')
  assert.equal(call[3], 1765100001)
  assert.equal(r.arrived, true)
  assert.equal(r.added, 1)
})

test('fetch_older_messages says so when nothing comes back, and needs a connection', async () => {
  const { gw } = await openGateway()
  seedHistory(gw)
  const r = await gw.fetchOlderMessages({ chat: ALICE_PN, waitSeconds: 0.05 })
  assert.equal(r.arrived, false)
  assert.match(r.note, /phone must be online/)
  const off = makeGateway({ registered: false })
  await off.gw.start()
  await assert.rejects(off.gw.fetchOlderMessages({ chat: ALICE_PN }), /not linked/)
})

test('download_media saves into the media folder by chat and remembers the path', async () => {
  const download = async () => Buffer.from('%PDF-1.4 fake')
  const { gw, P } = await openGateway({ download })
  seedHistory(gw)
  const r = await gw.downloadMedia({ chat: GROUP, message_id: 'G2' })
  assert.ok(r.path.startsWith(P.media))
  assert.ok(r.path.endsWith('.pdf'))
  assert.equal(fs.readFileSync(r.path, 'utf8'), '%PDF-1.4 fake')
  if (process.platform !== 'win32') assert.equal((fs.statSync(r.path).mode & 0o777), 0o600)
  const again = await gw.downloadMedia({ chat: GROUP, message_id: 'G2' })
  assert.equal(again.alreadyDownloaded, true)
  await assert.rejects(gw.downloadMedia({ chat: GROUP, message_id: 'G1' }), /no photo/)
})

test('incoming media is downloaded automatically under the size cap only', async () => {
  let n = 0
  const download = async () => { n++; return Buffer.from('jpegdata') }
  const { gw } = await openGateway({ download })
  const img = (id, size) => ({ key: { remoteJid: ALICE_PN, id }, messageTimestamp: 1765200000, message: { imageMessage: { mimetype: 'image/jpeg', fileLength: size } } })
  gw.onMessages({ type: 'notify', messages: [img('I1', 1000), img('I2', 50 * 1024 * 1024)] })
  await new Promise(r => setTimeout(r, 30))
  assert.equal(n, 1)
  const rows = gw.readMessages({ chat: ALICE_PN }).messages
  assert.ok(rows.find(m => m.id === 'I1').media.downloaded.endsWith('.jpg'))
  assert.equal(rows.find(m => m.id === 'I2').media.downloaded, null)
})

test('getMessage for retries comes from the store', async () => {
  const { gw } = await openGateway()
  seedHistory(gw)
  const m = gw.getStoredMessage({ remoteJid: ALICE_PN, id: 'A2' })
  assert.equal(m.conversation, 'hi alice, the invoice is attached')
})

test('the store file and media are private (600)', async () => {
  const { Store } = await import('../src/store.js')
  const { home } = makeGateway()
  const file = path.join(home, 'store.db')
  const s = new Store(file)
  s.close()
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
})
