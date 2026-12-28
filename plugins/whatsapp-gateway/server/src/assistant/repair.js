// "Fix yourself": the repairs that are safe to do without the owner at the computer. It downloads
// missing voice files again, forgets Codex flags it once dropped (after a Codex update), asks the
// gateway to reconnect when it is not connected, and says what it did and what is left for a person.
import { setupVoice } from './voice-files.js'
import { runChecks, formatChecks } from './check.js'

// startVoice: starts the voice download in the background (it can take minutes).
export async function repair({ P, settings, rpc, parts, onSettings = () => {}, startVoice }) {
  const did = []
  if (!parts.voice.ready().ok && parts.voice.downloading?.()) did.push('Voice notes: still downloading (a few minutes). Write "check yourself" later.')
  else if (!parts.voice.ready().ok) {
    if (startVoice) { startVoice(); did.push('Voice notes: downloading what they need in the background (a few minutes). Write "check yourself" later.') } else {
      try { (await setupVoice({ P, settings })).forEach(l => did.push(l)) } catch (e) { did.push(`Voice notes: still not set up (${e.message}).`) }
    }
  }
  if (settings.codexDroppedFlags?.length) { onSettings({ codexDroppedFlags: [] }); did.push('Codex: tried again with every option.') }
  try {
    const st = await rpc('status', {})
    if (st.linked && st.state !== 'open') { await rpc('drop', {}).catch(() => {}); did.push('WhatsApp: asked it to reconnect.') }
  } catch {}
  const results = await runChecks({ P, settings, rpc, parts, fromChat: true })
  return `${did.length ? `${did.join('\n')}\n\n` : 'Nothing needed repair.\n\n'}${formatChecks(results)}`
}
