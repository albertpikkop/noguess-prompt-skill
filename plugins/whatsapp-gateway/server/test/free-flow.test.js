// Free-flowing messaging: no daily cap by default, the owner's own chat ("Message yourself") is
// never counted, paused or typed into, a look-alike chat is not taken for it, and old config.json
// files that hold the former default cap of 40 are moved to no cap once.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openGateway, seedHistory, makeConfig, tmpHome, ME, ME_LID, ALICE_PN, GROUP } from './helpers.js'
import { DEFAULTS, ensureConfig, loadConfig, CONFIG_VERSION } from '../lib/config.js'
import { SendGate } from '../src/safety.js'

const ON = { sending: { enabled: true } }

test('default config has no daily cap: more than 40 sends to another person all go', async () => {
  assert.equal(DEFAULTS.sending.dailyCap, 0)
  const { gw, sock } = await openGateway({ config: makeConfig(ON) })
  seedHistory(gw)
  for (let i = 0; i < 45; i++) await gw.sendText({ chat: ALICE_PN, text: `message ${i}` })
  assert.equal(sock().sent.length, 45)
  const st = await gw.status()
  assert.equal(st.sending.dailyCap, 0, 'still a number for scripts that compare it')
  assert.equal(st.sending.dailyLimit, 'none')
})

test('a cap the owner set still stops sends to other people', async () => {
  const { gw, sock } = await openGateway({ config: makeConfig({ sending: { enabled: true, dailyCap: 2 } }) })
  seedHistory(gw)
  await gw.sendText({ chat: ALICE_PN, text: 'one' })
  await gw.sendText({ chat: GROUP, text: 'two' })
  await assert.rejects(gw.sendText({ chat: ALICE_PN, text: 'three' }), e => e.code === 'daily_cap')
  assert.equal(sock().sent.length, 2)
})

test('self-chat by phone id and by lid: not counted against the owner\'s cap, still sent', async () => {
  const { gw, sock, store } = await openGateway({ config: makeConfig({ sending: { enabled: true, dailyCap: 2 } }) })
  seedHistory(gw)
  for (let i = 0; i < 5; i++) await gw.sendText({ chat: ME, text: `answer ${i}` })
  for (let i = 0; i < 5; i++) await gw.sendText({ chat: ME_LID, text: `lid answer ${i}` })
  await gw.sendText({ chat: '+1 555 010 0001', text: 'by number' })
  assert.equal(store.sendsToday(), 0)
  // the cap is still whole for other people
  await gw.sendText({ chat: ALICE_PN, text: 'one' })
  await gw.sendText({ chat: ALICE_PN, text: 'two' })
  await assert.rejects(gw.sendText({ chat: ALICE_PN, text: 'three' }), e => e.code === 'daily_cap')
  // and a full cap does not stop the self-chat
  const r = await gw.sendText({ chat: ME, text: 'still here' })
  assert.equal(r.sent, true)
  assert.equal(r.selfChat, true)
  assert.equal(sock().sent.length, 14)
})

test('self-chat by phone id and by lid: no pause and no typing; other chats keep both', async () => {
  const sleeps = []
  const { gw, sock } = await openGateway({
    config: makeConfig({ sending: { enabled: true, minDelaySeconds: 4, maxDelaySeconds: 12 } }),
    sleep: async ms => { sleeps.push(ms) },
  })
  seedHistory(gw)
  const a = await gw.sendText({ chat: ME, text: 'pn' })
  const b = await gw.sendText({ chat: ME_LID, text: 'lid' })
  assert.equal(a.waitedMs, 0)
  assert.equal(b.waitedMs, 0)
  assert.deepEqual(sleeps, [])
  assert.equal(sock().presence.length, 0)
  const c = await gw.sendText({ chat: ALICE_PN, text: 'paced' })
  assert.equal(c.waitedMs, 8000)
  assert.ok(sleeps.length > 0)
  assert.equal(sock().presence.length, 2)
})

test('the owner\'s allowlist does not block the owner\'s own chat; other chats still need it', async () => {
  const { gw, sock } = await openGateway({ config: makeConfig({ sending: { enabled: true, allowedChats: ['+1 555 010 0002'] } }) })
  seedHistory(gw)
  await gw.sendText({ chat: ME_LID, text: 'to me' })
  await gw.sendText({ chat: ALICE_PN, text: 'allowed' })
  await assert.rejects(gw.sendText({ chat: GROUP, text: 'no' }), e => e.code === 'not_allowed')
  assert.equal(sock().sent.length, 2)
})

test('a look-alike chat is not taken for the self-chat: it is capped and paced', async () => {
  const sleeps = []
  const { gw, sock, store } = await openGateway({
    config: makeConfig({ sending: { enabled: true, dailyCap: 1, minDelaySeconds: 4, maxDelaySeconds: 12 } }),
    sleep: async ms => { sleeps.push(ms) },
  })
  seedHistory(gw)
  // Same digits on the other server, one digit more, and a stored alias pointing a stranger's lid at
  // the owner's number: none of these is the linked account itself.
  store.mapLid('90000000000077@lid', ME)
  const lookAlikes = ['15550100001@lid', '90000000000001@s.whatsapp.net', '155501000011@s.whatsapp.net', '90000000000077@lid']
  for (const chat of lookAlikes) assert.equal(gw.isSelfChat(gw.resolveChat(chat)), false, chat)
  const r = await gw.sendText({ chat: '90000000000077@lid', text: 'counted' })
  assert.equal(r.selfChat, false)
  assert.equal(r.waitedMs, 8000)
  await assert.rejects(gw.sendText({ chat: '15550100001@lid', text: 'capped' }), e => e.code === 'daily_cap')
  assert.equal(sock().sent.length, 1)
})

test('when the linked identity is not known, the owner\'s number is treated as a normal chat', async () => {
  const { gw, sock } = await openGateway({ config: makeConfig({ sending: { enabled: true, dailyCap: 1 } }) })
  sock().user = { id: '15550100001:7@s.whatsapp.net' } // no lid reported
  assert.equal(gw.isSelfChat(gw.resolveChat(ME_LID)), false)
  assert.equal(gw.isSelfChat(gw.resolveChat(ME)), true)
  sock().user = null
  assert.equal(gw.isSelfChat(gw.resolveChat(ME)), false)
})

test('sending off refuses the self-chat too, by phone id and by lid', async () => {
  const { gw, sock } = await openGateway()
  await assert.rejects(gw.sendText({ chat: ME, text: 'hi' }), e => e.code === 'read_only')
  await assert.rejects(gw.sendText({ chat: ME_LID, text: 'hi' }), e => e.code === 'read_only')
  await assert.rejects(gw.sendFile({ chat: ME, path: '/x.pdf' }), e => e.code === 'read_only')
  assert.equal(sock().sent.length, 0)
})

test('a self-chat send queued before the owner switched sending off is dropped', async () => {
  const cfg = { value: makeConfig(ON) }
  const sent = []
  const gate = new SendGate({ getConfig: () => cfg.value, store: { sendsToday: () => 0, recordSend() {} }, sleep: async () => {} })
  // the owner switches sending off while the first send is going out; the self-chat one waits behind it
  const first = gate.run({ jidAliases: [ALICE_PN], send: async () => { cfg.value = makeConfig(); sent.push('alice') }, kind: 'text' })
  const second = gate.run({ jidAliases: [ME], self: true, send: async () => { sent.push('me') }, kind: 'text' })
  await first
  await assert.rejects(second, e => e.code === 'read_only')
  assert.deepEqual(sent, ['alice'])
})

test('messages the agent sent are marked, so it never answers its own messages', async () => {
  const { gw } = await openGateway({ config: makeConfig(ON) })
  seedHistory(gw)
  const r = await gw.sendText({ chat: ME, text: 'the answer' })
  gw.onMessages({ type: 'notify', messages: [{ key: { remoteJid: ME, fromMe: true, id: 'OWN1' }, messageTimestamp: Math.floor(Date.now() / 1000) + 5, message: { conversation: 'a new question' } }] })
  const out = await gw.readMessages({ chat: ME })
  const mine = out.messages.find(m => m.id === r.id)
  const owner = out.messages.find(m => m.id === 'OWN1')
  assert.equal(mine.sentByAgent, true)
  assert.equal(owner.sentByAgent, undefined)
  const lid = await gw.readMessages({ chat: ME_LID })
  assert.ok(lid.messages.find(m => m.id === r.id)?.sentByAgent)
})

// ---------- config.json migration ----------

function writeCfg(obj) {
  const file = path.join(tmpHome(), 'config.json')
  fs.writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2))
  return file
}
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'))

test('migration: a stored 40 with no marker becomes 0; every other setting is kept', () => {
  const file = writeCfg({
    sending: { enabled: true, dailyCap: 40, minDelaySeconds: 6, maxDelaySeconds: 20, typing: false, allowedChats: ['+15550100002'] },
    media: { autoDownload: false },
    logLevel: 'debug',
    myOwnNote: 'keep me',
  })
  const cfg = ensureConfig(file)
  assert.equal(cfg.sending.dailyCap, 0)
  const raw = read(file)
  assert.deepEqual(raw, {
    sending: { enabled: true, dailyCap: 0, minDelaySeconds: 6, maxDelaySeconds: 20, typing: false, allowedChats: ['+15550100002'] },
    media: { autoDownload: false },
    logLevel: 'debug',
    myOwnNote: 'keep me',
    configVersion: CONFIG_VERSION,
  })
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['config.json'], 'no temp file left behind')
})

test('migration: any other number the owner set stays, and the marker is written once', () => {
  for (const cap of [25, 1, 100, 0]) {
    const file = writeCfg({ sending: { enabled: false, dailyCap: cap } })
    assert.equal(ensureConfig(file).sending.dailyCap, cap)
    assert.equal(read(file).sending.dailyCap, cap)
    assert.equal(read(file).configVersion, CONFIG_VERSION)
  }
})

test('migration: a 40 the owner sets after the migration stays 40', () => {
  const file = writeCfg({ sending: { dailyCap: 40 } })
  ensureConfig(file)
  assert.equal(read(file).sending.dailyCap, 0)
  const raw = read(file)
  raw.sending.dailyCap = 40
  fs.writeFileSync(file, JSON.stringify(raw))
  assert.equal(ensureConfig(file).sending.dailyCap, 40)
  assert.equal(read(file).sending.dailyCap, 40)
})

test('migration: a file with no cap gets the marker and no cap; a migrated file is not rewritten', () => {
  const file = writeCfg({ sending: { enabled: true } })
  assert.equal(ensureConfig(file).sending.dailyCap, 0)
  assert.deepEqual(read(file), { sending: { enabled: true }, configVersion: CONFIG_VERSION })
  const before = fs.readFileSync(file, 'utf8')
  const mtime = fs.statSync(file).mtimeMs
  ensureConfig(file)
  assert.equal(fs.readFileSync(file, 'utf8'), before)
  assert.equal(fs.statSync(file).mtimeMs, mtime)
})

test('migration: a new install writes the new defaults, already marked', () => {
  const file = path.join(tmpHome(), 'config.json')
  const cfg = ensureConfig(file)
  assert.equal(cfg.sending.dailyCap, 0)
  assert.equal(cfg.sending.enabled, false)
  assert.equal(read(file).configVersion, CONFIG_VERSION)
})

test('migration: a config.json with a BOM (Notepad, Windows PowerShell 5.1) is read, migrated and keeps every key', () => {
  const body = JSON.stringify({ sending: { enabled: true, dailyCap: 40, allowedChats: ['+15550100001'] }, logLevel: 'warn', mine: 1 })
  const file = writeCfg('\uFEFF' + body)
  const cfg = ensureConfig(file)
  assert.equal(cfg.sending.dailyCap, 0)
  assert.equal(cfg.sending.enabled, true)
  assert.deepEqual(read(file), { sending: { enabled: true, dailyCap: 0, allowedChats: ['+15550100001'] }, logLevel: 'warn', mine: 1, configVersion: CONFIG_VERSION })
  // loadConfig (what the running service uses every second) reads a BOM file too
  const plain = writeCfg('\uFEFF' + JSON.stringify({ configVersion: 2, sending: { dailyCap: 7 } }))
  assert.equal(loadConfig(plain).sending.dailyCap, 7)
})

test('migrateConfig reports when it moved the old 40, and only then', async () => {
  const { migrateConfig } = await import('../lib/config.js')
  assert.deepEqual(migrateConfig(writeCfg({ sending: { dailyCap: 40 } })), { changed: true, capMoved: true })
  assert.deepEqual(migrateConfig(writeCfg({ sending: { dailyCap: 25 } })), { changed: true, capMoved: false })
  assert.deepEqual(migrateConfig(writeCfg({ configVersion: 2, sending: { dailyCap: 40 } })), { changed: false, capMoved: false })
  assert.deepEqual(migrateConfig(path.join(tmpHome(), 'config.json')), { changed: false, capMoved: false })
})

test('migration: unreadable JSON is refused as before and the file is left exactly as it was', () => {
  const bad = '{ "sending": { "dailyCap": 40, } '
  const file = writeCfg(bad)
  assert.throws(() => ensureConfig(file), /not valid JSON/)
  assert.throws(() => loadConfig(file), /not valid JSON/)
  assert.equal(fs.readFileSync(file, 'utf8'), bad)
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['config.json'])
})

test('migration: a config.json that is not an object is loaded as before and left alone', () => {
  for (const text of ['[]', 'null']) {
    const file = writeCfg(text)
    assert.equal(ensureConfig(file).sending.dailyCap, 0)
    assert.equal(fs.readFileSync(file, 'utf8'), text)
  }
})

test('an existing install with the old 40 is moved to no cap by the install command; other settings kept', async () => {
  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'wa-gateway.js')
  const home = tmpHome()
  const file = path.join(home, 'config.json')
  fs.writeFileSync(file, JSON.stringify({ sending: { enabled: true, dailyCap: 40, allowedChats: ['+15550100002'] }, logLevel: 'warn' }))
  const env = { ...process.env, WA_GATEWAY_HOME: home, CODEX_HOME: path.join(home, 'codex') }
  const r = spawnSync(process.execPath, [cli, 'install', '--lazy'], { env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(read(file), { sending: { enabled: true, dailyCap: 0, allowedChats: ['+15550100002'] }, logLevel: 'warn', configVersion: CONFIG_VERSION })
  assert.match(r.stderr, /^Daily limit: .*40.*none/m, 'one line says the old 40 was changed')
  assert.equal((r.stderr.match(/Daily limit:/g) || []).length, 1)
  const again = spawnSync(process.execPath, [cli, 'install', '--lazy'], { env, encoding: 'utf8' })
  assert.doesNotMatch(again.stderr, /Daily limit:/, 'said once, not on every install')
  const st = spawnSync(process.execPath, [cli, 'sending', 'status'], { env, encoding: 'utf8' })
  assert.match(st.stdout, /"dailyCap": 0/)
  assert.match(st.stdout, /"dailyLimit": "none"/)
  // a broken config.json does not stop the install and is left as it was
  fs.writeFileSync(file, '{ broken')
  const r2 = spawnSync(process.execPath, [cli, 'install', '--lazy'], { env, encoding: 'utf8' })
  assert.equal(r2.status, 0, r2.stderr)
  assert.match(r2.stderr, /not valid JSON/)
  assert.equal(fs.readFileSync(file, 'utf8'), '{ broken')
})

test('starting the agent (the MCP server) moves an old 40 to no cap; a missing config.json stays missing', async () => {
  const { spawn } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'wa-gateway.js')
  const startMcp = async home => {
    const child = spawn(process.execPath, [cli, 'mcp'], { env: { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: '' }, stdio: ['pipe', 'pipe', 'pipe'] })
    await new Promise(r => setTimeout(r, 800))
    child.stdin.end()
    await new Promise(r => child.on('exit', r))
  }
  const home = tmpHome()
  const file = path.join(home, 'config.json')
  fs.writeFileSync(file, JSON.stringify({ sending: { enabled: false, dailyCap: 40 } }))
  await startMcp(home)
  assert.deepEqual(read(file), { sending: { enabled: false, dailyCap: 0 }, configVersion: CONFIG_VERSION })
  const empty = tmpHome()
  await startMcp(empty)
  assert.equal(fs.existsSync(path.join(empty, 'config.json')), false)
})

// Every file under `dir`, with its bytes, for a before/after comparison.
function snapshot(dir) {
  const out = {}
  const walk = d => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name)
      if (fs.statSync(p).isDirectory()) walk(p)
      else out[path.relative(dir, p).split(path.sep).join('/')] = fs.readFileSync(p).toString('base64')
    }
  }
  walk(dir)
  return out
}

test('an update never touches what it did not install: the owner\'s own agent folder, auth, store.db, media', async () => {
  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'wa-gateway.js')
  const home = tmpHome()
  const env = { ...process.env, WA_GATEWAY_HOME: home, CODEX_HOME: path.join(home, 'codex') }
  // a first install, then the owner's own things next to it
  assert.equal(spawnSync(process.execPath, [cli, 'install', '--lazy'], { env }).status, 0)
  const own = {
    'sunny/settings.json': JSON.stringify({ owner: 'Test Owner', dailyLimit: 40 }),
    'sunny/agent.js': '// the owner\'s own agent\n',
    'sunny/notes/log.txt': '40 of 40 sent\n',
    'auth/auth.db': 'not really a session',
    'store.db': 'not really a store',
    'media/15550100002_s.whatsapp.net/photo.jpg': 'jpeg bytes',
  }
  for (const [rel, body] of Object.entries(own)) {
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true })
    fs.writeFileSync(path.join(home, rel), body)
  }
  // a hand-made fix an owner already ran: no cap, and only their own number allowed; sending on
  const handMade = { configVersion: 1, sending: { enabled: true, dailyCap: 0, allowedChats: ['+15550100001'] } }
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(handMade))
  const before = snapshot(home)
  const r = spawnSync(process.execPath, [cli, 'install', '--lazy'], { env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const after = snapshot(home)
  for (const rel of Object.keys(own)) assert.equal(after[rel], before[rel], `${rel} unchanged`)
  for (const rel of Object.keys(before)) assert.ok(rel in after, `${rel} still there`)
  assert.deepEqual(read(path.join(home, 'config.json')), { ...handMade, configVersion: CONFIG_VERSION })
})

test('the update keeps sending exactly as the owner left it, on or off', () => {
  for (const enabled of [true, false]) {
    const file = writeCfg({ sending: { enabled, dailyCap: 40 } })
    assert.equal(ensureConfig(file).sending.enabled, enabled)
    assert.equal(read(file).sending.enabled, enabled)
  }
  const missing = writeCfg({ sending: { dailyCap: 40 } })
  assert.equal(ensureConfig(missing).sending.enabled, false)
  assert.equal('enabled' in read(missing).sending, false, 'the switch is not written for the owner')
})

test('the real service starts from a config.json with a BOM and an old 40, and reports no limit', async () => {
  const { spawn } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const { request } = await import('../lib/runtime.js')
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
  const home = tmpHome()
  const file = path.join(home, 'config.json')
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ sending: { enabled: false, dailyCap: 40 }, logLevel: 'warn', mine: 'kept' }))
  const child = spawn(process.execPath, [path.join(root, 'src', 'service.js')], { env: { ...process.env, WA_GATEWAY_HOME: home }, stdio: 'ignore' })
  const svc = path.join(home, 'service.json')
  try {
    for (let i = 0; i < 100 && !fs.existsSync(svc); i++) await new Promise(r => setTimeout(r, 100))
    const info = JSON.parse(fs.readFileSync(svc, 'utf8'))
    const st = await request(info, 'POST', '/rpc', { method: 'status' })
    assert.equal(st.body.result.sending.dailyLimit, 'none')
    assert.equal(st.body.result.sending.enabled, false)
    assert.deepEqual(read(file), { sending: { enabled: false, dailyCap: 0 }, logLevel: 'warn', mine: 'kept', configVersion: CONFIG_VERSION })
    await request(info, 'POST', '/rpc', { method: 'shutdown' }).catch(() => {})
  } finally {
    await new Promise(r => { child.on('exit', r); setTimeout(() => { child.kill(); r() }, 3000) })
  }
})

test('chat "me" means only the owner\'s own chat, never a contact whose name contains "me"', async () => {
  const { gw, sock, store } = await openGateway({ config: makeConfig(ON) })
  seedHistory(gw)
  store.upsertContact({ jid: '15550100009@s.whatsapp.net', name: 'Carmen' })
  store.upsertChat({ jid: '15550100009@s.whatsapp.net', name: 'Carmen', is_group: false })
  store.upsertChat({ jid: '15550100010@s.whatsapp.net', name: 'Me', is_group: false })
  for (const word of ['me', 'Me', ' ME ', 'myself']) {
    const t = gw.resolveChat(word)
    assert.equal(t.jid, ME, word)
    assert.equal(t.self, true, word)
  }
  const r = await gw.sendText({ chat: 'me', text: 'to myself' })
  assert.equal(r.chat, ME)
  assert.equal(r.selfChat, true)
  assert.equal(sock().sent.at(-1).jid, ME)
  // reading works the same way
  assert.equal((await gw.readMessages({ chat: 'me' })).chat.selfChat, true)
  // a real name still finds the contact
  assert.equal(gw.resolveChat('Carmen').jid, '15550100009@s.whatsapp.net')
})

test('chat "me" is refused when the owner\'s own identity is not known, and nothing is sent', async () => {
  const { gw, sock, store } = await openGateway({ config: makeConfig(ON) })
  store.upsertChat({ jid: '15550100009@s.whatsapp.net', name: 'Carmen', is_group: false })
  sock().user = null
  assert.throws(() => gw.resolveChat('me'), /own chat is not known/)
  await assert.rejects(gw.sendText({ chat: 'me', text: 'x' }), /own chat is not known/)
  assert.equal(sock().sent.length, 0)
})
