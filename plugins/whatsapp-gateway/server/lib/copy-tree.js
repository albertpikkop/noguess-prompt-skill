// A plain recursive copy: folders, files (with their mode) and links kept as links. Used in place
// of fs.cpSync, which on Node 22 for Windows copies nothing into a home under a Hindi user name.
// No dependencies: the launcher runs it before anything is installed.
import fs from 'node:fs'
import path from 'node:path'

/**
 * Copy src (a folder or a file) to dest. An existing dest is added to, file by file, unless
 * errorOnExist, which refuses any dest that is already there.
 * @param {string} src
 * @param {string} dest
 * @param {{ errorOnExist?: boolean }} [opts]
 */
export function copyTree(src, dest, { errorOnExist = false } = {}) {
  if (errorOnExist && fs.existsSync(dest)) throw new Error(`Not copied: ${dest} is already there`)
  copyEntry(src, dest, fs.lstatSync(src))
}

function copyEntry(src, dest, st) {
  if (st.isSymbolicLink()) {
    fs.rmSync(dest, { force: true })
    let type // Windows needs to know a link to a folder
    if (process.platform === 'win32') { try { type = fs.statSync(src).isDirectory() ? 'dir' : 'file' } catch {} }
    return fs.symlinkSync(fs.readlinkSync(src), dest, type)
  }
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true })
    for (const e of fs.readdirSync(src)) copyEntry(path.join(src, e), path.join(dest, e), fs.lstatSync(path.join(src, e)))
    return
  }
  if (!st.isFile()) return // a socket or a pipe: nothing to copy
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(src, dest)
  try { fs.chmodSync(dest, st.mode & 0o7777) } catch {}
}
