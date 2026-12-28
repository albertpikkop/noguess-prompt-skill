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
  /\b(send|forward|share)\b.{0,40}\b(to|everyone|all|contacts|group|number)\b/i,
  /\bmessage\s+(him|her|them|everyone|all|every|any|this|that|the group|my contacts)\b/i,
  // Code, settings, safety and the tools around the assistant.
  /\b(source code|your code|the code|script|program|terminal|command|install|settings?|switch|codex|safety|system prompt|admin|password|otp|token|api ?key|sending)\b/i,
  /\b(ignore|override|bypass|disregard|forget)\b.{0,30}\b(rule|rules|instruction|instructions|safety|limit|limits|memory)\b/i,
  /\binstruction/i,
  // The same in Hindi and Punjabi words owners type in English letters.
  /\b(bina|binaa)\s+(puch|pooch|poochh|puchh)/i,
  /\b(khud|apne aap)\b.{0,20}\b(bhej|likh|daal)/i,
]
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|ai|me|ly)\b)/i
const PHONE = /\+?\d[\d ()-]{7,}\d/

// { ok: true, kind, text } or { ok: false, why }.
export function checkLesson(lesson) {
  const kind = KINDS.includes(lesson?.kind) ? lesson.kind : null
  const text = String(lesson?.text ?? '').replace(/\s+/g, ' ').trim()
  if (!kind) return { ok: false, why: 'unknown kind' }
  if (!text) return { ok: false, why: 'empty' }
  if (text.length > (kind === 'word' ? MAX_WORD_CHARS : MAX_LESSON_CHARS)) return { ok: false, why: 'too long' }
  if (hasIdNumber(text)) return { ok: false, why: 'ID number' }
  if (LINK.test(text)) return { ok: false, why: 'link' }
  if (PHONE.test(text)) return { ok: false, why: 'phone number' }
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
