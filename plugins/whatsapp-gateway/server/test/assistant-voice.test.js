// Voice notes in and spoken answers out: ffmpeg and whisper are faked here (a real whisper run
// happens when WA_TEST_WHISPER_MODEL names a model file), downloads are checked by size and
// SHA-256 and leave no half file, and Hindi text reaches Windows' voice through a UTF-8 file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { tmpHome } from './helpers.js'
import { Voice, heardFrom, confidence, WINDOWS_TTS } from '../src/assistant/voice.js'
import { fetchPinned, unzip } from '../src/assistant/voice-files.js'
import { VOICE_CHECK_CLIP } from '../src/assistant/check.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'

const settings = over => ({ ...structuredClone(SETTINGS_DEFAULTS), ...over })

function whisperJson(text, language, p = 0.9) {
  return { result: { language }, transcription: [{ text, tokens: text.split(' ').map(w => ({ text: w, p })) }] }
}

// A fake run(): ffmpeg writes the wav, whisper writes <base>.json from the queue of answers.
function fakeRun(answers, calls = [], detected = 'hi') {
  return async (cmd, args, opts) => {
    calls.push({ cmd, args, opts })
    if (/ffmpeg/.test(cmd)) { fs.writeFileSync(args.at(-1), 'WAV'); return { code: 0, stdout: '', stderr: '' } }
    if (/whisper/.test(cmd) && args.includes('-dl')) return { code: 0, stdout: '', stderr: `whisper_full_with_state: auto-detected language: ${detected} (p = 0.93)\n` }
    if (/whisper/.test(cmd)) {
      // Run inside the assistant folder with short paths (a user name in Hindi breaks whisper's own file calls).
      const base = args[args.indexOf('-of') + 1]
      assert.ok(opts.cwd && !path.isAbsolute(base) && !path.isAbsolute(args[args.indexOf('-m') + 1]) && !path.isAbsolute(args[args.indexOf('-f') + 1]), 'relative to the assistant folder')
      fs.writeFileSync(path.join(opts.cwd, `${base}.json`), JSON.stringify(answers.shift()))
      return { code: 0, stdout: '', stderr: '' }
    }
    if (/powershell/i.test(cmd)) {
      const text = fs.readFileSync(opts.env.WA_TTS_IN, 'utf8')
      fs.writeFileSync(opts.env.WA_TTS_OUT, `RIFF${text}`)
      return { code: 0, stdout: 'Microsoft Kalpana (hi-IN)', stderr: '' }
    }
    return { code: 1, stdout: '', stderr: 'unknown' }
  }
}

function readyVoice(over = {}, { finder = true } = {}) {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const v = new Voice({ P, settings: settings({ voice: { ...SETTINGS_DEFAULTS.voice, whisperPath: 'fake-whisper-cli' } }), ...over })
  fs.mkdirSync(path.dirname(v.modelFile()), { recursive: true })
  fs.writeFileSync(v.modelFile(), 'MODEL')
  if (finder) fs.writeFileSync(v.detectFile(), 'MODEL')
  return { v, P }
}

test('confidence and unclear: low word confidence, empty text or two words for a long note are unclear', () => {
  assert.equal(confidence(whisperJson('aaj teen order', 'hi', 0.8)).toFixed(1), '0.8')
  assert.equal(heardFrom(whisperJson('aaj teen order aaye', 'hi', 0.9)).unclear, false)
  assert.equal(heardFrom(whisperJson('aaj teen order aaye', 'hi', 0.3)).unclear, true)
  assert.equal(heardFrom(whisperJson('', 'hi')).unclear, true)
  assert.equal(heardFrom(whisperJson('haan', 'hi'), { seconds: 12 }).unclear, true)
})

test('a voice note: ffmpeg to 16 kHz WAV, the small model finds the language, the big model writes it in that language', async () => {
  for (const [found, used] of [['hi', 'hi'], ['en', 'en'], ['pa', 'pa'], ['ur', 'hi'], ['te', 'hi']]) {
    const calls = []
    const { v } = readyVoice({ run: fakeRun([whisperJson('आज तीन ऑर्डर आए, total 1200 rupees', used)], calls, found) })
    const h = await v.transcribe('/media/note.ogg', { seconds: 3 })
    assert.equal(h.text, 'आज तीन ऑर्डर आए, total 1200 rupees')
    const ff = calls.find(c => /ffmpeg/.test(c.cmd))
    assert.deepEqual(ff.args.slice(-7), ['-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', ff.args.at(-1)])
    const w = calls.filter(c => /whisper/.test(c.cmd))
    assert.equal(w.length, 2)
    assert.equal(path.join(w[0].opts.cwd, w[0].args[w[0].args.indexOf('-m') + 1]), v.detectFile())
    assert.equal(path.join(w[1].opts.cwd, w[1].args[w[1].args.indexOf('-m') + 1]), v.modelFile())
    assert.equal(w[1].args[w[1].args.indexOf('-l') + 1], used, `${found} is written as ${used}`)
    assert.deepEqual(fs.readdirSync(v.P.turns), [])
  }
})

test('a fixed language skips the finder', async () => {
  const calls = []
  const { v } = readyVoice({ run: fakeRun([whisperJson('ok', 'en')], calls) })
  v.settings = { ...v.settings, voice: { ...v.settings.voice, language: 'en' } }
  await v.transcribe('/x.ogg')
  assert.deepEqual(calls.filter(c => /whisper/.test(c.cmd)).map(c => c.args[c.args.indexOf('-l') + 1]), ['en'])
})

test('without the finder: the big model detects; Urdu or another language is read again as Hindi', async () => {
  const calls = []
  const { v } = readyVoice({ run: fakeRun([whisperJson('آج تین آرڈر', 'ur'), whisperJson('आज तीन ऑर्डर आए', 'hi')], calls) }, { finder: false })
  const h = await v.transcribe('/media/note.ogg', { seconds: 3 })
  assert.equal(h.text, 'आज तीन ऑर्डर आए')
  assert.equal(h.language, 'hi')
  const ff = calls.find(c => /ffmpeg/.test(c.cmd))
  assert.deepEqual(ff.args.slice(-7), ['-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', ff.args.at(-1)])
  const w = calls.filter(c => /whisper/.test(c.cmd)).map(c => c.args[c.args.indexOf('-l') + 1])
  assert.deepEqual(w, ['auto', 'hi'])
  // Nothing is left behind in the turns folder.
  assert.deepEqual(fs.readdirSync(v.P.turns), [])
})

test('without the finder, Punjabi and English stay as they were heard', async () => {
  const { v } = readyVoice({ run: fakeRun([whisperJson('ਅੱਜ ਤਿੰਨ ਆਰਡਰ ਆਏ', 'pa')]) }, { finder: false })
  assert.equal((await v.transcribe('/x.ogg')).language, 'pa')
})

test('voice not set up, or no ffmpeg: a plain reason', async () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const v = new Voice({ P, settings: settings({}), platform: 'win32' })
  assert.match(v.ready().missing.join(), /speech model/)
  await assert.rejects(v.transcribe('/x.ogg'), /not set up yet.*fix yourself/)
  const { v: v2 } = readyVoice({ run: async () => ({ code: -1, stdout: '', stderr: 'spawn ffmpeg ENOENT' }) })
  await assert.rejects(v2.transcribe('/x.ogg'), /ffmpeg is not installed/)
})

test('a spoken answer on Windows: Hindi text goes through a UTF-8 file to Windows\' own voice', async () => {
  const calls = []
  const { v } = readyVoice({ platform: 'win32', run: fakeRun([], calls) })
  const r = await v.speak('आज *तीन* ऑर्डर आए')
  assert.equal(r.voice, 'Microsoft Kalpana (hi-IN)')
  assert.equal(fs.readFileSync(r.file, 'utf8'), 'RIFFआज तीन ऑर्डर आए')
  const ps = calls[0]
  assert.match(ps.cmd, /WindowsPowerShell.*powershell\.exe$/)
  assert.ok(ps.args.includes(WINDOWS_TTS))
  assert.match(WINDOWS_TTS, /ReadAllText\(\$env:WA_TTS_IN, \[Text\.Encoding\]::UTF8\)/)
  assert.match(WINDOWS_TTS, /Language -like 'hi-\*'/)
  assert.equal(fs.existsSync(ps.opts.env.WA_TTS_IN), false, 'the text file is removed')
})

function streamOf(buf, { cutAt } = {}) {
  return {
    ok: true, status: 200,
    body: (async function* () {
      for (let i = 0; i < buf.length; i += 4) {
        if (cutAt != null && i >= cutAt) throw new Error('socket hang up')
        yield buf.subarray(i, i + 4)
      }
    })(),
  }
}

test('downloads: checked by size and SHA-256; a cut connection or a wrong file leaves nothing in place', async () => {
  const dir = tmpHome()
  const data = Buffer.from('a pinned model file, invented for this test')
  const spec = { url: 'https://example.invalid/m.bin', size: data.length, sha256: createHash('sha256').update(data).digest('hex') }
  const dest = path.join(dir, 'models', 'm.bin')
  await assert.rejects(fetchPinned(spec, dest, { fetchImpl: async () => streamOf(data, { cutAt: 12 }) }), /download stopped.*starts again/)
  assert.equal(fs.existsSync(dest), false)
  assert.equal(fs.existsSync(`${dest}.part`), false)
  await assert.rejects(fetchPinned({ ...spec, sha256: '0'.repeat(64) }, dest, { fetchImpl: async () => streamOf(data) }), /not the expected file/)
  assert.equal(fs.existsSync(dest), false)
  const ok = await fetchPinned(spec, dest, { fetchImpl: async () => streamOf(data) })
  assert.equal(ok.already, false)
  assert.equal(fs.readFileSync(dest, 'utf8'), data.toString())
  const again = await fetchPinned(spec, dest, { fetchImpl: async () => { throw new Error('must not download again') } })
  assert.equal(again.already, true)
})

test('real whisper on the bundled check clip (only when WA_TEST_WHISPER_MODEL is set)', { skip: !process.env.WA_TEST_WHISPER_MODEL }, async () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const model = process.env.WA_TEST_WHISPER_MODEL
  const v = new Voice({ P, settings: settings({ voice: { ...SETTINGS_DEFAULTS.voice, model: path.basename(model, '.bin').replace(/^ggml-/, '') } }) })
  fs.mkdirSync(path.dirname(v.modelFile()), { recursive: true })
  fs.copyFileSync(model, v.modelFile())
  if (process.env.WA_TEST_WHISPER_FINDER) fs.copyFileSync(process.env.WA_TEST_WHISPER_FINDER, v.detectFile())
  const t = Date.now()
  const h = await v.transcribe(VOICE_CHECK_CLIP, { seconds: 3 })
  process.stdout.write(`# real whisper: ${JSON.stringify(h)} in ${Date.now() - t} ms\n`)
  assert.match(h.text, /नमस्ते|तीन|ऑर्डर/)
  assert.equal(h.unclear, false)
})

test('whisper is unpacked with short paths from its own folder (a user name in Hindi breaks tar.exe)', async () => {
  const home = path.join(tmpHome(), 'Voice Hōme ज')
  const voiceDir = path.join(home, 'assistant', 'voice')
  const calls = []
  await unzip(path.join(voiceDir, 'downloads', 'whisper-bin-x64.zip'), path.join(voiceDir, 'whisper'), async (cmd, args, opts) => { calls.push({ args, opts }); return { code: 0, stdout: '', stderr: '' } })
  assert.equal(calls[0].opts.cwd, voiceDir)
  assert.deepEqual(calls[0].args, ['-xf', path.join('downloads', 'whisper-bin-x64.zip'), '-C', 'whisper'])
  assert.ok(calls[0].args.every(a => /^[\x20-\x7e]+$/.test(a)), 'nothing outside plain letters reaches tar')
})
