// The "keep it running" loop a student's Codex often adds: it starts bot.mjs next to it and
// starts it again within a second whenever it stops. Copied into the old agent's folder.
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const start = () => {
  const child = spawn(process.execPath, [path.join(here, 'bot.mjs')], { stdio: 'ignore', windowsHide: true })
  child.on('exit', () => setTimeout(start, 1000))
}
start()
