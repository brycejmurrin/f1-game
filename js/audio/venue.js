/* GameAudioVenue: circuit reverb — the venue a track definition maps to, its generated impulse response (cached per venue, cleared on a context rebuild) and the send/return aims. create(host) reads the live context, the engine's reverb nodes and its wet trim. */
"use strict";

var GameAudioVenue = (function () {
  // CIRCUIT REVERB. There was no ConvolverNode anywhere: every circuit sounded
  // like an anechoic chamber, so Monaco between the barriers and Spa in the
  // trees were acoustically identical. The impulse responses are GENERATED, not
  // shipped — a synthetic exponential-decay noise burst is what a reverb tail
  // is, and it costs nothing to download.
  //
  // Character comes from data the circuits already carry: `street: true` (five
  // of them — hard walls a couple of metres away) and `theme`. The Monaco tunnel
  // swell is a second, per-section send: js/audio/tunnel-send.js (#13572), fed
  // the def and the camera kind from here (it taps the SFX bus, not this send).
  const VENUES = Object.freeze({
    street: { decay: 1.9, damp: 3400, level: 0.30 },   // hard walls, close, bright
    modern: { decay: 1.5, damp: 2600, level: 0.18 },   // grandstand bowls, further off
    green:  { decay: 0.9, damp: 1500, level: 0.10 },   // trees absorb; short and dark
    desert: { decay: 1.1, damp: 2200, level: 0.09 },   // open and dry, almost nothing
  });

  // host: { ctx(), convolver(), revSend(), revReturn(), wet(level), now() }. The engine
  // builds and tears down the three reverb nodes with its graph; this reads them live.
  function create(host) {
    let venue = VENUES.modern, venueName = "modern";
    const _irCache = new Map();     // keyed by venue name; ctx-bound, cleared on rebuild
    let aimedRet = null, aimedRetWet = NaN, aimedSend = null, aimedSendV = NaN;   // last aim per node

    /* setVenue(def) — the circuit's acoustics, from the track definition it
     * already carries. Called beside setVoice at race start; safe any time.
     * The mapping lives in audio rather than in game.js because it is an audio
     * decision, not a track one. */
    function setVenue(def) {
      const theme = def && typeof def.theme === "string" ? def.theme : "";
      const key = (def && def.street) ? "street"
        : theme.indexOf("green") === 0 ? "green"
        : theme.indexOf("desert") === 0 ? "desert"
        : theme.indexOf("street") === 0 ? "street"
        : "modern";
      venueName = key;
      venue = VENUES[key] || VENUES.modern;
      if (tunnel()) tunnel().setDef(def);
      apply();
      return key;
    }

    /* An exponentially decaying stereo noise burst — the shape of a real tail.
     * The two channels are INDEPENDENT noise, which is what makes it wide; the
     * same noise in both would just be a mono tail sitting in the middle. */
    function buildIR(ctx, v) {
      const cached = _irCache.get(venueName);
      if (cached) return cached;
      const sr = ctx.sampleRate, len = Math.max(1, Math.floor(sr * v.decay));
      const buf = ctx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        // A one-pole lowpass over the noise IS the damping: high frequencies die
        // away faster than low ones in any real space, and baking it into the IR
        // costs nothing at render time.
        const a = Math.exp((-2 * Math.PI * v.damp) / sr);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          lp = (1 - a) * (Math.random() * 2 - 1) + a * lp;
          d[i] = lp * Math.pow(1 - i / len, 2.5);
        }
      }
      _irCache.set(venueName, buf);
      return buf;
    }

    function tunnel() { return globalThis.GameAudioTunnel || null; }   // loads first in LAZY_AUDIO; absent in VM rigs
    // The tunnel send weighs by the camera kind; setCameraMix() re-runs apply(), so this tracks every cut.
    function feedTunnel() {
      const T = tunnel();
      if (!T) return;
      const sig = globalThis.GameAudioSignal, ga = sig && sig.audio ? sig.audio() : null;
      const mix = ga && typeof ga.cameraMix === "function" ? ga.cameraMix() : null;
      T.setCamera(mix && mix.kind);
    }

    function apply() {
      feedTunnel();
      const ctx = host.ctx(), convolver = host.convolver(), revReturn = host.revReturn();
      // A convolver from another (closed) context takes no buffer built at this one's sample rate (#11118).
      if (!ctx || !convolver || !revReturn || (convolver.context && convolver.context !== ctx)) return;
      // ASSIGN ONLY ON A REAL CHANGE. buildIR is memoised so no AudioBuffer is
      // re-allocated, but assigning ConvolverNode.buffer re-runs the whole impulse
      // response preparation regardless — WebKit rebuilds partitioned FFT kernels
      // over ~91k stereo frames. applyTuneNodes() routes here and a slider fires
      // `input` at frame rate, so one drag reconfigured the render thread ~60x/s.
      const ir = buildIR(ctx, venue);
      if (convolver.buffer !== ir) convolver.buffer = ir;
      // AIM ONLY ON A REAL CHANGE too (#13133): each setTargetAtTime queues an
      // automation event, and a tone-slider drag re-aimed both gains ~60x/s with
      // the same value. Keyed by node identity, so a rebuilt graph re-aims; this
      // module is the only writer of either gain.
      const wet = host.wet(venue.level);
      if (aimedRet !== revReturn || aimedRetWet !== wet) {
        revReturn.gain.setTargetAtTime(wet, host.now(), 0.2);
        aimedRet = revReturn; aimedRetWet = wet;
      }
      // Mute the send when SPACE is off — returning at 0 still fed the convolver.
      const revSend = host.revSend(), send = wet > 0 ? 1 : 0;
      if (revSend && (aimedSend !== revSend || aimedSendV !== send)) {
        revSend.gain.setTargetAtTime(send, host.now(), 0.05);
        aimedSend = revSend; aimedSendV = send;
      }
    }

    function clearCache() { _irCache.clear(); aimedRet = aimedSend = null; }

    function info() {
      const revReturn = host.revReturn();
      return { name: venueName, level: revReturn ? +revReturn.gain.value.toFixed(4) : 0, decay: venue.decay };
    }

    return { setVenue, apply, clearCache, info };
  }

  return { create };
})();
Object.freeze(GameAudioVenue);
