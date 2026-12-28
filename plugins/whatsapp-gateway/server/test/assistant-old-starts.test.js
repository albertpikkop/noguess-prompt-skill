// The old assistant's own start at login is switched off by the move (else it comes back after a
// restart and two answer) and switched on again by the way back. Folders are temporary.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpHome } from './helpers.js'
import { findOldStarts, switchOffStarts, restoreStarts } from '../src/assistant/old-starts.js'

test('Windows: a Startup script and a shortcut naming the old folder, and a scheduled task, are found; ours and others are not', () => {
  const home = path.join(tmpHome(), 'Test Owner')
  const env = { APPDATA: path.join(home, 'AppData', 'Roaming') }
  const startup = path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
  fs.mkdirSync(startup, { recursive: true })
  const dir = 'C:\\Users\\Test Owner\\.whatsapp-gateway\\sunny'
  fs.writeFileSync(path.join(startup, 'sunny.cmd'), `@echo off\r\nnode "C:\\Users\\Test Owner\\.WhatsApp-Gateway\\sunny\\bot.js"\r\n`)
  fs.writeFileSync(path.join(startup, 'Sunny.lnk'), Buffer.concat([Buffer.from([0x4c, 0, 0, 0]), Buffer.from(`${dir}\\start.bat`, 'utf16le')]))
  fs.writeFileSync(path.join(startup, 'WhatsApp assistant.cmd'), `node wa-assistant.js ensure ${dir}`)
  fs.writeFileSync(path.join(startup, 'OneDrive.lnk'), 'something else')
  const run = () => ({ status: 0, stdout: JSON.stringify([{ name: 'Sunny bot', path: '\\', state: 'Ready', line: `node.exe ${dir}\\bot.js` }, { name: 'Backup', path: '\\', state: 'Ready', line: 'robocopy' }]) })
  const found = findOldStarts(dir, { platform: 'win32', env, home, run })
  assert.deepEqual(found.filter(f => f.kind === 'file').map(f => path.basename(f.file)).sort(), ['Sunny.lnk', 'sunny.cmd'])
  assert.deepEqual(found.filter(f => f.kind === 'task'), [{ kind: 'task', name: 'Sunny bot', taskPath: '\\' }])
})

test('switched off into the copy, then back exactly as it was (files and tasks)', () => {
  const home = tmpHome()
  const env = { XDG_CONFIG_HOME: path.join(home, '.config') }
  const auto = path.join(env.XDG_CONFIG_HOME, 'autostart')
  fs.mkdirSync(auto, { recursive: true })
  const dir = path.join(home, '.whatsapp-gateway', 'sunny')
  const file = path.join(auto, 'sunny.desktop')
  fs.writeFileSync(file, `[Desktop Entry]\nExec=node ${dir}/bot.js\n`)
  const found = findOldStarts(dir, { platform: 'linux', env, home })
  assert.deepEqual(found, [{ kind: 'file', file }])
  const calls = []
  const run = (cmd, args, opts) => { calls.push(opts.env.WA_TASK + ' ' + args.at(-1).split(' ')[0]); return { status: 0 } }
  const keep = path.join(home, 'backup')
  const done = switchOffStarts([...found, { kind: 'task', name: 'Sunny bot', taskPath: '\\' }], keep, { platform: 'linux', run })
  assert.equal(fs.existsSync(file), false)
  assert.ok(fs.existsSync(path.join(keep, 'old-starts', 'sunny.desktop')))
  assert.deepEqual(calls, ['Sunny bot Disable-ScheduledTask'])
  const back = restoreStarts(done, { platform: 'linux', run })
  assert.ok(fs.readFileSync(file, 'utf8').includes('bot.js'))
  assert.deepEqual(back, [file, 'task Sunny bot'])
  assert.deepEqual(calls, ['Sunny bot Disable-ScheduledTask', 'Sunny bot Enable-ScheduledTask'])
})
