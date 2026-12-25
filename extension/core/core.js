/* Pure logic, no browser APIs: shared by the page script, the worker, the panel and the tests.
   A classic script on purpose (content scripts can't be modules): it only sets globalThis.SX. */
(() => {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const r1 = (v) => Math.round(v * 10) / 10;

  /* ---------- practice state: the app's field names and limits, plus three local ones ---------- */
  const LIMITS = { speed: [0.25, 2], transpose: [-11, 11], pitchCents: [-100, 100], formant: [-12, 12], reducer: [0, 1], volume: [0, 1] };
  const DEFAULTS = Object.freeze({
    transpose: 0, speed: 1, pitchCents: 0, loopA: null, loopB: null, loopEnabled: false,
    trainer: Object.freeze({ enabled: false, step: 0.05, every: 1, target: 1 }),
    formant: 0, reducer: 0, eq: Object.freeze({ on: false, low: 0, mid: 0, high: 0 }),
    tapeSpeed: false, countIn: false   // local only: the app would drop them
  });
  const defaults = () => ({ ...DEFAULTS, trainer: { ...DEFAULTS.trainer }, eq: { ...DEFAULTS.eq } });

  /** Keep only known fields with sane values. Works on whole states and on patches. */
  function cleanPractice(p) {
    const out = {};
    if (!p || typeof p !== 'object') return out;
    for (const k of ['speed', 'transpose', 'pitchCents', 'formant', 'reducer']) {
      const v = num(p[k]); if (v != null) out[k] = clamp(v, ...LIMITS[k]);
    }
    if (out.speed != null) out.speed = Math.round(out.speed * 100) / 100;
    if (out.transpose != null) out.transpose = Math.round(out.transpose);
    for (const k of ['loopA', 'loopB']) { if (p[k] === null) out[k] = null; else if (num(p[k]) != null) out[k] = Math.max(0, p[k]); }
    for (const k of ['loopEnabled', 'tapeSpeed', 'countIn']) if (typeof p[k] === 'boolean') out[k] = p[k];
    if (p.trainer && typeof p.trainer === 'object') out.trainer = {
      enabled: !!p.trainer.enabled, step: clamp(num(p.trainer.step) ?? 0.05, 0.01, 0.5),
      every: clamp(Math.round(num(p.trainer.every) ?? 1), 1, 50), target: clamp(num(p.trainer.target) ?? 1, 0.25, 2)
    };
    if (p.eq && typeof p.eq === 'object') { const g = (k) => clamp(num(p.eq[k]) ?? 0, -12, 12); out.eq = { on: !!(g('low') || g('mid') || g('high')), low: g('low'), mid: g('mid'), high: g('high') }; }
    return out;
  }
  const isDefault = (p) => p.transpose === 0 && p.speed === 1 && p.pitchCents === 0 && !p.formant && !p.reducer && !(p.eq.low || p.eq.mid || p.eq.high) && !p.tapeSpeed;

  const centsToHz = (c) => 440 * 2 ** (c / 1200);
  const hzToCents = (hz) => Math.round(1200 * Math.log2(hz / 440));

  /** What the sound engine should do. With tape speed the key follows the speed, so the key value rests. */
  function soundOf(p, { original = false } = {}) {
    if (original) return { semitones: 0, formant: 0, reducer: 0, low: 0, mid: 0, high: 0 };
    return { semitones: (p.tapeSpeed ? 0 : p.transpose) + p.pitchCents / 100, formant: p.formant, reducer: p.reducer, low: p.eq.low, mid: p.eq.mid, high: p.eq.high };
  }
  /** Semitones you actually hear, for chords and the badge: never a value that is still waiting. */
  function heardSemis(p, { original = false, soundOn = true } = {}) {
    if (original) return 0;
    if (p.tapeSpeed) return 12 * Math.log2(p.speed);
    return soundOn ? p.transpose : 0;
  }

  /* ---------- time and loops ---------- */
  /** The position you hear: the sound comes out `delay` seconds after the picture. */
  const heardTime = (t, delay, rate) => Math.max(0, t - delay * rate);
  /** A loop with its ends in order, inside the video. Stops short of the end so a playlist can't move on. */
  function fixLoop(a, b, duration) {
    let lo = Math.min(a, b), hi = Math.max(a, b);
    if (duration > 0) { hi = Math.min(hi, duration - 0.15); lo = Math.min(lo, hi - 0.3); }
    return { a: Math.max(0, lo), b: Math.max(hi, Math.max(0, lo) + 0.3) };
  }
  /** Milliseconds until the loop needs attention: a long sleep first, short steps at the end. 0 means now. */
  function loopWait(t, b, rate) {
    const left = ((b - t) / rate) * 1000;
    if (left <= 1) return 0;
    return left > 40 ? Math.min(left - 25, 1000) : Math.min(left, 4);
  }
  /** Where to go when a loop is armed: null means stay. */
  const intoLoop = (t, loop) => (t < loop.a - 0.05 || t >= loop.b ? loop.a : null);
  /** The trainer's next speed after `passes` finished passes, or null. */
  function trainerNext(p, passes) {
    const { enabled, step, every, target } = p.trainer;
    if (!enabled || passes < 1 || passes % every || p.speed >= target) return null;
    return Math.round(Math.min(target, p.speed + step) * 100) / 100;
  }

  /* ---------- markers: the edges of the song's parts ---------- */
  const sortMarks = (m) => [...m].sort((a, b) => a.t - b.t);
  const markEnd = (marks, i, duration) => marks[i + 1]?.t ?? duration;
  const markAt = (marks, t) => { let i = marks.length - 1; while (i >= 0 && marks[i].t > t + 0.01) i--; return i; };
  const inLoop = (marks, i, duration, loop) => !!loop && marks[i].t >= loop.a - 0.05 && Math.min(markEnd(marks, i, duration), duration - 0.15) <= loop.b + 0.05;
  /** null when there is a marker there already. The first marker also gets one at 0, so that it splits the song. */
  function addMark(marks, t, { label, first, id }) {
    t = r1(Math.max(0, t));
    if (marks.some((m) => Math.abs(m.t - t) < 0.5)) return null;
    const out = [...marks];
    if (!marks.length && t > 1) out.push({ id: id(), t: 0, label: first });
    out.push({ id: id(), t, label });
    return sortMarks(out);
  }
  function cleanMark(m) {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id || m.id.length > 64 || num(m.t) == null) return null;
    return { id: m.id, t: r1(Math.max(0, m.t)), label: String(m.label ?? '').trim().slice(0, 60) };
  }

  /* ---------- keys and chords ---------- */
  const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const PITCH = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const CHORD = /^[A-G][#b♯♭]?(m|maj|min|dim|aug|sus|add|°|ø|\+|-)?[0-9]*(sus[0-9]*|add[0-9]*|maj[0-9]*)*(\/[A-G][#b♯♭]?)?$/;
  const isChord = (s) => CHORD.test(s);
  const note = (s, n) => { const m = s.match(/^([A-G])([#b♯♭]?)/); const acc = m[2] === '' ? 0 : /[#♯]/.test(m[2]) ? 1 : -1; return NAMES[(((PITCH[m[1]] + acc + n) % 12) + 12) % 12] + s.slice(m[0].length); };
  /** Move a chord or a key by whole semitones, bass note included. Anything else comes back as it was. */
  function transpose(ch, semis) {
    const n = Math.round(semis);
    if (!ch || !/^[A-G]/.test(ch)) return ch ?? '';
    const [main, bass] = ch.split('/');
    return note(main, n) + (bass && /^[A-G]/.test(bass) ? '/' + note(bass, n) : bass ? '/' + bass : '');
  }

  /* ---------- lyrics: plain text, chords over words, or [Am]inline ---------- */
  const chordLine = (l) => { const w = l.trim().split(/\s+/).filter(Boolean); return w.length > 0 && w.filter(isChord).length / w.length >= 0.6; };
  /** → [{ text, chords:[{p,n}] } | { head } | { gap:true }]; p is the column the chord sits over. */
  function parseLyrics(text) {
    let raw = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    const rule = raw.findIndex((l) => /^\s*[_\-=~]{5,}\s*$/.test(l));   // notes under a rule are not lyrics
    if (rule > 0) raw = raw.slice(0, rule);
    const out = [], over = (l) => [...l.matchAll(/\S+/g)].filter((m) => isChord(m[0])).map((m) => ({ p: m.index, n: m[0] }));
    for (let i = 0; i < raw.length; i++) {
      const l = raw[i].trimEnd();
      if (!l.trim()) { if (out.length && !out[out.length - 1].gap) out.push({ gap: true }); continue; }
      const head = l.match(/^\s*(?:#+\s*(.+)|\[([^\]]+)\]|(.{1,30}):)\s*$/);
      if (head && !isChord((head[2] ?? '').trim())) { out.push({ head: (head[1] ?? head[2] ?? head[3]).trim() }); continue; }
      if (/\[[^\]]+\]/.test(l)) {
        let words = ''; const chords = [];
        for (const part of l.split(/(\[[^\]]+\])/)) { const m = part.match(/^\[([^\]]+)\]$/); if (m) { if (isChord(m[1])) chords.push({ p: words.length, n: m[1] }); } else words += part; }
        out.push({ text: words.trimEnd(), chords }); continue;
      }
      if (chordLine(l)) {
        const next = raw[i + 1];
        if (next?.trim() && !chordLine(next)) { const text = next.trimEnd(); out.push({ text, chords: over(l).map((c) => ({ ...c, p: Math.min(c.p, text.length) })) }); i++; }
        else out.push({ text: '', chords: over(l) });
        continue;
      }
      out.push({ text: l, chords: [] });
    }
    while (out.length && out[out.length - 1].gap) out.pop();
    return out;
  }
  /** Lines with times → when each ends and when each chord falls. `times` is { lineNumber: seconds }. */
  function timeLines(rows, times, marks, duration) {
    let i = -1;
    const lines = rows.map((r, row) => (r.text == null ? null : { ...r, row, i: ++i, a: num(times?.[i]) })).filter(Boolean);
    const timed = lines.filter((l) => l.a != null).sort((x, y) => x.a - y.a);
    timed.forEach((l, k) => {
      const next = timed[k + 1]?.a ?? duration, m = markAt(marks, l.a), end = m >= 0 ? markEnd(marks, m, duration) : duration;
      l.b = Math.max(l.a + 0.5, Math.min(next, end > l.a + 0.5 ? end : next, l.a + 12));
      const len = Math.max(1, l.text.length);
      l.chords = l.chords.map((c) => ({ ...c, t: l.a + ((l.b - l.a) * Math.min(c.p, len)) / len }));
    });
    return lines;
  }

  /* ---------- finding the song behind a video ---------- */
  const LOOKALIKE = { a: 'α', b: 'β', e: 'ε', h: 'η', i: 'ι', k: 'κ', m: 'μ', n: 'ν', o: 'ο', p: 'ρ', t: 'τ', x: 'χ', y: 'υ', z: 'ζ' };
  /** Lower case, no accents, σ for ς, Latin lookalikes inside Greek words as Greek, words only. */
  const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ς/g, 'σ').replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ').map((w) => (/[α-ω]/.test(w) ? w.replace(/[a-z]/g, (c) => LOOKALIKE[c] ?? c) : w)).join(' ').trim();
  const NOISE = new Set('official audio video hq hd remastered remaster lyrics lyric στιχοι full song music greek original 1080p 720p 4k feat ft mp3 records δισκοσ 78 rpm στροφεσ ρεμπετικο ρεμπετικα rebetiko'.split(' '));
  const ARTICLES = new Set('ο η το οι τα τον την του τησ των και σε στο στη στην the a an of and'.split(' '));
  const words = (s) => fold(s).split(' ').filter((w) => w && !NOISE.has(w));
  function sameWord(a, b) {
    if (a === b) return true;
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    return s.length >= 5 && l.length - s.length <= 2 && l.startsWith(s.slice(0, s.length - 1));   // Greek endings
  }
  const surname = (n) => fold(n).split(' ').filter((x) => x.length > 2).pop()?.replace(/(ησ|ασ|οσ|η|α|ου|ο|σ)$/, '') || null;

  /** How well a video fits a song, 0–100, by title words, people, year and length. */
  function scoreSong(song, v) {
    const raw = fold(v.title), where = (raw + ' ' + fold(v.channel)).split(' ');
    const want = words(song.title).filter((w) => !ARTICLES.has(w)), have = words(v.title);
    if (!want.length) return { score: 0, title: 0, person: false, year: null };
    const title = want.filter((w) => have.some((x) => sameWord(w, x))).length / want.length;
    const person = [song.composer, song.performer].flatMap((c) => String(c ?? '').split(/[,/&;+]| και | - /)).map(surname).some((s) => s && s.length >= 3 && where.some((w) => w.startsWith(s)));
    const extra = have.filter((x) => !want.some((w) => sameWord(w, x)) && !ARTICLES.has(x) && !/^\d+$/.test(x)).length;
    const years = [...raw.matchAll(/\b(19\d\d|20[0-2]\d)\b/g)].map((m) => +m[1]);
    const year = !song.year || !years.length ? null : years.includes(song.year) ? 'same' : 'other';
    let s = 60 * title + (person ? 22 : 0) + (year === 'same' ? 10 : year === 'other' ? -6 : 0);
    if (title === 1 && extra <= 1) s += 14;
    if (v.duration > 900) s -= 25; else if (v.duration && v.duration < 60) s -= 12;
    return { score: Math.round(clamp(s, 0, 100)), title, person, year };
  }
  /** exact: the video is one of a song's recordings. match: shown, with a way to say no. review: the person picks. */
  function findSong(songs, v) {
    const exact = songs.filter((s) => s.videos?.includes(v.id));
    if (exact.length) return { decision: exact.length === 1 ? 'exact' : 'review', songs: exact };
    const ranked = songs.map((song) => ({ song, ...scoreSong(song, v) })).filter((x) => x.title >= 0.6 && x.score >= 45).sort((a, b) => b.score - a.score);
    if (!ranked.length) return { decision: 'none', songs: [] };
    const [x, y] = ranked, sure = x.title === 1 && x.score >= 70 && (x.person || x.year === 'same') && (!y || x.score - y.score >= 10);
    return { decision: sure ? 'match' : 'review', songs: ranked.slice(0, 8).map((r) => r.song) };
  }
  /** Every word somewhere, by its beginning; a long word may end differently (names appear in more than one case). */
  const searchSongs = (songs, q, n = 30) => { const w = fold(q).split(' ').filter(Boolean).map((x) => (x.length >= 6 ? x.slice(0, -1) : x)); return w.length ? songs.filter((s) => { const h = ' ' + fold([s.title, s.composer, s.performer].join(' ')); return w.every((x) => h.includes(' ' + x)); }).slice(0, n) : songs.slice(0, n); };

  /* ---------- import file: { format:'syntax-songs', version:1, songs:[…], lists:[…] } ---------- */
  const VIDEO_ID = /^[\w-]{11}$/;
  const text = (v, max) => { const s = typeof v === 'string' ? v.trim().slice(0, max) : ''; return s || null; };
  function readImport(data) {
    if (data?.format !== 'syntax-songs' || data.version !== 1 || !Array.isArray(data.songs)) return { error: 'format' };
    const songs = [], seen = new Set(); let skipped = 0;
    for (const s of data.songs.slice(0, 20000)) {
      const id = text(s?.id, 64), title = text(s?.title, 200);
      if (!id || !title || seen.has(id)) { skipped++; continue; }
      seen.add(id);
      songs.push({
        id, title, composer: text(s.composer, 200), performer: text(s.performer, 200), year: num(s.year), key: text(s.key, 12), bpm: num(s.bpm) ? clamp(s.bpm, 20, 400) : null,
        rhythm: text(s.rhythm, 60), lyrics: text(s.lyrics, 40000),
        videos: (Array.isArray(s.videos) ? s.videos : []).filter((v) => VIDEO_ID.test(v)).slice(0, 100),
        sample: data.sample === true
      });
    }
    const lists = (Array.isArray(data.lists) ? data.lists : []).slice(0, 500).map((l) => ({ id: text(l?.id, 64), name: text(l?.name, 80), songIds: (Array.isArray(l?.songIds) ? l.songIds : []).filter((x) => seen.has(x)) })).filter((l) => l.id && l.name);
    return songs.length ? { songs, lists, skipped } : { error: 'empty' };
  }

  /* ---------- waveform: 20 values a second, 0 = not heard yet, 1–255 = loudness ---------- */
  const PEAKS_PER_SECOND = 20;
  const newPeaks = (duration) => new Uint8Array(Math.ceil(clamp(duration, 0, 4 * 3600) * PEAKS_PER_SECOND));
  function putPeak(peaks, t, level) { const i = Math.floor(t * PEAKS_PER_SECOND); if (i < 0 || i >= peaks.length) return -1; peaks[i] = Math.max(peaks[i], 1 + Math.round(clamp(level, 0, 1) * 254)); return i; }
  const packPeaks = (p) => { let s = ''; for (let i = 0; i < p.length; i += 8192) s += String.fromCharCode(...p.subarray(i, i + 8192)); return btoa(s); };
  const unpackPeaks = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  /* ---------- history ---------- */
  const dayKey = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  /** Newest first → [{ day, rows }] */
  function byDay(rows) { const out = []; for (const r of [...rows].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)) { const day = dayKey(r.lastOpenedAt); if (out[out.length - 1]?.day !== day) out.push({ day, rows: [] }); out[out.length - 1].rows.push(r); } return out; }

  /* ---------- the queue: what plays next. Each video once; the first one is next ---------- */
  const QUEUE_MAX = 500;
  const cleanItem = (x) => (isId(x?.videoId) ? { videoId: x.videoId, title: text(x.title, 300) ?? 'YouTube', sub: text(x.sub, 300) ?? '', duration: Math.max(0, num(x.duration) ?? 0) } : null);
  function editQueue(queue, { add, remove, move, clear }) {
    let q = clear ? [] : (Array.isArray(queue) ? queue : []).map(cleanItem).filter(Boolean);
    if (remove) q = q.filter((x) => x.videoId !== remove);
    for (const x of (add ?? []).map(cleanItem)) if (x && q.length < QUEUE_MAX && !q.some((y) => y.videoId === x.videoId)) q.push(x);
    const i = move ? q.findIndex((x) => x.videoId === move.id) : -1; if (i >= 0) q.splice(move.to, 0, ...q.splice(i, 1));
    return q;
  }

  /* ---------- messages: everything that crosses a boundary is checked here ---------- */
  const isId = (v) => typeof v === 'string' && VIDEO_ID.test(v);
  const isSongId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 64;
  const DECK = {
    patch: (m) => m.practice && typeof m.practice === 'object', step: (m) => ['key', 'speed', 'tune'].includes(m.k) && num(m.d) != null, sec: (m) => Number.isInteger(m.i) && m.i >= 0, toggle: () => true, start: () => true,
    seek: (m) => num(m.s) != null, by: (m) => num(m.s) != null, ab: () => true, loop: () => true, mark: () => true, reset: () => true,
    setLoop: (m) => m.a === null || (num(m.a) != null && num(m.b) != null), marks: (m) => Array.isArray(m.marks) && m.marks.length <= 500,
    original: (m) => typeof m.on === 'boolean', volume: (m) => num(m.v) != null, open: (m) => isId(m.videoId), reload: () => true, rematch: () => true, next: () => true,
    saved: (m) => typeof m.on === 'boolean', link: (m) => m.songId === null || isSongId(m.songId), lineTime: (m) => Number.isInteger(m.i) && m.i >= 0 && m.i < 5000 && (m.at === null || m.at === undefined || num(m.at) != null)
  };
  const WORKER = {
    load: (m) => isId(m.videoId), save: (m) => isId(m.videoId) && m.patch && typeof m.patch === 'object', played: (m) => isId(m.videoId) && num(m.seconds) != null && m.seconds > 0 && m.seconds < 3600,
    match: (m) => isId(m.video?.id), history: () => true, forget: (m) => m.videoId === undefined || isId(m.videoId), restore: (m) => isId(m.kept?.video?.videoId) && Array.isArray(m.kept.sessions), search: (m) => typeof m.q === 'string' && m.q.length <= 200, song: (m) => isSongId(m.songId),
    lists: () => true, list: (m) => isSongId(m.id), import: (m) => !!m.data, prefs: (m) => m.patch === undefined || typeof m.patch === 'object',
    next: () => true, queue: (m) => (m.remove === undefined || isId(m.remove)) && (m.add === undefined || (Array.isArray(m.add) && m.add.length <= 1000)) && (m.move === undefined || (isId(m.move?.id) && Number.isInteger(m.move.to) && m.move.to >= 0)),
    keepLyrics: (m) => isSongId(m.songId) && typeof m.pick?.lyrics === 'string' && m.pick.lyrics.length <= 50000,
    find: (m) => typeof m.title === 'string' && !!m.title.trim() && m.title.length <= 200 && ['composer', 'performer'].every((k) => m[k] == null || (typeof m[k] === 'string' && m[k].length <= 200)) && (m.year == null || num(m.year) != null),
    panel: () => true, badge: (m) => typeof m.text === 'string' && m.text.length <= 4
  };
  const check = (table, m) => !!m && typeof m === 'object' && Object.prototype.hasOwnProperty.call(table, m.t) && !!table[m.t](m);

  /* ---------- Alt + key, by physical key so a Greek layout works ---------- */
  const KEYS = { ArrowUp: ['step', 'key', 1], ArrowDown: ['step', 'key', -1], Equal: ['step', 'speed', 1], NumpadAdd: ['step', 'speed', 1], Minus: ['step', 'speed', -1], NumpadSubtract: ['step', 'speed', -1], BracketRight: ['step', 'tune', 1], BracketLeft: ['step', 'tune', -1], KeyL: ['loop'], KeyA: ['ab'], KeyR: ['start'], KeyM: ['mark'], KeyS: ['panel'], KeyN: ['next'] };
  /** A keyboard event → a deck command, or null. AltGr (Ctrl+Alt) is left alone. */
  function keyCommand(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey) return null;
    const d = e.code?.match(/^(?:Digit|Numpad)(\d)$/);
    if (d) return d[1] === '0' ? { t: 'reset' } : { t: 'sec', i: d[1] - 1 };
    const k = KEYS[e.code]; if (!k) return null;
    return k[0] === 'step' ? { t: 'step', k: k[1], d: k[2], fine: !!e.shiftKey } : { t: k[0] };
  }

  /** The sizes of the lyrics, in px: small steps to read, large ones to see from the music stand. */
  const LYRIC_SIZES = Object.freeze([14, 16, 18, 20, 22, 24, 28, 32, 36, 42, 48, 56, 64]);
  const PREFS = Object.freeze({ lang: '', remember: true, pageButton: true, chords: true, lyricSize: 16, zoom: 34, started: false, tab: 'practise', catalog: true, finder: true });
  function cleanPrefs(p) {
    const out = {};
    if (!p || typeof p !== 'object') return out;
    for (const k of ['remember', 'pageButton', 'chords', 'started', 'catalog', 'finder']) if (typeof p[k] === 'boolean') out[k] = p[k];
    if (['', 'el', 'en'].includes(p.lang)) out.lang = p.lang;
    if (['practise', 'lyrics', 'sound'].includes(p.tab)) out.tab = p.tab;
    if (num(p.lyricSize) != null) out.lyricSize = clamp(p.lyricSize, LYRIC_SIZES[0], LYRIC_SIZES.at(-1));
    if (num(p.zoom) != null) out.zoom = clamp(p.zoom, 10, 140);
    return out;
  }

  globalThis.SX = {
    clamp, num, LIMITS, defaults, cleanPractice, isDefault, centsToHz, hzToCents, soundOf, heardSemis, heardTime, fixLoop, loopWait, intoLoop, trainerNext,
    sortMarks, markEnd, markAt, inLoop, addMark, cleanMark, transpose, isChord, parseLyrics, timeLines, fold, titleWords: (s) => words(s).filter((w) => !ARTICLES.has(w)), scoreSong, findSong, searchSongs, readImport,
    PEAKS_PER_SECOND, newPeaks, putPeak, packPeaks, unpackPeaks, dayKey, byDay, editQueue, okForDeck: (m) => check(DECK, m), okForWorker: (m) => check(WORKER, m), isVideoId: isId, keyCommand, PREFS, LYRIC_SIZES, cleanPrefs
  };
})();
