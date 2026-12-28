// Start the assistant when the owner logs in to the computer. No administrator rights: a file in
// the owner's own Startup folder (Windows), LaunchAgents (Mac) or autostart (Linux). It runs
// "wa-assistant ensure", which starts the assistant only when it is switched on.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { installLoginStarter } from '../update/login.js'

const NAME = 'WhatsApp assistant'
const MAC_LABEL = 'com.whatsapp-gateway.assistant'

const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function autostartFile({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming')
    return path.win32.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', `${NAME}.cmd`)
  }
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`)
  return path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(home, '.config'), 'autostart', 'whatsapp-assistant.desktop')
}

export function autostartContent({ platform = process.platform, node = process.execPath, script }) {
  if (platform === 'win32') {
    // A minimised window shows for a moment at login while it starts the hidden assistant.
    // chcp 65001 first: cmd reads the rest as UTF-8, so a user name in Hindi or with accents works.
    return `@echo off\r\nchcp 65001 >nul\r\nstart "" /min "${node}" "${script}" ensure\r\n`
  }
  if (platform === 'darwin') {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${MAC_LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(script)}</string><string>ensure</string></array>
  <key>RunAtLoad</key><true/>
</dict></plist>
`
  }
  return `[Desktop Entry]\nType=Application\nName=${NAME}\nExec="${node}" "${script}" ensure\nX-GNOME-Autostart-enabled=true\n`
}

// The entry runs the small starter in <gateway folder>/bin (outside the launcher folder an update
// swaps), which runs `script` ensure from the launcher, or first puts a missing launcher back.
export function installAutostart({ script, ...where }) {
  const file = autostartFile(where)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  let start = script
  try { start = installLoginStarter() } catch (e) { if (!script) throw e }
  fs.writeFileSync(file, autostartContent({ ...where, script: start }))
  return file
}

export function removeAutostart(where = {}) {
  const file = autostartFile(where)
  const had = fs.existsSync(file)
  fs.rmSync(file, { force: true })
  return had
}

export function hasAutostart(where = {}) { return fs.existsSync(autostartFile(where)) }
