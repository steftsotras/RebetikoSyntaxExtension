/* The waveform, read from captureStream(): a copy of the sound that leaves playback alone and
   ignores the volume. Only loudness is kept. Runs only while the popup or the panel is open. */
globalThis.SXPeaks = class SXPeaks {
  constructor(onlevel) { this.onlevel = onlevel; this.key = null; this.mono = null; }
  static ok(video) { return typeof MediaStreamTrackProcessor === 'function' && typeof video?.captureStream === 'function' && !video.mediaKeys; }

  /** Call often. A stream goes silent when a new video is loaded, so it is opened again per source. */
  start(video) {
    if (!SXPeaks.ok(video) || video.readyState < 3 || video.paused) return;
    const key = video.currentSrc;
    if (this.key === key && this.reader) return;
    this.stop();
    let track;
    try {
      const stream = video.captureStream();
      stream.getVideoTracks().forEach((t) => t.stop());
      track = stream.getAudioTracks()[0];
    } catch { return; }
    if (!track) return;
    this.key = key; this.mono = null; this.track = track;
    this.read(video, (this.reader = new MediaStreamTrackProcessor({ track }).readable.getReader()));
  }
  stop() { this.reader?.cancel().catch(() => {}); this.track?.stop(); this.reader = this.track = this.key = null; }

  async read(video, reader) {
    let l = new Float32Array(0), r = l, peak = 0, since = 0, same = 0, total = 0, heard = 0;
    try {
      for (;;) {
        const { value: f, done } = await reader.read();
        if (done || reader !== this.reader) { f?.close(); return; }
        const n = f.numberOfFrames, two = f.numberOfChannels > 1, hz = f.sampleRate;
        if (l.length !== n) { l = new Float32Array(n); r = new Float32Array(n); }
        f.copyTo(l, { planeIndex: 0, format: 'f32-planar' });
        if (two) f.copyTo(r, { planeIndex: 1, format: 'f32-planar' });
        f.close();
        for (let i = 0; i < n; i++) {
          const a = Math.abs(l[i]), b = two ? Math.abs(r[i]) : a; if (a > peak) peak = a; if (b > peak) peak = b;
          if (two && !(i & 7)) { same += (l[i] - r[i]) ** 2; total += l[i] ** 2 + r[i] ** 2; }
        }
        since += n; heard += n;
        if (since >= hz / 40) { if (!video.paused && !video.seeking) this.onlevel(video.currentTime, peak); peak = since = 0; }
        if (this.mono === null && heard > hz * 5 && total > 1e-3) this.mono = !two || same / total < 0.002;
      }
    } catch { if (reader === this.reader) this.stop(); }
  }
};
