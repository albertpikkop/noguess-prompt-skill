// Tests for keep-improving: node --test plugins/growtricity-basic/tests/
// Each test uses a throwaway work folder and a throwaway CODEX_HOME / CLAUDE_CONFIG_DIR.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addRule, privateHits, rulesIn, withRules } from '../skills/keep-improving/scripts/keep-improving.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'keep-improving', 'scripts', 'keep-improving.mjs');
const SKILL_TEXT = '---\nname: quote-from-note\n---\n\n# Quote\n\n1. Read the note.\n2. Find the gaps.\n';
const canLink = process.platform !== 'win32';

function setup() {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'keep-improving-'));
  const work = path.join(t, 'work');
  const codex = path.join(t, 'codex');
  const claude = path.join(t, 'claude');
  fs.mkdirSync(work);
  for (const root of [codex, claude]) {
    fs.mkdirSync(path.join(root, 'skills', 'quote-from-note'), { recursive: true });
    fs.writeFileSync(path.join(root, 'skills', 'quote-from-note', 'SKILL.md'), SKILL_TEXT);
  }
  const env = { ...process.env, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude };
  const ki = (args, agent = 'codex') => {
    const r = spawnSync(process.execPath, [SCRIPT, args[0], '--work', work, '--agent', agent, '--date', '2026-12-18', ...args.slice(1)], { env, encoding: 'utf8' });
    return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
  };
  return { t, work, codex, claude, ki, skill: path.join(codex, 'skills', 'quote-from-note', 'SKILL.md') };
}

// Every file under a folder, with its content, to prove nothing else changed.
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) out[path.relative(dir, p)] = `link:${fs.readlinkSync(p)}`;
      else if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

test('a lesson is dated, and its rule goes under Lessons in AGENTS.md', () => {
  const { work, ki } = setup();
  fs.writeFileSync(path.join(work, 'AGENTS.md'), '# My shop\n\nSpeak Hindi.\n');
  const r = ki(['add', '--what', 'Quote had no delivery date.', '--rule', 'Ask for the delivery date before a quote.', '--skill', 'quote-from-note', '--kind', 'missing-delivery-date']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.rule, 'added');
  const lessons = fs.readFileSync(path.join(work, 'LESSONS.md'), 'utf8');
  assert.match(lessons, /^- 2026-12-18 \[skill: quote-from-note\] \[kind: missing-delivery-date\] What happened: Quote had no delivery date\. Rule: Ask for the delivery date before a quote\.$/m);
  const agents = fs.readFileSync(path.join(work, 'AGENTS.md'), 'utf8');
  assert.ok(agents.startsWith('# My shop\n\nSpeak Hindi.\n'), 'the owner\'s own text is kept');
  assert.deepEqual(rulesIn(agents), ['Ask for the delivery date before a quote.']);
});

test('Claude gets CLAUDE.md, not AGENTS.md', () => {
  const { work, ki } = setup();
  const r = ki(['add', '--what', 'Too long.', '--rule', 'Keep replies under five lines.'], 'claude');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(rulesIn(fs.readFileSync(path.join(work, 'CLAUDE.md'), 'utf8')), ['Keep replies under five lines.']);
  assert.ok(!fs.existsSync(path.join(work, 'AGENTS.md')));
});

test('the same rule twice is not duplicated; the second lesson asks for a skill edit', () => {
  const { work, ki } = setup();
  const args = ['add', '--what', 'No delivery date.', '--skill', 'quote-from-note', '--kind', 'missing-delivery-date'];
  const first = ki([...args, '--rule', 'Ask for the delivery date before a quote.']);
  assert.equal(first.out.proposeSkillEdit, false);
  const second = ki([...args, '--rule', 'ask for the delivery date, before a quote']);
  assert.equal(second.out.rule, 'already there');
  assert.equal(second.out.repeats, 2);
  assert.equal(second.out.proposeSkillEdit, true);
  assert.equal(rulesIn(fs.readFileSync(path.join(work, 'AGENTS.md'), 'utf8')).length, 1);
  assert.equal(fs.readFileSync(path.join(work, 'LESSONS.md'), 'utf8').split('\n').filter((l) => l.startsWith('- ')).length, 2);
});

test('Lessons section is replaced in place, other sections kept', () => {
  const text = '# Top\n\n## Lessons\n\n- old one\n\n## Other\n\nkeep me\n';
  const out = withRules(text, ['new one']);
  assert.equal(out, '# Top\n\n## Lessons\n\n- new one\n\n## Other\n\nkeep me\n');
});

test('a skill edit: propose changes nothing, apply backs up and logs, undo restores', () => {
  const { work, ki, skill } = setup();
  const p = ki(['propose', '--skill', 'quote-from-note', '--old', '2. Find the gaps.', '--new', '2. Find the gaps. Always ask for the delivery date.', '--why', 'Delivery date missed twice.']);
  assert.equal(p.code, 0, p.err);
  assert.match(p.out.diff, /^-2\. Find the gaps\.$/m);
  assert.match(p.out.diff, /^\+2\. Find the gaps\. Always ask for the delivery date\.$/m);
  assert.equal(fs.readFileSync(skill, 'utf8'), SKILL_TEXT, 'propose must not change the skill');

  const a = ki(['apply', '--id', p.out.id]);
  assert.equal(a.code, 0, a.err);
  assert.match(fs.readFileSync(skill, 'utf8'), /Always ask for the delivery date/);
  assert.equal(fs.readFileSync(path.join(work, a.out.backup), 'utf8'), SKILL_TEXT);
  const log = fs.readFileSync(path.join(work, 'assistant-changes', 'CHANGELOG.md'), 'utf8');
  assert.match(log, new RegExp(`${p.out.id}: edited quote-from-note/SKILL.md`));

  const u = ki(['undo', '--id', p.out.id]);
  assert.equal(u.code, 0, u.err);
  assert.equal(fs.readFileSync(skill, 'utf8'), SKILL_TEXT);
  assert.match(fs.readFileSync(path.join(work, 'assistant-changes', 'CHANGELOG.md'), 'utf8'), /undone/);
  assert.equal(ki(['undo', '--id', p.out.id]).code, 2, 'a second undo is refused');
});

test('undo is refused when the skill changed after the edit', () => {
  const { ki, skill } = setup();
  const p = ki(['propose', '--skill', 'quote-from-note', '--old', '1. Read the note.', '--new', '1. Read the whole note.', '--why', 'x']);
  ki(['apply', '--id', p.out.id]);
  fs.writeFileSync(skill, 'changed by hand\n');
  const u = ki(['undo', '--id', p.out.id]);
  assert.equal(u.code, 2);
  assert.equal(fs.readFileSync(skill, 'utf8'), 'changed by hand\n');
});

test('apply is refused when the skill changed after the proposal', () => {
  const { ki, skill } = setup();
  const p = ki(['propose', '--skill', 'quote-from-note', '--old', '1. Read the note.', '--new', '1. Read it.', '--why', 'x']);
  fs.writeFileSync(skill, `${SKILL_TEXT}extra\n`);
  assert.equal(ki(['apply', '--id', p.out.id]).code, 2);
  assert.equal(fs.readFileSync(skill, 'utf8'), `${SKILL_TEXT}extra\n`);
});

test('no write outside the allowed folders', () => {
  const { t, work, ki } = setup();
  const outside = path.join(t, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'SKILL.md'), 'keep me\n');
  const before = snapshot(t);
  const refused = [
    ['propose', '--skill', '../outside', '--old', 'keep', '--new', 'x', '--why', 'x'],
    ['propose', '--skill', 'quote-from-note', '--file', '../../outside/SKILL.md', '--old', 'keep', '--new', 'x', '--why', 'x'],
    ['propose', '--skill', 'quote-from-note', '--file', 'scripts/run.sh', '--old', 'a', '--new', 'b', '--why', 'x'],
    ['propose', '--skill', 'quote-from-note', '--old', 'not in the file', '--new', 'x', '--why', 'x'],
    ['apply', '--id', '../../outside'],
    ['add', '--what', 'x', '--rule', 'x', '--skill', '../outside'],
  ];
  for (const args of refused) assert.equal(ki(args).code, 2, args.join(' '));
  assert.deepEqual(snapshot(t), before, 'nothing anywhere changed');
  assert.equal(fs.readdirSync(work).length, 0);
});

test('links are refused: a linked skill folder, a linked LESSONS.md', { skip: !canLink }, () => {
  const { t, work, codex, ki } = setup();
  const outside = path.join(t, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'SKILL.md'), 'keep me\n');
  fs.writeFileSync(path.join(outside, 'LESSONS.md'), 'keep me\n');
  fs.symlinkSync(outside, path.join(codex, 'skills', 'linked'), 'dir');
  fs.symlinkSync(path.join(outside, 'LESSONS.md'), path.join(work, 'LESSONS.md'));
  assert.equal(ki(['propose', '--skill', 'linked', '--old', 'keep', '--new', 'x', '--why', 'x']).code, 2);
  assert.equal(ki(['add', '--what', 'x', '--rule', 'y']).code, 2);
  assert.equal(fs.readFileSync(path.join(outside, 'SKILL.md'), 'utf8'), 'keep me\n');
  assert.equal(fs.readFileSync(path.join(outside, 'LESSONS.md'), 'utf8'), 'keep me\n');
});

test('weekly merge: rules deduplicated, the old file backed up', () => {
  const { work, ki } = setup();
  ki(['add', '--what', 'a', '--rule', 'Ask for the date.']);
  ki(['add', '--what', 'b', '--rule', 'Keep replies short.']);
  const before = fs.readFileSync(path.join(work, 'AGENTS.md'), 'utf8');
  const r = ki(['set-rules', '--rule', 'Ask for the date and the address.', '--rule', 'ask for the DATE and the address', '--rule', 'Keep replies short.']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.before, 2);
  assert.equal(r.out.after, 2);
  assert.deepEqual(rulesIn(fs.readFileSync(path.join(work, 'AGENTS.md'), 'utf8')), ['Ask for the date and the address.', 'Keep replies short.']);
  assert.equal(fs.readFileSync(path.join(work, 'assistant-changes', 'backups', r.out.id, 'AGENTS.md'), 'utf8'), before);
});

test('feedback note: private details are refused, a clean note is saved and nothing is sent', () => {
  const { work, ki } = setup();
  assert.ok(privateHits('Call 98xxx').length > 0);
  assert.ok(privateHits('it was five hundred rupees').length > 0);
  assert.ok(privateHits('see wa.me/abc or myshop.in').length > 0);
  assert.ok(privateHits('quote was Rs 500').length > 0);
  assert.ok(privateHits('mail a@b.com').length > 0);
  const bad = ki(['feedback', '--text', 'quote-from-note missed the delivery date for order 42']);
  assert.equal(bad.code, 0);
  assert.ok(bad.out.hits.length > 0);
  assert.ok(!fs.existsSync(path.join(work, 'assistant-changes', 'feedback-for-growtricity.md')));
  const ok = ki(['feedback', '--text', 'quote-from-note: it should ask for the delivery date before the total.']);
  assert.match(ok.out.status, /nothing was sent/);
  assert.ok(fs.existsSync(path.join(work, 'assistant-changes', 'feedback-for-growtricity.md')));
});

test('add keeps the owner\'s own text in the Lessons section and the rest of the file', () => {
  const text = '# Shop\n\n```\na\n\n\n\nb\n```\n\n## Lessons\n\n* my own rule\n  wrapped note\n### Mine\nkeep me\n\n## Other\n\nkeep too\n';
  const out = addRule(text, 'New rule.');
  assert.ok(out.includes('```\na\n\n\n\nb\n```'), 'blank lines elsewhere untouched');
  assert.ok(out.includes('* my own rule\n  wrapped note\n### Mine\nkeep me\n- New rule.\n\n## Other\n\nkeep too\n'));
  assert.deepEqual(rulesIn(out), ['my own rule', 'New rule.']);
});

test('values may start with dashes (a skill frontmatter edit)', () => {
  const { ki, skill } = setup();
  const p = ki(['propose', '--skill', 'quote-from-note', '--old', '---\nname: quote-from-note\n---', '--new', '---\nname: quote-from-note\ndescription: x\n---', '--why', 'x']);
  assert.equal(p.code, 0, p.err);
  assert.equal(fs.readFileSync(skill, 'utf8'), SKILL_TEXT);
});

test('a work folder that is home, the disk root or the config folder is refused', () => {
  const { t, codex } = setup();
  const env = { ...process.env, CODEX_HOME: codex, HOME: t, USERPROFILE: t };
  for (const work of [t, path.parse(t).root, codex, path.join(codex, 'skills')]) {
    const r = spawnSync(process.execPath, [SCRIPT, 'add', '--work', work, '--agent', 'codex', '--what', 'x', '--rule', 'y'], { env, encoding: 'utf8' });
    assert.equal(r.status, 2, work);
  }
  assert.ok(!fs.existsSync(path.join(t, 'LESSONS.md')) && !fs.existsSync(path.join(codex, 'LESSONS.md')));
});

test('a tampered pending edit cannot point outside the skills folder', () => {
  const { t, work, ki } = setup();
  const p = ki(['propose', '--skill', 'quote-from-note', '--old', '1. Read the note.', '--new', '1. Read it.', '--why', 'x']);
  const rec = path.join(work, 'assistant-changes', 'pending', `${p.out.id}.json`);
  const outside = path.join(t, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'SKILL.md'), 'keep me\n');
  const original = JSON.parse(fs.readFileSync(rec, 'utf8'));
  for (const bad of [{ skill: '../outside' }, { file: '../../outside/SKILL.md' }, { file: path.join(outside, 'SKILL.md') }]) {
    const data = { ...original, ...bad };
    fs.writeFileSync(rec, JSON.stringify(data));
    assert.equal(ki(['apply', '--id', p.out.id]).code, 2, JSON.stringify(bad));
  }
  assert.equal(fs.readFileSync(path.join(outside, 'SKILL.md'), 'utf8'), 'keep me\n');
});

test('links are refused: a linked AGENTS.md, a linked assistant-changes, a linked work folder', { skip: !canLink }, () => {
  const { t, work, ki } = setup();
  const outside = path.join(t, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'AGENTS.md'), 'keep me\n');
  fs.symlinkSync(path.join(outside, 'AGENTS.md'), path.join(work, 'AGENTS.md'));
  assert.equal(ki(['add', '--what', 'x', '--rule', 'y']).code, 2);
  assert.ok(!fs.existsSync(path.join(work, 'LESSONS.md')), 'a refused add saves no lesson');
  fs.unlinkSync(path.join(work, 'AGENTS.md'));
  fs.symlinkSync(outside, path.join(work, 'assistant-changes'), 'dir');
  assert.equal(ki(['propose', '--skill', 'quote-from-note', '--old', '1. Read the note.', '--new', 'x', '--why', 'x']).code, 2);
  const linkedWork = path.join(t, 'linked-work');
  fs.symlinkSync(work, linkedWork, 'dir');
  const r = spawnSync(process.execPath, [SCRIPT, 'add', '--work', linkedWork, '--agent', 'codex', '--what', 'x', '--rule', 'y'], { env: { ...process.env, CODEX_HOME: path.join(t, 'codex') }, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.deepEqual(fs.readdirSync(outside), ['AGENTS.md']);
  assert.equal(fs.readFileSync(path.join(outside, 'AGENTS.md'), 'utf8'), 'keep me\n');
});
