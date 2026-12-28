// A voice note on an installed computer: the assistant runs from the launcher copy, which has no
// node_modules (lib/install.js copies only package.json, lib, bin and src); the packages are only
// in app/<id>/. With ffmpeg nowhere, the note must still become a WAV.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tmpHome } from './helpers.js'
import { appId } from '../lib/runtime.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

function installedLayout() {
  const home = path.join(tmpHome(), 'Student Home', '.whatsapp-gateway')
  const launcher = path.join(home, 'launcher')
  for (const item of ['package.json', 'package-lock.json', 'lib', 'bin', 'src']) {
    if (fs.existsSync(path.join(ROOT, item))) fs.cpSync(path.join(ROOT, item), path.join(launcher, item), { recursive: true })
  }
  const app = path.join(home, 'app', appId(launcher))
  fs.mkdirSync(app, { recursive: true })
  // The packages, as npm put them in the app folder (a link here, to keep the test quick).
  fs.symlinkSync(fs.realpathSync(path.join(ROOT, 'node_modules')), path.join(app, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  fs.writeFileSync(path.join(app, '.ready'), 'now')
  return { home, launcher }
}

test('installed layout, no ffmpeg: a voice note is decoded from where the assistant really runs', () => {
  const { home, launcher } = installedLayout()
  assert.equal(fs.existsSync(path.join(launcher, 'node_modules')), false)
  const clip = path.join(ROOT, 'src', 'assistant', 'assets')
  const ogg = fs.readdirSync(clip).find(f => f.endsWith('.ogg'))
  const out = path.join(home, 'note.wav')
  const voice = pathToFileURL(path.join(launcher, 'src', 'assistant', 'voice.js')).href
  const home2 = pathToFileURL(path.join(launcher, 'src', 'assistant', 'home.js')).href
  const script = `const { Voice } = await import(${JSON.stringify(voice)}); const { assistantPaths, SETTINGS_DEFAULTS } = await import(${JSON.stringify(home2)});
    const v = new Voice({ P: assistantPaths(), settings: SETTINGS_DEFAULTS, ffmpeg: 'ffmpeg-not-here' });
    await v.toWav(${JSON.stringify(path.join(clip, ogg))}, ${JSON.stringify(out)}); console.log('ok')`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: home, encoding: 'utf8', env: { ...process.env, WA_GATEWAY_HOME: home, PATH: path.dirname(process.execPath), Path: path.dirname(process.execPath), NODE_PATH: '' },
  })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(fs.readFileSync(out).toString('latin1', 0, 4), 'RIFF')
})
