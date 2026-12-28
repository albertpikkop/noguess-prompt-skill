// state.json: where the assistant has read up to, which messages it answered, which messages in
// the self-chat it sent itself, and the batch it was working on. Saved after every step, so a
// restart neither answers a message twice nor loses one.
import { writePrivateFile } from '../../lib/paths.js'
import { readJson } from './home.js'
import { LINES } from './words.js'

const KEEP_IDS = 300

export function emptyState(now) {
  return { since: null, handled: [], ours: [], inflight: null, startedAt: now, paused: null }
}

export function loadState(P, now) {
  const s = readJson(P.state, null)
  return s && typeof s === 'object' ? { ...emptyState(now), ...s } : emptyState(now)
}

export function saveState(P, state) {
  const trimmed = { ...state, handled: state.handled.slice(-KEEP_IDS), ours: state.ours.slice(-KEEP_IDS) }
  writePrivateFile(P.state, JSON.stringify(trimmed, null, 2) + '\n')
  return trimmed
}

export const tsOf = m => Date.parse(m.time) || 0

// The owner's own new messages: typed or spoken by the owner (not sent through the gateway by
// any agent), newer than the mark, not answered yet. Oldest first.
export function ownerMessages(messages, state) {
  const handled = new Set(state.handled)
  const ours = new Set(state.ours)
  return messages.filter(m => m.from === 'me' && !m.sentByAgent && !ours.has(m.id) && !handled.has(m.id) && tsOf(m) >= (state.since || 0))
}

// The batch to answer now, or null while the owner may still be typing (the newest message is
// younger than groupMs). A batch never waits longer than maxWaitMs from its first message.
// Only messages sent within groupMs of each other belong together: after the computer slept or
// was offline, what came in meanwhile is answered one group at a time, in order.
export function readyBatch(candidates, now, groupMs, maxWaitMs = 30000) {
  if (!candidates.length) return null
  let end = 1
  while (end < candidates.length && tsOf(candidates[end]) - tsOf(candidates[end - 1]) <= groupMs) end++
  if (end < candidates.length) return candidates.slice(0, end)
  const newest = tsOf(candidates.at(-1))
  const oldest = tsOf(candidates[0])
  if (now - newest < groupMs && now - oldest < maxWaitMs) return null
  return candidates
}

// Answers in the self-chat that another agent sent through the gateway after this assistant was
// switched on: then two assistants would answer the owner.
// Only an answer that follows an owner message within two minutes counts: a report the owner's
// own Codex sent to the self-chat on request is not an assistant answering.
export function foreignAnswers(messages, state, windowMs = 120000) {
  const ours = new Set(state.ours)
  const since = state.startedAt || 0
  let lastOwner = -Infinity
  const out = []
  for (const m of messages) {
    if (m.from === 'me' && !m.sentByAgent) { lastOwner = tsOf(m); continue }
    if (m.sentByAgent && !ours.has(m.id) && tsOf(m) > since && m.text !== LINES.working && tsOf(m) - lastOwner <= windowMs) out.push(m)
  }
  return out
}

// After a restart, was the batch it was working on already answered? Yes when its reply was
// saved, or when an agent answer (not the "working on it" line) newer than the batch is in the
// self-chat and is not one of its known earlier answers.
export function inflightAnswered(messages, state) {
  const f = state.inflight
  if (!f) return null
  if (f.replied?.length) return { answered: true, adopt: [] }
  const ours = new Set(state.ours)
  const adopt = messages.filter(m => m.sentByAgent && !ours.has(m.id) && tsOf(m) >= f.lastTs && m.text !== LINES.working).map(m => m.id)
  return { answered: adopt.length > 0, adopt }
}
