// The assistant's loop: read the owner's own chat through the gateway, pick the owner's new
// messages, answer each batch once with the owner's own Codex, and keep every safety rule in
// code: a sheet is written and another person is messaged only after the owner's yes to the exact
// text shown, never because of text inside a photo, a file or a forwarded message.
import fs from 'node:fs'
import { loadState, saveState, ownerMessages, readyBatch, foreignAnswers, inflightAnswered, tsOf } from './state.js'
import { prepareItems, ownerSpoke } from './items.js'
import { checkSheetWrite } from './sheet-check.js'
import { LINES, isYes, isNo, isCheck, isFix, sheetAsk, sendAsk, failed, unsureAction } from './words.js'
import { redact } from './redact.js'
import { SCRIPT_URL } from './sheets.js'

export { isYes, isNo }

const PENDING_MS = 30 * 60 * 1000
const FIRST_LOOK_FLOOR_MS = 10 * 60 * 1000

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
    return { paused: !!this.state.paused, pausedWhy: this.state.paused?.why || null, ...this.info, pending: this.pending ? this.pending.kind : null }
  }

  // One look at the self-chat. Returns what it did, for the log and the tests.
  async tick() {
    let read
    try { read = await this.rpc('readMessages', { chat: 'me', limit: 60 }) } catch (e) {
      this.info.waiting = `WhatsApp is not ready: ${e.message}`
      return { waiting: this.info.waiting }
    }
    const messages = read.messages || []
    if (this.state.since == null) return this.firstLook(messages)
    this.recover(messages)
    if (this.state.paused) return { paused: true }
    const foreign = foreignAnswers(messages, this.state)
    if (foreign.length) {
      this.state.paused = { at: this.now(), why: 'Another assistant answered in your own chat. Only one may answer: stop the other one, then run "wa-assistant on" again.' }
      this.save()
      this.log('paused', { reason: 'foreign-answer', ids: foreign.map(m => m.id) })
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

  firstLook(messages) {
    const floor = this.now() - FIRST_LOOK_FLOOR_MS
    const newest = messages.reduce((t, m) => Math.max(t, tsOf(m)), 0)
    this.state.since = Math.max(newest, floor)
    this.state.handled = messages.filter(m => tsOf(m) === newest).map(m => m.id)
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

  // Messages that reached the chat before the question went out cannot be the answer to it.
  async markEarly(batchIds) {
    let messages = []
    try { messages = (await this.rpc('readMessages', { chat: 'me', limit: 60 })).messages || [] } catch {}
    const early = ownerMessages(messages, this.state).map(m => m.id).filter(id => !batchIds.includes(id))
    this.pending = { ...this.pending, early }
  }

  // The answer text for a batch, after any confirmed action ran.
  async answer(batch, fetched) {
    // "check yourself" and "fix yourself" work from the chat, without Codex or a terminal.
    const only = batch.length === 1 && !batch[0].media ? batch[0].text || '' : ''
    if (only && isCheck(only) && this.commands.check) { await this.notice(0); return { text: await this.commands.check(), kinds: ['check'] } }
    if (only && isFix(only) && this.commands.fix) { await this.notice(0); return { text: await this.commands.fix(), kinds: ['fix'] } }
    // Only a link the owner typed: a forwarded message is content, never an order.
    const url = batch.filter(m => !m.forwarded).map(m => m.text || '').join(' ').match(SCRIPT_URL)?.[0]
    if (url && this.sheets?.connect) return { text: await this.connectSheet(url), kinds: ['sheet-connect'] }
    const pending = this.takePending()
    const one = batch.length === 1 && batch[0].text && !batch[0].media && !batch[0].forwarded ? batch[0] : null
    if (pending && one && (isYes(one.text) || isNo(one.text))) {
      if ((pending.early || []).includes(one.id)) { this.pending = pending; return { text: LINES.early, kinds: ['early'] } }
      const text = isYes(one.text) ? await this.runPending(pending) : LINES.notSent
      this.memory.addTurn('owner', one.text)
      this.memory.addTurn('assistant', pending.fromDocument ? LINES.docReply : text)
      return { text, kinds: [isYes(one.text) ? 'confirm' : 'cancel'] }
    } else if (!pending && batch.length === 1 && isYes(batch[0].text || '') && this.lastAskAt && this.now() - this.lastAskAt > PENDING_MS) {
      return { text: LINES.expired }
    }
    if (batch.some(m => m.media && ['image', 'audio'].includes(m.media.type))) await this.notice(0)
    else this.notice(this.settings.slowNoticeMs)
    const items = await prepareItems(batch, { rpc: this.rpc, voice: this.voice, fetched })
    const out = await this.brain.answer({
      items, images: items.filter(i => i.image).map(i => i.image),
      memory: this.memory.read(), conversation: this.memory.recent(16),
      sheets: this.sheets?.list?.() || [], droppedPending: !!pending, name: this.settings.name,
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
    // From a voice note nothing is written before the owner saw what was heard: a name or a rule
    // for memory waits for the same yes as a row or a message.
    const voice = items.filter(i => i.kind === 'voice' && i.heard?.text)
    const notes = voice.length ? keep : []
    if (!voice.length) {
      const added = this.memory.remember(keep)
      if (added.length) parts.push(`Noted in memory: ${added.map(a => a.text).join('; ')}`)
    }
    const actions = []
    if (out.sheetWrite) actions.push(this.offerSheet(out.sheetWrite, out.unsure || []))
    if (out.sendToOther) actions.push(await this.offerSend(out.sendToOther, ownerSpoke(items)))
    if (notes.length) {
      if (this.pending && this.pending.at === this.now()) this.pending = { ...this.pending, notes }
      else this.setPending({ kind: 'notes', notes })
      actions.push(`To note in memory: ${notes.map(n => n.text).join('; ')}${this.pending.kind === 'notes' ? '\nReply yes to note it.' : ' (with the same yes)'}`)
    }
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

  offerSheet(w, unsure) {
    if (unsure.length) return null
    const r = checkSheetWrite(w, this.sheets)
    if (r.error) return r.error
    this.setPending({ kind: 'sheet', sheet: r.sheet, tab: r.tab, values: r.values })
    return sheetAsk(r.sheet.name, r.tab, r.values)
  }

  // The chat is looked up now, so the read-back names exactly who would get it.
  async offerSend(s, spoke) {
    if (!spoke) return LINES.notOwnWords
    const text = String(s.text || '').trim()
    if (!text || !s.to) return null
    let chat
    try { chat = (await this.rpc('readMessages', { chat: s.to, limit: 1 })).chat } catch (e) { return `I did not prepare it: ${e.message}` }
    if (chat.selfChat) return null
    const name = chat.name ? `${chat.name}${chat.type === 'group' ? ' (group)' : ''}` : s.to
    this.setPending({ kind: 'send', to: chat.id, name, text })
    return sendAsk(name, text)
  }

  setPending(p) { this.pending = { ...p, at: this.now() }; this.lastAskAt = this.now() }

  takePending() {
    const p = this.pending
    this.pending = null
    return p && this.now() - p.at <= PENDING_MS ? p : null
  }

  // A confirmed action. A marker (no values in it) is saved first: if the power goes in the middle,
  // the next run says it cannot tell whether it happened, and never does it again by itself.
  async runPending(p) {
    if (p.kind === 'relink') return this.connectSheet(p.url, { replace: true })
    const noted = p.notes?.length ? this.memory.remember(p.notes) : []
    const notedLine = noted.length ? `Noted in memory: ${noted.map(a => a.text).join('; ')}` : ''
    if (p.kind === 'notes') return notedLine || 'That was already in memory.'
    const done = await this.runMarked(p)
    return [done, notedLine].filter(Boolean).join('\n')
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
      let r
      try { r = await this.sheets.append(p.sheet, p.tab, Object.fromEntries(p.values.map(v => [v.column, v.value]))) } catch (e) {
        if (e.fatal) throw e
        this.log('sheet-error', { err: redact(e.message) })
        return `I could not confirm that the row went in (${e.message}). Please look at "${p.sheet.name}" › ${p.tab} before asking me again; I will not try again by myself.`
      }
      const wrong = p.values.filter(v => String(r.readBack?.[v.column] ?? '').trim() !== String(v.value).trim())
      const reads = p.values.map(v => `${v.column} = ${r.readBack?.[v.column] ?? ''}`).join('; ')
      if (!wrong.length) return `Done: "${p.sheet.name}" › ${p.tab}, row ${r.row} now reads: ${reads}.`
      return `Written to "${p.sheet.name}" › ${p.tab}, row ${r.row}, but it reads back differently: ${wrong.map(v => `${v.column}: I wrote ${v.value}, the sheet shows ${r.readBack?.[v.column] ?? '(empty)'}`).join('; ')}. Please check that row.`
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
