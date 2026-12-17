// Folders the gateway created carry a marker file. Only those are ever deleted, only inside the
// gateway's own root, and a link or junction is never followed: the same rule as the kit
// installers. No dependencies.
import fs from 'node:fs'
import path from 'node:path'

export const MARK = '.wa-gateway-owned'

export function makeOwnedDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(dir, MARK), 'Created by the WhatsApp gateway. It may delete this folder.\n')
  return dir
}

export function markOwned(dir) {
  fs.writeFileSync(path.join(dir, MARK), 'Created by the WhatsApp gateway. It may delete this folder.\n')
}

function inside(child, root) {
  const rel = path.relative(root, child)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

// Why `dir` must not be deleted, or null when it may be.
export function whyNotOwned(dir, root) {
  let st
  try { st = fs.lstatSync(dir) } catch { return 'missing' }
  if (st.isSymbolicLink()) return 'is a link or junction'
  if (!st.isDirectory()) return 'is not a folder'
  let realDir, realRoot
  try { realDir = fs.realpathSync(dir); realRoot = fs.realpathSync(root) } catch { return 'cannot be resolved' }
  if (!inside(realDir, realRoot)) return `is outside ${root}`
  let mark
  try { mark = fs.lstatSync(path.join(dir, MARK)) } catch { return 'was not created by the gateway' }
  if (!mark.isFile()) return 'was not created by the gateway'
  return null
}

// Remove everything under `dir` without following links (a link is removed itself).
function removeTree(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.lstatSync(p)
    if (st.isSymbolicLink()) {
      try { fs.unlinkSync(p) } catch { fs.rmdirSync(p) } // a Windows junction is removed with rmdir
    } else if (st.isDirectory()) {
      removeTree(p)
    } else {
      try { fs.chmodSync(p, 0o600) } catch {}
      fs.unlinkSync(p)
    }
  }
  fs.rmdirSync(dir)
}

// Delete `dir` when it is ours. Returns { removed, reason }. A missing folder is fine.
export function removeOwned(dir, root) {
  const why = whyNotOwned(dir, root)
  if (why === 'missing') return { removed: false, reason: null }
  if (why) return { removed: false, reason: `${dir} ${why}; left untouched` }
  removeTree(dir)
  return { removed: true, reason: null }
}
