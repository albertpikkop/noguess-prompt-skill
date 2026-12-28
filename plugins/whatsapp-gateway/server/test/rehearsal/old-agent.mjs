// The kind of assistant a student's own Codex builds by hand inside the gateway folder: a small
// Node script that reads the owner's own chat through the gateway's local service and answers
// every new message. It is copied into "<gateway home>/<its folder>/bot.mjs" and started from
// the owner's Startup folder. It writes only bot.log (its own data files stay as they were).
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const service = path.join(here, '..', 'service.json')
const config = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'))
const log = line => fs.appendFileSync(path.join(here, 'bot.log'), `${new Date().toISOString()} ${line}\n`)
const sleep = ms => new Promise(r => setTimeout(r, ms))

function rpc(method, params) {
  const info = JSON.parse(fs.readFileSync(service, 'utf8'))
  const data = JSON.stringify({ method, params })
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: info.port, path: '/rpc', method: 'POST', timeout: 10000, headers: { authorization: `Bearer ${info.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, res => {
      let s = ''
      res.on('data', c => { s += c })
      res.on('end', () => { try { const j = JSON.parse(s); j.error ? reject(new Error(j.error)) : resolve(j.result) } catch (e) { reject(e) } })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.end(data)
  })
}

const started = Date.now()
const seen = new Set()
log(`started pid ${process.pid}`)
for (;;) {
  try {
    const { messages } = await rpc('readMessages', { chat: 'me', limit: 30 })
    for (const m of messages) {
      if (m.from !== 'me' || m.sentByAgent || seen.has(m.id) || Date.parse(m.time) < started - 2000) continue
      seen.add(m.id)
      await rpc('sendText', { chat: 'me', text: `${config.assistantName}: noted "${String(m.text || '[media]').slice(0, 60)}"`, link_preview: false })
      log(`answered ${m.id}`)
    }
  } catch (e) { log(`wait: ${e.message}`) }
  await sleep(1500)
}
