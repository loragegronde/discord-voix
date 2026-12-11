const dot = document.querySelector('#dot');
const botline = document.querySelector('#botline');
const micline = document.querySelector('#micline');
const voice = document.querySelector('#voice');
const rate = document.querySelector('#rate');
const rateLabel = document.querySelector('#rate-label');
const hear = document.querySelector('#hear');
const text = document.querySelector('#text');
const count = document.querySelector('#count');
const speakBtn = document.querySelector('#speak');
const previewBtn = document.querySelector('#preview');
const skipBtn = document.querySelector('#skip');
const historyList = document.querySelector('#history');
const toastEl = document.querySelector('#toast');
const shutdownBtn = document.querySelector('#shutdown');

let booted = false;
let seenError = null;
let toastTimer = 0;
let state = null;

function toast(message) {
  toastEl.textContent = message || '';
  toastEl.hidden = !message;
  clearTimeout(toastTimer);
  if (message) toastTimer = setTimeout(() => { toastEl.hidden = true; }, 7000);
}

function rateText(value) {
  const n = Number(value) || 0;
  if (n === 0) return 'normal';
  return n > 0 ? `+${n} %` : `${n} %`;
}

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erreur');
  return data;
}

function renderHistory(items) {
  historyList.replaceChildren(...items.map((item) => {
    const li = document.createElement('li');
    const time = document.createElement('time');
    const when = new Date(item.at);
    time.dateTime = when.toISOString();
    time.textContent = when.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const paragraph = document.createElement('p');
    paragraph.textContent = item.text;
    li.append(time, paragraph);
    if (!item.ok && item.note) {
      const small = document.createElement('small');
      small.textContent = item.note;
      li.append(small);
    }
    return li;
  }));
}

function render(current) {
  state = current;
  const speaking = current.phase === 'speaking';
  dot.dataset.phase = speaking ? 'speaking' : (current.micReady ? 'ready' : 'error');
  document.title = speaking ? 'Voix parle…' : 'Voix';
  botline.textContent = speaking ? 'Ça parle…' : (current.micReady ? 'Micro-Voix prêt' : 'Micro indisponible');
  micline.textContent = current.micReady
    ? (speaking && current.now ? `En train de dire : ${current.now}` : 'Prêt. Discord doit utiliser l’entrée Micro-Voix.')
    : (current.micError || 'Le micro virtuel n’est pas disponible.');
  if (current.queue > 0) micline.textContent += ` · ${current.queue} en attente`;

  if (!booted) {
    voice.replaceChildren(...current.voices.map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      return option;
    }));
    voice.value = current.voice;
    rate.value = String(current.rate);
    rateLabel.textContent = rateText(current.rate);
    hear.checked = current.hear !== false;
    booted = true;
  }

  speakBtn.disabled = !current.micReady || text.value.trim().length === 0;
  skipBtn.disabled = !speaking && current.queue === 0;
  renderHistory(current.history);

  if (current.lastError && current.lastError !== seenError) {
    seenError = current.lastError;
    toast(current.lastError);
  }
  if (!current.lastError) seenError = null;
}

function refreshCount() {
  count.textContent = `${text.value.length} / 1500`;
  previewBtn.disabled = text.value.trim().length === 0;
  if (state) speakBtn.disabled = !state.micReady || text.value.trim().length === 0;
}

async function send(url, clear) {
  const value = text.value.trim();
  if (!value) return;
  speakBtn.disabled = true;
  previewBtn.disabled = true;
  try {
    render(await post(url, { text: value }));
    if (clear) {
      text.value = '';
      refreshCount();
      text.focus();
    }
  } catch (error) {
    toast(error.message);
    refreshCount();
  }
}

speakBtn.addEventListener('click', () => { send('/api/speak', true); });
previewBtn.addEventListener('click', () => { send('/api/preview', false); });
text.addEventListener('input', refreshCount);
text.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    send('/api/speak', true);
  }
});
skipBtn.addEventListener('click', async () => {
  try { render(await post('/api/skip')); }
  catch (error) { toast(error.message); }
});
voice.addEventListener('change', async () => {
  try { render(await post('/api/settings', { voice: voice.value })); }
  catch (error) { toast(error.message); }
});
rate.addEventListener('input', () => { rateLabel.textContent = rateText(rate.value); });
rate.addEventListener('change', async () => {
  try { render(await post('/api/settings', { rate: Number(rate.value) })); }
  catch (error) { toast(error.message); }
});
hear.addEventListener('change', async () => {
  try { render(await post('/api/settings', { hear: hear.checked })); }
  catch (error) { toast(error.message); }
});
shutdownBtn.addEventListener('click', async () => {
  if (!confirm('Fermer Voix ?')) return;
  await post('/api/shutdown').catch(() => {});
  document.body.replaceChildren();
  const note = document.createElement('p');
  note.textContent = 'Voix est fermé. Relance-le depuis le menu des applications.';
  note.style.padding = '2rem';
  document.body.append(note);
});

const params = new URLSearchParams(location.search);
if (params.has('k')) {
  params.delete('k');
  const query = params.toString();
  window.history.replaceState(null, '', query ? `${location.pathname}?${query}` : location.pathname);
}

const source = new EventSource('/api/events');
source.onmessage = (event) => render(JSON.parse(event.data));
source.onerror = () => { botline.textContent = 'Voix ne répond plus. Relance l’application.'; };

refreshCount();
fetch('/api/state').then((res) => res.json()).then(render).catch(() => {
  botline.textContent = 'Impossible de joindre Voix.';
});
