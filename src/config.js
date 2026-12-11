import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './paths.js';
import { DEFAULT_VOICE, VOICES } from './voices.js';

const file = path.join(dataDir, 'config.json');

const defaults = {
  voice: DEFAULT_VOICE,
  rate: 0,
  hear: true,
};

let current = { ...defaults };

function sanitize(input) {
  const voice = VOICES.some((item) => item.id === input.voice) ? input.voice : defaults.voice;
  let rate = Number(input.rate);
  if (!Number.isFinite(rate)) rate = 0;
  rate = Math.max(-30, Math.min(40, Math.round(rate)));
  const hear = input.hear === undefined ? defaults.hear : Boolean(input.hear);
  return { voice, rate, hear };
}

export function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    current = sanitize({ ...defaults, ...raw });
    if ('token' in raw || 'userId' in raw) saveConfig({});
  } catch {
    current = { ...defaults };
  }
  return getConfig();
}

export function getConfig() {
  return { ...current };
}

export function saveConfig(partial) {
  current = sanitize({ ...current, ...partial });
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(current, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* déjà posé */ }
  return getConfig();
}

export function publicConfig() {
  const cfg = getConfig();
  return { voice: cfg.voice, rate: cfg.rate, hear: cfg.hear };
}
