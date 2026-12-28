// The assistant's loop: read the owner's own chat through the gateway, pick the owner's new
// messages, answer each batch once with the owner's own Codex, and keep every safety rule in
// code: a sheet is written and another person is messaged only after the owner's yes to the exact
// text shown, never because of text inside a photo, a file or a forwarded message.
import fs from 'node:fs'
import { loadState, saveState, ownerMessages, readyBatch, foreignAnswers, inflightAnswered, tsOf } from './state.js'
import { prepareItems, ownerSpoke } from './items.js'
import { checkSheetWrite } from './sheet-check.js'
import { LINES, isYes, isNo, isCheck, isFix, isResume, sheetAsk, sendAsk, heldSend, failed, unsureAction } from './words.js'
import { redact } from './redact.js'
import { withYear, gapLine } from './sheet-cells.js'
import { writtenToday, noteWritten } from './written-today.js'

const READ_LIMIT = 200
import { SCRIPT_URL } from './sheets.js'

export { isYes, isNo }

const PENDING_MS = 30 * 60 * 1000
const FIRST_LOOK_FLOOR_MS = 10 * 60 * 1000

// What the conversation keeps of a confirmed action from another person's document: where it
// went and how many rows, never the details.
function docDone(p, yes) {
  if (!yes) return LINES.docReply
  const done = p.actions.map(x => (x.kind === 'sheet' ? `wrote ${x.rows.length} row${x.rows.length > 1 ? 's' : ''} to "${x.rows[0].sheet.name}" › ${x.rows[0].tab}` : x.kind === 'send' ? `sent the message to ${x.name}` : 'noted it in memory'))
  return `[${done.join('; ')}, from a document; its details are not kept]`
}

export class Assistant {
  constructor({ rpc, brain, sheets, voice, P, settings, memory, now = Date.now, log = () => {}, commands = {} }) {
    Object.assign(this, { rpc, brain, sheets, voice, P, settings, memory, now, log, commands })
    this.state = loadState(P, now())
    // A confirmed write or send that was under way when the last run stopped: said once, never redone.
    this.leftAction = this.state.action || null
    if (this.leftAction) { this.state = { ...this.state, action: null }; this.save() }
    this.pending = null // kept in memory only: it may hold an ID number until the owner's yes
    this.info = { waiting: null, lastAnswerAt: null, lastError: null }
    this.afterReplyHook = null
  }

  save() { this.state = saveState(this.P, this.state) }

  status() {
    return { paused: !!this.state.paused, pausedWhy: this.state.paused?.why || null, ...this.info, pending: this.pending ? this.pending.actions.map(x => x.kind).join('+') : null }
  }

  // One look at the self-chat. Returns what it did, for the log and the tests.
  async tick() {
    let read
    // 200: after a day offline, or a burst of forwards, the oldest unanswered message is still in view.
    try { read = await this.rpc('readMessages', { chat: 'me', limit: READ_LIMIT }) } catch (e) {
      this.info.waiting = `WhatsApp is not ready: ${e.message}`
      return { waiting: this.info.waiting }
    }
    const messages = read.messages || []
    if (this.state.since == null) return this.firstLook(messages)
    this.recover(messages)
    if (this.state.paused) return this.whilePaused(messages)
    // Two answers from another agent after the owner's messages: another assistant is answering
    // here too. One alone may be the owner's own Codex sending something they asked for.
    const foreign = foreignAnswers(messages, this.state)
    if (foreign.length >= 2) {
      this.state.paused = { at: this.now(), why: 'Another assistant answered in your own chat. Only one may answer: stop the other one, then write "start again" in your own chat.' }
      this.save()
      this.log('paused', { reason: 'foreign-answer', ids: foreign.map(m => m.id) })
      await this.say(LINES.paused).catch(e => this.log('notice-error', { err: e.message }))
      return { paused: true }
    }
    const batch = readyBatch(ownerMessages(messages, this.state), this.now(), this.settings.groupSeconds * 1000)
    if (!batch) return { idle: true }
    const st = await this.rpc('status', {})
    // Not connected: wait, so Codex is not asked again and again for an answer that cannot go out.
    if (!st.linked || st.state !== 'open') {
      this.info.waiting = LINES.offline
      return { waiting: this.info.waiting }
    }
    if (!st.sending?.enabled) {
      this.info.waiting = 'Sending is switched off, so I cannot answer in your own chat. The owner switches it on in a terminal: wa-gateway sending on'
      return { waiting: this.info.waiting }
    }
    this.info.waiting = null
    return this.handle(batch)
  }

  // Paused: the owner's messages are left to the other assistant, except "start again",
  // "check yourself" and "fix yourself", which still work from the chat.
  async whilePaused(messages) {
    const batch = readyBatch(ownerMessages(messages, this.state), this.now(), this.settings.groupSeconds * 1000)
    if (!batch) return { paused: true }
    const only = batch.length === 1 && !batch[0].media && !batch[0].forwarded ? batch[0].text || '' : ''
    if (only && (isCheck(only) || isFix(only))) return this.handle(batch)
    if (only && isResume(only)) {
      this.state = { ...this.state, paused: null, startedAt: this.now() }
      this.finish(batch.map(m => m.id), tsOf(batch.at(-1)))
      await this.say(LINES.resumed)
      this.log('resumed', {})
      return { resumed: true }
    }
    this.finish(batch.map(m => m.id), tsOf(batch.at(-1)))
    return { paused: true }
  }

  // Everything from before it was switched on is old. A message written in the seconds between
  // "on" and this first look is new and is answered (WhatsApp times are whole seconds).
  firstLook(messages) {
    const floor = this.now() - FIRST_LOOK_FLOOR_MS
    const onAt = this.state.startedAt ? Math.floor(this.state.startedAt / 1000) * 1000 : Infinity
    const old = messages.filter(m => tsOf(m) < onAt)
    const newest = old.reduce((t, m) => Math.max(t, tsOf(m)), 0)
    this.state.since = Math.max(newest, floor)
    this.state.handled = old.filter(m => tsOf(m) === newest).map(m => m.id)
    this.state.startedAt = this.now()
    this.save()
    this.log('started', { since: this.state.since })
    return { started: true }
  }

  recover(messages) {
    const r = inflightAnswered(messages, this.state)
    if (!r) return
    const f = this.state.inflight
    if (r.answered) this.finish(f.ids, f.lastTs, r.adopt)
    else { this.state.inflight = null; this.save() }
    this.log('recovered', { answered: r.answered, ids: f.ids })
  }

  finish(ids, lastTs, oursToo = []) {
    this.state.handled = [...this.state.handled, ...ids]
    this.state.ours = [...this.state.ours, ...oursToo]
    this.state.since = Math.max(this.state.since || 0, lastTs)
    this.state.inflight = null
    this.save()
  }

  async say(text) {
    const r = await this.rpc('sendText', { chat: 'me', text, link_preview: false })
    this.state.ours = [...this.state.ours, r.id]
    if (this.state.inflight && text !== LINES.working) this.state.inflight = { ...this.state.inflight, replied: [...(this.state.inflight.replied || []), r.id] }
    this.save()
    return r
  }

  async handle(batch) {
    this.turn = (this.turn || 0) + 1
    const ids = batch.map(m => m.id)
    const lastTs = tsOf(batch.at(-1))
    this.state.inflight = { ids, lastTs, startedAt: this.now(), replied: [] }
    this.save()
    const started = Date.now()
    let reply
    const fetched = []
    try {
      reply = await this.answer(batch, fetched)
    } catch (e) {
      if (e.fatal) throw e
      this.info.lastError = e.message
      this.log('error', { ids, err: redact(e.message) })
      reply = { text: failed(e.message) }
    } finally {
      clearTimeout(this.slowTimer)
    }
    if (reply?.text && this.leftAction) reply = { ...reply, text: `${unsureAction(this.leftAction.kind)}\n\n${reply.text}` }
    if (reply?.text) {
      await this.say(reply.text)
      this.leftAction = null
      if (this.pending && !this.pending.early) await this.markEarly(ids)
      this.afterReplyHook?.()
      if (reply.voice) await this.speak(reply.text).catch(e => this.log('voice-out-error', { err: e.message }))
    }
    for (const f of reply?.deleteFiles || []) fs.rmSync(f, { force: true })
    this.finish(ids, lastTs)
    this.info.lastAnswerAt = new Date(this.now()).toISOString()
    this.log('answered', { ids, ms: Date.now() - started, kinds: reply?.kinds || [] })
    return { answered: ids }
  }

  // Names of the owner's chats, so a name said in another script ("एलिस") maps to the right chat.
  async chatNames() {
    try {
      const list = await this.rpc('listChats', { limit: 150 })
      return [...new Set((list || []).filter(c => c.name && !/^\+?\d+$/.test(c.name)).map(c => c.name))].slice(0, 150)
    } catch { return [] }
  }

  // Messages that reached the chat before the question went out cannot be the answer to it.
  async markEarly(batchIds) {
    let messages = []
    try { messages = (await this.rpc('readMessages', { chat: 'me', limit: READ_LIMIT })).messages || [] } catch {}
    const early = ownerMessages(messages, this.state).map(m => m.id).filter(id => !batchIds.includes(id))
    this.pending = { ...this.pending, early }
  }

  // The answer text for a batch, after any confirmed action ran.
  async answer(batch, fetched) {
    // "check yourself" and "fix yourself" work from the chat, without Codex or a terminal.
    const only = batch.length === 1 && !batch[0].media ? batch[0].text || '' : ''
    if (only && isCheck(only) && this.commands.check) { await this.notice(0); return { text: await this.commands.check(), kinds: ['check'] } }
    if (only && isFix(only) && this.commands.fix) { await this.notice(0); return { text: await this.commands.fix(), kinds: ['fix'] } }
    const said = only && !batch[0].forwarded && this.commands.text ? await this.commands.text(only) : null; if (said) return { text: said, kinds: ['command'] }
    // "what did you learn", "forget that", "stop learning" (src/learn): null for anything else.
    if (only && !batch[0].forwarded && !this.pending && this.commands.learn) { const t = await this.commands.learn(only); if (t) return { text: t, kinds: ['learn'] } }
    // Only a link the owner typed: a forwarded message is content, never an order.
    const url = batch.filter(m => !m.forwarded).map(m => m.text || '').join(' ').match(SCRIPT_URL)?.[0]
    if (url && this.sheets?.connect) return { text: await this.connectSheet(url), kinds: ['sheet-connect'] }
    const pending = this.takePending()
    const one = batch.length === 1 && batch[0].text && !batch[0].media && !batch[0].forwarded ? batch[0] : null
    if (pending && one && (isYes(one.text) || isNo(one.text))) {
      if ((pending.early || []).includes(one.id)) { this.pending = pending; return { text: LINES.early, kinds: ['early'] } }
      const text = isYes(one.text) ? await this.runPending(pending) : LINES.notSent
      this.memory.addTurn('owner', one.text)
      this.memory.addTurn('assistant', pending.fromDocument ? docDone(pending, isYes(one.text)) : text)
      return { text, kinds: [isYes(one.text) ? 'confirm' : 'cancel'] }
    } else if (!pending && batch.length === 1 && isYes(batch[0].text || '') && this.lastAskAt && this.now() - this.lastAskAt > PENDING_MS) {
      return { text: LINES.expired }
    }
    if (batch.some(m => m.media && ['image', 'audio'].includes(m.media.type))) await this.notice(0)
    else this.notice(this.settings.slowNoticeMs)
    const items = await prepareItems(batch, { rpc: this.rpc, voice: this.voice, fetched })
    for (const i of items) if (i.error) this.log('voice-error', { err: redact(i.error) })
    const out = await this.brain.answer({
      items, images: items.filter(i => i.image).map(i => i.image),
      memory: this.memory.read(), conversation: this.memory.recent(60), chats: await this.chatNames(),
      sheets: this.sheets?.list?.() || [], droppedPending: !!pending, name: this.settings.name,
      writtenToday: writtenToday(this.P, new Date(this.now())),
    })
    const text = await this.afterBrain(out, items, batch)
    // Another person's document: its details stay out of the conversation file.
    this.memory.addTurn('owner', out.identityDocument ? LINES.docTurn : items.map(i => i.summary).join('\n'))
    this.memory.addTurn('assistant', out.identityDocument ? LINES.docReply : text)
    if (out.identityDocument && this.pending) this.pending = { ...this.pending, fromDocument: true }
    const deleteFiles = out.identityDocument && this.settings.deleteDocumentPhotos ? fetched : []
    return { text, voice: !!out.voiceReply && !!this.voice?.speak, deleteFiles, kinds: items.map(i => i.kind) }
  }

  // Code-side rules on what Codex proposed; returns the text to send.
  async afterBrain(out, items, batch) {
    const parts = [String(out.reply || '').trim()]
    const unclearVoice = items.find(i => i.kind === 'voice' && (i.heard?.unclear || out.heardUnclear))
    if (unclearVoice) {
      const heard = `I heard: "${unclearVoice.heard?.text || ''}"`
      if (!parts[0].includes(unclearVoice.heard?.text || '\u0000')) parts.unshift(heard)
      parts.push('Is that right? Tell me again in text if not; I have done nothing yet.')
    }
    const keep = out.identityDocument ? (out.remember || []).filter(n => ['rule', 'row_format'].includes(n.kind)) : out.remember || []
    if (unclearVoice) return parts.filter(Boolean).join('\n')
    // Memory holds rules Codex follows on every later turn, so a note goes in at once only from
    // the owner's own typed words. From a voice note, a photo, a file or with a forwarded message
    // in the batch it waits for the owner's yes; with no own words at all it is dropped.
    const voice = items.filter(i => i.kind === 'voice' && i.heard?.text)
    const typedOnly = items.every(i => i.kind === 'text' && !i.forwarded)
    const notes = typedOnly || !ownerSpoke(items) ? [] : keep
    if (typedOnly) {
      const added = this.memory.remember(keep)
      if (added.length) parts.push(`Noted in memory: ${added.map(a => a.text).join('; ')}`)
    }
    const actions = []
    const writes = out.sheetWrites || (out.sheetWrite ? [out.sheetWrite] : [])
    if (writes.length) actions.push(this.offerSheet(writes, out.unsure || []))
    if (out.sendToOther) actions.push(await this.offerSend(out.sendToOther, ownerSpoke(items)))
    if (notes.length) {
      this.setPending({ kind: 'notes', notes })
      actions.push(`To note in memory: ${notes.map(n => n.text).join('; ')}${this.pending.actions.length === 1 ? '\nReply yes to note it.' : ' (with the same yes)'}`)
    }
    if (this.pending?.turn === this.turn && this.pending.actions.length > 1) actions.push('One yes does all of the above.')
    const offered = actions.filter(Boolean)
    if (voice.length && offered.length && !parts.some(p => voice.every(v => p.includes(v.heard.text)))) parts.unshift(`I heard: ${voice.map(v => `"${v.heard.text}"`).join(' ')}`)
    return [...parts, ...offered].filter(Boolean).join('\n\n')
  }

  // The owner pasted the address of the script in their sheet: check it answers, then list the
  // sheet in memory by name, link, tabs and columns.
  async connectSheet(url, { replace = false } = {}) {
    try {
      const sh = await this.sheets.connect(url, { replace })
      if (sh.conflict) {
        this.setPending({ kind: 'relink', url })
        return `"${sh.name}" is already connected with another link. Use this new link for it from now on? Reply yes, or no to keep the old one.`
      }
      this.memory.setSheets(this.sheets.list())
      const tabs = sh.tabs.map(t => `${t.name}: ${t.headers.filter(Boolean).join(' | ') || '(no column names in row 1)'}`).join('\n')
      return `Connected "${sh.name}".\n${tabs}\nI will show you each row and wait for your yes before I write it.`
    } catch (e) { return `That sheet is not connected: ${e.message}.` }
  }

  // Rows Codex proposed, checked against the connected sheets. A field with an uncertain digit
  // (a ? in it, or listed as unsure and holding digits) blocks the offer: the owner types it.
  // An uncertain name is offered, marked for the owner to check before the yes.
  offerSheet(writes, unsure) {
    const rows = []
    for (const w of writes) {
      const r = checkSheetWrite(w, this.sheets)
      if (r.error) return r.error
      // A date with no year gets this year, shown before the yes.
      rows.push({ ...r, values: r.values.map(v => ({ ...v, value: withYear(v.column, v.value, new Date(this.now())) })) })
    }
    const doubtful = v => unsure.some(u => String(u).toLowerCase().includes(v.column.toLowerCase()))
    const blocked = rows.flatMap(r => r.values.filter(v => v.value.includes('?') || (doubtful(v) && /\d/.test(v.value))))
    if (blocked.length) return `I could not read ${[...new Set(blocked.map(v => v.column))].join(', ')} for sure, so nothing is ready to write. Please type ${blocked.length > 1 ? 'them' : 'it'} and I will show the row again.`
    const check = [...new Set(rows.flatMap(r => r.values.filter(doubtful).map(v => `${v.column} "${v.value}"`)))]
    this.setPending({ kind: 'sheet', rows: rows.map(r => ({ sheet: r.sheet, tab: r.tab, values: r.values })) })
    const gaps = rows.map(r => this.sheets.gapOf?.(r.sheet, r.tab)).filter(Boolean)
    const ask = sheetAsk(rows.map(r => ({ sheet: r.sheet.name, tab: r.tab, values: r.values })), check)
    return gaps.length ? `${ask}\n${gapLine(gaps[0])}` : ask
  }

  // The chat is looked up now, so the read-back names exactly who would get it.
  async offerSend(s, spoke) {
    if (!spoke) return LINES.notOwnWords
    const text = String(s.text || '').trim()
    if (!text || !s.to) return null
    let chat
    try { chat = (await this.rpc('readMessages', { chat: s.to, limit: 1 })).chat } catch (e) { return `I did not prepare it: ${e.message}` }
    if (chat.selfChat) return null
    // The number too, so the owner sees which Raju it is.
    const number = chat.type !== 'group' && (chat.phone || /^(\d{6,15})@s\.whatsapp\.net$/.exec(chat.id || '')?.[1])
    const name = chat.type === 'group' ? `${chat.name || s.to} (group)` : chat.name ? `${chat.name}${number ? ` (+${number})` : ''}` : number ? `+${number}` : s.to
    this.setPending({ kind: 'send', to: chat.id, name, text })
    return sendAsk(name, text)
  }

  // Everything one answer offers waits for the same yes (a row and a message to the customer
  // about it go together); a new answer replaces what an older one offered.
  setPending(action) {
    const same = this.pending && this.pending.turn === this.turn
    this.pending = same ? { ...this.pending, actions: [...this.pending.actions, action] } : { actions: [action], at: this.now(), turn: this.turn }
    this.lastAskAt = this.now()
  }

  takePending() {
    const p = this.pending
    this.pending = null
    return p && this.now() - p.at <= PENDING_MS ? p : null
  }

  // A confirmed action. A marker (no values in it) is saved first: if the power goes in the middle,
  // the next run says it cannot tell whether it happened, and never does it again by itself.
  async runPending(p) {
    const lines = []
    let rowTrouble = false
    for (const x of p.actions) {
      // A message that tells someone the row is in goes only when the row really is.
      if (x.kind === 'send' && rowTrouble) { lines.push(heldSend(x.name || x.to)); continue }
      if (x.kind === 'sheet') {
        const r = await this.runMarked(x)
        rowTrouble = rowTrouble || !r.ok
        lines.push(r.line)
        continue
      }
      if (x.kind === 'relink') lines.push(await this.connectSheet(x.url, { replace: true }))
      else if (x.kind === 'notes') {
        const noted = this.memory.remember(x.notes)
        lines.push(noted.length ? `Noted in memory: ${noted.map(a => a.text).join('; ')}` : 'That was already in memory.')
      } else lines.push(await this.runMarked(x))
    }
    return lines.join('\n')
  }

  async runMarked(p) {
    this.state = { ...this.state, action: { kind: p.kind, at: this.now() } }
    this.save()
    const r = await this.runAction(p) // a crash here leaves the marker for the next run
    this.state = { ...this.state, action: null }
    this.save()
    return r
  }

  async runAction(p) {
    if (p.kind === 'sheet') {
      const done = []
      for (const row of p.rows) done.push(await this.writeRow(row))
      return { ok: done.every(d => d.ok), line: done.map(d => d.line).join('\n') }
    }
    if (p.kind === 'send') {
      let r
      try { r = await this.rpc('sendText', { chat: p.to, text: p.text }) } catch (e) {
        this.log('send-error', { err: redact(e.message) })
        return `WhatsApp did not take the message for ${p.name || p.to} (${e.message}). Please look in that chat before asking me again.`
      }
      return `Sent to ${p.name || r.chatName || p.to}. (WhatsApp took it; that does not mean it was read.)`
    }
    return LINES.notSent
  }

  // One confirmed row, written and read back. A sheet that does not answer is never retried by
  // itself: the row may be in already.
  async writeRow(p) {
    let r
    try { r = await this.sheets.append(p.sheet, p.tab, Object.fromEntries(p.values.map(v => [v.column, v.value]))) } catch (e) {
      if (e.fatal) throw e
      this.log('sheet-error', { err: redact(e.message) })
      return { ok: false, line: `I could not confirm that the row went in (${e.message}). Please look at "${p.sheet.name}" › ${p.tab} before asking me again; I will not try again by myself.` }
    }
    // The sheet shows a value its own way (28-12-2026 for 28/12/2026); a row the sheet code already
    // read back by value and kind (checked) is right as it reads.
    const shown = col => r.readBack?.[col] ?? Object.entries(r.readBack || {}).find(([h]) => h.trim().toLowerCase() === String(col).trim().toLowerCase())?.[1]
    // Written: kept for today's questions, as the sheet shows it.
    try { noteWritten(this.P, { sheet: p.sheet.name, tab: p.tab, row: r.row, values: Object.fromEntries(p.values.map(v => [v.column, shown(v.column) ?? v.value])) }, new Date(this.now())) } catch (e) { this.log('written-today-error', { err: redact(e.message) }) }
    const wrong = r.checked ? [] : p.values.filter(v => String(shown(v.column) ?? '').trim() !== String(v.value).trim())
    const reads = p.values.map(v => `${v.column} = ${shown(v.column) ?? ''}`).join('; ')
    if (!wrong.length) return { ok: true, line: `Done: "${p.sheet.name}" › ${p.tab}, row ${r.row} now reads: ${reads}.` }
    return { ok: false, line: `Written to "${p.sheet.name}" › ${p.tab}, row ${r.row}, but it reads back differently: ${wrong.map(v => `${v.column}: I wrote ${v.value}, the sheet shows ${r.readBack?.[v.column] ?? '(empty)'}`).join('; ')}. Please check that row.` }
  }

  // "Working on it" once, at once for a photo or a voice note, else when the answer is slow.
  notice(afterMs) {
    clearTimeout(this.slowTimer)
    const go = () => this.say(LINES.working).catch(e => this.log('notice-error', { err: e.message }))
    if (afterMs <= 0) return go()
    this.slowTimer = setTimeout(go, afterMs)
    this.slowTimer.unref?.()
  }

  async speak(text) {
    const r = await this.voice.speak(text)
    try {
      const sent = await this.rpc('sendFile', { chat: 'me', path: r.file, as: 'voice' })
      this.state.ours = [...this.state.ours, sent.id]
      this.save()
    } finally { fs.rmSync(r.file, { force: true }) }
  }
}
