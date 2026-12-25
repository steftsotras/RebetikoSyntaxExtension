/* The Syntax button beside Like and Share. Its own shadow root, so the two styles can't touch. */
globalThis.SXButton = class SXButton {
  constructor(onclick) {
    const el = (t, p = {}, ...kids) => { const e = Object.assign(document.createElement(t), p); e.append(...kids); return e; };
    const svg = (t, a, ...kids) => { const e = document.createElementNS('http://www.w3.org/2000/svg', t); for (const k in a) e.setAttribute(k, a[k]); e.append(...kids); return e; };
    this.host = el('div', { id: 'syntax-practise' });
    this.host.style.cssText = 'display:inline-block;margin-left:8px;flex:none';
    this.label = el('span');
    this.button = el('button', { type: 'button' }, svg('svg', { viewBox: '0 0 26 26', width: 20, height: 20, 'aria-hidden': 'true' },
      svg('circle', { cx: 13, cy: 13, r: 13, fill: 'currentColor' }),
      svg('path', { d: 'M13 5.5A7.5 7.5 0 1 1 5.5 13', fill: 'none', stroke: 'var(--signal)', 'stroke-width': 2.5, 'stroke-linecap': 'round' }),
      svg('circle', { cx: 13, cy: 13, r: 2.5, fill: 'var(--hole)' })), this.label);
    this.button.onclick = onclick;
    this.host.attachShadow({ mode: 'closed' }).append(el('style', { textContent: `
      button{--signal:#5fcf9a;--hole:#fff;display:flex;align-items:center;gap:8px;height:36px;padding:0 14px;border:0;border-radius:18px;background:#0000000d;color:#0f0f0f;font:500 14px/36px Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer}
      button.bare{width:36px;padding:0;justify-content:center}button.bare span{display:none}
      button:hover{background:#0000001a}button.dark{--signal:#17734a;--hole:#0f0f0f;background:#ffffff1a;color:#f1f1f1}button.dark:hover{background:#ffffff33}
      button.blue{--signal:#7cacf8}button.dark.blue{--signal:#0b57d0}
      button:focus-visible{outline:2px solid currentColor;outline-offset:2px}` }), this.button);
  }
  update({ show, text, name, green }) {
    const place = show && SXPage.buttonPlace();
    if (!place) { this.host.remove(); return; }
    if (this.host.parentNode !== place) place.append(this.host);
    if (this.label.textContent !== text) this.label.textContent = text;
    if (this.button.title !== name) { this.button.title = name; this.button.setAttribute('aria-label', name); }
    this.button.classList.toggle('bare', !text);
    this.button.classList.toggle('dark', SXPage.isDark());
    this.button.classList.toggle('blue', !green);
  }
};
