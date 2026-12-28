// A release is accepted only with a good signature from the shipped key, only when it is newer
// than everything installed or tried before, and only with safe paths. Throwaway keys only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { tmpHome } from './helpers.js'
import { packPlugin, makeManifest, signManifest, verifyEnvelope, acceptable, checkBundle, unpackBundle, generateKeys, shippedKey, BUNDLE_FORMAT } from '../src/update/release.js'
import { compareVersions, maxVersion } from '../src/update/semver.js'

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const keys = generateKeys()
const bundle = packPlugin(PLUGIN)

function release(version, k = keys) {
  return signManifest(makeManifest({ version, bundle }), k.privateKey)
}

test('versions compare as numbers', () => {
  assert.ok(compareVersions('0.10.0', '0.9.9') > 0)
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0)
  assert.ok(compareVersions('nonsense', '0.0.1') < 0)
  assert.equal(maxVersion('0.2.0', '0.10.1', 'x'), '0.10.1')
})

test('a signed release checks against its key; any other key or a changed byte is refused', () => {
  const env = release('9.0.0')
  assert.equal(verifyEnvelope(JSON.stringify(env), keys.publicKey).version, '9.0.0')
  assert.throws(() => verifyEnvelope(env, generateKeys().publicKey), /signature does not match/)
  const tampered = { ...env, manifest: env.manifest.replace('9.0.0', '9.0.1') }
  assert.throws(() => verifyEnvelope(tampered, keys.publicKey), /signature does not match/)
  assert.throws(() => verifyEnvelope({ manifest: env.manifest, signature: '' }, keys.publicKey), /signature/)
  assert.throws(() => verifyEnvelope('not json', keys.publicKey), /not JSON/)
  assert.throws(() => verifyEnvelope(env, null), /no release key/)
})

test('a signed manifest with a wrong name, tag or bundle entry is refused', () => {
  const m = makeManifest({ version: '9.0.0', bundle })
  for (const bad of [{ ...m, name: 'other' }, { ...m, tag: 'wa-gateway-v1.0.0' }, { ...m, bundle: { ...m.bundle, file: '../x' } }, { ...m, version: '9.0.0-beta' }]) {
    assert.throws(() => verifyEnvelope(signManifest(bad, keys.privateKey), keys.publicKey), /not sound|not for/)
  }
})

test('an older or the same signed release is not installed again (replay)', () => {
  const m = verifyEnvelope(release('0.3.0'), keys.publicKey)
  assert.throws(() => acceptable(m, { floor: '0.3.0' }), /not newer/)
  assert.throws(() => acceptable(m, { floor: '0.4.0' }), /not newer/)
  assert.throws(() => acceptable(m, { floor: '0.2.0', refused: ['0.3.0'] }), /failed before/)
  assert.equal(acceptable(m, { floor: '0.2.9' }).version, '0.3.0')
})

test('the bundle must match the signed hash and size, and unpacks the server and the skill', () => {
  const m = makeManifest({ version: '9.0.0', bundle })
  assert.throws(() => checkBundle(Buffer.concat([bundle, Buffer.from('x')]), m), /does not match/)
  assert.throws(() => checkBundle(bundle.subarray(0, bundle.length - 1), m), /does not match/)
  const dest = path.join(tmpHome(), 'staged')
  checkBundle(bundle, m)
  const r = unpackBundle(bundle, dest)
  assert.equal(r.version, JSON.parse(fs.readFileSync(path.join(PLUGIN, 'server', 'package.json'), 'utf8')).version)
  assert.ok(fs.existsSync(path.join(dest, 'server', 'src', 'assistant', 'daemon.js')))
  assert.ok(fs.existsSync(path.join(dest, 'skills', 'whatsapp-gateway', 'SKILL.md')))
  assert.ok(!fs.existsSync(path.join(dest, 'server', 'test')))
  assert.ok(!fs.existsSync(path.join(dest, 'server', 'node_modules')))
})

test('a bundle with a path outside its folder is refused before anything is written', () => {
  const evil = p => gzipSync(Buffer.from(JSON.stringify({ format: BUNDLE_FORMAT, files: [
    { path: 'server/package.json', data: Buffer.from('{"version":"9.0.0"}').toString('base64') },
    { path: 'server/src/assistant/daemon.js', data: '' },
    { path: p, data: Buffer.from('x').toString('base64') },
  ] })))
  for (const p of ['../outside.txt', 'server/../../x', '/etc/x', 'server\\..\\x', 'other/x', 'server//x', 'C:/x', 'server/./x']) {
    const dest = path.join(tmpHome(), 'staged')
    assert.throws(() => unpackBundle(evil(p), dest), /not allowed/, p)
    assert.ok(!fs.existsSync(dest), p)
  }
  assert.throws(() => unpackBundle(Buffer.from('nope'), path.join(tmpHome(), 's')), /cannot be read/)
})

test('this version ships no release key until the owner adds one (then it never updates)', () => {
  assert.equal(shippedKey(path.join(tmpHome(), 'missing.pem')), null)
})
