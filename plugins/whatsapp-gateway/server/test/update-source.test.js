// Releases come only from this repo's marked GitHub releases over https; a test server is allowed
// only on 127.0.0.1. Nothing here touches the internet: fetch is a stand-in.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sourceConfig, safeFetch, findRelease, envelopeUrl, bundleUrl, REPO } from '../src/update/source.js'

const reply = (status, body = '', headers = {}) => new Response(status >= 300 && status < 400 ? null : body, { status, headers })

function fakeFetch(routes) {
  const seen = []
  const f = async (url, opts) => {
    seen.push(url)
    assert.equal(opts.redirect, 'manual')
    const r = routes[url]
    if (!r) throw new Error(`unexpected ${url}`)
    return typeof r === 'function' ? r() : r
  }
  f.seen = seen
  return f
}

test('the real source is this repo on GitHub over https; other hosts and http are refused', () => {
  const c = sourceConfig({})
  assert.equal(c.api, `https://api.github.com/repos/${REPO}/releases?per_page=30`)
  assert.ok(c.allow(`https://github.com/${REPO}/releases/download/wa-gateway-v1.0.0/x`))
  assert.ok(c.allow('https://objects.githubusercontent.com/abc'))
  assert.ok(!c.allow(`http://github.com/${REPO}`))
  assert.ok(!c.allow('https://github.com.evil.example/x'))
  assert.ok(!c.allow('https://raw.githubusercontent.com/x'))
  assert.ok(!c.allow('https://user@github.com/x'))
  assert.ok(!c.allow('https://github.com:8443/x'))
})

test('a test source is allowed only on 127.0.0.1', () => {
  assert.throws(() => sourceConfig({ WA_GATEWAY_UPDATE_SOURCE: 'http://example.com' }), /127\.0\.0\.1/)
  assert.throws(() => sourceConfig({ WA_GATEWAY_UPDATE_SOURCE: 'https://127.0.0.1:9' }), /127\.0\.0\.1/)
  const c = sourceConfig({ WA_GATEWAY_UPDATE_SOURCE: 'http://127.0.0.1:4567' })
  assert.ok(c.allow('http://127.0.0.1:4567/x'))
  assert.ok(!c.allow('http://127.0.0.1:4568/x'))
})

test('a redirect is followed only to an allowed host', async () => {
  const config = sourceConfig({})
  const a = `https://github.com/${REPO}/releases/download/t/f`
  const ok = fakeFetch({ [a]: reply(302, '', { location: 'https://objects.githubusercontent.com/f' }), 'https://objects.githubusercontent.com/f': reply(200, 'data') })
  assert.equal((await safeFetch(a, { config, fetchImpl: ok })).toString(), 'data')
  const bad = fakeFetch({ [a]: reply(302, '', { location: 'https://evil.example/f' }) })
  await assert.rejects(safeFetch(a, { config, fetchImpl: bad }), /refused to download from evil\.example/)
  assert.deepEqual(bad.seen, [a])
  const down = fakeFetch({ [a]: reply(302, '', { location: 'http://objects.githubusercontent.com/f' }) })
  await assert.rejects(safeFetch(a, { config, fetchImpl: down }), /refused/)
})

test('a download larger than its limit is stopped', async () => {
  const config = sourceConfig({})
  const a = 'https://github.com/x'
  await assert.rejects(safeFetch(a, { config, maxBytes: 3, fetchImpl: fakeFetch({ [a]: reply(200, 'toolong') }) }), /larger than 3/)
  await assert.rejects(safeFetch(a, { config, fetchImpl: fakeFetch({ [a]: reply(404, 'no') }) }), /HTTP 404/)
})

test('only marked releases count, never drafts, pre-releases or other tags; newest first', async () => {
  const config = sourceConfig({})
  const list = [
    { tag_name: 'wa-gateway-v0.9.0', draft: true },
    { tag_name: 'wa-gateway-v0.8.0', prerelease: true },
    { tag_name: 'other-plugin-v5.0.0' },
    { tag_name: 'wa-gateway-v0.3.0' },
    { tag_name: 'wa-gateway-v0.10.0' },
    { tag_name: 'wa-gateway-v0.4.0-beta' },
    { tag_name: 'wa-gateway-v0.2.0' },
  ]
  const f = () => fakeFetch({ [config.api]: () => reply(200, JSON.stringify(list)) })
  assert.deepEqual(await findRelease({ config, floor: '0.2.0', fetchImpl: f() }), { tag: 'wa-gateway-v0.10.0', version: '0.10.0' })
  assert.deepEqual(await findRelease({ config, floor: '0.2.0', refused: ['0.10.0'], fetchImpl: f() }), { tag: 'wa-gateway-v0.3.0', version: '0.3.0' })
  assert.equal(await findRelease({ config, floor: '0.10.0', fetchImpl: f() }), null)
  const rel = { tag: 'wa-gateway-v0.3.0', version: '0.3.0' }
  assert.equal(envelopeUrl(config, rel), `https://github.com/${REPO}/releases/download/wa-gateway-v0.3.0/wa-gateway-update.json`)
  assert.equal(bundleUrl(config, rel), `https://github.com/${REPO}/releases/download/wa-gateway-v0.3.0/wa-gateway-0.3.0.bundle.gz`)
})
