// A small MCP server over stdio (newline-delimited JSON-RPC 2.0) with no dependencies, so it
// starts at once in Claude Code and Codex. Each tool call goes to the one local service.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { paths as getPaths } from './paths.js'
import { TOOLS } from './tools.js'
import { migrateConfig } from './config.js'
import * as runtime from './runtime.js'

const SERVER_INFO = { name: 'whatsapp-gateway', version: '0.2.1' }
const LATEST = '2025-06-18'

export function createMcp({ call = (m, p) => runtime.rpc(m, p, { log: s => process.stderr.write(s) }), write, warm, ready = () => true,
  install = () => runtime.ensureService({ log: s => process.stderr.write(s) }) } = {}) {
  let setupError = null
  const byName = new Map(TOOLS.map(t => [t.name, t]))

  let setup = null
  async function callTool(name, args) {
    const tool = byName.get(name)
    if (!tool) return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] }
    if (!ready()) {
      // First use: install in the background instead of holding the call past the client's timeout.
      if (!setup) setup = install().catch(e => { setup = null; setupError = e.message })
      return { isError: true, content: [{ type: 'text', text: setupError
        ? `The WhatsApp gateway could not install its packages: ${setupError}. Run "wa-gateway doctor" in a terminal.`
        : 'The WhatsApp gateway is installing its packages for the first time (about a minute, needs the internet). Call the tool again in a minute.' }] }
    }
    try {
      const result = await call(tool.method, args || {})
      const content = []
      if (tool.method === 'link' && result?.notice) {
        content.push({ type: 'text', text: result.notice })
        if (result.pairingCode) content.push({ type: 'text', text: `Pairing code: ${result.pairingCode}\n${result.how}` })
        if (result.qrPng && fs.existsSync(result.qrPng)) {
          content.push({ type: 'image', data: fs.readFileSync(result.qrPng).toString('base64'), mimeType: 'image/png' })
          content.push({ type: 'text', text: `QR saved at ${result.qrPng}. ${result.how}` })
        }
      }
      content.push({ type: 'text', text: JSON.stringify(result, null, 2) })
      return { content }
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: e.code ? `[${e.code}] ${e.message}` : e.message }] }
    }
  }

  async function handle(msg) {
    const { id, method, params } = msg
    const isRequest = id !== undefined && id !== null
    const reply = result => isRequest && write({ jsonrpc: '2.0', id, result })
    const fail = (code, message) => isRequest && write({ jsonrpc: '2.0', id, error: { code, message } })
    switch (method) {
      case 'initialize':
        reply({ protocolVersion: params?.protocolVersion || LATEST, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO,
          instructions: 'WhatsApp on the owner\'s own number. Read freely. Sending works only after the owner has switched it on. In the owner\'s own chat ("Message yourself") answer freely; never answer a message marked sentByAgent. To anyone else send only what the owner asked for. Show the link notice to the owner before any QR.' })
        warm?.()
        return
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return
      case 'ping':
        return reply({})
      case 'tools/list':
        return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
      case 'tools/call':
        return reply(await callTool(params?.name, params?.arguments))
      case 'resources/list': return reply({ resources: [] })
      case 'prompts/list': return reply({ prompts: [] })
      default:
        return fail(-32601, `Method not found: ${method}`)
    }
  }

  return { handle, callTool }
}

export function runStdio() {
  const write = obj => process.stdout.write(JSON.stringify(obj) + '\n')
  // An update reaches an existing config.json as soon as the agent starts: the old default cap of
  // 40 becomes none, once. A running service reads the file again within a second.
  try { migrateConfig(getPaths().config) } catch (e) { process.stderr.write(`gateway config: ${e.message}\n`) }
  // Once installed and linked, start the service as soon as an agent connects, so messages keep
  // arriving. Before that, nothing runs until the first tool call.
  const warm = () => {
    if (!runtime.appReady() || !fs.existsSync(path.join(getPaths().auth, 'auth.db'))) return
    runtime.ensureService({ log: s => process.stderr.write(s) })
      .then(() => import('../src/assistant/control.js')).then(c => c.ensureIfOn())
      .catch(e => process.stderr.write(`gateway start: ${e.message}\n`))
  }
  const server = createMcp({ write, warm, ready: runtime.appReady })
  const rl = readline.createInterface({ input: process.stdin })
  rl.on('line', line => {
    if (!line.trim()) return
    let msg
    try { msg = JSON.parse(line) } catch { return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) }
    Promise.resolve(server.handle(msg)).catch(e => msg.id != null && write({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: e.message } }))
  })
  rl.on('close', () => process.exit(0))
}
