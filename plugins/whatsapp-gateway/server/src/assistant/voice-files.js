// The voice files, pinned by address, size and SHA-256, and their download. Each file is fetched
// over https into a .part file, checked, then moved into place: a cut connection or a switched-off
// computer leaves no half file in use, and the next try starts again.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { runProgram } from './codex.js'

const HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1'

export const VOICE_FILES = Object.freeze({
  models: {
    'large-v3-turbo-q5_0': { file: 'ggml-large-v3-turbo-q5_0.bin', url: `${HF}/ggml-large-v3-turbo-q5_0.bin`, size: 574041195, sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2' },
    'large-v3-turbo-q8_0': { file: 'ggml-large-v3-turbo-q8_0.bin', url: `${HF}/ggml-large-v3-turbo-q8_0.bin`, size: 874188075, sha256: '317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1' },
    'large-v3-turbo': { file: 'ggml-large-v3-turbo.bin', url: `${HF}/ggml-large-v3-turbo.bin`, size: 1624555275, sha256: '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69' },
    'medium-q5_0': { file: 'ggml-medium-q5_0.bin', url: `${HF}/ggml-medium-q5_0.bin`, size: 539212467, sha256: '19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f' },
    // Only to tell the language (Hindi, English, Punjabi) before the big model writes the words:
    // about 0.2 s, against a second full pass of the big model (measured, see the pull request).
    'base-q5_1': { file: 'ggml-base-q5_1.bin', url: `${HF}/ggml-base-q5_1.bin`, size: 59707625, sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898' },
    small: { file: 'ggml-small.bin', url: `${HF}/ggml-small.bin`, size: 487601967, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b' },
  },
  // whisper.cpp's own Windows build (CPU), from its GitHub releases.
  whisperWindows: { file: 'whisper-bin-x64.zip', url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip', size: 9168428, sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' },
})

export const DEFAULT_MODEL = 'large-v3-turbo-q5_0'
export const DETECT_MODEL = 'base-q5_1'

export async function sha256(file) {
  const h = createHash('sha256')
  await new Promise((resolve, reject) => fs.createReadStream(file).on('data', d => h.update(d)).on('end', resolve).on('error', reject))
  return h.digest('hex')
}

// Download one pinned file to dest (skipped when it is already there and right).
export async function fetchPinned(spec, dest, { fetchImpl = globalThis.fetch, onProgress = () => {} } = {}) {
  // Already there: only when it is the very file (a broken or swapped file is fetched again).
  if (fs.existsSync(dest) && fs.statSync(dest).size === spec.size && (await sha256(dest)) === spec.sha256) return { dest, already: true }
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const part = `${dest}.part`
  fs.rmSync(part, { force: true })
  const res = await fetchImpl(spec.url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`download failed (${res.status}) for ${path.basename(dest)}`)
  const out = fs.createWriteStream(part, { mode: 0o600 })
  let got = 0
  let shown = 0
  try {
    for await (const chunk of res.body) {
      got += chunk.length
      if (!out.write(chunk)) await new Promise(r => out.once('drain', r))
      if (got - shown > 25e6) { shown = got; onProgress(got, spec.size) }
    }
    await new Promise((resolve, reject) => out.end(e => (e ? reject(e) : resolve())))
  } catch (e) { out.destroy(); fs.rmSync(part, { force: true }); throw new Error(`download stopped for ${path.basename(dest)} (${e.message}); it starts again next time`) }
  if (got !== spec.size) { fs.rmSync(part, { force: true }); throw new Error(`${path.basename(dest)}: got ${got} bytes, expected ${spec.size}; try again`) }
  const sum = await sha256(part)
  if (sum !== spec.sha256) { fs.rmSync(part, { force: true }); throw new Error(`${path.basename(dest)} is not the expected file (checksum differs); nothing was installed`) }
  fs.renameSync(part, dest)
  return { dest, already: false }
}

// Unpack a zip with Windows' own tar.exe (Windows 10 1803 and later), no shell.
// tar.exe cannot open a path with letters outside the old Windows code page (a user name in Hindi
// or with accents), so it runs in the folder both are in, with short paths from there.
export async function unzip(zip, dir, run = runProgram) {
  fs.mkdirSync(dir, { recursive: true })
  const tar = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  const cwd = path.dirname(dir)
  const rel = p => { const r = path.relative(cwd, p); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p }
  const r = await run(process.platform === 'win32' ? tar : 'tar', ['-xf', rel(zip), '-C', rel(dir)], { timeoutMs: 300000, cwd })
  if (r.code !== 0) throw new Error(`could not unpack ${path.basename(zip)} (${r.stderr.trim()})`)
}

// Everything voice notes need, for this computer. Returns plain lines of what it did.
export async function setupVoice({ P, settings, platform = process.platform, fetchImpl, run = runProgram, onProgress = () => {} }) {
  const said = []
  const name = settings.voice?.model || DEFAULT_MODEL
  const spec = VOICE_FILES.models[name]
  if (!spec) throw new Error(`unknown speech model ${name}`)
  const model = await fetchPinned(spec, path.join(P.voice, 'models', spec.file), { fetchImpl, onProgress })
  said.push(model.already ? `Speech model ${name} is there.` : `Downloaded the speech model ${name} (${Math.round(spec.size / 1e6)} MB).`)
  if ((settings.voice?.language || 'auto') === 'auto') {
    const d = VOICE_FILES.models[DETECT_MODEL]
    const got = await fetchPinned(d, path.join(P.voice, 'models', d.file), { fetchImpl })
    if (!got.already) said.push(`Downloaded the language finder (${Math.round(d.size / 1e6)} MB).`)
  }
  if (platform === 'win32') {
    const exe = path.join(P.voice, 'whisper', 'Release', 'whisper-cli.exe')
    if (!fs.existsSync(exe)) {
      const zip = path.join(P.voice, 'downloads', VOICE_FILES.whisperWindows.file)
      await fetchPinned(VOICE_FILES.whisperWindows, zip, { fetchImpl })
      await unzip(zip, path.join(P.voice, 'whisper'), run)
      said.push('Installed whisper (the program that listens).')
    }
  }
  return said
}
