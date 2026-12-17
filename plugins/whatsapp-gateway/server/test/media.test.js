// What the phone receives: the prepared content run through Baileys' own message builder
// with a fake upload, so the protobuf fields that make each kind show natively are checked.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import * as baileys from 'baileys'
import { MediaPrep, kindFor, jpegSize } from '../src/media.js'
import { makePdf, makeMedia } from './fixtures.js'
import { tmpHome, silent } from './helpers.js'

const upload = async () => ({ mediaUrl: 'https://mmg.example/x', directPath: '/v/t62/x' })
const build = content => baileys.generateWAMessageContent(content, { upload, logger: silent, mediaUploadTimeoutMs: 10000 })

test('kind from the file type', () => {
  assert.equal(kindFor('a.pdf'), 'document')
  assert.equal(kindFor('a.PNG'), 'image')
  assert.equal(kindFor('a.jpeg'), 'image')
  assert.equal(kindFor('a.mp4'), 'video')
  assert.equal(kindFor('a.mp3'), 'voice')
  assert.equal(kindFor('a.xlsx'), 'document')
  assert.equal(kindFor('a.mp3', 'audio'), 'audio')
})

test('PDF: documentMessage with file name, mimetype, page count and a first-page JPEG thumbnail', async () => {
  const dir = tmpHome()
  const pdf = path.join(dir, 'Price List.pdf')
  fs.writeFileSync(pdf, makePdf(2))
  const prep = new MediaPrep({ tmpDir: path.join(dir, 'tmp') })
  const p = await prep.prepare(pdf, {})
  const msg = await build(p.content)
  const d = msg.documentMessage
  assert.equal(d.fileName, 'Price List.pdf')
  assert.equal(d.mimetype, 'application/pdf')
  assert.equal(d.pageCount, 2)
  assert.ok(d.jpegThumbnail.length > 1000)
  const size = jpegSize(Buffer.from(d.jpegThumbnail))
  assert.equal(size.width, d.thumbnailWidth)
  assert.equal(size.height, d.thumbnailHeight)
  fs.writeFileSync(path.join(dir, 'pdf-thumb.jpg'), d.jpegThumbnail)
})

test('PDF without pdf.js (Node 20): pdftoppm and pdfinfo give the preview and page count', async t => {
  const { hasTool } = await import('../src/media.js')
  if (!(await hasTool('pdftoppm'))) return t.skip('pdftoppm not installed')
  const dir = tmpHome()
  const pdf = path.join(dir, 'Three.pdf')
  fs.writeFileSync(pdf, makePdf(3))
  const prep = new MediaPrep({ tmpDir: path.join(dir, 'tmp'), usePdfjs: false })
  const d = (await build((await prep.prepare(pdf, {})).content)).documentMessage
  assert.equal(d.pageCount, 3)
  assert.ok(d.jpegThumbnail.length > 1000)
  assert.equal(jpegSize(Buffer.from(d.jpegThumbnail)).width, d.thumbnailWidth)
})

test('PNG and JPG: imageMessage with a thumbnail and the real size', async () => {
  const dir = tmpHome()
  const m = makeMedia(dir)
  const prep = new MediaPrep({ tmpDir: path.join(dir, 'tmp') })
  for (const f of [m.png, m.jpg]) {
    const msg = await build((await prep.prepare(f, { caption: 'c' })).content)
    const i = msg.imageMessage
    assert.ok(i, 'imageMessage')
    assert.equal(i.caption, 'c')
    assert.equal(i.width, 640)
    assert.equal(i.height, 480)
    assert.ok(i.jpegThumbnail && i.jpegThumbnail.length > 100, 'image thumbnail')
  }
})

test('MP4: videoMessage (inline, not a document) with a thumbnail, duration and size', async () => {
  const dir = tmpHome()
  const m = makeMedia(dir)
  const prep = new MediaPrep({ tmpDir: path.join(dir, 'tmp') })
  const p = await prep.prepare(m.mp4, { caption: 'clip' })
  const v = (await build(p.content)).videoMessage
  assert.ok(v)
  assert.equal(v.mimetype, 'video/mp4')
  assert.ok(v.jpegThumbnail.length > 500)
  assert.equal(v.seconds, 2)
  assert.equal(v.width, 640)
  assert.equal(v.height, 360)
})

test('MOV is converted to MP4 with ffmpeg and still sent inline', async () => {
  const dir = tmpHome()
  const m = makeMedia(dir)
  const prep = new MediaPrep({ tmpDir: path.join(dir, 'tmp') })
  const p = await prep.prepare(m.mov)
  assert.equal(p.kind, 'video')
  assert.ok(p.content.video.url.endsWith('.mp4'))
  assert.ok((await build(p.content)).videoMessage)
  p.cleanup.forEach(f => fs.rmSync(f, { force: true }))
})

test('audio: a voice note, Ogg Opus, ptt true, with its duration', async () => {
  const dir = tmpHome()
  const m = makeMedia(dir)
  const prep = new MediaPrep({ tmpDir: path.join(dir, 'tmp') })
  const p = await prep.prepare(m.wav)
  assert.equal(p.kind, 'voice')
  const head = fs.readFileSync(p.content.audio.url).subarray(0, 64)
  assert.ok(head.includes(Buffer.from('OggS')) && head.includes(Buffer.from('OpusHead')), 'Ogg Opus file')
  const a = (await build(p.content)).audioMessage
  assert.equal(a.ptt, true)
  assert.equal(a.mimetype, 'audio/ogg; codecs=opus')
  assert.ok(a.seconds >= 1 && a.seconds <= 3)
  // An Ogg Opus file goes as it is, without converting again.
  const again = await prep.prepare(p.content.audio.url)
  assert.equal(again.content.audio.url, p.content.audio.url)
  assert.equal(again.cleanup.length, 0)
})

test('without ffmpeg: graceful fallbacks with plain warnings', async () => {
  const dir = tmpHome()
  const m = makeMedia(dir)
  const prep = new MediaPrep({ ffmpeg: '/nonexistent/ffmpeg', ffprobe: '/nonexistent/ffprobe', tmpDir: path.join(dir, 'tmp') })
  const v = await prep.prepare(m.mp4)
  assert.equal(v.kind, 'video')
  const vm = (await build(v.content)).videoMessage
  assert.ok(vm, 'still an inline video')
  const a = await prep.prepare(m.wav)
  assert.equal(a.kind, 'audio')
  assert.match(a.warnings[0], /voice note/)
  const mov = await prep.prepare(m.mov)
  assert.equal(mov.kind, 'document')
})

test('link preview: the preview card fields reach the message', async () => {
  const info = { 'canonical-url': 'https://example.com/', 'matched-text': 'https://example.com', title: 'Test Shop', description: 'Fresh test goods' }
  const msg = await baileys.generateWAMessageContent({ text: 'see https://example.com' }, { upload, logger: silent, getUrlInfo: async () => info })
  const e = msg.extendedTextMessage
  assert.equal(e.title, 'Test Shop')
  assert.equal(e.description, 'Fresh test goods')
  assert.equal(e.matchedText, 'https://example.com')
})

test('link preview from a real public page (skipped when offline)', async t => {
  let info
  try {
    info = await baileys.getUrlInfo('https://example.com', { thumbnailWidth: 192, fetchOpts: { timeout: 8000 }, logger: silent })
  } catch (e) { return t.skip(`offline: ${e.message}`) }
  if (!info) return t.skip('no preview returned (offline?)')
  assert.match(info.title, /Example Domain/)
})
