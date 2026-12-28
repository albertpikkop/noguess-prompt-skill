#!/usr/bin/env node
// Speech-to-text benchmark: local whisper.cpp models on Hindi, Punjabi, English and Hinglish voice notes.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  BENCH_DIR, DEFAULT_CACHE, machineInfo, markdownTable, parseArgs, run, writeReport,
} from './lib/common.mjs';
import { fleursClips } from './lib/fleurs.mjs';
import { bestScore, foldGurmukhi, totals } from './lib/wer.mjs';
import { fetchModel, loadModelSpec, peakRamMB, transcribe, whisperBinary } from './lib/whisper.mjs';

const FLEURS_LANGS = ['hi', 'pa', 'en'];
const MAX_PER_LANG = 12;

const options = parseArgs(process.argv.slice(2), {
  models: 'small,medium-q5_0,large-v3-turbo-q5_0,large-v3-turbo-q8_0',
  'per-lang': '8',
  mixed: '5',
  threads: '4',
  beam: '5',
  cache: DEFAULT_CACHE,
  out: path.join(DEFAULT_CACHE, 'out'),
});

function positiveInt(name, max) {
  const value = Number(options[name]);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`--${name} must be 1-${max}`);
  return value;
}

async function mixedClips(count) {
  const dir = path.join(BENCH_DIR, 'clips');
  const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  return manifest.clips.slice(0, count).map((c) => ({
    id: c.file, lang: 'mixed', file: path.join(dir, c.file), references: c.references,
  }));
}

async function toWav(clip, index, cacheDir) {
  const wav = path.join(cacheDir, 'wav', `${clip.lang}-${index}.wav`);
  await run('ffmpeg', ['-y', '-v', 'error', '-i', clip.file, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]);
  return { ...clip, wav, duration: Number(stdout.trim()) };
}

function summarise(results) {
  const keys = [...new Set(results.map((r) => `${r.model}\t${r.set}`))];
  return keys.map((key) => {
    const [model, set] = key.split('\t');
    const all = results.filter((r) => r.model === model && r.set === set);
    const ok = all.filter((r) => !r.error);
    const sum = (field) => ok.reduce((n, r) => n + r[field], 0);
    return {
      model,
      set,
      clips: ok.length,
      failed: all.length - ok.length,
      ...(ok.length ? {
        ...totals(ok.map((r) => r.score)),
        foldedCer: totals(ok.map((r) => r.foldedScore)).cer,
        detected: [...new Set(ok.map((r) => r.detected).filter(Boolean))].join(' '),
        secondsPer10s: (10 * sum('computeSeconds')) / sum('duration'),
        secondsPerClip: sum('computeSeconds') / ok.length,
        audioSecondsPerClip: sum('duration') / ok.length,
      } : {}),
    };
  });
}

function report(meta, models, summary) {
  const pct = (x) => (x === undefined ? 'n/a' : `${(100 * x).toFixed(1)}%`);
  const num = (x) => (x === undefined ? 'n/a' : x.toFixed(1));
  const rows = summary.map((s) => {
    const m = models[s.model];
    const set = s.detected ? `${s.set}: heard ${s.detected}` : s.set;
    return [s.model, m.sizeMB, m.peakRamMB ?? 'n/a', set, s.failed ? `${s.clips} (${s.failed} failed)` : s.clips,
      pct(s.wer), pct(s.cer), pct(s.foldedCer), num(s.secondsPer10s), num(s.secondsPerClip), num(s.audioSecondsPerClip)];
  });
  const { machine } = meta;
  return [
    '## Speech-to-text (whisper.cpp, CPU)',
    '',
    `Machine: ${machine.cpu}, ${machine.logicalCores} logical cores, ${machine.ramGB} GB RAM, ${machine.platform}. `
      + `Build: ${meta.build}. Threads ${meta.threads}, beam ${meta.beam}.`,
    '',
    markdownTable(['model', 'file MB', 'peak RAM MB', 'set', 'clips', 'WER', 'CER', 'CER, script folded',
      's per 10 s audio',
      's per clip', 'audio s per clip'], rows),
    '',
    `Compute time ${meta.loadExcluded ? 'excludes' : 'INCLUDES'} model load. whisper pads audio to 30 s windows, `
      + 'so short notes cost more per second: read "s per clip" as the wait.',
    'hi/pa: FLEURS; en: FLEURS en_us (American, not Indian, English); mixed: synthetic macOS `say` clips, '
      + 'scored against the closest of three reference spellings (read CER first).',
    '"script folded" counts Gurmukhi and Devanagari as the same letters (approximate): a large gap on pa '
      + 'means the model wrote Punjabi in Devanagari.',
  ].join('\n');
}

async function benchClip(binary, model, clip, language, settings) {
  const set = language === 'auto' ? `${clip.lang} (auto-detect)` : clip.lang;
  const base = { model: model.name, set, clip: clip.id, duration: clip.duration };
  try {
    const out = await transcribe(binary, { ...settings, model: model.file, wav: clip.wav, language });
    console.log(`${model.name} ${set} ${clip.id}: ${out.computeSeconds.toFixed(1)}s ${out.text}`);
    return {
      ...base,
      ...out,
      score: bestScore(clip.references, out.text),
      foldedScore: bestScore(clip.references.map(foldGurmukhi), foldGurmukhi(out.text)),
    };
  } catch (error) {
    console.error(`${model.name} ${set} ${clip.id} FAILED: ${error.message}`);
    return { ...base, error: error.message };
  }
}

async function main() {
  const perLang = positiveInt('per-lang', MAX_PER_LANG);
  const settings = { threads: positiveInt('threads', 64), beam: positiveInt('beam', 8) };
  const cacheDir = path.resolve(options.cache);
  const outDir = path.resolve(options.out);
  await mkdir(path.join(cacheDir, 'wav'), { recursive: true });

  const spec = await loadModelSpec();
  const binary = await whisperBinary(cacheDir, spec);
  const raw = [...await fleursClips(cacheDir, perLang, FLEURS_LANGS), ...await mixedClips(positiveInt('mixed', 5))];
  const clips = [];
  for (const [i, clip] of raw.entries()) clips.push(await toWav(clip, i, cacheDir));

  let results = [];
  let models = {};
  let markdown = '';
  for (const name of options.models.split(',').map((s) => s.trim()).filter(Boolean)) {
    const model = await fetchModel(cacheDir, spec, name);
    const peak = await peakRamMB(binary, { ...settings, model: model.file, wav: clips[0].wav, language: clips[0].lang });
    models = { ...models, [name]: { sizeMB: model.sizeMB, peakRamMB: peak } };
    const jobs = [
      ...clips.map((clip) => [clip, clip.lang === 'mixed' ? 'hi' : clip.lang]),
      ...clips.filter((clip) => clip.lang === 'mixed').map((clip) => [clip, 'auto']),
    ];
    for (const [clip, language] of jobs) {
      results = [...results, await benchClip(binary, model, clip, language, settings)];
      // Written after every clip so a timed-out job still leaves its numbers behind.
      const summary = summarise(results);
      const meta = {
        machine: machineInfo(), build: binary.build, ...settings,
        loadExcluded: results.every((r) => r.error || r.loadExcluded),
      };
      markdown = report(meta, models, summary);
      await writeReport(outDir, 'stt-results', { meta, models, summary, results }, markdown);
    }
  }
  console.log(`\n${markdown}\n\nResults: ${outDir}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n\n`);
  if (results.some((r) => r.error)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
});
