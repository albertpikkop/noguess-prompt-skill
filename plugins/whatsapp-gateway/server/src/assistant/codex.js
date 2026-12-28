// Finding the student's own Codex and running it. No shell is used, so a home folder with a space
// in it needs no quoting: on Windows an npm "codex.cmd" is run as node + its codex.js.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

function candidates({ platform, env, home }) {
  const dirs = String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter(Boolean)
  if (platform === 'win32') {
    const appData = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming')
    const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local')
    dirs.push(path.win32.join(appData, 'npm'), path.win32.join(local, 'Programs', 'codex'), path.win32.join(local, 'OpenAI', 'Codex', 'bin'))
    return dirs.flatMap(d => ['codex.exe', 'codex.cmd'].map(n => path.win32.join(d, n)))
  }
  dirs.push('/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.npm-global', 'bin'), path.join(home, '.local', 'bin'), '/Applications/Codex.app/Contents/Resources')
  return dirs.map(d => path.join(d, 'codex'))
}

// How to start this Codex: { command, prefix } or null.
export function launchFor(file, { platform = process.platform, node = process.execPath, exists = fs.existsSync } = {}) {
  if (platform === 'win32' && /\.cmd$/i.test(file)) {
    const js = path.win32.join(path.win32.dirname(file), 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
    return exists(js) ? { command: node, prefix: [js], file } : null
  }
  return { command: file, prefix: [], file }
}

export function findCodex({ settings = {}, platform = process.platform, env = process.env, home = os.homedir(), exists = fs.existsSync } = {}) {
  const list = settings.codexPath ? [settings.codexPath] : candidates({ platform, env, home })
  for (const file of list) {
    if (!exists(file)) continue
    const l = launchFor(file, { platform, exists })
    if (l) return l
  }
  return null
}

// Run a program with arguments (no shell), stdin text, a time limit. Resolves { code, stdout, stderr }.
// On Windows a .cmd starts node, which starts codex.exe: killing the first leaves the others
// running and holding the output pipes, so the whole tree is stopped with taskkill /T /F, and the
// answer comes from 'exit' when 'close' does not follow (a grandchild still holds a pipe).
export const CLOSE_GRACE_MS = 2000

export function stopTree(child, { platform = process.platform, spawnFn = spawn } = {}) {
  if (platform === 'win32' && child.pid) {
    try {
      spawnFn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill())
      return
    } catch {}
  }
  child.kill()
}

export function runProgram(command, args, { input = '', timeoutMs = 180000, cwd, env = process.env, platform = process.platform, spawnFn = spawn } = {}) {
  return new Promise(resolve => {
    let stdout = ''
    let stderr = ''
    let done = false
    const child = spawnFn(command, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const timer = setTimeout(() => { stderr += `\n(stopped after ${Math.round(timeoutMs / 1000)} s)`; stopTree(child, { platform, spawnFn }) }, timeoutMs)
    let grace = null
    const end = r => { if (!done) { done = true; clearTimeout(timer); clearTimeout(grace); resolve(r) } }
    child.on('exit', code => { grace = setTimeout(() => end({ code: code ?? -1, stdout, stderr }), CLOSE_GRACE_MS) })
    child.stdout.on('data', d => { stdout += d; if (stdout.length > 2e6) stdout = stdout.slice(-1e6) })
    child.stderr.on('data', d => { stderr += d; if (stderr.length > 2e6) stderr = stderr.slice(-1e6) })
    child.on('error', e => end({ code: -1, stdout, stderr: `${stderr}${e.message}` }))
    child.on('close', code => end({ code: code ?? -1, stdout, stderr }))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

// Signed in with ChatGPT (a plan), not an API key, and the plan allows the command line?
// `codex login status` exits 0 when credentials exist; the words say which kind.
export async function loginStatus(codex, run = runProgram) {
  if (!codex) return { ok: false, why: 'Codex was not found on this computer.' }
  const r = await run(codex.command, [...codex.prefix, 'login', 'status'], { timeoutMs: 30000 })
  const words = `${r.stdout}\n${r.stderr}`
  if (r.code !== 0) return { ok: false, why: 'Codex is not signed in. Open Codex and sign in with your ChatGPT account.' }
  if (/chatgpt/i.test(words)) return { ok: true, how: 'ChatGPT' }
  return { ok: false, why: 'Codex is signed in with an API key, not your ChatGPT plan. The assistant uses your plan only: run "codex logout", then sign in with ChatGPT.' }
}
