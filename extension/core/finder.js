/* The lyrics search of a Syntax site: GET /api/lyrics looks in lyrics archives and scores what it finds.
   Asked only when you press the button. */
globalThis.SXFinder = (() => {
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '') || null;
  const fail = (code) => Object.assign(new Error('lyrics search: ' + code), { code });

  /** One set of words with where it came from, or null. */
  function cleanPick(c) {
    const lyrics = typeof c?.lyrics === 'string' ? c.lyrics.replace(/\r\n?/g, '\n').slice(0, 40000).trim() : ''; if (!lyrics) return null;
    let url = null; try { const u = new URL(c.url); if (u.protocol === 'https:' && u.href.length <= 500) url = u.href; } catch { /* no link then */ }
    return { lyrics, url, label: text(c.label ?? c.sourceLabel, 60) };
  }
  function clean(j) {
    if (!Array.isArray(j?.candidates)) throw fail('site');
    const list = j.candidates.slice(0, 6).map((c, i) => { const p = cleanPick(c); return p && { ...p, title: text(c.title, 200), composer: text(c.composer, 200), performer: text(c.performer, 200), year: Number.isInteger(c.year) ? c.year : null, sure: i === 0 && j.confident === true }; }).filter(Boolean);
    return { list, partial: Array.isArray(j.errors) && j.errors.length > 0 };
  }
  function open(site, get = (...a) => fetch(...a)) {
    async function ask(params) {
      let r; try { r = await get(`${site}/api/lyrics?${new URLSearchParams(params)}`, { headers: { accept: 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'manual', signal: AbortSignal.timeout(20000) }); } catch { throw fail('down'); }
      if (r.type === 'opaqueredirect') throw fail('moved');
      if (r.status === 401 || r.status === 403) throw fail('refused');
      if (r.status === 429) throw fail('many');
      if (r.status >= 500) throw fail('down');
      return { status: r.status, body: await r.json().catch(() => null) };
    }
    return {
      async search({ title, composer, performer, year }) {
        const q = { title: String(title).trim().slice(0, 200) }; if (composer) q.composer = composer; if (performer) q.performer = performer; if (year) q.year = year;
        const r = await ask(q); if (r.status !== 200) throw fail('site'); return clean(r.body);
      }
    };
  }
  return { cleanPick, clean, open };
})();
