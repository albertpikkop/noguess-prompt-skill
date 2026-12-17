// The MCP layer and the local API, then one end-to-end run: an agent starts the MCP server,
// which starts the real service (not linked), and the read-only guard holds through it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createMcp } from '../lib/mcp.js'
import { TOOLS } from '../lib/tools.js'
import { createApi } from '../src/api.js'
import { request } from '../lib/runtime.js'
import { openGateway, seedHistory, tmpHome } from './helpers.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('MCP: initialize, tools/list, tools/call, errors', async () => {
  const out = []
  const dir = tmpHome()
  const png = path.join(dir, 'qr.png')
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const calls = []
  const call = async (method, params) => {
    calls.push([method, params])
    if (method === 'link') return { notice: 'NOTICE TEXT', qrPng: png, how: 'scan it' }
    if (method === 'sendText') { const e = new Error('Sending is switched off'); e.code = 'read_only'; throw e }
    return { ok: true }
  }
  const mcp = createMcp({ call, write: m => out.push(m) })
  await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })
  assert.equal(out[0].result.protocolVersion, '2025-03-26')
  assert.equal(out[0].result.serverInfo.name, 'whatsapp-gateway')
  await mcp.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })
  assert.equal(out.length, 1)
  await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const names = out[1].result.tools.map(t => t.name)
  assert.equal(names.length, 11)
  for (const n of ['whatsapp_list_chats', 'whatsapp_list_groups', 'whatsapp_group_info', 'whatsapp_read_messages', 'whatsapp_search_messages', 'whatsapp_send_text', 'whatsapp_send_file', 'whatsapp_download_media', 'whatsapp_fetch_older_messages', 'whatsapp_link', 'whatsapp_status']) assert.ok(names.includes(n), n)
  await mcp.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'whatsapp_link', arguments: {} } })
  const content = out[2].result.content
  assert.equal(content[0].text, 'NOTICE TEXT')
  assert.equal(content.find(c => c.type === 'image').mimeType, 'image/png')
  await mcp.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'whatsapp_send_text', arguments: { chat: 'x', text: 'y' } } })
  assert.equal(out[3].result.isError, true)
  assert.match(out[3].result.content[0].text, /\[read_only\]/)
  await mcp.handle({ jsonrpc: '2.0', id: 5, method: 'nope' })
  assert.equal(out[4].error.code, -32601)
  await mcp.handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'whatsapp_read_messages', arguments: { chat: 'a', limit: 5 } } })
  assert.deepEqual(calls.at(-1), ['readMessages', { chat: 'a', limit: 5 }])
})

test('every tool maps to a gateway method', async () => {
  const { gw } = await openGateway()
  for (const t of TOOLS) assert.equal(typeof gw[t.method], 'function', t.method)
})

test('local API: token required, tools dispatched, unknown methods refused', async () => {
  const { gw } = await openGateway()
  seedHistory(gw)
  const srv = createApi(gw, { token: 'secret-token' })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const info = { port: srv.address().port, token: 'secret-token' }
  try {
    assert.equal((await request({ ...info, token: 'wrong' }, 'GET', '/health')).status, 401)
    assert.equal((await request(info, 'GET', '/health')).body.ok, true)
    const r = await request(info, 'POST', '/rpc', { method: 'listChats', params: { kind: 'groups' } })
    assert.equal(r.body.result.length, 1)
    const ro = await request(info, 'POST', '/rpc', { method: 'sendText', params: { chat: 'x', text: 'y' } })
    assert.equal(ro.body.code, 'read_only')
    assert.equal((await request(info, 'POST', '/rpc', { method: 'constructor' })).status, 404)
  } finally { srv.close() }
})

test('end to end: MCP server starts the real service; status works, sending is refused, files are private', async () => {
  const home = tmpHome()
  const env = { ...process.env, WA_GATEWAY_HOME: home, WA_GATEWAY_APP_DIR: ROOT }
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'wa-gateway.js'), 'mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', d => { stderr += d })
  const rl = readline.createInterface({ input: child.stdout })
  const waiting = new Map()
  rl.on('line', l => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id) })
  let id = 0
  const rpc = (method, params) => new Promise(resolve => { id += 1; waiting.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n') })
  try {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    assert.equal(init.result.serverInfo.name, 'whatsapp-gateway')
    const status = await rpc('tools/call', { name: 'whatsapp_status', arguments: {} })
    assert.ok(!status.result.isError, status.result.content?.[0]?.text + stderr)
    const st = JSON.parse(status.result.content.at(-1).text)
    assert.equal(st.state, 'unlinked')
    assert.equal(st.linked, false)
    assert.equal(st.sending.enabled, false)
    const send = await rpc('tools/call', { name: 'whatsapp_send_text', arguments: { chat: '+15550100002', text: 'hi' } })
    assert.equal(send.result.isError, true)
    assert.match(send.result.content[0].text, /read_only/)
    const read = await rpc('tools/call', { name: 'whatsapp_list_chats', arguments: {} })
    assert.deepEqual(JSON.parse(read.result.content.at(-1).text), [])
    if (process.platform !== 'win32') {
      const mode = f => fs.statSync(path.join(home, f)).mode & 0o777
      assert.equal(mode('.'), 0o700)
      assert.equal(mode('config.json'), 0o600)
      assert.equal(mode('service.json'), 0o600)
      assert.equal(mode('store.db'), 0o600)
      assert.equal(mode('logs'), 0o700)
    }
    const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'))
    assert.equal(cfg.sending.enabled, false)
  } finally {
    const info = JSON.parse(fs.readFileSync(path.join(home, 'service.json'), 'utf8'))
    await request(info, 'POST', '/rpc', { method: 'shutdown' }).catch(() => {})
    child.stdin.end()
    await new Promise(r => setTimeout(r, 400))
  }
})

test('the CLI refuses to switch sending on without a person at a terminal', async () => {
  const home = tmpHome()
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'wa-gateway.js'), 'sending', 'on'], { env: { ...process.env, WA_GATEWAY_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] })
  let err = ''
  child.stderr.on('data', d => { err += d })
  const code = await new Promise(r => child.on('exit', r))
  assert.equal(code, 2)
  assert.match(err, /needs the owner at a terminal/)
  const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'))
  assert.equal(cfg.sending.enabled, false)
})
