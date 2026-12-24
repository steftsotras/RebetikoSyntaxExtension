/* On RebetikoSyntax the songs play in YouTube's own small frame. This runs inside that frame, only when
   the page around it is RebetikoSyntax, and gives it the same sound engine: key, tuning, speed, EQ.
   The page asks with postMessage; nothing else of the frame is read or changed, and nothing is saved. */
(() => {
  const SITES = [SXSources.site], parentOrigin = location.ancestorOrigins?.[0];
  if (top === self || !SITES.includes(parentOrigin)) return;
  const LIMITS = { semitones: 13, formant: 12, reducer: 1, low: 15, mid: 15, high: 15 };
  const tell = (m) => parent.postMessage({ syntax: 1, ...m }, parentOrigin);
  let want = null, speed = 1, el = null, ad = false, said = '';

  const engine = new SyntaxEngine({ workletUrl: chrome.runtime.getURL('vendor/stretch-worklet.js'), tunerUrl: chrome.runtime.getURL('page/tuner-worklet.js'), onchange: () => report() });
  function report() {
    const m = { t: 'state', mode: engine.mode, problem: engine.problem, rate: el?.playbackRate ?? 1 }, now = JSON.stringify(m);
    if (now !== said) { said = now; tell(m); }
  }
  function apply() {
    if (!el || !want) return;
    if (!ad && Math.abs(el.playbackRate - speed) > 0.001) { el.preservesPitch = true; el.playbackRate = speed; }
    engine.set(el, ad ? SyntaxEngine.NEUTRAL : want).then(report, () => {});
  }
  function look() {
    if (!chrome.runtime?.id) return clearInterval(clock);   // the extension was updated: leave the sound as it is
    const video = SXPage.video() ?? document.querySelector('video'), nowAd = SXPage.isAd();
    if (video === el && nowAd === ad) return;
    if (video !== el) {
      el?.removeEventListener('ratechange', onrate); el = video;
      el?.addEventListener('ratechange', onrate);
    }
    ad = nowAd; apply();
  }
  // YouTube rounds the speed or sets it again for a new video. Ours goes last, but never in a tug of war.
  let tries = 0, since = 0;
  function onrate() {
    if (Date.now() - since > 2000) { since = Date.now(); tries = 0; }
    if (tries++ < 5) apply();
    report();
  }
  const clock = setInterval(look, 500);
  addEventListener('loadedmetadata', () => { look(); apply(); }, true);
  addEventListener('playing', () => apply(), true);
  addEventListener('pointerup', () => { if (engine.problem === 'needs-click') setTimeout(apply, 50); }, true);

  addEventListener('message', (e) => {
    if (e.source !== parent || e.origin !== parentOrigin || e.data?.syntax !== 1) return;
    if (e.data.t === 'hello') return tell({ t: 'ready' });
    if (e.data.t !== 'sound') return;
    const next = {};
    for (const k in LIMITS) { const v = SX.num(e.data[k]) ?? 0; next[k] = SX.clamp(v, k === 'reducer' ? 0 : -LIMITS[k], LIMITS[k]); }
    want = next; speed = SX.clamp(SX.num(e.data.speed) ?? 1, 0.25, 2);
    look(); apply();
  });
  look(); tell({ t: 'ready' });
})();
