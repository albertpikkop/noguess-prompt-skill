// Edit one table of a TOML file in place, keeping every other byte. No dependencies.
// scan() reads the file strictly enough to know where each table header and key starts; it
// throws on anything it does not understand, and the caller then refuses to touch the file.

class TomlError extends Error {}

const BARE = /[A-Za-z0-9_-]/

export function scan(text) {
  let i = 0
  const n = text.length
  const items = [] // { kind: 'header'|'array-header'|'kv', path: [..], start, end }
  let table = []
  const fail = msg => { throw new TomlError(`${msg} (line ${text.slice(0, i).split('\n').length})`) }
  const ws = () => { while (i < n && (text[i] === ' ' || text[i] === '\t')) i++ }
  const comment = () => { if (text[i] === '#') { while (i < n && text[i] !== '\n') i++ } }
  const eol = () => {
    ws(); comment()
    if (i >= n) return
    if (text[i] === '\r' && text[i + 1] === '\n') { i += 2; return }
    if (text[i] === '\n') { i++; return }
    fail('unexpected text after a value')
  }
  const basic = () => {
    i++
    let s = ''
    while (i < n && text[i] !== '"') {
      if (text[i] === '\n') fail('newline in a string')
      if (text[i] === '\\') { s += text[i] + text[i + 1]; i += 2 } else s += text[i++]
    }
    if (i >= n) fail('unterminated string')
    i++
    return JSON.parse(`"${s.replace(/\\U([0-9A-Fa-f]{8})/g, (_, h) => String.fromCodePoint(parseInt(h, 16)).split('').map(c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''))}"`)
  }
  const literal = () => {
    const end = text.indexOf("'", i + 1)
    if (end < 0 || text.slice(i + 1, end).includes('\n')) fail('unterminated literal string')
    const s = text.slice(i + 1, end)
    i = end + 1
    return s
  }
  const key = () => {
    const parts = []
    for (;;) {
      ws()
      if (text[i] === '"') parts.push(basic())
      else if (text[i] === "'") parts.push(literal())
      else {
        const s = i
        while (i < n && BARE.test(text[i])) i++
        if (s === i) fail('a key was expected')
        parts.push(text.slice(s, i))
      }
      ws()
      if (text[i] === '.') { i++; continue }
      return parts
    }
  }
  const value = () => {
    ws()
    const c = text[i]
    if (text.startsWith('"""', i)) {
      let j = i + 3
      for (;;) {
        const k = text.indexOf('"""', j)
        if (k < 0) fail('unterminated multi-line string')
        let bs = 0
        for (let x = k - 1; text[x] === '\\'; x--) bs++
        if (bs % 2 === 0) { i = k + 3; while (text[i] === '"') i++; return }
        j = k + 1
      }
    }
    if (text.startsWith("'''", i)) {
      const k = text.indexOf("'''", i + 3)
      if (k < 0) fail('unterminated multi-line literal string')
      i = k + 3; while (text[i] === "'") i++
      return
    }
    if (c === '"') { basic(); return }
    if (c === "'") { literal(); return }
    if (c === '[') {
      i++
      for (;;) {
        // whitespace, newlines and comments are allowed inside arrays
        for (;;) { ws(); comment(); if (text[i] === '\r' || text[i] === '\n') { i++; continue } break }
        if (text[i] === ']') { i++; return }
        if (i >= n) fail('unterminated array')
        value()
        for (;;) { ws(); comment(); if (text[i] === '\r' || text[i] === '\n') { i++; continue } break }
        if (text[i] === ',') { i++; continue }
        if (text[i] === ']') { i++; return }
        fail('a comma or ] was expected in an array')
      }
    }
    if (c === '{') {
      i++; ws()
      if (text[i] === '}') { i++; return 'inline' }
      for (;;) {
        key(); ws()
        if (text[i] !== '=') fail('= expected in an inline table')
        i++; value(); ws()
        if (text[i] === ',') { i++; ws(); continue }
        if (text[i] === '}') { i++; return 'inline' }
        fail('a comma or } was expected in an inline table')
      }
    }
    // numbers, booleans, dates and times
    const m = text.slice(i).match(/^(true|false|[+-]?(inf|nan)|\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:\d{2})?)?|\d{2}:\d{2}(:\d{2}(\.\d+)?)?|[+-]?(0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+|[\d_]+(\.[\d_]+)?([eE][+-]?\d+)?))(?=[\s,\]}#]|$)/)
    if (!m) fail('a value was expected')
    i += m[0].length
  }

  while (i < n) {
    const lineStart = i
    ws()
    if (text[i] === '#' || text[i] === '\n' || text[i] === '\r' || i >= n) { eol(); continue }
    if (text[i] === '[') {
      const arr = text[i + 1] === '['
      i += arr ? 2 : 1
      const path = key()
      if (text[i] !== ']' || (arr && text[i + 1] !== ']')) fail('a table header must end with ]')
      i += arr ? 2 : 1
      eol()
      table = path
      items.push({ kind: arr ? 'array-header' : 'header', path, start: lineStart, end: i })
      continue
    }
    const k = key()
    if (text[i] !== '=') fail('= expected after a key')
    i++
    const v = value()
    eol()
    items.push({ kind: 'kv', path: [...table, ...k], inline: v === 'inline', start: lineStart, end: i })
  }
  return items
}

const same = (a, b) => a.length === b.length && a.every((x, k) => x === b[k])
const startsWith = (a, prefix) => a.length >= prefix.length && prefix.every((x, k) => a[k] === x)

// Replace (or append) the table `path` (an array of key parts) with `body` (key = value lines,
// without the header). Returns the new text. Throws TomlError when the file cannot be read or
// the table is also defined some other way (dotted keys, inline table) that we cannot edit.
export function upsertTable(text, path, body) {
  const items = scan(text)
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  const header = `[${path.map(p => (/^[A-Za-z0-9_-]+$/.test(p) ? p : JSON.stringify(p))).join('.')}]`
  const block = [header, ...body].join(nl) + nl
  // Ours: our header, its sub-tables, and the keys under them.
  const ours = []
  let inOurs = false
  for (const it of items) {
    if (it.kind === 'array-header' && startsWith(it.path, path)) throw new TomlError(`${header} is an array of tables here; not editing it`)
    if (it.kind !== 'kv') inOurs = it.kind === 'header' && startsWith(it.path, path)
    else if (!inOurs && (startsWith(it.path, path) || (it.inline && startsWith(path, it.path)))) {
      throw new TomlError(`${header} is also set by a key outside its table; not editing it`)
    }
    ours.push(inOurs)
  }
  const first = ours.indexOf(true)
  const last = ours.lastIndexOf(true)
  if (first >= 0 && ours.slice(first, last + 1).includes(false)) throw new TomlError(`${header} is split across the file; not editing it`)
  if (first < 0) {
    const sep = text.length === 0 ? '' : text.endsWith('\n') ? nl : nl + nl
    return text + sep + block
  }
  const start = items[first].start
  const end = items[last].end
  const out = text.slice(0, start) + block + text.slice(end)
  scan(out)
  return out
}

export { TomlError }
