// Where releases come from: only this repo's GitHub releases tagged wa-gateway-v<x.y.z> (never the
// main branch), only over https, only from GitHub's own hosts, redirects checked one by one.
// WA_GATEWAY_UPDATE_SOURCE may point at a server on this computer (127.0.0.1) for the tests;
// any other value is refused. The signature is checked after download in any case.
import { compareVersions } from './semver.js'
import { TAG_PREFIX, ENVELOPE_FILE, bundleFile } from './release.js'

export const REPO = 'albertpikkop/noguess-prompt-skill'
const GITHUB_HOSTS = new Set(['github.com', 'api.github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'])
const UA = 'whatsapp-gateway-updater'

export function sourceConfig(env = process.env) {
  const local = env.WA_GATEWAY_UPDATE_SOURCE
  if (local) {
    const u = new URL(local)
    if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1') throw new Error('WA_GATEWAY_UPDATE_SOURCE may only name a test server on 127.0.0.1')
    const origin = u.origin
    return { api: `${origin}/repos/${REPO}/releases?per_page=30`, download: `${origin}/${REPO}/releases/download/`, allow: url => new URL(url).origin === origin }
  }
  return {
    api: `https://api.github.com/repos/${REPO}/releases?per_page=30`,
    download: `https://github.com/${REPO}/releases/download/`,
    allow: url => { const x = new URL(url); return x.protocol === 'https:' && GITHUB_HOSTS.has(x.hostname) && !x.username && !x.password && (!x.port || x.port === '443') },
  }
}

async function readCapped(res, maxBytes) {
  const len = Number(res.headers.get('content-length') || 0)
  if (len > maxBytes) throw new Error(`the download is larger than ${maxBytes} bytes`)
  const chunks = []
  let got = 0
  for await (const c of res.body) {
    got += c.length
    if (got > maxBytes) throw new Error(`the download is larger than ${maxBytes} bytes`)
    chunks.push(Buffer.from(c))
  }
  return Buffer.concat(chunks)
}

// GET a URL and return its bytes. Every hop must pass config.allow; at most 5 redirects.
export async function safeFetch(url, { config, maxBytes = 1024 * 1024, timeoutMs = 60000, fetchImpl = globalThis.fetch } = {}) {
  let at = url
  for (let hop = 0; hop < 6; hop++) {
    if (!config.allow(at)) throw Object.assign(new Error(`refused to download from ${new URL(at).host}`), { code: 'REFUSED' })
    const res = await fetchImpl(at, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': UA, accept: 'application/octet-stream, application/json' } })
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      try { await res.body?.cancel() } catch {}
      if (!loc) throw new Error(`a redirect without a location from ${new URL(at).host}`)
      at = new URL(loc, at).toString()
      continue
    }
    if (res.status !== 200) { try { await res.body?.cancel() } catch {} throw new Error(`HTTP ${res.status} from ${new URL(at).host}`) }
    return await readCapped(res, maxBytes)
  }
  throw new Error('too many redirects')
}

const TAG = new RegExp(`^${TAG_PREFIX}(\\d+\\.\\d+\\.\\d+)$`)

// The newest marked release that is newer than `floor` and not refused, or null.
export async function findRelease({ config, floor, refused = [], fetchImpl }) {
  const raw = await safeFetch(config.api, { config, fetchImpl, maxBytes: 4 * 1024 * 1024 })
  let list
  try { list = JSON.parse(raw.toString('utf8')) } catch { throw new Error('the release list is not JSON') }
  if (!Array.isArray(list)) throw new Error('the release list is not a list')
  const marked = list
    .filter(r => r && !r.draft && !r.prerelease && typeof r.tag_name === 'string' && TAG.test(r.tag_name))
    .map(r => ({ tag: r.tag_name, version: TAG.exec(r.tag_name)[1] }))
    .filter(r => compareVersions(r.version, floor) > 0 && !refused.includes(r.version))
    .sort((a, b) => compareVersions(b.version, a.version))
  return marked[0] || null
}

export const envelopeUrl = (config, rel) => `${config.download}${rel.tag}/${ENVELOPE_FILE}`
export const bundleUrl = (config, rel) => `${config.download}${rel.tag}/${bundleFile(rel.version)}`
