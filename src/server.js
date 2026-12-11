import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { getConfig, loadConfig, publicConfig, saveConfig } from './config.js';
import { ensureMic, playFile, stopPlayback } from './mic.js';
import { audioDir, dataDir, publicDir } from './paths.js';
import { correctText } from './correct.js';
import { cleanText, chunkText, humanizeTts, synthesize } from './tts.js';
import { VOICES } from './voices.js';

const PORT = 4317;
const clients = new Set();
const queue = [];
const history = [];

let micReady = false;
let micError = null;
let pumping = false;
let epoch = 0;
let now = null;
let phase = 'ready';
let lastError = null;

function loadSecret() {
  const file = path.join(dataDir, 'secret');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dataDir, 0o700); } catch { /* déjà posé */ }
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (/^[a-f0-9]{48}$/.test(existing)) return existing;
  } catch { /* premier lancement */ }
  const secret = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  return secret;
}

const secret = loadSecret();

function keyOk(value) {
  if (!value) return false;
  const a = Buffer.from(String(value));
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function cookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function authed(req, url) {
  return keyOk(cookies(req).voix) || keyOk(url.searchParams.get('k'));
}

function sendJson(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(data);
}

function sendUnauthorized(req, res) {
  const wantsHtml = req.headers.accept?.includes('text/html') || !req.url.startsWith('/api');
  if (!wantsHtml) {
    sendJson(res, 401, { error: 'Session invalide. Relance Voix.' });
    return;
  }
  const html = `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><title>Voix</title>
<body style="font-family:sans-serif;background:#16130f;color:#f6f1e7;padding:2rem">
<p>Ouvre Voix depuis le menu des applications, ou utilise l’adresse affichée dans le terminal au lancement.</p>
</body></html>`;
  res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
}

function snapshot() {
  return {
    ...publicConfig(),
    voices: VOICES,
    micReady,
    micError,
    phase: micReady || phase === 'speaking' ? phase : 'error',
    lastError,
    queue: queue.length,
    now,
    history: history.slice(),
  };
}

function emit() {
  const payload = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const res of clients) res.write(payload);
}

function explain(error) {
  const message = String(error?.message || '');
  if (/^(Le |La )/.test(message)) return message;
  return humanizeTts(error);
}

function pushHistory(text, ok, note) {
  history.unshift({
    id: `${Date.now()}-${history.length}`,
    text,
    at: Date.now(),
    ok,
    note: note || null,
  });
  if (history.length > 30) history.pop();
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 100_000) {
        failed = true;
        reject(Object.assign(new Error('Message trop gros.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      if (size === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Requête illisible.'), { status: 400 }));
      }
    });
    req.on('error', (error) => {
      if (!failed) reject(error);
    });
  });
}

function enqueue(text, toMic) {
  if (toMic && !micReady) {
    const error = new Error(micError || 'Le micro virtuel n’est pas prêt.');
    error.status = 409;
    throw error;
  }
  const cfg = getConfig();
  const parts = chunkText(text);
  if (queue.length + parts.length > 20) {
    const error = new Error('Trop de messages en attente. Attends un peu.');
    error.status = 429;
    throw error;
  }
  for (const part of parts) {
    queue.push({
      text: part,
      toMic,
      hear: toMic ? cfg.hear : true,
      voice: cfg.voice,
      rate: cfg.rate,
    });
  }
  emit();
  void pump();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length) {
      const myEpoch = epoch;
      const item = queue.shift();
      now = item.text;
      phase = 'speaking';
      emit();
      let file = null;
      try {
        file = await synthesize(item.text, { voice: item.voice, rate: item.rate });
        if (myEpoch !== epoch) return;
        const result = await playFile(file, { toMic: item.toMic, hear: item.hear });
        if (myEpoch !== epoch || result === 'stopped') {
          pushHistory(item.text, true, 'coupé');
          return;
        }
        pushHistory(item.text, true);
        lastError = null;
      } catch (error) {
        if (myEpoch !== epoch) return;
        const message = explain(error);
        pushHistory(item.text, false, message);
        lastError = message;
        console.error('parole', error);
      } finally {
        if (file) await fsp.unlink(file).catch(() => {});
      }
      now = null;
      phase = 'ready';
      emit();
    }
  } finally {
    pumping = false;
    now = null;
    if (phase === 'speaking') phase = 'ready';
    if (queue.length) void pump();
    else emit();
  }
}

function serveStatic(url, res, setCookie) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const file = path.normalize(path.join(publicDir, pathname));
  if (!file.startsWith(`${publicDir}${path.sep}`)) {
    sendJson(res, 403, { error: 'Interdit.' });
    return;
  }
  let data;
  try {
    data = fs.readFileSync(file);
  } catch {
    sendJson(res, 404, { error: 'Introuvable.' });
    return;
  }
  const type = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
  }[path.extname(file)] || 'application/octet-stream';
  const headers = {
    'content-type': type,
    'content-length': data.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
  if (setCookie && pathname === '/index.html') {
    headers['set-cookie'] = `voix=${secret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;
  }
  res.writeHead(200, headers);
  res.end(data);
}

function handleSettings(res, body) {
  const patch = {};
  if (body.voice) patch.voice = body.voice;
  if (body.rate !== undefined) patch.rate = body.rate;
  if (body.hear !== undefined) patch.hear = Boolean(body.hear);
  saveConfig(patch);
  emit();
  sendJson(res, 200, snapshot());
}

async function handleSpeech(res, body, toMic) {
  let text;
  try {
    const cleaned = cleanText(body.text);
    const result = await correctText(cleaned);
    text = result.text || cleaned;
    if (result.notice) lastError = result.notice;
    if (text.length > 1500) {
      const error = new Error('1500 caractères maximum.');
      error.status = 400;
      throw error;
    }
  } catch (error) {
    sendJson(res, error.status || 400, { error: error.message });
    return;
  }
  try {
    enqueue(text, toMic);
  } catch (error) {
    sendJson(res, error.status || 400, { error: error.message });
    return;
  }
  sendJson(res, 200, snapshot());
}

function serveEvents(req, res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
}

async function handle(req, res) {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  if (req.method === 'GET' && url.pathname === '/api/health') {
    sendJson(res, 200, { ok: true });
    return;
  }
  if (!authed(req, url)) {
    sendUnauthorized(req, res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/state') {
    sendJson(res, 200, snapshot());
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    serveEvents(req, res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/settings') {
    handleSettings(res, await readJson(req));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/speak') {
    await handleSpeech(res, await readJson(req), true);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/preview') {
    await handleSpeech(res, await readJson(req), false);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/skip') {
    epoch += 1;
    queue.length = 0;
    stopPlayback();
    now = null;
    phase = 'ready';
    emit();
    sendJson(res, 200, snapshot());
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/shutdown') {
    sendJson(res, 200, { ok: true });
    setTimeout(() => stop(0), 40);
    return;
  }
  if (req.method === 'GET') {
    serveStatic(url, res, keyOk(url.searchParams.get('k')));
    return;
  }
  sendJson(res, 404, { error: 'Introuvable.' });
}

function stop(code) {
  epoch += 1;
  queue.length = 0;
  stopPlayback();
  for (const res of clients) {
    try { res.end(); } catch { /* flux déjà fermé */ }
  }
  clients.clear();
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 800).unref();
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error(error);
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.status ? error.message : 'Erreur interne.' });
  });
});

await fsp.rm(audioDir, { recursive: true, force: true });
await fsp.mkdir(audioDir, { recursive: true });
loadConfig();

try {
  await ensureMic();
  micReady = true;
} catch (error) {
  micReady = false;
  micError = 'Le micro virtuel n’a pas pu être créé.';
  console.error(error);
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Voix est prêt : http://127.0.0.1:${PORT}/?k=${secret}`);
  console.log(micReady ? 'Micro-Voix est disponible pour Discord.' : micError);
});

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
