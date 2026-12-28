// A linked WhatsApp for the rehearsal, run as a real background service: the real gateway code
// and its real HTTP API (src/api.js) on a fake WhatsApp socket (test/helpers.js), written into
// service.json the way the real service is, so wa-assistant and the old agent talk to it as they
// would on a student's computer. Nothing reaches WhatsApp.
// A second small server (fixed port) lets the rehearsal play the owner's phone, take the internet
// away, and serves three fake Google Sheets with nearly the same names.
// Usage: node fake-service.mjs <gateway home> <control port> <app folder for service.json>
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { makeGateway, makeConfig, FakeSocket, silent, ME } from '../helpers.js'
import { createApi } from '../../src/api.js'
import { writePrivateFile } from '../../lib/paths.js'

const [home, controlPort, app] = process.argv.slice(2)
if (!home || !controlPort || !app) { console.error('Usage: node fake-service.mjs <gateway home> <control port> <app folder>'); process.exit(2) }

// Every message the computer sends, with the moment it left (ms).
const sent = []
const original = FakeSocket.prototype.sendMessage
FakeSocket.prototype.sendMessage = async function (jid, content, options) {
  const msg = await original.call(this, jid, content, options)
  const kind = content.text != null ? 'text' : content.audio ? (content.ptt ? 'voice' : 'audio') : content.image ? 'image' : content.document ? 'document' : 'other'
  const entry = { t: Date.now(), jid, self: jid === ME, id: msg.key.id, kind, text: content.text ?? content.caption ?? null }
  sent.push(entry)
  // The log keeps each send too, so a send is not lost from view when this service restarts.
  console.log(`sent ${new Date(entry.t).toISOString()} ${entry.self ? 'owner' : 'other'} ${kind}: ${(entry.text || '').slice(0, 60)}`)
  return msg
}

const files = new Map() // message id -> file the "phone" sent
let online = true
const ctx = makeGateway({
  config: makeConfig({ sending: { enabled: true } }),
  home,
  timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: t => clearTimeout(t) },
  download: async msg => {
    const f = files.get(msg.key.id)
    if (!f) throw new Error(`no file for ${msg.key.id}`)
    return fs.readFileSync(f)
  },
})
// A socket made while the internet is away stays "connecting" until it is back.
// Each fake socket is opened once at most; after a drop the gateway makes a new one.
const used = new WeakSet()
const openLatest = () => { const s = ctx.sock(); if (s && online && !used.has(s)) { used.add(s); s.open() } }
await ctx.gw.start()
openLatest()
const watcher = setInterval(() => { if (online && ctx.gw.state !== 'open' && ctx.gw.state !== 'stopped') openLatest() }, 300)

const token = randomBytes(24).toString('hex')
const api = createApi(ctx.gw, { token, logger: silent, onShutdown: () => quit() })
await new Promise(r => api.listen(0, '127.0.0.1', r))
const servicePath = path.join(home, 'service.json')
// The version of the app it stands in for, as the real service writes it (the updater checks it).
const appVersion = (() => { try { return JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).version } catch { return 'rehearsal' } })()
writePrivateFile(servicePath, JSON.stringify({ pid: process.pid, port: api.address().port, token, version: appVersion, app, startedAt: new Date().toISOString() }, null, 2))

// ---- three fake Google Sheets (Apps Script web apps), two with nearly the same name ----
const HEAD = ['Date', 'Supplier', 'Item', 'Qty', 'Amount']
const SHEETS = {
  STOCK2026AAAAAAAAAAAAAAAA: { name: 'Stock 2026', tabs: [{ name: 'Purchases', headers: HEAD }, { name: 'Sales', headers: HEAD }] },
  STOCK2025AAAAAAAAAAAAAAAA: { name: 'Stock 2025 (old)', tabs: [{ name: 'Purchases', headers: HEAD }] },
  STOCK2026BBBBBBBBBBBBBBBB: { name: 'Stock 2026 copy', tabs: [{ name: 'Purchases', headers: HEAD }] },
}
const rows = Object.fromEntries(Object.keys(SHEETS).map(id => [id, []]))
function sheetCall(id, body) {
  const s = SHEETS[id]
  if (!s) return { ok: false, error: 'no such script' }
  if (body.op === 'info') return { ok: true, name: s.name, id, url: `https://docs.google.com/spreadsheets/d/${id}/edit`, tabs: s.tabs }
  if (body.op === 'append') {
    const tab = s.tabs.find(t => t.name === body.tab)
    if (!tab) return { ok: false, error: `no tab ${body.tab}` }
    rows[id].push({ tab: body.tab, values: body.values })
    return { ok: true, sheet: s.name, row: rows[id].length + 1, readBack: body.values }
  }
  return { ok: false, error: 'unknown op' }
}

// ---- the owner's phone ----
function say({ id, text, photo, voice, seconds = 4, forwarded = false }) {
  let message
  if (photo) {
    files.set(id, photo)
    message = { imageMessage: { mimetype: 'image/jpeg', caption: text || undefined, fileLength: fs.statSync(photo).size } }
  } else if (voice) {
    files.set(id, voice)
    message = { audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds, fileLength: fs.statSync(voice).size } }
  } else {
    message = forwarded ? { extendedTextMessage: { text, contextInfo: { isForwarded: true, forwardingScore: 1 } } } : { conversation: text }
  }
  const t = Date.now()
  ctx.gw.onMessages({ type: 'notify', messages: [{ key: { remoteJid: ME, fromMe: true, id }, messageTimestamp: Math.floor(t / 1000), message }] })
  return { id, t }
}

function setOnline(on) {
  online = on
  if (!on) { const s = ctx.sock(); if (s && ctx.gw.state === 'open') s.close(408) }
  else openLatest()
  return { online, state: ctx.gw.state }
}

let control
function quit() {
  clearInterval(watcher)
  try { const cur = JSON.parse(fs.readFileSync(servicePath, 'utf8')); if (cur.pid === process.pid) fs.rmSync(servicePath, { force: true }) } catch {}
  ctx.gw.stop().catch(() => {}).finally(() => { api.close(); control?.close(); setTimeout(() => process.exit(0), 100) })
}

const readBody = req => new Promise((resolve, reject) => {
  let s = ''
  req.on('data', c => { s += c })
  req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}) } catch (e) { reject(e) } })
})

control = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  let out
  try {
    const body = req.method === 'POST' ? await readBody(req) : {}
    const script = url.pathname.match(/^\/macros\/s\/([A-Za-z0-9_-]+)\/exec$/)
    if (script) out = sheetCall(script[1], body)
    else if (url.pathname === '/say') out = say(body)
    else if (url.pathname === '/sent') out = sent.filter(s => s.t >= Number(url.searchParams.get('since') || 0))
    else if (url.pathname === '/net') out = setOnline(!!body.online)
    else if (url.pathname === '/state') out = { state: ctx.gw.state, online, pid: process.pid, sockets: ctx.sockets.length }
    else if (url.pathname === '/rows') out = Object.fromEntries(Object.entries(rows).map(([id, r]) => [SHEETS[id].name, r]))
    else if (url.pathname === '/quit') { out = { bye: true }; setTimeout(quit, 50) }
    else { res.writeHead(404); return res.end('{}') }
  } catch (e) { res.writeHead(500); return res.end(JSON.stringify({ ok: false, error: e.message })) }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(out))
})
control.listen(Number(controlPort), '127.0.0.1', () => console.log(`fake WhatsApp up: pid ${process.pid}, control ${controlPort}`))
process.on('SIGTERM', quit)
process.on('SIGINT', quit)
