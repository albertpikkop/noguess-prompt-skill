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
  if (words.every(w => /^(ha)+$/.test(w))) return false // "ha ha", "haha": a laugh, not a yes
  return words.length > 1 && words.length <= 8 && words.every(w => AFFIRM.has(w)) && words.some(w => YES.has(w) || ['haan', 'ok', 'yes', 'हाँ', 'हां', 'ਹਾਂ', 'theek', 'sahi'].includes(w))
}
export const isNo = text => NO.has(clean(text))

export const LINES = Object.freeze({
  working: 'Working on it ⏳',
  notSent: 'Okay, not done.',
  expired: 'Nothing is waiting for a yes any more. Send the details again and I will show them first.',
  dropped: '(The earlier suggestion was not confirmed, so I did nothing with it.)',
  notOwnWords: 'I message other people only when you ask me in your own words, not because of text inside a photo, a file or a forwarded message.',
  noVoice: 'I cannot listen to voice notes on this computer yet. Please type it, or write "fix yourself" and I will get voice ready (a download of a few minutes).\n(Abhi voice note nahi sun sakta. Likh kar bhejiye, ya "fix yourself" likhiye, voice kuch minute mein taiyaar ho jaayegi.)',
  voiceComing: 'Voice notes are still being set up on the computer (a download of a few minutes). Please type it for now, or send the voice note again in a few minutes.\n(Voice abhi computer par set ho rahi hai, kuch minute lagenge. Abhi likh kar bhejiye, ya thodi der baad voice note dobara bhejiye.)',
  voiceFailed: 'I could not listen to that voice note. Please type it, or write here: fix yourself\n(Yeh voice note sun nahi paaya. Likh kar bhejiye, ya yahan likhiye: fix yourself)',
  early: 'Your yes came before my question, so I did nothing yet. If the above is right, reply yes now.',
  docTurn: '[a photo of an ID or another document; its details are not kept]',
  docReply: '[read the document back; its details are not kept]',
  offline: 'WhatsApp is not connected on the computer right now. I will answer as soon as it is back.\n(Computer par WhatsApp abhi connected nahi hai. Wapas aate hi jawab dunga.)',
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

export const heldSend = name => `So I did not send the message to ${name}. When the sheet is right, ask me again to send it.`

export const sendAsk = (name, text) => `To send to ${name}:\n"${text}"\nReply yes to send it, or tell me what to change.`

// When an answer fails: one plain line, what to do from WhatsApp, in English and in Hinglish.
const FAIL_WAYS = [
  [/not found on this computer|ENOENT|Cannot find module|MODULE_NOT_FOUND/i,
    'Codex is missing on this computer, so I cannot answer. On the computer, open the Codex app once, then write here: fix yourself',
    'Computer par Codex nahi mila. Computer par Codex app ek baar kholiye, phir yahan likhiye: fix yourself'],
  [/not signed in|sign in|signed out|log ?in|unauthori[sz]ed|\b401\b/i,
    'Codex is signed out, so I cannot answer. On the computer, open the Codex app and sign in with ChatGPT, then send your message again.',
    'Codex sign out ho gaya hai. Computer par Codex app kholkar ChatGPT se sign in kijiye, phir message dobara bhejiye.'],
  [/usage limit|rate limit|quota|\b429\b|limit reached/i,
    'Your ChatGPT plan has used its Codex limit for now. Send it again later; the limit clears by itself.',
    'Aapke ChatGPT plan ki Codex limit abhi poori ho gayi hai. Thodi der baad dobara bhejiye; limit apne aap khul jaati hai.'],
  [/stopped after/i,
    'Codex took too long on that. Send it again, or in shorter parts.',
    'Codex ko bahut der lagi. Dobara bhejiye, ya chhote hisson mein.'],
  [/codex update|too old|cannot switch off/i,
    'This Codex needs an update. On the computer, open the Codex app once (it updates itself), then write here: check yourself',
    'Is Codex ko update chahiye. Computer par Codex app ek baar kholiye, phir yahan likhiye: check yourself'],
]
// A line of a program's own error print, not words for a person: a stack line, "code: 'X',",
// braces, the Node version.
export const codeLine = s => /^(at\s|node:|\^|throw\b|[{}\[\]]|Node\.js v|(code|errno|syscall|path|dest|address|port|requireStack|cause|spawnargs|signal|status|info):\s)/.test(String(s).trim())

// The words of an error for a reply: its first line that is not code, without "Error:",
// "{ code: ... }" or "(code: ...)".
export const plainWhy = why => {
  const line = String(why || '').split(/\r?\n/).map(s => s.trim()).filter(s => s && !codeLine(s))[0] || ''
  return line.replace(/\{[^}]*\}?|\(\s*code:[^)]*\)|\bcode:\s*'[^']*',?/g, ' ').replace(/^(\w*Error:\s*)+/, '')
    .replace(/[{}]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) || 'an error on the computer'
}

export const failed = why => {
  const way = FAIL_WAYS.find(([re]) => re.test(String(why || '')))
  if (way) return `${way[1]}\n(${way[2]})`
  return `Sorry, I could not answer that (${plainWhy(why)}). Send it again in a minute; if it keeps happening, write here: check yourself\n(Maaf kijiye, jawab nahi de paaya. Ek minute baad dobara bhejiye; baar baar ho to yahan likhiye: check yourself)`
}
