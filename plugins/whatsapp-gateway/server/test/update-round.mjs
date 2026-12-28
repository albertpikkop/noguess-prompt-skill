// The self-update for real on this computer, in a throwaway home with a space in its path: the old
// version installed as a student has it (service running, unlinked; assistant on with a fake
// Codex), releases signed with a throwaway key served from 127.0.0.1. Then:
//   1. the running assistant updates itself (old to new), nothing of the owner changes
//   2. a release whose assistant cannot start goes back by itself
//   3. a bad signature is refused
//   4. no internet halfway through the download changes nothing
//   5. the computer goes off halfway; at the next login it goes back by itself, then updates
// Never links WhatsApp, never sends a message, never uses the real ~/.whatsapp-gateway or ~/.codex.
//   node test/update-round.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pluginCopy, makeRelease, releaseFiles, serveReleases, newKeys } from './update-helpers.js'
import { appId } from '../lib/runtime.js'
import { processesUsing } from '../src/assistant/upgrade.js'
import { autostartFile } from '../src/assistant/autostart.js'

const t0 = Date.now()
const say = m => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s ${m}`)
const fail = m => { console.log(`FAIL ${m}`); cleanup(); process.exit(1) }
const ok = (cond, m) => (cond ? say(`ok   ${m}`) : fail(m))
const sleep = ms => new Promise(r => setTimeout(r, ms))

// On a Mac the temp folder is behind a link (/var -> /private/var): kept so, on purpose.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-update-round-'))
const home = path.join(root, 'Student Home')
const W = path.join(home, '.whatsapp-gateway')
const L = path.join(W, 'launcher')
fs.mkdirSync(home, { recursive: true })
const keys = newKeys()
const npmCache = path.join(os.tmpdir(), 'wa-update-round-npm-cache')

const server = await serveReleases({})
const env = {
  ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), XDG_CONFIG_HOME: path.join(home, '.config'),
  WA_GATEWAY_HOME: W, CODEX_HOME: path.join(home, '.codex'), WA_GATEWAY_UPDATE_SOURCE: server.url, npm_config_cache: npmCache,
  // A cached install is quick; a real one takes longer than the service's 5 s keep-alive, which is
  // what broke the public 0.2.0 -> 0.2.1 update. Every install in this round is made that slow.
  WA_GATEWAY_UPDATE_TEST_SLOW_PREPARE_MS: '7000',
}
delete env.WA_GATEWAY_APP_DIR

// Never a blocking child: the release server runs in this same process and must keep answering.
const node = (args, extra = {}, timeout = 600000) => new Promise(resolve => {
  const c = spawn(process.execPath, args, { env: { ...env, ...extra }, cwd: root, windowsHide: true })
  let stdout = '', stderr = ''
  c.stdout.on('data', d => { stdout += d })
  c.stderr.on('data', d => { stderr += d })
  const t = setTimeout(() => c.kill(), timeout)
  c.on('close', status => { clearTimeout(t); resolve({ status, stdout, stderr }) })
})
const json = rel => { try { return JSON.parse(fs.readFileSync(path.join(W, rel), 'utf8')) } catch { return null } }
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
const launcherVersion = () => JSON.parse(fs.readFileSync(path.join(L, 'package.json'), 'utf8')).version
const state = () => json('.update/state.json') || {}
const services = () => processesUsing(path.join(W, 'app')).filter(p => /service(-main)?\.js/.test(p.command))

function cleanup() {
  for (const f of ['service.json', 'assistant/run.json']) { const r = json(f); if (r?.pid) { try { process.kill(r.pid) } catch {} } }
  for (const p of services()) { try { process.kill(p.pid) } catch {} }
  server.close()
}

async function waitFor(what, fn, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(1000) }
  fail(`timed out waiting: ${what}\n${fs.existsSync(path.join(W, '.update/update.log')) ? fs.readFileSync(path.join(W, '.update/update.log'), 'utf8').slice(-3000) : ''}\n${fs.existsSync(path.join(W, '.update/update.out.log')) ? fs.readFileSync(path.join(W, '.update/update.out.log'), 'utf8').slice(-2000) : ''}`)
}

async function healthyOn(version) {
  const s = json('service.json')
  if (!s || s.version !== version || !alive(s.pid)) return null
  const r = await node([path.join(L, 'bin', 'wa-gateway.js'), 'status'], {}, 30000)
  return r.status === 0 && /"state": "unlinked"/.test(r.stdout) ? s : null
}

function assistantOn(version) {
  const r = json('assistant/run.json')
  return r && alive(r.pid) && r.version === appId(L) && launcherVersion() === version ? r : null
}

function fakeCodex() {
  const fake = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'fixtures', 'fake-codex.mjs')
  if (process.platform === 'win32') {
    const bin = path.join(home, 'npm', 'node_modules', '@openai', 'codex', 'bin')
    fs.mkdirSync(bin, { recursive: true })
    fs.copyFileSync(fake, path.join(bin, 'codex.js'))
    fs.writeFileSync(path.join(bin, 'package.json'), '{"type":"module"}')
    fs.writeFileSync(path.join(home, 'npm', 'codex.cmd'), '@echo off\r\nnode "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
    return path.join(home, 'npm', 'codex.cmd')
  }
  const f = path.join(home, 'codex')
  fs.writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`, { mode: 0o755 })
  return f
}

const release = (v, edit, privateKey = keys.privateKey) => makeRelease(pluginCopy(v, { key: keys.publicKey, edit }), privateKey)
const serve = (...rels) => { server.state.files = releaseFiles(rels) }
const runNow = async (extra = {}) => { const r = await node([path.join(L, 'src', 'update', 'run.js'), '--now'], extra); try { return JSON.parse(r.stdout.trim().split('\n').pop()) } catch { return { result: 'no-output', out: r.stdout + r.stderr, status: r.status } } }

try {
  // 0. The old version, installed the way the installer does it, with the assistant on.
  const old = pluginCopy('9.0.0', { key: keys.publicKey })
  let r = await node([path.join(old, 'server', 'bin', 'wa-gateway.js'), 'install', '--codex'])
  ok(r.status === 0, `old 9.0.0 installed (${r.stderr.slice(-300)})`)
  const s0 = await waitFor('the old service', () => healthyOn('9.0.0'), 60000)
  fs.mkdirSync(path.join(W, 'assistant'), { recursive: true })
  fs.writeFileSync(path.join(W, 'assistant', 'settings.json'), JSON.stringify({ voice: { autoSetup: false } }))
  r = await node([path.join(L, 'bin', 'wa-assistant.js'), 'on', '--name', 'Test Helper', '--codex', fakeCodex()], {}, 120000)
  ok(r.status === 0, `assistant on (${(r.stdout + r.stderr).slice(-300)})`)
  const a0 = await waitFor('the old assistant', () => assistantOn('9.0.0'), 60000)
  const own = ['assistant/settings.json', 'assistant/memory.md', 'config.json'].map(f => [f, fs.readFileSync(path.join(W, f), 'utf8')])
  const unchanged = () => own.every(([f, t]) => fs.readFileSync(path.join(W, f), 'utf8') === t)

  // 1. The assistant's own daily look finds 9.1.0 and installs it while it runs.
  serve(release('9.1.0'))
  await waitFor('the assistant updated itself', () => state().last?.result === 'updated' || (state().last && fail(`last: ${JSON.stringify(state().last)}`)), 600000)
  const s1 = await waitFor('the new service', () => healthyOn('9.1.0'), 60000)
  const a1 = await waitFor('the new assistant', () => assistantOn('9.1.0'), 60000)
  ok(s1.pid !== s0.pid && !alive(s0.pid), `service restarted on 9.1.0 (pid ${s0.pid} -> ${s1.pid})`)
  ok(a1.pid !== a0.pid && !alive(a0.pid), `assistant restarted on 9.1.0 (pid ${a0.pid} -> ${a1.pid})`)
  ok(services().length === 1, `exactly one service runs (${services().map(p => p.pid).join(', ')})`)
  ok(unchanged(), 'settings, memory and gateway config unchanged')
  ok(state().notice === 'I updated myself to version 9.1.0. Everything works as before.' || state().told, 'one line waits for the self-chat (WhatsApp is not linked here)')
  ok(!/"enabled": true/.test((await node([path.join(L, 'bin', 'wa-gateway.js'), 'sending', 'status'])).stdout), 'sending is still off')

  // 2. A release whose assistant cannot start: back to 9.1.0 by itself, not tried again.
  serve(release('9.2.0', dir => {
    const f = path.join(dir, 'server', 'src', 'assistant', 'daemon.js')
    fs.writeFileSync(f, `throw new Error('broken on purpose')\n${fs.readFileSync(f, 'utf8')}`)
  }))
  r = await runNow()
  ok(r.result === 'rolled-back', `broken 9.2.0 went back by itself (${JSON.stringify(r)})`)
  await waitFor('9.1.0 service after going back', () => healthyOn('9.1.0'), 60000)
  await waitFor('9.1.0 assistant after going back', () => assistantOn('9.1.0'), 60000)
  ok(state().refused?.includes('9.2.0') && (await runNow()).result === 'latest', '9.2.0 is not tried again')
  ok(unchanged(), 'owner files unchanged after going back')

  // 3. A release signed with another key is refused; nothing changes.
  serve(release('9.3.0', null, newKeys().privateKey))
  r = await runNow()
  ok(r.result === 'refused' && launcherVersion() === '9.1.0', `bad signature refused (${JSON.stringify(r)})`)
  ok(!server.state.hits.some(h => h.endsWith('9.3.0.bundle.gz')), 'the bundle of a bad release is not even downloaded')

  // 4. The internet goes away halfway through the download.
  const good = release('9.3.0')
  serve(good)
  server.state.cutBundle = true
  r = await runNow()
  ok(r.result === 'offline' && launcherVersion() === '9.1.0' && !fs.existsSync(path.join(W, '.update', 'staged-9.3.0')), `cut download changes nothing (${JSON.stringify(r)})`)
  server.state.cutBundle = false

  // 5. The computer goes off while the new version is being checked.
  r = await node([path.join(L, 'src', 'update', 'run.js'), '--now'], { WA_GATEWAY_UPDATE_TEST_CUT: 'checking' })
  ok(r.status === 99 && state().journal?.phase === 'checking' && launcherVersion() === '9.3.0', 'cut while checking 9.3.0')
  for (const p of services()) { try { process.kill(p.pid, 'SIGKILL') } catch {} }
  const ar = json('assistant/run.json'); if (ar?.pid) { try { process.kill(ar.pid, 'SIGKILL') } catch {} }
  await sleep(2000)
  // Next login: the login start runs from the (new) launcher, then the assistant undoes the update.
  r = await node([path.join(L, 'bin', 'wa-assistant.js'), 'ensure'], {}, 300000)
  ok(r.status === 0, `login start ran (${(r.stdout + r.stderr).slice(-300)})`)
  await waitFor('the undo after the power cut', () => (state().journal === null && state().last?.result === 'rolled-back' ? true : null), 300000)
  await waitFor('9.1.0 service after the power cut', () => healthyOn('9.1.0'), 90000)
  await waitFor('9.1.0 assistant after the power cut', () => assistantOn('9.1.0'), 90000)
  ok(services().length === 1, 'exactly one service runs after the power cut')
  ok(!state().refused?.includes('9.3.0'), 'a power cut does not count against the release')
  r = await runNow()
  ok(r.result === 'updated' && launcherVersion() === '9.3.0', `then 9.3.0 installs (${JSON.stringify(r)})`)
  await waitFor('9.3.0 assistant', () => assistantOn('9.3.0'), 60000)

  // 6. The computer goes off between the two renames: no launcher folder at all. The login entry
  //    runs the starter outside it, which puts the old launcher back and undoes the update.
  const entry = fs.readFileSync(autostartFile({ platform: process.platform, env, home }), 'utf8')
  ok(/wa-login\.mjs/.test(entry), 'the login entry runs the starter outside the launcher')
  serve(release('9.4.0'))
  r = await node([path.join(L, 'src', 'update', 'run.js'), '--now'], { WA_GATEWAY_UPDATE_TEST_CUT: 'between-renames' })
  ok(r.status === 99 && !fs.existsSync(L), 'cut between the two renames: no launcher folder')
  for (const p of services()) { try { process.kill(p.pid, 'SIGKILL') } catch {} }
  const ar2 = json('assistant/run.json'); if (ar2?.pid) { try { process.kill(ar2.pid, 'SIGKILL') } catch {} }
  await sleep(2000)
  r = await node([path.join(W, 'bin', 'wa-login.mjs'), 'ensure'], {}, 600000)
  ok(r.status === 0 && fs.existsSync(L), `login start put the launcher back (${(r.stdout + r.stderr).slice(-300)})`)
  await waitFor('9.3.0 service after the cut between renames', () => healthyOn('9.3.0'), 120000)
  await waitFor('9.3.0 assistant after the cut between renames', () => assistantOn('9.3.0'), 120000)
  ok(state().journal === null && services().length === 1, 'update undone, exactly one service')
  ok(unchanged(), 'owner files unchanged at the end')
  say('update round passed')
} finally {
  cleanup()
}
