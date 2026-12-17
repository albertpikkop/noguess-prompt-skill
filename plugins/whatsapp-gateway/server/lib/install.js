// One-time setup helpers: a stable launcher copy and a "wa-gateway" command in
// <home>/bin, MCP registration for Codex and Claude Code, and the Codex skill copy.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { paths as getPaths, ensurePrivateDir } from './paths.js'
import { SERVER_ROOT } from './runtime.js'

const LAUNCH_ITEMS = ['package.json', 'package-lock.json', 'lib', 'bin', 'src']

export function launcherDir() { return path.join(getPaths().home, 'launcher') }
export function launcherBin() { return path.join(launcherDir(), 'bin', 'wa-gateway.js') }
export function binDir() { return path.join(getPaths().home, 'bin') }

// Copy the zero-dependency launcher to a stable folder and write the wa-gateway command.
export function installLauncher() {
  const dest = launcherDir()
  if (path.resolve(SERVER_ROOT) !== path.resolve(dest)) {
    const tmp = `${dest}.tmp-${process.pid}`
    fs.rmSync(tmp, { recursive: true, force: true })
    fs.mkdirSync(tmp, { recursive: true })
    for (const item of LAUNCH_ITEMS) {
      const src = path.join(SERVER_ROOT, item)
      if (fs.existsSync(src)) fs.cpSync(src, path.join(tmp, item), { recursive: true })
    }
    fs.rmSync(dest, { recursive: true, force: true })
    fs.renameSync(tmp, dest)
  }
  const bin = ensurePrivateDir(binDir())
  const js = launcherBin()
  fs.writeFileSync(path.join(bin, 'wa-gateway'), `#!/bin/sh\nexec node "${js}" "$@"\n`, { mode: 0o700 })
  fs.writeFileSync(path.join(bin, 'wa-gateway.cmd'), `@echo off\r\nnode "${js}" %*\r\n`)
  return { launcher: js, command: path.join(bin, process.platform === 'win32' ? 'wa-gateway.cmd' : 'wa-gateway') }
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

// Remove one [table] (and its sub-tables) from a TOML text, line by line.
export function dropTomlTable(text, name) {
  const out = []
  let skipping = false
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*\[([^\]]+)\]\s*$/)
    if (m) skipping = m[1].trim() === name || m[1].trim().startsWith(`${name}.`)
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}

export function codexHome() { return process.env.CODEX_HOME || path.join(os.homedir(), '.codex') }

export function registerCodex(js = launcherBin()) {
  if (has('codex')) {
    run('codex', ['mcp', 'remove', 'whatsapp'])
    const r = run('codex', ['mcp', 'add', 'whatsapp', '--', 'node', q(js), 'mcp'])
    if (r.ok) return { ok: true, how: 'codex mcp add' }
  }
  // No codex CLI on PATH (the desktop app only): write the entry into ~/.codex/config.toml.
  const file = path.join(codexHome(), 'config.toml')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  text = dropTomlTable(text, 'mcp_servers.whatsapp')
  const esc = js.replace(/\\/g, '\\\\')
  text = `${text.trimEnd()}\n\n[mcp_servers.whatsapp]\ncommand = "node"\nargs = ["${esc}", "mcp"]\nstartup_timeout_sec = 30\ntool_timeout_sec = 180\n`
  fs.writeFileSync(file, text.trimStart())
  return { ok: true, how: `wrote ${file}` }
}

export function registerClaude(js = launcherBin()) {
  if (!has('claude')) return { ok: false, how: 'claude CLI not found' }
  run('claude', ['mcp', 'remove', '--scope', 'user', 'whatsapp'])
  const r = run('claude', ['mcp', 'add', '--scope', 'user', 'whatsapp', '--', 'node', q(js), 'mcp'])
  return { ok: r.ok, how: r.ok ? 'claude mcp add --scope user' : r.out }
}

export function installCodexSkill() {
  const src = path.resolve(SERVER_ROOT, '..', 'skills', 'whatsapp-gateway')
  if (!fs.existsSync(path.join(src, 'SKILL.md'))) return { ok: false, how: 'skill folder not found next to the server' }
  const dest = path.join(codexHome(), 'skills', 'whatsapp-gateway')
  fs.rmSync(dest, { recursive: true, force: true })
  fs.cpSync(src, dest, { recursive: true })
  return { ok: true, how: dest }
}
