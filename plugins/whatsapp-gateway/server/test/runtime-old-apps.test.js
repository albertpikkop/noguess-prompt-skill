// Old app folders go after a new one is ready, but a folder a running program still uses is kept
// whole (Windows refuses to delete a loaded better_sqlite3.node): never half removed, and never a
// failed install because of it. Throwaway folders only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpHome } from './helpers.js'
import { makeOwnedDir } from '../lib/owned.js'
import { removeOldApps } from '../lib/runtime.js'

function apps() {
  const root = path.join(tmpHome(), 'app')
  fs.mkdirSync(root, { recursive: true })
  const mk = name => {
    const d = makeOwnedDir(path.join(root, name))
    fs.mkdirSync(path.join(d, 'node_modules', 'better-sqlite3', 'build', 'Release'), { recursive: true })
    fs.writeFileSync(path.join(d, 'a.js'), 'a')
    fs.writeFileSync(path.join(d, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node'), 'bin')
    return d
  }
  return { root, mk }
}

test('a folder in use is kept whole and said; the others go; nothing throws', () => {
  const { root, mk } = apps()
  const keep = mk('0.3.0-new')
  const busy = mk('0.2.0-main')
  const idle = mk('0.1.0-old')
  const said = []
  // Windows: a folder that holds a loaded file cannot be renamed (or deleted).
  const rename = (a, b) => { if (path.resolve(a) === path.resolve(busy)) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); fs.renameSync(a, b) }
  removeOldApps({ app: root, keep: ['0.3.0-new'], log: t => said.push(t), rename })
  assert.ok(fs.existsSync(path.join(keep, 'a.js')))
  assert.ok(fs.existsSync(path.join(busy, 'a.js')), 'kept whole')
  assert.ok(fs.existsSync(path.join(busy, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node')))
  assert.equal(fs.existsSync(idle), false)
  assert.match(said.join(''), /Kept .*0\.2\.0-main.*in use/)
  assert.deepEqual(fs.readdirSync(root).filter(n => !n.startsWith('.')).sort(), ['0.2.0-main', '0.3.0-new'])
})

test('a folder moved aside but not fully deleted is finished on the next run', () => {
  const { root, mk } = apps()
  mk('0.3.0-new')
  mk('0.1.0-old')
  const realRm = fs.rmSync
  let fail = true
  const rm = (p, o) => { if (fail && p.includes('.retired-')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return realRm(p, o) }
  removeOldApps({ app: root, keep: ['0.3.0-new'], log: () => {}, rm })
  assert.equal(fs.existsSync(path.join(root, '0.1.0-old')), false)
  assert.equal(fs.readdirSync(root).filter(n => n.startsWith('.retired-')).length, 1)
  fail = false
  removeOldApps({ app: root, keep: ['0.3.0-new'], log: () => {}, rm })
  assert.equal(fs.readdirSync(root).filter(n => n.startsWith('.retired-')).length, 0)
})
