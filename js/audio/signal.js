/* GameAudioSignal: sample analysis and SFX primitives. create({ context, bus, sfxOk, oneShotOk?, now }) uses live service functions; resetContext discards only the context-bound noise cache. */
"use strict";

var GameAudioSignal = (function () {
  // Session-wide blip fire count (all create() hosts). Unit tests that used to
  // count OscillatorNode.start() need this once voices are pooled and started
  // once; the audible path does not read it.
  let blipFireTotal = 0;

  // Dominant period of the loop region, by autocorrelation. Bounded on BOTH
  // axes so this stays a ~10 ms main-thread cost paid once: an 8192-sample
  // window (the loop is steady, so more buys nothing) and lags spanning
  // 50 Hz-800 Hz, which covers any engine recording worth looping.
  function detectPeriod(buf) {
    const d = buf.getChannelData(0), sr = buf.sampleRate;
    const from = Math.floor(d.length * 0.3);
    const n = Math.min(8192, d.length - from);
    if (n < 2048) return 0;
    const x = d.subarray(from, from + n);
    const loLag = Math.max(2, Math.floor(sr / 800)), hiLag = Math.min(n >> 1, Math.ceil(sr / 50));
    // NORMALISED, and then the SHORTEST lag that is nearly as good as the best.
    // Raw autocorrelation octave-errors: a signal periodic at P is also
    // periodic at 2P and 4P, and the longer lags win on plain sum-of-products.
    // Measured on f1_engine.mp3 this picked 335 samples where the true period
    // is ~82 — a 4th subharmonic. PSOLA fed a period 4x too long cuts grains
    // covering eight real cycles, so each grain carries the RECORDING's pitch
    // and the output sings at that instead of the rev it was asked for, which
    // is the exact failure this whole rewrite exists to avoid.
    const score = new Float32Array(hiLag);
    let best = 0;
    for (let lag = loLag; lag < hiLag; lag++) {
      let acc = 0, e1 = 0, e2 = 0;
      for (let i = 0; i + lag < n; i++) { const a1 = x[i], b1 = x[i + lag]; acc += a1 * b1; e1 += a1 * a1; e2 += b1 * b1; }
      const d = Math.sqrt(e1 * e2);
      const v = d > 0 ? acc / d : 0;
      score[lag] = v;
      if (v > best) best = v;
    }
    if (!(best > 0)) return 0;
    const floor = best * 0.9;
    for (let lag = loLag; lag < hiLag; lag++) if (score[lag] >= floor) return lag;
    return 0;
  }
  const _loopMemo = new WeakMap();
  function findStableLoop(buf) {
    const memo = _loopMemo.get(buf);
    if (memo) return memo;
    const r = _findStableLoopUncached(buf);
    _loopMemo.set(buf, r);
    return r;
  }
  function _findStableLoopUncached(buf) {
    const d = buf.getChannelData(0), sr = buf.sampleRate, N = d.length;
    const hopN = Math.max(1, Math.floor(sr * 0.1));
    const zc = [];
    for (let a = 0; a + hopN < N; a += hopN) {
      let c = 0, prev = d[a];
      for (let j = a + 1; j < a + hopN; j++) { const v = d[j]; if ((v >= 0) !== (prev >= 0)) c++; prev = v; }
      zc.push(c);
    }
    const w = Math.round(2.0 / 0.1);                 // ~2s window
    if (zc.length < w + 2) return { start: buf.duration * 0.1, end: buf.duration * 0.9 };
    let bestCV = Infinity, bi = 0;
    for (let i = 0; i + w < zc.length; i++) {
      let m = 0; for (let k = i; k < i + w; k++) m += zc[k]; m /= w;
      if (m <= 0) continue;
      let v = 0; for (let k = i; k < i + w; k++) { const dv = zc[k] - m; v += dv * dv; } v /= w;
      const cv = Math.sqrt(v) / m;
      if (cv < bestCV) { bestCV = cv; bi = i; }
    }
    return { start: bi * 0.1, end: (bi + w) * 0.1 };
  }

  // noiseBurst shapes (q 1 is a fresh BiquadFilter's default), hoisted so a pop allocates none.
  const NOISE_LOWPASS = Object.freeze({ type: "lowpass", q: 1, attack: 0.005 });
  const NOISE_HISS = Object.freeze({ type: "bandpass", q: 1.4, attack: 0.008 });
  const NOISE_SCRAPE = Object.freeze({ type: "bandpass", q: 1.2, attack: 0.02 });

  function create(host) {
    function env(gainNode, t0, peak, attack, decay) {
      const g = gainNode.gain;
      g.cancelScheduledValues(t0);
      g.setValueAtTime(0.0001, t0);
      g.linearRampToValueAtTime(peak, t0 + attack);
      g.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    }

    /* Fixed-size blip voice pool. OscillatorNode is one-shot after stop(), so
       each voice stays alive: start once, envelope the gain, reuse. Overrun
       crackle used to allocate osc+gain on every pop (~5–15 Hz on a sustained
       lift); UI / brake / shift blips share the same pool. Envelope + frequency
       math is unchanged — only the node lifetime differs. */
    const BLIP_POOL = 8;
    const blipVoices = []; // { osc, g, freeAt }
    let blipFired = 0;

    function acquireBlipVoice(t0) {
      let v = null;
      for (let i = 0; i < blipVoices.length; i++) {
        if (blipVoices[i].freeAt <= t0) { v = blipVoices[i]; break; }
      }
      if (!v && blipVoices.length < BLIP_POOL) {
        const osc = host.context().createOscillator();
        const g = host.context().createGain();
        g.gain.value = 0;
        osc.connect(g).connect(host.bus());
        osc.start(0);
        v = { osc, g, freeAt: 0 };
        blipVoices.push(v);
      }
      if (!v) {
        v = blipVoices[0];
        for (let i = 1; i < blipVoices.length; i++) {
          if (blipVoices[i].freeAt < v.freeAt) v = blipVoices[i];
        }
      }
      return v;
    }

    // One-shots also need the context's clock to be moving (engine.js oneShotOk:
    // a suspended context freezes currentTime, so shots queued then all fire at
    // once on resume). A host without it (crowd / unit hosts) falls back to sfxOk.
    const shotOk = () => (host.oneShotOk ? host.oneShotOk() : host.sfxOk());
    function blip(freq, type, peak, attack, decay, slideTo, when) {
      if (!shotOk()) return;
      const t0 = host.now() + (when || 0);
      const dur = attack + decay;
      const v = acquireBlipVoice(t0);
      blipFired++;
      blipFireTotal++;
      v.freeAt = t0 + dur + 0.05;
      const osc = v.osc, g = v.g;
      osc.type = type;
      osc.frequency.cancelScheduledValues(t0);
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      env(g, t0, peak, attack, decay);
      // The exponential envelope stops above zero. Silence the still-running oscillator before reuse.
      g.gain.linearRampToValueAtTime(0, t0 + dur + 0.005);
    }

    function blipStats() {
      return { fired: blipFired, pool: blipVoices.length, poolCap: BLIP_POOL };
    }

    function noiseBuf(seconds) { return noiseBuffer(host.context(), seconds); }

    /* ONE shared white-noise buffer for the one-shots, instead of a fresh
       allocation per hit. noiseBuf() fills every sample with Math.random() on the
       MAIN THREAD, and the one-shots fire while driving: rumble() was
       noise(0.09, 0.05, 320) throttled to every 0.07 s over a kerb (~14
       allocations a second at ~4,800 floats each) until Radio r9 replaced that
       path with a continuous speed-keyed loop (engine.js mutes the one-shot
       while onKerb). thunder() was worse — three calls totalling ~2.9 s, about
       140k Math.random() calls in one synchronous burst, mid-race, at an
       unpredictable moment.

       White noise is stationary, so one buffer played from a RANDOM OFFSET is
       indistinguishable from a freshly-generated one — and two hits in a row
       still differ, which a fixed offset would not give. The looping sources
       keep independent buffers; engine loops reuse theirs within this context,
       while rain in particular needs its own seamless 4 s loop.

       Context-bound like engBuf, so rebuildCtx() must clear it. */
    const NOISE_POOL_S = 3;
    let noisePoolBuf = null;
    // Separate layer keys preserve independent noise even at equal durations.
    // Buffers are immutable after generation; sources remain single-use. Cleared
    // with every new context so a resume rebuild never retains the old PCM.
    const _loopNoise = new Map();
    function loopNoise(name, seconds) {
      let buf = _loopNoise.get(name);
      if (!buf) { buf = noiseBuf(seconds); _loopNoise.set(name, buf); }
      return buf;
    }
    function noisePool() {
      if (!noisePoolBuf) noisePoolBuf = noiseBuf(NOISE_POOL_S);
      return noisePoolBuf;
    }
    function bindNoise(src, needS) {
      if (needS >= NOISE_POOL_S) { src.buffer = noiseBuf(needS); return 0; }
      src.buffer = noisePool();
      return Math.random() * (NOISE_POOL_S - needS);
    }

    /* White-noise one-shots on a fixed filter→gain voice pool, like blip()'s.
       Overrun crackle fires 5–18 pops a second on a lift and each used to build
       source + biquad + gain + an onended closure. Only the BufferSource is new
       per burst now (one-shot after stop()); the previous one is disconnected
       when its voice is reused. Filter type/Q/frequency, envelope and stop time
       are exactly the per-call graph's. A voice is reused only once its last
       burst has finished by the CURRENT clock (a delayed burst must not cut a
       still-sounding one); with all voices busy (pit guns: 16 rattles at once)
       the burst gets the old transient graph, so nothing is ever stolen. Q is
       set every call (a fresh filter's default is 1). */
    const NOISE_VOICES = 8;
    const noiseVoices = []; // { f, g, src, freeAt }
    function acquireNoiseVoice(now) {
      for (let i = 0; i < noiseVoices.length; i++) {
        const v = noiseVoices[i];
        if (v.freeAt <= now) {
          if (v.src) { try { v.src.disconnect(); } catch (e) { /* closed ctx */ } v.src = null; }
          return v;
        }
      }
      const f = host.context().createBiquadFilter();
      const g = host.context().createGain();
      g.gain.value = 0.0001;
      f.connect(g).connect(host.bus());
      const v = { f, g, src: null, freeAt: 0, pooled: noiseVoices.length < NOISE_VOICES };
      if (v.pooled) noiseVoices.push(v);
      return v;
    }
    function noiseBurst(peak, decay, shape, freq, slideTo, when) {
      const now = host.now(), t0 = now + (when || 0);
      const v = acquireNoiseVoice(now);
      v.freeAt = t0 + decay + 0.15;
      const src = host.context().createBufferSource();
      const off = bindNoise(src, decay + 0.15);
      const f = v.f;
      if (!v.pooled) src.onended = () => { src.disconnect(); f.disconnect(); v.g.disconnect(); };
      f.type = shape.type;
      f.Q.value = shape.q;
      f.frequency.cancelScheduledValues(t0);
      f.frequency.setValueAtTime(freq, t0);
      if (slideTo != null) f.frequency.exponentialRampToValueAtTime(slideTo, t0 + decay);
      env(v.g, t0, peak, shape.attack, decay);
      src.connect(f);
      v.src = src;
      src.start(t0, off);
      src.stop(t0 + decay + 0.1);
    }
    function noise(peak, decay, filterFreq, when) {
      if (!shotOk()) return;
      noiseBurst(peak, decay, NOISE_LOWPASS, filterFreq, null, when);
    }
    /* Gear-shift crack (#13716): sawtooth -> bandpass -> gain, a fixed pool
       started once and re-enveloped like the blip voices, so a shift allocates
       no nodes. o: { f0, f1, bp0, bp1, q, peak, attack, dur } (Hz, s). */
    const CRACK_POOL = 2;
    const crackVoices = []; // { osc, f, g, freeAt }
    function crack(o) {
      const t0 = host.now();
      let v = null;
      for (let i = 0; i < crackVoices.length; i++) if (crackVoices[i].freeAt <= t0) { v = crackVoices[i]; break; }
      if (!v && crackVoices.length < CRACK_POOL) {
        const c = host.context(), osc = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
        osc.type = "sawtooth"; f.type = "bandpass"; g.gain.value = 0;
        osc.connect(f).connect(g).connect(host.bus());
        osc.start(0);
        crackVoices.push(v = { osc, f, g, freeAt: 0 });
      }
      if (!v) { v = crackVoices[0]; for (let i = 1; i < crackVoices.length; i++) if (crackVoices[i].freeAt < v.freeAt) v = crackVoices[i]; }
      v.freeAt = t0 + o.dur + 0.05;
      const fr = v.osc.frequency, bp = v.f.frequency;
      fr.cancelScheduledValues(t0); fr.setValueAtTime(o.f0, t0); fr.exponentialRampToValueAtTime(o.f1, t0 + o.dur);
      v.f.Q.value = o.q;
      bp.cancelScheduledValues(t0); bp.setValueAtTime(o.bp0, t0); bp.exponentialRampToValueAtTime(o.bp1, t0 + o.dur);
      env(v.g, t0, o.peak, o.attack, o.dur);
    }
    // A falling band-passed hiss: a wastegate rounds off as its pressure goes.
    function hiss(peak, decay, f0, f1) {
      if (!shotOk() || !(peak > 0)) return;
      noiseBurst(peak, decay, NOISE_HISS, f0, f1, 0);
    }
    function scrapeNoise(peak, decay) {
      if (!shotOk()) return;
      noiseBurst(peak, decay, NOISE_SCRAPE, 2600, null, 0);
    }

    return { env, blip, crack, crackPool: () => crackVoices.length, blipStats, noiseBuf, loopNoise, noisePool, bindNoise, noise, hiss, scrapeNoise,
      noisePoolSeconds: NOISE_POOL_S,
      resetContext() {
        noisePoolBuf = null;
        _loopNoise.clear();
        for (let i = 0; i < blipVoices.length; i++) {
          const v = blipVoices[i];
          try { v.osc.disconnect(); } catch (e) { /* closed ctx */ }
          try { v.g.disconnect(); } catch (e) { /* closed ctx */ }
        }
        blipVoices.length = 0;
        for (let i = 0; i < crackVoices.length; i++) {
          for (const n of [crackVoices[i].osc, crackVoices[i].f, crackVoices[i].g]) { try { n.disconnect(); } catch (e) { /* closed ctx */ } }
        }
        crackVoices.length = 0;
        for (let i = 0; i < noiseVoices.length; i++) {
          const v = noiseVoices[i];
          for (const n of [v.src, v.f, v.g]) { try { if (n) n.disconnect(); } catch (e) { /* closed ctx */ } }
        }
        noiseVoices.length = 0;
      },
    };
  }
  // White noise on ctx: the one filler crowd.js, rivals.js and the SFX pool share.
  function noiseBuffer(ctx, seconds = 1) {
    const sr = ctx.sampleRate || 44100;
    const len = Math.ceil(sr * seconds);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }
  // THE low-tier device test for js/audio (#7111): a phone, or the memory-safe tier.
  // crowd, engine, radio-voice and rivals each carried this copy. `glx` is a seam
  // for tests; callers pass nothing and read the live GLX facade lazily
  // (`isMobile` is decided at glx init, after this file evaluates).
  // soundtrack.js and voice-pack.js size DECODED-PCM budgets and follow `isMobile`
  // alone on purpose: a phone has the memory ceiling whatever GRAPHICS says.
  function lowTier(glx) {
    try {
      if (glx === undefined) glx = typeof GLX !== "undefined" ? GLX : null;
      return !!(glx && glx.isMobile);
    } catch (e) { return false; }
  }
  // The crowd/ERS 0..1 clamp (unary plus; NaN and anything not > 0 become 0).
  // engine.js keeps its own: M4.clamp, and Number.isFinite so a NaN is 0.
  function clamp01(x) {
    x = +x;
    if (!(x > 0)) return 0;
    if (x > 1) return 1;
    return x;
  }
  // One setTargetAtTime aim. The copies drifted, so each caller passes its
  // cache key and which epsilon actually applies:
  //   abs       skip when |Δ| < abs (crowd, rivals' first gate, ers with no rel, aimGain)
  //   rel       skip when |Δ| <= |target| * rel (ers with rel, engine aimParam)
  //   eps       rivals' second gate: |Δ| < max(eps.abs, eps.rel * |target|), and a
  //             target of exactly 0 always passes this gate
  //   relFloor  aimGainRel: target !== 0 and |Δ| <= max(1e-4, |target| * relFloor)
  //   gain      cache on the node, write node.gain; a missing node returns
  //   bare      no guard (engine aimParam still throws on a missing param)
  function aim(param, target, t, tau, opts) {
    const o = opts || {};
    if (o.gain) {
      if (!param) return;
    } else if (!o.bare) {
      if (!param || typeof param.setTargetAtTime !== "function") return;
    }
    const prev = param[o.key];
    if (prev === target || (prev !== undefined && aimClose(prev, target, o))) return;
    const dest = o.gain ? param.gain : param;
    dest.setTargetAtTime(target, t, tau);
    param[o.key] = target;
  }
  function aimClose(prev, target, o) {
    const d = Math.abs(prev - target);
    if (o.abs != null && d < o.abs) return true;
    if (o.rel != null && d <= Math.abs(target) * o.rel) return true;
    const eps = o.eps;
    if (eps && target !== 0 && d < Math.max(eps.abs, eps.rel * Math.abs(target))) return true;
    if (o.relFloor != null && target !== 0 && d <= Math.max(1e-4, Math.abs(target) * o.relFloor)) return true;
    return false;
  }
  /** Live GameAudio handle, or null. Read at each call — never cache across stub→real swap. */
  function audio() {
    return typeof GameAudio !== "undefined" && GameAudio ? GameAudio : null;
  }
  /** Hand a layer's hooks to the engine, or queue them on the stub for adoptAudioLayers() at engine eval. One row per
   *  name. radio-voice.js keeps its own copy: it queues on the stub only, never on a plain fake. */
  function publishLayer(name, hooks) {
    const ga = audio();
    if (!ga) return;
    if (typeof ga.registerLayer === "function") { ga.registerLayer(name, hooks); return; }
    const q = ga._layerQueue || (ga._layerQueue = []), row = { name, hooks };
    const at = q.findIndex((r) => r && r.name === name);
    if (at >= 0) q[at] = row; else q.push(row);
  }
  return {
    create, detectPeriod, findStableLoop, lowTier, noiseBuffer, clamp01, aim, audio, publishLayer,
    blipFireTotal() { return blipFireTotal; },
  };
})();
Object.freeze(GameAudioSignal);
