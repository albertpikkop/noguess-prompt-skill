// What the owner can say in their own chat to stay in charge of the learning: the whole
// message, in English, Hindi or Punjabi, in English letters or their own script.
const clean = t => String(t || '').toLowerCase().normalize('NFC').replace(/[.,!?।॥"'`]+/g, ' ').replace(/\s+/g, ' ').trim()

const WORDS = {
  what: ['what did you learn', 'what have you learned', 'what have you learnt', 'what did you learn today', 'what you learned', 'kya seekha', 'kya sikha', 'tumne kya seekha', 'tumne kya sikha', 'aapne kya seekha', 'kya seekha tumne', 'क्या सीखा', 'तुमने क्या सीखा', 'ਕੀ ਸਿੱਖਿਆ', 'ਤੁਸੀਂ ਕੀ ਸਿੱਖਿਆ'],
  forget: ['forget that', 'forget it', 'forget this', 'bhool jao', 'bhul jao', 'isko bhool jao', 'ise bhool jao', 'yeh bhool jao', 'woh bhool jao', 'भूल जाओ', 'इसे भूल जाओ', 'ਭੁੱਲ ਜਾਓ', 'ਇਹ ਭੁੱਲ ਜਾਓ'],
  stop: ['stop learning', 'dont learn', 'don t learn', 'do not learn', 'seekhna band karo', 'sikhna band karo', 'learning band karo', 'learning band', 'सीखना बंद करो', 'ਸਿੱਖਣਾ ਬੰਦ ਕਰੋ'],
  start: ['start learning', 'learn again', 'keep learning', 'seekhna shuru karo', 'sikhna shuru karo', 'learning shuru karo', 'learning chalu karo', 'सीखना शुरू करो', 'ਸਿੱਖਣਾ ਸ਼ੁਰੂ ਕਰੋ'],
}
const SETS = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, new Set(v.map(clean))]))

// 'what' | 'forget' | 'stop' | 'start' | null
export function learnCommand(text) {
  const c = clean(text)
  return Object.keys(SETS).find(k => SETS[k].has(c)) || null
}

export const SAY = Object.freeze({
  stopped: 'Okay, I stopped learning by myself. What you tell me to remember, I still note. Say "start learning" to go on.',
  started: 'Okay, I will learn from our chats again, each night.',
  nothingLearned: 'I have not learned anything by myself yet. What you told me to remember is in my memory.',
  nothingToForget: 'There is nothing new to forget.',
})
