import fs from 'node:fs/promises';
import { loadConfig, getConfig, saveConfig } from './config.js';
import { ensureMic, playFile, stopPlayback } from './mic.js';
import { correctText } from './correct.js';
import { cleanText, chunkText, humanizeTts, synthesize } from './tts.js';
import { runTui } from './tui.js';
import { VOICES, findVoice, voiceName } from './voices.js';

function explain(error) {
  const message = String(error?.message || error || 'Erreur');
  if (/^(Le |La |Écris|1500)/.test(message)) return message;
  return humanizeTts(error);
}

async function prepare(raw) {
  const cleaned = cleanText(raw);
  const result = await correctText(cleaned);
  const text = result.text || cleaned;
  if (text.length > 1500) {
    const err = new Error('1500 caractères maximum.');
    err.status = 400;
    throw err;
  }
  return { text, changed: text !== cleaned, notice: result.notice || '' };
}

async function playPrepared(prepared) {
  const cfg = getConfig();
  for (const part of chunkText(prepared.text)) {
    const file = await synthesize(part, cfg);
    try {
      await playFile(file, { toMic: true, hear: cfg.hear });
    } finally {
      await fs.unlink(file).catch(() => {});
    }
  }
  return prepared;
}

async function speak(raw) {
  const prepared = typeof raw === 'string' ? await prepare(raw) : raw;
  if (prepared.notice) console.error(prepared.notice);
  if (prepared.changed && typeof raw === 'string') console.log(prepared.text);
  return playPrepared(prepared);
}

loadConfig();

try {
  await ensureMic();
} catch {
  console.error('Le micro virtuel n’a pas pu être créé.');
  process.exit(1);
}

function printVoices(list = VOICES) {
  const current = getConfig().voice;
  for (const item of list) {
    const number = String(VOICES.indexOf(item) + 1).padStart(2, ' ');
    const mark = item.id === current ? '*' : ' ';
    console.log(`${mark}${number} ${item.label}`);
  }
}

function choose(query, quiet) {
  const found = findVoice(query);
  if (found.list) {
    printVoices();
    return;
  }
  if (found.many) {
    console.log('Plusieurs voix :');
    printVoices(found.many);
    return;
  }
  if (!found.voice) {
    console.log('Voix inconnue. Tape / pour la liste.');
    return;
  }
  saveConfig({ voice: found.voice.id });
  if (!quiet) console.log(voiceName(found.voice));
}

const args = process.argv.slice(2);
if (args.length === 1 && findVoice(args[0]).voice) {
  choose(args[0], process.stdin.isTTY);
  if (!process.stdin.isTTY) process.exit(0);
} else if (args.length) {
  try {
    await speak(args.join(' '));
  } catch (error) {
    console.error(explain(error));
    process.exit(1);
  }
  process.exit(0);
}

if (!process.stdin.isTTY) {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const lines = Buffer.concat(chunks).toString('utf8').split('\n').map((line) => line.trim()).filter(Boolean);
  try {
    for (const line of lines) {
      if (line.startsWith('/')) choose(line);
      else await speak(line);
    }
  } catch (error) {
    console.error(explain(error));
    process.exit(1);
  }
  process.exit(0);
}

await runTui({
  prepare,
  speak: playPrepared,
  getVoice: () => getConfig().voice,
  setVoice: (id) => saveConfig({ voice: id }),
  stop: stopPlayback,
  explain,
});
