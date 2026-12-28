// Before the move: the sheets the old assistant used are opened through Google Drive in Codex, one
// read each. A sheet in the trash or no longer there is skipped, never used, and named. The move
// stops (nothing changes, the old assistant keeps answering) when no working sheet is left, or
// when the sheet it used most recently does not open.
import fs from 'node:fs'
import path from 'node:path'

const idOf = link => String(link || '').match(/\/d\/([A-Za-z0-9_-]+)/)?.[1] || null
const SKIP_DIRS = new Set(['node_modules', '.git', 'auth', 'media'])

// When the old assistant last touched a sheet: the newest of its own files that names the sheet.
export function lastUsed(dir, id, { maxFiles = 2000 } = {}) {
  let newest = 0
  let seen = 0
  const walk = d => {
    let entries = []
    try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (seen > maxFiles) return
      const p = path.join(d, e.name)
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); continue }
      if (!e.isFile()) continue
      seen++
      try {
        const st = fs.statSync(p)
        if (st.size > 2e6 || st.mtimeMs <= newest) continue
        if (fs.readFileSync(p, 'utf8').includes(id)) newest = st.mtimeMs
      } catch {}
    }
  }
  if (dir && id) walk(dir)
  return newest
}

export async function reachOldSheets(plan, drive) {
  const wanted = plan.flatMap(a => (a.found?.sheets || []).map(s => ({ link: s.link, id: idOf(s.link), used: lastUsed(a.dir, idOf(s.link)) })))
    .sort((x, y) => y.used - x.used) // the most recently used first
  const reached = []
  const skipped = []
  for (const [i, w] of wanted.entries()) {
    try {
      const info = await drive.read({ id: w.id, url: w.link })
      if (w.id && info.id !== w.id) throw new Error(`it opened as another file ("${info.name}")`)
      reached.push(info)
    } catch (e) {
      // A trashed sheet is skipped. One "not found" is skipped too, except the sheet used last:
      // that more likely means Codex is signed in to another Google account.
      if (e.gone === 'trashed' || (e.gone && i > 0)) { skipped.push({ link: w.link, why: e.message }); continue }
      if (i === 0) return { ok: false, reached, skipped, why: `I could not open the sheet it used last, ${w.link}, through Google Drive in Codex: ${e.message}` }
      skipped.push({ link: w.link, why: e.message })
    }
  }
  if (wanted.length && !reached.length) return { ok: false, reached, skipped, why: `none of its sheets opens through Google Drive in Codex (${skipped.map(s => s.why).join('; ')})` }
  return { ok: true, reached, skipped, why: null }
}
