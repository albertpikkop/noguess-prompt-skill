// Puts the login starter (login-start.mjs) in <gateway folder>/bin, outside the launcher folder
// an update swaps, and returns its path for the login entry (autostart.js).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gatewayHome, ensurePrivateDir, writePrivateFile } from '../../lib/paths.js'

export const LOGIN_STARTER = 'wa-login.mjs'
const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'login-start.mjs')

export function installLoginStarter(home = gatewayHome()) {
  const file = path.join(ensurePrivateDir(path.join(home, 'bin')), LOGIN_STARTER)
  const text = fs.readFileSync(TEMPLATE, 'utf8')
  let cur = null
  try { cur = fs.readFileSync(file, 'utf8') } catch {}
  if (cur !== text) writePrivateFile(file, text)
  return file
}
