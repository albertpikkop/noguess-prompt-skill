// A release of the gateway: one bundle file (the plugin's server and skill, gzipped JSON) and a
// small signed manifest that names its version and the bundle's SHA-256. Ed25519 from Node's own
// crypto; the public key ships in the plugin, the private key only in the repo's release secret.
import fs from 'node:fs'
import path from 'node:path'
import { createHash, generateKeyPairSync, sign, verify, createPublicKey, createPrivateKey } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { isVersion, compareVersions } from './semver.js'

export const NAME = 'whatsapp-gateway'
export const BUNDLE_FORMAT = 'wa-gateway-bundle/1'
export const ENVELOPE_FILE = 'wa-gateway-update.json'
export const TAG_PREFIX = 'wa-gateway-v'
export const tagOf = v => `${TAG_PREFIX}${v}`
export const bundleFile = v => `wa-gateway-${v}.bundle.gz`
export const KEY_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'release-key.pem')

// What a release carries, relative to the plugin folder. Never tests, node_modules or bench.
const SERVER_ITEMS = ['package.json', 'package-lock.json', 'bin', 'lib', 'src']
const SKIP = new Set(['node_modules', '.git', '.DS_Store'])
const MAX_FILES = 4000
const MAX_BYTES = 60 * 1024 * 1024
const SAFE_PATH = /^(server|skills)(\/[A-Za-z0-9@_+.\- ]+)+$/

function walk(dir, rel, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (SKIP.has(e.name) || e.isSymbolicLink()) continue
    const p = path.join(dir, e.name)
    const r = `${rel}/${e.name}`
    if (e.isDirectory()) walk(p, r, out)
    else if (e.isFile()) out.push({ path: r, file: p })
  }
  return out
}

// The bundle bytes for a plugin folder (plugins/whatsapp-gateway). Same input, same bytes.
export function packPlugin(pluginDir) {
  const files = []
  for (const item of SERVER_ITEMS) {
    const p = path.join(pluginDir, 'server', item)
    if (!fs.existsSync(p)) continue
    if (fs.statSync(p).isDirectory()) walk(p, `server/${item}`, files)
    else files.push({ path: `server/${item}`, file: p })
  }
  const skills = path.join(pluginDir, 'skills')
  if (fs.existsSync(skills)) walk(skills, 'skills', files)
  const entries = files.filter(f => !f.path.endsWith('/release-key.private.pem')).map(f => ({
    path: f.path,
    exec: f.path.startsWith('server/bin/'),
    data: fs.readFileSync(f.file).toString('base64'),
  }))
  return gzipSync(Buffer.from(JSON.stringify({ format: BUNDLE_FORMAT, files: entries })), { level: 9 })
}

export const sha256 = buf => createHash('sha256').update(buf).digest('hex')

export function versionOfPlugin(pluginDir) {
  return JSON.parse(fs.readFileSync(path.join(pluginDir, 'server', 'package.json'), 'utf8')).version
}

export function makeManifest({ version, bundle, published = new Date().toISOString() }) {
  if (!isVersion(version)) throw new Error(`"${version}" is not a plain x.y.z version`)
  return { name: NAME, version, tag: tagOf(version), bundle: { file: bundleFile(version), sha256: sha256(bundle), size: bundle.length }, published }
}

// The signed file: the manifest as an exact string, and its signature.
export function signManifest(manifest, privateKeyPem) {
  const text = JSON.stringify(manifest)
  const signature = sign(null, Buffer.from(text), createPrivateKey(privateKeyPem)).toString('base64')
  return { manifest: text, signature }
}

export function generateKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

// The shipped public key, or null when this version has none yet (then it never updates).
export function shippedKey(file = KEY_FILE) {
  try { return fs.readFileSync(file, 'utf8') } catch { return null }
}

const fail = (msg, extra = {}) => { throw Object.assign(new Error(msg), { code: 'REFUSED', ...extra }) }

// The manifest, only when the signature checks against the key and every field is sound.
export function verifyEnvelope(raw, publicKeyPem) {
  if (!publicKeyPem) fail('no release key in this version')
  let env
  try { env = typeof raw === 'string' || Buffer.isBuffer(raw) ? JSON.parse(String(raw)) : raw } catch { fail('the update file is not JSON') }
  if (typeof env?.manifest !== 'string' || typeof env?.signature !== 'string') fail('the update file has no manifest or signature')
  let key
  try { key = createPublicKey(publicKeyPem) } catch { fail('the release key is not a valid key') }
  if (key.asymmetricKeyType !== 'ed25519') fail('the release key is not an Ed25519 key')
  const sig = Buffer.from(env.signature, 'base64')
  if (sig.length !== 64 || !verify(null, Buffer.from(env.manifest), key, sig)) fail('the signature does not match the release key')
  let m
  try { m = JSON.parse(env.manifest) } catch { fail('the signed manifest is not JSON') }
  if (m?.name !== NAME) fail('the release is not for the WhatsApp gateway')
  if (!isVersion(m.version) || m.tag !== tagOf(m.version)) fail('the release version or tag is not sound')
  const b = m.bundle || {}
  if (b.file !== bundleFile(m.version) || !/^[0-9a-f]{64}$/.test(b.sha256 || '') || !Number.isInteger(b.size) || b.size <= 0 || b.size > MAX_BYTES) fail('the bundle entry is not sound')
  return m
}

// Replay guard: only a version newer than every version installed or tried before.
export function acceptable(manifest, { floor, refused = [] }) {
  if (compareVersions(manifest.version, floor) <= 0) fail(`version ${manifest.version} is not newer than ${floor}`)
  if (refused.includes(manifest.version)) fail(`version ${manifest.version} failed before`)
  return manifest
}

export function checkBundle(buf, manifest) {
  if (buf.length !== manifest.bundle.size || sha256(buf) !== manifest.bundle.sha256) fail('the downloaded bundle does not match the signed manifest', { transient: true }) // a cut-off download too
  return buf
}

// Write the bundle's files under destDir (which must not exist yet). Every path is checked first.
export function unpackBundle(buf, destDir) {
  let doc
  try { doc = JSON.parse(gunzipSync(buf, { maxOutputLength: MAX_BYTES * 2 }).toString('utf8')) } catch { fail('the bundle cannot be read') }
  if (doc?.format !== BUNDLE_FORMAT || !Array.isArray(doc.files) || !doc.files.length || doc.files.length > MAX_FILES) fail('the bundle format is not known')
  const seen = new Set()
  for (const f of doc.files) {
    const p = f?.path
    if (typeof p !== 'string' || !SAFE_PATH.test(p) || p.split('/').some(s => s === '.' || s === '..') || seen.has(p.toLowerCase())) fail(`the bundle holds a path that is not allowed: ${String(p).slice(0, 80)}`)
    if (typeof f.data !== 'string') fail('the bundle holds a file without data')
    seen.add(p.toLowerCase())
  }
  if (!seen.has('server/package.json') || !seen.has('server/src/assistant/daemon.js')) fail('the bundle is missing the gateway')
  fs.mkdirSync(destDir, { recursive: false, mode: 0o700 })
  for (const f of doc.files) {
    const out = path.join(destDir, ...f.path.split('/'))
    fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
    fs.writeFileSync(out, Buffer.from(f.data, 'base64'), { mode: f.exec ? 0o700 : 0o600 })
  }
  return { version: versionOfPlugin(destDir) }
}
