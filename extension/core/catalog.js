/* A read-only connection to a song catalogue on Supabase (its address is in sources.js).
   Only ever reads two public tables: songs and song_media. Used by the worker and by the tests. */
globalThis.SXCatalog = (() => {
  const FIELDS = 'id,title,composer,original_performer,year,original_key,rhythm', FULL = FIELDS + ',lyrics_content,song_media(url)';
  const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

  /** A catalogue row in the shape of an imported song, cleaned the same way. */
  function toSong(r) {
    const videos = (r?.song_media ?? []).map((m) => String(m.url ?? '').match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})(?![\w-])/)?.[1]).filter(Boolean);
    const song = SX.readImport({ format: 'syntax-songs', version: 1, songs: [{ id: r?.id, title: r?.title, composer: r?.composer, performer: r?.original_performer, year: r?.year, key: r?.original_key, rhythm: r?.rhythm, lyrics: r?.lyrics_content, videos }] }).songs?.[0];
    return song ? { ...song, from: 'catalog' } : null;
  }
  /** The words of a title worth looking for: the longest, without their Greek endings. */
  const stems = (title) => [...new Set(SX.titleWords(title).filter((w) => w.length >= 4 && !/^\d+$/.test(w)).sort((a, b) => b.length - a.length).slice(0, 8).map((w) => (w.length >= 6 ? w.slice(0, -2) : w)))];

  function open({ url, key }, get = (...a) => fetch(...a)) {
    async function rows(path, params) {
      const r = await get(`${url}/rest/v1/${path}?${new URLSearchParams(params)}`, { headers: { apikey: key }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(7000) });
      if (!r.ok) throw Object.assign(new Error('catalogue: ' + r.status), { status: r.status });
      const j = await r.json(); if (!Array.isArray(j)) throw new Error('catalogue: unexpected answer'); return j;
    }
    const songs = (list) => list.map(toSong).filter(Boolean);
    return {
      /** songs that have this video among their recordings */
      async byVideo(id) {
        if (!SX.isVideoId(id)) return [];
        const found = songs((await rows('song_media', { select: `songs(${FULL})`, url: `like.*${id.replace(/_/g, '\\_')}*`, limit: 10 })).map((m) => m.songs));
        return [...new Map(found.filter((s) => s.videos.includes(id)).map((s) => [s.id, s])).values()];
      },
      /** candidates for a video's title, without lyrics; SX.findSong ranks them */
      async byTitle(title) { const w = stems(title); return w.length ? songs(await rows('songs', { select: FIELDS, or: `(${w.map((x) => `title_normalized.ilike.*${x}*`).join(',')})`, limit: 400 })) : []; },
      /** every word somewhere in the title, the composer or the singer */
      async search(q) {
        const w = SX.fold(q).split(' ').filter((x) => x.length > 1).slice(0, 6); if (!w.length) return [];
        const some = (f, x) => `${f}.ilike.*${x}*`, long = [...w].sort((a, b) => b.length - a.length).slice(0, 2).map((x) => accents(x.length >= 6 ? x.slice(0, -1) : x));
        // two wide nets, by title and by people; SX.searchSongs then checks every word
        const nets = await Promise.all([rows('songs', { select: FIELDS, or: `(${w.map((x) => some('title_normalized', x)).join(',')})`, order: 'title', limit: 400 }),
          rows('songs', { select: FIELDS, or: `(${long.flatMap((x) => [some('composer', x), some('original_performer', x)]).join(',')})`, order: 'title', limit: 1000 })]);
        const hits = SX.searchSongs([...new Map(nets.flatMap(songs).map((s) => [s.id, s])).values()], q); if (!hits.length) return hits;
        // and their recordings, so that they can be played
        const full = new Map(songs(await rows('songs', { select: 'id,title,song_media(url)', id: `in.(${hits.map((s) => s.id).join(',')})` })).map((s) => [s.id, s.videos]));
        return hits.map((s) => ({ ...s, videos: full.get(s.id) ?? [] }));
      },
      song: async (id) => (UUID.test(id) ? songs(await rows('songs', { select: FULL, id: 'eq.' + id }))[0] ?? null : null)
    };
  }
  /** Names keep their accents in the catalogue: any vowel, and the final σ, may be written another way. `_` is one letter. */
  const accents = (w) => w.replace(/[αεηιουωσ]/g, '_');
  return { toSong, stems, open };
})();
