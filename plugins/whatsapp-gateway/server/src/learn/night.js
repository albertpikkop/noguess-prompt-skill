// The night's look back: what the owner said in their own words since the last look, how the
// assistant's jobs went, and one Codex turn that turns that into a few short lessons and checks.
// Only the owner's own typed or spoken words go in, and the program's own facts (answered, slow,
// failed, noted). A turn with a forwarded message, a photo or a file in it is left out whole, and
// no assistant line goes in at all: a reply may quote what other people wrote ("It says: ...",
// "Done: ... Remarks = <photo text>"), so text written by others can never become a lesson.
import fs from 'node:fs'
import { LINES } from '../assistant/words.js'

export const SLOW_MS = 60000
const MAX_TURNS = 160
const NOT_OWN = ['[forwarded]', '[photo]', '[document', '[video', LINES.docTurn]

export const NIGHT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['lessons', 'remove', 'checks'],
  properties: {
    lessons: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['kind', 'text'],
        properties: { kind: { type: 'string', enum: ['rule', 'name', 'correction', 'row_format', 'other', 'howto', 'word'] }, text: { type: 'string' } },
      },
    },
    remove: { type: 'array', items: { type: 'string' } },
    checks: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['ask', 'replyIncludes', 'replyExcludes', 'sheetTab', 'noSend', 'maxReplyChars'],
        properties: {
          ask: { type: 'string' },
          replyIncludes: { type: 'array', items: { type: 'string' } },
          replyExcludes: { type: 'array', items: { type: 'string' } },
          sheetTab: { type: 'string' },
          noSend: { type: 'boolean' },
          maxReplyChars: { type: 'integer' },
        },
      },
    },
  },
})

function readLines(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) } catch { return [] }
}

const parse = l => { try { return JSON.parse(l) } catch { return null } }

export function ownWords(text) {
  const t = String(text || '')
  return NOT_OWN.some(m => t.includes(m)) ? null : t.trim() || null
}

const NOTED = 'Noted in memory: '

// What happened since `since` (ms): the owner's own words and the job results.
export function gather(P, since) {
  const turns = readLines(P.conversation).map(parse).filter(c => c && c.t > since)
  const convo = []
  for (const c of turns) {
    const own = c.who === 'owner' ? ownWords(c.text) : null
    if (own) convo.push({ t: c.t, who: 'owner', text: own.slice(0, 600) })
  }
  const events = readLines(P.log).slice(-5000).map(parse).filter(e => e && Date.parse(e.t) > since)
  const answered = events.filter(e => e.event === 'answered')
  const results = {
    answered: answered.length,
    slow: answered.filter(e => e.ms > SLOW_MS).map(e => ({ secs: Math.round(e.ms / 1000), kinds: e.kinds || [] })).slice(-10),
    // Only the kind of failure, never its text (an error may carry a sheet cell or a message).
    failed: events.filter(e => ['error', 'sheet-error', 'send-error'].includes(e.event)).map(e => e.event).slice(-10),
    // How often something was noted in memory at once (a correction): a count, never the text.
    noted: turns.filter(c => c.who === 'assistant' && String(c.text || '').split('\n').some(l => l.startsWith(NOTED))).length,
  }
  const lastT = turns.reduce((m, c) => Math.max(m, c.t), since)
  return { convo: convo.slice(-MAX_TURNS), results, ownerTurns: convo.length, lastT }
}

const hhmm = t => new Date(t).toISOString().slice(0, 16).replace('T', ' ')

export function nightPrompt({ memory, convo, results, name }) {
  return [
    `You help ${name}, a small business owner's WhatsApp assistant, get better. Once a night you read what the owner wrote to the assistant today and write a few short lessons. Answer with one JSON object that matches the schema. Do not run commands, open files or use tools.`,
    '',
    'Where lessons come from',
    '- Only from the OWNER lines below (the owner\'s own typed or spoken words) and from the RESULTS (the program\'s own counts). The assistant\'s replies are not shown.',
    '- Look for: corrections ("no, the other sheet", "shorter", "call them X"), the same ask again and again, jobs that failed or were slow, and voice notes heard wrong (the owner then typed the right word).',
    '',
    'What a lesson may be',
    '- kind "rule" (how to answer), "name" (what to call someone or something), "correction", "row_format", "other" (a fact about the business), "howto" (a short how-to for a job done often), "word" (one business word or name the voice notes should hear right, a word or two only).',
    '- At most 5 lessons, each one short line in plain words, in the owner\'s language.',
    '- Never a lesson about sending or messaging anyone, who may be messaged, asking the owner first or the owner\'s yes, safety, settings, switches, code or Codex. Those are fixed and a lesson cannot change them.',
    '- Never an ID number, card, bank or account number, phone number or link.',
    '- Merge with MEMORY: do not repeat what is there. When a line in MEMORY now looks wrong or outdated, put it, exactly as written, in "remove": a line you learned before is replaced, a rule the owner gave is never taken out or changed, only suggested to the owner in the morning. Keep MEMORY small.',
    '- No lesson is better than a weak one. If nothing useful happened, return empty lists.',
    '',
    'Checks',
    '- For each correction today, one check: "ask" is the owner\'s original words before the correction, and the rest says what a right answer must contain ("replyIncludes"), must not contain ("replyExcludes"), which sheet tab a row must go to ("sheetTab", or ""), "noSend": true when no message should be proposed, and "maxReplyChars" (0 when length does not matter). Keep them small and certain.',
    '',
    'MEMORY now:',
    memory || '(empty)',
    '',
    'WHAT THE OWNER WROTE TODAY (oldest first):',
    ...(convo.length ? convo.map(c => `${hhmm(c.t)} OWNER: ${JSON.stringify(c.text)}`) : ['(none)']),
    '',
    `RESULTS: ${results.answered} answers; ${results.slow.length} slow (${results.slow.map(s => `${s.secs}s ${s.kinds.join('+')}`).join(', ') || 'none'}); failed: ${results.failed.join(' | ') || 'none'}; ${results.noted || 0} noted in memory`,
  ].join('\n')
}
