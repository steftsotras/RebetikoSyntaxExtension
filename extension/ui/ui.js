'use strict';
/* The popup and the side panel: one surface, two sizes. A view of the deck in the YouTube tab:
   it sends commands and draws what comes back. Ported from the design prototype.
   parts.js (loaded before this) turns the state into HTML; this file connects, draws and acts. */

/* ---------- connection: the active YouTube tab of this window ---------- */
let port = null;
const send = (m) => { try { port?.postMessage(m); } catch { drop(); } };
async function follow() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url?.startsWith('https://www.youtube.com/')) { if (V.tab !== tab.id || !port) connect(tab.id); }
  else if (!port) { V.conn = 'none'; render(); }          // elsewhere: stay on the last video
}
function connect(id) {
  port?.disconnect(); V.tab = id; D = null; peaks = null; shape = '';   // the same state must still be drawn again
  const mine = (port = chrome.tabs.connect(id, { name: 'deck' }));
  mine.onMessage.addListener((m) => { if (mine === port) receive(m); });
  mine.onDisconnect.addListener(() => { const missing = !!chrome.runtime.lastError; if (mine === port) if (missing && !D) absent(id); else drop(); });
}
function drop() { port = null; D = null; V.conn = 'none'; render(); setTimeout(() => port || follow(), 600); }
/** Nobody answered: the page is still loading, or it was open before the extension. Keep trying either way. */
async function absent(id) {
  port = null; const tab = await chrome.tabs.get(id).catch(() => null), conn = !tab ? 'none' : tab.status === 'complete' ? 'reload' : 'wait';
  if (port) return; if (conn !== V.conn) { V.conn = conn; render(); }
  setTimeout(() => port || follow(), 1000);
}
function receive(m) {
  if (m.t === 'state') {
    const video = D?.video?.id; D = m.state; V.conn = 'ok';
    if (D.video?.id !== video) { peaks = null; heardCount = 0; topPeak = 1; V.edit = false; V.follow = true; V.timing = false; if (V.cover === 'finder') { V.cover = null; V.fs = null; } }
    gotState();
  } else if (!D) return;
  else if (m.t === 'tick') { D.transport = m.transport; draw(); }
  else if (m.t === 'peaks') gotPeaks(m);
  else if (m.t === 'event') {
    if (m.kind === 'mark-exists') toast(t('Υπάρχει ήδη σημάδι εδώ', 'There is already a marker here'));
    if (m.kind === 'tap-paused') toast(t('Χτύπα τον ρυθμό όσο παίζει', 'Tap the beat while it plays'));
    if (m.kind === 'tap') { const e = $('#beat'), n = 4 - m.n; if (e && n > 0) e.textContent = n === 1 ? t('Άλλη μία', 'One more') : t(`Άλλες ${n}`, `${n} more`); }
    if (m.kind === 'queue-empty') toast(t('Τίποτα στην ουρά', 'Nothing in the queue'));
    if (m.kind === 'marked') toast(t('Νέο σημάδι στο ', 'Marker added at ') + mmss(m.t), () => send({ t: 'marks', marks: m.before }));
    if (m.kind === 'reset') toast(t('Όλα όπως στον δίσκο', 'Back to the recording'), () => send({ t: 'patch', practice: m.before }));
  }
}
function gotPeaks(m) {
  if (m.all) { peaks = SX.unpackPeaks(m.all); heardCount = 0; topPeak = 1; for (const v of peaks) if (v) { heardCount++; if (v > topPeak) topPeak = v; } }
  else {
    peaks ??= SX.newPeaks(dur());
    for (let i = 0; i < m.put.length; i += 2) { const [k, v] = [m.put[i], m.put[i + 1]]; if (!peaks[k]) heardCount++; peaks[k] = v; if (v > topPeak) topPeak = v; }
  }
  drawWave();
}
/** Redraw only what changed: values in place, everything else by a render. */
let shape = '', songShape = '';
function gotState() {
  const p = pr(), s = JSON.stringify([D.video?.id, D.song?.id, D.song?.lyrics, D.lineTimes, D.marks.map((m) => m.t), dur()]);
  if (s !== songShape) {
    songShape = s; ROWS = D.song?.lyrics ? SX.parseLyrics(D.song.lyrics) : []; LY = SX.timeLines(ROWS, TIMING ? D.lineTimes : null, D.marks, dur());
    CH = LY.filter((l) => l.a != null).flatMap((l) => l.chords).sort((a, b) => a.t - b.t);
  }
  const next = JSON.stringify([D.video, D.marks, p.loopA, p.loopB, p.loopEnabled, p.trainer, p.countIn, p.tapeSpeed, p.eq, p.reducer, p.formant, D.lineTimes, D.saved, D.song?.id, D.song?.lyrics, D.song?.found?.url, D.match, D.original, D.ad, D.capA, D.mono, D.engine.problem, D.ready, D.beat, fitKey()]);
  if (next !== shape) { shape = next; render(); } else { syncTiles(); draw(true); }
}

/* ---------- render ---------- */
let dragging = null, later = false, lastLn = -9, lastSec = -9;
const typing = () => !!document.activeElement?.matches('.edl input');
function render() {
  if (dragging || typing()) { later = true; return; }      // never pull a control from under the hand
  later = false;
  const surf = $('.surf'), f = document.activeElement?.closest?.('.surf [data-a]'), fk = f && [f.dataset.a, f.dataset.v || ''], fi = document.activeElement?.id;
  const vb = $('.vb'), sc = vb?.scrollTop || 0, skey = vb?.dataset.k, cv = $('.cover'), cs = cv?.scrollTop, ck = cv?.ariaLabel;
  let b = header();
  if (!P.started && V.conn !== 'wait') b += firstRun();
  else if (noVideo()) b += noVid();
  else if (isShort()) b += shortNote();
  else if (SIDE && V.hist) b += `<div class="vb" data-k="h${V.htab}${V.openList}">${historyView()}</div>` + dock();
  else if (SIDE) {
    const T = [['practise', t('Εξάσκηση', 'Practise')], ['lyrics', t('Στίχοι', 'Lyrics')], ['sound', t('Ήχος', 'Sound')]];
    b += songRow() + note() + `<div class="vt" role="tablist">${T.map(([k, l]) => `<button role="tab" data-a="view" data-v="${k}" aria-selected="${V.view === k}">${l}</button>`).join('')}</div>`
      + tiles(V.view !== 'practise') + `<div class="vb" role="tabpanel" data-k="${V.view + D.video.id}">${{ practise, lyrics, sound }[V.view]()}</div>` + dock();
  } else b += songRow() + note() + tiles(false) + `<div class="vb words" data-k="c${D.video.id}">${lyrics()}</div>` + dock();
  b += (V.menu ? '<div class="scrim" data-a="menu"></div>' : '') + menu() + cover()
    + (V.toast ? `<div class="toast" role="status"><span>${esc(V.toast.m)}</span>${V.toast.undo ? `<button data-a="undo">${t('Αναίρεση', 'Undo')}</button>` : ''}</div>` : '');
  surf.innerHTML = b;
  const n = $('.vb'); if (n && skey === n.dataset.k) n.scrollTop = sc;
  const nv = $('.cover'); if (nv && ck === nv.ariaLabel) nv.scrollTop = cs;
  const again = fi ? document.getElementById(fi) : null;
  if (again && again.matches('input[type=search],textarea')) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
  else if (fk) $$('.surf [data-a]').find((e) => e.dataset.a === fk[0] && (e.dataset.v || '') === fk[1])?.focus({ preventScroll: true });
  syncTiles(); lastLn = lastSec = -9; draw(true);
}
const flushLater = () => { if (later) render(); };

function syncTiles() {
  if (noVideo()) return;
  const s = D.song, REC = t('του δίσκου', 'as recorded');
  $$('.tile').forEach((el) => {
    const k = el.dataset.tile, [a, b, o] = RNG[k], tape = k === 'key' && pr().tapeSpeed, held = busy() && k !== 'speed' && !tape, wait = waiting() && k !== 'speed' && !tape;
    const n = D.original || held ? o : val(k), r = Math.round(n), dis = off() || D.original || held, changed = !D.original && !held && Math.abs(n - o) > 0.05;
    const v = $('.val', el), sv = $('.sv', el), inp = $('input', el);
    if (k === 'key') {
      v.textContent = s?.key ? SX.transpose(s.key, n) : signed(r);
      sv.textContent = tape ? t('με την ταχύτητα', 'follows speed') : s?.key && !r ? REC : (s?.key ? signed(r) + ' ' : '') + (Math.abs(r) === 1 ? t('ημιτόνιο', 'semitone') : t('ημιτόνια', 'semitones'));
    }
    if (k === 'speed') { v.innerHTML = n + '<small>%</small>'; sv.textContent = s?.bpm ? Math.round((s.bpm * n) / 100) + ' bpm' : dec((n / 100).toFixed(2)) + '×'; }
    if (k === 'tune') { v.innerHTML = n + '<small>Hz</small>'; sv.textContent = changed ? signed(Math.round(pr().pitchCents)) + ' cents' : REC; }
    if (wait && changed) sv.textContent = t('περιμένει κλικ', 'waiting');
    el.classList.toggle('changed', changed); el.classList.toggle('dis', dis);
    $$('button,input', el).forEach((x) => (x.disabled = dis)); if (tape) inp.disabled = true;
    v.setAttribute('aria-label', v.textContent + (changed ? ', ' + t('επαναφορά', 'reset') : '')); v.title = changed ? t('Πάτα για επαναφορά', 'Click to reset') : '';
    if (dragging !== inp) inp.value = r;
    const at = (x) => ((clamp(x, a, b) - a) / (b - a)) * 100;
    el.style.setProperty('--lo', Math.min(at(n), at(o)) + '%'); el.style.setProperty('--hi', Math.max(at(n), at(o)) + '%');
  });
  const nc = $('#nc'); if (nc) nc.hidden = !(waiting() && !D.original);
  $$('[data-ch]').forEach((e) => (e.textContent = SX.transpose(e.dataset.ch, semis())));
}

/* ---------- the waveform ---------- */
let COL = null;
function colours() {
  const e = document.body.appendChild(document.createElement('i')), c = (v) => { e.style.color = `var(${v})`; return getComputedStyle(e).color; };
  const o = { ink: c('--ink'), ink2: c('--ink-2'), ink3: c('--ink-3'), fill: c('--fill-hover'), sig: c('--signal'), sf: c('--signal-fill'), on: c('--on-signal') };
  e.remove(); return o;
}
function drawWave() {
  const c = $('#wave canvas'); if (!c || noVideo()) return;
  const w = c.clientWidth, h = c.clientHeight, dpr = devicePixelRatio || 1; if (!w) return;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  COL ??= colours();
  const g = c.getContext('2d'), z = P.zoom, mid = w / 2, at = now(), T = dur(), X = (x) => mid + (x - at) * z, l = L();
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  if (l) {
    const a = X(l.a), b = X(l.b); g.globalAlpha = l.on ? 1 : 0.4;
    g.fillStyle = COL.sf; g.fillRect(a, 0, b - a, h); g.fillStyle = COL.sig; g.fillRect(a, 0, 2, h); g.fillRect(b - 2, 0, 2, h); g.globalAlpha = 1;
  }
  const step = 4 / z, i0 = Math.floor((at - mid / z) / step), R = SX.PEAKS_PER_SECOND;
  for (let i = i0; i < i0 + w / 4 + 2; i++) {
    const x = i * step; if (x < 0 || (T && x > T)) continue;
    let v = 0;
    if (peaks) for (let j = Math.floor(x * R), e = Math.max(j + 1, Math.floor((x + step) * R)); j < e; j++) if (peaks[j] > v) v = peaks[j];
    const H = v ? Math.max(3, (v / topPeak) ** 1.5 * 46) : 2;           // not heard yet: a flat line
    g.fillStyle = v && x < at ? COL.ink : COL.ink3; g.fillRect(X(x), 64 - H / 2, 2, H);
  }
  if (D.beat && (60 / D.beat.bpm) * z >= 7) {
    const len = 60 / D.beat.bpm; g.fillStyle = COL.ink3;
    for (let n = Math.ceil((Math.max(0, at - mid / z) - D.beat.first) / len); ; n++) { const x = D.beat.first + n * len; if (X(x) > w || (T && x > T)) break; g.fillRect(X(x), 34, 1, 5); }
  }
  const font = getComputedStyle(document.body).fontFamily; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.font = '600 11px ' + font;
  D.marks.forEach((m, i) => { const x = X(m.t); if (x < -120 || x > w) return; g.fillStyle = COL.ink2; g.fillRect(x, 34, 1, h - 34); g.fillText(i + 1 + '  ' + m.label, x + 6, h - 13); });
  g.font = '650 14px ' + font; let cur = -1; CH.forEach((k, i) => { if (k.t <= at) cur = i; });
  CH.forEach((k, i) => {
    const x = X(k.t); if (x > w || x < -400) return;
    const s = SX.transpose(k.n, semis()), tw = g.measureText(s).width + 14, on = i === cur, nx = CH[i + 1] ? X(CH[i + 1].t) - 4 : 1e9, px = Math.min(Math.max(x, on ? 4 : -1e9), nx - tw);
    if (px < -60) return;
    g.fillStyle = on ? COL.sig : COL.fill; g.beginPath(); g.roundRect(px, 6, tw, 24, 6); g.fill(); g.fillStyle = on ? COL.on : COL.ink; g.fillText(s, px + 7, 18.5);
  });
  if (!CH.length && heardCount < R * 10 && !isLive()) { g.fillStyle = COL.ink2; g.font = '400 12px ' + font; g.fillText(t('Η κυματομορφή γεμίζει όσο ακούς', 'The waveform fills in as you listen'), 16, 18); }
  g.fillStyle = COL.sig; g.fillRect(mid - 1, 34, 2, h - 34);
}
/** Everything that moves with the music. */
function draw(force) {
  const tm = $('#tm'); if (!tm || noVideo()) return;
  const at = now(), T = dur() || 1, x = D.transport, pb = $('#pb'), playing = x.playing || !!x.hold, ic = playing ? 'pause' : 'play';
  if (pb.dataset.ic !== ic) { pb.dataset.ic = ic; pb.innerHTML = icon(ic, 22, true); pb.setAttribute('aria-label', playing ? t('Παύση', 'Pause') : t('Αναπαραγωγή', 'Play')); }
  tm.textContent = x.hold ? x.hold : mt(at);
  const ps = $('#pass'); if (ps) ps.textContent = x.pass > 1 ? ` · ${t('γύρος', 'pass')} ${x.pass}` : '';
  $$('.sgm').forEach((e) => { const [a, b] = e.dataset.s.split(','); e.style.setProperty('--f', clamp((at - a) / (b - a), 0, 1) * 100 + '%'); });
  $('.ph').style.left = clamp(at / T, 0, 1) * 100 + '%';
  const bar = $('.tl .bar'); bar.setAttribute('aria-valuenow', Math.round(at)); bar.setAttribute('aria-valuetext', mmss(at));
  const s = secAt(at); if (s !== lastSec) { lastSec = s; $$('.sec').forEach((e, i) => e.classList.toggle('now', i === s)); }
  drawWave();
  if (!$('.ly')) return;
  const i = LY.findIndex((l) => l.a != null && at >= l.a - 0.05 && at < l.b);
  if (i !== lastLn) {
    $$('.ln').forEach((e) => e.classList.toggle('now', +e.dataset.ln === i)); lastLn = i;
    if (i >= 0 && V.follow && !V.timing) { const e = $(`.ln[data-ln="${i}"]`), v = $('.vb'); v.scrollTo({ top: e.offsetTop - v.clientHeight * 0.3, behavior: force ? 'auto' : 'smooth' }); }
  }
  let ct; if (i >= 0) for (const c of LY[i].chords) if (c.t <= at + 0.05) ct = c.t;
  $$('.ln .ch').forEach((e) => e.classList.toggle('cur', ct !== undefined && +e.dataset.ct === ct));
  $('#tonow').hidden = V.follow || V.timing || !LY.some((l) => l.a != null);
}
(function frame() { if (D?.transport.playing && !document.hidden) draw(); requestAnimationFrame(frame); })();

/* ---------- actions ---------- */
let tt;
function toast(m, undo) { clearTimeout(tt); V.toast = { m, undo }; render(); tt = setTimeout(() => { V.toast = null; $('.toast')?.remove(); }, 4500); }
function language() { EL = P.lang === 'el'; const r = document.documentElement; r.lang = P.lang; r.dataset.brand = EL ? 'rebetiko' : 'syntax'; document.title = NAME(); COL = null; }
async function setPref(patch, more) { P = (await worker({ t: 'prefs', patch, ...more })) ?? P; language(); render(); listenMidi(); }
/** Changed in another window. Not for zoom, size and tab: those belong to the window you change them in. */
const settled = (p) => JSON.stringify({ ...p, zoom: 0, tab: 0, lyricSize: 0 });
chrome.storage.local.onChanged.addListener(async (c) => { if (!c.prefs || settled(c.prefs.newValue) === settled(c.prefs.oldValue)) return; P = (await worker({ t: 'prefs' })) ?? P; language(); render(); listenMidi(); });
const setLoop = (a, b, go) => send({ t: 'setLoop', a, b, go });
/** Move the loop's edges without jumping to its start. */
const move = (a, b) => send({ t: 'patch', practice: { loopA: a, loopB: Math.min(b, dur() - 0.15) } });
async function findSongs(q) { const r = await worker({ t: 'search', q }); if (q !== V.lq) return; V.found = r; const ll = $('#ll'); if (ll) ll.innerHTML = linkRows(); }
async function getHistory() { [V.rows, V.lists] = await Promise.all([worker({ t: 'history' }), worker({ t: 'lists' })]); V.rows ??= []; const hl = $('#hl'); if (hl) hl.innerHTML = histList(); else if (noVideo()) render(); }
async function setQueue(change) { V.queue = (await worker({ t: 'queue', ...change })) ?? V.queue; render(); }
chrome.storage.local.onChanged.addListener((c) => { if (!c.queue) return; const q = c.queue.newValue ?? []; if (JSON.stringify(q) !== JSON.stringify(V.queue)) { V.queue = q; render(); } });   // a tab took the next one
/** The history's search also looks in the catalogue. */
async function searchAll(q) { const r = await worker({ t: 'search', q }); if (q !== V.hq.trim()) return; V.hs = { q, songs: r?.songs ?? [], down: !r || r.down }; const hl = $('#hl'); if (hl) hl.innerHTML = histList(); }
async function importData(data) {
  const r = await worker({ t: 'import', data });
  if (!r || r.error) { toast(r?.error === 'empty' ? t('Το αρχείο δεν έχει τραγούδια', 'The file has no songs') : t('Δεν είναι αρχείο τραγουδιών της Syntax', 'Not a Syntax songs file')); return false; }
  toast(`${r.added} ${r.added === 1 ? t('τραγούδι στη βάση', 'song in the database') : t('τραγούδια στη βάση', 'songs in the database')}` + (r.skipped ? `, ${r.skipped} ${t('παραλείφθηκαν', 'skipped')}` : ''));
  send({ t: 'rematch' }); return true;
}
const ACT = {
  play: () => send({ t: 'toggle' }), start: () => send({ t: 'start' }), by: (v) => send({ t: 'by', s: +v }), goto(v) { V.follow = true; send({ t: 'seek', s: +v }); },
  ab: () => send({ t: 'ab' }), loop: () => send({ t: 'loop' }), mark: () => send({ t: 'mark' }), sec: (v, e) => send({ t: 'sec', i: +v, extend: !!e?.shiftKey }),
  power: () => send({ t: 'original', on: !D.original }), saved: () => send({ t: 'saved', on: !D.saved }), retry: () => send({ t: 'reload' }),
  step(v, e) { const [k, d] = v.split(','); send({ t: 'step', k, d: +d, fine: !!e?.shiftKey }); },
  reset1(k) { send({ t: 'patch', practice: k === 'key' && pr().tapeSpeed ? { speed: 1 } : toPatch(k, RNG[k][2]) }); },
  /** The site knows who is signed in there and asks before it keeps anything; here only the page is opened. */
  toSite() {
    const { id, title, channel } = D.video; V.menu = null; render();
    chrome.tabs.create({ url: `${SXSources.site}/add?${new URLSearchParams({ v: id, t: title ?? '', c: channel ?? '' })}` });
  },
  resetall() { V.menu = null; send({ t: 'reset' }); render(); },
  async size(v) {
    if (v === MODE) return;
    if (v === 'side') { chrome.sidePanel.open({ windowId: WINDOW }).then(() => window.close(), () => {}); return; }      // straight from the click, or Chrome refuses
    if (chrome.action.openPopup) try { await chrome.action.openPopup(); window.close(); return; } catch { /* an older Chrome, or the window lost focus */ }
    toast(t('Πάτα το εικονίδιο της Syntax στη γραμμή του Chrome', 'Press the Syntax icon in Chrome’s toolbar'));
  },
  hist() { V.hist = !V.hist; V.menu = null; V.sure = false; render(); if (V.hist) getHistory(); },
  menu(v) { V.menu = v && V.menu !== v ? v : null; render(); if (V.menu) $('.pop button')?.focus(); },
  cover(v) {
    V.cover = v || null; V.learn = null; V.menu = null; V.lq = ''; V.found = null; V.ferr = null; V.fs = null;
    if (v === 'link') { if (D?.match?.songs?.length) V.found = { songs: D.match.songs }; else findSongs(''); }
    render(); ($('.cover input,.cover textarea') ?? $('.cover button'))?.focus();
  },
  view(v) { V.view = v; V.follow = true; V.edit = false; worker({ t: 'prefs', patch: { tab: v } }); render(); },
  undo() { const u = V.toast?.undo; V.toast = null; u?.(); render(); },
  addnext(v) { setLoop(L().a, markEnd(+v)); },
  edit() { V.edit = !V.edit; render(); },
  mhere(v) { send({ t: 'marks', marks: D.marks.map((m, i) => (i === +v ? { ...m, t: now() } : m)) }); },
  mdel(v) { const before = D.marks; send({ t: 'marks', marks: before.filter((_, i) => i !== +v) }); toast(t('Διαγράφηκε', 'Deleted'), () => send({ t: 'marks', marks: before })); },
  nudge(v) { const [k, d] = v.split(','), l = L(), n = l[k] + d * 0.1; if (k === 'a') move(clamp(n, 0, l.b - 0.3), l.b); else move(l.a, clamp(n, l.a + 0.3, dur())); },
  snap(k) { const l = L(), n = [0, ...D.marks.map((m) => m.t), dur(), ...(D.beat ? [SX.snapBeat(D.beat, l[k])] : [])].reduce((a, b) => (Math.abs(b - l[k]) < Math.abs(a - l[k]) ? b : a)); if (k === 'a' && n < l.b) move(n, l.b); if (k === 'b' && n > l.a) move(l.a, n); },
  tog(k) {
    const p = D ? pr() : null, T = p?.trainer;
    if (k === 'ramp') send({ t: 'patch', practice: { trainer: { ...T, enabled: !T.enabled, target: T.target > p.speed ? T.target : Math.min(2, p.speed + 0.1) } } });
    else if (k === 'count') send({ t: 'patch', practice: { countIn: !p.countIn } });
    else if (k === 'tape') send({ t: 'patch', practice: { tapeSpeed: !p.tapeSpeed } });
    else if (k === 'midiOn' && !P.midiOn) askMidi();
    else if (k === 'timing') { V.timing = !V.timing; render(); }
    else setPref({ [k]: !P[k] }).then(() => { if (k === 'catalog' && P.catalog) send({ t: 'rematch' }); });
  },
  keep(v) { setPref({ remember: v !== 'none', same: v === 'all' }, v === 'all' && D?.ready ? { shared: SX.soundPart(pr()) } : {}); },
  seekStep: (v) => setPref({ seekStep: +v }), scrubMs: (v) => setPref({ scrubMs: +v }),
  tap: (v, e) => { if (!e?.detail) send({ t: 'tap' }); },   // with the mouse it counts on the way down, below
  nobeat() { const beat = D.beat; send({ t: 'beat', beat: null }); toast(t('Ο ρυθμός ξεχάστηκε', 'Beat forgotten'), () => send({ t: 'beat', beat })); },
  learn(v) { V.learn = v || null; render(); },
  unbind(v) { const [id, code] = v.split(','); setPref({ keys: { ...P.keys, [id]: SX.keysOf(P.keys, id).filter((k) => k !== code) } }); },
  unmidi(v) { const midi = { ...P.midi }; delete midi[v]; setPref({ midi }); },
  keysback() { const { keys, midi } = P; V.learn = null; setPref({ keys: {}, midi: {} }).then(() => toast(t('Τα αρχικά πλήκτρα', 'Original keys'), () => setPref({ keys, midi }))); },
  train(v) { const [k, d] = v.split(','), T = pr().trainer; send({ t: 'patch', practice: { trainer: { ...T, [k]: k === 'step' ? clamp(T.step + d * 0.01, 0.01, 0.2) : clamp(T.target + d * 0.05, 0.5, 2) } } }); },
  zoom(d) { P.zoom = clamp(P.zoom * (d > 0 ? 1.4 : 1 / 1.4), 10, 140); drawWave(); worker({ t: 'prefs', patch: { zoom: P.zoom } }); },
  ls(d) { const S = SX.LYRIC_SIZES, i = S.findIndex((x) => x >= P.lyricSize); setPref({ lyricSize: S[clamp(i + +d, 0, S.length - 1)] }); },
  lang() { V.menu = null; setPref({ lang: EL ? 'en' : 'el' }); },
  follow() { V.follow = true; lastLn = -9; draw(); },
  line(i) { const l = LY[i]; if (l.a == null) return; V.follow = true; send({ t: 'seek', s: l.a }); },
  time: (i) => send({ t: 'lineTime', i: +i }), untime: (i) => send({ t: 'lineTime', i: +i, at: null }),
  lnloop(i) { const l = LY[i], o = loopOn(); if (o && l.a >= o.a - 0.1 && l.b <= o.b + 0.1 && o.b - o.a < 13) send({ t: 'loop' }); else setLoop(l.a, l.b, true); },
  lnadd(i) { setLoop(L().a, LY[i].b); },
  eqp(i) { const [low, mid, high] = EQP()[i][1]; send({ t: 'patch', practice: { eq: { low, mid, high } } }); },
  htab(v) { V.htab = v; V.openList = null; V.sure = false; render(); if (v !== 'next') getHistory(); },
  async olist(v) { V.openList = v === '<' ? null : v; V.listSongs = v && v !== '<' ? await worker({ t: 'list', id: v }) : null; render(); },
  async forget() { if (!V.sure) { V.sure = true; render(); return; } V.sure = false; await worker({ t: 'forget' }); await getHistory(); toast(t('Το ιστορικό σβήστηκε', 'History cleared')); },
  /** One video out of the history, with everything kept about it; Undo puts it all back. */
  async forget1(id) {
    const kept = await worker({ t: 'forget', videoId: id }); await getHistory();
    if (kept) toast(t('Σβήστηκε από το ιστορικό', 'Removed from history'), async () => { await worker({ t: 'restore', kept }); getHistory(); });
  },
  async q(id) { const on = inQueue(id); await setQueue(on ? { remove: id } : { add: [known.get(id)] }); if (!on) toast(t('Μπήκε στην ουρά', 'Added to the queue')); },
  async qall() { const n = V.queue.length; await setQueue({ add: listItems() }); toast(`${V.queue.length - n} ${t('στην ουρά', 'added to the queue')}`); },
  async qclear() { const was = V.queue; await setQueue({ clear: true }); toast(t('Η ουρά άδειασε', 'Queue emptied'), () => setQueue({ add: was })); },
  open(id) {
    if (inQueue(id)) worker({ t: 'queue', remove: id });
    V.hist = false; V.hq = '';
    if (port && D) send({ t: 'open', videoId: id }); else chrome.tabs.create({ url: 'https://www.youtube.com/watch?v=' + id });
    if (SIDE) render(); else setTimeout(() => window.close(), 100);
  },
  link(id) { send({ t: 'link', songId: id || null }); V.cover = null; toast(id ? t('Συνδέθηκε. Θα το θυμόμαστε.', 'Linked. We will remember it.') : t('Εντάξει, χωρίς τραγούδι', 'Done, no song')); },
  /** Find lyrics for this song. */
  finder() {
    const s = D?.song; if (!s) return; ACT.cover('finder'); V.fs = s; V.fq = s.title; V.fr = null; ACT.find();
  },
  async find() {
    const s = V.fs, title = V.fq.trim(); if (!s || !title) return;
    V.busy = true; V.ferr = null; V.fr = null; render();
    const r = await worker({ t: 'find', title, composer: s.composer, performer: s.performer, year: s.year }); V.busy = false;
    if (V.fs === s) { if (!r || r.error) V.ferr = r?.error ?? 'down'; else V.fr = r; }
    render();
  },
  async pick(i) {
    const s = V.fs, c = V.fr?.list[i]; if (!s || !c) return;
    const ok = await worker({ t: 'keepLyrics', songId: s.id, pick: { lyrics: c.lyrics, url: c.url, label: c.label } });
    if (ok && D?.song?.id === s.id) send({ t: 'link', songId: s.id });      // the page reads the song again
    if (V.fs === s) ACT.cover(); toast(ok ? t('Οι στίχοι κρατήθηκαν', 'Lyrics saved') : t('Οι στίχοι δεν κρατήθηκαν', 'The lyrics were not saved'));
  },
  again: () => send({ t: 'rematch' }),
  import() { V.menu = null; render(); $('#file').click(); },
  async sample() { const data = await (await fetch(chrome.runtime.getURL('samples/sample-songs.json'))).json(); if (await importData(data)) ACT.cover('link'); },
  begin: () => setPref({ started: true }).then(() => send({ t: 'rematch' })),
  reloadtab() { chrome.tabs.reload(V.tab); V.conn = 'wait'; render(); if (!SIDE) window.close(); }
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) ACT[b.dataset.a]?.(b.dataset.v || '', e); });
$('#file').addEventListener('change', async (e) => { const f = e.target.files[0]; if (!f) return; let data = {}; try { data = JSON.parse(await f.text()); } catch { /* importData says so */ } e.target.value = ''; await importData(data ?? {}); });

/* ---------- sliders and fields ---------- */
const BAND = ['low', 'mid', 'high'];
let search = 0;
document.addEventListener('input', (e) => {
  const i = e.target, k = i.dataset.in;
  if (i.id === 'hq') { V.hq = i.value; $('#hl').innerHTML = histList(); $('.hi .chips').hidden = !!V.hq; clearTimeout(search); const q = V.hq.trim(); if (q.length > 1) search = setTimeout(() => searchAll(q), 300); return; }
  if (i.id === 'fq') { V.fq = i.value; return; }
  if (i.id === 'lq') { V.lq = i.value; clearTimeout(search); search = setTimeout(() => findSongs(V.lq), 120); return; }
  if (!k) return;
  const v = +i.value;
  if (RNG[k]) return send({ t: 'patch', practice: toPatch(k, v) });
  const eq = k.startsWith('eq'), o = $(`[data-o="${k}"]`);
  i.style.setProperty('--p', ((v - i.min) / (i.max - i.min)) * 100 + '%');
  o.textContent = eq ? signed(v) + ' dB' : k === 'formant' ? signed(v) : v + '%';
  if (k === 'vol') return send({ t: 'volume', v: v / 100 });
  o.classList.toggle('chg', !!v);
  const p = eq ? { eq: { ...pr().eq, [BAND[k[2]]]: v } } : k === 'vocal' ? { reducer: v / 100 } : { formant: v };
  D.practice = { ...pr(), ...p }; send({ t: 'patch', practice: p });
});
document.addEventListener('change', (e) => {
  const n = e.target.dataset?.name; if (n === undefined) return;
  const label = e.target.value.trim(); send({ t: 'marks', marks: D.marks.map((m, i) => (i === +n ? { ...m, label: label || m.label } : m)) });
});
document.addEventListener('focusout', () => setTimeout(flushLater));
document.addEventListener('pointerdown', (e) => { if (e.target.matches('input[type=range]')) dragging = e.target; }, true);
for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { if (dragging) setTimeout(() => { dragging?.blur(); dragging = null; flushLater(); }); });
let wt = 0;
document.addEventListener('wheel', (e) => {
  const x = e.target.closest('.tile');
  if (x && P.wheel && !x.classList.contains('dis')) { e.preventDefault(); const n = Date.now(); if (n - wt < 60) return; wt = n; ACT.step(x.dataset.tile + ',' + (e.deltaY < 0 ? 1 : -1), e); }
  if (e.target.closest('.ly') && V.follow) { V.follow = false; draw(); }
}, { passive: false });

/* ---------- drags: timeline, loop edges, waveform ---------- */
document.addEventListener('pointerdown', (e) => {
  if (e.button || noVideo() || off() || isLive()) return;
  const h = e.target.closest('.hdl'), s = e.target.closest('[data-seek]'), w = e.target.closest('#wave canvas'); if (!(h || s || w)) return;
  const T = dur(); let mv, up = () => {}, alt = false;
  const go = (x) => { x = clamp(x, 0, T - 0.05); D.transport = { ...D.transport, t: x, at: Date.now() }; draw(); send({ t: 'scrub', s: x }); };
  if (h) {
    const r = $('.tl .bar').getBoundingClientRect(), k = h.dataset.h;
    mv = (x) => { const v = clamp((x - r.left) / r.width, 0, 1) * T, l = L(); let q = P.snap && !e.altKey && !alt ? SX.snapBeat(D.beat, v) : v; if (k === 'a' ? q > l.b - 0.3 : q < l.a + 0.3) q = v;
      for (const m of [...D.marks.map((m) => m.t), T]) if (!e.altKey && !alt && Math.abs(m - v) < T / 130) q = m; if (k === 'a') move(Math.min(q, l.b - 0.3), l.b); else move(l.a, Math.max(q, l.a + 0.3)); };
  } else if (s) { const r = s.getBoundingClientRect(); mv = (x) => go(clamp((x - r.left) / r.width, 0, 1) * T); mv(e.clientX); }
  else {
    const x0 = e.clientX, t0 = now(), r = w.getBoundingClientRect(), y = e.clientY - r.top; let moved = 0;
    mv = (x) => { moved = Math.max(moved, Math.abs(x - x0)); if (moved > 3) go(t0 - (x - x0) / P.zoom); };
    up = () => { if (moved > 3) return; const x = t0 + (x0 - r.left - r.width / 2) / P.zoom, c = y < 32 && CH.filter((c) => c.t <= x).pop(); go(c ? c.t : x); };
  }
  e.preventDefault();
  const m = (ev) => { alt = ev.altKey; mv(ev.clientX); }, u = () => { removeEventListener('pointermove', m); removeEventListener('pointerup', u); removeEventListener('pointercancel', u); up(); };
  addEventListener('pointermove', m); addEventListener('pointerup', u); addEventListener('pointercancel', u);
});

/* ---------- drag a song in the queue ---------- */
let carried = null;
const qrow = (e) => e.target.closest?.('[data-qi]'), unmark = () => $$('.over').forEach((x) => x.classList.remove('over'));
document.addEventListener('dragstart', (e) => { const r = qrow(e), x = r && V.queue[+r.dataset.qi]; if (!x) return; carried = x.videoId; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', x.title); });
document.addEventListener('dragover', (e) => { const r = carried && qrow(e); if (!r) return; e.preventDefault(); if (!r.classList.contains('over')) { unmark(); r.classList.add('over'); } });
/** It lands above the row with the line. */
document.addEventListener('drop', (e) => { const r = carried && qrow(e); if (!r) return; e.preventDefault(); const from = V.queue.findIndex((x) => x.videoId === carried), to = +r.dataset.qi; setQueue({ move: { id: carried, to: to > from ? to - 1 : to } }); });
document.addEventListener('dragend', () => { carried = null; unmark(); });

/* ---------- keys ---------- */
/** In this window the shortcuts also work alone, without Alt, and space and ← → do what they do on YouTube.
    Not while you type, in a menu or a page over the controls, or on a control you reached with Tab. */
let tabbed = false;
document.addEventListener('pointerdown', () => { tabbed = false; }, true);
function plainKey(e) {
  if (e.altKey || e.ctrlKey || e.metaKey || V.cover || V.menu || e.target.matches('input,textarea,select')) return null;
  if (e.code === 'Space') return tabbed && e.target.matches('button,a') ? null : { t: 'toggle' };
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') return SX.commandOf(e.code === 'ArrowLeft' ? 'back' : 'forward', { seekStep: P.seekStep, fine: e.shiftKey });
  if (e.code === 'KeyS' || (V.hist && SIDE && /^Arrow/.test(e.code))) return null;      // the history scrolls
  return SX.keyCommand({ altKey: true, code: e.code, shiftKey: e.shiftKey }, P);
}
/** The next key you press belongs to the command you chose. */
document.addEventListener('keydown', (e) => {
  if (!V.learn) return;
  if (e.key === 'Tab' || /^(Alt|Control|Shift|Meta)/.test(e.code)) return;
  e.preventDefault(); e.stopImmediatePropagation(); if (e.repeat) return;
  if (e.key === 'Escape') { ACT.learn(''); return; }
  if (!SX.canBind(e.code)) { toast(t('Αυτό το πλήκτρο έχει ήδη άλλη δουλειά', 'That key already has another job')); return; }
  const { keys, from } = SX.bindKey(P.keys, V.learn, e.code); V.learn = null; setPref({ keys }).then(() => moved(from));
}, true);
const moved = (id) => { const c = SX.COMMANDS.find((x) => x.id === id); if (c) toast(t('Το είχε: ', 'Taken from: ') + t(c.el, c.en)); };
document.addEventListener('pointerdown', (e) => { const b = !e.button && e.target.closest('[data-a=tap]'); if (b && !b.disabled) send({ t: 'tap' }); }, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') tabbed = true;
  if (e.key === 'Escape') { if (V.cover || V.menu) { e.preventDefault(); if (V.cover) ACT.cover(); else ACT.menu(); } return; }
  if (e.target.matches('.bar') && !e.altKey && /^(Arrow(Left|Right)|Home|End)$/.test(e.key)) { send({ t: 'seek', s: e.key === 'Home' ? 0 : e.key === 'End' ? dur() - 1 : now() + (e.key === 'ArrowLeft' ? -1 : 1) * P.seekStep }); e.preventDefault(); return; }
  if (e.target.matches('.edl input') && e.key === 'Enter') { e.target.blur(); return; }
  if (e.key === 'Enter' && !V.busy && e.target.id === 'fq') { e.preventDefault(); ACT.find(); return; }
  const c = SX.keyCommand(e, P) ?? plainKey(e); if (!c || (e.repeat && !['step', 'by'].includes(c.t))) return;
  e.preventDefault();
  if (c.t === 'panel') window.close(); else if (!noVideo() && P.started) send(c);
});
addEventListener('resize', drawWave);
document.fonts.addEventListener('loadingdone', () => drawWave());   // the canvas doesn't redraw itself when the font arrives
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => { COL = null; drawWave(); });

/* ---------- MIDI: the side panel listens, for the video beside it. Chrome asks once, in a page of its own ---------- */
let midi = null;
const held = new Set(), midiAllowed = async () => !!navigator.requestMIDIAccess && (await navigator.permissions.query({ name: 'midi' }).catch(() => null))?.state === 'granted';
async function askMidi() { if (await midiAllowed()) return setPref({ midiOn: true }); chrome.tabs.create({ url: chrome.runtime.getURL('ui/midi.html') }); }
async function listenMidi() {
  if (!SIDE) return;
  if (!P.midiOn) { if (midi) { midi.onstatechange = null; for (const i of midi.inputs.values()) i.onmidimessage = null; midi = null; held.clear(); } return; }
  if (midi) return;
  const now = (await midiAllowed()) ? await navigator.requestMIDIAccess().catch(() => null) : null;
  if (midi || !P.midiOn) return;
  if ((midi = now)) midi.onstatechange = midiInputs; midiInputs();
}
function midiInputs() {
  const list = midi ? [...midi.inputs.values()].filter((i) => i.state === 'connected') : null, names = list?.map((i) => i.name || 'MIDI') ?? null;
  for (const i of list ?? []) i.onmidimessage = onMidi;
  if (JSON.stringify(names) !== JSON.stringify(V.midi)) { V.midi = names; if (V.cover === 'settings') render(); }
}
async function onMidi({ data }) {
  const c = SX.midiControl(data); if (!c) return;
  if (!c.on) { held.delete(c.key); return; }
  if (held.has(c.key)) return; if (!c.key.startsWith('pc')) held.add(c.key);      // a pedal sends many values on its way down
  if (V.learn) { const id = V.learn, from = P.midi[c.key]; V.learn = null; setPref({ midi: { ...P.midi, [c.key]: id } }).then(() => from !== id && moved(from)); return; }
  const run = SX.commandOf(P.midi[c.key], { seekStep: P.seekStep }); if (!run || noVideo() || !P.started) return;
  if ((await chrome.windows.getLastFocused()).id === WINDOW) send(run);      // one window answers, not all of them
}

/* ---------- start ---------- */
let WINDOW = 0;
(async () => {
  const [prefs, win] = await Promise.all([worker({ t: 'prefs' }), chrome.windows.getCurrent()]);
  P = prefs ?? P; WINDOW = win.id; V.view = P.tab; language();
  if (SIDE) {
    /* the worker closes the panel through this line; it is made again whenever the worker restarts */
    (function line() { const p = chrome.runtime.connect({ name: 'panel:' + WINDOW }); p.onMessage.addListener((m) => m === 'close' && window.close()); p.onDisconnect.addListener(() => setTimeout(line, 300)); })();
    chrome.tabs.onActivated.addListener((x) => { if (x.windowId === WINDOW) follow(); });
    chrome.tabs.onUpdated.addListener((id, x, tab) => { if (x.status === 'complete' && tab.active && tab.windowId === WINDOW) follow(); });
  }
  render(); listenMidi(); await follow(); getHistory(); setQueue({});
})();
