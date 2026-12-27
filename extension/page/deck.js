/* The deck: one per YouTube tab. It owns the live state. The popup, the panel and the keys send it
   commands; it changes the video and answers with the new state. The worker owns what is saved. */
(() => {
  if (globalThis.syntaxDeck) return;
  const APPLY_WINDOW = 2500;            // how long after a new video YouTube may still reset the speed
  const id = () => crypto.randomUUID();
  const ports = new Set();
  let alive = true, prefs = { ...SX.PREFS };

  /** Ask the worker. After an extension update this script is cut off: keep the sound, stop the rest. */
  async function ask(m) {
    if (!alive) return null;
    try { return await chrome.runtime.sendMessage(m); } catch (e) { if (!chrome.runtime?.id) retire(); else console.debug('[syntax]', e.message); return null; }
  }
  const engine = new SyntaxEngine({ workletUrl: chrome.runtime.getURL('vendor/stretch-worklet.js'), tunerUrl: chrome.runtime.getURL('page/tuner-worklet.js'), onchange: () => publish() });
  const wave = new SXPeaks(onlevel);
  const button = new SXButton(() => ask({ t: 'panel' }));

  const S = { video: null, practice: SX.defaults(), marks: [], lineTimes: {}, saved: false, song: null, match: null, beat: null, original: false, ad: false, pass: 1, capA: null, hold: 0, kept: false };
  let el = null, scrub = null, peaks = null, dirtyPeaks = false, token = 0, loadedAt = 0, reapplied = 0, ourRate = null, theirRate = null, loaded = false, asked = false;   // the speed we set last; the speed you chose in YouTube's own menu

  /* ---------- reading ---------- */
  const rate = () => el?.playbackRate || 1;
  const duration = () => S.video?.duration || 0;
  const heard = () => (el ? SX.heardTime(el.currentTime, engine.delay, rate()) : 0);
  const loop = () => (S.practice.loopEnabled && S.practice.loopA != null && S.practice.loopB != null ? { a: S.practice.loopA, b: S.practice.loopB } : null);
  const transport = () => ({ playing: !!el && !el.paused && !S.ad && !S.hold && !scrub, t: scrub ? scrub.s : heard(), at: Date.now(), rate: rate(), pass: S.pass, hold: S.hold });
  const soundOn = () => engine.problem === null;
  const state = () => ({
    video: S.video, transport: transport(), practice: S.practice, marks: S.marks, lineTimes: S.lineTimes, saved: S.saved, song: S.song, match: S.match, beat: S.beat,
    original: S.original, ad: S.ad, capA: S.capA, volume: el?.volume ?? 1, muted: el?.muted ?? false, mono: wave.mono, engine: { mode: engine.mode, delay: engine.delay, problem: engine.problem },
    ready: loaded && !!el && (duration() > 0 || S.video?.kind === 'live')
  });

  /* ---------- telling the views ---------- */
  let queued = false, lastBadge = null;
  const post = (m, to = ports) => { for (const p of to) try { p.postMessage(m); } catch { ports.delete(p); } };
  function publish() { if (queued) return; queued = true; queueMicrotask(() => { queued = false; post({ t: 'state', state: state() }); face(); }); }
  const tick = () => ports.size && post({ t: 'tick', transport: transport() });
  const say = (kind, extra = {}) => post({ t: 'event', kind, ...extra });
  /** The badge on the toolbar and the page's button: only its mark, and what you changed. */
  function face() {
    const p = S.practice, on = S.video && !S.ad, k = on ? Math.round(SX.heardSemis(p, { original: S.original, soundOn: soundOn() })) : 0;
    const text = k ? (k > 0 ? '+' : '−') + Math.abs(k) : '';
    if (text !== lastBadge) { lastBadge = text; ask({ t: 'badge', text }); }
    const el_ = prefs.lang === 'el', speed = on && !S.original && p.speed !== 1 ? Math.round(p.speed * 100) + '%' : '';
    button.update({ show: alive && prefs.pageButton && S.video?.kind === 'video' || alive && prefs.pageButton && S.video?.kind === 'live', green: el_, text: [text, speed].filter(Boolean).join(' · '), name: el_ ? 'Εξάσκηση με Rebetiko Syntax (Alt+S)' : 'Practise with Syntax (Alt+S)' });
  }

  /* ---------- applying ---------- */
  /** Low latency: shorter blocks. Below 60 the low strings go out of tune (measured: 40 is up to 74 cents off at 82 Hz). The formant and more than an octave down need the long ones. */
  const block = () => { const ms = prefs.lowLatency && !S.practice.formant && S.practice.transpose >= -12 ? 60 : 80; if (ms !== engine.blockMs) engine.setBlock(ms); };
  function applySound() {
    block(); if (!el) return;
    if (S.ad || S.video?.kind === 'short') { if (engine.mode !== 'native') engine.set(el, SX.soundOf(S.practice, { original: true })); return; }
    engine.set(el, SX.soundOf(S.practice, { original: S.original }));
  }
  function applySpeed() {
    if (!el || !loaded) return;
    const want = S.ad || S.original ? 1 : S.practice.speed;
    // an ad gets normal speed, but only if it was us who changed it
    if (S.ad && ourRate === null) return;
    const natural = !S.practice.tapeSpeed || S.ad || S.original;
    if (el.preservesPitch !== natural) el.preservesPitch = natural;
    if (Math.abs(el.playbackRate - want) > 0.001) { ourRate = want; theirRate = null; el.playbackRate = want; }
  }
  const apply = () => { applySpeed(); applySound(); arm(); };

  /** The one way practice values change. */
  function patch(p, { keep = true } = {}) {
    const n = SX.cleanPractice(p), r = SX.keyRange(prefs, S.practice.transpose); if (n.transpose != null) n.transpose = SX.clamp(n.transpose, -r, r);
    S.practice = { ...S.practice, ...n };
    if (keep) save();
    apply(); publish();
  }

  /* ---------- the loop ---------- */
  let timer = 0;
  const running = () => loop() && el && !el.paused && !el.seeking && !S.ad && !S.hold && !scrub && el.readyState > 2;
  function arm() { clearTimeout(timer); timer = 0; if (running()) step(); }
  function step() {
    if (!running()) return;
    const l = loop();
    // someone jumped out of the loop with YouTube's own controls: let them, and wait for them to come back
    if (el.currentTime > l.b + 1 || el.currentTime < l.a - 1) { timer = setTimeout(step, 250); return; }
    const w = SX.loopWait(el.currentTime, l.b, rate());
    if (w > 0) { timer = setTimeout(step, w); return; }
    turn(l);
  }
  function turn(l) {
    engine.duck();
    el.currentTime = l.a;
    S.pass++;
    const next = SX.trainerNext(S.practice, S.pass - 1);
    if (next != null) patch({ speed: next });
    if (S.practice.countIn) countIn();
    tick();
  }
  /** Four clicks at the song's own beat, then the music. */
  function countIn() {
    const beat = 60 / ((S.beat?.bpm || S.song?.bpm || 80) * rate()), mine = (countIn.run = (countIn.run ?? 0) + 1);
    let ctx = engine.ctx; if (!ctx) try { ctx = countIn.ctx ??= new AudioContext(); ctx.resume(); } catch { /* silent count */ }
    el.pause();
    const beep = (n) => { if (ctx?.state !== 'running') return; const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime; o.frequency.value = n === 4 ? 1760 : 1175; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.4 * el.volume, at + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06); o.connect(g).connect(ctx.destination); o.start(at); o.stop(at + 0.07); };
    const go = (n) => { if (countIn.run !== mine) return; S.hold = n; tick(); if (n) { beep(n); setTimeout(() => go(n - 1), beat * 1000); } else el.play().catch(() => {}); };
    go(4);
  }
  const cancelCount = () => { countIn.run = (countIn.run ?? 0) + 1; S.hold = 0; };

  /* ---------- a short listen while you drag a paused song ---------- */
  function preview(t) {
    if (!el || S.ad) return;
    if (!prefs.scrubMs || S.video?.kind !== 'video' || (!scrub && !el.paused)) return seek(t);
    cancelCount(); t = SX.clamp(t, 0, Math.max(0, duration() - 0.05));
    const first = !scrub; scrub ??= {}; clearTimeout(scrub.timer); scrub.s = t; el.currentTime = t;
    if (first) el.play().catch(() => endPreview());
    tick();
  }
  /** Counted from when it sounds, not from when it was asked for. */
  function previewHeard() { if (!scrub || el.paused || el.seeking) return; clearTimeout(scrub.timer); scrub.timer = setTimeout(endPreview, prefs.scrubMs); }
  function endPreview({ stay = true } = {}) { if (!scrub) return; const { s, timer: x } = scrub; clearTimeout(x); if (stay) { el.pause(); el.currentTime = s; } scrub = null; publish(); }

  /* ---------- the beat, tapped along ---------- */
  let taps = [];
  function tap() {
    if (el.paused || S.video.kind !== 'video') return say('tap-paused');
    const t = heard(), last = taps.at(-1); if (last != null && (t <= last || t - last > 3 * Math.max(1, rate()))) taps = [];
    taps.push(t); if (taps.length > 64) taps.shift();
    const beat = SX.fitTaps(taps); if (beat) { S.beat = beat; save(); publish(); } else say('tap', { n: taps.length });
  }
  const onBeat = (t) => (prefs.snap ? SX.snapBeat(S.beat, t) : t);

  function seek(t) { if (!el || S.ad) return; endPreview(); cancelCount(); el.currentTime = SX.clamp(t, 0, Math.max(0, (duration() || Infinity) - 0.05)); tick(); }
  function setLoop(a, b, { go = false } = {}) {
    const l = SX.fixLoop(a, b, duration()); S.pass = 1; S.capA = null;
    patch({ loopA: l.a, loopB: l.b, loopEnabled: true });
    const to = go ? l.a : SX.intoLoop(el.currentTime, l); if (to != null) seek(to);
  }

  /* ---------- commands ---------- */
  const RUN = {
    patch: (m) => patch(m.practice),
    step({ k, d, fine }) {
      if (S.original) return; const p = S.practice;
      if (k !== 'speed' && !(k === 'key' && p.tapeSpeed) && engine.problem === 'in-use') return;
      if (k === 'speed') patch({ speed: p.speed + (d * (fine ? 1 : 5)) / 100 });
      else if (k === 'tune') patch({ pitchCents: SX.hzToCents(Math.round(SX.centsToHz(p.pitchCents)) + d) });
      else if (p.tapeSpeed) patch({ speed: 2 ** ((Math.round(12 * Math.log2(p.speed)) + d) / 12) });
      else patch({ transpose: p.transpose + d });
    },
    toggle() { if (!el || S.ad) return; if (scrub) return endPreview({ stay: false }); if (S.hold) { cancelCount(); tick(); } else if (el.paused) el.play().catch(() => {}); else el.pause(); },
    seek: (m) => seek(m.s), scrub: (m) => preview(m.s), tap,
    beat({ beat }) { taps = []; S.beat = SX.cleanBeat(beat); save(); publish(); },
    by({ s }) { const l = loop(), t = el.currentTime; seek(l && t >= l.a && t <= l.b ? SX.clamp(t + s, l.a, l.b - 0.1) : t + s); },
    start() { const l = loop(); seek(l && el.currentTime > l.a + 0.4 ? l.a : 0); },
    ab() {
      const t = heard();
      if (S.capA != null) { const a = S.capA; S.capA = null; if (Math.abs(t - a) > 0.3) { const b = onBeat(t); setLoop(a, Math.abs(b - a) > 0.05 || !S.beat ? b : a + 60 / S.beat.bpm); } }
      else if (loop()) patch({ loopEnabled: false }); else S.capA = onBeat(t);
      publish();
    },
    loop() {
      const p = S.practice;
      if (loop()) return patch({ loopEnabled: false });
      if (p.loopA != null && p.loopB != null) return setLoop(p.loopA, p.loopB);
      const i = SX.markAt(S.marks, heard()); if (i >= 0) setLoop(S.marks[i].t, SX.markEnd(S.marks, i, duration()));
    },
    setLoop(m) { if (m.a === null) return patch({ loopA: null, loopB: null, loopEnabled: false }); setLoop(m.a, m.b, { go: !!m.go }); },
    /** a part of the song: loop it; again: stop; extend: add it to the loop */
    sec({ i, extend }) {
      const m = S.marks[i]; if (!m) return; const a = m.t, b = SX.markEnd(S.marks, i, duration()), l = loop(), f = SX.fixLoop(a, b, duration());
      if (extend && l) return setLoop(Math.min(l.a, a), Math.max(l.b, b));
      if (l && Math.abs(l.a - f.a) < 0.1 && Math.abs(l.b - f.b) < 0.1) return patch({ loopEnabled: false });
      setLoop(a, b, { go: true });
    },
    mark() {
      const el_ = prefs.lang === 'el', next = SX.addMark(S.marks, onBeat(heard()), { label: el_ ? 'Σημάδι' : 'Marker', first: el_ ? 'Αρχή' : 'Start', id });
      if (!next) return say('mark-exists');
      const before = S.marks; S.marks = next; save(); publish(); say('marked', { t: heard(), before });
    },
    marks(m) { S.marks = SX.sortMarks(m.marks.map(SX.cleanMark).filter(Boolean)); save(); publish(); },
    lineTime({ i, at }) { const n = { ...S.lineTimes }; if (at === null) delete n[i]; else n[i] = at ?? Math.round(heard() * 10) / 10; S.lineTimes = n; save(); publish(); },
    reset() {
      const before = S.practice, d = SX.defaults(); if (SX.isDefault(before)) return;
      patch({ ...d, loopA: before.loopA, loopB: before.loopB, loopEnabled: before.loopEnabled, trainer: before.trainer, countIn: before.countIn }); say('reset', { before });
    },
    original({ on = !S.original }) { S.original = on; apply(); publish(); },
    volume({ v }) { if (el) { el.volume = SX.clamp(v, 0, 1); if (v > 0) el.muted = false; } },
    saved({ on }) { S.saved = on; save(); publish(); },
    async link({ songId }) {
      const video = S.video?.id; S.song = songId ? await ask({ t: 'song', songId }) : null;
      if (S.video?.id !== video) return; S.match = { decision: S.song ? 'linked' : 'none', songs: [] }; S.lineTimes = {}; save({ link: S.song?.id ?? null, noMatch: !S.song }); publish();
    },
    open: (m) => { flush(); location.assign('/watch?v=' + m.videoId); },
    async next() { const videoId = await ask({ t: 'next' }); if (videoId) RUN.open({ videoId }); else say('queue-empty'); },
    reload: () => location.reload(),
    rematch: () => { if (!S.song) { S.match = null; publish(); findSong(); } }
  };
  function command(m) {
    if (!SX.okForDeck(m)) return;
    const always = m.t === 'open' || m.t === 'next' || m.t === 'reload' || m.t === 'volume';
    if (!always && (!el || !loaded || S.ad || !S.video || S.video.kind === 'short')) return;
    RUN[m.t](m);
  }

  /* ---------- saving ---------- */
  let saving = 0, extra = {};
  /** Kept: a video you changed something on, or a song from the database that you play with Syntax open. Plain watching leaves no trace. */
  function save(more) { S.kept = true; Object.assign(extra, more); clearTimeout(saving); saving = setTimeout(flush, 600); }
  function flush() {
    clearTimeout(saving);
    if (!saving || !S.video || !loaded || !prefs.remember) { saving = 0; return; }
    saving = 0;
    const { id: videoId, title, channel } = S.video, p = { practice: S.practice, marks: S.marks, lineTimes: S.lineTimes, saved: S.saved, beat: S.beat, ...extra }; extra = {};
    if (S.match) p.songId = S.song?.id ?? null;   // for the history; `link` is only what you chose yourself
    if (title) p.title = title; if (channel) p.channel = channel; if (duration()) p.duration = duration();
    ask({ t: 'save', videoId, patch: p });
  }
  function flushPeaks() {
    if (!dirtyPeaks || !peaks || !S.kept || !S.video || !prefs.remember) return;
    dirtyPeaks = false; ask({ t: 'save', videoId: S.video.id, patch: { peaks: SX.packPeaks(peaks) } });
  }
  let playedFrom = 0, played = 0;
  function countTime(end) {
    const now = Date.now(), on = (S.kept || (S.song && ports.size && prefs.remember)) && loaded && el && !el.paused && !S.ad && !scrub;
    if (playedFrom && on) played += Math.min(5, (now - playedFrom) / 1000);
    playedFrom = on ? now : 0;
    if (!S.kept) { if (on && played >= 10) save(); else return; }
    if (S.video && prefs.remember && (played >= 20 || (end && played >= 1))) { ask({ t: 'played', videoId: S.video.id, seconds: played }); played = 0; }
  }

  /* ---------- the waveform ---------- */
  let fresh = [];
  function onlevel(t, level) {
    if (S.ad || !loaded || !duration() || S.video.kind !== 'video') return;
    peaks ??= SX.newPeaks(duration());
    const i = SX.putPeak(peaks, t, level); if (i >= 0) { fresh.push(i, peaks[i]); dirtyPeaks = true; }
  }
  setInterval(() => { if (fresh.length) { post({ t: 'peaks', put: fresh }); fresh = []; } }, 150);

  /* ---------- a new video ---------- */
  const EVENTS = {
    play: () => { arm(); publish(); }, pause: () => { clearTimeout(timer); publish(); }, seeking: () => clearTimeout(timer), seeked: () => { arm(); tick(); previewHeard(); }, playing: () => { arm(); tick(); previewHeard(); }, waiting: () => { clearTimeout(timer); tick(); },
    volumechange: publish,
    /** The song is over: the queue goes on. An advert ends too, on the same element, so check that it is really the song. */
    async ended() {
      if (S.ad || !loaded || loop() || S.hold || S.video?.kind !== 'video' || !duration() || Math.abs(el.duration - duration()) > 1) return;
      const videoId = await ask({ t: 'next' }); if (videoId) RUN.open({ videoId });
    },
    ratechange() {
      const now = el.playbackRate; arm(); tick();
      if (!loaded || S.ad || S.original || Math.abs(now - S.practice.speed) < 0.001) return;
      if (Date.now() - loadedAt < APPLY_WINDOW && reapplied < 3 && ourRate != null) { reapplied++; applySpeed(); return; }   // YouTube reset it
      ourRate = theirRate = now; S.practice = { ...S.practice, ...SX.cleanPractice({ speed: now }) }; save(); publish();                 // you chose it in YouTube's menu
    }
  };
  function bind(video) {
    if (video === el) return; endPreview();
    if (el) for (const e in EVENTS) el.removeEventListener(e, EVENTS[e]);
    el = video;
    if (el) for (const e in EVENTS) el.addEventListener(e, EVENTS[e]);
  }
  async function load(where) {
    endPreview({ stay: false }); countTime(true); flush(); flushPeaks(); cancelCount(); clearTimeout(timer); wave.stop(); taps = [];
    const mine = ++token, short = where.kind === 'short'; loaded = false;
    Object.assign(S, { video: { id: where.id, title: '', channel: '', duration: 0, kind: short ? 'short' : 'video' }, practice: SX.defaults(), marks: [], lineTimes: {}, saved: false, song: null, match: null, beat: null, original: false, pass: 1, capA: null, kept: false });
    peaks = null; dirtyPeaks = false; fresh = []; played = 0; reapplied = 0; saving = 0; extra = {};
    publish();
    if (short) { applySound(); return; }
    const kept = await ask({ t: 'load', videoId: where.id }); if (mine !== token) return;
    const row = kept?.row, shared = kept?.shared;   // shared: the sound that is the same for all
    if (row) { S.practice = { ...SX.defaults(), ...SX.cleanPractice(row.practice) }; S.marks = (row.marks ?? []).map(SX.cleanMark).filter(Boolean); S.lineTimes = row.lineTimes ?? {}; S.saved = !!row.saved; S.beat = SX.cleanBeat(row.beat); S.kept = true; }
    else if (el && !S.ad) S.practice.speed = SX.cleanPractice({ speed: theirRate ?? (ourRate === null ? el.playbackRate : 1) }).speed;   // YouTube's own speed carries on, the last video's practice speed does not
    if (shared) S.practice = { ...S.practice, ...SX.soundPart(SX.defaults()), ...SX.soundPart(shared) };
    if (S.practice.speed !== 1 && (row || shared)) ourRate = S.practice.speed;
    loaded = true; loadedAt = Date.now(); fit(); apply(); publish();
    if (row?.peaks && duration()) { const p = SX.unpackPeaks(row.peaks); if (p.length === SX.newPeaks(duration()).length) { if (peaks) peaks.forEach((v, i) => v > p[i] && (p[i] = v)); peaks = p; sendPeaks(); } }
    if (row) save();   // it moves to the top of the history
    const about = await SXPage.about(where.id); if (mine !== token) return;
    Object.assign(S.video, about); publish();
    await findSong();
  }
  async function findSong() {
    const mine = token, { id: videoId, title, channel } = S.video, open = ports.size > 0; asked = open;
    const found = await ask({ t: 'match', open, video: { id: videoId, title, channel, duration: duration() } }); if (mine !== token || !found) return;
    S.song = found.song; S.match = { decision: found.decision, songs: found.songs, any: found.any, down: found.down }; publish(); if (S.kept && S.song) save();
  }
  /** Length and kind, once the real video (not an ad) is there. */
  function fit() {
    if (!el || S.ad || !S.video || S.video.kind === 'short' || el.readyState < 1) return false;
    const live = SXPage.isLive(el), d = live ? 0 : el.duration || 0;
    if (d === S.video.duration && live === (S.video.kind === 'live')) return false;
    S.video.duration = d; S.video.kind = live ? 'live' : 'video'; return true;
  }
  function look() {
    if (!alive) return;
    if (!chrome.runtime?.id) return retire();
    const where = SXPage.where(), video = SXPage.video(), ad = SXPage.isAd();
    if (video !== el) { bind(video); if (loaded) apply(); }
    if (ad !== S.ad) { S.ad = ad; endPreview({ stay: false }); cancelCount(); if (ad) wave.stop(); else loadedAt = Date.now(); apply(); publish(); }
    if (where.id !== (S.video?.id ?? null)) {
      if (where.id) load(where);
      else { countTime(true); flush(); flushPeaks(); token++; loaded = false; S.video = null; clearTimeout(timer); wave.stop(); applyIdle(); publish(); }
    }
    if (loaded && fit()) { if (peaks && peaks.length !== SX.newPeaks(duration()).length) peaks = null; publish(); }
    if (ports.size && loaded && el && !S.ad) wave.start(el);
    countTime(); face();
  }
  /** Off the watch page the same element may play a miniplayer: give it back its own sound. */
  function applyIdle() { if (el && engine.mode !== 'native') engine.set(el, SX.soundOf(S.practice, { original: true })); }
  function retire() { alive = false; clearTimeout(timer); clearInterval(clock); wave.stop(); button.host.remove(); ports.clear(); }

  const clock = SXPage.watch(look);
  setInterval(tick, 1000); setInterval(flushPeaks, 20000);
  addEventListener('pagehide', () => { countTime(true); flush(); flushPeaks(); });
  /* the click that unlocks sound: any click or key on the page will do */
  for (const e of ['pointerup', 'keydown']) addEventListener(e, () => { if (engine.problem === 'needs-click') setTimeout(applySound, 50); }, true);
  addEventListener('keydown', (e) => {
    const c = alive && SX.keyCommand(e, prefs); if (!c || (c.t !== 'panel' && !S.video)) return;
    e.preventDefault(); e.stopImmediatePropagation(); if (e.repeat && !['step', 'by'].includes(c.t)) return;
    if (c.t === 'panel') ask({ t: 'panel' }); else command(c);
  }, true);

  /* ---------- views ---------- */
  const sendPeaks = (to = ports) => peaks && post({ t: 'peaks', all: SX.packPeaks(peaks) }, to);
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'deck' || port.sender?.id !== chrome.runtime.id) return;
    ports.add(port); port.onMessage.addListener(command);
    port.onDisconnect.addListener(() => { ports.delete(port); if (!ports.size) { wave.stop(); flushPeaks(); } });
    port.postMessage({ t: 'state', state: state() }); sendPeaks([port]); look();
    if (!asked && S.match && !S.song) RUN.rematch();   // now that someone is looking, the catalogue may be asked
  });
  const setPrefs = (p) => { if (p) { prefs = { ...SX.PREFS, ...p }; block(); face(); } };
  chrome.runtime.onMessage.addListener((m, sender) => { if (sender.id === chrome.runtime.id && m?.t === 'prefs') setPrefs(m.prefs); });
  globalThis.syntaxDeck = { S, engine, wave, command, get peaks() { return peaks; } };   // this world is ours alone; the browser checks read it
  ask({ t: 'prefs' }).then((p) => { setPrefs(p); look(); });
})();
