/* The service worker: what is saved (IndexedDB), preferences, the badge and opening the panel.
   Chrome stops it when idle, so nothing important lives in its variables. */
importScripts('core/core.js', 'core/sources.js', 'core/catalog.js', 'core/finder.js');

/* ---------- storage ---------- */
let opening;
const db = () => (opening ??= new Promise((ok, no) => {
  const r = indexedDB.open('syntax', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('videos', { keyPath: 'videoId' }).createIndex('lastOpenedAt', 'lastOpenedAt');
    r.result.createObjectStore('peaks', { keyPath: 'videoId' });
    r.result.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true }).createIndex('videoId', 'videoId');
    r.result.createObjectStore('songs', { keyPath: 'id' });
    r.result.createObjectStore('lists', { keyPath: 'id' });
  };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; ok(r.result); };
  r.onerror = () => { opening = null; no(r.error); };
}));
const wait = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function tx(stores, mode, work) {
  const t = (await db()).transaction(stores, mode), done = new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
  const out = await work(...[stores].flat().map((s) => t.objectStore(s))); await done; return out;
}
const get = (store, key) => tx(store, 'readonly', (s) => wait(s.get(key)));
const all = (store) => tx(store, 'readonly', (s) => wait(s.getAll()));

/* ---------- preferences ---------- */
async function getPrefs() {
  const { prefs } = await chrome.storage.local.get('prefs');
  const p = { ...SX.PREFS, ...SX.cleanPrefs(prefs) };
  p.lang ||= chrome.i18n.getUILanguage().startsWith('el') ? 'el' : 'en';
  return p;
}
async function setPrefs(patch) {
  const { prefs } = await chrome.storage.local.get('prefs');
  await chrome.storage.local.set({ prefs: { ...SX.cleanPrefs(prefs), ...SX.cleanPrefs(patch) } });
  const now = await getPrefs();
  for (const tab of await chrome.tabs.query({ url: 'https://www.youtube.com/*' })) chrome.tabs.sendMessage(tab.id, { t: 'prefs', prefs: now }).catch(() => {});
  return now;
}

/* ---------- songs: a read-only copy, from an import file until the desktop app can answer ---------- */
const DAY = 86400000, seen = new Map();   // video id → its song from the catalogue, until you do something with the video
const catalog = async () => ((await getPrefs()).catalog ? SXCatalog.open(SXSources.catalog) : null);
/** Words you chose from the search stay on their song, whatever the catalogue sends later. */
const withFound = (song, old) => (old?.found ? { ...song, lyrics: old.found.lyrics, found: old.found } : song);
const keep = (song) => tx('songs', 'readwrite', async (s) => { const now = withFound({ ...song, at: Date.now() }, song.found ? null : await wait(s.get(song.id))); await wait(s.put(now)); return now; });
/** A kept copy, renewed once a day when the catalogue answers. */
async function fresh(song, cat) {
  if (!cat || song.from !== 'catalog' || Date.now() - (song.at ?? 0) < DAY) return song;
  const now = await cat.song(song.id).catch(() => null); return now ? keep(now) : song;
}
const brief = ({ id, title, composer, performer, year, sample, videos }) => ({ id, title, composer, performer, year, sample, videoId: videos?.[0] ?? null });
const rowOut = (r, songs) => ({ videoId: r.videoId, title: r.title ?? '', channel: r.channel ?? '', duration: r.duration ?? 0, practice: r.practice, marks: r.marks ?? [], saved: !!r.saved, lastOpenedAt: r.lastOpenedAt, seconds: r.seconds ?? 0, song: songs?.get(r.link ?? r.songId) ?? null });

/** One change at a time: a tab may take the next video while you are adding one. */
let turn = Promise.resolve();
const changeQueue = (change) => (turn = turn.catch(() => {}).then(async () => { const { queue = [] } = await chrome.storage.local.get('queue'), now = change(queue); if (JSON.stringify(now) !== JSON.stringify(queue)) await chrome.storage.local.set({ queue: now }); return now; }));

/** With «the same for all» on, the sound of every video is this one. In order: the next video may load while the last one is still being saved. */
let sharing = Promise.resolve();
const inOrder = (work) => (sharing = sharing.catch(() => {}).then(work));

const DO = {
  /** → { row, shared }: what is kept about the video, and the sound of all of them when that is on. */
  load: ({ videoId }) => inOrder(async () => {
    const prefs = await getPrefs(); if (!prefs.remember) return null;
    const [row, p] = [await get('videos', videoId), await get('peaks', videoId)], { shared } = await chrome.storage.local.get('shared');
    return { row: row ? { ...row, peaks: p?.data } : null, shared: prefs.same && shared ? SX.soundPart(shared) : null };
  }),
  save: (m) => inOrder(() => DO.keep(m)),
  async keep({ videoId, patch: p }) {
    const { remember, same } = await getPrefs(); if (!remember) return false;
    if (same && p.practice) await chrome.storage.local.set({ shared: SX.soundPart(p.practice) });
    if (typeof p.peaks === 'string') return tx(['peaks', 'videos'], 'readwrite', async (s, v) => { if (await wait(v.get(videoId))) await wait(s.put({ videoId, data: p.peaks.slice(0, 400000) })); return true; });
    return tx('videos', 'readwrite', async (s) => {
      const now = Date.now(), row = (await wait(s.get(videoId))) ?? { videoId };
      if (p.practice) row.practice = { ...SX.defaults(), ...row.practice, ...SX.cleanPractice(p.practice), ...(same ? SX.soundPart({ ...SX.defaults(), ...row.practice }) : {}) };   // its own sound waits, untouched
      if (p.beat === null || SX.cleanBeat(p.beat)) row.beat = SX.cleanBeat(p.beat);
      if (Array.isArray(p.marks)) row.marks = p.marks.slice(0, 500).map(SX.cleanMark).filter(Boolean);
      if (p.lineTimes && typeof p.lineTimes === 'object') row.lineTimes = Object.fromEntries(Object.entries(p.lineTimes).filter(([k, v]) => /^\d{1,4}$/.test(k) && SX.num(v) != null));
      if (typeof p.saved === 'boolean') row.saved = p.saved;
      if (p.link === null || typeof p.link === 'string') row.link = p.link;
      if (p.songId === null || typeof p.songId === 'string') row.songId = p.songId;
      if (typeof p.noMatch === 'boolean') row.noMatch = p.noMatch;
      for (const k of ['title', 'channel']) if (typeof p[k] === 'string') row[k] = p[k].slice(0, 300);
      if (SX.num(p.duration)) row.duration = p.duration;
      row.practice ??= SX.defaults(); row.updatedAt = row.lastOpenedAt = now;
      await wait(s.put(row)); return true;
    }).then(async (ok) => { const song = seen.get(videoId); if (song) { seen.delete(videoId); await keep(song); } return ok; });
  },
  async played({ videoId, seconds }) {
    return tx(['videos', 'sessions'], 'readwrite', async (v, s) => {
      const row = await wait(v.get(videoId)); if (!row) return false;
      const now = Date.now(); row.seconds = (row.seconds ?? 0) + seconds; await wait(v.put(row));
      const last = (await wait(s.index('videoId').getAll(videoId))).pop();
      if (last && now - last.endedAt < 10 * 60000) await wait(s.put({ ...last, seconds: last.seconds + seconds, endedAt: now }));
      else await wait(s.add({ videoId, startedAt: now - seconds * 1000, endedAt: now, seconds }));
      return true;
    });
  },
  /** `open`: the popup or the panel is showing, and you have pressed Start, which says what is sent. Only then is the catalogue asked, so it never hears about videos you just watch. */
  async match({ video, open }) {
    const [row, songs, cat] = [await get('videos', video.id), await all('songs'), open && (await getPrefs()).started ? await catalog() : null], any = songs.length > 0 || !!cat; let down = false;
    const ask = (p) => p.catch((e) => { down = true; console.debug('syntax', e.message); return null; });
    if (row?.link) {
      let song = songs.find((s) => s.id === row.link); if (song) song = await fresh(song, cat); else if (cat && (song = await ask(cat.song(row.link)))) await keep(song);
      if (song) return { decision: 'linked', song, songs: [], any: true };
    }
    if (row?.noMatch || !any) return { decision: 'none', song: null, songs: [], any };
    const v = { id: video.id, title: String(video.title ?? '').slice(0, 300), channel: String(video.channel ?? '').slice(0, 300), duration: SX.num(video.duration) ?? 0 };
    let m = SX.findSong(songs, v), song = null;
    if (m.decision === 'exact') song = await fresh(m.songs[0], cat);
    else if (cat) {
      const byVideo = await ask(cat.byVideo(v.id));
      if (byVideo?.length) { m = { decision: byVideo.length === 1 ? 'exact' : 'review', songs: byVideo }; if (byVideo.length === 1) song = byVideo[0]; }
      else if (byVideo) {
        const have = new Set(songs.map((s) => s.id)), more = await ask(cat.byTitle(v.title)); m = SX.findSong([...songs, ...(more ?? []).filter((s) => !have.has(s.id))], v);
        if (m.decision === 'match') { song = m.songs[0]; if (!have.has(song.id)) { song = await ask(cat.song(song.id)); if (!song) m.decision = 'review'; } }
      }
    }
    if (!song && m.decision === 'match') song = m.songs[0];
    if (song) song = withFound(song, songs.find((s) => s.id === song.id));
    if (song?.from === 'catalog' && !song.at) { if (row) await keep(song); else { seen.set(v.id, song); if (seen.size > 50) seen.delete(seen.keys().next().value); } }
    return { decision: m.decision, song, songs: m.songs.map(brief), any, down };
  },
  async song({ songId }) {
    const cat = await catalog(), mine = await get('songs', songId); if (mine) return fresh(mine, cat);
    const song = await cat?.song(songId).catch(() => null); if (song && (await getPrefs()).remember) await keep(song); return song ?? null;
  },
  async search({ q }) {
    const songs = await all('songs'), cat = await catalog(); let down = false;
    const more = cat ? await cat.search(q).catch(() => { down = true; return []; }) : [], mine = SX.searchSongs(songs, q), have = new Set(mine.map((s) => s.id));
    return { songs: [...mine, ...more.filter((s) => !have.has(s.id))].slice(0, 40).map(brief), any: songs.length > 0 || !!cat, down };
  },
  async find({ title, composer, performer, year }) {
    if (!(await getPrefs()).finder) return { error: 'off' };
    try { return await SXFinder.open(SXSources.site).search({ title, composer, performer, year }); } catch (e) { return { error: e.code ?? 'down' }; }
  },
  async keepLyrics({ songId, pick }) {
    const found = SXFinder.cleanPick(pick); if (!found) return false;
    const song = (await get('songs', songId)) ?? [...seen.values()].find((s) => s.id === songId) ?? (await (await catalog())?.song(songId).catch(() => null)); if (!song) return false;
    await keep({ ...song, lyrics: found.lyrics, found }); return true;
  },
  async history() { const [rows, songs] = [await all('videos'), await all('songs')], by = new Map(songs.map((s) => [s.id, brief(s)])); return rows.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 500).map((r) => rowOut(r, by)); },
  async forget({ videoId }) {
    return tx(['videos', 'peaks', 'sessions', 'songs'], 'readwrite', async (v, p, s, songs) => {
      if (!videoId) {
        await Promise.all([v, p, s].map((x) => wait(x.clear())));
        for (const x of await wait(songs.getAll())) if (x.from === 'catalog') await wait(songs.delete(x.id));   // they tell what you practised
        return true;
      }
      const video = await wait(v.get(videoId)); if (!video) return null;
      const kept = { video, peaks: (await wait(p.get(videoId))) ?? null, sessions: await wait(s.index('videoId').getAll(videoId)), song: null };
      await wait(v.delete(videoId)); await wait(p.delete(videoId)); for (const x of kept.sessions) await wait(s.delete(x.id));
      const of = (r) => r.link ?? r.songId, id = of(video), song = id && (await wait(songs.get(id)));   // the catalogue's copy goes with its last video
      if (song?.from === 'catalog' && !(await wait(v.getAll())).some((r) => of(r) === id)) { kept.song = song; await wait(songs.delete(id)); }
      return kept;
    });
  },
  /** What `forget` gave back for one video, unless it was opened again meanwhile. */
  async restore({ kept }) {
    return tx(['videos', 'peaks', 'sessions', 'songs'], 'readwrite', async (v, p, s, songs) => {
      if (await wait(v.get(kept.video.videoId))) return false;
      await wait(v.put(kept.video)); if (kept.peaks) await wait(p.put(kept.peaks)); for (const x of kept.sessions) await wait(s.put(x));
      if (kept.song && !(await wait(songs.get(kept.song.id)))) await wait(songs.put(kept.song)); return true;
    });
  },
  async lists() { return (await all('lists')).map((l) => ({ id: l.id, name: l.name, n: l.songIds.length })); },
  async list({ id }) { const l = await get('lists', id); if (!l) return null; const by = new Map((await all('songs')).map((s) => [s.id, s])); return { name: l.name, songs: l.songIds.map((x) => by.get(x)).filter(Boolean).map(brief) }; },
  async import({ data }) {
    const r = SX.readImport(data); if (r.error) return r;
    await tx(['songs', 'lists'], 'readwrite', async (s, l) => {
      if (!data.sample) {   // your own songs replace the samples
        const gone = new Set((await wait(s.getAll())).filter((x) => x.sample).map((x) => x.id)); for (const id of gone) await wait(s.delete(id));
        for (const x of await wait(l.getAll())) if (x.songIds.length && x.songIds.every((id) => gone.has(id))) await wait(l.delete(x.id));
      }
      for (const x of r.songs) await wait(s.put(x.lyrics ? x : withFound(x, await wait(s.get(x.id))))); for (const x of r.lists) await wait(l.put(x)); });
    return { added: r.songs.length, skipped: r.skipped };
  },
  /** The queue, after an optional change: add (at the end), remove, move, clear. */
  queue: (m) => changeQueue((q) => SX.editQueue(q, m)),
  /** The next video, taken off the queue. */
  async next() { let id = null; await changeQueue((q) => { id = q[0]?.videoId ?? null; return q.slice(1); }); return id; },
  /** `shared`: the sound to start «the same for all» from. */
  prefs: ({ patch, shared }) => (patch ? inOrder(async () => { if (patch.same && shared) await chrome.storage.local.set({ shared: SX.soundPart(shared) }); return setPrefs(patch); }) : getPrefs()),
  badge({ text }, tabId) { if (tabId) { chrome.action.setBadgeText({ tabId, text }); chrome.action.setBadgeBackgroundColor({ tabId, color: '#17734a' }); chrome.action.setBadgeTextColor?.({ tabId, color: '#ffffff' }); } return true; }
};
const FROM_PAGE = new Set(['next', 'load', 'save', 'played', 'match', 'song', 'prefs', 'badge']);

/* ---------- the side panel ---------- */
const panels = new Map();   // window id → the open panel's port; a panel connects again when the worker wakes
chrome.runtime.onConnect.addListener((port) => {
  const m = port.name.match(/^panel:(\d+)$/); if (!m || port.sender?.id !== chrome.runtime.id) return;
  panels.set(+m[1], port); port.onDisconnect.addListener(() => { if (panels.get(+m[1]) === port) panels.delete(+m[1]); });
});
/** Must run straight from the click or key: Chrome refuses open() after any wait. */
function togglePanel(tab) {
  const open = panels.get(tab.windowId);
  if (open) open.postMessage('close'); else chrome.sidePanel.open({ windowId: tab.windowId }).catch((e) => console.debug('panel:', e.message));
}
chrome.commands.onCommand.addListener((name, tab) => { if (name === 'open-panel' && tab) togglePanel(tab); });

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !SX.okForWorker(m)) return;
  const page = !sender.url?.startsWith(chrome.runtime.getURL(''));
  if (m.t === 'panel') { if (sender.tab) togglePanel(sender.tab); return; }
  if (page && (!FROM_PAGE.has(m.t) || (m.t === 'prefs' && m.patch))) return;
  Promise.resolve(DO[m.t](m, sender.tab?.id)).then(reply, (e) => { console.error('syntax', m.t, e); reply(null); });
  return true;
});
chrome.runtime.onInstalled.addListener(() => chrome.storage.local.remove(['catalog', 'site']));   // typed in by hand before 0.2
chrome.runtime.onInstalled.addListener(() => chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }));
