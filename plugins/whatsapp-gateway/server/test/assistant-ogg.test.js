// A WhatsApp voice note (Ogg Opus) becomes the 16 kHz mono WAV whisper reads, with no ffmpeg.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpHome } from './helpers.js'
import { isOggOpus, oggToWav, resample } from '../src/assistant/ogg-wav.js'
import { VOICE_CHECK_CLIP } from '../src/assistant/check.js'
import { Voice } from '../src/assistant/voice.js'
import { assistantPaths, ensureFolders, SETTINGS_DEFAULTS } from '../src/assistant/home.js'

test('the bundled voice note is decoded to 16 kHz mono 16-bit WAV of the right length', async () => {
  const out = path.join(tmpHome(), 'in.wav')
  assert.equal(isOggOpus(fs.readFileSync(VOICE_CHECK_CLIP)), true)
  const r = await oggToWav(VOICE_CHECK_CLIP, out)
  const b = fs.readFileSync(out)
  assert.equal(b.toString('latin1', 0, 4), 'RIFF')
  assert.equal(b.readUInt16LE(22), 1, 'mono')
  assert.equal(b.readUInt32LE(24), 16000)
  assert.equal(b.readUInt16LE(34), 16)
  assert.ok(Math.abs((b.length - 44) / 2 / 16000 - r.seconds) < 0.01)
  assert.ok(r.seconds > 1 && r.seconds < 4, String(r.seconds))
  // Not silence.
  let peak = 0
  for (let i = 44; i < b.length; i += 2) peak = Math.max(peak, Math.abs(b.readInt16LE(i)))
  assert.ok(peak > 3000, String(peak))
})

test('resampling keeps a speech-band tone and removes one above the new limit', () => {
  const tone = f => Float32Array.from({ length: 48000 }, (_, i) => Math.sin(2 * Math.PI * f * i / 48000))
  const rms = a => Math.sqrt(a.slice(100, -100).reduce((s, v) => s + v * v, 0) / (a.length - 200))
  assert.ok(Math.abs(rms(resample(tone(1000), 48000)) - Math.SQRT1_2) < 0.02)
  assert.ok(rms(resample(tone(12000), 48000)) < 0.02, 'no aliasing')
})

test('without ffmpeg the voice note still reaches whisper; other audio still asks ffmpeg', async () => {
  const P = ensureFolders(assistantPaths(tmpHome()))
  const calls = []
  const run = async (cmd, args) => { calls.push(cmd); return { code: -1, stdout: '', stderr: 'spawn ffmpeg ENOENT' } }
  const v = new Voice({ P, settings: structuredClone(SETTINGS_DEFAULTS), run })
  const wav = path.join(P.dir, 'a.wav')
  await v.toWav(VOICE_CHECK_CLIP, wav)
  assert.ok(fs.statSync(wav).size > 44)
  assert.deepEqual(calls, [])
  const mp3 = path.join(P.dir, 'song.mp3')
  fs.writeFileSync(mp3, 'ID3notogg')
  await assert.rejects(v.toWav(mp3, wav), /ffmpeg is not installed/)
})
