export const VOICES = [
  { id: 'fr-FR-HenriNeural', label: 'Henri — homme, France' },
  { id: 'fr-FR-DeniseNeural', label: 'Denise — femme, France' },
  { id: 'fr-FR-RemyMultilingualNeural', label: 'Rémy — homme, France, multilingue' },
  { id: 'fr-FR-VivienneMultilingualNeural', label: 'Vivienne — femme, France, multilingue' },
  { id: 'fr-BE-GerardNeural', label: 'Gérard — homme, Belgique' },
  { id: 'fr-BE-CharlineNeural', label: 'Charline — femme, Belgique' },
  { id: 'fr-CA-AntoineNeural', label: 'Antoine — homme, Canada' },
  { id: 'fr-CA-SylvieNeural', label: 'Sylvie — femme, Canada' },
  { id: 'fr-CH-FabriceNeural', label: 'Fabrice — homme, Suisse' },
  { id: 'fr-CH-ArianeNeural', label: 'Ariane — femme, Suisse' },
  { id: 'en-US-AndrewNeural', label: 'Andrew — homme, anglais (US)' },
  { id: 'en-US-AriaNeural', label: 'Aria — femme, anglais (US)' },
  { id: 'en-GB-RyanNeural', label: 'Ryan — homme, anglais (UK)' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia — femme, anglais (UK)' },
];

export const DEFAULT_VOICE = VOICES[0].id;

export function voiceById(id) {
  return VOICES.find((entry) => entry.id === id) || VOICES[0];
}

export function voiceName(voice) {
  const item = typeof voice === 'string' ? voiceById(voice) : voice;
  return item ? item.label.split(' — ')[0] : 'Henri';
}

export function voiceDetail(voice) {
  const item = typeof voice === 'string' ? voiceById(voice) : voice;
  return item ? (item.label.split(' — ')[1] || '') : '';
}

export function filterVoices(query) {
  const q = fold(query).trim();
  if (!q) return VOICES.slice();
  return VOICES.filter((item) => {
    const name = fold(voiceName(item));
    return name.startsWith(q) || fold(item.label).includes(q);
  });
}

function fold(value) {
  return String(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function findVoice(query) {
  const q = fold(query).replace(/^\//, '').trim();
  if (!q || q === 'voix' || q === 'liste' || q === 'voices') return { list: true };
  if (/^\d+$/.test(q)) {
    const item = VOICES[Number(q) - 1];
    return item ? { voice: item } : { error: true };
  }
  const named = VOICES.map((item) => ({ item, name: fold(voiceName(item)) }));
  const exact = named.filter((entry) => entry.name === q);
  if (exact.length === 1) return { voice: exact[0].item };
  const prefix = named.filter((entry) => entry.name.startsWith(q));
  if (prefix.length === 1) return { voice: prefix[0].item };
  if (prefix.length > 1) return { many: prefix.map((entry) => entry.item) };
  return { error: true };
}
