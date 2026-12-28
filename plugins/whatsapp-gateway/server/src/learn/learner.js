// The learning loop. At once: the assistant already writes a correction to memory.md in the same
// turn (prompt.js, memory.js). Each night: when nobody has chatted for a while and only if there
// was new chat, one Codex turn reads the owner's own words and the job results and proposes a few
// lessons and checks; the lessons are checked (guard.js), worked out on a copy (edit.js) and
// replayed against the owner's corrections (checks.js). Only when nothing got worse is memory.md
// changed, after a copy of it is kept. A missed night is caught up once. The owner stays in charge
// from the chat: "what did you learn", "forget that", "stop learning", "start learning".
// The night's work runs alongside the assistant's answers, never in their way: it is started and
// not waited for, and it never touches state.json or a pending yes.
import { learnPaths, loadLearnState, saveLearnState, loadChecks, saveChecks, backupMemory } from './files.js'
import { createHash } from 'node:crypto'
import { splitLessons, isProtected } from './guard.js'
import { applyEdits, removeLines, undoEdits } from './edit.js'
import { makeCheck, replay } from './checks.js'
import { gather, nightPrompt, NIGHT_SCHEMA } from './night.js'
import { jsonTurn } from './codex-turn.js'
import { learnCommand, SAY } from './commands.js'

export const QUIET_MS = 30 * 60 * 1000
export const MAX_LESSONS = 5
export const MAX_TRIES = 2
// After a failed try (Codex offline, a plan limit), wait this long before the second.
export const RETRY_MS = 60 * 60 * 1000
const hash = t => createHash('sha256').update(String(t)).digest('hex')
const MORNING = [7, 12]
const REPORT_MAX_AGE_MS = 36 * 3600 * 1000
const NOTED = 'Noted in memory: '

const pad = n => String(n).padStart(2, '0')
const localDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
// The night that most recently began, by the day it began on: at 2 in the night and at 10 in the
// morning of the 29th it is the night of the 28th. Run once per key; a missed one is caught up
// the first quiet half hour after.
export const nightKey = t => localDay(new Date(t - 24 * 3600 * 1000))
const todayAt = (t, h) => { const d = new Date(t); d.setHours(h, 0, 0, 0); return d.getTime() }

export class Learner {
  constructor({ P, brain, memory, codex = null, settings = {}, log = () => {}, now = Date.now, think = null }) {
    Object.assign(this, { P, brain, memory, codex, settings, log, now })
    this.L = learnPaths(P)
    this.think = think || (prompt => jsonTurn({ codex: this.codex, settings: this.settings, P, schema: NIGHT_SCHEMA, prompt }))
    this.running = null
    this.state = loadLearnState(this.L)
    this.recover()
  }

  save() { this.state = saveLearnState(this.L, this.state) }

  // Switched off while a change was being written: memory.md is written in one step, so either
  // the change is in (then it is recorded, so "forget that" can undo it) or it is not.
  recover() {
    const n = this.state.night
    if (n?.phase !== 'commit') return
    const landed = hash(this.memory.read()) === n.after
    if (landed) this.record(n.change, n.key, n.lastT)
    else this.state = { ...this.state, night: { key: n.key, phase: 'thinking', tries: n.tries || 1 } }
    this.save()
    this.log('learn-recovered', { landed })
  }

  record(change, key, lastT) {
    const entry = { at: this.now(), from: 'night', added: change.added, removed: change.removed, backup: change.backup }
    const report = change.added.length || change.removed.length || change.suggest?.length ? { at: this.now(), text: morningLine(change) } : null
    this.state = { ...this.state, history: [...this.state.history, entry], doneNight: key, lastT, night: null, report }
  }

  // From the chat. Returns the reply, or null when the message is not one of these.
  async command(text) {
    const c = learnCommand(text)
    if (!c) return null
    if (c === 'stop') { this.state = { ...this.state, paused: true }; this.save(); return SAY.stopped }
    if (c === 'start') { this.state = { ...this.state, paused: false }; this.save(); return SAY.started }
    if (c === 'what') return this.whatLearned()
    return this.forget()
  }

  whatLearned() {
    const nights = this.state.history.filter(h => h.from === 'night' && !h.undone).slice(-5)
    const lines = nights.flatMap(h => [...h.added.map(a => `- ${a.text}`), ...h.removed.map(r => `- no longer: ${r.text}`)])
    const paused = this.state.paused ? '\n(Learning by myself is stopped; say "start learning" to go on.)' : ''
    if (!lines.length) return SAY.nothingLearned + paused
    return `What I learned by myself lately:\n${lines.slice(-8).join('\n')}\nSay "forget that" to drop the newest, or "stop learning".${paused}`
  }

  // The newest thing learned goes: a note made in the chat, or the last night's lessons.
  forget() {
    const night = [...this.state.history].reverse().find(h => h.from === 'night' && !h.undone)
    const note = this.lastNote()
    const text = this.memory.read()
    if (note && (!night || note.t > night.at)) {
      const r = removeLines(text, note.lines)
      if (!r.removed.length) { this.state = { ...this.state, forgotNoteT: note.t }; this.save(); return SAY.nothingToForget }
      this.change(text, r.text, { from: 'forget', removed: r.removed })
      this.state = { ...this.state, forgotNoteT: note.t }
      this.save()
      return `Okay, I forgot: ${r.removed.map(x => x.text).join('; ')}`
    }
    if (!night) return SAY.nothingToForget
    const u = undoEdits(text, night, { workDir: this.L.work })
    this.change(text, u.text, { from: 'forget', removed: night.added, added: night.removed })
    this.state = { ...this.state, history: this.state.history.map(h => (h === night ? { ...h, undone: true } : h)) }
    this.save()
    return `Okay, I forgot what I learned on ${new Date(night.at).toDateString()}: ${night.added.map(a => a.text).join('; ') || '(only old lines taken out; they are back)'}`
  }

  lastNote() {
    const turns = this.memory.recent(60).filter(c => c.who === 'assistant' && c.t > (this.state.forgotNoteT || 0))
    for (const c of turns.reverse()) {
      const line = String(c.text).split('\n').find(l => l.startsWith(NOTED))
      if (line) return { t: c.t, lines: [line.slice(NOTED.length), ...line.slice(NOTED.length).split('; ')] }
    }
    return null
  }

  // Every change to memory.md: a copy first, then one write.
  change(before, after, entry) {
    if (after === before) return
    const backup = backupMemory(this.L, before, this.now())
    this.memory.write(after)
    this.state = { ...this.state, history: [...this.state.history, { at: this.now(), added: [], removed: [], ...entry, backup }] }
  }

  // Called by the assistant's loop between looks at the chat. Starts the night's work (not waited
  // for) and says the morning line. `busy`: a turn or a yes is under way.
  idle({ say, busy = false } = {}) {
    if (this.running || busy) return null
    const now = this.now()
    const hour = new Date(now).getHours()
    const r = this.state.report
    if (r && now - r.at > REPORT_MAX_AGE_MS) { this.state = { ...this.state, report: null }; this.save() }
    else if (r && say && hour >= MORNING[0] && hour < MORNING[1] && r.at < todayAt(now, MORNING[0])) {
      this.running = Promise.resolve(say(r.text))
        .then(() => { this.state = { ...this.state, report: null }; this.save() })
        .catch(e => this.log('learn-morning-error', { err: e.message }))
        .finally(() => { this.running = null })
      return { morning: true }
    }
    const due = this.due(now)
    if (!due) return null
    this.running = this.night(due).catch(e => { this.log('learn-error', { err: e.message }); this.later() }).finally(() => { this.running = null })
    return { night: due }
  }

  due(now) {
    if (this.state.paused) return null
    const key = nightKey(now)
    if (this.state.doneNight === key) return null
    const turns = this.memory.recent(400)
    const last = turns.at(-1)
    if (!last || now - last.t < QUIET_MS) return null
    if (!turns.some(c => c.who === 'owner' && c.t > this.state.lastT)) return null
    const tries = this.state.night?.key === key ? this.state.night.tries || 0 : 0
    if (this.state.night?.key === key && this.state.night.retryAfter > now) return null
    if (tries >= MAX_TRIES) { this.state = { ...this.state, doneNight: key, night: null }; this.save(); return null }
    return key
  }

  async night(key) {
    const tries = (this.state.night?.key === key ? this.state.night.tries || 0 : 0) + 1
    this.state = { ...this.state, night: { key, phase: 'thinking', tries } }
    this.save()
    const g = gather(this.P, this.state.lastT)
    if (!g.ownerTurns) { this.finishNight(key, g.lastT); return { learned: 0 } }
    const before = this.memory.read()
    const out = await this.think(nightPrompt({ memory: before, convo: g.convo, results: g.results, name: this.settings.name || 'Assistant' }))
    const { kept, dropped } = splitLessons((out?.lessons || []).slice(0, MAX_LESSONS))
    if (dropped.length) this.log('learn-dropped', { dropped })
    // An old line goes only when a new lesson replaces it, only a line the night learned itself,
    // and never a line about sending, asking first or safety. A rule the owner gave stays: the
    // night may only suggest it in the morning line.
    const learned = this.learnedLines()
    const asked = (out?.remove || []).map(String).filter(r => !isProtected(r))
    const remove = kept.length ? asked.filter(r => learned.has(plainLine(r))) : []
    const suggest = asked.filter(r => !learned.has(plainLine(r))).map(r => lineIn(before, r)).filter(Boolean).slice(0, 2)
    const born = (out?.checks || []).map(c => makeCheck(c, this.now())).filter(Boolean)
    const checks = saveChecks(this.L, [...loadChecks(this.L), ...born])
    const edits = applyEdits(before, { add: kept, remove }, { workDir: this.L.work })
    if (!edits.added.length && !edits.removed.length) { this.finishNight(key, g.lastT, suggest); return { learned: 0 } }
    const proof = await replay(this.brain, checks, { oldMemory: before, newMemory: edits.text, name: this.settings.name, now: this.now() })
    saveChecks(this.L, checks.map(c => { const r = proof.results.find(x => x.id === c.id); return r ? { ...c, lastPass: r.pass } : c }))
    if (proof.unproven) {
      this.log('learn-unproven', {})
      this.later()
      return { learned: 0, unproven: true }
    }
    if (proof.worse) {
      this.log('learn-rolled-back', { failed: proof.results.filter(r => !r.pass && r.oldPass).map(r => r.id) })
      this.finishNight(key, g.lastT)
      return { learned: 0, rolledBack: true }
    }
    return this.commit(key, g.lastT, before, edits, suggest)
  }

  // The lines the night learned itself and still holds (not undone), as plain text.
  learnedLines() {
    return new Set(this.state.history.filter(h => h.from === 'night' && !h.undone).flatMap(h => h.added.map(a => plainLine(a.text))))
  }

  // The owner may have chatted (and a rule been noted) while the night's work ran: the same
  // edits go onto memory.md as it is now.
  commit(key, lastT, before, edits, suggest = []) {
    // "stop learning" said while the night's work ran: nothing is kept.
    if (this.state.paused) { this.state = { ...this.state, night: null }; this.save(); return { learned: 0, paused: true } }
    const now = this.memory.read()
    const final = now === before ? edits : applyEdits(now, { add: edits.added, remove: edits.removed.map(r => r.text) }, { workDir: this.L.work, maxChars: Infinity })
    const backup = backupMemory(this.L, now, this.now())
    const change = { added: final.added, removed: final.removed, backup, suggest }
    this.state = { ...this.state, night: { key, phase: 'commit', lastT, change, after: hash(final.text), tries: this.state.night?.tries || 1 } }
    this.save()
    this.memory.write(final.text)
    this.record(change, key, lastT)
    this.save()
    this.log('learned', { added: change.added.length, removed: change.removed.length })
    return { learned: change.added.length, removed: change.removed.length }
  }

  // Not done tonight: the second try waits an hour.
  later() {
    if (!this.state.night) return
    this.state = { ...this.state, night: { ...this.state.night, phase: 'thinking', retryAfter: this.now() + RETRY_MS } }
    this.save()
  }

  finishNight(key, lastT, suggest = []) {
    const report = suggest.length ? { at: this.now(), text: morningLine({ suggest }) } : this.state.report
    this.state = { ...this.state, doneNight: key, lastT, night: null, report }
    this.save()
  }
}

export function morningLine({ added = [], removed = [], suggest = [] }) {
  const items = [...added.map(a => a.text), ...removed.map(r => `no longer "${r.text}"`)]
  const list = items.slice(0, 3).join('; ')
  const learned = items.length ? `Last night I learned from our chats: ${list}${items.length > 3 ? ` (and ${items.length - 3} more)` : ''}. Say "forget that" to undo it.` : ''
  // The owner's own rules are never changed by the night: only asked about.
  const ask = suggest.length ? `Maybe no longer right: ${suggest.map(r => `"${r}"`).join('; ')}. I did not change it; tell me if I should.` : ''
  return [learned, ask].filter(Boolean).join('\n')
}

// A memory line compared without its bullet, spacing or case.
const bare = t => String(t ?? '').replace(/^\s*-\s*/, '').replace(/\s+/g, ' ').trim()
const plainLine = t => bare(t).toLowerCase()
// The line in memory, as written there, or null.
const lineIn = (memory, line) => { const l = String(memory).split('\n').find(x => /^\s*-\s/.test(x) && plainLine(x) === plainLine(line)); return l ? bare(l) : null }
