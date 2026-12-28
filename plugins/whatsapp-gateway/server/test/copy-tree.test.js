// Node 22 fs.cpSync copies nothing on Windows into a home under a Hindi user name (seen on the
// runner). The installer, the service install, the move and the updater use an own plain
// recursive copy instead; this checks it, and that no program code calls fs.cpSync again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { copyTree } from '../lib/copy-tree.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('copies a folder tree into a Hindi path, a single file, and keeps a link as a link', () => {
  const base = path.join(tmpHome(), 'उपयोगकर्ता अनीता')
  const src = path.join(base, 'स्रोत')
  fs.mkdirSync(path.join(src, 'a', 'गहरा'), { recursive: true })
  fs.writeFileSync(path.join(src, 'top.json'), '{"x":1}')
  fs.writeFileSync(path.join(src, 'a', 'गहरा', 'नोट.txt'), 'नमस्ते')
  fs.mkdirSync(path.join(src, 'empty'))
  if (process.platform !== 'win32') {
    fs.writeFileSync(path.join(src, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 })
    fs.symlinkSync('top.json', path.join(src, 'link.json'))
  }
  const dest = path.join(base, 'प्रति')
  copyTree(src, dest)
  assert.equal(fs.readFileSync(path.join(dest, 'top.json'), 'utf8'), '{"x":1}')
  assert.equal(fs.readFileSync(path.join(dest, 'a', 'गहरा', 'नोट.txt'), 'utf8'), 'नमस्ते')
  assert.ok(fs.statSync(path.join(dest, 'empty')).isDirectory())
  if (process.platform !== 'win32') {
    assert.equal(fs.readlinkSync(path.join(dest, 'link.json')), 'top.json')
    assert.equal(fs.statSync(path.join(dest, 'run.sh')).mode & 0o111, 0o111)
  }
  copyTree(path.join(src, 'top.json'), path.join(base, 'one.json'))
  assert.equal(fs.readFileSync(path.join(base, 'one.json'), 'utf8'), '{"x":1}')
  assert.throws(() => copyTree(src, dest, { errorOnExist: true }), /already there/)
  copyTree(src, dest)
  assert.equal(fs.readFileSync(path.join(dest, 'a', 'गहरा', 'नोट.txt'), 'utf8'), 'नमस्ते')
})

test('no program code calls fs.cpSync', () => {
  const found = []
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name)
      if (e.isDirectory()) walk(f)
      else if (/\.(m?js)$/.test(e.name) && /\bcpSync\s*\(/.test(fs.readFileSync(f, 'utf8'))) found.push(path.relative(ROOT, f))
    }
  }
  for (const d of ['lib', 'src', 'bin']) walk(path.join(ROOT, d))
  assert.deepEqual(found, [])
})
