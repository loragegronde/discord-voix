import fs from 'node:fs';
import path from 'node:path';
import { rootDir } from './paths.js';

// Fréquences : Hermitdave FrequencyWords, français 50k, licence CC-BY-SA-4.0.
// Sert seulement à choisir entre deux graphies déjà françaises.

const GROUPS = {
  a: 'aàâä',
  e: 'eéèêë',
  i: 'iîï',
  o: 'oôö',
  u: 'uùûü',
  y: 'yÿ',
  c: 'cç',
};

const ELIDE = new Set(['c', 'd', 'j', 'l', 'm', 'n', 's', 't']);
const QU = new Set(['il', 'elle', 'on', 'ils', 'elles', 'un', 'une', 'y', 'en']);
const VOWEL = /[aeiouyœæ]/u;
const SAY = new Map([['ia', 'IA']]);
const FUSED = new Map([
  ['parceque', 'parce que'],
  ['parcequil', "parce qu'il"],
  ['parcequelle', "parce qu'elle"],
  ['parcequon', "parce qu'on"],
]);

const KEEP = [
  'ok', 'lol', 'mdr', 'ptdr', 'xptdr', 'lmao', 'omg', 'afk', 'brb', 'gg', 'hey',
  'yeah', 'yep', 'ping', 'stream', 'github', 'youtube', 'twitch', 'spotify',
  'tiktok', 'instagram', 'whatsapp', 'google', 'steam', 'nvidia', 'linux',
  'ubuntu', 'bluetooth', 'iphone', 'android', 'playstation', 'nintendo', 'xbox',
  'minecraft', 'fortnite', 'valorant', 'zoom', 'skype', 'reddit', 'twitter',
  'discord', 'json', 'html', 'css', 'http', 'https', 'gpu', 'cpu', 'usb', 'hdmi',
  'api', 'url', 'cli', 'emoji', 'screenshot', 'nodejs', 'npm',
];

let pending;

export function warmup() {
  if (!pending) pending = load().then((ctx) => ctx, () => null);
  return pending;
}

export async function correctText(text) {
  const ctx = await warmup();
  if (!ctx) return text;
  return String(text).split(/(\s+)/).map((part) => correctPart(ctx, part)).join('');
}

async function load() {
  const [{ default: dictionary }, { default: nspell }] = await Promise.all([
    import('dictionary-fr'),
    import('nspell'),
  ]);
  const spell = nspell(dictionary);
  for (const word of KEEP) spell.add(word);
  return { spell, freq: loadFreq(), cache: new Map() };
}

function loadFreq() {
  const raw = fs.readFileSync(path.join(rootDir, 'dict', 'fr-50k.txt'), 'utf8');
  const freq = new Map();
  for (const line of raw.split('\n')) {
    const space = line.lastIndexOf(' ');
    if (space <= 0) continue;
    const count = Number(line.slice(space + 1));
    if (count > 0) freq.set(line.slice(0, space).toLocaleLowerCase('fr'), count);
  }
  return freq;
}

function correctPart(ctx, part) {
  if (!part.trim() || frozen(part)) return part;
  return part.replace(/[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu, (word) => correctWord(ctx, word));
}

function frozen(part) {
  const core = part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!core) return true;
  if (/[@#]|:\/\/|www\.|\w+@/i.test(core)) return true;
  if (/\d/.test(core)) return true;
  if (/[/\\]/.test(core)) return true;
  return false;
}

function correctWord(ctx, word) {
  if (ctx.spell.correct(word)) return word;
  if (!isAllCaps(word) && hasInternalCaps(word)) return word;
  const lower = word.normalize('NFC').toLocaleLowerCase('fr').replace(/[’ʼ]/g, "'");
  if (lower !== word && ctx.spell.correct(lower)) return word;
  if (ctx.cache.has(lower)) {
    const fixed = ctx.cache.get(lower);
    return fixed === lower ? word : applyCase(word, fixed);
  }
  const fixed = choose(ctx, lower);
  ctx.cache.set(lower, fixed);
  return fixed === lower ? word : applyCase(word, fixed);
}

function choose(ctx, lower) {
  if ([...lower].length < 2) return lower;
  if (!/^[\p{L}'-]+$/u.test(lower)) return lower;
  if (!VOWEL.test(lower)) return lower;

  const accent = rank(collect(ctx, accentCandidates(lower)), { allowRare: true, ratio: 4, min: 200 });
  if (accent) return accent;

  if (/['-]/.test(lower)) {
    let changed = false;
    const next = lower.split(/(['-])/).map((part, index) => {
      if (index % 2 === 1) return part;
      const fixed = correctWord(ctx, part);
      if (fixed !== part) changed = true;
      return fixed;
    }).join('');
    return changed ? next : lower;
  }

  const apostrophe = pickApostrophe(ctx, lower);
  if (apostrophe) return apostrophe;
  if (FUSED.has(lower)) return FUSED.get(lower);
  if (SAY.has(lower)) return SAY.get(lower);

  const size = [...lower].length;
  if (size >= 5 && size <= 24) {
    const edited = rankEdits(collectEdits(ctx, letterEdits(lower)));
    if (edited) return edited;
  }
  return lower;
}

function accentCandidates(lower) {
  const found = new Set(expand(lower));
  if (lower.includes('oe')) for (const word of expand(lower.replaceAll('oe', 'œ'))) found.add(word);
  if (lower.includes('ae')) for (const word of expand(lower.replaceAll('ae', 'æ'))) found.add(word);
  found.delete(lower);
  return found;
}

function expand(text) {
  const groups = [...text].map((ch) => {
    const group = GROUPS[ch];
    if (!group) return [ch];
    return [ch, ...[...group].filter((item) => item !== ch)];
  });
  let product = 1;
  for (const group of groups) product *= group.length;
  if (product <= 1) return [];
  if (product <= 8192) return productOf(groups);
  return limited(groups, 2);
}

function productOf(groups) {
  const out = [];
  const buf = new Array(groups.length);
  function walk(index) {
    if (index === groups.length) {
      out.push(buf.join(''));
      return;
    }
    for (const ch of groups[index]) {
      buf[index] = ch;
      walk(index + 1);
    }
  }
  walk(0);
  return out;
}

function limited(groups, maxChanges) {
  const flex = [];
  groups.forEach((group, index) => {
    if (group.length > 1) flex.push(index);
  });
  const base = groups.map((group) => group[0]);
  const out = new Set();
  function store(picks) {
    const chars = base.slice();
    for (const [index, option] of picks) chars[index] = groups[index][option];
    out.add(chars.join(''));
  }
  function cartesian(indexes) {
    const choice = new Array(indexes.length);
    function walk(depth) {
      if (depth === indexes.length) {
        store(indexes.map((index, depth) => [index, choice[depth] + 1]));
        return;
      }
      for (let option = 0; option < groups[indexes[depth]].length - 1; option += 1) {
        choice[depth] = option;
        walk(depth + 1);
      }
    }
    walk(0);
  }
  function combinations(count, start, acc) {
    if (acc.length === count) {
      cartesian(acc);
      return;
    }
    for (let index = start; index < flex.length; index += 1) {
      acc.push(flex[index]);
      combinations(count, index + 1, acc);
      acc.pop();
    }
  }
  for (let count = 1; count <= maxChanges && count <= flex.length; count += 1) {
    combinations(count, 0, []);
  }
  return [...out];
}

function letterEdits(word) {
  const chars = [...word];
  const out = new Map();
  const add = (value, kind) => {
    if (!value || value === word) return;
    const prev = out.get(value);
    if (prev === undefined || kind < prev) out.set(value, kind);
  };
  for (let i = 0; i < chars.length - 1; i += 1) {
    if (chars[i] === chars[i + 1]) continue;
    const swapped = chars.slice();
    [swapped[i], swapped[i + 1]] = [swapped[i + 1], swapped[i]];
    add(swapped.join(''), 1);
  }
  for (let i = 0; i <= chars.length; i += 1) {
    const before = chars.slice(0, i).join('');
    const after = chars.slice(i).join('');
    for (const vowel of 'aeiouy') add(`${before}${vowel}${after}`, 2);
  }
  for (let i = 0; i < chars.length - 1; i += 1) {
    if (chars[i] === chars[i + 1]) add(chars.slice(0, i).join('') + chars.slice(i + 1).join(''), 2);
  }
  for (let i = 0; i < chars.length; i += 1) {
    add(`${chars.slice(0, i + 1).join('')}${chars[i]}${chars.slice(i + 1).join('')}`, 2);
  }
  if (/(.)\1{2,}/u.test(word)) {
    add(word.replace(/(.)\1{2,}/gu, '$1'), 2);
    add(word.replace(/(.)\1{2,}/gu, '$1$1'), 2);
  }
  return out;
}

function pickApostrophe(ctx, lower) {
  if (lower.length < 3 || lower.length > 18) return null;
  const hits = [];
  for (let i = 1; i < lower.length; i += 1) {
    const word = `${lower.slice(0, i)}'${lower.slice(i)}`;
    if (!ctx.spell.correct(word)) continue;
    hits.push({ word, freq: ctx.freq.get(word) || 0, prefix: lower.slice(0, i) });
  }
  const common = hits.filter((hit) => hit.freq >= 500);
  const ranked = rank(common, { allowRare: true, ratio: 4, min: 500 });
  if (ranked) return ranked;
  const elided = hits.filter((hit) => {
    if (hit.prefix.length === 1 && ELIDE.has(hit.prefix)) return true;
    return hit.prefix === 'qu' && QU.has(hit.word.slice(hit.prefix.length + 1));
  });
  if (elided.length === 1) return elided[0].word;
  return null;
}

function collect(ctx, words) {
  const hits = [];
  for (const word of words) {
    if (!ctx.spell.correct(word)) continue;
    hits.push({ word, freq: ctx.freq.get(word) || 0 });
  }
  return hits;
}

function collectEdits(ctx, edits) {
  const hits = [];
  for (const [word, kind] of edits) {
    if (!ctx.spell.correct(word)) continue;
    hits.push({ word, kind, freq: ctx.freq.get(word) || 0 });
  }
  return hits;
}

function rank(hits, { allowRare, ratio, min }) {
  if (!hits.length) return null;
  hits.sort((a, b) => b.freq - a.freq || a.word.localeCompare(b.word, 'fr'));
  if (hits.length === 1) {
    if (allowRare || hits[0].freq >= min) return hits[0].word;
    return null;
  }
  if (hits[0].freq > 0 && hits[1].freq === 0) return hits[0].word;
  if (hits[0].freq >= min && hits[0].freq >= hits[1].freq * ratio) return hits[0].word;
  return null;
}

function rankEdits(hits) {
  const good = hits.filter((hit) => hit.freq >= 400);
  if (!good.length) return null;
  good.sort((a, b) => a.kind - b.kind || b.freq - a.freq);
  const same = good.filter((hit) => hit.kind === good[0].kind);
  if (same.length === 1) return same[0].word;
  if (same[0].freq >= same[1].freq * 8) return same[0].word;
  return null;
}

function applyCase(original, fixed) {
  if (isAllCaps(original)) return fixed.toLocaleUpperCase('fr');
  if (isCapitalized(original)) {
    const chars = [...fixed];
    chars[0] = chars[0].toLocaleUpperCase('fr');
    return chars.join('');
  }
  return fixed;
}

function isAllCaps(word) {
  let letters = false;
  for (const ch of word) {
    const up = ch.toLocaleUpperCase('fr');
    const lo = ch.toLocaleLowerCase('fr');
    if (up === lo) continue;
    letters = true;
    if (ch !== up) return false;
  }
  return letters;
}

function hasInternalCaps(word) {
  const chars = [...word];
  return chars.slice(1).some((ch) => {
    const up = ch.toLocaleUpperCase('fr');
    const lo = ch.toLocaleLowerCase('fr');
    return up !== lo && ch === up;
  });
}

function isCapitalized(word) {
  const first = [...word][0];
  if (!first) return false;
  const up = first.toLocaleUpperCase('fr');
  const lo = first.toLocaleLowerCase('fr');
  return up !== lo && first === up && !hasInternalCaps(word);
}

