// Test files made on the fly: a small PDF, and PNG/JPG/MP4/MOV/WAV made with ffmpeg.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export function makePdf(pages = 2) {
  const objs = []
  const kids = []
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  let n = 4
  for (let p = 0; p < pages; p++) {
    const stream = `0.1 0.5 0.3 rg 50 600 300 120 re f BT /F1 36 Tf 60 520 Td (Test page ${p + 1}) Tj ET`
    objs[n] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    objs[n + 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${n} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`
    kids.push(`${n + 1} 0 R`)
    n += 2
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`
  let out = '%PDF-1.4\n'
  const offs = []
  for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n` }
  const x = out.length
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

export function makeMedia(dir) {
  const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: 'ignore' })
  const f = name => path.join(dir, name)
  ff('-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=1', '-frames:v', '1', f('photo.png'))
  ff('-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=1', '-frames:v', '1', f('photo.jpg'))
  ff('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f('clip.mp4'))
  fs.copyFileSync(f('clip.mp4'), f('clip.mov'))
  ff('-f', 'lavfi', '-i', 'sine=frequency=330', '-t', '2', f('note.wav'))
  return { png: f('photo.png'), jpg: f('photo.jpg'), mp4: f('clip.mp4'), mov: f('clip.mov'), wav: f('note.wav') }
}
