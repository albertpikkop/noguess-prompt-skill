import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { BENCH_DIR, download, run } from './common.mjs';

const RSS_SAMPLE_MS = 100;

export async function loadModelSpec() {
  return JSON.parse(await readFile(path.join(BENCH_DIR, 'models.json'), 'utf8'));
}

/** Windows: the pinned official CPU build. Elsewhere: whisper-cli from PATH. */
export async function whisperBinary(cacheDir, spec) {
  if (process.platform !== 'win32') return { command: 'whisper-cli', build: 'whisper-cli from PATH' };
  const { tag, asset, size, sha256 } = spec.whisperRelease;
  const dir = path.join(cacheDir, 'whisper', tag);
  const zip = await download(`https://github.com/ggml-org/whisper.cpp/releases/download/${tag}/${asset}`,
    path.join(dir, asset), { size, sha256 });
  const out = path.join(dir, 'bin');
  const command = path.join(out, 'Release', 'whisper-cli.exe');
  if (!(await access(command).then(() => true, () => false))) {
    await mkdir(out, { recursive: true });
    // Windows' own bsdtar reads zip files; a GNU tar earlier on PATH would not.
    await run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', out]);
  }
  return { command, build: `${tag} ${asset}` };
}

export async function fetchModel(cacheDir, spec, name) {
  const model = spec.models[name];
  if (!model) throw new Error(`unknown model ${name} (known: ${Object.keys(spec.models).join(', ')})`);
  const url = `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${model.file}`;
  const file = await download(url, path.join(cacheDir, 'models', model.file), model);
  return { name, file, sizeMB: Math.round(model.size / 1e6) };
}

const timing = (stderr, label) => {
  const match = stderr.match(new RegExp(`${label} time =\\s*([\\d.]+) ms`));
  return match ? Number(match[1]) / 1000 : null;
};

const cliArgs = ({ model, wav, language, threads, beam }) => [
  '-m', model, '-f', wav, '-l', language, '-t', String(threads),
  '-bs', String(beam), '-bo', String(beam), '-ng', '-nt',
];

/** computeSeconds is whisper's own total minus model load; wall time if it printed no timings. */
export async function transcribe(binary, options) {
  const { stdout, stderr, seconds } = await run(binary.command, cliArgs(options));
  const total = timing(stderr, 'total');
  const load = timing(stderr, 'load');
  const separated = total !== null && load !== null;
  return {
    text: stdout.replace(/\s+/g, ' ').trim(),
    computeSeconds: separated ? total - load : seconds,
    wallSeconds: seconds,
    loadExcluded: separated,
    detected: stderr.match(/auto-detected language: (\w+)/)?.[1] ?? null,
  };
}

async function windowsPeakMB(binary, args) {
  let watcher;
  await run(binary.command, args, {
    onSpawn: (child) => {
      const script = `$p = Get-Process -Id ${child.pid}; $m = 0; while (-not $p.HasExited) { $p.Refresh();`
        + ` if ($p.PeakWorkingSet64 -gt $m) { $m = $p.PeakWorkingSet64 }; Start-Sleep -Milliseconds ${RSS_SAMPLE_MS} }; $m`;
      watcher = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
      watcher.catch(() => {});
    },
  });
  const bytes = Number((await watcher).stdout.trim());
  return bytes > 0 ? Math.round(bytes / 2 ** 20) : null;
}

/** One extra, untimed run so that measuring memory never slows a timed one. */
export async function peakRamMB(binary, options) {
  const args = cliArgs(options);
  try {
    if (process.platform === 'win32') return await windowsPeakMB(binary, args);
    const mac = process.platform === 'darwin';
    const { stderr } = await run('/usr/bin/time', [mac ? '-l' : '-v', binary.command, ...args]);
    const match = mac
      ? stderr.match(/(\d+)\s+maximum resident set size/)
      : stderr.match(/Maximum resident set size \(kbytes\): (\d+)/);
    return match ? Math.round(Number(match[1]) / (mac ? 2 ** 20 : 1024)) : null;
  } catch (error) {
    console.error(`peak RAM not measured: ${error.message}`);
    return null;
  }
}
