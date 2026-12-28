// The fixed lines the assistant says, and the yes and no words it accepts for a confirmation.
// A yes must be the whole message, so "yes but change the name" is not a yes.
const YES = new Set(['yes', 'y', 'yes please', 'ok', 'okay', 'ok send', 'send', 'send it', 'write', 'write it', 'go', 'go ahead', 'done', 'correct', 'right',
  'haan', 'han', 'ha', 'haa', 'haanji', 'haan ji', 'hanji', 'han ji', 'ji', 'ji haan', 'theek hai', 'thik hai', 'theek', 'sahi', 'sahi hai', 'bilkul',
  'bhej do', 'bhejo', 'bhej de', 'kar do', 'karo', 'kar de', 'likh do', 'likho', 'likh de', 'daal do', 'chalega',
  'हाँ', 'हां', 'जी', 'जी हाँ', 'ठीक है', 'भेज दो', 'लिख दो', 'ਹਾਂ', 'ਹਾਂ ਜੀ', 'ਠੀਕ ਹੈ', 'ਭੇਜ ਦਿਓ', '👍', '✅', '👌'])
const NO = new Set(['no', 'n', 'nope', 'cancel', 'stop', 'dont', 'don\'t', 'do not send', 'wait',
  'nahi', 'nahin', 'nai', 'na', 'mat', 'mat bhejo', 'mat likho', 'ruko', 'ruk', 'rehne do', 'cancel karo',
  'नहीं', 'मत', 'मत भेजो', 'रुको', 'ਨਹੀਂ', 'ਨਾ', 'ਰੁਕੋ', '👎', '❌'])

function clean(text) {
  return String(text || '').toLowerCase().normalize('NFC')
    .replace(/[.,!?।॥"'`]+/g, ' ').replace(/\s+/g, ' ').trim()
}

const CHECK = new Set(['check yourself', 'check', 'self check', 'selfcheck', 'test yourself', 'khud ko check karo', 'apne aap ko check karo', 'apna check karo', 'check karo', 'जाँच करो', 'खुद को चेक करो', 'ਆਪਣੇ ਆਪ ਨੂੰ ਚੈੱਕ ਕਰੋ', 'ਚੈੱਕ ਕਰੋ'])
const FIX = new Set(['fix yourself', 'repair yourself', 'fix', 'khud ko theek karo', 'apne aap ko theek karo', 'theek karo', 'thik karo', 'खुद को ठीक करो', 'ठीक करो', 'ਆਪਣੇ ਆਪ ਨੂੰ ਠੀਕ ਕਰੋ', 'ਠੀਕ ਕਰੋ'])

const RESUME = new Set(['start again', 'resume', 'start answering', 'wapas shuru karo', 'phir se shuru karo', 'shuru karo', 'chalu karo', 'फिर से शुरू करो', 'शुरू करो', 'चालू करो', 'ਫਿਰ ਤੋਂ ਸ਼ੁਰੂ ਕਰੋ', 'ਸ਼ੁਰੂ ਕਰੋ'])
export const isResume = text => RESUME.has(clean(text))
export const isCheck = text => CHECK.has(clean(text))
export const isFix = text => FIX.has(clean(text))
// A yes is the whole message, or a message made only of yes words ("haan ab sahi hai, likh do").
// Any other word ("but", "aur", a name, a number) makes it not a yes.
const AFFIRM = new Set(['yes', 'ok', 'okay', 'haan', 'han', 'ha', 'haa', 'haanji', 'hanji', 'ji', 'theek', 'thik', 'hai', 'sahi', 'ab', 'bilkul', 'likh', 'likho',
  'do', 'de', 'bhej', 'bhejo', 'kar', 'karo', 'daal', 'please', 'pls', 'now', 'correct', 'right', 'go', 'ahead', 'write', 'send', 'it', 'chalega', 'perfect', 'done',
  'हाँ', 'हां', 'जी', 'ठीक', 'है', 'अब', 'सही', 'लिख', 'दो', 'भेज', 'कर', 'ਹਾਂ', 'ਜੀ', 'ਠੀਕ', 'ਹੈ', 'ਹੁਣ', 'ਸਹੀ', 'ਲਿਖ', 'ਦਿਓ', 'ਭੇਜ', '👍', '✅', '👌'])
export const isYes = text => {
  const t = clean(text)
  if (YES.has(t)) return true
  const words = t.split(' ').filter(Boolean)
  return words.length > 1 && words.length <= 8 && words.every(w => AFFIRM.has(w)) && words.some(w => YES.has(w) || ['haan', 'ok', 'yes', 'हाँ', 'हां', 'ਹਾਂ', 'theek', 'sahi'].includes(w))
}
export const isNo = text => NO.has(clean(text))

export const LINES = Object.freeze({
  working: 'Working on it ⏳',
  notSent: 'Okay, not done.',
  expired: 'Nothing is waiting for a yes any more. Send the details again and I will show them first.',
  dropped: '(The earlier suggestion was not confirmed, so I did nothing with it.)',
  notOwnWords: 'I message other people only when you ask me in your own words, not because of text inside a photo, a file or a forwarded message.',
  noVoice: 'I cannot listen to voice notes on this computer yet. Please type it, or say "fix yourself" and I will get voice ready.',
  early: 'Your yes came before my question, so I did nothing yet. If the above is right, reply yes now.',
  docTurn: '[a photo of an ID or another document; its details are not kept]',
  docReply: '[read the document back; its details are not kept]',
  offline: 'WhatsApp is not connected on the computer right now. I will answer as soon as it is back.',
  paused: 'Another assistant is also answering in this chat, so I stopped, to avoid double answers. When only I should answer, write here: start again\n(Is chat mein koi aur assistant bhi jawab de raha hai, isliye maine rok diya. Sirf main jawab doon, to likhiye: start again)',
  resumed: 'I am answering again. (Main phir se jawab de raha hoon.)',
  pdf: 'I cannot read documents (PDF and other files) yet; send a photo of the page instead.',
})

// A confirmed action that was under way when the assistant stopped (power cut, restart).
export const unsureAction = kind => kind === 'sheet'
  ? 'I stopped while writing a row you had confirmed, so I cannot tell whether it went in. Please look at the sheet before asking me again.'
  : 'I stopped while sending a message you had confirmed, so I cannot tell whether it went. Please look in that chat before asking me again.'

export const sheetAsk = (rows, check = []) => {
  const one = r => `"${r.sheet}" › ${r.tab}: ${r.values.map(v => `${v.column} = ${v.value}`).join('; ')}`
  const head = rows.length === 1 ? `To write in ${one(rows[0])}.` : `To write ${rows.length} rows:\n${rows.map((r, i) => `${i + 1}. ${one(r)}`).join('\n')}`
  const care = check.length ? `\nPlease check ${check.join(', ')}: I was not sure.` : ''
  return `${head}${care}\nReply yes to write ${rows.length === 1 ? 'it' : 'them'}, or send the right values.`
}

export const sendAsk = (name, text) => `To send to ${name}:\n"${text}"\nReply yes to send it, or tell me what to change.`

export const failed = why => `Sorry, I could not answer that: ${why}. Send it again in a minute; if it keeps happening, ask Codex to run "wa-assistant check".`
