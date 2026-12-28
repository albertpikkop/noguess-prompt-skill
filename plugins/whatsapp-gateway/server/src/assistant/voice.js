// Voice notes in and spoken answers out, on this computer only. In: ffmpeg turns the voice note
// into 16 kHz WAV, whisper.cpp (whisper-cli) writes what it heard. Out: Piper (Windows, Linux),
// the Mac's own voices, or Windows' own voices. No paid service, nothing leaves the computer.
import fs from 'node:fs'
import path from 'node:path'
import { runProgram } from './codex.js'
import { VOICE_FILES, DEFAULT_MODEL } from './voice-files.js'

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

  ready() {
    const missing = []
    if (!this.exists(this.modelFile())) missing.push(`the speech model (${this.modelName()})`)
    const w = this.whisper()
    if (path.isAbsolute(w) && !this.exists(w)) missing.push('the whisper program')
    return { ok: !missing.length, missing }
  }

  async toWav(file, out) {
    const r = await this.run(this.ffmpeg, ['-y', '-loglevel', 'error', '-i', file, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', out], { timeoutMs: 120000 })
    if (r.code !== 0) throw new Error(r.code === -1 ? 'ffmpeg is not installed, so voice notes cannot be read' : `ffmpeg could not read the voice note (${r.stderr.trim().split('\n').at(-1)})`)
  }

  async whisperOnce(wav, lang, base) {
    const args = ['-m', this.modelFile(), '-f', wav, '-l', lang, '-t', String(this.settings.voice?.threads || 4), '-ojf', '-of', base, '-np']
    const r = await this.run(this.whisper(), args, { timeoutMs: 600000 })
    if (r.code !== 0) throw new Error(`whisper could not read it (${(r.stderr || '').trim().split('\n').at(-1) || `exit ${r.code}`})`)
    return JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
  }

  // What the voice note said. Hindi, Punjabi, English and mixed: the language is detected; a
  // language other than those three (whisper sometimes says Urdu for Hindi) is read again as Hindi.
  async transcribe(file, { seconds = 0 } = {}) {
    const r = this.ready()
    if (!r.ok) throw new Error(`voice notes are not set up yet (missing ${r.missing.join(' and ')}); ask Codex to run "wa-assistant voice setup"`)
    fs.mkdirSync(this.P.turns, { recursive: true })
    const dir = fs.mkdtempSync(path.join(this.P.turns, 'voice-'))
    try {
      const wav = path.join(dir, 'in.wav')
      await this.toWav(file, wav)
      let json = await this.whisperOnce(wav, 'auto', path.join(dir, 'auto'))
      if (!LANGS.has(json?.result?.language)) json = await this.whisperOnce(wav, 'hi', path.join(dir, 'hi'))
      return heardFrom(json, { seconds })
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }

  // Which voice speaks the answer, or null when none is set up.
  ttsEngine() {
    const want = this.settings.voice?.tts
    const piper = path.join(this.P.voice, 'piper', this.platform === 'win32' ? 'piper\\piper.exe' : 'piper/piper')
    const piperVoice = path.join(this.P.voice, 'piper-voices', VOICE_FILES.piperVoice.file)
    if ((want === 'piper' || !want) && this.exists(piper) && this.exists(piperVoice)) return { kind: 'piper', bin: piper, voice: piperVoice }
    if ((want === 'say' || !want) && this.platform === 'darwin') return { kind: 'say' }
    if ((want === 'sapi' || !want) && this.platform === 'win32') return { kind: 'sapi' }
    return null
  }

  // A WAV file of the answer spoken. The gateway turns it into a voice note.
  async speak(text) {
    const e = this.ttsEngine()
    if (!e) throw new Error('no voice is set up for spoken answers')
    fs.mkdirSync(this.P.turns, { recursive: true })
    const out = path.join(this.P.turns, `reply-${Date.now()}.${e.kind === 'say' ? 'aiff' : 'wav'}`)
    const clean = String(text).replace(/[*_~`]/g, '').slice(0, 1500)
    let r
    if (e.kind === 'piper') r = await this.run(e.bin, ['--model', e.voice, '--output_file', out], { input: clean, timeoutMs: 120000 })
    else if (e.kind === 'say') r = await this.run('say', ['-v', this.settings.voice?.sayVoice || 'Lekha', '-o', out, clean], { timeoutMs: 120000 })
    else {
      const ps = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      const script = "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'hi-*' } | Select-Object -First 1; if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }; $s.SetOutputToWaveFile($env:WA_TTS_OUT); $s.Speak([Console]::In.ReadToEnd()); $s.Dispose()"
      r = await this.run(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { input: clean, timeoutMs: 120000, env: { ...process.env, WA_TTS_OUT: out } })
    }
    if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`the voice could not speak (${(r.stderr || '').trim().split('\n').at(-1) || `exit ${r.code}`})`)
    return { file: out, engine: e.kind }
  }
}
