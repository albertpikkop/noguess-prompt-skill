// The assistant's loop: read the owner's own chat through the gateway, pick the owner's new
// messages, answer each batch once with the owner's own Codex, and keep every safety rule in
// code: a sheet is written and another person is messaged only after the owner's yes to the exact
// text shown, never because of text inside a photo, a file or a forwarded message.
import fs from 'node:fs'
import { loadState, saveState, ownerMessages, readyBatch, foreignAnswers, inflightAnswered, tsOf } from './state.js'
import { prepareItems, ownerSpoke } from './items.js'
import { checkSheetWrite } from './sheet-check.js'
import { LINES, isYes, isNo, isCheck, isFix, sheetAsk, sendAsk, failed } from './words.js'
import { redact } from './redact.js'
import { SCRIPT_URL } from './sheets.js'

export { isYes, isNo }

const PENDING_MS = 30 * 60 * 1000
const FIRST_LOOK_FLOOR_MS = 10 * 60 * 1000

export class Assistant {
  constructor({ rpc, brain, sheets, voice, P, settings, memory, now = Date.now, log = () => {}, commands = {} }) {
    Object.assign(this, { rpc, brain, sheets, voice, P, settings, memory, now, log, commands })
    this.state = loadState(P, now())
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
    if (reply?.text) {
      await this.say(reply.text)
      this.afterReplyHook?.()
      if (reply.voice) await this.speak(reply.text).catch(e => this.log('voice-out-error', { err: e.message }))
    }
    for (const f of reply?.deleteFiles || []) fs.rmSync(f, { force: true })
    this.finish(ids, lastTs)
    this.info.lastAnswerAt = new Date(this.now()).toISOString()
    this.log('answered', { ids, ms: Date.now() - started, kinds: reply?.kinds || [] })
    return { answered: ids }
  }

  // The answer text for a batch, after any confirmed action ran.
  async answer(batch, fetched) {
    // "check yourself" and "fix yourself" work from the chat, without Codex or a terminal.
    const only = batch.length === 1 && !batch[0].media ? batch[0].text || '' : ''
    if (only && isCheck(only) && this.commands.check) { await this.notice(0); return { text: await this.commands.check(), kinds: ['check'] } }
    if (only && isFix(only) && this.commands.fix) { await this.notice(0); return { text: await this.commands.fix(), kinds: ['fix'] } }
    const url = batch.map(m => m.text || '').join(' ').match(SCRIPT_URL)?.[0]
    if (url && this.sheets?.connect) return { text: await this.connectSheet(url), kinds: ['sheet-connect'] }
    const pending = this.takePending()
    if (pending && batch.length === 1 && batch[0].text && !batch[0].media) {
      if (isYes(batch[0].text)) return { text: await this.runPending(pending), kinds: ['confirm'] }
      if (isNo(batch[0].text)) return { text: LINES.notSent, kinds: ['cancel'] }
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
    this.memory.addTurn('owner', items.map(i => i.summary).join('\n'))
    this.memory.addTurn('assistant', text)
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
    const added = this.memory.remember(keep)
    if (added.length) parts.push(`Noted in memory: ${added.map(a => a.text).join('; ')}`)
    if (unclearVoice) return parts.filter(Boolean).join('\n')
    const actions = []
    if (out.sheetWrite) actions.push(this.offerSheet(out.sheetWrite, out.unsure || []))
    if (out.sendToOther) actions.push(await this.offerSend(out.sendToOther, ownerSpoke(items)))
    return [...parts, ...actions].filter(Boolean).join('\n\n')
  }

  // The owner pasted the address of the script in their sheet: check it answers, then list the
  // sheet in memory by name, link, tabs and columns.
  async connectSheet(url) {
    try {
      const sh = await this.sheets.connect(url)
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

  async runPending(p) {
    if (p.kind === 'sheet') {
      const r = await this.sheets.append(p.sheet, p.tab, Object.fromEntries(p.values.map(v => [v.column, v.value])))
      const wrong = p.values.filter(v => String(r.readBack?.[v.column] ?? '').trim() !== String(v.value).trim())
      const reads = p.values.map(v => `${v.column} = ${r.readBack?.[v.column] ?? ''}`).join('; ')
      if (!wrong.length) return `Done: "${p.sheet.name}" › ${p.tab}, row ${r.row} now reads: ${reads}.`
      return `Written to "${p.sheet.name}" › ${p.tab}, row ${r.row}, but it reads back differently: ${wrong.map(v => `${v.column}: I wrote ${v.value}, the sheet shows ${r.readBack?.[v.column] ?? '(empty)'}`).join('; ')}. Please check that row.`
    }
    if (p.kind === 'send') {
      const r = await this.rpc('sendText', { chat: p.to, text: p.text })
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
