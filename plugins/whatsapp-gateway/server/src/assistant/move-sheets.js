// Before the move: every sheet the old assistant used must open through Google Drive in Codex
// (one read each, and not in the trash). If one does not, nothing moves and the old assistant
// keeps answering, so the owner never loses the sheet they use every day.
const idOf = link => String(link || '').match(/\/d\/([A-Za-z0-9_-]+)/)?.[1] || null

export async function reachOldSheets(plan, drive) {
  const wanted = plan.flatMap(a => (a.found?.sheets || []).map(s => ({ link: s.link, id: idOf(s.link), agent: a.name })))
  const reached = []
  for (const w of wanted) {
    try {
      const info = await drive.read({ id: w.id, url: w.link })
      if (w.id && info.id !== w.id) return { ok: false, reached, why: `the sheet ${w.link} opened as another file ("${info.name}")` }
      reached.push(info)
    } catch (e) { return { ok: false, reached, why: `I could not open the sheet ${w.link} through Google Drive in Codex: ${e.message}` } }
  }
  return { ok: true, reached, why: null }
}
