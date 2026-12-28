// The gateway core: one Baileys socket, the reconnect policy, history into SQLite, and the
// tools. Everything outside (socket factory, auth, clock) is injected so tests can mock it.
import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { SendGate, SendRefused, READ_ONLY_MESSAGE, digits } from './safety.js'
import { EXT_FOR_MIME } from './media.js'
import { LINK_NOTICE } from '../lib/notice.js'

export { LINK_NOTICE }

const MEDIA_TYPES = {
  imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', documentMessage: 'document',
  stickerMessage: 'sticker', ptvMessage: 'video',
}
const SKIP_TYPES = new Set(['protocolMessage', 'senderKeyDistributionMessage', 'reactionMessage', 'messageContextInfo',
  'pollUpdateMessage', 'keepInChatMessage', 'encReactionMessage'])

function toMs(ts) {
  if (ts == null) return 0
  const n = typeof ts === 'object' && typeof ts.toNumber === 'function' ? ts.toNumber() : Number(ts)
  return Number.isFinite(n) ? n * 1000 : 0
}

// Words that always mean the owner's own chat ("Message yourself"); "me" is also how messages
// from the owner are labelled.
const SELF_WORDS = new Set(['me', 'myself'])

// dailyCap 0 (the default) means no daily cap; dailyLimit says so in words, so 0 is never read
// as "none left". dailyCap stays a number for any script that reads it.
function capLabel(cap) { return Number(cap) > 0 ? Number(cap) : 'none' }

function iso(ms) { return ms ? new Date(ms).toISOString() : null }

export function textOf(content) {
  if (!content) return null
  if (content.conversation) return content.conversation
  if (content.extendedTextMessage?.text) return content.extendedTextMessage.text
  for (const k of ['imageMessage', 'videoMessage', 'documentMessage', 'ptvMessage']) {
    if (content[k]?.caption) return content[k].caption
  }
  if (content.documentWithCaptionMessage?.message) return textOf(content.documentWithCaptionMessage.message)
  if (content.contactMessage) return `[contact] ${content.contactMessage.displayName || ''}`.trim()
  if (content.locationMessage) return `[location] ${content.locationMessage.name || ''} ${content.locationMessage.degreesLatitude},${content.locationMessage.degreesLongitude}`.trim()
  if (content.pollCreationMessage || content.pollCreationMessageV3) {
    const p = content.pollCreationMessage || content.pollCreationMessageV3
    return `[poll] ${p.name || ''}: ${(p.options || []).map(o => o.optionName).join(' / ')}`
  }
  if (content.buttonsResponseMessage) return content.buttonsResponseMessage.selectedDisplayText || null
  if (content.listResponseMessage) return content.listResponseMessage.title || null
  return null
}

export class Gateway extends EventEmitter {
  constructor({ baileys, store, getConfig, freshConfig, paths, logger, qrcode, makeSocket, authFactory, media,
    timers = { setTimeout, clearTimeout }, random = Math.random, sleep, now = Date.now }) {
    super()
    this.b = baileys
    this.store = store
    this.getConfig = getConfig
    this.paths = paths
    this.logger = logger
    this.qrcode = qrcode
    this.makeSocket = makeSocket || (opts => baileys.makeWASocket(opts))
    this.authFactory = authFactory
    this.mediaPrep = media
    this.timers = timers
    this.random = random
    this.now = now
    this.gate = new SendGate({ getConfig, freshConfig, store, random, now, ...(sleep ? { sleep } : {}) })
    this.sock = null
    this.state = 'idle'
    this.attempt = 0
    this.reconnectTimer = null
    this.stopping = false
    this.qr = null
    this.pairingCode = null
    this.pairPhone = null
    this.lastDisconnect = null
    this.groupCache = new Map()
    this.reconnects = 0
    this.connectedAt = null
  }

  // ---------- connection ----------

  async isRegistered() {
    const auth = await this.getAuth()
    return !!auth.state?.creds?.registered
  }

  async getAuth() {
    if (!this.auth) this.auth = await this.authFactory()
    return this.auth
  }

  async start() {
    this.stopping = false
    if (await this.isRegistered()) await this.connect()
    else this.setState('unlinked')
  }

  setState(s) {
    if (this.state !== s) { this.state = s; this.emit('state', s) }
  }

  async connect({ pairPhone } = {}) {
    if (this.reconnectTimer) { this.timers.clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
    if (pairPhone !== undefined) this.pairPhone = pairPhone ? digits(pairPhone) : null
    this.pairingRequested = false
    const auth = await this.getAuth()
    const cfg = this.getConfig()
    const b = this.b
    const opts = {
      auth: auth.state,
      logger: this.logger,
      browser: b.Browsers ? b.Browsers.macOS('Desktop') : ['Mac OS', 'Desktop', '14.4.1'],
      syncFullHistory: !!cfg.history.syncFullHistory,
      shouldSyncHistoryMessage: () => true,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: true,
      getMessage: async key => this.getStoredMessage(key),
      cachedGroupMetadata: async jid => this.groupCache.get(jid),
    }
    if (this.waVersion) opts.version = this.waVersion
    this.setState('connecting')
    const sock = this.makeSocket(opts)
    this.sock = sock
    this.bind(sock, auth)
    return sock
  }

  bind(sock, auth) {
    const ev = sock.ev
    const mine = handler => (...args) => { if (this.sock === sock) return handler(...args) }
    ev.on('creds.update', mine(() => auth.saveCreds()))
    ev.on('connection.update', mine(u => this.onConnectionUpdate(sock, u).catch(e => this.logger.error({ err: e.message }, 'connection.update handler'))))
    ev.on('messaging-history.set', mine(h => this.onHistory(h)))
    ev.on('messages.upsert', mine(u => this.onMessages(u)))
    ev.on('chats.upsert', mine(cs => this.onChats(cs)))
    ev.on('chats.update', mine(cs => this.onChats(cs)))
    ev.on('contacts.upsert', mine(cs => this.onContacts(cs)))
    ev.on('contacts.update', mine(cs => this.onContacts(cs)))
    ev.on('groups.upsert', mine(gs => gs.forEach(g => this.saveGroup(g))))
    ev.on('groups.update', mine(gs => gs.forEach(g => g.id && this.refreshGroup(g.id).catch(() => {}))))
    ev.on('group-participants.update', mine(u => u.id && this.refreshGroup(u.id).catch(() => {})))
    ev.on('lid-mapping.update', mine(m => this.store.mapLid(m.lid, m.pn)))
  }

  async onConnectionUpdate(sock, u) {
    const { connection, lastDisconnect, qr } = u
    if (qr) {
      await this.saveQr(qr).catch(e => this.logger.warn({ err: e.message }, 'could not save QR'))
      if (this.sock !== sock) return
      this.qr = qr
      this.qrAt = this.now()
      this.setState('qr')
      if (this.pairPhone && !this.pairingRequested) {
        this.pairingRequested = true
        try {
          this.pairingCode = await sock.requestPairingCode(this.pairPhone)
          this.setState('pairing')
        } catch (e) { this.pairingError = e.message }
      }
      this.emit('qr', qr)
    }
    if (connection === 'open') {
      this.attempt = 0
      this.qr = null
      this.pairingCode = null
      this.pairPhone = null
      this.lastDisconnect = null
      this.connectedAt = this.now()
      this.setState('open')
      try { fs.rmSync(this.paths.qrPng, { force: true }) } catch {}
      this.refreshAllGroups().catch(e => this.logger.warn({ err: e.message }, 'group refresh failed'))
      this.emit('open')
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      this.lastDisconnect = { code, message: lastDisconnect?.error?.message, at: this.now() }
      if (this.sock === sock) this.sock = null
      await this.afterClose(code)
    }
  }

  // The reconnect policy. Returns the delay used, or false when it stops.
  async afterClose(code) {
    const R = this.b.DisconnectReason || {}
    const registered = !!this.auth?.state?.creds?.registered
    if (this.stopping) { this.setState('stopped'); return false }
    if (code === (R.loggedOut ?? 401)) {
      this.setState('logged_out')
      await this.clearAuth('logged-out')
      return false
    }
    if (code === (R.connectionReplaced ?? 440)) { this.setState('replaced'); return false }
    if (code === (R.forbidden ?? 403)) { this.setState('forbidden'); return false }
    if (code === (R.multideviceMismatch ?? 411)) { this.setState('mismatch'); return false }
    if (code === (R.restartRequired ?? 515)) { return this.scheduleReconnect(0) }
    if (!registered) {
      // The QR codes ran out (or pairing failed) before anyone linked: do not loop forever.
      this.qr = null
      this.pairingCode = null
      this.setState('unlinked')
      this.linkExpired = true
      return false
    }
    this.attempt += 1
    const delay = Math.min(60000, 1000 * 2 ** (this.attempt - 1)) + Math.round(this.random() * 1000)
    return this.scheduleReconnect(delay)
  }

  scheduleReconnect(delay) {
    this.setState('reconnecting')
    this.reconnects += 1
    this.nextReconnectAt = this.now() + delay
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null
      this.connect().catch(e => {
        this.logger.error({ err: e.message }, 'reconnect failed')
        this.afterClose(undefined)
      })
    }, delay)
    return delay
  }

  async clearAuth(reason) {
    try { this.auth?.close?.() } catch {}
    this.auth = null
    if (fs.existsSync(this.paths.auth)) {
      const dest = `${this.paths.auth}.${reason}-${new Date(this.now()).toISOString().replace(/[:.]/g, '-')}`
      // Set aside, never deleted: the session folder is renamed out of the way.
      try { fs.renameSync(this.paths.auth, dest) } catch (e) { this.logger.error({ err: e.message }, 'could not set the old session aside') }
    }
  }

  async saveQr(qr) {
    if (!this.qrcode) return
    await this.qrcode.toFile(this.paths.qrPng, qr, { width: 480, margin: 2 })
    try { fs.chmodSync(this.paths.qrPng, 0o600) } catch {}
    this.qrTerminal = await this.qrcode.toString(qr, { type: 'terminal', small: true })
  }

  // Close the gateway's own connection abruptly, as a network drop would (for testing the
  // reconnect). The machine's network is not touched.
  drop() {
    const sock = this.sock
    if (!sock) return { dropped: false, state: this.state }
    const raw = sock.ws?.socket
    if (raw && typeof raw.terminate === 'function') raw.terminate()
    else if (typeof sock.end === 'function') {
      const err = new Error('connection dropped on purpose (test)')
      err.output = { statusCode: this.b.DisconnectReason?.connectionLost ?? 408 }
      sock.end(err)
    }
    return { dropped: true, previousState: 'open' }
  }

  async stop() {
    this.stopping = true
    if (this.reconnectTimer) { this.timers.clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
    const s = this.sock
    this.sock = null
    try { s?.end?.(undefined) } catch {}
    try { this.auth?.close?.() } catch {}
    this.setState('stopped')
  }

  async unlink() {
    if (this.sock?.logout) { try { await this.sock.logout() } catch {} }
    await this.stop()
    await this.clearAuth('unlinked')
    this.stopping = false
    this.setState('unlinked')
    return { unlinked: true }
  }

  // ---------- incoming data ----------

  normalize(msg, source) {
    const b = this.b
    const key = msg.key || {}
    if (!key.remoteJid || !key.id) return null
    if (key.remoteJid === 'status@broadcast') return null
    const chat = b.jidNormalizedUser(key.remoteJid)
    if (key.remoteJidAlt) this.mapPair(chat, b.jidNormalizedUser(key.remoteJidAlt))
    if (key.participant && key.participantAlt) this.mapPair(b.jidNormalizedUser(key.participant), b.jidNormalizedUser(key.participantAlt))
    const content = b.normalizeMessageContent(msg.message)
    const type = content ? b.getContentType(content) : null
    if (!type || SKIP_TYPES.has(type)) return null
    const inner = content[type] || {}
    const media = MEDIA_TYPES[type]
    const me = this.sock?.user?.id ? b.jidNormalizedUser(this.sock.user.id) : null
    const sender = key.fromMe ? me : b.jidNormalizedUser(key.participant || key.remoteJid)
    const ctx = inner.contextInfo || content.extendedTextMessage?.contextInfo
    return {
      chat_jid: chat, id: key.id, from_me: !!key.fromMe, sender_jid: sender,
      sender_name: key.fromMe ? null : (msg.pushName || null), ts: toMs(msg.messageTimestamp), type,
      text: textOf(content),
      media_type: media || null, media_mime: media ? inner.mimetype || null : null,
      media_name: media ? inner.fileName || null : null,
      media_size: media && inner.fileLength != null ? Number(inner.fileLength) : null,
      quoted_id: ctx?.stanzaId || null, source,
      raw: JSON.stringify(msg, b.BufferJSON.replacer),
    }
  }

  mapPair(a, b) {
    if (!a || !b) return
    if (a.endsWith('@lid') && b.endsWith('@s.whatsapp.net')) this.store.mapLid(a, b)
    else if (b.endsWith('@lid') && a.endsWith('@s.whatsapp.net')) this.store.mapLid(b, a)
  }

  saveMessages(msgs, source) {
    const saved = []
    this.store.tx(() => {
      for (const m of msgs) {
        const row = this.normalize(m, source)
        if (!row) continue
        this.store.upsertMessage(row)
        if (row.sender_jid && row.sender_name && !row.from_me) this.store.upsertContact({ jid: row.sender_jid, notify: row.sender_name })
        saved.push({ row, msg: m })
      }
    })
    return saved
  }

  onMessages({ messages, type }) {
    const saved = this.saveMessages(messages || [], type === 'notify' ? 'live' : type || 'live')
    const cfg = this.getConfig().media
    if (cfg.autoDownload && type === 'notify') {
      for (const { row, msg } of saved) {
        if (!row.media_type || row.from_me) continue
        if (row.media_size && row.media_size > cfg.maxAutoDownloadMB * 1024 * 1024) continue
        this.downloadMsg(row, msg).catch(e => this.logger.warn({ err: e.message, id: row.id }, 'auto download failed'))
      }
    }
    if (saved.length) this.emit('messages', saved.map(s => s.row))
  }

  onHistory({ chats = [], contacts = [], messages = [], lidPnMappings = [], isLatest, progress, syncType }) {
    this.store.tx(() => {
      for (const m of lidPnMappings || []) this.store.mapLid(m.lid, m.pn)
      this.onContacts(contacts)
      this.onChats(chats)
    })
    const saved = this.saveMessages(messages, `history:${syncType ?? 'unknown'}`)
    const prev = this.store.meta('history') || { batches: 0, messages: 0 }
    this.store.meta('history', {
      batches: prev.batches + 1, messages: prev.messages + saved.length, lastSyncType: syncType ?? null,
      progress: progress ?? null, isLatest: isLatest ?? null, at: this.now(),
    })
    this.emit('history', { syncType, count: saved.length, chats: new Set(saved.map(s => s.row.chat_jid)) })
  }

  onChats(chats) {
    for (const c of chats || []) {
      if (!c.id || c.id === 'status@broadcast') continue
      const jid = this.b.jidNormalizedUser(c.id)
      if (c.pnJid) this.mapPair(jid, this.b.jidNormalizedUser(c.pnJid))
      if (c.lidJid) this.mapPair(jid, this.b.jidNormalizedUser(c.lidJid))
      this.store.upsertChat({
        jid, name: c.name || c.subject || null, is_group: jid.endsWith('@g.us'),
        last_ts: toMs(c.conversationTimestamp || c.lastMessageRecvTimestamp),
        unread: c.unreadCount ?? null, archived: c.archived ?? null,
      })
    }
  }

  onContacts(contacts) {
    for (const c of contacts || []) {
      if (!c.id) continue
      const jid = this.b.jidNormalizedUser(c.id)
      let phone = c.phoneNumber ? this.b.jidNormalizedUser(c.phoneNumber) : (jid.endsWith('@s.whatsapp.net') ? jid : null)
      const lid = c.lid ? this.b.jidNormalizedUser(c.lid) : (jid.endsWith('@lid') ? jid : null)
      if (lid && phone) this.store.mapLid(lid, phone)
      this.store.upsertContact({
        jid, name: c.name || null, notify: c.notify || null, verified_name: c.verifiedName || null,
        phone: phone ? phone.split('@')[0] : null, lid,
      })
    }
  }

  saveGroup(g) {
    if (!g?.id) return
    this.groupCache.set(g.id, g)
    const participants = (g.participants || []).map(p => ({
      id: p.id, phone: p.phoneNumber || (p.id?.endsWith('@s.whatsapp.net') ? p.id : null), lid: p.lid || (p.id?.endsWith('@lid') ? p.id : null),
      admin: p.admin || null,
    }))
    for (const p of participants) if (p.lid && p.phone) this.store.mapLid(p.lid, p.phone)
    this.store.upsertGroup({
      jid: g.id, subject: g.subject, descr: g.desc, owner: g.ownerPn || g.owner, creation: g.creation,
      size: g.size || participants.length, addressing_mode: g.addressingMode, announce: g.announce, participants,
    })
    this.store.upsertChat({ jid: g.id, name: g.subject, is_group: true })
  }

  async refreshGroup(jid) {
    if (!this.sock) throw new Error('Not connected')
    const g = await this.sock.groupMetadata(jid)
    this.saveGroup(g)
    return g
  }

  async refreshAllGroups() {
    if (!this.sock?.groupFetchAllParticipating) return 0
    const all = await this.sock.groupFetchAllParticipating()
    const list = Object.values(all || {})
    this.store.tx(() => list.forEach(g => this.saveGroup(g)))
    return list.length
  }

  getStoredMessage(key) {
    const row = this.store.rawMessage(this.store.aliases(this.b.jidNormalizedUser(key.remoteJid)), key.id)
    if (!row?.raw) return undefined
    return JSON.parse(row.raw, this.b.BufferJSON.reviver).message || undefined
  }

  // ---------- helpers ----------

  requireOpen() {
    if (this.state !== 'open' || !this.sock) {
      const hint = ['unlinked', 'logged_out'].includes(this.state)
        ? 'WhatsApp is not linked yet: run the link tool (or "wa-gateway link" in a terminal).'
        : `WhatsApp is not connected right now (state: ${this.state}). Try again in a moment.`
      throw new Error(hint)
    }
  }

  // A chat from a group/chat id, a phone number, or a name.
  resolveChat(input) {
    const s = String(input || '').trim()
    if (!s) throw new Error('Say which chat: a phone number with country code, a group or chat name, or an id.')
    // "me" (the label the gateway gives the owner) is the owner's own chat and nothing else: never a
    // contact whose name only contains those letters. Refused when the own identity is not known.
    if (SELF_WORDS.has(s.toLowerCase())) {
      const [own] = this.selfIds()
      if (!own) throw new Error('The owner\'s own chat is not known yet: WhatsApp is not connected. Check whatsapp_status, then try again.')
      return this.describe(own)
    }
    if (s.includes('@')) {
      const jid = this.b.jidNormalizedUser(s)
      return this.describe(jid)
    }
    const d = digits(s)
    if (d.length >= 7 && /^[+\d\s().-]+$/.test(s)) return this.describe(`${d}@s.whatsapp.net`)
    const all = this.store.listChats({ query: s, limit: 50 })
    const exact = all.filter(c => (c.name || '').toLowerCase() === s.toLowerCase())
    // One person may be stored twice (their phone id and their @lid id): that is one chat, not two.
    const pick = this.oneEach(exact.length ? exact : all)
    if (pick.length === 1) return this.describe(pick[0].jid)
    if (!pick.length) throw new Error(`No chat or group matches "${s}". Use list_chats to find it, or give the phone number with country code.`)
    throw new Error(`"${s}" matches ${pick.length} chats: ${pick.slice(0, 6).map(c => `${c.name || '?'} (${c.jid})`).join('; ')}. Say which one by id.`)
  }

  // Chats newest first, with a second id of the same person (phone id or @lid) left out.
  oneEach(chats) {
    const out = []
    for (const c of chats) if (!out.some(u => this.store.aliases(u.jid).includes(c.jid) || this.store.aliases(c.jid).includes(u.jid))) out.push(c)
    return out
  }

  describe(jid) {
    const isGroup = jid.endsWith('@g.us')
    const g = isGroup ? this.store.group(jid) : null
    const self = !isGroup && this.selfIds().includes(jid)
    // The owner's own chat may be stored under their phone id or their lid: read both.
    const aliases = self ? [...new Set([jid, ...this.selfIds(), ...this.store.aliases(jid)])] : this.store.aliases(jid)
    return { jid, aliases, isGroup, self, name: g?.subject || this.store.contactName(jid) || null }
  }

  // The linked account's own ids (phone id and lid), as WhatsApp reported them for this session.
  // Empty when not known: then no chat is treated as the owner's own.
  selfIds() {
    const u = this.sock?.user
    if (!u) return []
    const out = []
    for (const id of [u.id, u.lid]) {
      if (typeof id !== 'string' || !/@(s\.whatsapp\.net|lid)$/.test(id)) continue
      const n = this.b.jidNormalizedUser(id)
      if (n && /^\d+@(s\.whatsapp\.net|lid)$/.test(n)) out.push(n)
    }
    return out
  }

  // True only for the owner's own chat ("Message yourself"), matched exactly against the linked
  // account. A chat that only looks like it (same digits elsewhere, a stored alias) is not.
  isSelfChat(t) {
    return !!t && !t.isGroup && this.selfIds().includes(t.jid)
  }

  who(jid, fromMe) {
    if (fromMe) return 'me'
    if (!jid) return null
    const name = this.store.contactName(jid)
    const pn = jid.endsWith('@lid') ? this.store.pnForLid(jid) : jid
    const num = pn && pn.endsWith('@s.whatsapp.net') ? `+${pn.split('@')[0]}` : null
    return [name, num].filter(Boolean).join(' ') || jid
  }

  formatMessage(r, sentByGateway) {
    const out = { id: r.id, time: iso(r.ts), from: this.who(r.sender_jid, r.from_me), text: r.text ?? null, type: r.type }
    // Sent through this gateway, so by an agent: never answer it as if the owner wrote it.
    if (r.from_me && sentByGateway?.has(r.id)) out.sentByAgent = true
    if (r.chat_jid) out.chat = r.chat_jid
    if (r.media_type) out.media = { type: r.media_type, mime: r.media_mime || undefined, name: r.media_name || undefined, size: r.media_size || undefined, downloaded: r.media_path || null }
    if (r.quoted_id) out.reply_to = r.quoted_id
    if (r.forwarded) out.forwarded = true
    return out
  }

  // ---------- tools ----------

  async status() {
    const linked = await this.isRegistered().catch(() => false)
    const cfg = this.getConfig()
    return {
      version: this.version || null,
      state: this.state,
      linked,
      me: this.sock?.user ? { id: this.sock.user.id, name: this.sock.user.name || null } : null,
      connectedSince: iso(this.connectedAt),
      reconnects: this.reconnects,
      lastDisconnect: this.lastDisconnect,
      nextReconnectAt: this.state === 'reconnecting' ? iso(this.nextReconnectAt) : null,
      linkExpired: !!this.linkExpired && this.state === 'unlinked',
      store: this.store.counts(),
      history: this.store.meta('history') || null,
      sending: {
        enabled: !!cfg.sending.enabled, dailyCap: Number(cfg.sending.dailyCap) || 0, dailyLimit: capLabel(cfg.sending.dailyCap),
        sentToday: this.store.sendsToday(this.now()),
        selfChat: this.selfIds(),
        allowedChats: cfg.sending.allowedChats.length ? cfg.sending.allowedChats.length : 'any',
      },
      folder: this.paths.home,
    }
  }

  async link({ phone, waitMs = 20000 } = {}) {
    if (this.state === 'open') return { alreadyLinked: true, me: this.sock?.user?.id || null }
    if (['logged_out', 'unlinked', 'stopped', 'replaced', 'forbidden', 'mismatch', 'idle'].includes(this.state) || !this.sock) {
      this.linkExpired = false
      this.stopping = false
      this.qr = null
      this.pairingCode = null
      await this.connect({ pairPhone: phone || null })
    } else if (phone && !this.pairingCode) {
      this.pairPhone = digits(phone)
      if (this.qr && this.sock) {
        this.pairingRequested = true
        this.pairingCode = await this.sock.requestPairingCode(this.pairPhone)
      }
    }
    const deadline = this.now() + waitMs
    while (this.now() < deadline && this.state !== 'open') {
      if (phone ? this.pairingCode || this.pairingError : this.qr) break
      if (['unlinked', 'logged_out', 'forbidden'].includes(this.state)) break
      await new Promise(r => setTimeout(r, 200))
    }
    if (this.state === 'open') return { alreadyLinked: true, me: this.sock?.user?.id || null }
    return {
      notice: LINK_NOTICE,
      state: this.state,
      qrPng: this.qr ? this.paths.qrPng : null,
      qrTerminal: this.qr ? this.qrTerminal || null : null,
      pairingCode: this.pairingCode || null,
      pairingError: this.pairingError || null,
      how: phone
        ? 'On the phone: WhatsApp > Settings > Linked devices > Link a device > Link with phone number instead, then type the code.'
        : 'On the phone: WhatsApp > Settings > Linked devices > Link a device, then scan the QR. It changes about every 20 seconds; ask again for a fresh one.',
    }
  }

  listChats({ query = '', kind = 'all', limit = 50 } = {}) {
    return this.store.listChats({ query, kind, limit: Math.min(500, limit) }).map(c => ({
      id: c.jid, name: c.name || (c.phone ? `+${c.phone}` : null), type: c.is_group ? 'group' : 'chat',
      lastMessage: iso(c.last_ts), unread: c.unread || 0, archived: !!c.archived,
    }))
  }

  async listGroups({ query = '', limit = 100, refresh = false } = {}) {
    if (refresh) { this.requireOpen(); await this.refreshAllGroups() }
    return this.store.listGroups({ query, limit }).map(g => ({
      id: g.jid, name: g.subject, members: g.size, adminsOnlyPost: !!g.announce, lastMessage: iso(g.last_ts),
    }))
  }

  async groupInfo({ group, refresh = false }) {
    const t = this.resolveChat(group)
    if (!t.isGroup) throw new Error(`${t.name || t.jid} is not a group.`)
    let g = this.store.group(t.jid)
    if ((refresh || !g) && this.state === 'open') { await this.refreshGroup(t.jid); g = this.store.group(t.jid) }
    if (!g) throw new Error('No details stored for this group yet, and WhatsApp is not connected to fetch them.')
    return {
      id: g.jid, name: g.subject, description: g.descr || null, owner: g.owner ? this.who(g.owner) : null,
      created: g.creation ? iso(g.creation * 1000) : null, adminsOnlyPost: !!g.announce, addressing: g.addressing_mode || null,
      memberCount: g.participants.length,
      members: g.participants.map(p => ({
        id: p.id, phone: p.phone ? `+${p.phone.split('@')[0]}` : null,
        name: this.store.contactName(p.id) || (p.phone ? this.store.contactName(p.phone) : null), admin: p.admin || null,
      })),
    }
  }

  readMessages({ chat, limit = 30, before }) {
    const t = this.resolveChat(chat)
    const rows = this.store.messages(t.aliases, { limit: Math.min(500, limit), before: before ? Date.parse(before) || Number(before) : 0 })
    // The person's phone number (their chat may be kept under an @lid id), so a read-back can show it.
    const phone = t.isGroup ? null : (t.aliases || []).find(a => /^\d+@s\.whatsapp\.net$/.test(a))?.split('@')[0]
    const mine = this.store.sentByGateway(rows.filter(r => r.from_me).map(r => r.id))
    return {
      chat: { id: t.jid, name: t.name, type: t.isGroup ? 'group' : 'chat', ...(t.self ? { selfChat: true } : {}), ...(phone ? { phone } : {}) },
      count: rows.length, stored: this.store.countIn(t.aliases), messages: rows.map(r => this.formatMessage(r, mine)),
    }
  }

  searchMessages({ query, chat, limit = 30 }) {
    const t = chat ? this.resolveChat(chat) : null
    const rows = this.store.search(query, { chatJids: t?.aliases || null, limit: Math.min(500, limit) })
    const mine = this.store.sentByGateway(rows.filter(r => r.from_me).map(r => r.id))
    return { query, count: rows.length, messages: rows.map(r => ({ ...this.formatMessage(r, mine), chatName: this.describe(r.chat_jid).name })) }
  }

  // Ask the phone for older messages of one chat. They arrive as an on-demand history batch.
  async fetchOlderMessages({ chat, count = 50, waitSeconds = 20 }) {
    this.requireOpen()
    const t = this.resolveChat(chat)
    const oldest = this.store.oldest(t.aliases)
    if (!oldest) throw new Error('No stored message in this chat to fetch older ones from. WhatsApp needs one message as the starting point.')
    const before = this.store.countIn(t.aliases)
    const got = new Promise(resolve => {
      const timer = setTimeout(() => { this.off('history', on); resolve(false) }, waitSeconds * 1000)
      const on = h => { if (t.aliases.some(a => h.chats.has(a))) { clearTimeout(timer); this.off('history', on); resolve(true) } }
      this.on('history', on)
    })
    const key = { remoteJid: oldest.chat_jid, id: oldest.id, fromMe: !!oldest.from_me }
    await this.sock.fetchMessageHistory(Math.min(50, Math.max(1, count)), key, Math.floor(oldest.ts / 1000))
    const arrived = await got
    const after = this.store.countIn(t.aliases)
    return {
      chat: t.jid, requested: Math.min(50, count), added: after - before, arrived,
      note: arrived ? null : 'Nothing came back in time. The phone must be online with WhatsApp open recently; older messages may also not exist on the phone.',
    }
  }

  // Resolve mentions (phone numbers or ids) to the ids WhatsApp expects in this chat, and
  // make sure the text holds "@<number>" for each, so the phone shows a name.
  resolveMentions(target, mentions = [], text = '') {
    const jids = []
    let out = text
    const g = target.isGroup ? this.store.group(target.jid) : null
    for (const m of mentions) {
      const s = String(m).trim()
      let jid = s.includes('@') ? this.b.jidNormalizedUser(s) : `${digits(s)}@s.whatsapp.net`
      const pnDigits = jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : null
      if (g) {
        const p = g.participants.find(x => x.id === jid || x.phone === jid || x.lid === jid)
        if (p) jid = g.addressing_mode === 'lid' && p.lid ? p.lid : p.id
      }
      const user = jid.split('@')[0]
      if (!out.includes(`@${user}`)) {
        if (pnDigits && out.includes(`@${pnDigits}`)) out = out.replace(`@${pnDigits}`, `@${user}`)
        else if (out.includes(`@+${pnDigits}`)) out = out.replace(`@+${pnDigits}`, `@${user}`)
        else out = `${out} @${user}`.trim()
      }
      jids.push(jid)
    }
    return { jids, text: out }
  }

  quotedFor(target, replyTo) {
    if (!replyTo) return undefined
    const row = this.store.rawMessage(target.aliases, replyTo)
    if (!row?.raw) throw new Error(`No stored message ${replyTo} in this chat to reply to. Use read_messages to get the id.`)
    return JSON.parse(row.raw, this.b.BufferJSON.reviver)
  }

  refuseIfReadOnly() {
    if (!this.getConfig().sending.enabled) throw new SendRefused('read_only', READ_ONLY_MESSAGE)
  }

  async sendTarget(chat) {
    const t = this.resolveChat(chat)
    const self = this.isSelfChat(t)
    this.gate.check(t.aliases, { self })
    this.requireOpen()
    if (self) return { ...t, self }
    if (!t.isGroup && t.jid.endsWith('@s.whatsapp.net') && !this.store.countIn(t.aliases) && this.sock.onWhatsApp) {
      const [r] = (await this.sock.onWhatsApp(t.jid.split('@')[0])) || []
      if (!r?.exists) throw new Error(`+${t.jid.split('@')[0]} is not on WhatsApp.`)
    }
    return { ...t, self }
  }

  storeSent(msg) {
    if (msg?.key) this.saveMessages([msg], 'sent')
  }

  async sendText({ chat, text, reply_to, mentions = [], link_preview = true }) {
    this.refuseIfReadOnly()
    if (!text || !String(text).trim()) throw new Error('Nothing to send: text is empty.')
    const t = await this.sendTarget(chat)
    const quoted = this.quotedFor(t, reply_to)
    const m = this.resolveMentions(t, mentions, String(text))
    const content = { text: m.text }
    if (m.jids.length) content.mentions = m.jids
    if (link_preview === false) content.linkPreview = null
    const { result, waitedMs } = await this.gate.run({
      jidAliases: t.aliases, kind: 'text', textLength: m.text.length, self: t.self,
      presence: st => this.sock.sendPresenceUpdate(st, t.jid),
      send: () => this.sock.sendMessage(t.jid, content, quoted ? { quoted } : {}),
    })
    this.storeSent(result)
    return { sent: true, id: result?.key?.id || null, chat: t.jid, chatName: t.name, selfChat: t.self, waitedMs, sentToday: this.store.sendsToday(this.now()), dailyCap: Number(this.getConfig().sending.dailyCap) || 0, dailyLimit: capLabel(this.getConfig().sending.dailyCap) }
  }

  async sendFile({ chat, path: file, caption, as = 'auto', file_name, reply_to, mentions = [] }) {
    this.refuseIfReadOnly()
    if (!file) throw new Error('Give the path of the file to send.')
    const abs = path.resolve(file)
    const t = await this.sendTarget(chat)
    const quoted = this.quotedFor(t, reply_to)
    const prep = await this.mediaPrep.prepare(abs, { as, caption, fileName: file_name })
    try {
      if (mentions.length && 'caption' in prep.content) {
        const m = this.resolveMentions(t, mentions, prep.content.caption || '')
        prep.content.caption = m.text
        prep.content.mentions = m.jids
      }
      const { result, waitedMs } = await this.gate.run({
        jidAliases: t.aliases, kind: prep.kind, textLength: 40, self: t.self,
        typingState: prep.kind === 'voice' ? 'recording' : 'composing',
        presence: st => this.sock.sendPresenceUpdate(st, t.jid),
        send: () => this.sock.sendMessage(t.jid, prep.content, quoted ? { quoted } : {}),
      })
      this.storeSent(result)
      return { sent: true, id: result?.key?.id || null, chat: t.jid, chatName: t.name, selfChat: t.self, kind: prep.kind, warnings: prep.warnings, waitedMs, sentToday: this.store.sendsToday(this.now()) }
    } finally {
      for (const p of prep.cleanup) fs.rmSync(p, { force: true })
    }
  }

  mediaFolder() {
    return this.getConfig().media.folder || this.paths.media
  }

  async downloadMsg(row, msg) {
    const folder = path.join(this.mediaFolder(), row.chat_jid.replace(/[^\w.-]/g, '_'))
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
    const buf = await this.b.downloadMediaMessage(msg, 'buffer', {}, {
      logger: this.logger, reuploadRequest: this.sock?.updateMediaMessage,
    })
    const ext = (row.media_name && path.extname(row.media_name)) || EXT_FOR_MIME[(row.media_mime || '').split(';')[0].trim()] || '.bin'
    const day = row.ts ? new Date(row.ts).toISOString().slice(0, 10) : 'undated'
    const base = row.media_name ? path.basename(row.media_name, path.extname(row.media_name)).replace(/[^\w.-]+/g, '_').slice(0, 60) + '_' : ''
    const out = path.join(folder, `${day}_${base}${row.id}${ext}`)
    fs.writeFileSync(out, buf, { mode: 0o600 })
    this.store.setMediaPath(row.chat_jid, row.id, out)
    return out
  }

  async downloadMedia({ chat, message_id }) {
    const t = this.resolveChat(chat)
    const row = this.store.rawMessage(t.aliases, message_id)
    if (!row) throw new Error(`No stored message ${message_id} in this chat.`)
    if (!row.media_type) throw new Error('That message has no photo, video, audio or document.')
    if (row.media_path && fs.existsSync(row.media_path)) return { path: row.media_path, alreadyDownloaded: true }
    const msg = JSON.parse(row.raw, this.b.BufferJSON.reviver)
    if (!this.sock && this.state !== 'open') this.requireOpen()
    const out = await this.downloadMsg(row, msg)
    return { path: out, type: row.media_type, mime: row.media_mime, size: fs.statSync(out).size }
  }
}
