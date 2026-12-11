import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';

const require = createRequire(import.meta.url);
const ffmpeg = require('ffmpeg-static');

const SINK = 'voix_sink';
const SOURCE = 'voix_mic';
const live = new Set();
let generation = 0;

function run(cmd, args, { track = false } = {}) {
  const stamp = generation;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    if (track) live.add(child);
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', (error) => {
      if (track) live.delete(child);
      reject(error);
    });
    child.on('close', (code, signal) => {
      if (track) live.delete(child);
      if (signal || stamp !== generation) resolve(out);
      else if (code === 0) resolve(out);
      else reject(new Error((err || out).trim() || `${cmd} a échoué`));
    });
  });
}

function hasNode(table, name) {
  return table.split('\n').some((line) => line.split('\t')[1] === name);
}

export async function ensureMic() {
  const sinks = await run('pactl', ['list', 'short', 'sinks']);
  if (!hasNode(sinks, SINK)) {
    await run('pactl', [
      'load-module',
      'module-null-sink',
      `sink_name=${SINK}`,
      'sink_properties=device.description=Voix',
    ]);
  }
  const sources = await run('pactl', ['list', 'short', 'sources']);
  if (!hasNode(sources, SOURCE)) {
    await run('pactl', [
      'load-module',
      'module-remap-source',
      `master=${SINK}.monitor`,
      `source_name=${SOURCE}`,
      'source_properties=device.description=Micro-Voix',
    ]);
  }
}

function tracked(cmd, args) {
  const stamp = generation;
  const child = spawn(cmd, args, { stdio: 'ignore' });
  live.add(child);
  return new Promise((resolve, reject) => {
    child.on('error', (error) => {
      live.delete(child);
      reject(error);
    });
    child.on('close', (code, signal) => {
      live.delete(child);
      if (signal || stamp !== generation) resolve('stopped');
      else if (code === 0) resolve('done');
      else reject(new Error('La lecture a échoué.'));
    });
  });
}

export function stopPlayback() {
  generation += 1;
  for (const child of live) {
    try { child.kill('SIGTERM'); } catch { /* déjà arrêté */ }
  }
}

export async function playFile(mp3, { toMic, hear }) {
  if (!ffmpeg) throw new Error('Le lecteur audio est introuvable.');
  const stamp = generation;
  const wav = mp3.replace(/\.mp3$/, '.wav');
  await run(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', mp3, '-ac', '2', '-ar', '48000', wav], { track: true });
  if (stamp !== generation) return 'stopped';
  try {
    const jobs = [];
    if (toMic) jobs.push(tracked('paplay', ['--device', SINK, wav]));
    if (hear) jobs.push(tracked('paplay', [wav]));
    if (!jobs.length) return 'done';
    const results = await Promise.all(jobs);
    return results.includes('stopped') ? 'stopped' : 'done';
  } catch (error) {
    stopPlayback();
    throw error;
  } finally {
    await fs.unlink(wav).catch(() => {});
  }
}
