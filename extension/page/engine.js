/* The sound path: the page's own <video> → fine tuning → pitch → reducer → EQ → limiter → speakers.
   Three states. native: never attached, Chrome's own path. dry: attached, straight through.
   wet: through the pitch worklet. Attaching happens once, only when a sound change is asked for,
   and only after the audio context really runs: attaching to a stopped one would silence the video. */
globalThis.SyntaxEngine = class SyntaxEngine {
  static NEUTRAL = { semitones: 0, formant: 0, reducer: 0, low: 0, mid: 0, high: 0 };
  static AROUND = 0.006 + 0.019;   // limiter look-ahead, and the tuner's buffer on average

  constructor({ workletUrl, tunerUrl, blockMs = 80, onchange = () => {} }) {
    Object.assign(this, { workletUrl, tunerUrl, blockMs, onchange });
    this.mode = 'native';
    this.problem = null;          // null | 'needs-click' | 'in-use' | 'protected' | 'failed'
    this.want = { ...SyntaxEngine.NEUTRAL };
    this.latency = 0;
    this.graphs = new WeakMap();  // video element → its source node; an element can be attached once, ever
  }

  get wantsSound() { return Object.keys(SyntaxEngine.NEUTRAL).some((k) => this.want[k] !== 0); }
  /** seconds the sound lags the picture right now */
  get delay() { return this.mode === 'wet' ? this.latency : 0; }

  /** Ask for a sound. Attaches if it has to. Safe to call as often as you like. */
  async set(video, values) {
    Object.assign(this.want, values);
    if (!video) return this.mode;
    if (this.mode === 'native' && !this.wantsSound) return this.report(null);
    if (!this.graphs.has(video) && !(await this.attach(video))) return this.mode;
    this.applyValues();
    return this.route();
  }

  report(problem) {
    if (problem !== this.problem) { this.problem = problem; this.onchange(); }
    return this.mode;
  }

  async attach(video) {
    if (this.attaching) return this.attaching;
    this.attaching = this.tryAttach(video).finally(() => (this.attaching = null));
    return this.attaching;
  }

  async tryAttach(video) {
    if (video.mediaKeys) { this.report('protected'); return false; }
    try {
      this.pending = video;
      if (!this.ctx) {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
        // the click came, but the sound device took its time: carry on as soon as it runs
        this.ctx.addEventListener('statechange', () => { if (this.ctx.state === 'running' && this.problem === 'needs-click') this.set(this.pending, {}); });
      }
      if (this.ctx.state !== 'running') {
        // resume() stays pending until the page has had a click, so don't wait on it for ever
        await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 400))]);
      }
      if (this.ctx.state !== 'running') { this.report('needs-click'); return false; }
      await (this.built ??= this.build());
      // "running" can come before the sound device does. Attached to a clock that stands still, the video would freeze.
      const from = this.ctx.currentTime, until = Date.now() + 10000;
      while (this.ctx.currentTime === from) { if (Date.now() > until) this.report('failed'); await new Promise((r) => setTimeout(r, 20)); }   // said after 10 s, taken back if it starts
    } catch (e) {
      this.built = null;
      console.debug('[syntax] audio could not start:', e);
      this.report('failed');
      return false;
    }
    let source;
    try { source = this.ctx.createMediaElementSource(video); } catch (e) {
      this.report(e.name === 'InvalidStateError' ? 'in-use' : 'failed');
      return false;
    }
    source.connect(this.dry);      // from this line on the video sounds through us
    if (this.mode === 'wet') source.connect(this.tuner);   // YouTube swapped the element: same route as before
    else this.mode = 'dry';
    this.graphs.set(video, source);
    this.source?.disconnect();
    this.source = source;
    this.report(null);
    this.onchange();
    return true;
  }

  async build() {
    const c = this.ctx, gain = (v = 1) => { const g = c.createGain(); g.gain.value = v; return g; };
    await Promise.all([this.workletUrl, this.tunerUrl].map((u) => c.audioWorklet.addModule(u)));
    this.tuner = new AudioWorkletNode(c, 'syntax-tuner', { outputChannelCount: [2] });
    const { node, call } = await SyntaxEngine.stretchNode(c);
    this.stretch = node; this.call = call;
    await call('configure', { blockMs: this.blockMs });
    this.latency = (await call('latency')) + SyntaxEngine.AROUND;

    this.dry = gain(1); this.wet = gain(0); this.seam = gain(1);
    // mid/side matrix for the vocal reducer: L' = ll·L + rl·R, R' = rr·R + lr·L
    const split = c.createChannelSplitter(2), merge = c.createChannelMerger(2);
    this.ll = gain(1); this.rr = gain(1); this.rl = gain(0); this.lr = gain(0);
    split.connect(this.ll, 0).connect(merge, 0, 0);
    split.connect(this.rl, 1).connect(merge, 0, 0);
    split.connect(this.rr, 1).connect(merge, 0, 1);
    split.connect(this.lr, 0).connect(merge, 0, 1);
    const band = (type, frequency, Q) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = frequency; if (Q) b.Q.value = Q; return b; };
    this.low = band('lowshelf', 200); this.mid = band('peaking', 1000, 0.9); this.high = band('highshelf', 4500);
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.1;
    // Chrome's compressor adds make-up gain: (1 / full-range gain) ^ 0.6. Take it out again.
    const trim = gain(10 ** (-(1 - 1 / 20) * 0.6 / 20));
    this.tuner.connect(node).connect(split);
    merge.connect(this.low).connect(this.mid).connect(this.high).connect(limiter).connect(trim).connect(this.wet).connect(this.seam);
    this.dry.connect(this.seam);
    this.seam.connect(c.destination);
    c.onstatechange = () => { if (c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {}); };
    return true;
  }

  /** The main-thread half of the library's own node: numbered requests over the port. */
  static stretchNode(ctx) {
    return new Promise((resolve, reject) => {
      const node = new AudioWorkletNode(ctx, 'signalsmith-stretch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      const waiting = new Map(); let id = 0;
      const call = (method, ...args) => new Promise((r) => { waiting.set(++id, r); node.port.postMessage([id, method, ...args]); });
      const late = setTimeout(() => reject(new Error('pitch worklet did not start')), 8000);
      node.onprocessorerror = () => reject(new Error('pitch worklet stopped'));
      node.port.onmessage = ({ data: [key, value] }) => {
        if (key === 'ready') { clearTimeout(late); resolve({ node, call }); }
        else if (waiting.has(key)) { waiting.get(key)(value); waiting.delete(key); }
      };
    });
  }

  applyValues() {
    const { semitones, formant, reducer, low, mid, high } = this.want, now = this.ctx.currentTime;
    // up to a semitone (all of tuning) the exact tuner does it alone; beyond that the library takes the whole steps
    const whole = Math.abs(semitones) < 1.02 ? 0 : Math.round(semitones);
    this.tuner.port.postMessage(semitones - whole);
    this.call('schedule', { active: true, semitones: whole, formantSemitones: formant, formantCompensation: false });
    const to = (p, v) => p.setTargetAtTime(v, now, 0.02);
    to(this.ll.gain, 1 - reducer / 2); to(this.rr.gain, 1 - reducer / 2);
    to(this.rl.gain, -reducer / 2); to(this.lr.gain, -reducer / 2);
    to(this.low.gain, low); to(this.mid.gain, mid); to(this.high.gain, high);
  }

  /** Move between dry and wet with a short dip. A crossfade would comb: the two are offset in time. */
  route() {
    this.routing = (this.routing ?? Promise.resolve()).then(() => this.switchTo(this.wantsSound ? 'wet' : 'dry'));
    return this.routing.then(() => this.mode);
  }

  async switchTo(mode) {
    if (mode === this.mode) return;
    const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000)), FADE = 0.015;
    const ramp = (v) => { const g = this.seam.gain, t = this.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(v, t + FADE); };
    if (mode === 'wet') { this.source.connect(this.tuner); await sleep(this.latency + 0.03); }  // let it fill first
    ramp(0); await sleep(FADE + 0.01);
    this.dry.gain.value = mode === 'dry' ? 1 : 0;
    this.wet.gain.value = mode === 'wet' ? 1 : 0;
    ramp(1);
    if (mode === 'dry') { this.source.disconnect(this.tuner); this.call('schedule', { active: false }); }
    this.mode = mode;
    this.onchange();
  }

  async setBlock(ms) {
    this.blockMs = ms;
    if (!this.call) return;
    await this.call('configure', { blockMs: ms });
    this.latency = (await this.call('latency')) + SyntaxEngine.AROUND;
    this.onchange();
  }

  /** Dip the sound for a loop seam. */
  duck(seconds = 0.005) {
    if (this.mode === 'native') return;
    const g = this.seam.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + seconds); g.linearRampToValueAtTime(1, t + seconds * 3);
  }
};
