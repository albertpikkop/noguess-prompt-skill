import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SKILL = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'whatsapp-gateway', 'SKILL.md'), 'utf8')
const section = title => SKILL.slice(SKILL.indexOf(title), SKILL.indexOf('\n## ', SKILL.indexOf(title) + 1))

test('"update my WhatsApp skill" alone never takes over the owner\'s own agent', () => {
  const update = section('## Updating (when the owner asks)')
  assert.match(update, /stays the owner's: an update never\s+stops, moves or replaces it/)
  assert.doesNotMatch(update, /offer the ready assistant/)
  assert.match(update, /Never switch sending on or off in an update\./)
})

test('"... and move Sunny to the new assistant" is the yes for that one agent, with no second question', () => {
  const own = section('## The owner\'s own assistant (wa-assistant)')
  assert.match(own, /\*\*"Move <name> to the new assistant"\*\*/)
  assert.match(own, /those words are the owner's yes, for that one old\s+assistant only\. Ask nothing more\./)
  assert.match(own, /`wa-assistant upgrade --from "<name>" --yes`/)
  assert.match(own, /If sending is off,\s+do not switch it on/)
  assert.match(section('## Updating (when the owner asks)'), /move <name> to the new\s+assistant" do the move/)
  assert.match(SKILL.slice(0, SKILL.indexOf('\n---', 4)), /"move Sunny to the new assistant"/, 'the skill is picked for these words')
})
