// keygen never writes over a public key already in the repo: a second keygen would lock every
// installed assistant out of the next release. Run on a copy of the plugin, with throwaway keys.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { tmpHome } from './helpers.js'
import { pluginCopy } from './update-helpers.js'

function copyDeep(key) {
  const base = tmpHome()
  const dir = path.join(base, 'repo', 'plugins', 'plugin')
  fs.cpSync(pluginCopy('1.0.0', key ? { key } : {}), dir, { recursive: true })
  return { base, cli: path.join(dir, 'server', 'src', 'update', 'release-cli.js'), pem: path.join(dir, 'server', 'src', 'update', 'release-key.pem') }
}

test('keygen refuses when release-key.pem is there already, and writes no private key', () => {
  const c = copyDeep('-----BEGIN PUBLIC KEY-----\nEXISTING\n-----END PUBLIC KEY-----\n')
  const out = path.join(c.base, 'new.key')
  const r = spawnSync(process.execPath, [c.cli, 'keygen', out], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /release-key\.pem is there already/)
  assert.match(fs.readFileSync(c.pem, 'utf8'), /EXISTING/)
  assert.equal(fs.existsSync(out), false)
})

test('keygen with no key yet writes both', () => {
  const c = copyDeep(null)
  const out = path.join(c.base, 'new.key')
  const r = spawnSync(process.execPath, [c.cli, 'keygen', out], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(fs.readFileSync(c.pem, 'utf8'), /BEGIN PUBLIC KEY/)
  assert.ok(fs.existsSync(out))
})

test('the setup step locks the key to wa-gateway-v* tags, the owner as reviewer, and protected tags', () => {
  const readme = fs.readFileSync(new URL('../src/update/README.md', import.meta.url), 'utf8')
  assert.match(readme, /"reviewers":\[\{"type":"User"/)
  assert.match(readme, /"custom_branch_policies":true/)
  assert.match(readme, /deployment-branch-policies -f name='wa-gateway-v\*' -f type=tag/)
  assert.match(readme, /"target":"tag","enforcement":"active"/)
  assert.match(readme, /refs\/tags\/wa-gateway-v\*/)
  assert.ok(readme.indexOf('rulesets --input') < readme.indexOf('gh secret set'), 'the rules come before the key')
})
