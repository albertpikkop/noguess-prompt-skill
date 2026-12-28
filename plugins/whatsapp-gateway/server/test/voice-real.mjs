// The real voice chain on this computer, as a student's assistant runs it: the pinned downloads
// (whisper for Windows, the language finder, the speech model), then each test note through
// Voice.transcribe (Ogg decoded in Node, no ffmpeg). Prints the words and the wait per note.
// Usage: node test/voice-real.mjs <empty home folder>. Exits 1 if a note comes out wrong.
// All notes are synthetic (computer voices reading invented sentences).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'
import { setupVoice } from '../src/assistant/voice-files.js'
import { Voice } from '../src/assistant/voice.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const home = path.resolve(process.argv[2] || fs.mkdtempSync('voice-real-'))
fs.mkdirSync(home, { recursive: true })
const P = ensureFolders(assistantPaths(home))
const settings = structuredClone(SETTINGS_DEFAULTS)
let t = Date.now()
for (const line of await setupVoice({ P, settings })) console.log(line)
console.log(`setup: ${Math.round((Date.now() - t) / 1000)} s`)

const clips = path.join(here, '..', '..', 'bench', 'voice', 'clips')
const notes = [
  [path.join(here, '..', 'src', 'assistant', 'assets', 'voice-check.ogg'), 'hi', /तीन/],
  [path.join(here, 'fixtures', 'voice', 'hi-lekha.ogg'), 'hi', /ऑर्डर|आर्डर|order/i],
  [path.join(here, 'fixtures', 'voice', 'en-rishi.ogg'), 'en', /total sale/i],
  [path.join(here, 'fixtures', 'voice', 'en-lekha.ogg'), 'en', /20 boxes|twenty boxes/i],
  [path.join(here, 'fixtures', 'voice', 'en-samantha.ogg'), 'en', /invoice/i],
  ...[1, 2, 3, 4, 5].map(i => [path.join(clips, `mixed-${i}.ogg`), 'hi', /./]),
]
const v = new Voice({ P, settings })
let bad = 0
for (const [file, lang, want] of notes) {
  t = Date.now()
  try {
    const h = await v.transcribe(file, { seconds: 4 })
    const okay = h.language === lang && want.test(h.text) && !/(\S+)( \1){3,}/.test(h.text)
    if (!okay) bad++
    console.log(`${okay ? 'ok ' : 'BAD'} ${path.basename(file)} ${((Date.now() - t) / 1000).toFixed(1)} s [${h.language}, p ${h.confidence}${h.unclear ? ', unclear' : ''}] ${h.text}`)
  } catch (e) { bad++; console.log(`BAD ${path.basename(file)}: ${e.message}`) }
}
console.log(bad ? `${bad} note(s) came out wrong` : 'all notes right')
process.exit(bad ? 1 : 0)
