// ID numbers (Aadhaar, PAN, voter ID, passport, driving licence, GSTIN, bank account, long card
// numbers) are hidden before anything is written to memory, the conversation file or a log.
// Phone numbers (10 digits, or with +country code), amounts, dates and order numbers stay.
export const HIDDEN = '[ID number hidden]'

const PATTERNS = [
  // GSTIN: 2 digits, a PAN, an entity digit, Z, a check character.
  /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/gi,
  // Driving licence: state code, RTO, year, number (MH12 2011 0012345).
  /\b[A-Z]{2}[ -]?\d{2}[ -]?(?:19|20)\d{2}[ -]?\d{7}\b/gi,
  // PAN: five letters, four digits, a letter.
  /\b[A-Z]{5}\d{4}[A-Z]\b/gi,
  // Voter ID (EPIC): three letters, seven digits.
  /\b[A-Z]{3}\d{7}\b/gi,
  // Passport: one letter, seven digits.
  /\b[A-Z]\d{7}\b/gi,
  // Aadhaar (12) and its virtual ID (16) in groups of four, or any run of 11 to 18 digits that
  // is not a phone number with a + in front (bank accounts, card and member numbers).
  /(?<![+\d])\d{4}[ .-]\d{4}[ .-]\d{4}(?:[ .-]\d{4})?(?!\d)/g,
  /(?<![+\d])\d{11,18}(?!\d)/g,
]

// Devanagari (०-९) and Gurmukhi (੦-੯) digits are matched as 0-9. Each is one character, so a
// match found in the ASCII copy covers the same characters in the owner's own text.
const INDIC_DIGITS = /[\u0966-\u096F\u0A66-\u0A6F]/g
const asAscii = text => text.replace(INDIC_DIGITS, d => String((d.charCodeAt(0) - 0x0966) % 0x100))

export function redact(text) {
  if (text == null) return text
  const original = String(text)
  let ascii = asAscii(original)
  let out = original
  for (const re of PATTERNS) {
    const hits = [...ascii.matchAll(re)].map(m => [m.index, m.index + m[0].length])
    for (const [from, to] of hits.reverse()) {
      out = out.slice(0, from) + HIDDEN + out.slice(to)
      ascii = ascii.slice(0, from) + HIDDEN + ascii.slice(to)
    }
  }
  return out
}

export function hasIdNumber(text) {
  return redact(text) !== String(text ?? '')
}
