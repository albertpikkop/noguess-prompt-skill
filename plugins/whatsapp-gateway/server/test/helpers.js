// A mocked Baileys socket and a gateway wired to it, for the unit tests.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import * as baileys from 'baileys'
import { Store } from '../src/store.js'
import { Gateway } from '../src/gateway.js'
import { MediaPrep } from '../src/media.js'
import { DEFAULTS } from '../lib/config.js'
import { paths } from '../lib/paths.js'
import { watchHome } from './leftovers.js'

export const ME = '15550100001@s.whatsapp.net'
export const ME_LID = '90000000000001@lid'
export const ALICE_PN = '15550100002@s.whatsapp.net'
export const ALICE_LID = '90000000000002@lid'
export const BOB_PN = '15550100003@s.whatsapp.net'
export const BOB_LID = '90000000000003@lid'
export const GROUP = '120363000000000001@g.us'

export function tmpHome() {
  // Whatever a test starts in here is stopped when its file ends, and the suite fails on it.
  return watchHome(fs.mkdtempSync(path.join(os.tmpdir(), 'wa-gw-test-')))
}

export class FakeSocket {
  constructor(opts) {
    this.opts = opts
    this.ev = new EventEmitter()
    this.user = null
    this.calls = []
    this.sent = []
    this.presence = []
    this.ws = { socket: { terminated: false, terminate: () => { this.ws.socket.terminated = true; this.close(408) } } }
    this.groups = {
      [GROUP]: {
        id: GROUP, subject: 'Test Group One', desc: 'A group for tests', owner: ME, creation: 1765000000,
        addressingMode: 'lid', announce: false,
        participants: [
          { id: ME, admin: 'superadmin' },
          { id: ALICE_LID, phoneNumber: ALICE_PN, lid: ALICE_LID, admin: null },
          { id: BOB_LID, phoneNumber: BOB_PN, lid: BOB_LID, admin: 'admin' },
        ],
      },
    }
    this.n = 0
    this.onHistoryRequest = null
  }
  emitUpdate(u) { this.ev.emit('connection.update', u) }
  open() { this.user = { id: '15550100001:7@s.whatsapp.net', lid: '90000000000001:7@lid', name: 'Owner' }; this.emitUpdate({ connection: 'open' }) }
  close(code) {
    const error = new Error(`closed ${code}`)
    error.output = { statusCode: code }
    this.emitUpdate({ connection: 'close', lastDisconnect: { error, date: new Date() } })
  }
  async requestPairingCode(phone) { this.calls.push(['requestPairingCode', phone]); return 'ABCD1234' }
  async groupFetchAllParticipating() { this.calls.push(['groupFetchAllParticipating']); return this.groups }
  async groupMetadata(jid) { this.calls.push(['groupMetadata', jid]); if (!this.groups[jid]) throw new Error('item-not-found'); return this.groups[jid] }
  async sendPresenceUpdate(state, jid) { this.presence.push([state, jid]) }
  async onWhatsApp(...nums) { return nums.map(n => ({ jid: `${n}@s.whatsapp.net`, exists: !n.endsWith('9999') })) }
  async sendMessage(jid, content, options = {}) {
    this.n += 1
    const msg = {
      key: { remoteJid: jid, fromMe: true, id: `SENT${this.n}` },
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: content.text != null ? { extendedTextMessage: { text: content.text, contextInfo: options.quoted ? { stanzaId: options.quoted.key.id } : undefined } } : { documentMessage: { fileName: 'x' } },
    }
    this.sent.push({ jid, content, options, msg })
    return msg
  }
  async fetchMessageHistory(count, key, ts) {
    this.calls.push(['fetchMessageHistory', count, key, ts])
    if (this.onHistoryRequest) setTimeout(() => this.onHistoryRequest(count, key, ts), 5)
    return 'REQ1'
  }
  async updateMediaMessage(m) { return m }
  async logout() { this.calls.push(['logout']); this.close(401) }
  end(err) { this.calls.push(['end']); if (err) this.close(err.output?.statusCode ?? 428) }
}

export function makeConfig(over = {}) {
  const c = structuredClone(DEFAULTS)
  c.sending = { ...c.sending, minDelaySeconds: 0, maxDelaySeconds: 0, ...(over.sending || {}) }
  c.media = { ...c.media, ...(over.media || {}) }
  if (over.ffmpegPath) c.ffmpegPath = over.ffmpegPath
  return c
}

export const silent = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent } }

export function makeGateway({ config = makeConfig(), registered = true, download, timers, sleep, home = tmpHome() } = {}) {
  const P = paths(home)
  fs.mkdirSync(P.media, { recursive: true })
  const store = new Store(':memory:')
  const sockets = []
  const cfgBox = { value: config }
  const saved = { creds: 0 }
  const auth = { state: { creds: { registered }, keys: {} }, saveCreds: async () => { saved.creds++ }, close() { this.closed = true } }
  fs.mkdirSync(P.auth, { recursive: true })
  const qrcode = {
    toFile: async (file, text) => fs.writeFileSync(file, `PNG:${text}`),
    toString: async text => `[terminal qr ${text}]`,
  }
  const pendingTimers = []
  const fakeTimers = timers || {
    setTimeout: (fn, ms) => { const t = { fn, ms }; pendingTimers.push(t); return t },
    clearTimeout: t => { const i = pendingTimers.indexOf(t); if (i >= 0) pendingTimers.splice(i, 1) },
  }
  const b = download ? { ...baileys, downloadMediaMessage: download } : baileys
  const gw = new Gateway({
    baileys: b, store, getConfig: () => cfgBox.value, paths: P, logger: silent, qrcode,
    makeSocket: opts => { const s = new FakeSocket(opts); sockets.push(s); return s },
    authFactory: async () => auth,
    media: new MediaPrep({ ffmpeg: config.ffmpegPath, ffprobe: config.ffprobePath, tmpDir: P.tmp, logger: silent }),
    timers: fakeTimers, random: () => 0.5, sleep: sleep || (async () => {}),
  })
  return { gw, store, sockets, cfgBox, auth, saved, P, pendingTimers, home, sock: () => sockets[sockets.length - 1] }
}

export async function openGateway(opts) {
  const ctx = makeGateway(opts)
  await ctx.gw.start()
  ctx.sock().open()
  await new Promise(r => setTimeout(r, 20))
  return ctx
}

let n = 0
export function textMsg({ chat, id, fromMe = false, participant, participantAlt, remoteJidAlt, text, ts = 1765100000 + n++, pushName, quoted }) {
  return {
    key: { remoteJid: chat, id: id || `M${n}`, fromMe, participant, participantAlt, remoteJidAlt },
    messageTimestamp: ts,
    pushName,
    message: quoted
      ? { extendedTextMessage: { text, contextInfo: { stanzaId: quoted } } }
      : { conversation: text },
  }
}

export function seedHistory(gw) {
  gw.onHistory({
    syncType: 2,
    progress: 100,
    isLatest: true,
    lidPnMappings: [{ lid: ALICE_LID, pn: ALICE_PN }],
    contacts: [
      { id: ALICE_PN, name: 'Alice Example', lid: ALICE_LID },
      { id: BOB_LID, phoneNumber: BOB_PN, notify: 'Bob Sample' },
    ],
    chats: [
      { id: ALICE_LID, conversationTimestamp: 1765100100, unreadCount: 2 },
      { id: GROUP, name: 'Test Group One', conversationTimestamp: 1765100200 },
    ],
    messages: [
      textMsg({ chat: ALICE_LID, id: 'A1', text: 'hello from alice', ts: 1765100001, pushName: 'Alice Example', remoteJidAlt: ALICE_PN }),
      textMsg({ chat: ALICE_PN, id: 'A2', fromMe: true, text: 'hi alice, the invoice is attached', ts: 1765100002 }),
      textMsg({ chat: GROUP, id: 'G1', participant: BOB_LID, participantAlt: BOB_PN, text: 'group meeting at five', ts: 1765100003, pushName: 'Bob Sample' }),
      {
        key: { remoteJid: GROUP, id: 'G2', participant: ALICE_LID },
        messageTimestamp: 1765100004,
        pushName: 'Alice Example',
        message: { documentMessage: { fileName: 'price-list.pdf', mimetype: 'application/pdf', fileLength: 1234, caption: 'the price list' } },
      },
      { key: { remoteJid: 'status@broadcast', id: 'S1', participant: ALICE_PN }, messageTimestamp: 1765100005, message: { conversation: 'a status' } },
      { key: { remoteJid: GROUP, id: 'P1' }, messageTimestamp: 1765100006, message: { protocolMessage: { type: 0 } } },
    ],
  })
}

export async function withEnv(vars, fn) {
  const old = {}
  for (const [k, v] of Object.entries(vars)) { old[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try { return await fn() } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
}
