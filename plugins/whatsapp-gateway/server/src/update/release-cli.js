#!/usr/bin/env node
// For the repo owner and the release workflow, never run on a student's computer.
//   node release-cli.js keygen <private key file outside the repo>
//       makes a new key pair: the public key goes into release-key.pem next to this file (commit
//       it), the private key into the given file only (put it in the repo secret, then delete it).
//       Refuses when release-key.pem is there already.
//   node release-cli.js build <out folder>
//       packs plugins/whatsapp-gateway and signs it with the private key in the environment
//       variable WA_GATEWAY_RELEASE_KEY; refuses when that key does not match release-key.pem.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateKeys, packPlugin, makeManifest, signManifest, verifyEnvelope, shippedKey, versionOfPlugin, KEY_FILE, ENVELOPE_FILE } from './release.js'

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const [cmd, target] = process.argv.slice(2)

function keygen() {
  if (!target) throw new Error('Give the file for the private key, outside the repo.')
  const out = path.resolve(target)
  if (out.startsWith(path.resolve(PLUGIN, '..', '..') + path.sep)) throw new Error('The private key file must be outside the repo.')
  if (fs.existsSync(out)) throw new Error(`${out} exists already; not overwritten.`)
  // A new public key over the one installed assistants hold would lock them all out of the next
  // release: only by hand, on purpose (delete the file first).
  if (fs.existsSync(KEY_FILE)) throw new Error(`${path.basename(KEY_FILE)} is there already (${KEY_FILE}); not overwritten. Every installed assistant trusts that key.`)
  const k = generateKeys()
  fs.writeFileSync(KEY_FILE, k.publicKey, { flag: 'wx' })
  fs.writeFileSync(out, k.privateKey, { mode: 0o600, flag: 'wx' })
  process.stdout.write(`Public key written to ${KEY_FILE} (commit it).\nPrivate key written to ${out} only.\n`)
}

function build() {
  if (!target) throw new Error('Give the output folder.')
  const priv = process.env.WA_GATEWAY_RELEASE_KEY
  if (!priv) throw new Error('WA_GATEWAY_RELEASE_KEY is not set.')
  const pub = shippedKey()
  if (!pub) throw new Error(`${KEY_FILE} is missing: run keygen first and commit the public key.`)
  const version = versionOfPlugin(PLUGIN)
  const bundle = packPlugin(PLUGIN)
  const manifest = makeManifest({ version, bundle })
  const envelope = signManifest(manifest, priv)
  verifyEnvelope(envelope, pub) // the secret must match the key the students have
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(path.join(target, manifest.bundle.file), bundle)
  fs.writeFileSync(path.join(target, ENVELOPE_FILE), JSON.stringify(envelope, null, 2) + '\n')
  process.stdout.write(`${manifest.tag} ${manifest.bundle.file} ${manifest.bundle.size} bytes sha256 ${manifest.bundle.sha256}\n`)
}

try {
  if (cmd === 'keygen') keygen()
  else if (cmd === 'build') build()
  else throw new Error('Use: release-cli.js keygen <file> | build <folder>')
} catch (e) {
  process.stderr.write(`${e.message}\n`)
  process.exit(1)
}
