// WhatsApp voice notes are Ogg Opus. They are turned into the 16 kHz mono WAV whisper reads here
// in Node (a WebAssembly decoder, MIT), so a laptop without ffmpeg still hears voice notes.
// Other audio (a forwarded mp3 or m4a) still needs ffmpeg.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { paths as getPaths } from '../../lib/paths.js'
import { appId } from '../../lib/runtime.js'

const RATE = 16000

export function isOggOpus(buf) {
  return buf.length > 40 && buf.toString('latin1', 0, 4) === 'OggS' && buf.indexOf('OpusHead', 0, 'latin1') >= 0 && buf.indexOf('OpusHead', 0, 'latin1') < 200
}

// A windowed-sinc low-pass, then every n-th sample: no aliasing from the 48 kHz source.
export function resample(samples, from, to = RATE) {
  if (from === to) return Float32Array.from(samples)
  const ratio = from / to
  const cutoff = 0.45 / ratio // just under the new Nyquist, as a fraction of the source rate
  const half = 32
  const taps = []
  for (let k = -half; k <= half; k++) {
    const x = k === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * k) / (Math.PI * k)
    const w = 0.42 + 0.5 * Math.cos(Math.PI * k / half) + 0.08 * Math.cos(2 * Math.PI * k / half) // Blackman
    taps.push(x * w)
  }
  const sum = taps.reduce((a, b) => a + b, 0)
  const out = new Float32Array(Math.floor(samples.length / ratio))
  for (let i = 0; i < out.length; i++) {
    const c = Math.round(i * ratio)
    let acc = 0
    for (let k = -half; k <= half; k++) {
      const j = c + k
      if (j >= 0 && j < samples.length) acc += samples[j] * taps[k + half]
    }
    out[i] = acc / sum
  }
  return out
}

export function wavBytes(samples, rate = RATE) {
  const b = Buffer.alloc(44 + samples.length * 2)
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8, 'latin1')
  b.write('fmt ', 12, 'latin1'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36, 'latin1'); b.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2)
  return b
}

// The decoder package. The assistant runs from the launcher copy, which has no node_modules: the
// packages are in the app folder for this code (app/<id>/, see lib/runtime.js), or the newest
// ready one when this code's own is not there.
async function loadDecoder() {
  try { return await import('ogg-opus-decoder') } catch {}
  const appRoot = getPaths().app
  const own = process.env.WA_GATEWAY_APP_DIR || path.join(appRoot, appId())
  let others = []
  try { others = fs.readdirSync(appRoot).map(n => path.join(appRoot, n)).filter(d => fs.existsSync(path.join(d, '.ready'))).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs) } catch {}
  for (const dir of [own, ...others]) {
    try { return await import(pathToFileURL(createRequire(path.join(dir, 'package.json')).resolve('ogg-opus-decoder')).href) } catch {}
  }
  throw new Error('the voice decoder is not installed')
}

// Ogg Opus file → 16 kHz mono WAV file. Throws when it cannot be read.
export async function oggToWav(file, out) {
  const { OggOpusDecoder } = await loadDecoder()
  const d = new OggOpusDecoder()
  await d.ready
  try {
    const r = await d.decodeFile(new Uint8Array(fs.readFileSync(file)))
    if (!r.samplesDecoded) throw new Error('the voice note has no sound in it')
    const ch = r.channelData
    const mono = ch.length === 1 ? ch[0] : ch[0].map((v, i) => ch.reduce((a, c) => a + c[i], 0) / ch.length)
    fs.writeFileSync(out, wavBytes(resample(mono, r.sampleRate)))
    return { seconds: r.samplesDecoded / r.sampleRate }
  } finally { d.free() }
}
