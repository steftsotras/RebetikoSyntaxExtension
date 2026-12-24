/* Fine tuning, up to a semitone: plays the sound back slightly slower or faster from a short
   buffer, so the pitch is exact. When the buffer runs out (twice a second at a semitone, every ten seconds at 1 Hz) it moves by a
   whole number of waves, found by comparing the two places, and fades across.
   Measured: within 0.2 cents, where the pitch library lands small shifts up to 30 cents off on low notes. */
const ms = (n) => Math.round((n * sampleRate) / 1000);
const SIZE = 16384, MASK = SIZE - 1;
const NEAR = ms(2), FAR = ms(36), FADE = ms(16), JUMP = [ms(10), ms(32)];

registerProcessor('syntax-tuner', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = [new Float32Array(SIZE), new Float32Array(SIZE)];
    this.at = 0; this.ratio = 1; this.delay = NEAR; this.from = 0; this.fade = 0;
    this.port.onmessage = ({ data }) => { this.ratio = 2 ** (data / 12); };
  }
  /** 4-point interpolation, `delay` samples behind the write head */
  read(b, delay) {
    const x = this.at - delay, i = Math.floor(x), f = x - i;
    const p = b[(i - 1) & MASK], q = b[i & MASK], r = b[(i + 1) & MASK], s = b[(i + 2) & MASK];
    return q + 0.5 * f * (r - p + f * (2 * p - 5 * q + 4 * r - s + f * (3 * (q - r) + s - p)));
  }
  /** how alike the sound is at two delays, over the length of the fade */
  alike(a, b, step) {
    const [l, r] = this.buf; let xy = 0, xx = 1e-9, yy = 1e-9;
    for (let n = 0; n < FADE; n += step) {
      const i = (this.at - a - n) & MASK, j = (this.at - b - n) & MASK, x = l[i] + r[i], y = l[j] + r[j];
      xy += x * y; xx += x * x; yy += y * y;
    }
    return xy / Math.sqrt(xx * yy);
  }
  jump(sign) {
    const d = Math.floor(this.delay); let best = -2, by = JUMP[0];
    const look = (k, step) => { const c = this.alike(d, d + sign * k, step); if (c > best) { best = c; by = k; } };
    for (let k = JUMP[0]; k <= JUMP[1]; k += 4) look(k, 8);
    const about = by; best = -2;
    for (let k = Math.max(JUMP[0], about - 4); k <= Math.min(JUMP[1], about + 4); k++) look(k, 2);
    this.from = this.delay; this.delay += sign * by; this.fade = FADE;
  }
  process([input], [out]) {
    const n = out[0].length, l = input[0], r = input[1] ?? l, [L, R] = this.buf, step = 1 - this.ratio;
    for (let i = 0; i < n; i++) {
      const w = this.at & MASK; L[w] = l ? l[i] : 0; R[w] = r ? r[i] : 0;
      if (!this.fade && step) { if (step > 0 && this.delay > FAR) this.jump(-1); else if (step < 0 && this.delay < NEAR + FADE * -step) this.jump(1); }
      let a = this.read(L, this.delay), b = this.read(R, this.delay);
      if (this.fade) {
        const g = this.fade-- / FADE, k = g * g * (3 - 2 * g);
        a += (this.read(L, this.from) - a) * k; b += (this.read(R, this.from) - b) * k; this.from += step;
      }
      out[0][i] = a; if (out[1]) out[1][i] = b;
      this.delay += step; this.at++;
    }
    return true;
  }
});
