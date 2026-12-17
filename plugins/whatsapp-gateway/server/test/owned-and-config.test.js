// Review fixes: the Codex config is edited in place (other bytes kept, a backup, refuse when
// unreadable); only folders the gateway created are deleted; a queued send is dropped when
// sending is switched off or the cap fills before the socket call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpHome, openGateway, seedHistory, makeConfig, withEnv, ALICE_PN, BOB_PN } from './helpers.js'
import { makePdf } from './fixtures.js'

const CONFIG = [
  '# my Codex settings',
  'model = "gpt-5"   # keep this comment',
  "approval_policy = 'on-request'",
  '',
  '[mcp_servers.github]',
  'command = "npx"',
  'args = [',
  '  "-y",   # spread over lines',
  '  "@modelcontextprotocol/server-github",',
  ']',
  'env = { GITHUB_TOKEN_FILE = "~/.tok", RETRIES = 3 }',
  '',
  '[mcp_servers.whatsapp-gateway]',
  'command = "old-node"',
  'args = ["/old/path.js", "mcp"]',
  '',
  '# this comment belongs to the next table',
  '[profiles.fast]',
  'model = "o4-mini"',
  'notes = """',
  '[mcp_servers.whatsapp-gateway]',
  'this line is inside a string, not a table',
  '"""',
  'since = 1979-05-27T07:32:00Z',
  '',
].join('\n')

const BLOCK = js => `[mcp_servers.whatsapp-gateway]\ncommand = "node"\nargs = [${JSON.stringify(js)}, "mcp"]\nstartup_timeout_sec = 30\ntool_timeout_sec = 180\n`

test('Codex config: only our table changes, every other byte kept, a backup kept, re-run is a no-op', async () => {
  const codex = tmpHome()
  const file = path.join(codex, 'config.toml')
  fs.writeFileSync(file, CONFIG)
  await withEnv({ CODEX_HOME: codex }, async () => {
    const inst = await import('../lib/install.js')
    const r = inst.registerCodex('/x/launcher/bin/wa-gateway.js', { now: new Date('2026-12-17T12:34:56Z') })
    assert.equal(r.ok, true, r.how)
    const text = fs.readFileSync(file, 'utf8')
    const start = CONFIG.indexOf('[mcp_servers.whatsapp-gateway]')
    const oldEnd = 'args = ["/old/path.js", "mcp"]\n'
    const end = CONFIG.indexOf(oldEnd) + oldEnd.length
    assert.equal(text, CONFIG.slice(0, start) + BLOCK('/x/launcher/bin/wa-gateway.js') + CONFIG.slice(end))
    assert.equal(fs.readFileSync(path.join(codex, 'config.toml.bak-20261217T123456'), 'utf8'), CONFIG)
    const again = inst.registerCodex('/x/launcher/bin/wa-gateway.js', { now: new Date('2026-12-18T00:00:00Z') })
    assert.match(again.how, /already up to date/)
    assert.equal(fs.readFileSync(file, 'utf8'), text)
    assert.equal(fs.readdirSync(codex).filter(f => f.includes('.bak-')).length, 1)
  })
})

test('Codex config: added at the end when missing, nothing before it changes (CRLF kept, Windows path escaped)', async () => {
  const codex = tmpHome()
  const file = path.join(codex, 'config.toml')
  const orig = 'model = "x"\r\n\r\n[mcp_servers.other]\r\ncommand = "keep"\r\n'
  fs.writeFileSync(file, orig)
  const js = 'C:\\Users\\A B\\.whatsapp-gateway\\launcher\\bin\\wa-gateway.js'
  await withEnv({ CODEX_HOME: codex }, async () => {
    const inst = await import('../lib/install.js')
    assert.equal(inst.registerCodex(js).ok, true)
    const text = fs.readFileSync(file, 'utf8')
    assert.ok(text.startsWith(orig))
    assert.equal(text.slice(orig.length), '\r\n' + BLOCK(js).replace(/\n/g, '\r\n'))
  })
})

test('Codex config: a new file holds only our table', async () => {
  const codex = tmpHome()
  await withEnv({ CODEX_HOME: codex }, async () => {
    const inst = await import('../lib/install.js')
    const r = inst.registerCodex('/x/l.js')
    assert.equal(r.ok, true)
    assert.equal(r.backup, null)
    assert.equal(fs.readFileSync(path.join(codex, 'config.toml'), 'utf8'), BLOCK('/x/l.js'))
  })
})

test('Codex config: a file it cannot read, or one that sets our table another way, is refused and left alone', async () => {
  const bads = [
    'model = = "x"\n',
    '[mcp_servers]\nwhatsapp-gateway = { command = "mine" }\n',
    'mcp_servers = { a = { command = "x" } }\n',
    'x = """never closed\n',
    '[[mcp_servers.whatsapp-gateway]]\ncommand = "x"\n',
  ]
  for (const bad of bads) {
    const codex = tmpHome()
    const file = path.join(codex, 'config.toml')
    fs.writeFileSync(file, bad)
    await withEnv({ CODEX_HOME: codex }, async () => {
      const inst = await import('../lib/install.js')
      const r = inst.registerCodex('/x/l.js')
      assert.equal(r.ok, false, bad)
      assert.match(r.how, /refused/)
      assert.match(r.how, /\[mcp_servers\.whatsapp-gateway\]/)
      assert.equal(fs.readFileSync(file, 'utf8'), bad)
      assert.deepEqual(fs.readdirSync(codex), ['config.toml'])
    })
  }
})

test('removeOwned: only marked folders inside the root; links and foreign folders untouched', async () => {
  const { makeOwnedDir, removeOwned, MARK } = await import('../lib/owned.js')
  const root = tmpHome()
  const outside = tmpHome()
  fs.writeFileSync(path.join(outside, 'precious.txt'), 'keep me')
  fs.writeFileSync(path.join(outside, MARK), 'planted')
  // a folder of ours by name but without the marker
  const foreign = path.join(root, 'foreign')
  fs.mkdirSync(foreign)
  fs.writeFileSync(path.join(foreign, 'mine.txt'), 'x')
  assert.match(removeOwned(foreign, root).reason, /not created by the gateway/)
  assert.ok(fs.existsSync(path.join(foreign, 'mine.txt')))
  // a link (a junction on Windows) to a marked folder elsewhere
  const link = path.join(root, 'link')
  fs.symlinkSync(outside, link, 'junction')
  assert.match(removeOwned(link, root).reason, /link/)
  assert.ok(fs.lstatSync(link).isSymbolicLink())
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'keep me')
  // a marked folder outside the root
  assert.match(removeOwned(outside, root).reason, /outside/)
  assert.ok(fs.existsSync(path.join(outside, 'precious.txt')))
  // the root itself
  assert.ok(removeOwned(root, root).reason)
  assert.ok(fs.existsSync(root))
  // ours: removed; a link inside it goes, what it points to stays
  const ours = makeOwnedDir(path.join(root, 'ours'))
  fs.mkdirSync(path.join(ours, 'sub'))
  fs.writeFileSync(path.join(ours, 'sub', 'f'), 'y')
  fs.symlinkSync(outside, path.join(ours, 'inner-link'), 'junction')
  assert.equal(removeOwned(ours, root).removed, true)
  assert.equal(fs.existsSync(ours), false)
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'keep me')
  assert.ok(fs.existsSync(path.join(outside, MARK)))
})

test('installLauncher refuses to replace a launcher folder it did not create; the skill copy skips a foreign folder', async () => {
  const home = tmpHome()
  const codex = tmpHome()
  fs.mkdirSync(path.join(home, 'launcher'), { recursive: true })
  fs.writeFileSync(path.join(home, 'launcher', 'mine.txt'), 'x')
  fs.mkdirSync(path.join(codex, 'skills', 'whatsapp-gateway'), { recursive: true })
  fs.writeFileSync(path.join(codex, 'skills', 'whatsapp-gateway', 'SKILL.md'), 'my own skill\n')
  await withEnv({ WA_GATEWAY_HOME: home, CODEX_HOME: codex }, async () => {
    const inst = await import('../lib/install.js')
    assert.throws(() => inst.installLauncher(), /Not replacing the launcher/)
    assert.equal(fs.readFileSync(path.join(home, 'launcher', 'mine.txt'), 'utf8'), 'x')
    assert.deepEqual(fs.readdirSync(home).filter(n => n.startsWith('launcher')), ['launcher'])
    const r = inst.installCodexSkill()
    assert.equal(r.ok, false)
    assert.match(r.how, /skipped/)
    assert.equal(fs.readFileSync(path.join(codex, 'skills', 'whatsapp-gateway', 'SKILL.md'), 'utf8'), 'my own skill\n')
    // once the foreign folder is gone, the launcher is ours and a re-run replaces it
    fs.rmSync(path.join(home, 'launcher'), { recursive: true })
    inst.installLauncher()
    inst.installLauncher()
    assert.ok(fs.existsSync(path.join(home, 'launcher', 'bin', 'wa-gateway.js')))
    assert.ok(fs.existsSync(path.join(home, 'launcher', '.wa-gateway-owned')))
  })
})

test('a send queued before the owner switched sending off is dropped right before the socket call (text and file)', async () => {
  let release
  const gateOpen = new Promise(r => { release = r })
  const ctx = await openGateway({ config: makeConfig({ sending: { enabled: true } }), sleep: () => gateOpen })
  seedHistory(ctx.gw)
  const pdf = path.join(tmpHome(), 'q.pdf')
  fs.writeFileSync(pdf, makePdf(1))
  const text = ctx.gw.sendText({ chat: ALICE_PN, text: 'queued text' })
  const file = ctx.gw.sendFile({ chat: ALICE_PN, path: pdf })
  await new Promise(r => setTimeout(r, 300)) // both accepted and waiting in the queue
  ctx.cfgBox.value = makeConfig() // the owner switches sending off
  release()
  await assert.rejects(text, e => e.code === 'read_only' && /waited in the queue/.test(e.message))
  await assert.rejects(file, e => e.code === 'read_only')
  assert.equal(ctx.sock().sent.length, 0)
  assert.equal(ctx.store.sendsToday(), 0)
})

test('the daily cap is checked again right before the socket call', async () => {
  let release
  const gateOpen = new Promise(r => { release = r })
  const ctx = await openGateway({ config: makeConfig({ sending: { enabled: true, dailyCap: 5 } }), sleep: () => gateOpen })
  seedHistory(ctx.gw)
  const p = ctx.gw.sendText({ chat: ALICE_PN, text: 'one' })
  await new Promise(r => setTimeout(r, 50))
  // the cap filled up elsewhere while this one waited
  for (let i = 0; i < 5; i++) ctx.store.recordSend(BOB_PN, 'text', `X${i}`)
  release()
  await assert.rejects(p, e => e.code === 'daily_cap')
  assert.equal(ctx.sock().sent.length, 0)
})
