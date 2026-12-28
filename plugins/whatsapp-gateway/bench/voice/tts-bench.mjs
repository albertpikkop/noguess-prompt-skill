#!/usr/bin/env node
// Text-to-speech benchmark: Piper voices on CPU, plus the voices Windows already has.
import { access, appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  BENCH_DIR, DEFAULT_CACHE, download, machineInfo, markdownTable, parseArgs, run, writeReport,
} from './lib/common.mjs';
import { windowsVoices } from './lib/sapi.mjs';

const TEXTS = {
  hi: 'आपका ऑर्डर आज शाम तक पहुँच जाएगा। कुल रकम चार हज़ार दो सौ पचास रुपये है, भुगतान मिलते ही रसीद भेज दी जाएगी।',
  en: 'Your order will reach you by this evening. The total is four thousand two hundred and fifty rupees, and we will send the receipt once payment arrives.',
  mixed: 'आपका order आज शाम तक deliver हो जाएगा। Payment मिलते ही invoice WhatsApp पर भेज देंगे।',
};
const TEXTS_BY_VOICE_LANG = { hi: ['hi', 'mixed'], en: ['en'] };

const options = parseArgs(process.argv.slice(2), {
  cache: DEFAULT_CACHE,
  out: path.join(DEFAULT_CACHE, 'out'),
  python: process.platform === 'win32' ? 'python' : 'python3',
});

async function piperPython(cacheDir, packages) {
  const venv = path.join(cacheDir, 'piper-venv');
  const python = process.platform === 'win32'
    ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python');
  if (!(await access(python).then(() => true, () => false))) await run(options.python, ['-m', 'venv', venv]);
  await run(python, ['-I', '-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', ...packages]);
  return python;
}

async function benchVoice(python, spec, voice, cacheDir, audioDir) {
  const base = `https://huggingface.co/${spec.repo}/resolve/${spec.revision}`;
  let model;
  let bytes = 0;
  for (const file of voice.files) {
    const local = await download(`${base}/${file.path}`, path.join(cacheDir, 'voices', path.basename(file.path)), file);
    if (local.endsWith('.onnx')) model = local;
    bytes += file.size;
  }
  const jobs = TEXTS_BY_VOICE_LANG[voice.lang].map((kind) => ({
    kind, text: TEXTS[kind], wav: path.join(audioDir, `${voice.id}-${kind}.wav`),
  }));
  const jobsFile = path.join(cacheDir, `${voice.id}-jobs.json`);
  await writeFile(jobsFile, JSON.stringify(jobs));
  const { stdout } = await run(python, ['-I', path.join(BENCH_DIR, 'tts_synth.py'), model, jobsFile]);
  const out = JSON.parse(stdout.trim().split('\n').at(-1));
  return {
    id: voice.id,
    licence: voice.licence,
    downloadMB: Math.round(bytes / 1e6),
    loadSeconds: out.loadSeconds,
    results: out.results.map(({ kind, synthSeconds, audioSeconds }) => ({ kind, synthSeconds, audioSeconds })),
  };
}

function report(meta, voices, windows) {
  const rows = voices.flatMap((v) => (v.error
    ? [[v.id, 'n/a', 'n/a', 'FAILED', 'n/a', 'n/a', v.licence]]
    : v.results.map((r) => [v.id, v.downloadMB, v.loadSeconds.toFixed(2), r.kind, r.synthSeconds.toFixed(2),
      r.audioSeconds.toFixed(1), v.licence])));
  const list = (items) => (items?.length ? items.join(', ') : 'none');
  const windowsLines = !windows ? ['Windows voices: not on Windows, not checked.']
    : windows.error ? [`Windows voices: could not list (${windows.error}).`]
      : [
        `Windows SAPI (System.Speech) voices: ${list(windows.sapi)}. Hindi: ${windows.hindiSapi ? 'yes' : 'NO'}.`,
        `Windows OneCore voice tokens (not usable from System.Speech): ${list(windows.oneCore)}.`,
        'This is the CI runner (Windows Server); a business laptop with the Hindi language pack can differ.',
      ];
  const { machine } = meta;
  return [
    '## Text-to-speech (Piper, CPU)',
    '',
    `Machine: ${machine.cpu}, ${machine.logicalCores} logical cores, ${machine.ramGB} GB RAM, ${machine.platform}. `
      + `${meta.piper}, ONNX Runtime default threads.`,
    '',
    markdownTable(['voice', 'download MB', 'load s', 'text (2 sentences)', 'synth s (median of 3)', 'audio s',
      'voice data licence'], rows),
    '',
    'Punjabi: no pa_IN voice in rhasspy/piper-voices at the pinned revision. '
      + 'Indian English: no en_IN voice either (en_US used).',
    ...windowsLines,
  ].join('\n');
}

async function main() {
  const cacheDir = path.resolve(options.cache);
  const outDir = path.resolve(options.out);
  const audioDir = path.join(outDir, 'tts-audio');
  await mkdir(audioDir, { recursive: true });
  const spec = JSON.parse(await readFile(path.join(BENCH_DIR, 'voices.json'), 'utf8'));
  const python = await piperPython(cacheDir, spec.piper);

  let voices = [];
  for (const voice of spec.voices) {
    try {
      voices = [...voices, await benchVoice(python, spec, voice, cacheDir, audioDir)];
    } catch (error) {
      console.error(`${voice.id} FAILED: ${error.message}`);
      voices = [...voices, { id: voice.id, licence: voice.licence, error: error.message }];
    }
  }
  const windows = await windowsVoices();
  const meta = { machine: machineInfo(), piper: spec.piper[0], texts: TEXTS };
  const markdown = report(meta, voices, windows);
  await writeReport(outDir, 'tts-results', { meta, voices, windows }, markdown);
  console.log(`\n${markdown}\n\nResults and audio: ${outDir}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n\n`);
  if (voices.some((v) => v.error)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
});
