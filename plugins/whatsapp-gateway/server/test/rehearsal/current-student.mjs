// The "current" group: a student who already runs the version now on main (assistant on, its
// memory, a connected sheet, sending switched on, WhatsApp linked) pastes the plain sentence and
// gets this version; then, with a throwaway release key, the assistant updates itself once with
// nobody doing anything; then the owner corrects it, and the correction is still used after a
// power cut and the next login. Releases are signed with a key made here and served from
// 127.0.0.1; the real release key is never needed. Fake WhatsApp, Codex stand-in.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { waitFor, sleep, killHard, alive, folderHash, sameMap, startBackground, processesNaming, commandsNaming } from './lib.mjs'
import { login, SERVER, SHEET_IDS } from './student.mjs'
import { keyedCopy, writeReleases } from './keyed-copy.mjs'

const RULE = 'Amounts in rupees, no paise'
const CORRECTION = 'Bills from Example Traders go in Stock 2026 copy, not Stock 2026'
const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbRehearsalScriptAAAAAAAAAAAA/exec'
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null } }
const bump = v => v.replace(/(\d+)$/, d => String(Number(d) + 1))

/**
 * @param {object} c the rehearsal's own pieces: step, must, s, ask, status, runDir, port
 */
export async function currentStudentSteps({ step, must, s, ask, status, runDir, port }) {
  const A = path.join(s.W, 'assistant')
  const files = { memory: path.join(A, 'memory.md'), sheets: path.join(A, 'sheets.json'), settings: path.join(A, 'settings.json'), config: path.join(s.W, 'config.json') }
  const releasesDir = path.join(runDir, 'releases')
  const helpers = path.join(SERVER, 'test', 'update-helpers.js')
  const runtime = path.join(SERVER, 'lib', 'runtime.js')
  const G = 'current'
  let before = null
  let keys = null
  let releaseServer = null
  let newVersion = null

  // What the student has that must not change: memory, sheets, sending, name, the link.
  const owned = async () => ({
    rule: (fs.readFileSync(files.memory, 'utf8')).includes(RULE),
    sheets: JSON.stringify((readJson(files.sheets)?.sheets || []).map(x => [x.id, x.scriptUrl || null])),
    sending: readJson(files.config)?.sending?.enabled === true,
    name: readJson(files.settings)?.name || null,
    link: (await s.ctl.state())?.state || null,
    auth: folderHash(path.join(s.W, 'auth')),
  })
  const sameOwned = (a, b) => ['rule', 'sheets', 'sending', 'name', 'link'].filter(k => a[k] !== b[k]).concat(sameMap(a.auth, b.auth) ? [] : ['auth'])
  // Every gateway service and every assistant running for this student, from any folder of this
  // run (the install starts the assistant from the code it was installed from).
  const running = () => {
    const all = commandsNaming(runDir)
    return {
      services: all.filter(c => /[\\/]src[\\/]service(-main)?\.js|fake-service\.mjs/i.test(c)),
      assistants: all.filter(c => /[\\/]daemon\.js/i.test(c)),
    }
  }
  const oneOfEach = async () => {
    const r = await waitFor(() => { const x = running(); return x.services.length === 1 && x.assistants.length === 1 ? x : null }, { timeoutMs: 20000, everyMs: 2000 })
    const x = r || running()
    const where = x.assistants.map(c => (c.toLowerCase().includes(path.join(s.W, 'launcher').toLowerCase()) ? 'launcher' : c.toLowerCase().includes(s.W.toLowerCase()) ? 'gateway folder' : 'install source'))
    x.where = where.join(', ')
    must(r, `not one service and one assistant: services ${JSON.stringify(x.services.map(c => c.slice(0, 220)))}, assistants ${JSON.stringify(x.assistants.map(c => c.slice(0, 220)))}`)
    return x
  }
  const launcherVersion = () => readJson(path.join(s.W, 'launcher', 'package.json'))?.version
  const assistantOnNewCode = async () => {
    const { appId } = await import(pathToFileURL(runtime).href)
    const r = readJson(path.join(A, 'run.json'))
    return r && alive(r.pid) && r.version === appId(path.join(s.W, 'launcher')) ? r : null
  }

  await step('a student on the version now on main: assistant on, its memory, a connected sheet, sending on, WhatsApp linked (fake)', async () => {
    const r = s.wa(['on', '--name', 'Helper', '--codex', s.codex])
    must(r.code === 0, `wa-assistant on failed (exit ${r.code}): ${r.out.slice(-800)}`)
    must(await waitFor(() => status().running, { timeoutMs: 45000 }), `the assistant is not running: ${r.out.slice(-400)}`)
    // What the owner set up before, written as the version on main keeps it.
    const mem = fs.readFileSync(files.memory, 'utf8')
    must(/^## Rules$/m.test(mem), `memory.md has no Rules section:\n${mem.slice(0, 600)}`)
    fs.writeFileSync(files.memory, mem.replace(/^## Rules$/m, `## Rules\n- ${RULE}`))
    const sheets = readJson(files.sheets) || { token: 'a'.repeat(36), sheets: [] }
    fs.writeFileSync(files.sheets, JSON.stringify({ ...sheets, token: sheets.token || 'a'.repeat(36), sheets: [{ name: 'Stock 2026', url: `https://docs.google.com/spreadsheets/d/${SHEET_IDS[0]}/edit`, id: SHEET_IDS[0], tabs: [{ name: 'Purchases', headers: ['Date', 'Supplier', 'Item', 'Qty', 'Amount'] }], scriptUrl: SCRIPT_URL }] }, null, 2))
    // Sending on, as the owner switches it on at a terminal ("Type SEND ON").
    const cfg = readJson(files.config)
    must(cfg?.sending, 'config.json has no sending part')
    fs.writeFileSync(files.config, JSON.stringify({ ...cfg, sending: { ...cfg.sending, enabled: true } }, null, 2))
    await sleep(1500)
    before = await owned()
    must(before.rule && before.sending && before.link === 'open', `not set up as expected: ${JSON.stringify(before)}`)
    return `assistant "${before.name}" on, launcher ${launcherVersion()}; no chat since (an update waits for 10 quiet minutes)`
  }, [G])

  await step('the plain sentence ("Update my WhatsApp skill from …") on the version now on main: this version installed; memory, sheets, sending and the link kept', async () => {
    must(before, 'precondition: the student on main was not set up')
    const { newKeys, makeRelease, releaseFiles } = await import(pathToFileURL(helpers).href)
    keys = newKeys()
    const version = readJson(path.join(SERVER, 'package.json')).version
    newVersion = bump(version)
    // The release the assistant will find by itself, published before it starts on this version.
    const next = keyedCopy({ dir: path.join(runDir, 'release copy'), version: newVersion, publicKey: keys.publicKey })
    writeReleases(releasesDir, [makeRelease(next.plugin, keys.privateKey)], releaseFiles)
    releaseServer = startBackground(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'release-server.mjs'), releasesDir, String(Number(port) + 1)], s.env, path.join(s.logs, 'release-server.log'))
    // This version, as the student gets it, with the throwaway key shipped in it.
    const copy = keyedCopy({ dir: path.join(runDir, 'this version'), version, publicKey: keys.publicKey })
    const out = []
    const run = (cmd, r) => { out.push({ cmd, code: r.code, said: r.out.trim().split(/\r?\n/).slice(-12).join('\n') }); return r }
    run('irm .../install.ps1 | iex', s.install(copy.repo))
    run('wa-gateway restart', s.gw(['restart']))
    run('wa-gateway status', s.gw(['status']))
    const failed = out.filter(o => o.code !== 0)
    must(!failed.length, `a command failed:\n${failed.map(o => `${o.cmd} (exit ${o.code}): ${o.said}`).join('\n')}`)
    must(await waitFor(async () => (await s.ctl.state())?.state === 'open', { timeoutMs: 60000 }), 'the fake WhatsApp did not come back through the installed copy (rehearsal setup)')
    const onNew = await waitFor(assistantOnNewCode, { timeoutMs: 60000 })
    const after = await owned()
    const lost = sameOwned(before, after)
    must(!lost.length, `changed by the update: ${lost.join(', ')} (${JSON.stringify(after)})`)
    must(onNew, `the assistant does not run this version's code after the plain sentence (run.json: ${JSON.stringify(readJson(path.join(A, 'run.json')))}, launcher ${launcherVersion()})`)
    const one = await oneOfEach()
    const svcApp = readJson(path.join(s.W, 'service.json'))?.app || ''
    const others = fs.readdirSync(path.join(s.W, 'app')).filter(n => !n.startsWith('.') && path.join(s.W, 'app', n).toLowerCase() !== svcApp.toLowerCase())
    const fromOthers = others.flatMap(n => commandsNaming(path.join(s.W, 'app', n)).map(c => `[${n}] ${c.slice(0, 200)}`))
    return `launcher ${launcherVersion()}, assistant pid ${onNew.pid} on this version; one service and one assistant (assistant runs from: ${one.where}); memory, sheet, sending on and the link kept; still running from an older app folder: ${fromOthers.length ? fromOthers.join(' | ') : 'nothing'}`
  }, [G])

  await step('one update by itself: the assistant finds the signed release (throwaway key) and installs it with nobody doing anything; everything kept, one line in the chat', async () => {
    must(newVersion && keys, 'precondition: the plain sentence step did not run')
    const statePath = path.join(s.W, '.update', 'state.json')
    const t = Date.now()
    const updateLog = path.join(s.W, '.update', 'update.log')
    const done = () => { const st = readJson(statePath); if (st?.last?.result) return st.last; return /prepare-failed|download-failed|refused|rolled/.test(tail(updateLog, 20000)) ? { result: 'failed', log: true } : null }
    const last = await waitFor(done, { timeoutMs: 15 * 60000, everyMs: 2000 })
    const why = () => `release server log:\n${tail(path.join(s.logs, 'release-server.log'))}\nupdate log:\n${tail(updateLog, 6000)}\nupdate output:\n${tail(path.join(s.W, '.update', 'update.out.log'), 4000)}\nprocesses running from the app folders:\n${commandsNaming(path.join(s.W, 'app')).join('\n')}`
    must(last, `no update was tried within 15 minutes; ${why()}`)
    must(last.result === 'updated', `the update did not go through: ${JSON.stringify(last)}\n${why()}`)
    const secs = Math.round((Date.now() - t) / 1000)
    const svc = await waitFor(() => { const x = readJson(path.join(s.W, 'service.json')); return x?.version === newVersion && alive(x.pid) ? x : null }, { timeoutMs: 60000 })
    must(svc, `the service is not on ${newVersion}: ${JSON.stringify(readJson(path.join(s.W, 'service.json')))}`)
    must(launcherVersion() === newVersion, `the launcher is on ${launcherVersion()}`)
    must(await waitFor(assistantOnNewCode, { timeoutMs: 60000 }), 'the assistant does not run the new code')
    await oneOfEach()
    const services = processesNaming(path.join(s.W, 'app')).length
    const after = await owned()
    const lost = sameOwned(before, after)
    must(!lost.length, `changed by the self-update: ${lost.join(', ')} (${JSON.stringify(after)})`)
    const told = await waitFor(async () => (await s.ctl.sent(t)).find(m => m.self && /updated myself/i.test(m.text || '')), { timeoutMs: 90000 })
    must(told, 'the owner was not told in the chat')
    const a = await ask('text (after the self-update)', { text: 'update ke baad?' })
    must(a.answer?.includes('update ke baad'), `answer after the update: ${a.answer}`)
    return `updated to ${newVersion} in ${secs} s after the paste step; one service and one assistant; ${services} process(es) from the app folders; the owner read: "${told.text}"; answer ${a.row.answerSecs} s`
  }, [G])

  await step('a correction from the owner is kept and still used after a power cut and the next login', async () => {
    s.plan({ mode: 'ok', remember: [{ kind: 'correction', text: CORRECTION }] })
    let a
    try { a = await ask('text (a correction)', { text: 'galat, Example Traders ke bill Stock 2026 copy mein jaate hain' }) } finally { s.plan({ mode: 'ok' }) }
    must(a.answer, 'no answer to the correction')
    must(await waitFor(() => fs.readFileSync(files.memory, 'utf8').includes(CORRECTION), { timeoutMs: 15000 }), 'the correction is not in memory.md')
    // Power cut: the assistant and the gateway die at once; run.json and state.json left empty.
    const run = readJson(path.join(A, 'run.json'))
    const svc = readJson(path.join(s.W, 'service.json'))
    for (const pid of [run?.pid, svc?.pid]) if (pid) killHard(pid)
    await sleep(2000)
    for (const f of ['run.json', 'state.json']) fs.writeFileSync(path.join(A, f), '')
    const ran = login(s)
    must(ran.every(x => x.code === 0), `login start failed: ${JSON.stringify(ran)}`)
    if (!(await waitFor(async () => (await s.ctl.state())?.state === 'open', { timeoutMs: 60000 }))) await s.startWhatsApp()
    must(await waitFor(() => status().running, { timeoutMs: 60000 }), `the assistant did not come back after login: ${JSON.stringify(ran)}`)
    await oneOfEach()
    const since = Date.now()
    const b = await ask('text (after the restart)', { text: 'Example Traders ka bill kahan daalun?' })
    must(b.answer, 'no answer after the restart')
    const prompts = s.calls().filter(x => x.t >= since && x.args[0] === 'exec').map(x => x.prompt || '')
    must(prompts.some(p => p.includes(CORRECTION)), 'Codex was not given the correction after the restart')
    must(fs.readFileSync(files.memory, 'utf8').includes(CORRECTION) && fs.readFileSync(files.memory, 'utf8').includes(RULE), 'memory.md lost the correction or the rule')
    return `one service and one assistant after the login; kept in memory.md and given to Codex after the login (${ran.map(x => x.file).join(', ')}); answer ${b.row.answerSecs} s`
  }, [G])

  if (releaseServer) killHard(releaseServer)
}

function tail(file, n = 2500) {
  try { return fs.readFileSync(file, 'utf8').slice(-n) } catch { return '(none)' }
}
