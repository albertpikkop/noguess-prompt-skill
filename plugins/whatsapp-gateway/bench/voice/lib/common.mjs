import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

export const BENCH_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_CACHE = path.join(os.tmpdir(), 'voice-bench');
const ATTEMPTS = 3;
const DOWNLOAD_TIMEOUT_MS = 20 * 60 * 1000;

export async function fileHash(file, algorithm) {
  const hash = createHash(algorithm);
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function matches(file, { size, sha256, md5 }) {
  const info = await stat(file).catch(() => null);
  if (!info || info.size === 0) return false;
  if (size && info.size !== size) return false;
  if (sha256) return (await fileHash(file, 'sha256')) === sha256;
  if (md5) return (await fileHash(file, 'md5')) === md5;
  return true;
}

/** Download once; reuse the cached copy only if it passes the size and hash checks. */
export async function download(url, dest, expected = {}) {
  if (await matches(dest, expected)) return dest;
  await mkdir(path.dirname(dest), { recursive: true });
  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(`${dest}.part`));
      if (!(await matches(`${dest}.part`, expected))) throw new Error('size or hash mismatch');
      await rename(`${dest}.part`, dest);
      return dest;
    } catch (error) {
      lastError = error;
      console.error(`download attempt ${attempt} failed for ${url}: ${error.message}`);
    }
  }
  throw new Error(`could not download ${url}: ${lastError.message}`);
}

/** Run a program without a shell. Resolves with output and wall time; rejects on non-zero exit. */
export function run(command, args, { onSpawn, env } = {}) {
  return new Promise((resolve, reject) => {
    const started = process.hrtime.bigint();
    const child = spawn(command, args, { env: env ?? process.env, windowsHide: true });
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => reject(new Error(`cannot start ${command}: ${e.message}`)));
    child.on('close', (code) => {
      const result = {
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        seconds: Number(process.hrtime.bigint() - started) / 1e9,
      };
      if (code === 0) resolve(result);
      else reject(new Error(`${path.basename(command)} exited ${code}: ${result.stderr.slice(-800)}`));
    });
    onSpawn?.(child);
  });
}

export function parseArgs(argv, defaults) {
  return argv.reduce((acc, arg, i) => {
    if (!arg.startsWith('--')) return acc;
    const key = arg.slice(2);
    if (!(key in defaults)) throw new Error(`unknown option --${key} (known: ${Object.keys(defaults).join(', ')})`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} needs a value`);
    return { ...acc, [key]: value };
  }, defaults);
}

export function machineInfo() {
  const cpus = os.cpus();
  return {
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: cpus[0]?.model?.trim() ?? 'unknown',
    logicalCores: cpus.length,
    ramGB: Math.round(os.totalmem() / 2 ** 30),
  };
}

export function markdownTable(headers, rows) {
  const line = (cells) => `| ${cells.join(' | ')} |`;
  return [line(headers), line(headers.map(() => '---')), ...rows.map(line)].join('\n');
}

export async function writeReport(outDir, name, data, markdown) {
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);
  await writeFile(path.join(outDir, `${name}.md`), `${markdown}\n`);
}
