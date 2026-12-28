// A stand-in for GitHub's release list and downloads, on 127.0.0.1, in its own process (the
// rehearsal waits on commands that block, and the assistant's own look must get an answer).
// It serves the files named in <folder>/index.json, read again on every request, so the
// rehearsal publishes a release by writing that folder. Every request is logged.
// Usage: node release-server.mjs <folder> <port>
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const [dir, port] = process.argv.slice(2)
if (!dir || !port) { console.error('Usage: node release-server.mjs <folder> <port>'); process.exit(2) }

const index = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')) } catch { return {} } }

http.createServer((req, res) => {
  const name = index()[req.url]
  console.log(`${new Date().toISOString()} ${req.method} ${req.url} ${name ? 200 : 404}`)
  if (!name) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('missing'); return }
  const body = fs.readFileSync(path.join(dir, name))
  res.writeHead(200, { 'content-type': req.url.includes('/releases?') ? 'application/json' : 'application/octet-stream', 'content-length': body.length })
  res.end(body)
}).listen(Number(port), '127.0.0.1', () => console.log(`release server up: pid ${process.pid}, port ${port}`))
