// Does fs.cpSync copy a folder into a path with spaces and a Hindi name on this machine?
// The install copies the skill folder with fs.cpSync; on the Windows runner that copy left no
// folder behind under "Rehearsal Users\विद्यार्थी घर". This shows which of the copies work.
// Usage: node cpsync-probe.mjs <scratch folder>
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.argv[2] || 'cpsync-probe')
const src = path.join(root, 'src folder')
fs.mkdirSync(path.join(src, 'inner'), { recursive: true })
fs.writeFileSync(path.join(src, 'SKILL.md'), 'x\n')
fs.writeFileSync(path.join(src, 'inner', 'a.txt'), 'y\n')

const targets = {
  ascii: path.join(root, 'plain', 'dest'),
  spaces: path.join(root, 'with spaces', 'dest'),
  hindi: path.join(root, 'विद्यार्थी घर', 'dest'),
}

function tryCopy(name, dest, copy) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  let error = null
  try { copy(dest) } catch (e) { error = e.code || e.message }
  const copied = fs.existsSync(path.join(dest, 'inner', 'a.txt'))
  console.log(`${copied ? 'ok  ' : 'FAIL'} ${name}${error ? ` (${error})` : ''}`)
  return copied
}

let failed = 0
for (const [name, dest] of Object.entries(targets)) {
  if (!tryCopy(`cpSync into ${name}`, dest, (d) => fs.cpSync(src, d, { recursive: true }))) failed += 1
  const hindiSrc = path.join(path.dirname(dest), 'src copy')
  fs.cpSync(src, hindiSrc, { recursive: true })
  if (!tryCopy(`cpSync from and into ${name}`, `${dest}2`, (d) => fs.cpSync(hindiSrc, d, { recursive: true }))) failed += 1
}
console.log(`node ${process.version}: ${failed} of 6 copies failed`)
