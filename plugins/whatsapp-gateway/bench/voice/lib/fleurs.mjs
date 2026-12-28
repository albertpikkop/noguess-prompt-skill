/*
 * FLEURS ships one tar.gz per language and split (dev: 130-170 MB). The clips in
 * fleurs-clips.json are the first in the archive, so we stream it and stop as soon
 * as we have them (roughly 10-20 MB per language), with no token and no audio library.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { BENCH_DIR, download } from './common.mjs';

const BLOCK = 512;
const STREAM_TIMEOUT_MS = 10 * 60 * 1000;

const exists = (file) => stat(file).then((s) => s.size > 0, () => false);

async function extractFromTarGz(url, wanted, dir) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new Error('timed out')), STREAM_TIMEOUT_MS);
  const res = await fetch(url, { signal: abort.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const source = Readable.fromWeb(res.body);
  const gunzip = createGunzip();
  source.on('error', (e) => gunzip.destroy(e));
  source.pipe(gunzip);

  const missing = new Set(wanted);
  let pending = [];
  let length = 0;
  let header = null;
  try {
    for await (const chunk of gunzip) {
      pending.push(chunk);
      length += chunk.length;
      while (missing.size > 0) {
        const need = header ? Math.ceil(header.size / BLOCK) * BLOCK : BLOCK;
        if (length < need) break;
        const buffer = Buffer.concat(pending);
        const body = buffer.subarray(0, need);
        pending = [buffer.subarray(need)];
        length -= need;
        if (!header) {
          const name = path.posix.basename(body.toString('utf8', 0, 100).replace(/\0.*$/s, ''));
          const size = parseInt(body.toString('ascii', 124, 136), 8) || 0;
          header = size > 0 ? { name, size } : null;
          continue;
        }
        if (missing.delete(header.name)) await writeFile(path.join(dir, header.name), body.subarray(0, header.size));
        header = null;
      }
      if (missing.size === 0) break;
    }
  } finally {
    clearTimeout(timer);
    abort.abort();
    source.destroy();
  }
  if (missing.size > 0) throw new Error(`not found in ${url}: ${[...missing].join(', ')}`);
}

/** Returns [{ id, lang, file, references }] for the first `perLang` pinned clips of each language. */
export async function fleursClips(cacheDir, perLang, langs) {
  const spec = JSON.parse(await readFile(path.join(BENCH_DIR, 'fleurs-clips.json'), 'utf8'));
  const base = `https://huggingface.co/datasets/${spec.repo}/resolve/${spec.revision}/data`;
  const clips = [];
  for (const lang of langs) {
    const { config, files } = spec.languages[lang];
    const wanted = files.slice(0, perLang);
    const dir = path.join(cacheDir, 'fleurs', spec.revision, config);
    await mkdir(dir, { recursive: true });
    const tsv = await download(`${base}/${config}/${spec.split}.tsv`, path.join(dir, `${spec.split}.tsv`));
    const rows = (await readFile(tsv, 'utf8')).split('\n').map((line) => line.split('\t'));
    const refs = new Map(rows.map((cols) => [cols[1], cols[2]]));
    const have = await Promise.all(wanted.map((f) => exists(path.join(dir, f))));
    const missing = wanted.filter((_, i) => !have[i]);
    if (missing.length > 0) await extractFromTarGz(`${base}/${config}/audio/${spec.split}.tar.gz`, missing, dir);
    for (const name of wanted) {
      if (!refs.get(name)) throw new Error(`no reference for ${config}/${name}`);
      clips.push({ id: `${config}/${name}`, lang, file: path.join(dir, name), references: [refs.get(name)] });
    }
  }
  return clips;
}
