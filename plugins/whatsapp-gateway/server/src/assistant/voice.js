// Voice notes in and spoken answers out, on this computer only. In: ffmpeg turns the voice note
// into 16 kHz WAV, whisper.cpp (whisper-cli) writes what it heard. Out: the computer's own voices
// (Windows, Mac). No paid service, nothing leaves the computer.
import fs from 'node:fs'
import path from 'node:path'
import { runProgram } from './codex.js'
import { VOICE_FILES, DEFAULT_MODEL, DETECT_MODEL } from './voice-files.js'
import { alive } from './control.js'
import { isOggOpus, oggToWav } from './ogg-wav.js'
import { withLearnedWords } from '../learn/words.js'

// Windows' own voices through Windows.Media.SpeechSynthesis (it sees the Hindi voices Windows
// installs with the Hindi speech pack, which the older System.Speech does not), with
// System.Speech as the fallback. Prefers Hindi (hi-IN), then English (India), then the default.
// Prints the voice's name.
export const WINDOWS_TTS = [
  "$ErrorActionPreference = 'Stop'",
  '$text = [IO.File]::ReadAllText($env:WA_TTS_IN, [Text.Encoding]::UTF8)',
  'try {',
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]',
  '  $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]',
  "  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
  '  function Wait-Op($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $null = $task.Wait(-1); $task.Result }',
  '  $all = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices',
  "  $v = @($all | Where-Object { $_.Language -like 'hi-*' }) + @($all | Where-Object { $_.Language -eq 'en-IN' }) | Select-Object -First 1",
  '  $s = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer',
  '  if ($v) { $s.Voice = $v }',
  '  $stream = Wait-Op ($s.SynthesizeTextToStreamAsync($text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])',
  '  $size = [uint32]$stream.Size',
  '  $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))',
  '  $null = Wait-Op ($reader.LoadAsync($size)) ([uint32])',
  '  $bytes = New-Object byte[] $size',
  '  $reader.ReadBytes($bytes)',
  '  [IO.File]::WriteAllBytes($env:WA_TTS_OUT, $bytes)',
  '  [Console]::Out.Write($s.Voice.DisplayName + \' (\' + $s.Voice.Language + \')\')',
  '} catch {',
  '  Add-Type -AssemblyName System.Speech',
  '  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  "  $h = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'hi-*' } | Select-Object -First 1",
  '  if ($h) { $s.SelectVoice($h.VoiceInfo.Name) }',
  '  $s.SetOutputToWaveFile($env:WA_TTS_OUT)',
  '  $s.Speak($text)',
  '  [Console]::Out.Write($s.Voice.Name + \' (\' + $s.Voice.Culture.Name + \')\')',
  '  $s.Dispose()',
  '}',
].join('\n')

export const LANGS = new Set(['hi', 'pa', 'en'])

// Mean confidence of the words whisper wrote, from its full JSON output (0 to 1).
export function confidence(json) {
  const ps = []
  for (const seg of json?.transcription || []) {
    for (const t of seg.tokens || []) if (typeof t.p === 'number' && !/^\[_|^<\|/.test(t.text || '')) ps.push(t.p)
  }
  return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0
}

export function heardFrom(json, { seconds = 0, threshold = 0.55 } = {}) {
  const text = (json?.transcription || []).map(s => s.text).join(' ').replace(/\s+/g, ' ').trim()
  const language = json?.result?.language || null
  const conf = confidence(json)
  const tooShort = seconds > 4 && text.split(' ').filter(Boolean).length < 2
  return { text, language, confidence: Math.round(conf * 100) / 100, unclear: !text || conf < threshold || tooShort }
}

// Words a shop owner says, given to whisper as a hint. Measured: without it a note saying
// "add 20 boxes to the stock sheet" came out as "20 bucks"; with it, "20 boxes", and English
// words inside Hindi come out in English letters, as owners write them.
export const BUSINESS_WORDS = 'Order, stock sheet, boxes, invoice, rupees, delivery, payment, customer.'

export class Voice {
  constructor({ P, settings, ffmpeg = 'ffmpeg', run = runProgram, platform = process.platform, exists = fs.existsSync }) {
    Object.assign(this, { P, settings, ffmpeg, run, platform, exists })
  }

  modelName() { return this.settings.voice?.model || DEFAULT_MODEL }
  modelFile() { return path.join(this.P.voice, 'models', VOICE_FILES.models[this.modelName()]?.file || `${this.modelName()}.bin`) }

  whisper() {
    const set = this.settings.voice?.whisperPath
    if (set) return set
    const own = path.join(this.P.voice, 'whisper', this.platform === 'win32' ? 'Release\\whisper-cli.exe' : 'whisper-cli')
    if (this.exists(own)) return own
    if (this.platform === 'win32') return own
    for (const p of ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli', '/usr/bin/whisper-cli']) if (this.exists(p)) return p
    return 'whisper-cli'
  }

  // The background download (voice-setup-run.js holds this lock while it runs).
  downloading() {
    try { return alive(Number(fs.readFileSync(path.join(this.P.voice, 'setup.lock'), 'utf8'))) } catch { return false }
  }

  ready() {
    const missing = []
    if (!this.exists(this.modelFile())) missing.push(`the speech model (${this.modelName()})`)
    const w = this.whisper()
    if (path.isAbsolute(w) && !this.exists(w)) missing.push('the whisper program')
    return { ok: !missing.length, missing }
  }

  async toWav(file, out) {
    // A WhatsApp voice note is decoded here, without ffmpeg; anything else goes through ffmpeg.
    let head = Buffer.alloc(0)
    try { const fd = fs.openSync(file, 'r'); head = Buffer.alloc(256); fs.readSync(fd, head, 0, 256, 0); fs.closeSync(fd) } catch {}
    if (isOggOpus(head)) {
      try { return await oggToWav(file, out) } catch {} // then ffmpeg tries, if it is there
    }
    const r = await this.run(this.ffmpeg, ['-y', '-loglevel', 'error', '-i', file, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', out], { timeoutMs: 120000 })
    if (r.code !== 0) throw new Error(r.code === -1 ? 'ffmpeg is not installed, so voice notes cannot be read' : `ffmpeg could not read the voice note (${r.stderr.trim().split('\n').at(-1)})`)
  }

  // whisper opens its files with the old Windows file calls, which break on a user name in Hindi
  // or with accents. So it runs inside the assistant folder and gets short paths from there.
  whisperDir() { return path.dirname(this.P.voice) }
  rel(file) {
    const r = path.relative(this.whisperDir(), file)
    return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : file
  }

  async whisperOnce(wav, lang, base) {
    const args = ['-m', this.rel(this.modelFile()), '-f', this.rel(wav), '-l', lang, '-t', String(this.settings.voice?.threads || 4), '-ojf', '-of', this.rel(base), '-np']
    const words = this.settings.voice?.prompt ?? withLearnedWords(BUSINESS_WORDS, this.P)
    if (words) args.push('--prompt', words)
    const r = await this.run(this.whisper(), args, { timeoutMs: 600000, cwd: this.whisperDir() })
    if (r.code !== 0) throw new Error(`whisper could not read it (${(r.stderr || '').trim().split('\n').at(-1) || `exit ${r.code}`})`)
    return JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
  }

  // What the voice note said. Hindi, Punjabi, English and mixed. The small language finder
  // (base, 60 MB) tells the language in a fraction of a second, then the big model writes the
  // words in that language. Letting the big model detect it doubles the wait on a laptop without
  // a graphics card (measured: about 36 s instead of 20 s); fixing Hindi breaks English notes.
  // Mixed Hindi-English is found as Hindi; a language other than the three (whisper sometimes says
  // Urdu for Hindi) is read as Hindi. voice.language "hi", "en" or "pa" fixes the language.
  async transcribe(file, { seconds = 0 } = {}) {
    const r = this.ready()
    if (!r.ok) throw new Error(`voice notes are not set up yet (missing ${r.missing.join(' and ')}); say "fix yourself" to fetch them`)
    fs.mkdirSync(this.P.turns, { recursive: true })
    const dir = fs.mkdtempSync(path.join(this.P.turns, 'voice-'))
    try {
      const wav = path.join(dir, 'in.wav')
      await this.toWav(file, wav)
      // The length, from the 16 kHz mono 16-bit WAV: a long note heard as one word is unclear.
      if (!seconds) { try { seconds = Math.max(0, fs.statSync(wav).size - 44) / 32000 } catch {} }
      const set = this.settings.voice?.language || 'auto'
      let lang = set
      if (set === 'auto' && this.exists(this.detectFile())) {
        const found = await this.detect(wav)
        lang = LANGS.has(found) ? found : 'hi'
      }
      let json = await this.whisperOnce(wav, lang, path.join(dir, lang))
      if (lang === 'auto' && !LANGS.has(json?.result?.language)) json = await this.whisperOnce(wav, 'hi', path.join(dir, 'hi'))
      return heardFrom(json, { seconds })
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }

  detectFile() { return path.join(this.P.voice, 'models', VOICE_FILES.models[DETECT_MODEL].file) }

  // The language only ("auto-detected language: hi (p = 0.93)"), or null.
  async detect(wav) {
    const args = ['-m', this.rel(this.detectFile()), '-f', this.rel(wav), '-l', 'auto', '-dl', '-t', String(this.settings.voice?.threads || 4)]
    const r = await this.run(this.whisper(), args, { timeoutMs: 120000, cwd: this.whisperDir() })
    return `${r.stderr || ''}\n${r.stdout || ''}`.match(/auto-detected language:\s*([a-z]{2,3})/)?.[1] || null
  }

  // Which voice speaks the answer: the computer's own voices (no download, no licence question).
  ttsEngine() {
    if (this.platform === 'darwin') return { kind: 'say' }
    if (this.platform === 'win32') return { kind: 'windows' }
    return null
  }

  // A WAV (Mac: AIFF) file of the answer spoken, and the voice used. The gateway turns it into a
  // voice note.
  async speak(text) {
    const e = this.ttsEngine()
    if (!e) throw new Error('no voice is set up for spoken answers on this computer')
    fs.mkdirSync(this.P.turns, { recursive: true })
    const base = path.join(this.P.turns, `reply-${Date.now()}`)
    const out = `${base}.${e.kind === 'say' ? 'aiff' : 'wav'}`
    const clean = String(text).replace(/[*_~`]/g, '').slice(0, 1500)
    let r
    if (e.kind === 'say') {
      r = await this.run('say', ['-v', this.settings.voice?.sayVoice || 'Lekha', '-o', out, clean], { timeoutMs: 120000 })
    } else {
      // The text goes through a UTF-8 file: Windows PowerShell 5.1 would garble Hindi on stdin.
      const input = `${base}.txt`
      fs.writeFileSync(input, clean, 'utf8')
      try {
        const ps = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        r = await this.run(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_TTS], { timeoutMs: 120000, env: { ...process.env, WA_TTS_IN: input, WA_TTS_OUT: out } })
      } finally { fs.rmSync(input, { force: true }) }
    }
    if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`the voice could not speak (${(r.stderr || '').trim().split('\n').at(-1) || `exit ${r.code}`})`)
    return { file: out, engine: e.kind, voice: (r.stdout || '').trim() || null }
  }
}
