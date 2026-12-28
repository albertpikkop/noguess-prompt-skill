#!/usr/bin/env node
// A stand-in for the codex CLI in tests. It records its arguments and stdin, and answers like
// `codex exec ... -o <file>` would. FAKE_CODEX_MODE picks the behaviour.
import fs from 'node:fs'
const args = process.argv.slice(2)
const log = process.env.FAKE_CODEX_LOG
const mode = process.env.FAKE_CODEX_MODE || 'ok'
let input = ''
process.stdin.on('data', d => { input += d })
process.stdin.on('end', () => {
  if (log) fs.appendFileSync(log, JSON.stringify({ args, input, cwd: process.cwd() }) + '\n')
  if (args[0] === 'login') {
    if (mode === 'signed-out') { process.stderr.write('Not logged in\n'); process.exit(1) }
    process.stderr.write(mode === 'api-key' ? 'Logged in using an API key - sk-***\n' : 'Logged in using ChatGPT\n')
    process.exit(0)
  }
  for (const bad of (process.env.FAKE_CODEX_REFUSE || '').split(',').filter(Boolean)) {
    if (args.includes(bad)) { process.stderr.write(`error: unexpected argument '${bad}' found\n`); process.exit(2) }
  }
  for (const f of (process.env.FAKE_CODEX_UNKNOWN_FEATURE || '').split(',').filter(Boolean)) {
    if (args.some((a, i) => a === '--disable' && args[i + 1] === f)) { process.stderr.write(`Error: Unknown feature flag: ${f}\n`); process.exit(1) }
  }
  if (mode === 'no-model' && args.includes('--model')) { process.stderr.write('ERROR: The model `gpt-6-luna` does not exist or you do not have access to it.\n'); process.exit(1) }
  if (mode === 'limit') { process.stderr.write("ERROR: You've hit your usage limit. Try again later.\n"); process.exit(1) }
  const out = args[args.indexOf('--output-last-message') + 1]
  const images = args.flatMap((a, i) => (a === '--image' ? [args[i + 1]] : []))
  const answer = process.env.FAKE_CODEX_ANSWER || JSON.stringify({ reply: `seen ${images.length} image(s)`, unsure: [], remember: [], sheetWrite: null, sendToOther: null, voiceReply: false, heardUnclear: false, identityDocument: false })
  fs.writeFileSync(out, mode === 'plain' ? `Here you go: ${answer}` : answer)
  process.stdout.write('tokens used\n1234\n')
})
