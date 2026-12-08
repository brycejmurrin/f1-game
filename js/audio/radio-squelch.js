/* The engineer squelch's VOICES (#9273 m2, from js/audio/radio-voice.js): the 0.12 s noise
 * buffer, the reused band-pass + gain pool, and one static burst through it. js/audio/radio-voice.js
 * owns the plan (whether, band, durations), the timers and the context it hands in; this file
 * only builds and plays the graph. No globals read; radio-voice.js reads RadioSquelch at call time. */
"use strict";
var RadioSquelch = (function () {
  const SQUELCH_POOL = 2;

  /**
   * One squelch voice pool. `dest(ctx)` names where the gains land (GameAudio's SFX bus, else the
   * context's destination); `lowTier()` shrinks the pool to one voice on a phone.
   */
  function create({ dest: squelchDest, lowTier: lowTierDevice }) {
    let noiseBuf = null, poolCtx = null, poolDest = null;
    const squelchPool = [];   // reused bandpass+gain; BufferSource is one-shot
    /** Silence every voice now and drop its live source. */
    function stop() {
      const ctx = poolCtx;
      const t = ctx && ctx.currentTime != null ? ctx.currentTime : 0;
      for (const v of squelchPool) {
        try { v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(0.0001, t); } catch (e) { /* torn down */ }
        if (v.src) { try { v.src.stop(t); } catch (e) { /* already ended */ } v.src = null; }
        v.busyUntil = t;
      }
    }
    function ensureSquelchPool(ctx) {
      const dest = squelchDest(ctx);
      if (poolCtx === ctx && poolDest === dest && squelchPool.length) return;
      for (const v of squelchPool) {
        try { v.g.disconnect(); } catch (e) { /* gone */ }
        try { v.filt.disconnect(); } catch (e) { /* gone */ }
      }
      squelchPool.length = 0;
      poolCtx = ctx;
      poolDest = dest;
      noiseBuf = null;
      const n = lowTierDevice() ? 1 : SQUELCH_POOL;
      for (let i = 0; i < n; i++) {
        const filt = ctx.createBiquadFilter();
        filt.type = "bandpass";
        const g = ctx.createGain();
        g.gain.value = 0.0001;
        filt.connect(g);
        if (dest) g.connect(dest);
        squelchPool.push({ filt, g, src: null, busyUntil: 0 });
      }
    }
    /** One burst of `durS` seconds through `band` at `volume`; false when nothing played. */
    function burst(ctx, band, durS, volume) {
      try { ensureSquelchPool(ctx); } catch (e) { return false; }
      if (!squelchPool.length) return false;
      const t = ctx.currentTime || 0;
      let v = squelchPool[0];
      for (let i = 1; i < squelchPool.length; i++) {
        if (squelchPool[i].busyUntil <= t) { v = squelchPool[i]; break; }
        if (squelchPool[i].busyUntil < v.busyUntil) v = squelchPool[i];
      }
      try {
        if (!noiseBuf || noiseBuf.sampleRate !== (ctx.sampleRate || noiseBuf.sampleRate)) {
          const sr = ctx.sampleRate || 44100;
          const len = Math.max(1, Math.ceil(sr * 0.12));
          noiseBuf = ctx.createBuffer(1, len, sr);
          const d = noiseBuf.getChannelData(0);
          for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        }
        v.filt.frequency.value = band.freq;
        v.filt.Q.value = band.q;
        if (v.src) { try { v.src.stop(); v.src.disconnect(); } catch (e) { /* reuse */ } }
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        src.connect(v.filt);
        const peak = 0.07 * Math.max(0.15, volume);
        v.g.gain.cancelScheduledValues(t);
        v.g.gain.setValueAtTime(0.0001, t);
        v.g.gain.linearRampToValueAtTime(peak, t + 0.004);
        v.g.gain.exponentialRampToValueAtTime(0.0001, t + durS);
        src.start(t);
        src.stop(t + durS + 0.02);
        v.src = src;
        v.busyUntil = t + durS + 0.05;
      } catch (e) { return false; }
      return true;
    }
    return { burst, stop, size: () => squelchPool.length };
  }

  return { create, SQUELCH_POOL };
})();
Object.freeze(RadioSquelch);
