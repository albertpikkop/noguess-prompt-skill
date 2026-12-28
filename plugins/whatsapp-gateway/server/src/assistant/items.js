// Turns one batch of the owner's messages into what Codex reads: the text, the original photo
// file (Codex looks at the picture itself; there is no OCR step), what a voice note said, and
// which parts are content (forwarded, or text inside a photo or file) rather than the owner's words.
import { LINES } from './words.js'

async function fetchMedia(rpc, m, fetched) {
  const r = await rpc('downloadMedia', { chat: 'me', message_id: m.id })
  if (!r.alreadyDownloaded) fetched.push(r.path)
  return r.path
}

async function one(m, { rpc, voice, fetched }) {
  const base = { id: m.id, time: m.time, text: m.text || null, forwarded: !!m.forwarded, kind: 'text' }
  const type = m.media?.type
  if (type === 'image' || type === 'sticker') {
    const image = await fetchMedia(rpc, m, fetched)
    return { ...base, kind: 'photo', image, summary: `[photo]${m.text ? ` ${m.text}` : ''}` }
  }
  if (type === 'audio') {
    if (!voice?.transcribe) return { ...base, kind: 'voice', heard: null, note: LINES.noVoice, summary: '[voice note, not heard]' }
    const file = await fetchMedia(rpc, m, fetched)
    const heard = await voice.transcribe(file)
    return { ...base, kind: 'voice', heard, summary: `[voice note] ${heard.text}` }
  }
  if (type === 'document' || type === 'video') {
    return { ...base, kind: type, note: LINES.pdf, name: m.media.name || null, summary: `[${type}${m.media.name ? ` ${m.media.name}` : ''}]${m.text ? ` ${m.text}` : ''}` }
  }
  return { ...base, summary: `${m.forwarded ? '[forwarded] ' : ''}${m.text || ''}` }
}

export async function prepareItems(batch, deps) {
  const out = []
  for (const m of batch) out.push(await one(m, deps))
  return out
}

// Did the owner say something in their own words in this batch? Typed text or a caption that was
// not forwarded, or a voice note that was heard clearly.
export function ownerSpoke(items) {
  return items.some(i => !i.forwarded && ((i.kind !== 'voice' && i.text && i.text.trim()) || (i.kind === 'voice' && i.heard?.text && !i.heard.unclear)))
}
