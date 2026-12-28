// One-time setup helpers: a stable launcher copy and a "wa-gateway" command in
// <home>/bin, MCP registration for Codex and Claude Code, and the Codex skill copy.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { paths as getPaths, ensurePrivateDir } from './paths.js'
import { SERVER_ROOT } from './runtime.js'
import { makeOwnedDir, markOwned, removeOwned } from './owned.js'
import { upsertTable } from './toml-edit.js'

export const MCP_NAME = 'whatsapp-gateway'

const LAUNCH_ITEMS = ['package.json', 'package-lock.json', 'lib', 'bin', 'src']

export function launcherDir() { return path.join(getPaths().home, 'launcher') }
export function launcherBin() { return path.join(launcherDir(), 'bin', 'wa-gateway.js') }
export function binDir() { return path.join(getPaths().home, 'bin') }

// Copy the zero-dependency launcher to a stable folder and write the wa-gateway command.
export function installLauncher() {
  const dest = launcherDir()
  const root = getPaths().home
  if (path.resolve(SERVER_ROOT) !== path.resolve(dest)) {
    ensurePrivateDir(root)
    const tmp = `${dest}.tmp-${process.pid}-${Date.now()}`
    makeOwnedDir(tmp)
    for (const item of LAUNCH_ITEMS) {
      const src = path.join(SERVER_ROOT, item)
      if (fs.existsSync(src)) fs.cpSync(src, path.join(tmp, item), { recursive: true })
    }
    const old = removeOwned(dest, root)
    if (old.reason) {
      removeOwned(tmp, root)
      throw new Error(`Not replacing the launcher: ${old.reason}. Move it away, then run this again.`)
    }
    fs.renameSync(tmp, dest)
  }
  const bin = ensurePrivateDir(binDir())
  const js = launcherBin()
  fs.writeFileSync(path.join(bin, 'wa-gateway'), `#!/bin/sh\nexec node "${js}" "$@"\n`, { mode: 0o700 })
  // Windows: the path relative to the .cmd file itself (%~dp0), so a user name in another script
  // (cmd reads a .cmd file in the old OEM code page) cannot garble it.
  const viaCmd = target => (path.isAbsolute(path.relative(bin, target)) ? target : `%~dp0${path.relative(bin, target)}`)
  fs.writeFileSync(path.join(bin, 'wa-gateway.cmd'), `@echo off\r\nnode "${viaCmd(js)}" %*\r\n`)
  // The owner's own assistant in their self-chat (off until Codex switches it on).
  const ajs = path.join(launcherDir(), 'bin', 'wa-assistant.js')
  fs.writeFileSync(path.join(bin, 'wa-assistant'), `#!/bin/sh\nexec node "${ajs}" "$@"\n`, { mode: 0o700 })
  fs.writeFileSync(path.join(bin, 'wa-assistant.cmd'), `@echo off\r\nnode "${viaCmd(ajs)}" %*\r\n`)
  refreshAssistant()
  return { launcher: js, command: path.join(bin, process.platform === 'win32' ? 'wa-gateway.cmd' : 'wa-gateway'), assistant: path.join(bin, process.platform === 'win32' ? 'wa-assistant.cmd' : 'wa-assistant') }
}

// A switched-on assistant that runs older code is restarted on the new code; one that is off
// stays off. In the background: the installer does not wait for it.
function refreshAssistant() {
  import('../src/assistant/control.js').then(c => c.ensureIfOn()).catch(e => process.stderr.write(`assistant: ${e.message}\n`))
}

function has(cmd) {
  const r = spawnSync(cmd, ['--version'], { shell: process.platform === 'win32', stdio: 'ignore', windowsHide: true })
  return r.status === 0
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { shell: process.platform === 'win32', encoding: 'utf8', windowsHide: true })
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() }
}

const q = s => (process.platform === 'win32' && /\s/.test(s) ? `"${s}"` : s)

export function codexHome() { return process.env.CODEX_HOME || path.join(os.homedir(), '.codex') }

export function codexBlock(js) {
  return ['command = "node"', `args = [${JSON.stringify(js)}, "mcp"]`, 'startup_timeout_sec = 30', 'tool_timeout_sec = 180']
}

// Add or update only our [mcp_servers.whatsapp-gateway] table in Codex's config.toml, in place.
// Every other byte stays as it was; a timestamped backup is kept; a file we cannot read is
// refused and left alone. The codex CLI is not used, so nothing else in the file is rewritten.
export function registerCodex(js = launcherBin(), { now = new Date() } = {}) {
  const file = path.join(codexHome(), 'config.toml')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const exists = fs.existsSync(file)
  const before = exists ? fs.readFileSync(file, 'utf8') : ''
  let after
  try {
    after = upsertTable(before, ['mcp_servers', MCP_NAME], codexBlock(js))
  } catch (e) {
    return { ok: false, how: `refused to edit ${file}: ${e.message}. Add this yourself:\n[mcp_servers.${MCP_NAME}]\n${codexBlock(js).join('\n')}` }
  }
  if (after === before) return { ok: true, how: `${file} already up to date` }
  let backup = null
  if (exists) {
    backup = `${file}.bak-${now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}`
    fs.copyFileSync(file, backup)
  }
  const tmp = `${file}.wa-gateway-${process.pid}.tmp`
  const mode = exists ? fs.statSync(file).mode & 0o777 : 0o600
  fs.writeFileSync(tmp, after, { mode })
  fs.renameSync(tmp, file)
  return { ok: true, how: `updated [mcp_servers.${MCP_NAME}] in ${file}`, backup }
}

export function registerClaude(js = launcherBin()) {
  if (!has('claude')) return { ok: false, how: 'claude CLI not found' }
  run('claude', ['mcp', 'remove', '--scope', 'user', MCP_NAME])
  const r = run('claude', ['mcp', 'add', '--scope', 'user', MCP_NAME, '--', 'node', q(js), 'mcp'])
  return { ok: r.ok, how: r.ok ? 'claude mcp add --scope user' : r.out }
}

export function installCodexSkill() {
  const src = path.resolve(SERVER_ROOT, '..', 'skills', 'whatsapp-gateway')
  if (!fs.existsSync(path.join(src, 'SKILL.md'))) return { ok: false, how: 'skill folder not found next to the server' }
  const skills = path.join(codexHome(), 'skills')
  const dest = path.join(skills, 'whatsapp-gateway')
  fs.mkdirSync(skills, { recursive: true })
  const old = removeOwned(dest, skills)
  if (old.reason) return { ok: false, how: `skipped the skill: ${old.reason}` }
  fs.cpSync(src, dest, { recursive: true })
  markOwned(dest)
  return { ok: true, how: dest }
}
