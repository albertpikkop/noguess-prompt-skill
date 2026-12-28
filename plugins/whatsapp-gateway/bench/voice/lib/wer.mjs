export function normalize(text) {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/(?<=\p{Nd}),(?=\p{Nd})/gu, '')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function editDistance(ref, hyp) {
  let prev = Array.from({ length: hyp.length + 1 }, (_, i) => i);
  for (let i = 1; i <= ref.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= hyp.length; j += 1) {
      const sub = prev[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1);
      row.push(Math.min(sub, prev[j] + 1, row[j - 1] + 1));
    }
    prev = row;
  }
  return prev[hyp.length];
}

export function score(reference, hypothesis) {
  const ref = normalize(reference);
  const hyp = normalize(hypothesis);
  const words = (s) => (s ? s.split(' ') : []);
  return {
    wordEdits: editDistance(words(ref), words(hyp)),
    words: words(ref).length,
    charEdits: editDistance([...ref], [...hyp]),
    chars: [...ref].length,
  };
}

export function bestScore(references, hypothesis) {
  const cer = (s) => s.charEdits / Math.max(1, s.chars);
  return references.map((r) => score(r, hypothesis)).reduce((a, b) => (cer(b) < cer(a) ? b : a));
}

export function totals(scores) {
  const sum = (key) => scores.reduce((n, s) => n + s[key], 0);
  return {
    wer: sum('wordEdits') / Math.max(1, sum('words')),
    cer: sum('charEdits') / Math.max(1, sum('chars')),
  };
}

/*
 * whisper often writes Punjabi speech in Devanagari. The two Unicode blocks run in parallel
 * (offset 0x100), so this approximate mapping shows how much of the error is script alone.
 */
export function foldGurmukhi(text) {
  return text.normalize('NFD').replace(/[\u0A01-\u0A6F]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x100))
    .normalize('NFC');
}
