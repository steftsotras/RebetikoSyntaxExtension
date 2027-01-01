'use strict';
/* State → HTML. No side effects here: ui.js decides when to draw. Text from outside always goes through esc(). */
const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
const { clamp } = SX;
const MODE = document.body.dataset.mode, SIDE = MODE === 'side';
const worker = (m) => chrome.runtime.sendMessage(m).catch(() => null);

/* ---------- state ---------- */
/** D: what the deck says. V: what only this view knows. P: preferences. */
let D = null, P = { ...SX.PREFS }, peaks = null, heardCount = 0, topPeak = 1, LY = [], ROWS = [], CH = [], EL = true;
const V = { learn: null, midi: null, conn: 'wait', tab: null, view: 'practise', hist: false, menu: null, cover: null, toast: null, edit: false, timing: false, follow: true, hq: '', lq: '', busy: false, found: null, queue: [], hs: null, fs: null, fq: '', fr: null, ferr: null, htab: 'recent', openList: null, rows: null, lists: null, listSongs: null, sure: false };

/** Setting a time for each line by hand. Off for now: the lyrics stay still. */
const TIMING = false;

const t = (el, en) => (EL ? el : en);
const NAME = () => 'RebetikoSyntaxExtension';
const MOD = /Mac/.test(navigator.platform) ? '⌥' : 'Alt';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mmss = (s) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
const dec = (s) => (EL ? String(s).replace('.', ',') : String(s));
const mt = (s) => { const d = Math.floor(Math.max(0, s) * 10 + 1e-6); return mmss(d / 10) + dec('.' + (d % 10)); };
const signed = (n) => (n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0');
const thumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const MARK = '<svg class="mark" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="13" fill="var(--ink)"/><path d="M13 5.5A7.5 7.5 0 1 1 5.5 13" fill="none" stroke="var(--mark)" stroke-width="2.5" stroke-linecap="round"/><circle cx="13" cy="13" r="2.5" fill="var(--bg)"/></svg>';

const pr = () => D.practice, dur = () => D.video?.duration || 0;
const isAd = () => D.ad, isLive = () => D.video?.kind === 'live', isShort = () => D.video?.kind === 'short';
const busy = () => ['in-use', 'protected', 'failed'].includes(D.engine.problem);
const waiting = () => D.engine.problem === 'needs-click';
const noVideo = () => V.conn !== 'ok' || !D?.video;
const off = () => !D.ready || isAd();
const L = () => { const p = pr(); return p.loopA == null || p.loopB == null ? null : { a: p.loopA, b: p.loopB, on: p.loopEnabled }; };
const loopOn = () => (L()?.on ? L() : null);
/** semitones you hear: chords follow this, never a value that is still waiting */
const semis = () => SX.heardSemis(pr(), { original: D.original, soundOn: !D.engine.problem });
const now = () => {
  const x = D.transport, l = loopOn(); let s = x.t + (x.playing ? ((Date.now() - x.at) / 1000) * x.rate : 0);
  if (l && x.playing && x.t <= l.b) s = Math.min(s, l.b);
  return dur() ? Math.min(s, dur()) : s;
};
const secAt = (x) => SX.markAt(D.marks, x), markEnd = (i) => SX.markEnd(D.marks, i, dur());
const inLoop = (i) => SX.inLoop(D.marks, i, dur(), loopOn());
/* the three values as the tiles show them: lowest, highest, as recorded */
const RNG = { key: [-11, 11, 0], speed: [25, 200, 100], tune: [415, 465, 440] };
const fitKey = () => { const r = SX.keyRange(P, pr().transpose); RNG.key = [-r, r, 0]; return r; };
const val = (k) => (k === 'key' ? (pr().tapeSpeed ? 12 * Math.log2(pr().speed) : pr().transpose) : k === 'speed' ? Math.round(pr().speed * 100) : Math.round(SX.centsToHz(pr().pitchCents)));
const toPatch = (k, v) => (k === 'key' ? { transpose: v } : k === 'speed' ? { speed: v / 100 } : { pitchCents: SX.hzToCents(v) });

/* ---------- header, song, notes ---------- */
const ib = (a, ic, label, { v = '', cls = '', size = 20, dis = false, extra = '' } = {}) => `<button class="iconbtn ${cls}" data-a="${a}" data-v="${v}" aria-label="${label}" title="${label}" ${dis ? 'disabled' : ''} ${extra}>${icon(ic, size)}</button>`;
function header() {
  const SM = t('Μικρό παράθυρο', 'Compact window'), SD = t('Πλαϊνή στήλη', 'Side panel'), bare = noVideo() || !P.started;
  const size = `<div class="seg" role="group" aria-label="${t('Μέγεθος', 'Size')}"><button data-a="size" data-v="compact" aria-pressed="${!SIDE}" aria-label="${SM}" title="${SM}">${icon('picture-in-picture-2', 18)}</button><button data-a="size" data-v="side" aria-pressed="${SIDE}" aria-label="${SD}" title="${SD}">${icon('panel-right', 18)}</button></div>`;
  const hist = bare || !SIDE ? '' : ib('hist', 'history', t('Ουρά, ιστορικό και λίστες', 'Queue, history and lists'), { extra: `aria-pressed="${V.hist}"`, cls: V.hist ? 'fill' : '' });
  const power = bare || isShort() ? '' : ib('power', 'power', D.original ? t('Επιστροφή στις ρυθμίσεις σου', 'Back to your settings') : t('Άκου το αρχικό', 'Hear the original'), { extra: `aria-pressed="${!D.original}"`, dis: off() });
  return `<div class="hd">${SIDE ? size + '<span class="sp"></span>' : `<span class="nm">${MARK}${NAME()}</span><span class="sp"></span>` + size}${hist}${power}${ib('menu', 'ellipsis-vertical', t('Περισσότερα', 'More'), { v: 'more', extra: `aria-expanded="${V.menu === 'more'}"` })}</div>`;
}
const songSub = (s) => [s.performer || s.composer, s.year].filter(Boolean).map(esc).join(' · ');
const sampleTag = (s) => (s?.sample ? `<span class="tag">${t('Δείγμα', 'Sample')}</span>` : '');
function songRow() {
  const s = D.song, m = D.match;
  const st = D.original ? icon('power', 14) + t('Ακούς το αρχικό', 'Playing the original')
    : !m && D.ready && D.video.title ? icon('search', 14) + t('Ψάχνω το τραγούδι…', 'Looking for the song…')
    : s ? `<span class="clip1">${songSub(s)}</span><span class="sr">${t('Στη βάση', 'In the database')}</span>${sampleTag(s) || icon('check', 14)}`
    : m?.any ? t('Δεν είναι στη βάση', 'Not in the database') : `<span class="clip1">${esc(D.video.channel)}</span>`;
  const link = !s && m?.any ? `<button class="btn" data-a="cover" data-v="link">${icon('link', 16)}${m.songs.length ? t('Ποιο είναι;', 'Which one?') : t('Σύνδεση', 'Link')}</button>` : '';
  const keep = SIDE ? ib('saved', D.saved ? 'bookmark-check' : 'bookmark', D.saved ? t('Βγάλ’ το από τα αποθηκευμένα', 'Remove from saved') : t('Αποθήκευσέ το', 'Save it'), { extra: `aria-pressed="${D.saved}"`, dis: !D.ready }) : '';
  return `<div class="song"><div class="tt"><b class="clip1" title="${esc(D.video.title)}">${esc(s?.title || D.video.title) || '&nbsp;'}</b><span class="st">${st}</span></div>${link}${keep}</div>`;
}
const noteBox = (ic, head, text, btn = '') => `<div class="note" role="status">${icon(ic, 18)}<p><b>${head}</b>${text}</p>${btn}</div>`;
function note() {
  const again = ib('retry', 'refresh-cw', t('Φόρτωσε ξανά τη σελίδα', 'Reload the page'));
  if (isAd()) return noteBox('clock', t('Παίζει διαφήμιση', 'An ad is playing'), t('Δεν την πειράζουμε. Οι ρυθμίσεις σου επιστρέφουν με το τραγούδι.', 'We leave it alone. Your settings return with the song.'));
  if (D.engine.problem === 'in-use') return noteBox('puzzle', t('Άλλη επέκταση έχει τον ήχο', 'Another extension has the audio'), t('Ταχύτητα, επανάληψη και στίχοι δουλεύουν. Για τόνο και κούρδισμα, κλείσε την και φόρτωσε ξανά.', 'Speed, loops and lyrics work. For key and tuning, turn it off and reload.'), again);
  if (D.engine.problem === 'protected') return noteBox('lock', t('Προστατευμένο βίντεο', 'Protected video'), t('Ταχύτητα και επανάληψη δουλεύουν, τόνος και κούρδισμα όχι.', 'Speed and loops work, key and tuning don’t.'));
  if (D.engine.problem === 'failed') return noteBox('volume-x', t('Ο ήχος δεν άλλαξε', 'The sound could not be changed'), t('Το βίντεο παίζει κανονικά. Φόρτωσε ξανά τη σελίδα και δοκίμασε πάλι.', 'The video plays as normal. Reload the page and try again.'), again);
  return '';
}

/* ---------- practise ---------- */
function tiles(mini) {
  fitKey();
  const N = { key: t('Τόνος', 'Key'), speed: t('Ταχύτητα', 'Speed'), tune: t('Κούρδισμα', 'Tuning') };
  const W = { key: [t('Ημιτόνιο κάτω', 'Semitone down'), t('Ημιτόνιο πάνω', 'Semitone up')], speed: [t('Πιο αργά', 'Slower'), t('Πιο γρήγορα', 'Faster')], tune: [t('1 Hz κάτω', '1 Hz down'), t('1 Hz πάνω', '1 Hz up')] };
  const tile = (k) => `<div class="tile" data-tile="${k}" role="group" aria-label="${N[k]}"><span class="lab">${N[k]}</span><button class="val" data-a="reset1" data-v="${k}"></button><span class="sv"></span><input type="range" min="${RNG[k][0]}" max="${RNG[k][1]}" step="1" data-in="${k}" aria-label="${N[k]}"><div class="pm"><button data-a="step" data-v="${k},-1" aria-label="${W[k][0]}">${icon('minus', 18)}</button><button data-a="step" data-v="${k},1" aria-label="${W[k][1]}">${icon('plus', 18)}</button></div></div>`;
  return `<div class="con ${mini ? 'mini' : ''}">${Object.keys(RNG).map(tile).join('')}</div><p class="nc" id="nc" role="status" hidden>${icon('youtube', 18)}<span>${t('Κάνε ένα κλικ στο βίντεο για να ακουστεί η αλλαγή.', 'Click the video once to hear the change.')}</span></p>`;
}
function loopHead() {
  const l = L(), on = l?.on, dis = off() || isLive();
  const edit = SIDE && D.marks.length ? ib('edit', V.edit ? 'check' : 'pencil', V.edit ? t('Τέλος', 'Done') : t('Διόρθωση σημαδιών', 'Edit markers'), { size: 18 }) : '';
  return `<div class="lh"><h3>${t('Επανάληψη', 'Loop')}</h3><span class="sub num clip1">${on ? `${mmss(l.a)}–${mmss(l.b)}<span id="pass"></span>` : ''}</span>${edit}${ib('mark', 'plus', t('Σημάδι εδώ', 'Marker here') + ` (${MOD}+M)`, { dis })}${ib('loop', 'repeat', on ? t('Σταμάτα την επανάληψη', 'Stop looping') : t('Επανάλαβε εδώ', 'Loop here'), { cls: on ? 'on' : '', dis: dis || (!D.marks.length && !l), extra: `aria-pressed="${!!on}"` })}</div>`;
}
const para = (s) => `<div class="empty" style="padding-top:4px"><p>${s}</p></div>`;
function secs() {
  if (isLive()) return para(t('Σε ζωντανή μετάδοση αλλάζουν μόνο τόνος, κούρδισμα και ταχύτητα.', 'On a live stream only key, tuning and speed can change.'));
  if (!D.marks.length) return para(t('Βάλε ένα σημάδι εκεί που αλλάζει το τραγούδι ή πάτα <span style="white-space:nowrap">A–B</span> στην αρχή και στο τέλος ενός σημείου.', 'Drop a marker where the song changes, or press A–B at the start and end of a passage.'));
  if (V.edit && SIDE) return `<div class="edl">${D.marks.map((m, i) => `<div><span class="n num">${i + 1}</span><input data-name="${i}" maxlength="60" value="${esc(m.label)}" aria-label="${t('Όνομα', 'Name')} ${i + 1}"><time class="num">${mt(m.t)}</time>${ib('mhere', 'map-pin', t('Μεταφορά εκεί που παίζει', 'Move to the playhead'), { v: i, size: 18 })}${ib('mdel', 'trash-2', t('Διαγραφή', 'Delete'), { v: i, size: 18 })}</div>`).join('')}</div>`;
  return `<div class="secs">${D.marks.map((m, i) => `<button class="sec ${inLoop(i) ? 'on' : ''}" data-a="sec" data-v="${i}" aria-pressed="${inLoop(i)}" ${off() ? 'disabled' : ''} title="${t('Επανάληψη. Shift+κλικ για περισσότερα μαζί', 'Loop. Shift+click to add more')}"><span class="n num">${i + 1}</span><span class="nmm clip1">${esc(m.label)}</span><time>${mmss(m.t)}</time></button>`).join('')}</div>`;
}
const sw = (k, on, label, sub = '') => `<div class="line"><span class="g">${label}${sub ? `<span class="sub">${sub}</span>` : ''}</span><button class="switch" role="switch" data-a="tog" data-v="${k}" aria-checked="${on}" aria-label="${label}"></button></div>`;
const stp = (k, v) => `<div class="stepper">${ib('train', 'minus', t('Λιγότερο', 'Less'), { v: k + ',-1', size: 16 })}<span class="val num" style="line-height:36px">${v}</span>${ib('train', 'plus', t('Περισσότερο', 'More'), { v: k + ',1', size: 16 })}</div>`;
/** The beat, tapped along: what the loop's ends and new markers land on. */
function beatRow() {
  const b = D.beat, dis = off() ? 'disabled' : '';
  const sub = b ? dec(b.bpm.toFixed(1)) + ' bpm · ' + (P.snap ? t('τα σημεία πέφτουν πάνω στον χτύπο', 'points land on the beat') : t('το κούμπωμα είναι κλειστό', 'snapping is off')) : t('Χτύπα μαζί με τη μουσική, 4 φορές ή περισσότερες', 'Tap along with the music, 4 times or more');
  return `<div class="line"><span class="g">${t('Ρυθμός', 'Beat')}<span class="sub" id="beat">${sub}</span></span>${b ? ib('nobeat', 'x', t('Ξέχνα τον ρυθμό', 'Forget the beat'), { size: 18 }) : ''}<button class="btn" data-a="tap" ${dis}>${t('Χτύπα', 'Tap')}</button></div>`;
}
function practise() {
  const l = L(), T = pr().trainer, nx = l?.on ? D.marks.findIndex((m) => Math.abs(m.t - l.b) < 0.06) : -1;
  const wave = `<div class="wave" id="wave"><canvas aria-hidden="true"></canvas><div class="z"><button data-a="zoom" data-v="-1" aria-label="${t('Σμίκρυνση', 'Zoom out')}">${icon('zoom-out', 16)}</button><button data-a="zoom" data-v="1" aria-label="${t('Μεγέθυνση', 'Zoom in')}">${icon('zoom-in', 16)}</button></div></div>`;
  if (V.edit || off() || isLive()) return wave + loopHead() + secs();
  if (!l) return wave + loopHead() + secs() + beatRow();
  const edge = (k) => `<div role="group" aria-label="${k === 'a' ? t('Αρχή', 'Start') : t('Τέλος', 'End')}"><b>${k.toUpperCase()}</b><button data-a="nudge" data-v="${k},-1" aria-label="${t('0,1″ πριν', '0.1 s earlier')}">${icon('minus', 16)}</button><button class="v" data-a="snap" data-v="${k}" title="${t('Στο κοντινότερο σημάδι ή χτύπο', 'Snap to the nearest marker or beat')}">${mt(l[k])}</button><button data-a="nudge" data-v="${k},1" aria-label="${t('0,1″ μετά', '0.1 s later')}">${icon('plus', 16)}</button></div>`;
  const row = (label, s) => `<div class="line" style="padding-top:0"><span class="g sub">${label}</span>${s}</div>`;
  return wave + loopHead() + secs() + `<div class="ab">${edge('a')}${edge('b')}</div>`
    + (nx > 0 ? `<div style="padding:0 16px 8px"><button class="btn" data-a="addnext" data-v="${nx}">${icon('plus', 16)}${t('Μαζί και', 'Add')} ${esc(D.marks[nx].label)}</button></div>` : '')
    + sw('ramp', T.enabled, t('Ανέβαινε σιγά σιγά', 'Speed up gradually'), T.enabled ? '' : t('Λίγο πιο γρήγορα σε κάθε γύρο', 'A little faster on every pass'))
    + (T.enabled ? row(t('Σε κάθε γύρο', 'Each pass'), stp('step', '+' + Math.round(T.step * 100) + '%')) + row(t('Μέχρι', 'Up to'), stp('target', Math.round(T.target * 100) + '%')) : '')
    + sw('count', pr().countIn, t('Μέτρημα πριν από κάθε γύρο', 'Count-in before each pass')) + beatRow();
}

/* ---------- lyrics ---------- */
/** Words with their chords. A chord sits on the word it starts in, so it can't drift when the row wraps. */
function lineHtml(l) {
  let out = '', from = 0; const text = l.text, chords = [...l.chords].sort((a, b) => a.p - b.p);
  const chord = (c) => `<span class="ch" data-ch="${esc(c.n)}" ${c.t != null ? `data-ct="${c.t}"` : ''}></span>`;
  const room = (cs) => (cs.reduce((n, c) => n + c.n.length + 0.8, 0) * 0.56).toFixed(1);
  const words = [...text.matchAll(/\S+/g)];
  words.forEach((m, n) => {
    const end = m.index + m[0].length, mine = []; while (chords.length && chords[0].p < end) mine.push(chords.shift());
    out += esc(text.slice(from, m.index)); from = end;
    if (!mine.length) { out += esc(m[0]); return; }
    let w = '', at = 0; for (const c of mine) { const k = Math.max(at, c.p - m.index); w += esc(m[0].slice(at, k)) + chord(c); at = k; }
    // the word widens for its chord only when another chord follows at once
    const next = words[n + 1], tight = chords.length && (!next || chords[0].p < next.index + next[0].length);
    out += `<span class="w"${tight ? ` style="min-width:${room(mine)}em"` : ''}>${w}${esc(m[0].slice(at))}</span>`;
  });
  return out + chords.map((c) => ` <span class="w" style="min-width:${room([c])}em">&nbsp;${chord(c)}</span>`).join('');
}
function noLyrics() {
  if (D.match?.down) return `<div class="empty"><h3>${t('Ο κατάλογος δεν απάντησε', 'The catalogue did not answer')}</h3><p>${t('Έλεγξε τη σύνδεσή σου. Όλα τα άλλα δουλεύουν κανονικά.', 'Check your connection. Everything else works as usual.')}</p><button class="btn" data-a="again">${icon('refresh-cw', 18)}${t('Ξανά', 'Try again')}</button></div>`;
  if (D.song) return `<div class="empty"><p>${t('Το τραγούδι είναι στη βάση, αλλά χωρίς στίχους.', 'The song is in the database, but without lyrics.')}</p><button class="btn primary" data-a="finder">${icon('search', 18)}${t('Βρες στίχους', 'Find lyrics')}</button></div>`;
  if (D.match?.any) return `<div class="empty"><h3>${t('Δεν βρήκαμε στίχους για αυτό το βίντεο', 'No lyrics found for this video')}</h3><p>${t('Αν το τραγούδι υπάρχει στη βάση με άλλο όνομα, σύνδεσέ το μία φορά και θα το θυμόμαστε. Όλα τα άλλα δουλεύουν και χωρίς στίχους.', 'If the song is in the database under another name, link it once and we will remember. Everything else works without lyrics.')}</p><button class="btn primary" data-a="cover" data-v="link">${icon('link', 18)}${t('Βρες το τραγούδι', 'Find the song')}</button></div>`;
  return `<div class="empty"><h3>${t('Δεν έχεις φέρει τραγούδια ακόμα', 'No songs here yet')}</h3><p>${t('Φέρε ένα αρχείο με τα τραγούδια σου ή δες πρώτα πώς δουλεύει με ένα δείγμα.', 'Import a file with your songs, or see how it works with a sample first.')}</p>${SIDE ? `<button class="btn primary" data-a="import">${icon('upload', 18)}${t('Φέρε αρχείο', 'Import a file')}</button>` : ''}<button class="btn" data-a="cover" data-v="sources">${icon('list-music', 18)}${t('Άνοιξε τον κατάλογο', 'Turn on the catalogue')}</button><button class="btn" data-a="sample">${t('Δοκίμασε με δείγμα', 'Try a sample')}</button></div>`;
}
/** Where chosen words came from, and a way to choose again. */
function foundNote() {
  const f = D.song?.found; if (!f) return ''; const name = esc(f.label || t('αναζήτηση', 'search'));
  return `<div class="from sub"><span>${t('Στίχοι από', 'Lyrics from')} ${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noreferrer">${name}</a>` : name}</span><button class="btn" data-a="finder">${t('Άλλοι στίχοι', 'Other lyrics')}</button></div>`;
}
function lyrics() {
  const title = SIDE ? '' : `<h3>${t('Στίχοι', 'Lyrics')}</h3>`;
  if (!LY.length) return (title && `<div class="lyt">${title}</div>`) + noLyrics();
  const l = loopOn(), has = (x) => !!l && x?.a != null && x.a >= l.a - 0.1 && x.b <= l.b + 0.1, byRow = new Map(LY.map((x) => [x.row, x])), anyTime = LY.some((x) => x.a != null);
  let h = '';
  ROWS.forEach((r, i) => {
    if (r.gap) { h += '<div style="height:12px"></div>'; return; }
    if (r.head) { h += `<h3>${esc(r.head)}</h3>`; return; }
    const x = byRow.get(i), k = x.i, on = has(x), before = has(LY[k - 1]), nxt = !V.timing && !on && x.a != null && before; let side = '';
    if (V.timing) side = x.a == null ? '' : `<span class="t num">${mt(x.a)}</span>` + ib('untime', 'x', t('Σβήσε τον χρόνο', 'Clear the time'), { v: k, size: 16 });
    else if (nxt) side = ib('lnadd', 'plus', t('Μαζί και αυτός ο στίχος', 'Add this line to the loop'), { v: k, size: 18 });
    else if (x.a != null) side = ib('lnloop', 'repeat', on && l.b - l.a < 13 ? t('Σταμάτα την επανάληψη', 'Stop looping') : t('Επανάλαβε τον στίχο', 'Loop this line'), { v: k, size: 18, extra: `aria-pressed="${on}"` });
    h += `<div class="ln ${x.a == null && !V.timing ? 'still' : ''} ${on ? 'lp' : ''} ${on && !before ? 'lp1' : ''} ${on && !has(LY[k + 1]) ? 'lpz' : ''} ${nxt ? 'nxt' : ''}" data-ln="${k}"><button class="tx" data-a="${V.timing ? 'time' : 'line'}" data-v="${k}">${lineHtml(x)}</button>${side}</div>`;
  });
  const chip = (k, on, label, dis) => `<button class="chip" data-a="tog" data-v="${k}" aria-pressed="${on}" ${dis ? 'disabled' : ''}>${label}</button>`;
  const hint = V.timing ? t('Παίξε το τραγούδι και πάτα κάθε στίχο τη στιγμή που αρχίζει.', 'Play the song and tap each line as it begins.') : anyTime || !TIMING ? '' : t('Πάτα «Χρόνοι» για να ακολουθούν οι στίχοι τη μουσική.', 'Press Timing to make the lyrics follow the music.');
  return `<div class="lyt">${title}${LY.some((x) => x.chords.length) ? chip('chords', P.chords, t('Συγχορδίες', 'Chords')) : ''}${TIMING ? chip('timing', V.timing, t('Χρόνοι', 'Timing'), off() || isLive()) : ''}<span class="sp"></span>${ib('ls', 'minus', t('Μικρότερα γράμματα', 'Smaller text'), { v: -1, size: 16, dis: P.lyricSize <= SX.LYRIC_SIZES[0] })}${icon('type', 18)}${ib('ls', 'plus', t('Μεγαλύτερα γράμματα', 'Larger text'), { v: 1, size: 16, dis: P.lyricSize >= SX.LYRIC_SIZES.at(-1) })}</div>${hint ? `<p class="sub" style="padding:4px 16px">${hint}</p>` : ''}<div class="ly ${P.chords ? '' : 'nochords'}" style="--ls:${P.lyricSize}px">${h}${foundNote()}</div><div class="tonow" id="tonow" hidden><button class="btn primary" data-a="follow">${t('Πήγαινε εκεί που παίζει', 'Back to now')}</button></div>`;
}

/* ---------- sound ---------- */
const EQP = () => [[t('Ίσιο', 'Flat'), [0, 0, 0]], [t('Μπουζούκι', 'Lead'), [-6, 2, 5]], [t('Φωνή', 'Voice'), [-4, 5, 0]], [t('Μπάσα', 'Bass'), [6, -2, -6]]];
const rg = (k, min, max, v, label, d = '') => `<input type="range" min="${min}" max="${max}" value="${v}" data-in="${k}" style="--p:${((v - min) / (max - min)) * 100}%" aria-label="${label}" ${d}>`;
function sound() {
  const p = pr(), x = D.original || off(), d = busy() || x ? 'disabled' : '', eq = [p.eq.low, p.eq.mid, p.eq.high], vocal = Math.round(p.reducer * 100), vol = D.muted ? 0 : Math.round(D.volume * 100);
  const VO = t('Χαμήλωσε τη φωνή', 'Turn the voice down'), F = t('Χροιά', 'Formant'), PI = t('Σαν πικάπ', 'Like a turntable'), O = t('Ένταση', 'Volume');
  const head = (label, k, text, on) => `<div class="r1"><b>${label}</b><output class="${on ? 'chg' : ''}" data-o="${k}">${text}</output></div>`;
  return `<div class="snd"><div class="grp">${head(VO, 'vocal', vocal + '%', vocal)}${rg('vocal', 0, 100, vocal, VO, d)}<p class="sub">${D.mono ? t('Η ηχογράφηση είναι μονοφωνική, οπότε χαμηλώνουν όλα μαζί, όχι μόνο η φωνή.', 'This recording is mono, so everything drops, not only the voice.') : t('Χαμηλώνει ό,τι ακούγεται στη μέση, συνήθως η φωνή.', 'Lowers whatever sits in the middle, usually the voice.')}</p></div>
  <div class="grp"><div class="r1"><b>${t('Μπάσα και πρίμα', 'Equaliser')}</b></div><div class="chips">${EQP().map(([n, v], i) => `<button class="chip" data-a="eqp" data-v="${i}" aria-pressed="${v.join() === eq.join()}" ${d}>${n}</button>`).join('')}</div><div class="eq">${[t('Μπάσα', 'Low'), t('Μεσαία', 'Mid'), t('Πρίμα', 'High')].map((n, i) => `<span class="sub">${n}</span>${rg('eq' + i, -12, 12, eq[i], n, d)}<output class="${eq[i] ? 'chg' : ''}" data-o="eq${i}">${signed(eq[i])} dB</output>`).join('')}</div></div>
  <div class="grp">${head(F, 'formant', signed(p.formant), p.formant)}${rg('formant', -12, 12, p.formant, F, d)}<p class="sub">${t('Κάνει τη φωνή πιο βαριά ή πιο λεπτή χωρίς να αλλάζει ο τόνος.', 'Makes the voice darker or lighter without changing the key.')}</p></div>
  <div class="grp" style="padding-block:4px"><div class="line" style="padding-inline:0"><span class="g"><b style="font-weight:600">${PI}</b><span class="sub">${t('Όσο πιο αργά, τόσο πιο χαμηλά', 'Slower also means lower')}</span></span><button class="switch" role="switch" data-a="tog" data-v="tape" aria-checked="${p.tapeSpeed}" aria-label="${PI}" ${x ? 'disabled' : ''}></button></div></div>
  <div class="grp">${head(O, 'vol', vol + '%', false)}${rg('vol', 0, 100, vol, O)}</div></div>`;
}

/* ---------- history and lists ---------- */
function leftAt(r) {
  const p = r.practice, a = []; if (!p) return '';
  if (p.transpose) a.push((r.song?.key ? SX.transpose(r.song.key, p.transpose) + ' ' : '') + signed(p.transpose));
  if (p.speed !== 1) a.push(Math.round(p.speed * 100) + '%');
  if (p.pitchCents) a.push(Math.round(SX.centsToHz(p.pitchCents)) + ' Hz');
  if (p.loopEnabled && p.loopA != null) { const m = r.marks.find((m) => Math.abs(m.t - p.loopA) < 0.1); a.push(m ? esc(m.label) : mmss(p.loopA) + '–' + mmss(p.loopB)); }
  return a.join(' · ') || t('Όπως ο δίσκος', 'As recorded');
}
const known = new Map();   // what a row says about a video, for when it goes to the queue
const inQueue = (id) => V.queue.some((x) => x.videoId === id);
function vrow(r, side) {
  const { videoId } = r; if (!videoId) return row(r); known.set(videoId, r); const on = inQueue(videoId);
  return `<div class="hw">${row(r)}${side ?? (r.gone ? ib('forget1', 'x', t('Σβήσ’ το από το ιστορικό', 'Remove from history'), { v: videoId, size: 18 }) : '') + ib('q', on ? 'list-check' : 'list-plus', on ? t('Βγάλ’ το από την ουρά', 'Remove from the queue') : t('Στην ουρά', 'Add to the queue'), { v: videoId, size: 18, extra: `aria-pressed="${on}"` })}</div>`;
}
/** `sub` is plain text here; `left` is ready HTML. */
const row = ({ videoId, title, sub, left, duration }) => `<button class="hr ${videoId ? '' : 'off'}" data-a="open" data-v="${videoId ?? ''}" ${videoId ? '' : 'disabled'}><span class="thumb">${videoId ? `<img loading="lazy" alt="" src="${thumb(videoId)}">` : ''}${duration ? `<span class="dur num">${mmss(duration)}</span>` : ''}</span><span class="g"><b class="clip2">${esc(title)}</b><span class="sub clip1" style="display:block">${esc(sub)}</span>${left ? `<span class="left clip1" style="display:block">${left}</span>` : ''}</span></button>`;
const hrow = (r, gone = false) => vrow({ ...r, gone, title: r.song?.title || r.title || 'YouTube', sub: r.song?.performer || r.song?.composer || r.channel, left: !noVideo() && r.videoId === D.video.id ? t('Παίζει τώρα', 'Playing now') : leftAt(r) });
function dayName(key) {
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (key === SX.dayKey(Date.now())) return t('Σήμερα', 'Today');
  if (key === SX.dayKey(y.getTime())) return t('Χθες', 'Yesterday');
  return new Date(key + 'T12:00').toLocaleDateString(EL ? 'el' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}
const songItem = (s) => ({ videoId: s.videoId, title: s.title, sub: [s.performer || s.composer, s.year].filter(Boolean).join(' · ') });
const srow = (s) => vrow(songItem(s));
function queueView() {
  if (!V.queue.length) return nothing(t('Τίποτα στην ουρά. Πρόσθεσε τραγούδια από τα πρόσφατα, τις λίστες ή την αναζήτηση, και θα παίζουν το ένα μετά το άλλο.', 'Nothing in the queue. Add songs from Recent, Lists or the search, and they play one after the other.'));
  return V.queue.map((x, i) => `<div draggable="true" data-qi="${i}">${vrow(x, ib('q', 'x', t('Βγάλ’ το από την ουρά', 'Remove from the queue'), { v: x.videoId, size: 18 }))}</div>`).join('') + `<p class="sub" style="padding:12px 16px 0">${t(`Το πρώτο παίζει μόλις τελειώσει το τραγούδι, ή με ${MOD}+N. Σύρε για να αλλάξεις τη σειρά.`, `The first one plays when the song ends, or with ${MOD}+N. Drag to reorder.`)}</p><div style="padding:12px 16px"><button class="btn" data-a="qclear">${t('Άδειασε την ουρά', 'Empty the queue')}</button></div>`;
}
/** The videos of the list that is open, for the queue. */
const listItems = () => (V.openList === '' ? (V.rows ?? []).filter((r) => r.saved).map((r) => ({ videoId: r.videoId, title: r.song?.title || r.title, sub: r.song?.performer || r.song?.composer || r.channel, duration: r.duration })) : (V.listSongs?.songs ?? []).filter((s) => s.videoId).map(songItem));
const nothing = (s) => `<div class="empty"><p>${s}</p></div>`;
function listsView(rows) {
  const saved = rows.filter((r) => r.saved), own = { id: '', name: t('Αποθηκευμένα', 'Saved'), n: saved.length };
  if (V.openList == null) return [own, ...(V.lists ?? [])].map((l) => `<button class="hr" data-a="olist" data-v="${esc(l.id)}"><span class="cv">${icon(l.id ? 'list-music' : 'bookmark')}</span><span class="g"><b>${esc(l.name)}</b><span class="sub num" style="display:block">${l.n} ${l.n === 1 ? t('τραγούδι', 'song') : t('τραγούδια', 'songs')}</span></span>${icon('chevron-right', 18)}</button>`).join('');
  const X = V.openList === '' ? own : V.listSongs; if (!X) return '';
  const body = X === own ? saved.map((r) => hrow(r)).join('') || nothing(t('Πάτα τον σελιδοδείκτη δίπλα στον τίτλο για να κρατήσεις ένα τραγούδι.', 'Press the bookmark beside a title to keep a song.')) : X.songs.map(srow).join('');
  return `<div class="lh" style="padding-left:4px">${ib('olist', 'arrow-left', t('Πίσω στις λίστες', 'Back to lists'), { v: '<' })}<h3 class="clip1" style="padding:0;flex:1">${esc(X.name)}</h3>${listItems().length ? `<button class="btn" data-a="qall">${icon('list-plus', 16)}${t('Όλα στην ουρά', 'Queue all')}</button>` : ''}</div>` + body;
}
function histList() {
  const rows = V.rows; if (!rows) return '';
  if (V.hq.trim()) {
    const w = SX.fold(V.hq).split(' '), r = rows.filter((x) => { const h = SX.fold([x.title, x.channel, x.song?.title, x.song?.performer, x.song?.composer].join(' ')); return w.every((q) => h.includes(q)); });
    const have = new Set(r.map((x) => x.videoId)), hs = V.hs?.q === V.hq.trim() ? V.hs : null, more = (hs?.songs ?? []).filter((s) => s.videoId && !have.has(s.videoId));
    const end = !hs ? (V.hq.trim().length > 1 ? `<p class="sub" style="padding:8px 16px">${t('Ψάχνω στον κατάλογο…', 'Looking in the catalogue…')}</p>` : '') : hs.down ? `<p class="sub" style="padding:8px 16px">${t('Ο κατάλογος δεν απάντησε.', 'The catalogue did not answer.')}</p>` : '';
    return (r.length ? `<h3>${t('Στο ιστορικό σου', 'In your history')}</h3>${r.map((x) => hrow(x, true)).join('')}` : '') + (more.length ? `<h3>${t('Στον κατάλογο', 'In the catalogue')}</h3>${more.map(srow).join('')}` : '') + end || nothing(t('Δεν βρέθηκε κάτι.', 'Nothing found.'));
  }
  if (V.htab === 'next') return queueView();
  if (V.htab === 'lists') return listsView(rows);
  if (!rows.length) return nothing(t('Εδώ θα βρίσκεις ό,τι παίζεις και μελετάς, όπως το άφησες. Μπαίνουν τα τραγούδια του καταλόγου που ακούς με το παράθυρο ανοιχτό και κάθε βίντεο που αλλάζεις.', 'What you play and practise shows up here, just as you left it: catalogue songs you play with this window open, and any video you change.'));
  return SX.byDay(rows).map((g) => `<h3>${dayName(g.day)}</h3>${g.rows.map((r) => hrow(r, true)).join('')}`).join('') + `<div style="padding:16px"><button class="btn" data-a="forget">${icon('trash-2', 16)}${V.sure ? t('Σίγουρα; Πάτα ξανά', 'Sure? Press again') : t('Σβήσε το ιστορικό', 'Clear history')}</button></div>`;
}
const historyView = () => `<div class="hi"><div class="top"><label class="field">${icon('search', 18)}<span class="sr">${t('Αναζήτηση', 'Search')}</span><input id="hq" type="search" value="${esc(V.hq)}" placeholder="${t('Τραγούδι ή τραγουδιστής', 'Song or singer')}"></label><div class="chips" ${V.hq ? 'hidden' : ''}><button class="chip" data-a="htab" data-v="next" aria-pressed="${V.htab === 'next'}">${t('Επόμενα', 'Up next')}${V.queue.length ? ` <span class="num">${V.queue.length}</span>` : ''}</button><button class="chip" data-a="htab" data-v="recent" aria-pressed="${V.htab === 'recent'}">${t('Πρόσφατα', 'Recent')}</button><button class="chip" data-a="htab" data-v="lists" aria-pressed="${V.htab === 'lists'}">${t('Λίστες', 'Lists')}</button></div></div><div id="hl">${histList()}</div></div>`;

/* ---------- dock: the only timeline, the only transport ---------- */
function dock() {
  const T = dur() || 1, l = L(), p = (x) => (clamp(x, 0, T) / T) * 100, ms = D.marks.length ? D.marks : [{ t: 0 }], dis = off() || isLive() ? 'disabled' : '', cap = D.capA != null;
  const marks = D.marks.map((m, i) => `<button class="mk num ${inLoop(i) ? 'on' : ''}" style="left:${p(m.t)}%" data-a="goto" data-v="${m.t}" ${dis} tabindex="-1" aria-label="${t('Πήγαινε στο', 'Go to')} ${esc(m.label)}" title="${esc(m.label)}">${i + 1}</button>`).join('');
  const parts = ms.map((m, i) => { const e = ms[i + 1]?.t ?? T; return `<i class="sgm" data-s="${m.t},${e}" style="left:${p(m.t)}%;width:calc(${p(e) - p(m.t)}% - 2px)"></i>`; }).join('');
  const band = l ? `<i class="lp" style="left:${p(l.a)}%;width:${p(l.b) - p(l.a)}%;${l.on ? '' : 'opacity:.4'}"></i>` : '', grips = l?.on ? `<i class="hdl" data-h="a" style="left:${p(l.a)}%"></i><i class="hdl" data-h="b" style="left:${p(l.b)}%"></i>` : '';
  const abLabel = cap ? t('Τέλος επανάληψης εδώ', 'End the loop here') : l?.on ? t('Σταμάτα την επανάληψη', 'Stop looping') : t('Αρχή επανάληψης εδώ', 'Start a loop here');
  return `<div class="dock"><div class="tl">${marks}<div class="bar" data-seek="tl" role="slider" tabindex="${dis ? -1 : 0}" aria-label="${t('Θέση στο τραγούδι', 'Position')}" aria-valuemin="0" aria-valuemax="${Math.round(T)}">${parts}${band}<i class="ph"></i>${grips}</div></div>
  <div class="tp"><div class="tm"><span id="tm"></span><small>${isLive() ? t('Ζωντανά', 'Live') : dur() ? mmss(dur()) : '–'}</small></div><div class="c">${ib('start', 'skip-back', l?.on ? t('Στην αρχή της επανάληψης', 'Start of the loop') : t('Στην αρχή', 'To the start'), { dis })}${ib('by', 'rewind', t(`${P.seekStep}″ πίσω`, `Back ${P.seekStep} s`), { v: -P.seekStep, dis })}<button class="playbtn" data-a="play" id="pb" ${off() ? 'disabled' : ''}></button>${ib('by', 'fast-forward', t(`${P.seekStep}″ μπροστά`, `Forward ${P.seekStep} s`), { v: P.seekStep, dis })}</div><button class="btn num ${l?.on || cap ? 'on' : ''}" data-a="ab" ${dis} aria-label="${abLabel}" title="${cap ? t('Πάτα ξανά στο τέλος', 'Press again at the end') : 'A–B'}">${cap ? 'A–…' : 'A–B'}</button></div></div>`;
}

/* ---------- menu, covers, empty states ---------- */
const mi = (a, ic, label, { v = '', on } = {}) => `<button role="menuitem${on === undefined ? '' : 'checkbox'}" ${on === undefined ? '' : `aria-checked="${on}"`} data-a="${a}" data-v="${v}">${icon(ic, 18)}<span class="g">${label}</span>${on ? icon('check', 18) : ''}</button>`;
function menu() {
  if (V.menu !== 'more') return '';
  const v = !noVideo() && P.started && !isShort();
  return `<div class="menu pop" style="top:46px" role="menu">${v && D.song ? mi('cover', 'link', t('Δεν είναι αυτό το τραγούδι', 'Not this song'), { v: 'link' }) : ''}${v ? mi('toSite', 'plus', t('Βάλ’ το στο RebetikoSyntax', 'Add to RebetikoSyntax')) : ''}${v ? mi('resetall', 'rotate-ccw', t('Όλα όπως στον δίσκο', 'Reset everything')) + '<hr>' : ''}${mi('cover', 'sliders-horizontal', t('Ρυθμίσεις', 'Settings'), { v: 'settings' })}${SIDE ? mi('import', 'upload', t('Φέρε τραγούδια από αρχείο', 'Import songs from a file')) : ''}${mi('cover', 'search', t('Πηγές', 'Sources'), { v: 'sources' })}${mi('cover', 'keyboard', t('Συντομεύσεις', 'Shortcuts'), { v: 'keys' })}${mi('lang', 'type', t('English', 'Ελληνικά'))}</div>`;
}
const linkRows = () => {
  const r = V.found?.songs ?? [];
  if (!r.length) return !V.found ? '' : nothing(V.found.down ? t('Ο κατάλογος δεν απάντησε.', 'The catalogue did not answer.') : V.lq.trim() ? t('Δεν υπάρχει στη βάση.', 'Not in the database.') : t('Γράψε τίτλο ή τραγουδιστή.', 'Type a title or a singer.'));
  return r.map((s) => `<button class="hr" data-a="link" data-v="${esc(s.id)}"><span class="g"><b class="clip1" style="display:block">${esc(s.title)}</b><span class="sub clip1" style="display:block">${songSub(s)}</span></span>${sampleTag(s)}</button>`).join('');
};
const finderError = () => ({ off: t('Η αναζήτηση στίχων είναι κλειστή.', 'The lyrics search is off.'), many: t('Πολλές αναζητήσεις. Δοκίμασε σε ένα λεπτό.', 'Too many searches. Try again in a minute.') })[V.ferr] ?? t('Ο ιστότοπος δεν απάντησε. Δοκίμασε ξανά.', 'The site did not answer. Try again.');
function finderRows() {
  if (V.busy) return `<p class="sub" style="padding:8px 16px">${t('Ψάχνω στα αρχεία στίχων…', 'Looking in the lyrics archives…')}</p>`;
  if (V.ferr) return `<div class="cat"><p class="err" role="alert">${finderError()}</p>${V.ferr === 'off' ? `<button class="btn" data-a="cover" data-v="sources">${t('Πηγές', 'Sources')}</button>` : ''}</div>`;
  if (!V.fr) return '';
  const part = V.fr.partial ? `<p class="sub" style="padding:8px 16px">${t('Κάποιο αρχείο δεν απάντησε. Ίσως υπάρχουν κι άλλοι στίχοι.', 'One archive did not answer, so there may be more.')}</p>` : '';
  if (!V.fr.list.length) return nothing(t('Δεν βρέθηκαν στίχοι. Δοκίμασε άλλον τίτλο.', 'No lyrics found. Try another title.')) + part;
  return V.fr.list.map((s, i) => `<button class="hr" data-a="pick" data-v="${i}"><span class="g"><b class="clip1" style="display:block">${esc(s.title ?? V.fq)}</b><span class="sub clip1" style="display:block">${[s.composer, s.year, s.label].filter(Boolean).map(esc).join(' · ')}</span><span class="sub clip1" style="display:block">${esc(s.lyrics.split('\n').filter((l) => l.trim()).slice(0, 2).join(' / '))}</span></span>${s.sure ? `<span class="tag">${t('Ταιριάζει', 'Good match')}</span>` : ''}</button>`).join('') + part;
}
const coverHead = (T) => `<header>${ib('cover', 'arrow-left', t('Πίσω', 'Back'))}<h3>${T}</h3></header>`;
function cover() {
  if (V.cover === 'keys') {
    const T = t('Συντομεύσεις', 'Shortcuts'), K = (k) => k.map((x) => `<kbd>${x}</kbd>`).join(''), out = t('Βγάλ’ το', 'Remove');
    const row = (c) => {
      const keys = SX.keysOf(P.keys, c.id).map((k) => `<button class="kb" data-a="unbind" data-v="${c.id},${k}" title="${out}" aria-label="${out}: ${esc(SX.keyName(k))}"><kbd>${esc(SX.keyName(k))}</kbd></button>`).join('');
      const midi = Object.entries(P.midi).filter(([, id]) => id === c.id).map(([k]) => `<button class="kb" data-a="unmidi" data-v="${k}" title="${out}" aria-label="${out}: ${SX.midiName(k)}"><kbd class="md">${SX.midiName(k)}</kbd></button>`).join('');
      const on = V.learn === c.id;
      return `<span>${t(c.el, c.en)}</span><span class="ks">${keys}${midi}${on ? `<button class="btn on" data-a="learn" data-v="">${t('Πάτα…', 'Press…')}</button>` : ib('learn', 'plus', t('Νέο πλήκτρο', 'New key') + ': ' + t(c.el, c.en), { v: c.id, size: 16 })}</span>`;
    };
    const own = Object.keys(P.keys).length || Object.keys(P.midi).length;
    return `<div class="cover" role="dialog" aria-label="${T}">${coverHead(T)}${sw('keysOn', P.keysOn, t('Ανοιχτές', 'On'), t(`Σε αυτό το παράθυρο δουλεύουν και μόνα τους. Στη σελίδα του YouTube, μαζί με το ${MOD}.`, `In this window they also work on their own. On the YouTube page, hold ${MOD}.`))}
    <p class="sub" style="padding:4px 16px 0">${t('Πάτα το + και μετά το πλήκτρο που θέλεις', 'Press + and then the key you want')}${P.midiOn && SIDE ? t(', ή κάτι στη συσκευή MIDI', ', or something on your MIDI device') : ''}. ${t('Πάτα ένα πλήκτρο της λίστας για να το βγάλεις.', 'Press a key in the list to remove it.')}</p>
    <div class="keys">${SX.COMMANDS.map(row).join('')}<h4>${t('Σταθερά', 'Fixed')}</h4><span>${t('Άνοιγμα, κλείσιμο', 'Open, close')}</span><span>${K([MOD, 'S'])}</span><span>${t('Αναπαραγωγή, παύση, μόνο εδώ', 'Play, pause, only here')}</span><span>${K([t('κενό', 'space')])}</span><span>${t(`${P.seekStep}″ πίσω, μπροστά, μόνο εδώ`, `Back, forward ${P.seekStep} s, only here`)}</span><span>${K(['←', '→'])}</span></div>
    ${own ? `<div style="padding:0 16px 16px"><button class="btn" data-a="keysback">${icon('rotate-ccw', 16)}${t('Τα αρχικά πλήκτρα', 'Original keys')}</button></div>` : ''}</div>`;
  }
  if (V.cover === 'settings') {
    const T = t('Ρυθμίσεις', 'Settings'), keep = !P.remember ? 'none' : P.same ? 'all' : 'each';
    const pick = (a, label, sub, now, list) => `<div class="opt" role="group" aria-label="${label}"><b>${label}</b><div class="chips">${list.map(([v, n]) => `<button class="chip" data-a="${a}" data-v="${v}" aria-pressed="${v === now}">${n}</button>`).join('')}</div>${sub ? `<p class="sub">${sub}</p>` : ''}</div>`;
    const keepSub = { each: t('Κάθε βίντεο κρατάει τον δικό του τόνο, ταχύτητα, σημάδια και επανάληψη.', 'Each video keeps its own key, speed, markers and loop.'), all: t('Τόνος, ταχύτητα και ήχος ίδια σε όλα τα βίντεο. Σημάδια και επανάληψη μένουν στο καθένα.', 'The same key, speed and sound on every video. Markers and loops stay with each one.'), none: t('Τίποτα δεν κρατιέται, και ό,τι είχε κρατηθεί περιμένει.', 'Nothing is kept, and what was kept before waits.') }[keep];
    const midi = !P.midiOn ? t('Πεντάλ, πλήκτρα ή κουμπιά για τις ίδιες εντολές', 'Pedals, keys or buttons for the same commands') : !SIDE ? t('Ακούει όσο είναι ανοιχτή η πλαϊνή στήλη', 'Listens while the side panel is open') : V.midi === null ? t('Ο Chrome δεν το επιτρέπει ακόμη', 'Chrome does not allow it yet') : V.midi.length ? esc(V.midi.join(', ')) : t('Δεν βρέθηκε συσκευή', 'No device found');
    return `<div class="cover" role="dialog" aria-label="${T}">${coverHead(T)}<div class="set">
    ${pick('keep', t('Θυμήσου τις αλλαγές', 'Remember changes'), keepSub, keep, [['each', t('Ανά βίντεο', 'Per video')], ['all', t('Ίδιες για όλα', 'Same for all')], ['none', t('Όχι', 'No')]])}
    ${sw('wide', P.wide, t('Τόνος έως ±36', 'Key up to ±36'), t('Τρεις οκτάβες αντί για 11 ημιτόνια', 'Three octaves instead of 11 semitones'))}
    ${sw('lowLatency', P.lowLatency, t('Μικρή καθυστέρηση', 'Low latency'), t('Ο ήχος λίγο πιο κοντά στην εικόνα. Περιμένει όταν αλλάζεις τη χροιά ή πας πάνω από μια οκτάβα κάτω.', 'Sound a little closer to the picture. It waits while the formant is changed, or the key is more than an octave down.'))}
    ${sw('snap', P.snap, t('Κούμπωμα στον ρυθμό', 'Snap to the beat'), t('Αφού χτυπήσεις τον ρυθμό στην Εξάσκηση. Με Alt σέρνεις ελεύθερα.', 'Once you have tapped the beat under Practise. Hold Alt to drag freely.'))}
    ${pick('seekStep', t('Βήμα μπροστά και πίσω', 'Forward and back step'), '', P.seekStep, SX.SEEK_STEPS.map((n) => [n, n + '″']))}
    ${pick('scrubMs', t('Άκουσμα ενώ σέρνεις', 'Listen while dragging'), t('Σε παύση, παίζει λίγο από εκεί που σταματάς.', 'While paused, plays a little from where you stop.'), P.scrubMs, SX.SCRUB_MS.map((n) => [n, n ? dec((n / 1000).toFixed(2).replace(/0$/, '')) + '″' : t('Όχι', 'Off')]))}
    ${sw('wheel', P.wheel, t('Ροδέλα του ποντικιού', 'Mouse wheel'), t('Πάνω σε τόνο, ταχύτητα ή κούρδισμα', 'Over key, speed or tuning'))}
    ${sw('pageButton', P.pageButton, t('Κουμπί στη σελίδα του YouTube', 'Button on the YouTube page'))}
    ${sw('midiOn', P.midiOn, 'MIDI', midi)}
    <div class="line"><span class="g">${t('Συντομεύσεις', 'Shortcuts')}</span><button class="btn" data-a="cover" data-v="keys">${icon('keyboard', 16)}${t('Άλλαξέ τες', 'Change them')}</button></div></div></div>`;
  }
  if (V.cover === 'sources') {
    const T = t('Πηγές', 'Sources'), one = (k, name, text) => `<div class="src"><div><b>${name}</b><button class="switch" role="switch" data-a="tog" data-v="${k}" aria-checked="${P[k]}" aria-label="${name}"></button></div><p class="sub">${text}</p></div>`;
    return `<div class="cover" role="dialog" aria-label="${T}">${coverHead(T)}<div class="cat">${one('catalog', t('Κατάλογος RebetikoSyntax', 'RebetikoSyntax catalogue'), t('Βρίσκει το τραγούδι και τους στίχους του. Όσο είναι ανοιχτό αυτό το παράθυρο, του στέλνεται ο κωδικός του βίντεο και, αν δεν βρεθεί, λέξεις από τον τίτλο, καθώς και ό,τι γράφεις στην αναζήτηση.', 'Finds the song and its lyrics. While this window is open it is sent the video’s id and, if that is not found, words from its title, and whatever you type in the search.'))}${one('finder', t('Αναζήτηση σε αρχεία στίχων', 'Lyrics archives search'), t('Μόνο όταν πατάς «Βρες στίχους», στέλνονται στον ιστότοπο του Rebetiko Syntax ο τίτλος, ο συνθέτης, ο τραγουδιστής και η χρονιά.', 'Only when you press “Find lyrics”, the title, composer, singer and year are sent to the Rebetiko Syntax website.'))}<p class="sub">${t('Οι τόνοι, οι ταχύτητες, το ιστορικό και η ουρά σου μένουν σε αυτό το Chrome.', 'Your keys, speeds, history and queue stay in this Chrome.')}</p></div></div>`;
  }
  if (V.cover === 'finder') {
    const T = t('Βρες στίχους', 'Find lyrics');
    return `<div class="cover" role="dialog" aria-label="${T}">${coverHead(T)}<div class="fq"><label class="field">${icon('search', 18)}<span class="sr">${t('Τίτλος', 'Title')}</span><input id="fq" type="search" maxlength="200" value="${esc(V.fq)}" placeholder="${t('Τίτλος', 'Title')}"></label><button class="btn" data-a="find" ${V.busy ? 'disabled' : ''}>${t('Ψάξε', 'Search')}</button></div><div id="fl" aria-live="polite">${finderRows()}</div></div>`;
  }
  if (V.cover === 'link') {
    const T = t('Ποιο τραγούδι είναι;', 'Which song is it?');
    const end = D?.song ? `<button class="btn" data-a="link" data-v="">${t('Κανένα από αυτά', 'None of these')}</button>` : `<button class="btn" data-a="cover">${t('Συνέχεια χωρίς στίχους', 'Carry on without lyrics')}</button>`;
    return `<div class="cover" role="dialog" aria-label="${T}">${coverHead(T)}<div style="padding:0 16px 8px"><label class="field">${icon('search', 18)}<span class="sr">${t('Αναζήτηση στη βάση', 'Search the database')}</span><input id="lq" type="search" value="${esc(V.lq)}" placeholder="${t('Τίτλος ή τραγουδιστής', 'Title or singer')}"></label></div><div id="ll">${linkRows()}</div><div style="padding:12px 16px">${end}</div></div>`;
  }
  return '';
}
const firstRun = () => {
  const point = (ic, a, b) => `<li>${icon(ic, 22)}<span><b>${a}</b><span class="sub">${b}</span></span></li>`;
  return `<div class="first"><h2>${t('Για το RebetikoSyntax και για το YouTube', 'For RebetikoSyntax and for YouTube')}</h2><ul>${point('list-music', t('Στο RebetikoSyntax', 'On RebetikoSyntax'), t('Τόνος, κούρδισμα και EQ δουλεύουν στα τραγούδια του site, μέσα στον player του. Δεν χρειάζεται να πατήσεις τίποτα εδώ.', 'Key, tuning and EQ work on the site’s songs, in its own player. There is nothing to press here.'))}${point('sliders-horizontal', t('Στο YouTube', 'On YouTube'), t('Άλλαξε τόνο, ταχύτητα και κούρδισμα σε όποιο βίντεο παίζει.', 'Change key, speed and tuning on any video.'))}${point('repeat', t('Ξανά και ξανά', 'Again and again'), t('Επανάλαβε ένα ρεφρέν ή έναν στίχο.', 'Loop a chorus or a single line.'))}${point('scroll-text', t('Με τους στίχους μπροστά σου', 'With the lyrics in front of you'), t('Από τον κατάλογο του RebetikoSyntax και από αρχεία στίχων.', 'From the RebetikoSyntax catalogue and lyrics archives.'))}</ul><button class="btn primary" data-a="begin">${noVideo() ? t('Ξεκίνα', 'Start') : t('Ξεκίνα με αυτό το τραγούδι', 'Start with this song')}</button><p class="sub">${t('Όσο είναι ανοιχτό, στέλνει στον κατάλογο του RebetikoSyntax τον κωδικό του βίντεο ή λέξεις από τον τίτλο, για να βρει το τραγούδι. Το κλείνεις από το μενού, στις Πηγές. Ό,τι μελετάς μένει στον υπολογιστή σου.', 'While it is open, it sends the video’s id or words from its title to the RebetikoSyntax catalogue, to find the song. You can switch that off in the menu, under Sources. What you practise stays on your computer.')}</p></div>`;
};
function noVid() {
  if (V.conn === 'wait') return '<div class="empty" style="min-height:120px"></div>';
  if (V.conn === 'reload') return `<div class="empty"><h3>${t('Φόρτωσε ξανά τη σελίδα', 'Reload the page')}</h3><p>${t('Αυτή η καρτέλα άνοιξε πριν από την επέκταση.', 'This tab was open before the extension.')}</p><button class="btn primary" data-a="reloadtab">${icon('refresh-cw', 18)}${t('Φόρτωσέ τη', 'Reload')}</button></div>`;
  const text = V.rows?.length ? t('Διάλεξε βίντεο στο YouTube ή συνέχισε από εκεί που έμεινες.', 'Pick a video on YouTube or carry on where you left off.') : t('Διάλεξε ένα βίντεο στο YouTube.', 'Pick a video on YouTube.');
  const head = `<div class="empty" style="padding:${SIDE ? 8 : 12}px 16px 4px;gap:4px"><h3>${t('Άνοιξε ένα τραγούδι', 'Open a song')}</h3><p>${text}</p><p class="sub">${t('Στο RebetikoSyntax τα ίδια εργαλεία είναι μέσα στον player του site.', 'On RebetikoSyntax the same tools are in the site’s own player.')}</p></div>`;
  return head + (SIDE ? `<div class="vb" data-k="nv${V.htab}${V.openList}">${historyView()}</div>` : `<div class="vb" style="padding-bottom:12px;min-height:0">${(V.rows ?? []).slice(0, 4).map((r) => hrow(r)).join('')}</div>`);
}
const shortNote = () => `<div class="empty"><h3>${t('Αυτό είναι Short', 'This is a Short')}</h3><p>${t('Άνοιξέ το ως κανονικό βίντεο για να το μελετήσεις.', 'Open it as a normal video to practise with it.')}</p><button class="btn primary" data-a="open" data-v="${D.video.id}">${t('Άνοιγμα ως βίντεο', 'Open as a video')}</button></div>`;
