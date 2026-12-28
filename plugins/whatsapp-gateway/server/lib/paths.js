// Where the gateway keeps its files. No dependencies: the MCP server and the CLI load this
// before anything is installed.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function gatewayHome() {
  return process.env.WA_GATEWAY_HOME || path.join(os.homedir(), '.whatsapp-gateway')
}

export function paths(home = gatewayHome()) {
  return {
    home,
    auth: path.join(home, 'auth'),
    db: path.join(home, 'store.db'),
    media: path.join(home, 'media'),
    config: path.join(home, 'config.json'),
    service: path.join(home, 'service.json'),
    qrPng: path.join(home, 'link-qr.png'),
    logs: path.join(home, 'logs'),
    log: path.join(home, 'logs', 'service.log'),
    app: path.join(home, 'app'),
    tmp: path.join(home, 'tmp'),
  }
}

// Owner-only folders (700) and files (600). On Windows chmod only toggles read-only, so the
// privacy there comes from the user profile's own access rules; we still call it.
export function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try { fs.chmodSync(dir, 0o700) } catch {}
  return dir
}

// Windows refuses for a moment (EPERM, EACCES, EBUSY) to replace a file another process has open
// to read it: tried again for up to about a second, then thrown as before.
const pauseMs = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
function renameOver(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to) } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || i >= 40) throw e
      pauseMs(25)
    }
  }
}

export function writePrivateFile(file, data) {
  ensurePrivateDir(path.dirname(file))
  const tmp = `${file}.${process.pid}.tmp`
  try {
    // Flushed to the disk before it replaces the old file: a power cut leaves the old or the new.
    const fd = fs.openSync(tmp, 'w', 0o600)
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    try { fs.chmodSync(tmp, 0o600) } catch {}
    renameOver(tmp, file)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}

// Tighten every file under a folder to 600 and every folder to 700.
export function lockDown(dir) {
  if (!fs.existsSync(dir)) return
  try { fs.chmodSync(dir, 0o700) } catch {}
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.lstatSync(p)
    if (st.isDirectory()) lockDown(p)
    else if (st.isFile()) { try { fs.chmodSync(p, 0o600) } catch {} }
  }
}
