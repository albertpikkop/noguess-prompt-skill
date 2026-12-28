// Shared by the update tests: a copy of this plugin at any version, a signed release of it made
// with a throwaway key, a fake release server (in-process fetch, or a real one on 127.0.0.1),
// and fake steps for the updater that keep the service and assistant as plain values.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { packPlugin, makeManifest, signManifest, generateKeys, tagOf, bundleFile, ENVELOPE_FILE } from '../src/update/release.js'
import { REPO } from '../src/update/source.js'
import { markOwned } from '../lib/owned.js'

export const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SERVER_ITEMS = ['package.json', 'package-lock.json', 'bin', 'lib', 'src']

// A plugin folder (server + skills) at `version`, with `key` as its shipped public key.
export function pluginCopy(version, { key, edit } = {}) {
  const dir = path.join(tmpHome(), 'plugin')
  for (const item of SERVER_ITEMS) fs.cpSync(path.join(PLUGIN, 'server', item), path.join(dir, 'server', item), { recursive: true })
  fs.cpSync(path.join(PLUGIN, 'skills'), path.join(dir, 'skills'), { recursive: true })
  const pj = path.join(dir, 'server', 'package.json')
  fs.writeFileSync(pj, JSON.stringify({ ...JSON.parse(fs.readFileSync(pj, 'utf8')), version }, null, 2) + '\n')
  const keyFile = path.join(dir, 'server', 'src', 'update', 'release-key.pem')
  if (key) fs.writeFileSync(keyFile, key)
  else fs.rmSync(keyFile, { force: true })
  edit?.(dir)
  return dir
}

export function makeRelease(pluginDir, privateKey) {
  const version = JSON.parse(fs.readFileSync(path.join(pluginDir, 'server', 'package.json'), 'utf8')).version
  const bundle = packPlugin(pluginDir)
  const envelope = signManifest(makeManifest({ version, bundle }), privateKey)
  return { version, tag: tagOf(version), bundle, envelope: Buffer.from(JSON.stringify(envelope)) }
}

// Files a release server serves, by path: the release list and each release's two assets.
export function releaseFiles(releases, extra = []) {
  const files = { [`/repos/${REPO}/releases?per_page=30`]: Buffer.from(JSON.stringify([...extra, ...releases.map(r => ({ tag_name: r.tag, draft: false, prerelease: false }))])) }
  for (const r of releases) {
    files[`/${REPO}/releases/download/${r.tag}/${ENVELOPE_FILE}`] = r.envelope
    files[`/${REPO}/releases/download/${r.tag}/${bundleFile(r.version)}`] = r.bundle
  }
  return files
}

export const LOCAL = 'http://127.0.0.1:47999'

// An in-process fetch over those files. cutBundle: the bundle stops halfway (no internet).
export function fakeFetch(files, { cutBundle = false, offline = false } = {}) {
  const seen = []
  const f = async url => {
    seen.push(url)
    if (offline) throw new TypeError('fetch failed')
    const p = url.slice(LOCAL.length)
    const body = files[p]
    if (!body) return new Response('missing', { status: 404 })
    if (cutBundle && p.endsWith('.bundle.gz')) {
      const half = body.subarray(0, Math.floor(body.length / 2))
      const stream = new ReadableStream({ start(c) { c.enqueue(half); c.error(new TypeError('terminated')) } })
      return new Response(stream, { status: 200, headers: { 'content-length': String(body.length) } })
    }
    return new Response(body, { status: 200 })
  }
  f.seen = seen
  return f
}

// A real server on 127.0.0.1 for the processes the end-to-end round starts.
export function serveReleases(files, { cutBundle = false } = {}) {
  const state = { files, cutBundle, hits: [] }
  const server = http.createServer((req, res) => {
    state.hits.push(req.url)
    const body = state.files[req.url]
    if (!body) { res.writeHead(404); return res.end('missing') }
    if (state.cutBundle && req.url.endsWith('.bundle.gz')) {
      res.writeHead(200, { 'content-length': body.length })
      res.write(body.subarray(0, Math.floor(body.length / 2)))
      return res.destroy()
    }
    res.writeHead(200, { 'content-length': body.length })
    res.end(body)
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ state, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r)) })))
}

// A gateway folder with an installed launcher at `version` (only what the updater looks at).
export function fakeHome(version) {
  const root = tmpHome()
  const home = path.join(root, 'Student Home', '.whatsapp-gateway')
  const launcher = path.join(home, 'launcher')
  fs.mkdirSync(path.join(launcher, 'src'), { recursive: true })
  fs.writeFileSync(path.join(launcher, 'package.json'), JSON.stringify({ name: 'whatsapp-gateway', version }))
  markOwned(launcher)
  const codex = path.join(root, 'Student Home', '.codex')
  fs.mkdirSync(path.join(codex, 'skills', 'whatsapp-gateway'), { recursive: true })
  fs.writeFileSync(path.join(codex, 'skills', 'whatsapp-gateway', 'SKILL.md'), `old skill ${version}`)
  markOwned(path.join(codex, 'skills', 'whatsapp-gateway'))
  // The owner's own things, which an update must never change.
  const own = { 'assistant/settings.json': '{"enabled":true,"name":"Test Helper"}', 'assistant/memory.md': '# memory\n- a rule\n', 'assistant/sheets.json': '[]', 'config.json': '{"sending":{"enabled":false}}', 'auth/creds.json': '{"x":1}' }
  for (const [rel, text] of Object.entries(own)) { fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true }); fs.writeFileSync(path.join(home, rel), text) }
  return { home, launcher, codex, own }
}

export function ownUnchanged(home, own) {
  return Object.entries(own).every(([rel, text]) => fs.readFileSync(path.join(home, rel), 'utf8') === text)
}

// The service and assistant as values. Each new launcher's package.json decides what happens:
// "breaks": "assistant" | "service" | "sending" | "link" makes that part fail on that version.
export function fakeOps(home, { linked = true, state = 'open', sending = false, assistant = true } = {}) {
  const launcher = path.join(home, 'launcher')
  const pkg = () => { try { return JSON.parse(fs.readFileSync(path.join(launcher, 'package.json'), 'utf8')) } catch { return {} } }
  const w = { service: { up: true, version: pkg().version, pid: 100 }, st: { linked, state, sending }, asst: null, beat: 0, busy: false, calls: [] }
  const startA = () => { w.calls.push('startAssistant'); w.asst = pkg().breaks === 'assistant' ? null : { pid: 200 + w.calls.length, version: `${pkg().version}-id` }; return { ok: !!w.asst, out: '' } }
  if (assistant) startA()
  return {
    w,
    sleep: async () => {},
    log: () => {},
    launcherVersion: () => `${pkg().version}-id`,
    assistantOn: () => assistant,
    assistantBusy: () => w.busy,
    assistantRunning: () => (w.asst ? { ...w.asst, heartbeat: String(++w.beat) } : null),
    stopAssistant: async () => { w.calls.push('stopAssistant'); w.asst = null },
    startAssistant: startA,
    serviceInfo: async () => ({ ...w.service }),
    status: async () => ({ ...w.st }),
    restartService: () => {
      w.calls.push('restartService')
      const p = pkg()
      w.service = p.breaks === 'service' ? { up: false } : { up: true, version: p.version, pid: w.service.pid + 1 }
      w.st = { ...w.st, sending: p.breaks === 'sending' ? true : sending, state: p.breaks === 'link' ? 'connecting' : state }
      return { ok: w.service.up, out: '' }
    },
    prepareApp: () => { w.calls.push('prepareApp'); return { ok: !w.npmOffline, out: w.npmOffline ? 'npm ERR! network' : '' } },
    quickCheck: () => (pkg().breaks === 'check' ? 1 : 3),
    endExtraServices: () => { w.calls.push('endExtraServices'); return [] },
  }
}

export function newKeys() { return generateKeys() }
