"use strict";
/* RivalAudio — the field around you, reduced to the player's TRACK frame.
 * The collector still does the track maths. The sound of that field — the
 * rival engine-note pool and the field-contact pool — lives here too.
 * GameAudio keeps the flat names (setRivals, fieldContact) and forwards.
 *
 * Track frame on purpose: `c.x` is already lateral metres (+right) and `c.s`
 * arc metres, so "alongside on your left" needs no heading convention to get
 * backwards. Fixed slots filled by bounded insertion: this runs beside
 * setEngine every frame, and map().sort().slice() would hand the GC 21 objects
 * a frame to keep the four that survive.
 *
 * VOICES STAY WITH THEIR CAR. Each row carries `slot`, the index of the
 * engine.js voice that plays it, and that index is bound to the CAR for as long
 * as the car stays in the voiced set. It was the distance rank: two rivals
 * swapping places behind you swapped voices, so their pans glided across each
 * other and each note jumped by the slot detune delta (up to 46 cents) exactly
 * when they were side by side. Now a voice is reassigned only when a car
 * leaves the nearest SLOTS and another takes its place.
 *
 * PASS-BY POOL. The whoosh of a car going past: a fixed SLOTS loop of noise →
 * lowpass → gain → stereo panner, built once in attach() and aimed every
 * collect() with setTargetAtTime. No node is created on the hot path. Steal
 * by distance — the same slot binding as the collector.
 *
 * ENGINE-NOTE POOL + FIELD-CONTACT POOL (engineVoices). Built from
 * GameAudio.startEngine, started and torn down with that graph. Contact
 * voices are mobile 2 / desktop 3; engine notes are mobile 2 / desktop 4.
 * GameAudio still owns the player engine, the buses, and aimGain / env.
 */
var RivalAudio = (() => {
  const SLOTS = 4;
  // Engine voices are 2 on mobile / 4 on desktop (RIVAL_VOICES_DESKTOP / _MOBILE below).
  // Binding cars to slots 0..3 on a phone made setRivals fall back to rank and
  // swap voices when two out-of-range cars traded places (BUGS M32). Cap the
  // car→slot map to the live engine count; pass-by whoosh still uses SLOTS.
  function gameAudio() {
    return typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
  }
  const AUDIO_LAYER_KEY = typeof Symbol !== "undefined" && Symbol.for ? Symbol.for("apex.audioLayer") : null;
  function publishAudioLayer(name, hooks) {
    const ga = gameAudio();
    if (ga && typeof ga.registerLayer === "function") ga.registerLayer(name, hooks);
    else if (ga) {
      const q = ga._layerQueue || (ga._layerQueue = []);
      let at = -1;
      for (let i = 0; i < q.length; i++) if (q[i].name === name) { at = i; break; }
      const row = { name: name, hooks: hooks };
      if (at >= 0) q[at] = row; else q.push(row);
    }
  }
  function engineVoiceCap() {
    try {
      const ga = gameAudio();
      if (ga && typeof ga.rivalVoiceCount === "function") {
        const n = ga.rivalVoiceCount() | 0;
        if (n > 0) return Math.min(SLOTS, n);
      }
    } catch (e) { /* stub / mid-teardown */ }
    if (typeof GameAudioSignal !== "undefined" && GameAudioSignal && GameAudioSignal.lowTier && GameAudioSignal.lowTier()) return 2;
    return SLOTS;
  }
  // One pair for both pools: the pass-by whoosh and the engine-note pool
  // (setEngineRivals) share the range and the roll-off, so a car fades out of
  // both at the same edge instead of winking off one first.
  const RANGE = 150;             // metres; past this a rival is inaudible anyway
  const REF = 6;                 // metres inside which a pass-by is at full level
  const SPEED_OF_SOUND = 343;
  const PAN_MAX = 0.85;
  const GAIN_PEAK = 0.07;
  const BEHIND = 0.78;
  const ROLLOFF = 1.15;

  // Distance roll-off and the behind factor, shared by passByGain and the
  // engine-note pool (setEngineRivals).
  function passByNear(d) { return REF / (REF + ROLLOFF * Math.max(0, d - REF)); }
  function passByBehind(arc) { return arc < 0 ? BEHIND : 1; }
  // FRONT TO BACK (#15053). A car behind you is heard round the back of your own
  // head and car: its top end goes. A factor on the voice's lowpass cutoff — 1
  // from dead ahead to level with you, easing to REAR_CUT dead astern. Smooth
  // with zero slope at level, so a car drawing alongside never steps in tone.
  const REAR_CUT = 0.5;
  function rearCutoff(lat, arc) {
    const w = Math.max(0, Math.min(1, -arc / Math.max(3, Math.hypot(lat, arc))));
    return 1 - (1 - REAR_CUT) * w * w * (3 - 2 * w);
  }
  function passByGain(dist, arc) {
    const d = +dist || 0;
    if (!(d < RANGE) || d < 0) return 0;
    return GAIN_PEAK * passByNear(d) * passByBehind(arc);
  }
  function passByDoppler(approach) {
    const closing = Math.max(-90, Math.min(90, +approach || 0));
    return Math.max(0.80, Math.min(1.25, SPEED_OF_SOUND / (SPEED_OF_SOUND - closing)));
  }
  function rivalPanPlayerFrame(lat, arc) {
    return PAN_MAX * Math.max(-1, Math.min(1, (+lat || 0) / Math.max(3, Math.abs(+arc || 0) + 3)));
  }
  // URL labs (?lab=a,b): read once at module eval. No store key.
  // Absent/garbled → false. Used for the OFF switch below (noRivalEps).
  function labOn(name) {
    try {
      if (typeof location === "undefined" || !location) return false;
      const v = new URLSearchParams(location.search).get("lab");
      return !!v && v.split(",").some((s) => s.trim() === name);
    } catch (e) { return false; }
  }
  // Pass-by aim epsilon — ON BY DEFAULT (was the opt-in LAB rivalEps; perf hunt
  // 7/9 measured 639 → 26 setTargetAtTime over 600 drift frames, ~9.2 → ~1.3
  // calls/frame). Thresholds sit under the level / pitch / image JNDs below.
  // Off switch for one release: ?lab=noRivalEps
  // A slow drift re-aims only when the target moved past a per-param threshold.
  // The cache holds the LAST ISSUED target, so drift accumulates until it
  // crosses (error bounded by the threshold), and a large step issues at once.
  // A target of exactly 0 always lands (a voice going silent).
  const EPS_ON = !labOn("noRivalEps");
  // gain: 3 % relative ≈ 0.26 dB, well under the ~1 dB level JND; the 5e-4 floor
  // is -66 dBFS, inaudible under the engine (GAIN_PEAK 0.07 ≈ -23 dBFS).
  const EPS_GAIN = { abs: 5e-4, rel: 0.03 };
  // playbackRate: 0.5 % ≈ 8.6 cents. Pitch JND is ~5-10 cents for pure tones and
  // far coarser for lowpassed noise; the whoosh has no tonal partials.
  const EPS_RATE = { abs: 0, rel: 0.005 };
  // pan: 0.01 of the ±1 equal-power pan ≈ 0.9° of image shift, under the ~1-2°
  // minimum audible angle for frontal sources (coarser at the sides).
  const EPS_PAN = { abs: 0.01, rel: 0 };
  // lowpass cutoff: 1 % ≈ 17 cents of corner; the spectral-edge JND on
  // broadband noise is ~3-5 %.
  const EPS_CUT = { abs: 0, rel: 0.01 };
  // One frozen opts object per epsilon, built once: applyPassBy aims four params
  // per voiced slot per frame, and a literal per call handed each one to the GC.
  // GameAudioSignal.aim only reads its opts.
  function aimOpts(eps) { return Object.freeze({ key: "_apexPassTgt", abs: 1e-4, eps: EPS_ON ? eps : undefined }); }
  const AIM_PLAIN = Object.freeze({ key: "_apexPassTgt", abs: 1e-4, eps: undefined });
  const AIM_GAIN = aimOpts(EPS_GAIN), AIM_RATE = aimOpts(EPS_RATE), AIM_PAN = aimOpts(EPS_PAN), AIM_CUT = aimOpts(EPS_CUT);
  function aimParam(param, target, t, tau, opts) {
    GameAudioSignal.aim(param, target, t, tau, opts || AIM_PLAIN);
  }
  const slots = Array.from({ length: SLOTS },
    () => ({ lat: 0, arc: 0, wx: null, wz: null, rev: 0, approach: 0, relativeSpeed: 0, dist: 0, voice: "", slot: 0, car: null, net: false, key: -1 }));
  const _wScratch = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
  // Reused [x, z] — callers copy the numbers before the next collect()/emitFieldSfx.
  const _xzOut = [0, 0];
  function worldXZ(track, s, x) {
    if (!track || s == null || typeof Tracks === "undefined" || !Tracks.sample) return null;
    Tracks.sample(track, s, _wScratch);
    _xzOut[0] = _wScratch.p[0] + _wScratch.r[0] * (x || 0);
    _xzOut[1] = _wScratch.p[2] + _wScratch.r[2] * (x || 0);
    return _xzOut;
  }
  const out = [];

  // Shared pass-by graph: GameAudio.init() calls RivalAudio.attach(ctx, dest)
  // and every create() instance aims the same four voices. Per-instance voices
  // left the pool silent — collect() ran on game.js's instance, attach on another.
  // Lazy first-bind: engine.js may init() before this file evaluates (LAZY_AUDIO
  // order) and stash dest on the stub as _pendingAttach; we consume it below.
  const pending = (typeof RivalAudio !== "undefined" && RivalAudio._pendingAttach) || null;
  const voiced = new Array(SLOTS).fill(false);
  let actx = null, voices = null, mix = 1, outDest = null, idled = false;
  const _noiseByCtx = new WeakMap();

  function attach(ctx, bus) {
    if (!ctx) return;
    if (voices && actx === ctx) return;
    if (voices) detach();
    actx = ctx;
    const dest = bus || ctx.destination;
    outDest = dest;
    idled = false;
    // One 1 s noise buffer per context (#13715): a re-attach on the same ctx
    // reused nothing, and each build is ~44k Math.random and 176 KB of PCM.
    let noise = _noiseByCtx.get(ctx);
    if (!noise) { noise = GameAudioSignal.noiseBuffer(ctx); _noiseByCtx.set(ctx, noise); }
    voices = [];
    for (let i = 0; i < SLOTS; i++) {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const filt = ctx.createBiquadFilter();
      filt.type = "lowpass";
      if (filt.frequency) filt.frequency.value = 2400;
      if (filt.Q) filt.Q.value = 0.5;
      const g = ctx.createGain();
      if (g.gain) g.gain.value = 0;
      const p = ctx.createStereoPanner();
      if (p.pan) p.pan.value = 0;
      src.connect(filt);
      filt.connect(g);
      g.connect(p);
      if (dest) p.connect(dest);
      try { src.start(0); } catch (e) { /* already started */ }
      voices.push({ src, filt, gain: g, pan: p, dist: 0, key: -1, level: 0 });
    }
  }

  function applyPassBy(rows) {
    if (!voices || !actx) return;
    const t = actx.currentTime || 0;
    const basis = listenerBasis();
    for (let i = 0; i < SLOTS; i++) voiced[i] = false;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const sl = Number.isInteger(r.slot) && r.slot >= 0 && r.slot < SLOTS ? r.slot : i;
      if (voiced[sl] || sl >= voices.length) continue;
      voiced[sl] = true;
      const v = voices[sl];
      const dist = r.dist != null ? +r.dist : Math.hypot(+r.lat || 0, +r.arc || 0);
      // A car holding station is not a continuous full-volume fly-by.
      const motion = 0.12 + 0.88 * Math.min(1, r.relativeSpeed / 45);
      v.level = passByGain(dist, r.arc) * motion;
      aimParam(v.gain.gain, v.level * mix, t, 0.10, AIM_GAIN);
      aimParam(v.src.playbackRate, passByDoppler(r.approach), t, 0.08, AIM_RATE);
      aimParam(v.pan.pan, rivalPan(basis, r), t, 0.06, AIM_PAN);
      const cut = Math.max(700, Math.min(2400,
        2400 * Math.pow(REF / Math.max(dist, REF), 0.35))) * rivalRearCut(basis, r);
      aimParam(v.filt.frequency, cut, t, 0.12, AIM_CUT);
      v.dist = dist;
      v.key = r.key;
    }
    for (let i = 0; i < voices.length; i++) {
      if (voiced[i]) continue;
      aimParam(voices[i].gain.gain, 0, t, 0.12);
      voices[i].level = 0;
      voices[i].dist = 0;
      voices[i].key = -1;
    }
  }

  // Stop-engine silence (#2187): collect() only runs from the race step, so
  // pause / finish / quit / scrub exit must zero the pool or the last gain
  // keeps hissing under the menus. Same as applyPassBy([]), at time t.
  function silence(t) {
    if (!voices) return;
    const at = t != null ? t : (actx && actx.currentTime) || 0;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i];
      aimParam(v.gain.gain, 0, at, 0.06);
      v.level = 0;
      v.dist = 0;
      v.key = -1;
    }
  }

  // Called by the Settings layer/trim paths, including while the race is paused.
  function setMix(value) {
    mix = Math.max(0, Math.min(4, +value || 0));
    if (!voices || !actx) return;
    for (const v of voices) aimParam(v.gain.gain, v.level * mix, actx.currentTime || 0, 0.04);
  }

  function detach() {
    if (!voices) return;
    const t = actx ? actx.currentTime || 0 : 0;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i];
      try { v.src.stop(t); } catch (e) { /* already stopped */ }
      // Stop and disconnect now (CrowdAudio.detach shape): a fade or a delayed
      // stop could never be heard once the chain is cut (#11284 H2). stop()
      // alone leaves the panner wired into the bus until GC; a closed/suspended
      // context may never fire onended, and a rebuild must not leave dead
      // whoosh nodes rendering into the old focus bus.
      for (const n of [v.src, v.filt, v.gain, v.pan]) {
        try { if (n && n.disconnect) n.disconnect(); } catch (e) { /* closed ctx */ }
      }
    }
    voices = null;
    actx = null;
    outDest = null;
    idled = false;
  }

  // Audio idle, on by default (#5053; engine.js owns the switch and the timing: LAB_AUDIO_IDLE).
  // idle(true) unplugs each voice's panner from the bus once its fade is done;
  // idle(false) plugs it back. Same nodes, same ctx: nothing is rebuilt.
  // The contact one-shot pool (oscillators at gain 0 between hits) unplugs with
  // it once each hit has rung out; a contact while idled plugs its own voice
  // back, and the next idle call or contact parks it again (#13715).
  function idle(on) {
    contactIdled = !!on;
    sweepContacts();
    if (!voices || !outDest || !!on === idled) return;
    for (let i = 0; i < voices.length; i++) {
      const p = voices[i].pan;
      try { if (on) p.disconnect(); else p.connect(outDest); } catch (e) { /* torn down */ }
    }
    idled = !!on;
  }
  function sweepContacts() {
    const h = H(), t = h && h.ctx() ? h.now() : Infinity;
    for (let i = 0; i < contactVoices.length; i++) {
      const v = contactVoices[i];
      plugContact(v, !contactIdled || v.freeAt > t);
    }
  }
  function plugContact(v, on) {
    if (!v || v.plugged === on || !v.bus) return;
    try { if (on) v.pan.connect(v.bus); else v.pan.disconnect(); } catch (e) { return; /* torn down */ }
    v.plugged = on;
  }

  // Test seams (RivalAudio._test): the pool is module state, so they live on the module, not the instance.
  function passByState() {
    if (!voices) return [];
    return voices.map((v, i) => ({
      slot: i,
      gain: +(v.gain.gain && v.gain.gain.value) || 0,
      rate: +(v.src.playbackRate && v.src.playbackRate.value) || 0,
      pan: +(v.pan.pan && v.pan.pan.value) || 0,
      dist: v.dist,
      key: v.key,
    }));
  }

  function passByVoices() { return voices || []; }

  function create(G) {
    const { clamp } = M4;
    const { IDLE_RPM, MAX_RPM } = PhysicsConsts;
    const revSpan = Math.max(1, MAX_RPM - IDLE_RPM);
    // bound[v] = the car voice v is playing (null = free). Per instance, so a
    // second create() (a new race) starts with every voice free.
    const bound = new Array(SLOTS).fill(null);
    const taken = new Array(SLOTS).fill(false);

    /** The nearest rivals to `player`, nearest first. The returned array and the
     *  objects in it are REUSED between calls — read them before the next one.
     *  Each row's `slot` is a stable 0..SLOTS-1 index (see the header). */
    function collect(player) {
      out.length = 0;
      const track = G.track, cars = G.cars;
      if (!player || !track || !cars || player.s == null) { applyPassBy(out); return out; }
      trackPlayer(player, track);
      const lapLen = track.total, half = lapLen * 0.5;
      let n = 0;
      for (let ci = 0; ci < cars.length; ci++) {
        const c = cars[ci];
        const retired = typeof ReplayBuf !== "undefined" && ReplayBuf.audioRetired ? ReplayBuf.audioRetired(c) : c.retired;
        if (c === player || retired || c.s == null) continue;
        let arc = c.s - player.s;
        if (arc > half) arc -= lapLen; else if (arc < -half) arc += lapLen;
        if (arc > RANGE || arc < -RANGE) continue;
        const lat = (c.x || 0) - (player.x || 0);
        const dist = Math.hypot(lat, arc);
        if (dist > RANGE) continue;
        if (n === SLOTS && dist >= slots[n - 1].dist) continue;
        let at = n < SLOTS ? n++ : SLOTS - 1;
        while (at > 0 && slots[at - 1].dist > dist) {
          const prev = slots[at - 1], cur = slots[at];
          cur.lat = prev.lat; cur.arc = prev.arc; cur.dist = prev.dist; cur.key = prev.key;
          at--;
        }
        const slot = slots[at];
        slot.lat = lat; slot.arc = arc; slot.dist = dist; slot.key = ci;
      }
      // Only the nearest four need world coordinates, engine data and ownership.
      // Net ownership is read once per call, not per car (collect runs every frame).
      const np = G.netPlay, npLive = !!(np && np.active && np.active() && np.owns);
      for (let i = 0; i < n; i++) {
        const slot = slots[i], c = cars[slot.key];
        slot.car = c;
        if (c.px != null && c.pz != null) { slot.wx = c.px; slot.wz = c.pz; }
        else {
          const w = worldXZ(track, c.s, c.x);
          slot.wx = w ? w[0] : null; slot.wz = w ? w[1] : null;
        }
        // Their power unit's voice (engine.js ENGINE_VOICES key): a Ferrari
        // passing you should not sound like your own Mercedes.
        slot.voice = (c.team && c.team.engine) || "";
        slot.rev = clamp(((c.rpm || IDLE_RPM) - IDLE_RPM) / revSpan, 0, 1);
        // DOPPLER wants the LINE-OF-SIGHT closing speed, not the along-track one.
        // d(gap)/dt along the track is (their speed - yours); projected on the
        // line between you that is (arc/dist) of it, so a car level with you
        // (arc 0) is neither closing nor opening. The full Δv with a sign flip at
        // arc 0 stepped the pitch by ~300 cents across 0.2 m of arc as a car
        // came past. Lateral speed is not tracked (track-frame x is a position).
        slot.relativeSpeed = Math.abs((c.speed || 0) - (player.speed || 0));
        slot.approach = -(slot.arc / Math.max(slot.dist, 1e-3)) * ((c.speed || 0) - (player.speed || 0));
        // Net-owned rivals get heavier pitch smoothing in engine.js; solo AI stays snappy.
        slot.net = npLive && !!np.owns(c);
      }
      // Bind voices for the ENGINE note count only. Pass-by still aims all SLOTS;
      // cars past the engine cap keep a high slot index so setRivals ignores them
      // without remapping onto a rank voice (BUGS M32).
      const cap = engineVoiceCap();
      for (let v = 0; v < cap; v++) taken[v] = false;
      for (let i = 0; i < n && i < cap; i++) {
        let v = -1;
        for (let b = 0; b < cap; b++) if (bound[b] === slots[i].car) { v = b; break; }
        slots[i].slot = v;
        if (v >= 0) taken[v] = true;
      }
      for (let v = 0; v < cap; v++) if (!taken[v]) bound[v] = null;
      for (let v = cap; v < SLOTS; v++) bound[v] = null;
      for (let i = 0; i < n && i < cap; i++) {
        const row = slots[i];
        if (row.slot < 0) {
          let v = 0;
          while (v < cap && bound[v] != null) v++;
          if (v < cap) { bound[v] = row.car; row.slot = v; }
          else row.slot = i;
        }
        row.car = null;   // the row is a frame-local view; the binding lives in `bound`
        out.push(row);
      }
      for (let i = cap; i < n; i++) {
        const row = slots[i];
        row.slot = i;     // >= engine voice count: whoosh only
        row.car = null;
        out.push(row);
      }
      applyPassBy(out);
      return out;
    }

    /** Short tyre squeal for AI / rival lock-up & slide. Positional via
     *  GameAudio.fieldContact; per-car cooldown and the 3-voice cap live there.
     *  Skips the player (CarSfx owns that path). Safe every frame. */
    function emitFieldSfx(player) {
      const ga = gameAudio();
      if (!player || !ga || !ga.fieldContact) return;
      const track = G.track, cars = G.cars;
      if (!track || !cars) return;
      let top;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (!c || c === player || c.isPlayer || c.retired) continue;
        const lock = +c.wheelLock || 0;
        const skid = +c.skidIntensity || 0;
        const inten = Math.max(lock, skid > 0.45 ? skid : 0);
        if (!(inten > 0.35)) continue;
        // Pace-safe crawl gate: fraction of vTop, not a raw m/s literal (vstd-lint).
        top ??= (G.vTop && G.vTop()) || 1;
        if (Math.abs(+c.speed || 0) / top < 0.08) continue;
        let wx = c.px, wz = c.pz;
        if (wx == null || wz == null) {
          const w = worldXZ(track, c.s, c.x);
          if (!w) continue;
          wx = w[0]; wz = w[1];
        }
        ga.fieldContact("squeal", inten, wx, wz, i);
      }
    }

    return { collect, emitFieldSfx, attach, detach, silence };
  }

  /** Wet-spray wake: nearest rival ahead within 40 m → 0..1 (1 = on your gearbox).
   *  Pure geometry over collect() rows; engine.js multiplies this into the spray
   *  bed only when the road is wet. Behind / alongside / past 40 m → 0. */
  function sprayAhead(rows) {
    if (!rows || !rows.length) return 0;
    let best = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const arc = +r.arc || 0;
      if (!(arc > 0)) continue;
      const dist = r.dist != null ? +r.dist : Math.hypot(+r.lat || 0, arc);
      if (!(dist > 0) || dist > 40) continue;
      const a = 1 - dist / 40;
      if (a > best) best = a;
    }
    return best;
  }

  // ── rival engine notes + field contact (owned here; GameAudio forwards) ──
  // Caps: engine notes 4 desktop / 2 mobile; contact one-shots 3 desktop / 2 mobile.
  const CONTACT_VOICES_DESKTOP = 3, CONTACT_VOICES_MOBILE = 2;
  const CONTACT_COOLDOWN = 0.25;
  const CONTACT_RANGE = 120;
  const CONTACT_REF = 8;
  let contactVoices = [], contactIdled = false;
  const _contactCdKeys = new Int32Array(24);
  const _contactCdUntil = new Float64Array(24);
  let _contactCdN = 0;
  let fieldArmedFlag = false;
  let contactFired = 0, contactDeniedCd = 0, contactDeniedCap = 0, contactDeniedGate = 0;

  const RIVAL_VOICES_DESKTOP = 4, RIVAL_VOICES_MOBILE = 2;
  let RIVAL_VOICES = RIVAL_VOICES_DESKTOP;
  // Range and reference distance: RANGE / REF above (one pair for both pools).
  const RIVAL_DETUNE = Object.freeze([-22, -8, 9, 24].map((c) => Math.pow(2, c / 1200)));
  const PAN_MAKEUP = Math.SQRT2;
  let rivalPeak = 0.28;
  let rivalVoices = [];
  const RIVAL_EPS_GAIN = 0.03, RIVAL_EPS_RATE = 0.004;
  const _rivalRow = [];
  const RIVAL_REV_NET_TAU = 0.048;
  const _rivalRevSm = [];
  let _rivalRevSmT = 0;
  let _rivalPanExternal = null;
  let poolHost = null;

  function bind(host) { poolHost = host; }
  function H() { return poolHost; }

  function listenerBasis() {
    return typeof GameCams !== "undefined" && GameCams.getListenerBasis ? GameCams.getListenerBasis() : null;
  }
  // A rival's engine note and passing air must move together across the picture.
  function rivalPan(basis, r) {
    if (!basis || !basis.external || r.wx == null || r.wz == null) return rivalPanPlayerFrame(r.lat, r.arc);
    return worldPan(basis, r.wx, r.wz);
  }
  function worldPan(basis, x, z) {
    const dx = x - basis.x, dz = z - basis.z;
    return rivalPanPlayerFrame(dx * basis.rightX + dz * basis.rightZ, dx * basis.fwdX + dz * basis.fwdZ);
  }
  // Behind the same listener the pan is for: the camera when it is external, else your car.
  function rivalRearCut(basis, r) {
    if (!basis || !basis.external || r.wx == null || r.wz == null) return rearCutoff(+r.lat || 0, +r.arc || 0);
    const dx = r.wx - basis.x, dz = r.wz - basis.z;
    return rearCutoff(dx * basis.rightX + dz * basis.rightZ, dx * basis.fwdX + dz * basis.fwdZ);
  }

  // ── YOUR car past a fixed camera (#15053) ──
  // Distance gain, Doppler and pan of the player's engine for an eye that stands
  // still in the world (TRACKSIDE, a fixed TV or replay post);
  // applyPlayerPass() plays it. Whether the eye is fixed is MEASURED,
  // not read off the camera id: a TV director or a replay cuts between fixed and
  // following shots under one id. A following eye moves with the car.
  const PASS_REF = 12;           // metres inside which the pass is at full level
  const PASS_PEAK = 1.6;         // × the TV mix's 0.55: still under the chase level
  const PASS_FLOOR = 0.3;        // you are the subject: far down the straight stays audible
  const PASS_ROLLOFF = 0.5;
  const PASS_STILL = 0.25;       // eye travel / car travel under this is a fixed eye (operator sway passes)
  const PASS_PARKED = 0.05;      // metres per call: a car this slow says nothing about the eye
  const PASS_JUMP = 20;          // metres per call: a reset or a replay seek, not driving
  const PASS_UNDRAWN = 12;       // calls: the basis moves only when a frame is DRAWN, and a capped rate skips draws
  /** `cut` counts discontinuities: a consumer that sees it change snaps instead of ramping. */
  const pass = { on: false, gain: 1, rate: 1, pan: 0, cut: 0 };
  // jump: the next measured call snaps. eyeJump: the EYE moved, so what was fixed may not be.
  // cx/cz is the car last call; dx/dz the car when the basis last changed; same = calls since then.
  const passSeen = { valid: false, jump: false, eyeJump: false, ex: 0, ez: 0, fx: 0, fz: 0, cx: 0, cz: 0, dx: 0, dz: 0, same: 0 };
  function trackPlayer(player, track) {
    const basis = listenerBasis();
    if (!basis || !basis.external) { pass.on = passSeen.valid = false; return; }
    const w = player.px != null && player.pz != null ? null : worldXZ(track, player.s, player.x);
    const x = w ? w[0] : player.px, z = w ? w[1] : player.pz;
    if (!Number.isFinite(x) || !Number.isFinite(z)) { pass.on = passSeen.valid = false; return; }
    const q = passSeen, first = !q.valid;
    const mx = x - q.cx, mz = z - q.cz, moved = Math.hypot(mx, mz);
    const eye = Math.hypot(basis.x - q.ex, basis.z - q.ez);
    const drawn = first || eye > 0 || basis.fwdX !== q.fx || basis.fwdZ !== q.fz;
    // The eye against the car over the SAME span: since the basis last changed.
    const span = Math.hypot(x - q.dx, z - q.dz);
    q.same = drawn ? 0 : q.same + 1;
    q.valid = true; q.cx = x; q.cz = z;
    if (drawn) { q.ex = basis.x; q.ez = basis.z; q.fx = basis.fwdX; q.fz = basis.fwdZ; q.dx = x; q.dz = z; }
    // One call is held across a cut or a seek: the next one knows the new eye
    // and the car's direction, and snaps to both together.
    if (first || moved > PASS_JUMP) { q.jump = true; if (first || eye >= 1) q.eyeJump = true; return; }
    if (span < PASS_PARKED && eye < 1) {   // parked: only the camera id can say
      const h = H();
      if (!pass.on || q.eyeJump) pass.on = !!(h && h.fixedCam && h.fixedCam());
      q.eyeJump = false;
      if (!pass.on) { q.jump = false; return; }
    } else if (!drawn && q.same < PASS_UNDRAWN) {
      if (!pass.on || q.jump) return;   // no new frame: nothing learned about the eye
    } else if (eye > PASS_STILL * span) {
      if (q.eyeJump) pass.on = false;   // moving two frames running: a following camera
      q.jump = q.eyeJump = true;
      return;
    }
    q.eyeJump = false;
    const dx = x - basis.x, dz = z - basis.z, dist = Math.hypot(dx, dz);
    const closing = moved < PASS_PARKED ? 0
      : -(mx * dx + mz * dz) / (moved * Math.max(dist, 1)) * Math.abs(+player.speed || 0);
    pass.on = true;
    pass.gain = Math.max(PASS_FLOOR, PASS_PEAK * PASS_REF / (PASS_REF + PASS_ROLLOFF * Math.max(0, dist - PASS_REF)));
    pass.rate = passByDoppler(closing);
    pass.pan = worldPan(basis, x, z);
    if (q.jump) { q.jump = false; pass.cut++; }
  }
  // Two nodes, built the first time a fixed camera is up and in the path only
  // while one is: chase and onboard keep their direct route to the bus. The core,
  // its sub-octave, the turbo whine and the harvest whirr leave the car together;
  // the reverb send is a separate edge and stays.
  let passGain = null, passPan = null, passOn = false, passCut = 0, passCents = 0, passSnap = false;
  const PASS_GAIN_AIM = Object.freeze({ key: "_apexAimTgt", rel: 0.03 });   // the EPS_* reasoning above
  const PASS_PAN_AIM = Object.freeze({ key: "_apexAimTgt", abs: 0.01 });
  const PASS_CENTS_AIM = Object.freeze({ key: "_apexAimTgt", abs: 2 });
  function resetPass() {
    passGain = passPan = null; passOn = false; passCents = 0;
    const h = H();
    if (h && h.setPassCents) h.setPassCents(0);
  }
  function aimPass(param, target, tau, opts) {
    if (!param) return;
    const t = H().now();
    if (passSnap) H().snapParam(param, target, t); else GameAudioSignal.aim(param, target, t, tau, opts);
  }
  function routeOut(node, on) {
    if (!node) return;
    const bus = H().focusBus();
    node.connect(on ? passGain : bus);
    node.disconnect(on ? bus : passGain);
  }
  function detuneTone(osc) { if (osc) aimPass(osc.detune, passCents, 0.05, PASS_CENTS_AIM); }
  function setPassCents(cents) {
    const h = H(), src = h.coreSample();
    passCents = cents;
    h.setPassCents(cents);   // the tune sliders write the sample's detune too
    if (src) aimPass(src.detune, h.coreCents() + cents, 0.05, PASS_CENTS_AIM);
    h.coreTones(detuneTone);
  }
  function applyPlayerPass() {
    const h = H();
    if (!h.coreOuts || !h.engineOn()) return;
    if (pass.on && !passGain) {
      const ctx = h.ctx();
      passGain = ctx.createGain(); passGain.gain.value = 1;
      if (ctx.createStereoPanner) {
        passPan = ctx.createStereoPanner();
        // A mono input at pan 0 loses 3 dB to the equal-power law; a stereo one does not.
        passPan.channelCount = 2; passPan.channelCountMode = "explicit";
        passGain.connect(passPan).connect(h.focusBus());
      } else passGain.connect(h.focusBus());
    }
    if (pass.on !== passOn) {
      passOn = pass.on;
      h.coreOuts(routeOut, passOn);
      if (!passOn) { passSnap = true; setPassCents(0); }
    }
    if (!passOn) return;
    passSnap = passCut !== pass.cut;   // a camera cut lands on the new spot, never glides to it
    passCut = pass.cut;
    aimPass(passGain.gain, pass.gain, 0.06, PASS_GAIN_AIM);
    if (passPan) aimPass(passPan.pan, pass.pan, 0.06, PASS_PAN_AIM);
    setPassCents(1200 * Math.log2(pass.rate));
  }
  // The countdown has no collect(): your car idles at the camera's distance from the first lamp.
  function gridPass(player) { trackPlayer(player, null); applyPlayerPass(); }
  function rivalSmoothedRev(vi, raw, net, key, dt) {
    let s = _rivalRevSm[vi];
    if (!s) s = _rivalRevSm[vi] = { key: null, a: raw, b: raw };
    const k = key != null ? key : vi;
    if (k !== s.key) { s.key = k; s.a = raw; s.b = raw; return raw; }
    if (!net) return raw;
    const alpha = 1 - Math.exp(-dt / RIVAL_REV_NET_TAU);
    s.a += alpha * (raw - s.a);
    s.b += alpha * (s.a - s.b);
    return s.b;
  }

  function buildRivals() {
    resetPass();   // a new graph: the old one's pass nodes went with buryRivals or their context
    const h = H();
    if (!h) return;
    const ctx = h.ctx();
    if (!ctx) return;
    const usingSamples = h.usingSamples();
    const focusBus = h.focusBus();
    const revSend = h.revSend();
    rivalPeak = usingSamples ? 0.28 : 0.055;
    RIVAL_VOICES = h.lowPower() ? RIVAL_VOICES_MOBILE : RIVAL_VOICES_DESKTOP;
    rivalVoices = [];
    _rivalRevSm.length = 0;
    _rivalRevSmT = 0;
    if (!ctx.createStereoPanner) return;
    const engBuf = h.engBuf();
    const engLoop = h.engLoop();
    for (let i = 0; i < RIVAL_VOICES; i++) {
      const filt = ctx.createBiquadFilter();
      filt.type = "lowpass"; filt.frequency.value = 2000;
      const gain = ctx.createGain(); gain.gain.value = 0;
      const pan = ctx.createStereoPanner(); pan.pan.value = 0;
      filt.connect(gain).connect(pan).connect(focusBus);
      if (revSend) pan.connect(revSend);
      const v = { filt, gain, pan, detune: RIVAL_DETUNE[i % RIVAL_DETUNE.length],
                  src: null, oscs: null, start: null, stop: null, setPitch: null };
      if (usingSamples) {
        const src = ctx.createBufferSource();
        src.buffer = engBuf; src.loop = true;
        const li = engLoop;
        src.loopStart = li.start; src.loopEnd = li.end;
        src.playbackRate.value = 0.4;
        src.connect(filt);
        const off = li.start + (li.end - li.start) * (i / RIVAL_VOICES);
        v.src = src;
        v.start = () => src.start(0, off);
        v.stop = (t) => src.stop(t);
        v.setPitch = (t, rev01, mul) => {
          const tune = h.tune();
          const rate = h.baseRate(Math.pow(rev01, tune.curve)) * tune.pitch * mul;
          if (Math.abs((src.playbackRate._apexRate ?? -1) - rate) > RIVAL_EPS_RATE) {
            src.playbackRate.setTargetAtTime(rate, t, 0.06);
            src.playbackRate._apexRate = rate;
          }
        };
      } else {
        const a = ctx.createOscillator(), b = ctx.createOscillator();
        a.type = "sawtooth"; b.type = "sawtooth";
        a.frequency.value = 160; b.frequency.value = 160;
        b.detune.value = 14;
        a.connect(filt); b.connect(filt);
        v.oscs = [a, b];
        v.start = () => { a.start(); b.start(); };
        v.stop = (t) => { a.stop(t); b.stop(t); };
        v.setPitch = (t, rev01, mul) => {
          const tune = h.tune();
          const f = h.synthHz(Math.pow(rev01, tune.curve)) * tune.pitch * mul;
          if (Math.abs((a.frequency._apexHz ?? -1) - f) > 0.5) {
            a.frequency.setTargetAtTime(f, t, 0.06);
            b.frequency.setTargetAtTime(f, t, 0.06);
            a.frequency._apexHz = f;
          }
        };
      }
      rivalVoices.push(v);
    }
  }
  function startRivals() { for (const v of rivalVoices) v.start(); }
  function stopRivals(t0) {
    for (const v of rivalVoices) {
      try { v.gain.gain.setTargetAtTime(0, t0, 0.06); v.stop(t0 + 0.35); } catch (e) { /* already stopped */ }
    }
  }
  function buryRivals(dead) {
    for (const v of rivalVoices) dead.push(v.filt, v.gain, v.pan);
    dead.push(passGain, passPan);
    resetPass();
    rivalVoices = [];
    _rivalRevSm.length = 0;
    _rivalRevSmT = 0;
    _rivalPanExternal = null;
  }

  function buildContacts() {
    const h = H();
    if (!h) return;
    const ctx = h.ctx();
    contactVoices = [];
    _contactCdN = 0;
    contactFired = contactDeniedCd = contactDeniedCap = contactDeniedGate = 0;
    if (!ctx || !ctx.createStereoPanner || !h.sfxOk()) return;
    const sfxBus = h.sfxBus();
    const nContact = h.lowPower() ? CONTACT_VOICES_MOBILE : CONTACT_VOICES_DESKTOP;
    for (let ci = 0; ci < nContact; ci++) {
      const cOsc = ctx.createOscillator();
      cOsc.type = "sawtooth"; cOsc.frequency.value = 120;
      const cFilt = ctx.createBiquadFilter();
      cFilt.type = "bandpass"; cFilt.frequency.value = 900; cFilt.Q.value = 1.2;
      const cGain = ctx.createGain(); cGain.gain.value = 0;
      const cPan = ctx.createStereoPanner(); cPan.pan.value = 0;
      cOsc.connect(cFilt).connect(cGain).connect(cPan).connect(sfxBus);
      contactVoices.push({ osc: cOsc, filt: cFilt, gain: cGain, pan: cPan, freeAt: 0, bus: sfxBus, plugged: true });
      cOsc.start(0);
    }
    if (contactIdled) sweepContacts();   // a rebuild while idled starts parked
  }
  function stopContacts(t0) {
    for (const v of contactVoices) {
      try { v.gain.gain.setTargetAtTime(0, t0, 0.04); v.osc.stop(t0 + 0.35); } catch (e) { /* already stopped */ }
    }
  }
  function buryContacts(dead) {
    for (const v of contactVoices) dead.push(v.filt, v.gain, v.pan);
    contactVoices = [];
    fieldArmedFlag = false;
    _contactCdN = 0;
  }

  function silenceIfMuted(mix) {
    const h = H();
    if (mix > 0 || !h || !h.ctx()) return;
    const t = h.now();
    for (const v of rivalVoices) h.aimGain(v.gain, 0, t, 0.04);
    for (const v of contactVoices) {
      if (v.player) continue;
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setTargetAtTime(0, t, 0.04);
    }
  }

  function setEngineRivals(list) {
    const h = H();
    if (!h) return;
    h.setSpray(sprayAhead(list));
    applyPlayerPass();
    if (!h.engineOn() || !rivalVoices.length) return;
    fieldArmedFlag = true;
    const t = h.now();
    const dt = _rivalRevSmT > 0 ? Math.min(0.05, t - _rivalRevSmT) : 1 / 60;
    _rivalRevSmT = t;
    const basis = listenerBasis();
    const panExternal = !!(basis && basis.external);
    if (_rivalPanExternal !== null && panExternal !== _rivalPanExternal) {
      for (let i = 0; i < rivalVoices.length; i++) {
        if (rivalVoices[i].pan && rivalVoices[i].pan.pan) rivalVoices[i].pan.pan._apexPanTgt = undefined;
      }
    }
    _rivalPanExternal = panExternal;
    const tune = h.tune();
    const layers = h.layers();
    const camMix = h.camMix();
    const ENGINE_VOICES = h.engineVoices();
    const n = layers.rivals && list ? Math.min(list.length, rivalVoices.length) : 0;
    for (let i = 0; i < rivalVoices.length; i++) _rivalRow[i] = -1;
    let unvoiced = 0;
    for (let k = 0; k < n; k++) {
      const sl = list[k].slot;
      if (Number.isInteger(sl) && sl >= 0 && sl < rivalVoices.length && _rivalRow[sl] < 0) {
        _rivalRow[sl] = k;
      } else if (!Number.isInteger(sl) || sl < 0) {
        if (_rivalRow[k] < 0) _rivalRow[k] = k; else unvoiced |= 1 << k;
      } else {
        unvoiced |= 1 << k;
      }
    }
    for (let k = 0, free = 0; unvoiced && k < n; k++) {
      if (!(unvoiced & (1 << k))) continue;
      while (free < rivalVoices.length && _rivalRow[free] >= 0) free++;
      if (free >= rivalVoices.length) break;
      _rivalRow[free] = k;
    }
    for (let i = 0; i < rivalVoices.length; i++) {
      const v = rivalVoices[i];
      if (_rivalRow[i] < 0) { h.aimGain(v.gain, 0, t, 0.12); continue; }
      const r = list[_rivalRow[i]];
      const lat = +r.lat || 0, arc = +r.arc || 0;
      const dist = Math.hypot(lat, arc);
      if (!(dist < RANGE)) { h.aimGain(v.gain, 0, t, 0.12); continue; }
      const pan = rivalPan(basis, r);
      const _pp = v.pan.pan._apexPanTgt;
      if (_pp === undefined || Math.abs(_pp - pan) >= 0.004) {
        v.pan.pan.setTargetAtTime(pan, t, 0.06); v.pan.pan._apexPanTgt = pan;
      }
      const near = passByNear(dist);
      const behind = passByBehind(arc);
      const rv = (r.voice && ENGINE_VOICES[r.voice]) || ENGINE_VOICES["default"];
      h.aimGainRel(v.gain, PAN_MAKEUP * rivalPeak * tune.rivals * camMix.rivals * near * behind * (0.55 + 0.45 * h.clamp01(r.rev)), t, 0.10, RIVAL_EPS_GAIN);
      const cut = Math.max(700, Math.min(12000,
        12000 * Math.pow(REF / Math.max(dist, REF), 0.35) * rv.cutTrim)) * rivalRearCut(basis, r);
      if (Math.abs((v.filt.frequency._apexCut ?? -1) - cut) > 60) {
        v.filt.frequency.setTargetAtTime(cut, t, 0.12);
        v.filt.frequency._apexCut = cut;
      }
      const dop = passByDoppler(r.approach);
      const rawRev = h.clamp01(r.rev);
      const rev01 = rivalSmoothedRev(i, rawRev, !!r.net, r.key, dt);
      v.setPitch(t, rev01, dop * v.detune * rv.rateTrim);
    }
  }

  function contactCdHit(key, t) {
    if (key == null || key < 0) return false;
    for (let i = 0; i < _contactCdN; i++) {
      if (_contactCdKeys[i] === key) return _contactCdUntil[i] > t;
    }
    return false;
  }
  function contactCdMark(key, t) {
    if (key == null || key < 0) return;
    const until = t + CONTACT_COOLDOWN;
    for (let i = 0; i < _contactCdN; i++) {
      if (_contactCdKeys[i] === key) { _contactCdUntil[i] = until; return; }
    }
    if (_contactCdN < _contactCdKeys.length) {
      _contactCdKeys[_contactCdN] = key; _contactCdUntil[_contactCdN] = until; _contactCdN++;
      return;
    }
    let oldest = 0;
    for (let i = 1; i < _contactCdN; i++) if (_contactCdUntil[i] < _contactCdUntil[oldest]) oldest = i;
    _contactCdKeys[oldest] = key; _contactCdUntil[oldest] = until;
  }
  function scheduleContact(kind, impact, pan, near, player) {
    const h = H();
    if (!h || !h.sfxOk() || !h.engineOn() || !contactVoices.length) {
      if (!player) contactDeniedGate++;
      return false;
    }
    const tune = h.tune();
    const layers = h.layers();
    if (!player && (!fieldArmedFlag || !layers.rivals || !(tune.rivals > 0))) { contactDeniedGate++; return false; }
    const t = h.now();
    let v = null;
    for (let i = 0; i < contactVoices.length; i++) {
      if (contactVoices[i].freeAt <= t) { v = contactVoices[i]; break; }
    }
    if (!v) { contactDeniedCap++; return false; }
    const k = h.clamp01(impact != null ? impact : 0.5);
    const kd = kind || "bump";
    let peak, attack, decay, freq, q, fType;
    if (kd === "scrape") {
      peak = 0.10 + 0.16 * k; attack = 0.02; decay = 0.18 + 0.12 * k;
      freq = 2400; q = 1.2; fType = "bandpass";
    } else if (kd === "squeal") {
      peak = 0.08 + 0.14 * k; attack = 0.01; decay = 0.12 + 0.10 * k;
      freq = 1800 + 600 * k; q = 6; fType = "bandpass";
    } else {
      peak = 0.16 + 0.22 * k; attack = 0.005; decay = 0.14 + 0.12 * k;
      freq = 420 + 180 * k; q = 0.9; fType = "lowpass";
    }
    peak *= h.clamp01(near != null ? near : 1) * 0.9 * (player ? 1 : tune.rivals);
    // Tyre squeal shares these pooled voices but is independent of the impact slider.
    if (kd !== "squeal" && h.impactLevel) peak *= h.impactLevel();
    if (!(peak > 0.001)) return false;
    if (contactIdled) sweepContacts();   // park the voices that rang out while idled
    plugContact(v, true);
    v.player = !!player;
    v.filt.type = fType;
    v.filt.Q.value = q;
    v.filt.frequency.cancelScheduledValues(t);
    v.filt.frequency.setValueAtTime(freq, t);
    v.osc.type = kd === "squeal" ? "triangle" : kd === "scrape" ? "sawtooth" : "sine";
    v.osc.frequency.cancelScheduledValues(t);
    v.osc.frequency.setValueAtTime(kd === "bump" ? Math.max(55, freq * 0.35) : freq * 0.55, t);
    const panClamped = Number.isFinite(+pan) ? Math.max(-1, Math.min(1, +pan)) : 0;   // NaN pan throws (#11006 G356)
    v.pan.pan.cancelScheduledValues(t);
    v.pan.pan.setValueAtTime(panClamped, t);
    h.env(v.gain, t, peak, attack, decay);
    v.freeAt = t + attack + decay + 0.05;
    contactFired++;
    return true;
  }
  function fieldContact(kind, impact, wx, wz, carKey) {
    const h = H();
    if (!h || !h.sfxOk() || !h.engineOn() || !fieldArmedFlag || !contactVoices.length) {
      contactDeniedGate++; return false;
    }
    const t = h.now();
    const key = carKey | 0;
    if (contactCdHit(key, t)) { contactDeniedCd++; return false; }
    let pan = 0, dist = CONTACT_REF;
    const basis = listenerBasis();
    if (basis && wx != null && wz != null && isFinite(+wx) && isFinite(+wz)) {
      const dx = +wx - basis.x, dz = +wz - basis.z;
      dist = Math.hypot(dx, dz);
      const lat = dx * basis.rightX + dz * basis.rightZ;
      const arc = dx * basis.fwdX + dz * basis.fwdZ;
      pan = rivalPanPlayerFrame(lat, arc);
    }
    if (!(dist < CONTACT_RANGE)) { contactDeniedGate++; return false; }
    const near = CONTACT_REF / (CONTACT_REF + 1.15 * Math.max(0, dist - CONTACT_REF));
    if (!scheduleContact(kind, impact, pan, near, false)) return false;
    contactCdMark(key, t);
    return true;
  }
  function fieldContactState() {
    const h = H();
    const t = h ? h.now() : 0;
    return {
      armed: fieldArmedFlag,
      voices: contactVoices.length,
      live: contactVoices.filter((v) => v.freeAt > t).length,
      fired: contactFired,
      deniedCd: contactDeniedCd,
      deniedCap: contactDeniedCap,
      deniedGate: contactDeniedGate,
      cooldown: CONTACT_COOLDOWN,
    };
  }
  function contactPoolPans() {
    const h = H();
    const t = h ? h.now() : 0;
    return contactVoices.filter((v) => v.freeAt > t).map((v) => +v.pan.pan.value.toFixed(4));
  }
  function rivalState() {
    return rivalVoices.map((v) => ({
      gain: +v.gain.gain.value.toFixed(5),
      pan: +v.pan.pan.value.toFixed(4),
      rate: v.src ? +v.src.playbackRate.value.toFixed(4) : 0,
      hz: v.oscs ? +v.oscs[0].frequency.value.toFixed(2) : 0,
      cut: Math.round(v.filt.frequency.value),
    }));
  }

  const engineVoices = {
    bind,
    buildRivals,
    startRivals,
    stopRivals,
    buryRivals,
    buildContacts,
    stopContacts,
    buryContacts,
    silenceIfMuted,
    setRivals: setEngineRivals,
    gridPass,
    scheduleContact,
    fieldContact,
    fieldContactState,
    contactPoolPans,
    rivalState,
    voiceCount: () => RIVAL_VOICES,
    hasVoices: () => rivalVoices.length > 0,
    fieldArmed: () => fieldArmedFlag,
    setFieldArmed: (v) => { fieldArmedFlag = !!v; },
  };

  if (pending && pending.ctx) {
    try { if (pending.mix != null) setMix(pending.mix); attach(pending.ctx, pending.dest); } catch (e) { /* stub dest already gone */ }
  }

  const layerHooks = { order: 10, idle(on) { idle(on); } };
  publishAudioLayer("rivals", layerHooks);
  const api = { create, attach, detach, silence, setMix, sprayAhead, idle, engineVoices,
    _test: Object.freeze({ passByState, passByVoices, rearCutoff, trackPlayer, playerPass: () => pass }) };
  if (AUDIO_LAYER_KEY) Object.defineProperty(api, AUDIO_LAYER_KEY, { value: layerHooks });
  return api;
})();
