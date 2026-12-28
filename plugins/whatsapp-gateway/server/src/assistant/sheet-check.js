// Checks a sheet write Codex proposed against the sheets the owner connected: the sheet by name
// or link, the tab, and every column by its name in row 1. Nothing is offered for writing
// otherwise, so cells never land in a wrong sheet or a wrong column.
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()

export function checkSheetWrite(w, sheets) {
  const list = sheets?.list?.() || []
  if (!list.length) return { error: 'No sheet is connected yet, so I wrote nothing. Say "connect my sheet" and I will tell you the two-minute setup.' }
  const sheet = sheets.find({ sheetName: w.sheetName, link: w.link })
  if (!sheet) return { error: `"${w.sheetName || w.link}" is not one of your connected sheets (${list.map(s => `"${s.name}"`).join(', ')}), so I wrote nothing.` }
  const tab = (sheet.tabs || []).find(t => same(t.name, w.tab))
  if (!tab) return { error: `"${sheet.name}" has no tab "${w.tab}" (tabs: ${(sheet.tabs || []).map(t => t.name).join(', ')}), so I wrote nothing.` }
  const values = []
  for (const v of w.values || []) {
    const col = (tab.headers || []).find(h => same(h, v.column))
    if (!col) return { error: `"${sheet.name}" › ${tab.name} has no column "${v.column}" (columns: ${(tab.headers || []).filter(Boolean).join(', ')}), so I wrote nothing.` }
    if (String(v.value ?? '').trim()) values.push({ column: col, value: String(v.value).trim() })
  }
  if (!values.length) return { error: 'There was nothing to write.' }
  return { sheet, tab: tab.name, values }
}
