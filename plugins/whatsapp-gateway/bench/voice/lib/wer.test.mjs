import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, editDistance, score, bestScore, totals, foldGurmukhi } from './wer.mjs';

test('normalize lowercases and strips punctuation including danda', () => {
  assert.equal(normalize('  Hello, World!  '), 'hello world');
  assert.equal(normalize('यह ठीक है। हाँ॥'), 'यह ठीक है हाँ');
});

test('normalize keeps numbers with thousands separators together', () => {
  assert.equal(normalize('total 4,250 rupees'), 'total 4250 rupees');
});

test('normalize applies NFC and drops zero-width joiners', () => {
  assert.equal(normalize('e\u0301'), '\u00e9');
  assert.equal(normalize('क\u200dख'), 'कख');
});

test('editDistance counts substitutions, insertions and deletions', () => {
  assert.equal(editDistance(['a', 'b', 'c'], ['a', 'x', 'c', 'd']), 2);
  assert.equal(editDistance([], ['a']), 1);
});

test('score returns word and character edits', () => {
  assert.deepEqual(score('the cat', 'the hat'), { wordEdits: 1, words: 2, charEdits: 1, chars: 7 });
});

test('bestScore picks the reference script with the lowest CER', () => {
  assert.equal(bestScore(['order bhej do', 'ऑर्डर भेज दो'], 'ऑर्डर भेज दो').charEdits, 0);
});

test('totals pools edits across clips', () => {
  const t = totals([score('a b', 'a b'), score('c d', 'c x')]);
  assert.equal(t.wer, 0.25);
});

test('foldGurmukhi maps Punjabi letters onto Devanagari so script choice can be set aside', () => {
  assert.equal(foldGurmukhi('ਕਮ 12'), 'कम 12');
  assert.equal(score(foldGurmukhi('ਮੇਰਾ'), foldGurmukhi('मेरा')).charEdits, 0);
});
