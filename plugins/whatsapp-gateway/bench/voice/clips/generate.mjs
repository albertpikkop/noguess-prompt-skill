#!/usr/bin/env node
// macOS only: rebuilds the synthetic Hindi-English voice notes from manifest.json with `say` + ffmpeg.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from '../lib/common.mjs';

const dir = import.meta.dirname;
const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
const work = await mkdtemp(path.join(os.tmpdir(), 'voice-bench-say-'));
try {
  for (const clip of manifest.clips) {
    const aiff = path.join(work, 'clip.aiff');
    await run('say', ['-v', manifest.voice, '-o', aiff, clip.spoken]);
    await run('ffmpeg', ['-y', '-v', 'error', '-i', aiff, '-ar', '16000', '-ac', '1', '-c:a', 'libopus',
      '-b:a', '24k', '-application', 'voip', path.join(dir, clip.file)]);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
