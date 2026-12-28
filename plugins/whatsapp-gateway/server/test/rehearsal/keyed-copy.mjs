// A throwaway copy of this checkout, shaped like the repo (plugins/whatsapp-gateway/...), for the
// self-update rehearsal: it carries a throwaway release key, a version of our choosing, and in
// place of the real gateway service (which would need a real WhatsApp link) a small file that
// runs the fake linked WhatsApp. Only the copy is changed; the checkout stays as it is.
// Also: the signed release files for such a copy, as the release server serves them.
import fs from 'node:fs'
import path from 'node:path'
import { SERVER } from './student.mjs'

const PLUGIN = path.dirname(SERVER)
const SERVER_ITEMS = ['package.json', 'package-lock.json', 'bin', 'lib', 'src']
const PLUGIN_ITEMS = ['install.ps1', 'install.sh', 'skills']

// The service the copy starts: the fake linked WhatsApp, named by the rehearsal's environment.
const STUB_SERVICE = `// Rehearsal only: this throwaway copy runs the fake linked WhatsApp in place of the real service.
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fake = process.env.REHEARSAL_FAKE_SERVICE
if (!fake || !process.env.REHEARSAL_CONTROL_PORT) { console.error('rehearsal copy: REHEARSAL_FAKE_SERVICE and REHEARSAL_CONTROL_PORT must be set'); process.exit(1) }
process.argv = [process.argv[0], fake, process.env.WA_GATEWAY_HOME, process.env.REHEARSAL_CONTROL_PORT, app]
await import(pathToFileURL(fake).href)
`

// A plain recursive copy (fs.cpSync copies nothing into some non-English paths on Windows).
function copyTree(from, to) {
  const st = fs.lstatSync(from)
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true })
    for (const name of fs.readdirSync(from)) {
      if (name === 'node_modules' || name === 'test') continue
      copyTree(path.join(from, name), path.join(to, name))
    }
  } else if (st.isFile()) {
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(from, to)
  }
}

/**
 * @param {{ dir: string, version: string, publicKey: string }} o
 * @returns {{ repo: string, plugin: string }} repo: give it to the installer; plugin: to the release maker
 */
export function keyedCopy({ dir, version, publicKey }) {
  const plugin = path.join(dir, 'plugins', 'whatsapp-gateway')
  fs.rmSync(dir, { recursive: true, force: true })
  for (const item of SERVER_ITEMS) copyTree(path.join(SERVER, item), path.join(plugin, 'server', item))
  for (const item of PLUGIN_ITEMS) if (fs.existsSync(path.join(PLUGIN, item))) copyTree(path.join(PLUGIN, item), path.join(plugin, item))
  const pj = path.join(plugin, 'server', 'package.json')
  fs.writeFileSync(pj, JSON.stringify({ ...JSON.parse(fs.readFileSync(pj, 'utf8')), version }, null, 2) + '\n')
  fs.writeFileSync(path.join(plugin, 'server', 'src', 'update', 'release-key.pem'), publicKey)
  fs.writeFileSync(path.join(plugin, 'server', 'src', 'service.js'), STUB_SERVICE)
  return { repo: dir, plugin }
}

/**
 * Writes the release server's files for these releases into `dir`, with index.json naming them.
 * @param {string} dir
 * @param {Array<{ tag: string, version: string, bundle: Buffer, envelope: Buffer }>} releases
 * @param {(rels: object[]) => Record<string, Buffer>} releaseFiles from test/update-helpers.js
 */
export function writeReleases(dir, releases, releaseFiles) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const files = releaseFiles(releases)
  const index = {}
  Object.entries(files).forEach(([urlPath, body], i) => {
    const name = `f${i}`
    fs.writeFileSync(path.join(dir, name), body)
    index[urlPath] = name
  })
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index, null, 2))
}
