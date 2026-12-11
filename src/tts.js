import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { audioDir } from './paths.js';

const require = createRequire(import.meta.url);
const { EdgeTTS } = require('node-edge-tts');

let tail = Promise.resolve();

function lock(fn) {
  const run = tail.then(fn, fn);
  tail = run.then(() => {}, () => {});
  return run;
}

export function cleanText(raw) {
  const lines = String(raw ?? '')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .map((line) => /[.!?…]$/.test(line) ? line : `${line}.`);
  const text = lines.join(' ');
  if (!text) {
    const err = new Error('Écris quelque chose à dire.');
    err.status = 400;
    throw err;
  }
  if (text.length > 1500) {
    const err = new Error('1500 caractères maximum.');
    err.status = 400;
    throw err;
  }
  return text;
}

export function chunkText(text, max = 700) {
  if (text.length <= max) return [text];
  const parts = [];
  let rest = text;
  while (rest.length > max) {
    let end = rest.lastIndexOf('. ', max);
    if (end < max * 0.4) end = rest.lastIndexOf(' ', max);
    if (end < 1) end = max;
    else end += 1;
    const piece = rest.slice(0, end).trim();
    if (piece) parts.push(piece);
    rest = rest.slice(end).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function rateString(rate) {
  const n = Number(rate) || 0;
  if (n === 0) return 'default';
  return `${n > 0 ? '+' : ''}${n}%`;
}

export function humanizeTts(err) {
  const msg = String(err?.message || err || '');
  if (/ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|fetch failed|aborted|timeout|socket/i.test(msg)) {
    return 'Le service de voix ne répond pas. Vérifie ta connexion, puis réessaie.';
  }
  return 'La synthèse vocale a échoué. Réessaie dans un instant.';
}

export async function synthesize(text, { voice, rate }) {
  return lock(async () => {
    await fs.mkdir(audioDir, { recursive: true });
    const file = path.join(audioDir, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.mp3`);
    const lang = voice.split('-').slice(0, 2).join('-');
    const tts = new EdgeTTS({
      voice,
      lang,
      outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
      rate: rateString(rate),
      volume: 'default',
      pitch: 'default',
      timeout: 20000,
      proxy: process.env.https_proxy || process.env.HTTPS_PROXY || undefined,
    });
    try {
      await tts.ttsPromise(text, file);
      const stat = await fs.stat(file);
      if (stat.size < 200) throw new Error('audio vide');
      return file;
    } catch (err) {
      await fs.unlink(file).catch(() => {});
      const wrapped = new Error(humanizeTts(err));
      wrapped.cause = err;
      throw wrapped;
    }
  });
}
