// What the owner can write in their own chat about updates, and the lines the assistant says.
// A command must be the whole message, so "update yourself later" is not one.
const clean = t => String(t || '').toLowerCase().normalize('NFC').replace(/[.,!?।॥"'`]+/g, ' ').replace(/\s+/g, ' ').trim()

const NOW = new Set(['update yourself', 'update', 'update now', 'khud ko update karo', 'apne aap ko update karo', 'update karo', 'update kar lo', 'खुद को अपडेट करो', 'अपडेट करो', 'ਆਪਣੇ ਆਪ ਨੂੰ ਅੱਪਡੇਟ ਕਰੋ', 'ਅੱਪਡੇਟ ਕਰੋ'])
const STOP = new Set(['stop updates', 'stop updating', 'no updates', 'updates off', 'update band karo', 'updates band karo', 'update mat karo', 'अपडेट बंद करो', 'ਅੱਪਡੇਟ ਬੰਦ ਕਰੋ'])
const START = new Set(['start updates', 'updates on', 'update chalu karo', 'updates chalu karo', 'अपडेट चालू करो', 'ਅੱਪਡੇਟ ਚਾਲੂ ਕਰੋ'])

// 'now' | 'stop' | 'start' | null. Cheap: it runs on every message.
export function updateCommand(text) {
  if (!text || text.length > 60) return null
  const c = clean(text)
  if (NOW.has(c)) return 'now'
  if (STOP.has(c)) return 'stop'
  if (START.has(c)) return 'start'
  return null
}

export const SAY = Object.freeze({
  howToStop: 'I keep myself up to date: once a day I look for a new official version and install it when you are not chatting. To stop that, write: stop updates',
  stopped: 'Updates are off. Write "start updates" to switch them on again, or "update yourself" to update once.',
  started: 'Updates are on again. I look once a day.',
  looking: 'Looking for a new version now. If there is one, I install it and am back in a minute or two.',
  noKey: 'Updates are not set up in this version yet, so I cannot update myself. Nothing changed.',
  updated: v => `I updated myself to version ${v}. Everything works as before.`,
  latest: v => `I am already on the newest version (${v}).`,
  wentBack: (to, from) => `Version ${to} did not pass my checks, so I went back to ${from}. Nothing else changed.`,
  refused: v => `I found version ${v}, but it did not pass my safety check (its signature or contents are not right), so I did not install it and will not try it again. Nothing changed.`,
  notNow: 'I could not look for a new version just now (no internet, or WhatsApp is not running). I will try again later by myself.',
  stuck: 'An update did not work and I could not go back to the old version by myself. Please ask Codex to run the WhatsApp gateway install line again.',
})
