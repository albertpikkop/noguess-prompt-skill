#!/usr/bin/env node
// keep-improving: lessons, rules and local skill edits for the owner's assistant.
// Writes only inside three places: the owner's work folder (LESSONS.md, AGENTS.md or CLAUDE.md,
// assistant-changes/), and the local skills folder ($CODEX_HOME/skills, or the Claude config
// folder's skills). No network. Every skill edit is proposed first, backed up, and can be undone.
// Usage: node keep-improving.mjs <command> --work <folder> --agent codex|claude [options]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LESSONS = 'LESSONS.md';
const CHANGES = 'assistant-changes';
const HEADING = '## Lessons';
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KIND_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const MAX_TEXT = 400;

class Refused extends Error {}

const OPTIONS = new Set(['work', 'agent', 'date', 'what', 'rule', 'skill', 'kind', 'file', 'old', 'new', 'why', 'id', 'text']);

// Only a known option name is a flag, so a value may itself start with "--" (a skill's "---").
function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { rule: [] };
  for (let i = 0; i < rest.length; i += 1) {
    const key = rest[i];
    const name = key.startsWith('--') ? key.slice(2) : '';
    if (!OPTIONS.has(name)) throw new Refused(`Unexpected word: ${key}`);
    const value = rest[i + 1];
    if (value === undefined) throw new Refused(`${key} needs a value`);
    if (name === 'rule') opts.rule = [...opts.rule, value];
    else opts[name] = value;
    i += 1;
  }
  return { command, opts };
}

function need(opts, name) {
  const v = opts[name];
  if (v === undefined || String(v).trim() === '') throw new Refused(`--${name} is needed`);
  return String(v);
}

function oneLine(text, name) {
  const t = String(text).replace(/\s+/g, ' ').trim();
  if (!t) throw new Refused(`--${name} is empty`);
  if (t.length > MAX_TEXT) throw new Refused(`--${name} is longer than ${MAX_TEXT} characters; make it shorter`);
  return t;
}

function today(opts) {
  const now = new Date();
  const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const d = opts.date || local;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Refused('--date must look like 2026-12-18');
  return d;
}

// ---------- safe paths ----------

function realDir(p, what) {
  let st;
  try { st = fs.lstatSync(p); } catch { throw new Refused(`${what} not found: ${p}`); }
  if (st.isSymbolicLink()) throw new Refused(`${what} is a link; refused: ${p}`);
  if (!st.isDirectory()) throw new Refused(`${what} is not a folder: ${p}`);
  return fs.realpathSync(p);
}

function inside(base, p) {
  const rel = path.relative(base, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// Resolve base/rel for writing: the result must stay inside base, every existing part of the
// path must be a real folder (no link), and the file itself must not be a link.
function safePath(base, rel) {
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (path.isAbsolute(rel) || parts.length === 0 || parts.some((p) => p === '..' || p === '.')) {
    throw new Refused(`Path refused: ${rel}`);
  }
  let cur = base;
  for (const part of parts) {
    cur = path.join(cur, part);
    let st = null;
    try { st = fs.lstatSync(cur); } catch { st = null; }
    if (st && st.isSymbolicLink()) throw new Refused(`A link is in the way; refused: ${cur}`);
  }
  if (!inside(base, cur)) throw new Refused(`Path is outside the allowed folder: ${rel}`);
  return cur;
}

function writeIn(base, rel, content) {
  const target = safePath(base, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const parent = fs.realpathSync(path.dirname(target));
  if (parent !== base && !inside(base, parent)) throw new Refused(`Path is outside the allowed folder: ${rel}`);
  fs.writeFileSync(target, content);
  return target;
}

function readIn(base, rel) {
  const target = safePath(base, rel);
  return fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
}

function configRoot(agent) {
  return agent === 'codex'
    ? (process.env.CODEX_HOME || path.join(os.homedir(), '.codex'))
    : (process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
}

const realOrSelf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// The work folder must be the owner's business folder: not the disk root, not the home folder,
// and not inside or around the assistant's own config folder (where the skills live).
function workDir(opts) {
  const work = realDir(path.resolve(need(opts, 'work')), 'Work folder');
  const config = realOrSelf(configRoot(agentOf(opts)));
  const refuse = path.parse(work).root === work || work === realOrSelf(os.homedir())
    || work === config || inside(config, work) || inside(work, config);
  if (refuse) throw new Refused(`Work folder refused: use the business folder the assistant is open in, not ${work}`);
  return work;
}

function agentOf(opts) {
  const a = need(opts, 'agent').toLowerCase();
  if (a !== 'codex' && a !== 'claude') throw new Refused('--agent must be codex or claude');
  return a;
}

function instructionsFile(agent) {
  return agent === 'codex' ? 'AGENTS.md' : 'CLAUDE.md';
}

function skillsDir(agent) {
  return realDir(path.join(configRoot(agent), 'skills'), 'Skills folder');
}

const hash = (text) => createHash('sha256').update(text).digest('hex');

// ---------- rules in the instructions file ----------

export function normalise(rule) {
  return rule.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function splitSection(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.trim() === HEADING);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,2}\s/.test(lines[i])) { end = i; break; }
  }
  return { lines, start, end };
}

const BULLET = /^\s*(?:[-*]|\d+[.)])\s+/;

export function rulesIn(text) {
  const s = text === null ? null : splitSection(text);
  if (!s) return [];
  return s.lines.slice(s.start + 1, s.end).filter((l) => BULLET.test(l)).map((l) => l.replace(BULLET, '').trim());
}

function appendSection(base, rules) {
  const sep = base === '' ? '' : base.endsWith('\n\n') ? '' : base.endsWith('\n') ? '\n' : '\n\n';
  return `${base}${sep}${[HEADING, '', ...rules.map((r) => `- ${r}`), ''].join('\n')}`;
}

// Add one rule at the end of the Lessons section. Nothing else in the file changes.
export function addRule(text, rule) {
  const base = text === null ? '' : text;
  const s = splitSection(base);
  if (!s) return appendSection(base, [rule]);
  let at = s.end;
  while (at > s.start + 1 && s.lines[at - 1].trim() === '') at -= 1;
  const lines = [...s.lines.slice(0, at), `- ${rule}`, ...s.lines.slice(at)];
  if (at === s.end && s.end < s.lines.length) lines.splice(at + 1, 0, '');
  return lines.join('\n');
}

// Replace the whole Lessons section (the weekly merge, after a backup). The rest is kept as is.
export function withRules(text, rules) {
  const base = text === null ? '' : text;
  const s = splitSection(base);
  if (!s) return appendSection(base, rules);
  const body = [HEADING, '', ...rules.map((r) => `- ${r}`), ''];
  const after = s.lines.slice(s.end);
  return [...s.lines.slice(0, s.start), ...body, ...after].join('\n');
}

export function dedupe(rules) {
  const seen = new Set();
  return rules.filter((r) => {
    const k = normalise(r);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------- lessons ----------

function lessonLine(date, skill, kind, what, rule) {
  const tags = [skill ? `[skill: ${skill}]` : '', kind ? `[kind: ${kind}]` : ''].filter(Boolean).join(' ');
  return `- ${date}${tags ? ` ${tags}` : ''} What happened: ${what} Rule: ${rule}`;
}

export function countRepeats(text, skill, kind) {
  if (!text || !skill || !kind) return 0;
  return text.split('\n').filter((l) => l.includes(`[skill: ${skill}]`) && l.includes(`[kind: ${kind}]`)).length;
}

function cmdAdd(opts) {
  const work = workDir(opts);
  const agent = agentOf(opts);
  const date = today(opts);
  const what = oneLine(need(opts, 'what'), 'what');
  if (opts.rule.length !== 1) throw new Refused('Give exactly one --rule');
  const rule = oneLine(opts.rule[0], 'rule');
  const skill = opts.skill ? String(opts.skill) : '';
  const kind = opts.kind ? String(opts.kind) : '';
  if (skill && !NAME_RE.test(skill)) throw new Refused('--skill must be a skill name like remotion-ffmpeg-video');
  if (kind && !KIND_RE.test(kind)) throw new Refused('--kind must be a short slug like captions-too-long');

  // Check both files before writing either, so a refusal leaves no half-saved lesson.
  const file = instructionsFile(agent);
  safePath(work, LESSONS);
  safePath(work, file);
  const text = readIn(work, file);
  const old = readIn(work, LESSONS);
  const header = '# Lessons\n\nOne line for each lesson: what happened, and the rule for next time.\n\n';
  const lessons = `${old === null ? header : old.endsWith('\n') ? old : `${old}\n`}${lessonLine(date, skill, kind, what, rule)}\n`;
  writeIn(work, LESSONS, lessons);

  const existing = rulesIn(text);
  const isDup = existing.some((r) => normalise(r) === normalise(rule));
  if (!isDup) writeIn(work, file, addRule(text, rule));

  const repeats = countRepeats(lessons, skill, kind);
  return {
    lesson: 'added',
    rule: isDup ? 'already there' : 'added',
    instructions: file,
    repeats,
    proposeSkillEdit: Boolean(skill && kind && repeats >= 2),
  };
}

function cmdRules(opts) {
  const work = workDir(opts);
  const file = instructionsFile(agentOf(opts));
  return { instructions: file, rules: rulesIn(readIn(work, file)) };
}

// Weekly merge: replace the Lessons section with the merged list. Backup first.
function cmdSetRules(opts) {
  const work = workDir(opts);
  const file = instructionsFile(agentOf(opts));
  const date = today(opts);
  if (opts.rule.length === 0) throw new Refused('Give at least one --rule');
  const merged = dedupe(opts.rule.map((r) => oneLine(r, 'rule')));
  const text = readIn(work, file);
  const before = rulesIn(text);
  const id = nextId(work, date);
  if (text !== null) writeIn(work, `${CHANGES}/backups/${id}/${file}`, text);
  writeIn(work, file, withRules(text, merged));
  appendLog(work, `- ${date} ${id}: Lessons in ${file} merged, ${before.length} rules to ${merged.length}. Backup: ${CHANGES}/backups/${id}/${file}`);
  return { id, instructions: file, before: before.length, after: merged.length, rules: merged };
}

// ---------- skill edits: propose, apply, undo ----------

function nextId(work, date) {
  const log = readIn(work, `${CHANGES}/CHANGELOG.md`) || '';
  const pending = fs.existsSync(path.join(work, CHANGES, 'pending'))
    ? fs.readdirSync(path.join(work, CHANGES, 'pending')) : [];
  let n = 1;
  while (log.includes(` ${date}-${n}`) || log.includes(` ${date}-${n}:`) || pending.includes(`${date}-${n}.json`)) n += 1;
  return `${date}-${n}`;
}

function appendLog(work, line) {
  const old = readIn(work, `${CHANGES}/CHANGELOG.md`);
  const head = '# Changes to your assistant\n\nNewest last. Each skill edit has a backup and can be undone.\n\n';
  writeIn(work, `${CHANGES}/CHANGELOG.md`, `${old === null ? head : old}${line}\n`);
}

function skillFile(skills, skill, file) {
  if (!NAME_RE.test(skill)) throw new Refused('--skill must be a skill name like remotion-ffmpeg-video');
  if (!/\.md$/i.test(file)) throw new Refused('Only .md files in a skill can be edited');
  if (path.isAbsolute(file) || path.win32.isAbsolute(file) || /^[A-Za-z]:/.test(file)) throw new Refused(`Path refused: ${file}`);
  const dir = path.join(skills, skill);
  realDir(dir, `Skill ${skill}`);
  const target = safePath(skills, `${skill}/${file}`);
  if (!fs.existsSync(target)) throw new Refused(`${skill}/${file} not found in your skills folder`);
  return target;
}

export function diff(before, after, label) {
  const a = before.split('\n');
  const b = after.split('\n');
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > top && endB > top && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const from = Math.max(0, top - 2);
  const out = [`--- ${label} (now)`, `+++ ${label} (after the edit)`, `@@ line ${top + 1} @@`];
  for (let i = from; i < top; i += 1) out.push(` ${a[i]}`);
  for (let i = top; i < endA; i += 1) out.push(`-${a[i]}`);
  for (let i = top; i < endB; i += 1) out.push(`+${b[i]}`);
  for (let i = endA; i < Math.min(a.length, endA + 2); i += 1) out.push(` ${a[i]}`);
  return out.join('\n');
}

function countOf(text, part) {
  return part === '' ? 0 : text.split(part).length - 1;
}

function cmdPropose(opts) {
  const work = workDir(opts);
  const skills = skillsDir(agentOf(opts));
  const skill = need(opts, 'skill');
  const file = opts.file || 'SKILL.md';
  const oldText = need(opts, 'old');
  const newText = String(opts.new ?? '');
  const why = oneLine(need(opts, 'why'), 'why');
  const date = today(opts);
  const target = skillFile(skills, skill, file);
  const current = fs.readFileSync(target, 'utf8');
  const n = countOf(current, oldText);
  if (n !== 1) throw new Refused(`The text to replace must appear exactly once in ${skill}/${file}; found ${n}`);
  const after = current.replace(oldText, () => newText);
  const id = nextId(work, date);
  const record = { id, date, skill, file, old: oldText, new: newText, why, beforeHash: hash(current) };
  writeIn(work, `${CHANGES}/pending/${id}.json`, `${JSON.stringify(record, null, 2)}\n`);
  return { id, status: 'proposed, nothing changed yet', diff: diff(current, after, `${skill}/${file}`) };
}

function readRecord(work, kind, id) {
  if (!/^\d{4}-\d{2}-\d{2}-\d+$/.test(id)) throw new Refused('--id looks wrong');
  const raw = readIn(work, `${CHANGES}/${kind}/${id}.json`);
  if (raw === null) throw new Refused(`No ${kind} change ${id}`);
  return JSON.parse(raw);
}

function cmdApply(opts) {
  const work = workDir(opts);
  const skills = skillsDir(agentOf(opts));
  const rec = readRecord(work, 'pending', need(opts, 'id'));
  const target = skillFile(skills, rec.skill, rec.file);
  const current = fs.readFileSync(target, 'utf8');
  if (hash(current) !== rec.beforeHash) throw new Refused(`${rec.skill}/${rec.file} changed since the proposal; propose it again`);
  const after = current.replace(rec.old, () => rec.new);
  const backup = `${CHANGES}/backups/${rec.id}/${rec.skill}/${rec.file}`;
  writeIn(work, backup, current);
  writeIn(skills, `${rec.skill}/${rec.file}`, after);
  writeIn(work, `${CHANGES}/applied/${rec.id}.json`, `${JSON.stringify({ ...rec, afterHash: hash(after), backup }, null, 2)}\n`);
  fs.rmSync(safePath(work, `${CHANGES}/pending/${rec.id}.json`));
  appendLog(work, `- ${today(opts)} ${rec.id}: edited ${rec.skill}/${rec.file}. Why: ${rec.why} Backup: ${backup}`);
  return { id: rec.id, status: 'applied', backup };
}

function cmdUndo(opts) {
  const work = workDir(opts);
  const skills = skillsDir(agentOf(opts));
  const rec = readRecord(work, 'applied', need(opts, 'id'));
  if (rec.undone) throw new Refused(`${rec.id} is already undone`);
  const target = skillFile(skills, rec.skill, rec.file);
  if (hash(fs.readFileSync(target, 'utf8')) !== rec.afterHash) {
    throw new Refused(`${rec.skill}/${rec.file} changed after ${rec.id}; undo refused. The backup is ${rec.backup}`);
  }
  const saved = readIn(work, rec.backup);
  if (saved === null) throw new Refused(`Backup missing: ${rec.backup}`);
  writeIn(skills, `${rec.skill}/${rec.file}`, saved);
  writeIn(work, `${CHANGES}/applied/${rec.id}.json`, `${JSON.stringify({ ...rec, undone: today(opts) }, null, 2)}\n`);
  appendLog(work, `- ${today(opts)} ${rec.id}: undone, ${rec.skill}/${rec.file} is back as it was.`);
  return { id: rec.id, status: 'undone' };
}

// ---------- feedback note for Growtricity ----------

const PRIVATE = [
  [/\d/, 'a number'],
  [/[\w.+-]+@[\w-]+\.[\w.]+/, 'an email address'],
  [/(^|\s)@\w/, 'a handle'],
  [/₹|\brs\.?\s|\binr\b|\$|\b(rupees?|rupaye|rupaiye|lakhs?|crores?|thousand|hazaar|hundred|sau|dollars?|euros?)\b/i, 'money'],
  [/https?:\/\/|\bwww\.|\bwa\.me\b|\b[\w-]+\.(com|in|me|app|ai|io|org|net|co)\b/i, 'a link'],
];

export function privateHits(text) {
  return text.split('\n').flatMap((line, i) =>
    PRIVATE.filter(([re]) => re.test(line)).map(([, what]) => `line ${i + 1}: ${what}`));
}

function cmdFeedback(opts) {
  const work = workDir(opts);
  const text = String(need(opts, 'text'));
  const hits = privateHits(text);
  if (hits.length) return { status: 'not saved: remove these first', hits };
  const rel = `${CHANGES}/feedback-for-growtricity.md`;
  writeIn(work, rel, `${text.trim()}\n`);
  return { status: 'saved; nothing was sent. The owner sends it only if they want to.', file: rel };
}

const COMMANDS = {
  add: cmdAdd, rules: cmdRules, 'set-rules': cmdSetRules, propose: cmdPropose,
  apply: cmdApply, undo: cmdUndo, feedback: cmdFeedback,
};

export function run(argv) {
  const { command, opts } = parseArgs(argv);
  const fn = COMMANDS[command];
  if (!fn) throw new Refused(`Commands: ${Object.keys(COMMANDS).join(', ')}`);
  return fn(opts);
}

const isMain = Boolean(process.argv[1]) && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)), null, 2)}\n`);
  } catch (err) {
    const msg = err instanceof Refused ? err.message : `Unexpected error: ${err.message}`;
    process.stderr.write(`${msg}\n`);
    process.exit(err instanceof Refused ? 2 : 1);
  }
}
