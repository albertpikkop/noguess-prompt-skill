// Business words learned from the owner's chats, added to the hint whisper gets for a voice
// note. Whisper reads only about 220 tokens of hint and repeats words when it is long, so the
// learned words are capped.
import fs from 'node:fs'
import { bullets } from './edit.js'

export const MAX_LEARNED_WORDS = 30

export function learnedWords(memoryText) {
  const words = []
  for (const b of bullets(memoryText)) {
    if (b.key === 'word') words.push(b.text)
    else if (b.key === 'other' && b.text.startsWith('Voice word: ')) words.push(b.text.slice(12))
  }
  const seen = new Set()
  return words.map(w => w.replace(/[.,;]+$/, '').trim()).filter(w => w && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase())).slice(-MAX_LEARNED_WORDS)
}

export function withLearnedWords(base, P) {
  let text = ''
  try { text = fs.readFileSync(P.memory, 'utf8') } catch { return base }
  const have = new Set(String(base).toLowerCase().split(/[,.]\s*/).map(s => s.trim()))
  const extra = learnedWords(text).filter(w => !have.has(w.toLowerCase()))
  return extra.length ? `${String(base).replace(/[.\s]+$/, '')}, ${extra.join(', ')}.` : base
}
