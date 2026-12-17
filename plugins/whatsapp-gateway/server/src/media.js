// Turns a file on disk into WhatsApp message content that shows natively on the phone:
// PDF as a document with its first page as the preview, PNG/JPG as an image, MP4 as an
// inline video with a thumbnail, audio as a voice note (Ogg Opus, ptt). Uses ffmpeg when it
// is there and says plainly what it could not do when it is not.
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const IMAGE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
const VIDEO = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.3gp': 'video/3gpp' }
const AUDIO = { '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.amr': 'audio/amr', '.flac': 'audio/flac' }
const DOCS = {
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv', '.zip': 'application/zip',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

export const EXT_FOR_MIME = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'video/mp4': '.mp4', 'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'application/pdf': '.pdf', 'text/plain': '.txt',
}

export function mimeFor(file) {
  const ext = path.extname(file).toLowerCase()
  return IMAGE[ext] || VIDEO[ext] || AUDIO[ext] || DOCS[ext] || 'application/octet-stream'
}

// auto | document | image | video | voice | audio
export function kindFor(file, as = 'auto') {
  if (as && as !== 'auto') return as
  const ext = path.extname(file).toLowerCase()
  if (IMAGE[ext]) return 'image'
  if (VIDEO[ext]) return 'video'
  if (AUDIO[ext]) return 'voice'
  return 'document'
}

export function run(cmd, args, { timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { err.stderr = String(stderr || ''); reject(err) } else resolve({ stdout: String(stdout), stderr: String(stderr) })
    })
  })
}

const probeCache = new Map()
// ffmpeg and ffprobe answer -version; poppler's tools answer -v.
export async function hasTool(bin, args = /pdf(toppm|info)$/.test(bin) ? ['-v'] : ['-version']) {
  if (probeCache.has(bin)) return probeCache.get(bin)
  const ok = await run(bin, args, { timeout: 15000 }).then(() => true, () => false)
  probeCache.set(bin, ok)
  return ok
}
export function _resetToolCache() { probeCache.clear() }

export class MediaPrep {
  constructor({ ffmpeg = 'ffmpeg', ffprobe = 'ffprobe', tmpDir, logger, usePdfjs = true } = {}) {
    this.usePdfjs = usePdfjs
    this.ffmpeg = ffmpeg
    this.ffprobe = ffprobe
    this.tmpDir = tmpDir
    this.logger = logger
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 })
  }

  tmp(ext) { return path.join(this.tmpDir, `${randomUUID()}${ext}`) }

  // Returns { content, kind, warnings, cleanup: [paths] }
  async prepare(file, { as = 'auto', caption, fileName } = {}) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`No such file: ${file}`)
    const kind = kindFor(file, as)
    const warnings = []
    const cleanup = []
    const ext = path.extname(file).toLowerCase()
    const name = fileName || path.basename(file)

    if (kind === 'image') {
      // Baileys makes the image thumbnail and reads the size itself (jimp is installed).
      return { kind, warnings, cleanup, content: { image: { url: file }, caption, mimetype: IMAGE[ext] || 'image/jpeg' } }
    }

    if (kind === 'document') {
      const mimetype = mimeFor(file)
      const content = { document: { url: file }, mimetype, fileName: name, caption }
      if (mimetype === 'application/pdf') {
        const preview = await this.pdfPreview(file).catch(e => { warnings.push(`No PDF preview: ${e.message}`); return null })
        if (preview) {
          content.jpegThumbnail = preview.jpeg.toString('base64')
          content.thumbnailWidth = preview.width
          content.thumbnailHeight = preview.height
          if (preview.pages) content.pageCount = preview.pages
        }
      }
      return { kind, warnings, cleanup, content }
    }

    const ff = await hasTool(this.ffmpeg)

    if (kind === 'video') {
      let src = file
      if (ext !== '.mp4' && ext !== '.m4v') {
        if (!ff) {
          warnings.push(`ffmpeg is not installed, so the ${ext} file cannot be turned into an MP4: sent as a document instead.`)
          return { kind: 'document', warnings, cleanup, content: { document: { url: file }, mimetype: mimeFor(file), fileName: name, caption } }
        }
        src = this.tmp('.mp4'); cleanup.push(src)
        await run(this.ffmpeg, ['-y', '-i', file, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '128k', src], { timeout: 600000 })
      }
      const content = { video: { url: src }, caption, mimetype: 'video/mp4' }
      if (ff) {
        const thumb = await this.videoThumb(src).catch(e => { warnings.push(`No video thumbnail: ${e.message}`); return null })
        if (thumb) content.jpegThumbnail = thumb.toString('base64')
      } else {
        // Empty string stops Baileys from trying ffmpeg again; the video still plays inline.
        content.jpegThumbnail = ''
        warnings.push('ffmpeg is not installed: the video was sent without a thumbnail (it still plays inline). Install ffmpeg for thumbnails.')
      }
      return { kind, warnings, cleanup, content }
    }

    if (kind === 'voice' || kind === 'audio') {
      if (kind === 'audio') {
        return { kind, warnings, cleanup, content: { audio: { url: file }, mimetype: AUDIO[ext] || 'audio/mpeg', ptt: false } }
      }
      let src = file
      const opusAlready = (ext === '.ogg' || ext === '.opus') && (await this.isOpus(file, ff))
      if (!opusAlready) {
        if (!ff) {
          warnings.push('ffmpeg is not installed, so this audio cannot become a voice note (Ogg Opus): sent as an audio file instead.')
          return { kind: 'audio', warnings, cleanup, content: { audio: { url: file }, mimetype: AUDIO[ext] || 'audio/mpeg', ptt: false } }
        }
        src = this.tmp('.ogg'); cleanup.push(src)
        await run(this.ffmpeg, ['-y', '-i', file, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k',
          '-application', 'voip', src], { timeout: 300000 })
      }
      return { kind: 'voice', warnings, cleanup, content: { audio: { url: src }, mimetype: 'audio/ogg; codecs=opus', ptt: true } }
    }

    throw new Error(`Unknown attachment kind: ${kind} (use auto, document, image, video, voice or audio)`)
  }

  async isOpus(file, ff) {
    if (await hasTool(this.ffprobe)) {
      const r = await run(this.ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name',
        '-of', 'default=nw=1:nk=1', file]).catch(() => null)
      if (r) return r.stdout.trim() === 'opus'
    }
    // Without ffprobe, trust the extension only when we could not convert anyway.
    if (!ff) return true
    const head = fs.readFileSync(file).subarray(0, 64)
    return head.includes(Buffer.from('OpusHead'))
  }

  async videoThumb(file) {
    const out = this.tmp('.jpg')
    try {
      await run(this.ffmpeg, ['-y', '-ss', '0.5', '-i', file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', out])
        .catch(() => run(this.ffmpeg, ['-y', '-i', file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', out]))
      return fs.readFileSync(out)
    } finally { fs.rmSync(out, { force: true }) }
  }

  // First page of a PDF as a JPEG. pdf.js + @napi-rs/canvas when installed (Node 22.13+),
  // else poppler's pdftoppm, else no preview.
  async pdfPreview(file, width = 480) {
    let pages = null
    try {
      if (!this.usePdfjs) throw new Error('pdf.js switched off')
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
      const { createCanvas } = await import('@napi-rs/canvas')
      const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), isEvalSupported: false, verbosity: 0 }).promise
      pages = doc.numPages
      const page = await doc.getPage(1)
      const vp = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width })
      const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height))
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise
      const jpeg = await canvas.encode('jpeg', 75)
      await doc.destroy()
      return { jpeg, width: canvas.width, height: canvas.height, pages }
    } catch (e) {
      this.logger?.debug?.({ err: e.message }, 'pdf.js preview failed, trying pdftoppm')
    }
    if (await hasTool('pdftoppm')) {
      const base = this.tmp('')
      try {
        await run('pdftoppm', ['-jpeg', '-f', '1', '-l', '1', '-scale-to-x', String(width), '-scale-to-y', '-1', '-singlefile', file, base])
        const jpeg = fs.readFileSync(`${base}.jpg`)
        const size = jpegSize(jpeg)
        if (!pages && await hasTool('pdfinfo')) {
          const info = await run('pdfinfo', [file]).catch(() => null)
          const m = info?.stdout.match(/^Pages:\s+(\d+)/m)
          if (m) pages = Number(m[1])
        }
        return { jpeg, width: size?.width || width, height: size?.height || 0, pages }
      } finally { fs.rmSync(`${base}.jpg`, { force: true }) }
    }
    throw new Error('no PDF renderer (needs Node 22.13+ with the optional pdf packages, or pdftoppm)')
  }
}

// Width and height from a JPEG's SOF marker.
export function jpegSize(buf) {
  let i = 2
  while (i < buf.length) {
    if (buf[i] !== 0xff) return null
    const marker = buf[i + 1]
    const len = buf.readUInt16BE(i + 2)
    if (marker >= 0xc0 && marker <= 0xc3) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
    i += 2 + len
  }
  return null
}
