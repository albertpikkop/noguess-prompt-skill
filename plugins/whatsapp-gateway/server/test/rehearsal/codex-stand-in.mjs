#!/usr/bin/env node
// A stand-in for the codex CLI in the rehearsal, installed the way npm installs the real one.
// It behaves as plan.json next to it says, read on every call, so the rehearsal can make Codex
// signed out, failing or slow while the assistant keeps running. Every call is written to
// calls.jsonl next to it (arguments, the prompt, each image's size and hash).
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { taskIn, runTask } from './fake-sheets-connector.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
let plan = {}
try { plan = JSON.parse(fs.readFileSync(path.join(here, 'plan.json'), 'utf8')) } catch {}
const mode = plan.mode || 'ok'
const sleep = ms => new Promise(r => setTimeout(r, ms))

const ANSWER = { reply: '', unsure: [], remember: [], sheetWrite: null, sendToOther: null, voiceReply: false, heardUnclear: false, identityDocument: false }
const PHOTO_ROW = { sheetName: 'Stock 2026', link: '', tab: 'Purchases', values: [{ column: 'Date', value: '27-12-2026' }, { column: 'Supplier', value: 'Example Traders' }, { column: 'Item', value: 'Boxes' }, { column: 'Qty', value: '20' }, { column: 'Amount', value: '4250' }] }

function answerFor(prompt, images) {
  if (images.length) return { ...ANSWER, reply: 'Bill: Example Traders, 20 boxes, 4250 rupees.', sheetWrite: plan.photoRow || PHOTO_ROW }
  const heard = [...prompt.matchAll(/voice note, heard as \(([^)]*)\): (".*")$/gm)].at(-1)
  if (heard) return { ...ANSWER, reply: `Suna (${heard[1]}): ${JSON.parse(heard[2])}`, voiceReply: true }
  const last = [...prompt.matchAll(/^\[\d+\] [0-9:]* ?(".*")$/gm)].at(-1)
  // plan.remember: the owner's message was a correction; the answer keeps it as one lasting line.
  return { ...ANSWER, reply: `ok: ${last ? JSON.parse(last[1]) : '(nothing)'}`, remember: Array.isArray(plan.remember) ? plan.remember : [] }
}

let input = ''
process.stdin.on('data', d => { input += d })
process.stdin.on('end', async () => {
  const images = args.flatMap((a, i) => (a === '--image' ? [args[i + 1]] : [])).map(f => {
    try { const b = fs.readFileSync(f); return { size: b.length, sha256: createHash('sha256').update(b).digest('hex') } } catch (e) { return { error: e.message } }
  })
  fs.appendFileSync(path.join(here, 'calls.jsonl'), JSON.stringify({ t: Date.now(), mode, args: args.slice(0, 2), images, prompt: input }) + '\n')
  if (args[0] === 'login') {
    if (mode === 'signed-out') { process.stderr.write('Not logged in\n'); process.exit(1) }
    process.stderr.write('Logged in using ChatGPT\n')
    process.exit(0)
  }
  if (mode === 'signed-out') { process.stderr.write('Error: Not logged in. Please run codex login\n'); process.exit(1) }
  // failAfter: the first n answers since the plan was written work, then it fails. Google Sheets
  // tasks (the sheet read at the move) always work and are not counted, so the fault lands in
  // the check after the old agent was stopped.
  if (mode === 'fail-after' && !taskIn(input)) {
    const done = fs.readFileSync(path.join(here, 'calls.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(c => c.args[0] === 'exec' && c.t >= (plan.since || 0) && !taskIn(c.prompt || '')).length
    if (done > (plan.okCalls || 0)) { process.stderr.write('ERROR: stream disconnected before completion: error sending request\n'); process.exit(1) }
  }
  if (mode === 'fail') { process.stderr.write('ERROR: stream disconnected before completion: error sending request\n'); process.exit(1) }
  const out = args[args.indexOf('--output-last-message') + 1]
  // A Google Sheets task through the (fake) connector: plan.sheets names the fault to play.
  const task = taskIn(input)
  if (task) {
    if (plan.sheets?.delayMs) await sleep(plan.sheets.delayMs)
    const { answer, events } = runTask(task, { stateFile: path.join(here, 'sheets-state.json'), plan: plan.sheets || {} })
    fs.writeFileSync(out, JSON.stringify(answer))
    process.stdout.write([{ type: 'thread.started' }, ...events, { type: 'turn.completed' }].map(e => JSON.stringify(e)).join('\n') + '\n')
    return
  }
  if (plan.delayMs) await sleep(plan.delayMs)
  fs.writeFileSync(out, JSON.stringify(answerFor(input, images)))
  process.stdout.write('tokens used\n1234\n')
})
