// config.json: the owner's switches. Sending is OFF until the owner turns it on.
import fs from 'node:fs'
import { paths, writePrivateFile } from './paths.js'

// Bumped when a stored setting must be moved once. 2: the old default daily cap of 40 became 0
// (no cap), so the owner's own chat and normal conversations are not stopped for the day.
export const CONFIG_VERSION = 2
const OLD_DEFAULT_CAP = 40

export const DEFAULTS = Object.freeze({
  configVersion: CONFIG_VERSION,
  sending: {
    enabled: false,
    // 0 means no daily cap. The owner may set one; it never counts their own chat.
    dailyCap: 0,
    minDelaySeconds: 4,
    maxDelaySeconds: 12,
    typing: true,
    // Empty means any chat. Put phone numbers, chat ids or group ids here to allow only those.
    allowedChats: [],
  },
  media: {
    autoDownload: true,
    maxAutoDownloadMB: 16,
    folder: '', // empty: <home>/media
  },
  history: {
    syncFullHistory: true,
  },
  ffmpegPath: 'ffmpeg',
  ffprobePath: 'ffprobe',
  logLevel: 'info',
})

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over
  const out = { ...base }
  for (const [k, v] of Object.entries(over || {})) out[k] = k in base ? merge(base[k], v) : v
  return out
}

function readRaw(file) {
  if (!fs.existsSync(file)) return undefined
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) {
    throw new Error(`config.json is not valid JSON (${file}): ${e.message}`)
  }
}

export function loadConfig(file = paths().config) {
  const raw = readRaw(file)
  return merge(structuredClone(DEFAULTS), raw ?? {})
}

export function saveConfig(cfg, file = paths().config) {
  writePrivateFile(file, JSON.stringify(cfg, null, 2) + '\n')
}

const isPlainObject = v => typeof v === 'object' && v !== null && !Array.isArray(v)

// The owner's file with one-time moves applied, or null when nothing needs to change. Only the
// keys named here change; everything else the owner wrote is kept as it is.
export function migrate(raw) {
  if (!isPlainObject(raw) || Number(raw.configVersion) >= CONFIG_VERSION) return null
  const out = { ...raw, configVersion: CONFIG_VERSION }
  if (isPlainObject(raw.sending) && raw.sending.dailyCap === OLD_DEFAULT_CAP) {
    out.sending = { ...raw.sending, dailyCap: 0 }
  }
  return out
}

// Move an existing config.json forward once; a missing file is left missing. Throws on
// unreadable JSON (the file is not touched). A failed write leaves the old file whole.
export function migrateConfig(file = paths().config) {
  const raw = readRaw(file)
  if (raw === undefined) return false
  const moved = migrate(raw)
  if (!moved) return false
  try { saveConfig(moved, file) } catch (e) {
    process.stderr.write(`config.json not updated (${e.message}); will try again next start.\n`)
    return false
  }
  return true
}

// Write the defaults once, so the owner has a file to read and edit, and move an older file
// forward once (on install, MCP start and service start). Unreadable JSON is refused, untouched.
export function ensureConfig(file = paths().config) {
  if (!fs.existsSync(file)) saveConfig(structuredClone(DEFAULTS), file)
  else migrateConfig(file)
  return loadConfig(file)
}
