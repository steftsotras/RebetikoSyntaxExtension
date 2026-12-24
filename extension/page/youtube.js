/* Everything that depends on how YouTube's page is built. None of it is a public API: when
   something stops working after a YouTube change, this is the file to look at. */
globalThis.SXPage = {
  player: () => document.querySelector('#movie_player'),
  video: () => document.querySelector('#movie_player video.html5-main-video'),
  /** 'watch' | 'short' | null, and the id, always from the address */
  where() {
    const id = new URLSearchParams(location.search).get('v');
    if (location.pathname === '/watch' && SX.isVideoId(id)) return { kind: 'watch', id };
    const s = location.pathname.match(/^\/shorts\/([\w-]{11})/);
    return s ? { kind: 'short', id: s[1] } : { kind: null, id: null };
  },
  isAd: () => !!SXPage.player()?.classList.contains('ad-showing'),
  isLive: (video) => video.duration === Infinity,
  isDark: () => document.documentElement.hasAttribute('dark'),
  /** Title and channel. The page's own heading can still be the last video's, so ask oEmbed first. */
  async about(id) {
    try {
      const r = await fetch('/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
      if (r.ok) { const j = await r.json(); return { title: String(j.title ?? ''), channel: String(j.author_name ?? '') }; }
    } catch { /* offline, or a private video: use the page */ }
    const text = (q) => document.querySelector(q)?.textContent.trim() ?? '';
    return { title: text('ytd-watch-metadata h1') || document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, ''), channel: text('ytd-watch-metadata ytd-channel-name a') };
  },
  buttonPlace: () => document.querySelector('ytd-watch-metadata #actions #top-level-buttons-computed'),
  /** Calls back when the address, the video element, or the ad state may have changed. */
  watch(changed) {
    document.addEventListener('yt-navigate-finish', changed);
    addEventListener('popstate', changed);
    document.addEventListener('loadedmetadata', (e) => { if (e.target === SXPage.video()) changed(); }, true);
    let player; const mo = new MutationObserver(changed);
    const look = () => { const p = SXPage.player(); if (p && p !== player) { player = p; mo.disconnect(); mo.observe(p, { attributes: true, attributeFilter: ['class'] }); changed(); } };
    look();
    return setInterval(() => { look(); changed(); }, 1000);   // the safety net
  }
};
