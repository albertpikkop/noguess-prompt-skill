// config.json: the owner's switches. Sending is OFF until the owner turns it on.
import fs from 'node:fs'
import { paths, writePrivateFile } from './paths.js'

export const DEFAULTS = Object.freeze({
  sending: {
    enabled: false,
    dailyCap: 40,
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

export function loadConfig(file = paths().config) {
  let raw = {}
  if (fs.existsSync(file)) {
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) {
      throw new Error(`config.json is not valid JSON (${file}): ${e.message}`)
    }
  }
  return merge(structuredClone(DEFAULTS), raw)
}

export function saveConfig(cfg, file = paths().config) {
  writePrivateFile(file, JSON.stringify(cfg, null, 2) + '\n')
}

// Write the defaults once, so the owner has a file to read and edit.
export function ensureConfig(file = paths().config) {
  if (!fs.existsSync(file)) saveConfig(structuredClone(DEFAULTS), file)
  return loadConfig(file)
}
