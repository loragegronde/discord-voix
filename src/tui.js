import { StringDecoder } from 'node:string_decoder';
import { filterVoices, findVoice, voiceById, voiceDetail, voiceName } from './voices.js';

const amber = (text) => `\x1b[38;2;240;162;2m${text}\x1b[39m`;
const cream = (text) => `\x1b[38;2;246;241;231m${text}\x1b[39m`;
const muted = (text) => `\x1b[38;2;156;146;132m${text}\x1b[39m`;
const faint = (text) => `\x1b[38;2;96;86;74m${text}\x1b[39m`;
const red = (text) => `\x1b[38;2;255;107;87m${text}\x1b[39m`;
const green = (text) => `\x1b[38;2;143;206;106m${text}\x1b[39m`;
const bold = (text) => `\x1b[1m${text}\x1b[22m`;

function chars(value) {
  return [...String(value)];
}

function clip(value, width) {
  const all = chars(value);
  return all.length <= width ? value : all.slice(0, Math.max(0, width)).join('');
}

function padPlain(value, width) {
  const size = chars(value).length;
  return size >= width ? clip(value, width) : value + ' '.repeat(width - size);
}

function spread(left, right, leftPlain, rightPlain, cols) {
  const gap = cols - chars(leftPlain).length - chars(rightPlain).length;
  if (gap < 2) return clip(leftPlain, cols);
  return left + ' '.repeat(gap) + right;
}

function rule(cols) {
  return faint('  ' + '─'.repeat(Math.max(0, cols - 4)));
}

export function renderFrame(model) {
  const cols = Math.max(20, model.cols || 80);
  const rows = Math.max(8, model.rows || 24);
  const voice = voiceById(model.voiceId);
  const picking = model.draft.startsWith('/');
  const filter = picking ? model.draft.slice(1) : '';
  const matches = picking ? filterVoices(filter) : [];
  const pickIndex = matches.length ? Math.min(model.pickIndex, matches.length - 1) : 0;
  const compact = rows < 16;
  const lines = [];

  const titlePlain = '  Voix';
  const statePlain = model.speaking ? 'en cours' : 'prêt';
  const statePaint = model.speaking ? amber(statePlain) : green(statePlain);
  lines.push(spread(`  ${amber(bold('Voix'))}`, statePaint, titlePlain, statePlain, cols));

  if (!compact) lines.push('');

  if (picking) {
    lines.push(`  ${cream(bold('Choisir une voix'))}`);
    lines.push(`  ${muted(filter ? `filtre « ${filter} »` : 'tape un prénom, ou un numéro')}`);
  } else {
    lines.push(`  ${cream(bold(voiceName(voice)))}`);
    lines.push(`  ${muted(voiceDetail(voice))}`);
  }

  if (!compact) lines.push('');

  const footer = 4;
  const bodyRows = Math.max(1, rows - lines.length - footer);
  const body = [];

  if (picking) {
    if (!matches.length) {
      body.push(`  ${muted('Aucune voix')}`);
    } else {
      const windowStart = Math.max(0, Math.min(pickIndex - bodyRows + 1, matches.length - bodyRows));
      const slice = matches.slice(windowStart, windowStart + bodyRows);
      for (let i = 0; i < slice.length; i += 1) {
        const item = slice[i];
        const absolute = windowStart + i;
        const selected = absolute === pickIndex;
        const current = item.id === voice.id;
        const number = String(absolute + 1).padStart(2, ' ');
        const name = padPlain(voiceName(item), 12);
        const detail = voiceDetail(item);
        const mark = current ? '● ' : '  ';
        const plain = `  ${selected ? '›' : ' '} ${number}  ${name}  ${mark}${detail}`;
        const paintedName = selected ? amber(bold(name)) : cream(name);
        const paintedMark = current ? `${green('●')} ` : '  ';
        const painted = `  ${selected ? amber('›') : ' '} ${muted(number)}  ${paintedName}  ${paintedMark}${muted(detail)}`;
        body.push(chars(plain).length > cols ? clip(plain, cols) : painted);
      }
    }
  } else if (!model.history.length) {
    body.push(`  ${faint('Les phrases s’afficheront ici.')}`);
  } else {
    const visible = model.history.slice(-bodyRows);
    for (const item of visible) {
      const time = new Date(item.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      let suffix = '';
      if (item.status === 'play') suffix = 'en cours';
      else if (item.status === 'fix') suffix = 'correction';
      else if (item.status === 'wait') suffix = 'en attente';
      else if (item.status === 'err') suffix = 'échec';
      else if (item.corrected) suffix = 'corrigé';
      const textRoom = cols - 10 - (suffix ? chars(suffix).length + 2 : 0);
      const text = clip(item.text, Math.max(8, textRoom));
      const left = `  ${time}  ${text}`;
      const leftPaint = `  ${muted(time)}  ${item.status === 'err' ? red(text) : cream(text)}`;
      if (!suffix) {
        body.push(leftPaint);
        continue;
      }
      const suffixPaint = item.status === 'err' ? red(suffix) : item.status === 'play' || item.status === 'fix' ? amber(suffix) : item.corrected ? green(suffix) : faint(suffix);
      body.push(spread(leftPaint, suffixPaint, left, suffix, cols));
    }
  }

  while (body.length < bodyRows) {
    if (picking) body.push('');
    else body.unshift('');
  }
  lines.push(...body.slice(-bodyRows));

  const notice = model.error ? `  ${model.error}` : '';
  lines.push(notice ? red(clip(notice, cols)) : '');
  lines.push(rule(cols));

  const room = Math.max(1, cols - 4);
  const draftChars = chars(model.draft);
  const cursor = Math.max(0, Math.min(model.cursor, draftChars.length));
  let start = 0;
  if (draftChars.length > room) start = Math.max(0, Math.min(cursor - room + 1, draftChars.length - room));
  const shown = draftChars.slice(start, start + room).join('');
  lines.push(`  ${amber('›')} ${cream(shown)}`);
  const hint = picking
    ? '↑↓ choisir    entrée valider    échap retour'
    : 'entrée envoie    / voix    ↑ messages    fautes corrigées    ctrl-c quitte';
  lines.push(`  ${faint(clip(hint, cols - 2))}`);

  while (lines.length < rows) lines.push('');
  if (lines.length > rows) lines.length = rows;

  return {
    lines,
    cursorRow: rows - 1,
    cursorCol: 5 + (cursor - start),
    pickIndex,
  };
}

export async function runTui({ speak, prepare, getVoice, setVoice, stop, explain }) {
  const history = [];
  const sent = [];
  let draft = '';
  let cursor = 0;
  let pickIndex = 0;
  let recall = null;
  let stash = '';
  let error = '';
  let chain = Promise.resolve();
  let alive = true;
  const decoder = new StringDecoder('utf8');
  let hold = '';

  function model() {
    return {
      cols: process.stdout.columns || 80,
      rows: process.stdout.rows || 24,
      voiceId: getVoice(),
      draft,
      cursor,
      pickIndex,
      history,
      error,
      speaking: history.some((item) => item.status === 'play'),
    };
  }

  function draw() {
    if (!alive) return;
    const frame = renderFrame(model());
    pickIndex = frame.pickIndex;
    const body = frame.lines.map((line) => `\x1b[2K${line}`).join('\r\n');
    process.stdout.write(`\x1b[H\x1b[2J${body}\x1b[${frame.cursorRow};${frame.cursorCol}H`);
  }

  function exit() {
    if (!alive) return;
    alive = false;
    stop?.();
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.stdout.write('\x1b[?25h\x1b[?1049l');
    process.exit(0);
  }

  function insert(text) {
    recall = null;
    const wasPicking = draft.startsWith('/');
    const all = chars(draft);
    const at = Math.max(0, Math.min(cursor, all.length));
    draft = all.slice(0, at).join('') + text + all.slice(at).join('');
    cursor = at + chars(text).length;
    if (draft.startsWith('/')) {
      const list = filterVoices(draft.slice(1));
      if (wasPicking) pickIndex = 0;
      else pickIndex = Math.max(0, list.findIndex((item) => item.id === getVoice()));
    } else {
      pickIndex = 0;
    }
    error = '';
  }

  function submit() {
    const text = draft.trim();
    draft = '';
    cursor = 0;
    pickIndex = 0;
    recall = null;
    if (!text || text.startsWith('/')) return;
    sent.push(text);
    const item = { text, at: Date.now(), status: 'wait' };
    history.push(item);
    if (history.length > 80) history.shift();
    chain = chain.then(async () => {
      item.status = 'fix';
      draw();
      try {
        const prepared = prepare ? await prepare(text) : { text, changed: false };
        error = prepared.notice || '';
        if (prepared.changed) {
          item.text = prepared.text;
          item.corrected = true;
          draw();
        }
        item.status = 'play';
        draw();
        await speak(prepare ? prepared : text);
        if (item.status === 'play') item.status = 'ok';
      } catch (err) {
        item.status = 'err';
        error = explain ? explain(err) : String(err?.message || 'La lecture a échoué.');
      }
      draw();
    });
  }

  function acceptVoice() {
    const filter = draft.startsWith('/') ? draft.slice(1).trim() : '';
    const numbered = /^\d+$/.test(filter) ? findVoice(filter) : null;
    const matches = filterVoices(filter);
    const chosen = numbered?.voice || matches[Math.min(pickIndex, Math.max(0, matches.length - 1))];
    if (!chosen) {
      error = 'Aucune voix.';
      return;
    }
    setVoice(chosen.id);
    draft = '';
    cursor = 0;
    pickIndex = 0;
    error = '';
  }

  function movePick(delta) {
    const filter = draft.startsWith('/') ? draft.slice(1) : '';
    const total = filterVoices(filter).length;
    if (!total) return;
    pickIndex = (pickIndex + delta + total) % total;
  }

  function recallUp() {
    if (!sent.length) return;
    if (recall === null) {
      stash = draft;
      recall = sent.length - 1;
    } else if (recall > 0) recall -= 1;
    draft = sent[recall];
    cursor = chars(draft).length;
  }

  function recallDown() {
    if (recall === null) return;
    if (recall < sent.length - 1) {
      recall += 1;
      draft = sent[recall];
    } else {
      recall = null;
      draft = stash;
    }
    cursor = chars(draft).length;
  }

  function erase(back) {
    const all = chars(draft);
    if (back) {
      if (cursor === 0) return;
      draft = all.slice(0, cursor - 1).join('') + all.slice(cursor).join('');
      cursor -= 1;
    } else if (cursor < all.length) {
      draft = all.slice(0, cursor).join('') + all.slice(cursor + 1).join('');
    }
    if (!draft.startsWith('/')) pickIndex = 0;
  }

  function key(name, args) {
    const picking = draft.startsWith('/');
    if (name === 'A') {
      if (picking) movePick(-1);
      else recallUp();
    } else if (name === 'B') {
      if (picking) movePick(1);
      else recallDown();
    } else if (name === 'C') {
      cursor = Math.min(chars(draft).length, cursor + 1);
    } else if (name === 'D') {
      cursor = Math.max(0, cursor - 1);
    } else if (name === 'H' || (name === '~' && (args === '1' || args === '7'))) {
      cursor = 0;
    } else if (name === 'F' || (name === '~' && (args === '4' || args === '8'))) {
      cursor = chars(draft).length;
    } else if (name === '~' && args === '3') {
      erase(false);
    }
  }

  function handle(text) {
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\x03') {
        exit();
        return;
      }
      if (ch === '\x04' && !draft) {
        exit();
        return;
      }
      if (ch === '\x1b') {
        const rest = text.slice(i);
        if (rest === '\x1b' || /^\x1b\[[0-9;]*$/.test(rest)) {
          hold = rest;
          return;
        }
        const match = rest.match(/^\x1b\[([0-9;]*)([A-Za-z~])/);
        if (match) {
          key(match[2], match[1]);
          i += match[0].length;
          continue;
        }
        if (draft.startsWith('/')) {
          draft = '';
          cursor = 0;
          pickIndex = 0;
        }
        i += 1;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        if (draft.startsWith('/')) acceptVoice();
        else submit();
        i += 1;
        continue;
      }
      if (ch === '\x7f' || ch === '\x08') {
        erase(true);
        i += 1;
        continue;
      }
      if (ch === '\x15') {
        draft = '';
        cursor = 0;
        pickIndex = 0;
        i += 1;
        continue;
      }
      if (ch === '\x01') {
        cursor = 0;
        i += 1;
        continue;
      }
      if (ch === '\x05') {
        cursor = chars(draft).length;
        i += 1;
        continue;
      }
      if (ch < ' ' && ch !== '\t') {
        i += 1;
        continue;
      }
      let j = i;
      while (j < text.length && text[j] !== '\x1b' && text[j] !== '\r' && text[j] !== '\n' && text[j] >= ' ') j += 1;
      insert(text.slice(i, j));
      i = j;
    }
  }

  process.on('exit', () => {
    process.stdout.write('\x1b[?25h\x1b[?1049l');
  });
  process.stdout.write('\x1b[?1049h');
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', (buf) => {
    const text = hold + decoder.write(buf);
    hold = '';
    handle(text);
    draw();
  });
  process.on('SIGWINCH', draw);
  process.on('SIGTERM', exit);
  draw();

  await new Promise(() => {});
}
