// Before the move: the sheets the old assistant used are opened through Google Drive in Codex, one
// read each. A sheet in the trash or no longer there is skipped, never used, and named. The move
// stops (nothing changes, the old assistant keeps answering) when no working sheet is left, or
// when no sheet named in its newest file opens.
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

// The sheets in use: those named in the newest file that names a sheet not in the trash. One of
// them must open (and pass the same read a real row does), or the move stops; a "not found" there
// most likely means Codex is signed in to another Google account. Older sheets that fail are
// skipped and named.
export async function reachOldSheets(plan, drive) {
  const wanted = plan.flatMap(a => (a.found?.sheets || []).map(s => ({ link: s.link, id: idOf(s.link), used: lastUsed(a.dir, idOf(s.link)) })))
    .sort((x, y) => y.used - x.used) // the most recently used first
  const reached = []
  const skipped = []
  const tried = []
  for (const w of wanted) {
    try {
      const info = await drive.read({ id: w.id, url: w.link })
      if (w.id && info.id !== w.id) throw new Error(`it opened as another file ("${info.name}")`)
      tried.push({ w, info })
    } catch (e) {
      tried.push({ w, error: e })
    }
  }
  // The group in use: the newest "used" time among sheets that are not in the trash.
  const live = tried.filter(t => t.error?.gone !== 'trashed')
  const inUse = live.length ? live.filter(t => t.w.used === live[0].w.used) : []
  for (const t of tried) {
    if (t.info) reached.push(t.info)
    else if (!inUse.includes(t)) skipped.push({ link: t.w.link, why: t.error.message })
  }
  if (inUse.length && !inUse.some(t => t.info)) {
    const links = inUse.map(t => `${t.w.link} (${t.error.message})`).join('; ')
    return { ok: false, reached, skipped, why: `I could not open the sheet it used last through Google Drive in Codex: ${links}` }
  }
  for (const t of inUse.filter(x => x.error)) skipped.push({ link: t.w.link, why: t.error.message })
  if (wanted.length && !reached.length) return { ok: false, reached, skipped, why: `none of its sheets opens through Google Drive in Codex (${skipped.map(x => x.why).join('; ')})` }
  // The same read-only step a real row takes, on the sheet in use, so a connector that answers in
  // another shape stops the move here and not at the first row.
  const first = inUse.find(t => t.info)?.info || reached[0]
  const tab = first?.tabs?.find(x => x.headers?.some(Boolean))
  let shape = null
  let gap = null
  if (first && tab && drive.prepare) {
    try {
      const p = await drive.prepare(first, tab.name)
      shape = p.shape
      gap = p.gapAt ? { sheet: first.name, tab: tab.name, row: p.gapAt } : null
    } catch (e) {
      return { ok: false, reached, skipped, why: `I opened ${first.url || first.name} but could not read its tab "${tab.name}" the way a new row needs: ${e.message}` }
    }
  }
  return { ok: true, reached, skipped, why: null, shape, gap }
}
