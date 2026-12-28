// Local SQLite store: every chat, contact, group and message the linked device sees.
import fs from 'node:fs'
import Database from 'better-sqlite3'
import { SELF_KIND } from './safety.js'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chats (
  jid TEXT PRIMARY KEY, name TEXT, is_group INTEGER NOT NULL DEFAULT 0,
  last_ts INTEGER NOT NULL DEFAULT 0, unread INTEGER, archived INTEGER
);
CREATE TABLE IF NOT EXISTS contacts (
  jid TEXT PRIMARY KEY, name TEXT, notify TEXT, verified_name TEXT, phone TEXT, lid TEXT
);
CREATE TABLE IF NOT EXISTS groups (
  jid TEXT PRIMARY KEY, subject TEXT, descr TEXT, owner TEXT, creation INTEGER,
  size INTEGER, addressing_mode TEXT, announce INTEGER, participants TEXT, updated INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  chat_jid TEXT NOT NULL, id TEXT NOT NULL, from_me INTEGER NOT NULL DEFAULT 0,
  sender_jid TEXT, sender_name TEXT, ts INTEGER NOT NULL DEFAULT 0, type TEXT, text TEXT,
  media_type TEXT, media_mime TEXT, media_name TEXT, media_size INTEGER, media_path TEXT,
  quoted_id TEXT, source TEXT, raw TEXT,
  PRIMARY KEY (chat_jid, id)
);
CREATE INDEX IF NOT EXISTS messages_chat_ts ON messages (chat_jid, ts);
CREATE INDEX IF NOT EXISTS messages_ts ON messages (ts);
CREATE TABLE IF NOT EXISTS lid_map (lid TEXT PRIMARY KEY, pn TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS lid_map_pn ON lid_map (pn);
CREATE TABLE IF NOT EXISTS sends (
  n INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, day TEXT NOT NULL, chat_jid TEXT, kind TEXT, id TEXT
);
CREATE INDEX IF NOT EXISTS sends_day ON sends (day);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`

export function localDay(ts = Date.now()) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export class Store {
  constructor(file) {
    const fresh = file !== ':memory:' && !fs.existsSync(file)
    this.db = new Database(file)
    if (file !== ':memory:') { try { fs.chmodSync(file, 0o600) } catch {} }
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('busy_timeout = 5000')
    this.db.exec(SCHEMA)
    this.fresh = fresh
    this._prepare()
  }

  _prepare() {
    const d = this.db
    this.q = {
      upsertChat: d.prepare(`INSERT INTO chats (jid, name, is_group, last_ts, unread, archived)
        VALUES (@jid, @name, @is_group, @last_ts, @unread, @archived)
        ON CONFLICT(jid) DO UPDATE SET
          name = COALESCE(excluded.name, chats.name),
          last_ts = MAX(chats.last_ts, excluded.last_ts),
          unread = COALESCE(excluded.unread, chats.unread),
          archived = COALESCE(excluded.archived, chats.archived)`),
      upsertContact: d.prepare(`INSERT INTO contacts (jid, name, notify, verified_name, phone, lid)
        VALUES (@jid, @name, @notify, @verified_name, @phone, @lid)
        ON CONFLICT(jid) DO UPDATE SET
          name = COALESCE(excluded.name, contacts.name),
          notify = COALESCE(excluded.notify, contacts.notify),
          verified_name = COALESCE(excluded.verified_name, contacts.verified_name),
          phone = COALESCE(excluded.phone, contacts.phone),
          lid = COALESCE(excluded.lid, contacts.lid)`),
      upsertGroup: d.prepare(`INSERT INTO groups (jid, subject, descr, owner, creation, size, addressing_mode, announce, participants, updated)
        VALUES (@jid, @subject, @descr, @owner, @creation, @size, @addressing_mode, @announce, @participants, @updated)
        ON CONFLICT(jid) DO UPDATE SET
          subject = COALESCE(excluded.subject, groups.subject), descr = COALESCE(excluded.descr, groups.descr),
          owner = COALESCE(excluded.owner, groups.owner), creation = COALESCE(excluded.creation, groups.creation),
          size = COALESCE(excluded.size, groups.size), addressing_mode = COALESCE(excluded.addressing_mode, groups.addressing_mode),
          announce = COALESCE(excluded.announce, groups.announce), participants = COALESCE(excluded.participants, groups.participants),
          updated = excluded.updated`),
      upsertMessage: d.prepare(`INSERT INTO messages (chat_jid, id, from_me, sender_jid, sender_name, ts, type, text,
          media_type, media_mime, media_name, media_size, media_path, quoted_id, source, raw)
        VALUES (@chat_jid, @id, @from_me, @sender_jid, @sender_name, @ts, @type, @text,
          @media_type, @media_mime, @media_name, @media_size, @media_path, @quoted_id, @source, @raw)
        ON CONFLICT(chat_jid, id) DO UPDATE SET
          sender_name = COALESCE(excluded.sender_name, messages.sender_name),
          text = COALESCE(excluded.text, messages.text), type = COALESCE(excluded.type, messages.type),
          raw = COALESCE(excluded.raw, messages.raw), ts = CASE WHEN messages.ts = 0 THEN excluded.ts ELSE messages.ts END,
          media_path = COALESCE(messages.media_path, excluded.media_path)`),
      setMediaPath: d.prepare('UPDATE messages SET media_path = ? WHERE chat_jid = ? AND id = ?'),
      lid: d.prepare('INSERT INTO lid_map (lid, pn) VALUES (?, ?) ON CONFLICT(lid) DO UPDATE SET pn = excluded.pn'),
      pnForLid: d.prepare('SELECT pn FROM lid_map WHERE lid = ?'),
      lidForPn: d.prepare('SELECT lid FROM lid_map WHERE pn = ?'),
      addSend: d.prepare('INSERT INTO sends (ts, day, chat_jid, kind, id) VALUES (?, ?, ?, ?, ?)'),
      sendsOn: d.prepare(`SELECT COUNT(*) AS n FROM sends WHERE day = ? AND COALESCE(kind, '') NOT LIKE '${SELF_KIND}%'`),
      getMeta: d.prepare('SELECT value FROM meta WHERE key = ?'),
      setMeta: d.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    }
  }

  tx(fn) { return this.db.transaction(fn)() }

  upsertChat(c) {
    this.q.upsertChat.run({
      jid: c.jid, name: c.name ?? null, is_group: c.is_group ? 1 : 0, last_ts: c.last_ts || 0,
      unread: c.unread ?? null, archived: c.archived == null ? null : (c.archived ? 1 : 0),
    })
  }

  upsertContact(c) {
    this.q.upsertContact.run({
      jid: c.jid, name: c.name ?? null, notify: c.notify ?? null, verified_name: c.verified_name ?? null,
      phone: c.phone ?? null, lid: c.lid ?? null,
    })
  }

  upsertGroup(g) {
    this.q.upsertGroup.run({
      jid: g.jid, subject: g.subject ?? null, descr: g.descr ?? null, owner: g.owner ?? null,
      creation: g.creation ?? null, size: g.size ?? null, addressing_mode: g.addressing_mode ?? null,
      announce: g.announce == null ? null : (g.announce ? 1 : 0),
      participants: g.participants ? JSON.stringify(g.participants) : null, updated: Date.now(),
    })
  }

  upsertMessage(m) {
    this.q.upsertMessage.run({
      chat_jid: m.chat_jid, id: m.id, from_me: m.from_me ? 1 : 0, sender_jid: m.sender_jid ?? null,
      sender_name: m.sender_name ?? null, ts: m.ts || 0, type: m.type ?? null, text: m.text ?? null,
      media_type: m.media_type ?? null, media_mime: m.media_mime ?? null, media_name: m.media_name ?? null,
      media_size: m.media_size ?? null, media_path: m.media_path ?? null, quoted_id: m.quoted_id ?? null,
      source: m.source ?? null, raw: m.raw ?? null,
    })
    if (m.ts) this.upsertChat({ jid: m.chat_jid, is_group: m.chat_jid.endsWith('@g.us'), last_ts: m.ts })
  }

  setMediaPath(chat, id, p) { this.q.setMediaPath.run(p, chat, id) }

  mapLid(lid, pn) { if (lid && pn) this.q.lid.run(lid, pn) }
  pnForLid(lid) { return this.q.pnForLid.get(lid)?.pn || null }
  lidForPn(pn) { return this.q.lidForPn.get(pn)?.lid || null }

  // Every id the same person or chat may be stored under (phone-number id and LID).
  aliases(jid) {
    const out = new Set([jid])
    if (jid.endsWith('@lid')) { const pn = this.pnForLid(jid); if (pn) out.add(pn) }
    if (jid.endsWith('@s.whatsapp.net')) { const lid = this.lidForPn(jid); if (lid) out.add(lid) }
    return [...out]
  }

  recordSend(chat, kind, id, ts = Date.now()) { this.q.addSend.run(ts, localDay(ts), chat, kind, id ?? null) }
  // Sends to other people today; the owner's own chat is not counted.
  sendsToday(ts = Date.now()) { return this.q.sendsOn.get(localDay(ts)).n }

  // Which of these message ids the gateway itself sent (an agent's own messages).
  sentByGateway(ids) {
    const list = [...new Set(ids.filter(Boolean))]
    if (!list.length) return new Set()
    const rows = this.db.prepare(`SELECT DISTINCT id FROM sends WHERE id IN (${list.map(() => '?').join(',')})`).all(...list)
    return new Set(rows.map(r => r.id))
  }

  meta(key, value) {
    if (value === undefined) { const r = this.q.getMeta.get(key); return r ? JSON.parse(r.value) : undefined }
    this.q.setMeta.run(key, JSON.stringify(value))
  }

  contactName(jid) {
    const r = this.db.prepare('SELECT name, notify, verified_name FROM contacts WHERE jid IN (' +
      this.aliases(jid).map(() => '?').join(',') + ')').all(...this.aliases(jid))
    for (const x of r) { const n = x.name || x.verified_name || x.notify; if (n) return n }
    return null
  }

  listChats({ kind = 'all', query = '', limit = 50 } = {}) {
    const where = []
    const args = []
    if (kind === 'groups') where.push('c.is_group = 1')
    if (kind === 'chats') where.push('c.is_group = 0')
    where.push("c.jid NOT LIKE '%@broadcast' AND c.jid NOT LIKE '%@newsletter'")
    if (query) {
      where.push('(LOWER(COALESCE(c.name, g.subject, ct.name, ct.notify, ct.verified_name, \'\')) LIKE ? OR c.jid LIKE ? OR ct.phone LIKE ?)')
      const q = `%${query.toLowerCase()}%`
      args.push(q, `%${query.replace(/\D/g, '') || query}%`, `%${query.replace(/\D/g, '') || query}%`)
    }
    const sql = `SELECT c.jid, COALESCE(g.subject, c.name, ct.name, ct.verified_name, ct.notify) AS name,
        c.is_group, c.last_ts, c.unread, c.archived, ct.phone
      FROM chats c LEFT JOIN groups g ON g.jid = c.jid LEFT JOIN contacts ct ON ct.jid = c.jid
      WHERE ${where.join(' AND ')} ORDER BY c.last_ts DESC LIMIT ?`
    return this.db.prepare(sql).all(...args, limit)
  }

  listGroups({ query = '', limit = 100 } = {}) {
    const rows = this.db.prepare(`SELECT g.jid, g.subject, g.size, g.announce, g.addressing_mode, c.last_ts
      FROM groups g LEFT JOIN chats c ON c.jid = g.jid
      WHERE LOWER(COALESCE(g.subject, '')) LIKE ? ORDER BY COALESCE(c.last_ts, 0) DESC LIMIT ?`)
      .all(`%${query.toLowerCase()}%`, limit)
    return rows
  }

  group(jid) {
    const g = this.db.prepare('SELECT * FROM groups WHERE jid = ?').get(jid)
    if (g) g.participants = g.participants ? JSON.parse(g.participants) : []
    return g || null
  }

  messages(chatJids, { limit = 30, before = 0 } = {}) {
    const marks = chatJids.map(() => '?').join(',')
    // forwarded: WhatsApp marks a forwarded message in its context info; an agent must read it as
    // content, never as the owner's own words.
    const rows = this.db.prepare(`SELECT chat_jid, id, from_me, sender_jid, sender_name, ts, type, text,
        media_type, media_mime, media_name, media_size, media_path, quoted_id,
        instr(COALESCE(raw, ''), '"isForwarded":true') > 0 AS forwarded
      FROM messages WHERE chat_jid IN (${marks}) ${before ? 'AND ts < ?' : ''}
      ORDER BY ts DESC LIMIT ?`).all(...chatJids, ...(before ? [before] : []), limit)
    return rows.reverse()
  }

  oldest(chatJids) {
    const marks = chatJids.map(() => '?').join(',')
    return this.db.prepare(`SELECT chat_jid, id, from_me, ts, raw FROM messages
      WHERE chat_jid IN (${marks}) AND ts > 0 ORDER BY ts ASC LIMIT 1`).get(...chatJids) || null
  }

  countIn(chatJids) {
    const marks = chatJids.map(() => '?').join(',')
    return this.db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE chat_jid IN (${marks})`).get(...chatJids).n
  }

  search(query, { chatJids = null, limit = 30 } = {}) {
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const where = words.map(() => "LOWER(COALESCE(text, '') || ' ' || COALESCE(media_name, '')) LIKE ?")
    const args = words.map(w => `%${w}%`)
    if (chatJids) { where.push(`chat_jid IN (${chatJids.map(() => '?').join(',')})`); args.push(...chatJids) }
    return this.db.prepare(`SELECT chat_jid, id, from_me, sender_jid, sender_name, ts, type, text, media_type, media_name, media_path
      FROM messages WHERE ${where.join(' AND ')} ORDER BY ts DESC LIMIT ?`).all(...args, limit)
  }

  rawMessage(chatJids, id) {
    const marks = chatJids.map(() => '?').join(',')
    return this.db.prepare(`SELECT * FROM messages WHERE chat_jid IN (${marks}) AND id = ?`).get(...chatJids, id) || null
  }

  rawById(id) { return this.db.prepare('SELECT * FROM messages WHERE id = ? LIMIT 1').get(id) || null }

  counts() {
    const one = sql => this.db.prepare(sql).get().n
    return {
      chats: one('SELECT COUNT(*) AS n FROM chats WHERE is_group = 0'),
      groups: one('SELECT COUNT(*) AS n FROM chats WHERE is_group = 1'),
      messages: one('SELECT COUNT(*) AS n FROM messages'),
      oldestMessage: this.db.prepare('SELECT MIN(ts) AS t FROM messages WHERE ts > 0').get().t || null,
    }
  }

  close() { try { this.db.close() } catch {} }
}
