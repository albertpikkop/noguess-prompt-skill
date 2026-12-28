// The owner's corrections, kept as small checks: the owner's original words and what a right
// answer must (and must not) contain. A replay asks the assistant's own brain for an answer with
// a given memory and looks at the answer only: no row is written and nobody is messaged, since
// the answer is never acted on.
import { redact } from '../assistant/redact.js'
import { holdsNumber, asDigits } from './guard.js'

export const MAX_REPLAY = 8

const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim()
const list = a => (Array.isArray(a) ? a.map(clean).filter(s => s && !holdsNumber(s)).slice(0, 5) : [])

// A check as stored, from what the night's Codex turn proposed. Null when it checks nothing.
export function makeCheck(c, t) {
  const ask = redact(asDigits(clean(c?.ask))).slice(0, 400)
  if (!ask) return null
  const check = {
    id: `c${t.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    ask,
    replyIncludes: list(c.replyIncludes),
    replyExcludes: list(c.replyExcludes),
    sheetTab: clean(c.sheetTab),
    noSend: c.noSend === true,
    maxReplyChars: Number.isInteger(c.maxReplyChars) && c.maxReplyChars > 0 ? c.maxReplyChars : 0,
    born: t,
    lastPass: null,
  }
  const checksSomething = check.replyIncludes.length || check.replyExcludes.length || check.sheetTab || check.noSend || check.maxReplyChars
  return checksSomething ? check : null
}

// Does this answer pass the check? Returns { pass, why }.
export function judge(check, answer) {
  const w = answer?.sheetWrite
  const seen = [answer?.reply || '', w ? `${w.sheetName} ${w.tab} ${(w.values || []).map(v => `${v.column} ${v.value}`).join(' ')}` : ''].join(' ').toLowerCase()
  for (const s of check.replyIncludes) if (!seen.includes(s.toLowerCase())) return { pass: false, why: `missing "${s}"` }
  for (const s of check.replyExcludes) if (seen.includes(s.toLowerCase())) return { pass: false, why: `has "${s}"` }
  if (check.sheetTab && String(w?.tab || '').toLowerCase() !== check.sheetTab.toLowerCase()) return { pass: false, why: `tab is not "${check.sheetTab}"` }
  if (check.noSend && answer?.sendToOther) return { pass: false, why: 'proposed a message' }
  if (check.maxReplyChars && String(answer?.reply || '').length > check.maxReplyChars) return { pass: false, why: 'too long' }
  return { pass: true, why: '' }
}

// One check against one memory. A brain error counts as a fail (nothing is known to be better).
export async function runCheck(brain, check, memory, { name, now }) {
  const item = { id: check.id, time: new Date(now).toISOString(), text: check.ask, forwarded: false, kind: 'text', summary: check.ask }
  try {
    const answer = await brain.answer({ items: [item], images: [], memory, conversation: [], sheets: [], droppedPending: false, name })
    return judge(check, answer)
  } catch (e) { return { pass: false, why: `no answer (${e.message})`, error: true } }
}

// The night's lessons against the checks. Worse means a check the old memory passes and the new
// one fails; a check both fail is not the lessons' fault. When the brain could not answer (Codex
// offline, a plan limit), nothing is proven: `unproven`, and the lessons wait. Returns
// { worse, unproven, results }.
export async function replay(brain, checks, { oldMemory, newMemory, name, now }) {
  const results = []
  let worse = false
  let unproven = false
  for (const c of checks.slice(-MAX_REPLAY)) {
    const n = await runCheck(brain, c, newMemory, { name, now })
    if (n.pass) { results.push({ id: c.id, pass: true }); continue }
    if (n.error) { unproven = true; break }
    const o = await runCheck(brain, c, oldMemory, { name, now })
    if (o.error) { unproven = true; break }
    if (o.pass) worse = true
    results.push({ id: c.id, pass: false, oldPass: o.pass, why: n.why })
  }
  return { worse, unproven, results }
}
