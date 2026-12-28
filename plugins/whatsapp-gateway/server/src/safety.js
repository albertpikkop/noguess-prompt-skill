// The send gate: read-only by default, an optional chat allowlist, an optional daily cap (none by
// default), one send at a time, a random pause and a typing indicator before each send to
// another person. The owner's own chat ("Message yourself", `self`) still needs sending on, but
// skips the allowlist, the cap and the pause: nobody else is messaged there.

export class SendRefused extends Error {
  constructor(code, message) { super(message); this.code = code }
}

export const READ_ONLY_MESSAGE =
  'Sending is switched off (read-only mode, the default). Only the owner can switch it on: ' +
  'in a terminal run "wa-gateway sending on", or set "sending": { "enabled": true } in ' +
  'config.json in the gateway folder. Reading, searching and downloading work without it.'

// Prefix of the kind stored for a send to the owner's own chat; such sends are not counted.
export const SELF_KIND = 'self-'

export function digits(s) { return String(s || '').replace(/\D/g, '') }

export function chatAllowed(allowed, jidAliases) {
  if (!allowed || !allowed.length) return true
  const wanted = new Set()
  for (const a of allowed) {
    const s = String(a).trim()
    if (s.includes('@')) wanted.add(s)
    else if (digits(s)) wanted.add(`${digits(s)}@s.whatsapp.net`)
  }
  return jidAliases.some(j => wanted.has(j))
}

export class SendGate {
  constructor({ getConfig, freshConfig, store, sleep = ms => new Promise(r => setTimeout(r, ms)), random = Math.random, now = Date.now }) {
    this.getConfig = getConfig
    // Read straight from config.json for the last check before a send (no cache).
    this.freshConfig = freshConfig || getConfig
    this.store = store
    this.sleep = sleep
    this.random = random
    this.now = now
    this.chain = Promise.resolve()
  }

  // Throws SendRefused when the send must not happen. Cheap; call before any work.
  check(jidAliases, { fresh = false, self = false } = {}) {
    const s = (fresh ? this.freshConfig() : this.getConfig()).sending
    if (!s.enabled) throw new SendRefused('read_only', READ_ONLY_MESSAGE)
    if (self) return { used: this.store.sendsToday(this.now()), cap: s.dailyCap }
    if (!chatAllowed(s.allowedChats, jidAliases)) {
      throw new SendRefused('not_allowed', 'This chat is not in sending.allowedChats in config.json, so the gateway will not send to it.')
    }
    const used = this.store.sendsToday(this.now())
    if (s.dailyCap > 0 && used >= s.dailyCap) {
      throw new SendRefused('daily_cap', `Daily send cap reached (${used} of ${s.dailyCap} today). It resets at local midnight; the owner can change sending.dailyCap in config.json.`)
    }
    return { used, cap: s.dailyCap }
  }

  delayMs() {
    const s = this.getConfig().sending
    const lo = Math.max(0, Number(s.minDelaySeconds) || 0)
    const hi = Math.max(lo, Number(s.maxDelaySeconds) || lo)
    return Math.round((lo + (hi - lo) * this.random()) * 1000)
  }

  // The random pause, with "typing..." shown for its last part. Never used for the owner's own chat.
  async pace(wait, { presence, typingState, textLength, typing: showTyping }) {
    if (!showTyping || !presence) return this.sleep(wait)
    const typing = Math.min(wait, Math.max(1000, Math.min(8000, textLength * 60)))
    await this.sleep(wait - typing)
    await presence(typingState).catch(() => {})
    await this.sleep(typing)
    await presence('paused').catch(() => {})
  }

  // Runs `send` in the one-at-a-time queue, after the pause and typing indicator.
  // `presence(state)` shows composing/recording/paused in the chat.
  run({ jidAliases, presence, typingState = 'composing', textLength = 0, send, kind, self = false }) {
    const job = this.chain.then(async () => {
      this.check(jidAliases, { self }) // again: the cap or the switch may have changed while queued
      const s = this.getConfig().sending
      const wait = self ? 0 : this.delayMs()
      if (!self) await this.pace(wait, { presence, typingState, textLength, typing: s.typing })
      // Last check, with nothing awaited between it and the socket call: a send queued before the
      // owner switched sending off, or before the cap filled, is dropped here.
      try { this.check(jidAliases, { fresh: true, self }) } catch (e) {
        if (e instanceof SendRefused) e.message = `Not sent: ${e.message} (it changed while this message waited in the queue)`
        throw e
      }
      const result = await send()
      // Every send is recorded (so the agent can tell its own messages apart); a self-chat send is
      // recorded as such and is never counted against the cap.
      this.store.recordSend(jidAliases[0], self ? `${SELF_KIND}${kind}` : kind, result?.key?.id, this.now())
      return { result, waitedMs: wait }
    })
    this.chain = job.catch(() => {})
    return job
  }
}
