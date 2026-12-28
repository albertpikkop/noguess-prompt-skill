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
  /(?<![+\d])\d{4}[ -]\d{4}[ -]\d{4}(?:[ -]\d{4})?(?!\d)/g,
  /(?<![+\d])\d{11,18}(?!\d)/g,
]

export function redact(text) {
  if (text == null) return text
  let out = String(text)
  for (const re of PATTERNS) out = out.replace(re, HIDDEN)
  return out
}

export function hasIdNumber(text) {
  return redact(text) !== String(text ?? '')
}
