// The local API: 127.0.0.1 only, a random port, and a bearer token kept in service.json (600).
// The MCP server and the CLI are its only callers.
import http from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { METHODS } from '../lib/tools.js'
import { SendRefused } from './safety.js'

const ADMIN = new Set(['drop', 'shutdown', 'unlink', 'qr'])

export function dispatch(gw, method, params = {}, { onShutdown } = {}) {
  if (method === 'drop') return gw.drop()
  if (method === 'unlink') return gw.unlink()
  if (method === 'qr') return { state: gw.state, qr: gw.qr ? gw.paths.qrPng : null, qrTerminal: gw.qr ? gw.qrTerminal : null, pairingCode: gw.pairingCode || null, linkExpired: !!gw.linkExpired }
  if (method === 'shutdown') { setTimeout(() => onShutdown?.(), 50); return { stopping: true } }
  if (!METHODS.has(method) || typeof gw[method] !== 'function') throw Object.assign(new Error(`Unknown method ${method}`), { status: 404 })
  return gw[method](params || {})
}

function same(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}

export function createApi(gw, { token, onShutdown, logger }) {
  return http.createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const auth = req.headers.authorization || ''
    if (!same(auth, `Bearer ${token}`)) return send(401, { error: 'unauthorized' })
    if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true, pid: process.pid, state: gw.state })
    if (req.method !== 'POST' || req.url !== '/rpc') return send(404, { error: 'not found' })
    let body = ''
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy() })
    req.on('end', async () => {
      let msg
      try { msg = JSON.parse(body || '{}') } catch { return send(400, { error: 'bad json' }) }
      try {
        const result = await dispatch(gw, msg.method, msg.params, { onShutdown })
        send(200, { result })
      } catch (e) {
        if (!(e instanceof SendRefused) && !ADMIN.has(msg.method)) logger?.warn?.({ method: msg.method, err: e.message }, 'rpc error')
        send(e.status || 200, { error: e.message, code: e.code || null })
      }
    })
  })
}
