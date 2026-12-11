const ENDPOINT = 'https://api.languagetool.org/v2/check';

const CATEGORIES = new Set([
  'TYPOS',
  'CAT_GRAMMAIRE',
  'GRAMMAR',
  'CAT_HOMONYMES_PARONYMES',
  'CAT_TYPOGRAPHIE',
]);

export async function correctText(text) {
  const source = String(text ?? '');
  if (!source.trim()) return { text: source, notice: '' };
  try {
    const matches = await check(source);
    return { text: applyMatches(source, matches), notice: '' };
  } catch {
    return { text: source, notice: 'La correction ne répond pas. Le message part tel quel.' };
  }
}

async function check(text) {
  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'voix',
      },
      body: new URLSearchParams({ language: 'fr', text }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error('offline');
  }
  if (!response.ok) throw new Error(String(response.status));
  const body = await response.json();
  return Array.isArray(body.matches) ? body.matches : [];
}

function applyMatches(text, matches) {
  const chosen = matches
    .filter((match) => usable(text, match))
    .sort((a, b) => b.offset - a.offset);
  let out = text;
  let nextStart = text.length;
  for (const match of chosen) {
    const end = match.offset + match.length;
    if (match.offset < 0 || end > text.length || end > nextStart) continue;
    const value = match.replacements[0].value;
    out = out.slice(0, match.offset) + value + out.slice(end);
    nextStart = match.offset;
  }
  return out;
}

function usable(text, match) {
  const category = match?.rule?.category?.id || '';
  if (!CATEGORIES.has(category)) return false;
  const value = match.replacements?.[0]?.value;
  if (typeof value !== 'string' || !value || value.includes('\n')) return false;
  const original = text.slice(match.offset, match.offset + match.length);
  if (!original) return false;
  if (original.toLocaleLowerCase('fr') === value.toLocaleLowerCase('fr')) {
    return value === value.toLocaleUpperCase('fr') && [...value].length <= 4;
  }
  return close(original, value, category);
}

function close(original, suggestion, category) {
  const from = fold(original);
  const to = fold(suggestion);
  if (from === to) return true;
  const grammar = category === 'CAT_GRAMMAIRE' || category === 'GRAMMAR' || category === 'CAT_HOMONYMES_PARONYMES';
  if (grammar && damerau(from, to) <= 1) return true;
  if (from.length < 3 || to.length < 3) return false;
  if (commonPrefix(from, to) < 2) return false;
  return damerau(from, to) <= 1;
}

function fold(value) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’']/g, '')
    .toLocaleLowerCase('fr');
}

function commonPrefix(a, b) {
  const limit = Math.min(a.length, b.length);
  let index = 0;
  while (index < limit && a[index] === b[index]) index += 1;
  return index;
}

function damerau(a, b) {
  const height = a.length + 1;
  const width = b.length + 1;
  const row = Array.from({ length: height }, () => new Array(width).fill(0));
  for (let i = 0; i < height; i += 1) row[i][0] = i;
  for (let j = 0; j < width; j += 1) row[0][j] = j;
  for (let i = 1; i < height; i += 1) {
    for (let j = 1; j < width; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(row[i - 1][j] + 1, row[i][j - 1] + 1, row[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, row[i - 2][j - 2] + 1);
      }
      row[i][j] = best;
    }
  }
  return row[a.length][b.length];
}
