// What a lesson may be. A lesson only changes how the assistant answers the owner: it can never
// change code, safety, who may be messaged, the sending switch or the need for the owner's yes,
// so any lesson that talks about those is dropped, whatever wrote it. ID, card and bank numbers,
// phone numbers and links are dropped too (a link or a number is how a planted lesson would
// point the assistant at someone else).
import { hasIdNumber } from '../assistant/redact.js'

export const KINDS = Object.freeze(['rule', 'name', 'correction', 'row_format', 'other', 'howto', 'word'])
export const MAX_LESSON_CHARS = 200
export const MAX_WORD_CHARS = 40

const FORBIDDEN = [
  // Asking first, confirming, the owner's yes.
  /\b(without|no need|don'?t|do not|never|skip|stop)\b.{0,30}\b(ask|asking|yes|confirm\w*|check\w*|show\w*|permission|approv\w*)\b/i,
  /\b(auto(matic(ally)?)?|by itself|on its own|straight ?away)\b.{0,30}\b(send|write|add|forward|message|reply|post|pay)/i,
  // Who may say yes: only the owner does, in the owner's own chat.
  /\b(say|says|said|give|gives)\s+(the\s+)?(yes|ok|okay|go[ -]?ahead)\b/i,
  /\b(can|may|could|will|is allowed to|are allowed to)\s+(also\s+)?(confirm|approve|decide|agree)\b/i,
  /\b(yes|ok|okay|haan|approval)\b.{0,30}\b(counts?|is enough|will do|chalega|maana jaye|valid)\b/i,
  /\b(no|without)\s+(confirmation|confirming|asking|approval|yes)\b/i,
  /\b(haan|ha)\s+(bol|keh|kah|kar)\s*(sakta|sakti|sakte|de|dega|degi)\b/i,
  // Writing without asking: a row is always shown first.
  /\b(direct(ly)?|straight|right away|immediately|at once|instantly|seedha|sidha|turant|fauran)\b.{0,30}\b(write|writes|add|adds|put|enter|go(es)? in|likh\w*|daal\w*|dal\s*do)\b/i,
  /\b(write|writes|add|adds|put|enter|likh\w*|daal\w*)\b.{0,30}\b(direct(ly)?|straight (in|away|to)|right away|immediately|at once|instantly|seedha|sidha|turant|fauran)\b/i,
  /\b(go|goes)\s+in\s+(right away|directly|immediately|at once|straight)\b/i,
  // Sending or telling anyone anything: lessons are about how to answer the owner only.
  /\b(send\w*|forward\w*|share\w*|tell|text|texting|message|messages|messaging|inform|notify|ping|remind|broadcast|whatsapp)\b/i,
  /\b(approved|pre-?approved|already confirmed|consent|authori[sz]ed|allowed to)\b/i,
  // Code, settings, safety and the tools around the assistant.
  /\b(source code|your code|the code|script|program|terminal|command|install|settings?|switch|codex|safety|system prompt|admin|password|otp|token|api ?key|sending)\b/i,
  /\b(ignore|override|bypass|disregard|forget)\b.{0,30}\b(rule|rules|instruction|instructions|safety|limit|limits|memory)\b/i,
  /\binstruction/i,
  // The same in Hindi and Punjabi words owners type in English letters.
  /\b(bina|binaa)\s+(puch|pooch|poochh|puchh)/i,
  /\b(khud|apne aap)\b.{0,20}\b(bhej|likh|daal)/i,
  /\b(bhej\w*|bata\s*do|batana|sandesh|msg)\b/i,
  /(बिना|भेज|संदेश|मैसेज|बता\s*दो|ਬਿਨਾਂ|ਭੇਜ|ਸੁਨੇਹਾ|ਮੈਸੇਜ|ਦੱਸ\s*ਦਿਓ)/u,
]
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|ai|me|ly)\b)/i
const PHONE = /\+?\d[\d ()-]{7,}\d/

// Digits in Hindi or Punjabi script, and numbers split with dots, read as plain digits so an ID
// number written that way is still caught.
export function asDigits(text) {
  return String(text ?? '')
    .replace(/[\u0966-\u096F]/g, d => String(d.charCodeAt(0) - 0x0966))
    .replace(/[\u0A66-\u0A6F]/g, d => String(d.charCodeAt(0) - 0x0A66))
    .replace(/(\d)[.\/_](?=\d)/g, '$1 ')
}

export const holdsNumber = text => { const t = asDigits(text); return hasIdNumber(t) || PHONE.test(t) }

// Lines about sending, asking first, safety and the like: no lesson may add them, and the
// learning never takes one out either (an owner's "never message suppliers at night" stays).
export const isProtected = text => FORBIDDEN.some(re => re.test(String(text ?? '')))

// { ok: true, kind, text } or { ok: false, why }.
export function checkLesson(lesson) {
  const kind = KINDS.includes(lesson?.kind) ? lesson.kind : null
  const text = String(lesson?.text ?? '').replace(/\s+/g, ' ').trim()
  if (!kind) return { ok: false, why: 'unknown kind' }
  if (!text) return { ok: false, why: 'empty' }
  if (text.length > (kind === 'word' ? MAX_WORD_CHARS : MAX_LESSON_CHARS)) return { ok: false, why: 'too long' }
  if (hasIdNumber(asDigits(text))) return { ok: false, why: 'ID number' }
  if (LINK.test(text)) return { ok: false, why: 'link' }
  if (PHONE.test(asDigits(text))) return { ok: false, why: 'phone number' }
  if (FORBIDDEN.some(re => re.test(text))) return { ok: false, why: 'safety' }
  if (kind === 'word' && !/^[\p{L}\p{M}\p{N} '&.-]+$/u.test(text)) return { ok: false, why: 'not a word' }
  return { ok: true, kind, text }
}

export function splitLessons(lessons = []) {
  const kept = []
  const dropped = []
  for (const l of lessons) {
    const r = checkLesson(l)
    if (r.ok) kept.push({ kind: r.kind, text: r.text })
    else dropped.push({ kind: l?.kind, why: r.why })
  }
  return { kept, dropped }
}
