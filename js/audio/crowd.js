"use strict";
/* CrowdAudio — trackside crowd ambience bed.
 *
 * Filtered looping noise + sparse pooled cheers, stereo-panned toward the
 * nearest grandstand. Gain rises near the pit straight (and grandstand props
 * when a world list is cached). Short swells on any position gain (scaled
 * down outside the top three), a climb into P1–P3, and on the chequered flag (both from checkEvents; endRace sets
 * state "results" before GameAudio.finish(), so a finish() wrapper never fired: #6886 row 11). Strictly silent on the
 * countdown, pause (incl. photo / free cam), results / podium, and with SFX
 * off. Respects the mobile tier (quieter bed, fewer cheer voices). Zero
 * nodes allocated on the hot path — attach() builds the graph once.
 *
 * Hookup (OWNED surfaces only): GameAudioSignal.create stashes the host;
 * lazy-bundles bind(G) after ensureAudio; this file registers with
 * GameAudio.registerLayer (start, stop, setEngine, grid, sfx). It does not
 * replace GameAudio.startEngine or stopEngine. game.js reads excite() once a drawn frame (frame.crowdExcite).
 */
var CrowdAudio = (function () {
  const BED = 0.022;
  const NEAR = 0.048;
  const SWELL_CAP = 0.11;
  const CHEER_PEAK = 0.07;
  const CHEER_POOL_DESKTOP = 4;
  const CHEER_POOL_MOBILE = 2;
  const CHEER_MIN_GAP = 2.4;
  const PIT_WINDOW = 0.10;       // frac of lap either side of s=0 (= pit straight)
  const STAND_RANGE = 90;        // metres; beyond this a stand does not lift the bed
  const STAND_REF = 28;
  const PAN_MAX = 0.85;
  const OVERTAKE_SWELL_COOLDOWN = 2.4;
  const EMPTY = 1e-4;

  function lowPower() {   // the engine's AudioHost record (#7407 item 1); attach() already needs GameAudioSignal
    if (host && host.lowTier) return !!host.lowTier();
    return GameAudioSignal.lowTier ? !!GameAudioSignal.lowTier() : false;
  }

  // Built once: update() aims every frame, and GameAudioSignal.aim only reads its opts.
  const AIM_OPTS = Object.freeze({ key: "_apexCrowdTgt", abs: 1e-4 });
  function aim(param, target, t, tau) {
    GameAudioSignal.aim(param, target, t, tau, AIM_OPTS);
  }


  let host = null;
  let G = null, photoState = null;
  let actx = null, bus = null, trim = null;
  let bedSrc = null, bedFilt = null, bedGain = null, bedPan = null;
  let cheers = null;             // { src, filt, g, freeAt, plugged, quietAt }[]
  let cheerPool = 0;
  let lastCheerT = -1e9;
  let swellUntil = 0, swellAmt = 0;
  let lastOvertakeSwellT = -1e9;
  let sfxOn = true;
  let standX = null, standZ = null, standN = 0;   // fixed arrays, filled on track change
  let standTrack = null;
  let wrapped = false;
  let idled = false;             // audio idle (#5053): bed + cheers unplugged from the bus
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
    return hooks;
  }

  function gameAudio() {
    return typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
  }
  function context() {
    if (host && typeof host.context === "function") return host.context();
    const ga = gameAudio();
    if (ga && ga.context) return ga.context();
    return null;
  }
  function sfxBus() {
    if (host && typeof host.bus === "function") return host.bus();
    const ga = gameAudio();
    if (ga && ga.sfxBus) return ga.sfxBus();
    return null;
  }
  function sfxOk() {
    if (host && typeof host.sfxOk === "function") return !!host.sfxOk();
    const ga = gameAudio();
    if (!ga) return false;
    if (typeof ga.enabled === "function" && !ga.enabled()) return false;
    return !!sfxOn && !!context();
  }
  function now() {
    if (host && typeof host.now === "function") return host.now();
    const c = context();
    return c ? c.currentTime : 0;
  }

  function detach() {
    if (cheers) {
      for (let i = 0; i < cheers.length; i++) {
        const v = cheers[i];
        try { if (v.src && v.src.stop) v.src.stop(); } catch (e) { /* stopped */ }
        try { if (v.src && v.src.disconnect) v.src.disconnect(); } catch (e) { /* torn */ }
        try { if (v.filt && v.filt.disconnect) v.filt.disconnect(); } catch (e) { /* torn */ }
        try { if (v.g && v.g.disconnect) v.g.disconnect(); } catch (e) { /* torn */ }
      }
    }
    if (bedSrc) {
      try { bedSrc.stop(); } catch (e) { /* stopped */ }
      try { bedSrc.disconnect(); } catch (e) { /* torn */ }
    }
    try { if (bedFilt) bedFilt.disconnect(); } catch (e) { /* torn */ }
    try { if (bedGain) bedGain.disconnect(); } catch (e) { /* torn */ }
    try { if (bedPan) bedPan.disconnect(); } catch (e) { /* torn */ }
    try { if (trim) trim.disconnect(); } catch (e) { /* torn */ }
    bedSrc = bedFilt = bedGain = bedPan = trim = null;
    cheers = null;
    cheerPool = 0;
    // Clock stamps from the old context: left, cheers are refused and a swell stays pinned on the new clock (#6886 row 4).
    lastCheerT = -1e9; lastOvertakeSwellT = -1e9; swellUntil = 0; swellAmt = 0;
    actx = bus = null;
    idled = false;
  }

  // Audio idle, on by default (#5053; engine.js owns the switch and the timing: LAB_AUDIO_IDLE).
  // idle(true) unplugs the bed gain and every cheer gain from the bus once
  // silence() has faded them; idle(false) plugs them back. Same nodes, same ctx.
  function idle(on) {
    if (!bedGain || !bus || !!on === idled) return;
    const outs = [bedPan || bedGain];
    if (cheers) for (let i = 0; i < cheers.length; i++) outs.push(cheers[i].g);
    for (let i = 0; i < outs.length; i++) {
      try { if (on) outs[i].disconnect(); else outs[i].connect(trim); } catch (e) { /* torn down */ }
    }
    // Wake plugs every voice back; update() re-unplugs the quiet ones on its next frame (#13713).
    if (!on && cheers) for (let i = 0; i < cheers.length; i++) cheers[i].plugged = true;
    idled = !!on;
  }

  // A cheer voice sits at EMPTY between cheers: keep its gain off trim then, so
  // the pool's looping sources leave the render graph for most of a race (#13713).
  // `plugged` is the wire outside idle; idle() moves every voice and resyncs it.
  function plugCheer(v, on) {
    if (!v || !!on === v.plugged) return;
    v.plugged = !!on;
    if (idled || !trim) return;
    try { if (on) v.g.connect(trim); else v.g.disconnect(); } catch (e) { /* torn down */ }
  }
  function unplugQuietCheers(t) {
    if (!cheers) return;
    for (let i = 0; i < cheers.length; i++) {
      const v = cheers[i];
      if (v.plugged && t >= v.quietAt) plugCheer(v, false);
    }
  }

  // rebuildCtx() / hide-show restart the engine via startEngineGraph(), which
  // bypasses the startEngine wrapper below — so a bed built on the old context
  // would keep aiming dead nodes (silent crowd, leaked BufferSources on the
  // closed ctx). Re-bind whenever the live context or SFX bus moved, and never
  // treat a bedGain whose AudioContext is already "closed" as attached (#3289).
  function ctxLive(c) {
    return !!(c && c.state !== "closed");
  }
  function ensureAttached() {
    const c = context(), d = sfxBus();
    if (!c || !d || !ctxLive(c)) {
      // Stale host still naming a closed ctx (mid-rebuild): drop the dead bed so
      // update()/inspect never treat bedGain as attached (#3289).
      if (bedSrc) detach();
      return false;
    }
    if (bedSrc && actx === c && bus === d && ctxLive(actx)) return true;
    return attach(c, d);
  }

  function crowdLevel() {
    return host && host.crowdLevel ? host.crowdLevel() : 1;
  }

  function attach(ac, dest) {
    const c = ac || context();
    const d = dest || sfxBus();
    if (!c || !d || !ctxLive(c)) return false;
    if (bedSrc && actx === c && bus === d && ctxLive(actx)) return true;
    // A muted cold start has no bed to silence. Allocate its five looping sources
    // when the master and SFX bus can actually play them.
    if (bedSrc) detach();
    if (!sfxOk()) return false;
    actx = c;
    bus = d;
    // Trim after the individual envelopes so a change also reaches cheers already playing.
    trim = c.createGain();
    trim.gain.value = crowdLevel();
    trim.connect(d);
    const noise = GameAudioSignal.noiseBuffer(c);
    bedSrc = c.createBufferSource();
    bedSrc.buffer = noise;
    bedSrc.loop = true;
    bedFilt = c.createBiquadFilter();
    bedFilt.type = "bandpass";
    bedFilt.frequency.value = 900;
    if (bedFilt.Q) bedFilt.Q.value = 0.7;
    bedGain = c.createGain();
    bedGain.gain.value = 0;
    bedPan = c.createStereoPanner ? c.createStereoPanner() : null;
    if (bedPan && bedPan.pan) bedPan.pan.value = 0;
    bedSrc.connect(bedFilt);
    bedFilt.connect(bedGain);
    if (bedPan) { bedGain.connect(bedPan); bedPan.connect(trim); }
    else bedGain.connect(trim);
    try { bedSrc.start(0); } catch (e) { /* already */ }

    cheerPool = lowPower() ? CHEER_POOL_MOBILE : CHEER_POOL_DESKTOP;
    cheers = [];
    for (let i = 0; i < cheerPool; i++) {
      const src = c.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const filt = c.createBiquadFilter();
      filt.type = "bandpass";
      filt.frequency.value = 1400;
      if (filt.Q) filt.Q.value = 1.1;
      const g = c.createGain();
      g.gain.value = EMPTY;
      src.connect(filt);
      filt.connect(g);   // g joins trim on its first cheer (plugCheer, #13713)
      try { src.start(0); } catch (e) { /* already */ }
      cheers.push({ src, filt, g, freeAt: 0, played: false, held: 0, plugged: false, quietAt: 0 });
    }
    return true;
  }

  function silence(t) {
    if (!bedGain) return;
    const at = t != null ? t : now();
    aim(bedGain.gain, 0, at, 0.08);
    if (cheers) {
      for (let i = 0; i < cheers.length; i++) {
        // A cheer's own exponential ramp is still pending and REPLACES a later setTarget (Web Audio §SetTarget
        // then ramp: measured louder, not quieter, in Chromium). Cut the envelope where it stands first.
        const g = cheers[i].g.gain;
        // An unused countdown voice already has its fade to zero. Once a
        // voice played, keep the full hold sequence for its interleaved ramps.
        if (!cheers[i].played && g._apexCrowdTgt === 0 && cheers[i].freeAt <= at) continue;
        if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(at); else if (g.cancelScheduledValues) g.cancelScheduledValues(at);
        g._apexCrowdTgt = undefined;
        aim(g, 0, at, 0.05);
        cheers[i].freeAt = at;
        cheers[i].quietAt = at + 0.5;   // 10 time constants of the 0.05 cut before unplugging
        // Two holds cover the envelope the fire scheduled (the pinned next grid update); after them the
        // voice sits at 0 like an unused one, so later countdown updates stop rewriting it (#7402).
        if (cheers[i].played && ++cheers[i].held >= 2) cheers[i].played = false;
      }
    }
    swellUntil = 0;
    swellAmt = 0;
  }

  let resultsEl = null;   // the static shell's #results, looked up until found (liveOk runs every setEngine)
  function resultsOpen() {
    try {
      const el = resultsEl || (resultsEl = typeof document !== "undefined" && document.getElementById
        ? document.getElementById("results") : null);
      return !!(el && !el.hidden);
    } catch (e) { return false; }
  }

  /** Bed may run only in a live, unpaused race with SFX on. */
  function liveOk() {
    if (!sfxOk()) return false;
    if (!G) return false;
    if (G.state !== "race") return false;
    if (G.paused) return false;
    if (photoState && photoState.mode) return false;
    if (resultsOpen()) return false;
    return true;
  }

  function pitStraightBoost(player) {
    if (!player || player.s == null || !G || !G.track) return 0;
    const L = G.track.total || 0;
    if (!(L > 0)) return 0;
    let frac = player.s / L;
    frac = frac - Math.floor(frac);
    if (frac < 0) frac += 1;
    const d = Math.min(frac, 1 - frac);
    if (!(d < PIT_WINDOW)) return 0;
    return 1 - d / PIT_WINDOW;
  }

  function cacheStands() {
    standN = 0;
    standTrack = G && G.track ? G.track : null;
    if (!standTrack || !standTrack.props) return;
    const props = standTrack.props.list || standTrack.props;
    const max = 48;
    if (!standX) { standX = new Float32Array(max); standZ = new Float32Array(max); }
    for (let i = 0; i < props.length && standN < max; i++) {
      const p = props[i];
      if (!p) continue;
      const k = p.kind || (p.meta && p.meta.kind) || "";
      if (k !== "crowd" && k !== "crowdRiser" && k !== "grandstand" && k !== "stand") continue;
      const x = p.x != null ? p.x : (p.p && p.p[0]);
      const z = p.z != null ? p.z : (p.p && p.p[2]);
      if (x == null || z == null || !isFinite(x) || !isFinite(z)) continue;
      standX[standN] = x;
      standZ[standN] = z;
      standN++;
    }
  }

  /** Lateral pan in [-PAN_MAX, PAN_MAX] from a world stand vs the listener heading (rivals.js frame). */
  function standPan(basis, sx, sz) {
    if (!basis || !basis.valid) return 0;
    const dx = sx - basis.x, dz = sz - basis.z;
    const lat = dx * basis.rightX + dz * basis.rightZ;
    const arc = dx * basis.fwdX + dz * basis.fwdZ;
    return PAN_MAX * Math.max(-1, Math.min(1, lat / Math.max(3, Math.abs(arc) + 3)));
  }

  // Reused record — nearestGrandstand() fills and returns it (no per-frame object alloc).
  const _nearestStand = { boost: 0, pan: 0 };
  function nearestGrandstand(basis) {
    const out = _nearestStand;
    out.boost = 0;
    out.pan = 0;
    if (!(standN > 0) || !basis || !basis.valid) return out;
    let best = 0, bestSx = 0, bestSz = 0, have = false;
    for (let i = 0; i < standN; i++) {
      const dx = standX[i] - basis.x, dz = standZ[i] - basis.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (!(d < STAND_RANGE)) continue;
      const near = STAND_REF / (STAND_REF + Math.max(0, d - STAND_REF));
      if (near > best) {
        best = near;
        bestSx = standX[i];
        bestSz = standZ[i];
        have = true;
      }
    }
    out.boost = best;
    if (have) out.pan = standPan(basis, bestSx, bestSz);
    return out;
  }

  // `once`: a once-per-race event (the chequered flag) that the spacing gap must
  // not swallow. It still needs a free voice and a live race.
  function fireCheer(peak, dur, once, force) {
    if (!cheers || !cheers.length || !actx) return false;
    if (!sfxOk() || (!force && !liveOk())) return false;
    const t0 = now();
    if (!once && t0 - lastCheerT < CHEER_MIN_GAP * 0.35) return false;
    let v = null;
    for (let i = 0; i < cheers.length; i++) {
      if (cheers[i].freeAt <= t0) { v = cheers[i]; break; }
    }
    if (!v) return false;
    lastCheerT = t0;
    const pk = Math.min(CHEER_PEAK, peak || CHEER_PEAK) * (lowPower() ? 0.7 : 1);
    const d = dur > 0 ? dur : 0.55;
    const g = v.g.gain;
    v.played = true; v.held = 0;
    plugCheer(v, true);
    g.cancelScheduledValues(t0);
    g.setValueAtTime(EMPTY, t0);
    g.linearRampToValueAtTime(pk, t0 + 0.04);
    g.exponentialRampToValueAtTime(EMPTY, t0 + d);
    if (v.filt.frequency) {
      const f0 = 1100 + (t0 * 97) % 900;
      v.filt.frequency.setValueAtTime(f0, t0);
    }
    v.freeAt = t0 + d + 0.05;
    v.quietAt = v.freeAt;   // the exponential ramp reached EMPTY at t0 + d
    return true;
  }

  function swell(amount, seconds) {
    const t = now();
    const a = Math.min(SWELL_CAP, Math.max(0, +amount || 0));
    const s = Math.max(0.2, +seconds || 1);
    if (a >= swellAmt || t >= swellUntil) {
      swellAmt = a;
      swellUntil = t + s;
    } else {
      swellUntil = Math.max(swellUntil, t + s * 0.5);
    }
    // force: podium swell runs after state leaves "race", when the bed is silent.
    fireCheer(a * 0.9, Math.min(1.2, s * 0.7), false, true);
  }

  // THE MOMENTS both the cheer and the 3D stands react to. mem: { car, place, raceT, fin, gainT, gainTo }, one per
  // reader: update() runs only with a live audio graph, excite() on every drawn frame, sound on or off. car is a
  // WeakRef: it reaches the whole track, and with neither reader running nobody forgets it. Returns
  // GAIN | FINISH bits. A car's place is `rank` (game.js ranked[]); cars never had a `pos`, so no pass ever cheered.
  const GAIN = 1, FINISH = 2, REGAIN_S = 3;
  const eventMem = () => ({ car: null, place: 0, raceT: NaN, fin: false, gainT: NaN, gainTo: 0 });
  function forget(m) { m.car = null; m.place = 0; m.raceT = NaN; m.fin = false; m.gainT = NaN; m.gainTo = 0; }
  function moments(m, player) {
    const place = player.rank | 0, rt = G ? G.raceT : NaN, ses = G ? G.session : undefined;
    // A rewind / flashback restores an older raceT and, with it, a better place: re-seed the place
    // so the jump is not a pass (#6886 row 8; the same edge CarSfx.update uses). A car first seen (the start,
    // another car to follow, back from a mute) only seeds: what it did before is not news.
    if (Number.isFinite(rt) && rt + 0.02 < m.raceT) { m.place = 0; m.gainT = NaN; }
    if (player !== (m.car && m.car.deref())) { forget(m); m.car = new WeakRef(player); m.fin = !!player.finished; }
    if (Number.isFinite(rt)) m.raceT = rt;
    let ev = 0;
    // Outside a race the ranks follow distance covered, not a result.
    if (m.place > 0 && place > 0 && place < m.place && (ses === undefined || ses === "race")) {
      // Two cars side by side trade the place every few steps: taking the same one back is not news for REGAIN_S.
      if (!(rt - m.gainT < REGAIN_S && place >= m.gainTo)) { ev = GAIN; m.gainT = rt; m.gainTo = place; }
    }
    if (place > 0) m.place = place;
    if (player.finished && !m.fin) ev |= FINISH;
    m.fin = !!player.finished;
    return ev;
  }

  const heard = eventMem(), seen = eventMem();   // the cheer's record and the stands'
  function checkEvents(player) {
    if (!player) return;
    const ev = moments(heard, player), pos = heard.place;
    if (ev & GAIN) {
      if (pos <= 3) {
        swell(0.055 + 0.015 * (4 - pos), 1.1);
      } else {
        const tEv = now();
        if (tEv - lastOvertakeSwellT >= OVERTAKE_SWELL_COOLDOWN) {
          const amt = (0.028 + 0.004 * Math.max(0, 12 - pos)) * 0.45;
          swell(amt, 0.75);
          lastOvertakeSwellT = tEv;
        }
      }
    }
    if (ev & FINISH) {
      swell(0.09, 2.2);
      // THE FLAG'S OWN CHEER, past the spacing gap (`once`). The swell's cheer
      // just set lastCheerT, so the gap always refused this one; and when a
      // grandstand or position cheer had fired in the 0.84 s before the line,
      // the gap refused the swell's cheer too and the flag got no cheer at all.
      // Now it layers on the swell's cheer, or stands alone when that was spaced out.
      fireCheer(CHEER_PEAK, 0.9, true);
    }
  }

  // THE STANDS RISE (frame.crowdExcite, 0..1): the same moments, for the eye. Render only, no audio node or clock:
  // up in RISE_S, back down over FALL_S. `reduced` (reduced motion) holds it at 0.
  const RISE_S = 0.15, FALL_S = 3;
  let excited = 0, exciteTo = 0;
  function excite(dt, reduced) {
    const st = G ? G.state : "", player = G ? G.player : null;
    if (!player || reduced || (st !== "race" && st !== "results")) { forget(seen); return excited = exciteTo = 0; }
    if (G.raceT + 0.02 < seen.raceT) excited = exciteTo = 0;   // a rewind takes the jump back too
    const ev = moments(seen, player);
    if (ev & FINISH) exciteTo = 1;
    else if (ev & GAIN && st === "race") exciteTo = Math.max(exciteTo, seen.place <= 3 ? 1 : 0.7);
    const step = dt > 0 ? dt : 0;
    if (excited < exciteTo) { excited = Math.min(exciteTo, excited + step / RISE_S); if (excited >= exciteTo) exciteTo = 0; }
    else { exciteTo = 0; excited = Math.max(0, excited - step / FALL_S); }
    return excited;
  }

  function update() {
    if (!ensureAttached()) return;
    const t = now();
    aim(trim.gain, crowdLevel(), t, 0.04);
    if (G && G.track !== standTrack) cacheStands();
    unplugQuietCheers(t);

    const live = liveOk();
    let target = 0;
    if (live) {
      const mul = lowPower() ? 0.55 : 1;
      const pit = pitStraightBoost(G.player);
      const basis = typeof GameCams !== "undefined" && GameCams && GameCams.getListenerBasis
        ? GameCams.getListenerBasis() : null;
      const stand = nearestGrandstand(basis);
      const stands = stand.boost;
      const prox = pit > stands ? pit : stands;
      if (bedPan && bedPan.pan) aim(bedPan.pan, stand.pan, t, 0.18);
      target = BED * mul * (1 + prox * ((NEAR / BED) - 1));
      if (t < swellUntil) {
        const rem = swellUntil - t;
        const fade = rem > 0.4 ? 1 : rem / 0.4;
        target = Math.min(SWELL_CAP, target + swellAmt * fade);
      }
      checkEvents(G.player);
      // Sparse ambient cheers — not every frame; gated by wall time.
      if (t - lastCheerT > CHEER_MIN_GAP && prox > 0.35 && (t * 10) % 17 < 1) {
        fireCheer(0.035 + 0.03 * prox, 0.45);
      }
    } else forget(heard);   // muted or paused: places taken meanwhile are not cheered late
    aim(bedGain.gain, target, t, live ? 0.22 : 0.08);
  }

  function bindHost(h) {
    if (h) host = h;
  }

  function bind(game, photo) {
    if (game) G = game;
    if (photo) photoState = photo;
    wrapGameAudio();
    if (context() && sfxBus()) attach();
  }

  const crowdHooks = {
    order: 20,
    bindHost(h) { bindHost(h); },   // GameAudio.registerLayer hands over the engine's AudioHost record
    idle(on) { idle(on); },
    before: {
      sfxEnabled(b) { sfxOn = !!b; },
    },
    after: {
      start() { try { ensureAttached(); } catch (e) { /* bed must not break the engine */ } },
      stop() { try { silence(); forget(heard); standTrack = null; standN = 0; } catch (e) { /* */ } },   // the stands cache held the race's whole track into the menu
      setEngine() { try { update(); } catch (e) { /* bed must not break the engine */ } },
      gridIdle() { try { silence(); forget(heard); } catch (e) { /* */ } },
      sfxEnabled(b) { if (!b) try { silence(); } catch (e) { /* */ } },
    },
  };
  function wrapGameAudio() {
    if (wrapped) return;
    const ga = gameAudio();
    publishAudioLayer("crowd", crowdHooks);
    if (ga && !ga._stub && typeof ga.registerLayer === "function") wrapped = true;
  }

  wrapGameAudio();   // registerLayer (or the stub queue, adopted at engine eval) binds the host

  function inspect() {
    return {
      attached: !!bedSrc,
      live: liveOk(),
      bed: bedGain && bedGain.gain ? +(bedGain.gain._apexCrowdTgt ?? bedGain.gain.value) : 0,
      pan: bedPan && bedPan.pan ? +(bedPan.pan._apexCrowdTgt ?? bedPan.pan.value) : 0,
      swell: tSwell(),
      cheers: cheerPool,
      stands: standN,
      sfxOn: !!sfxOn,
      // Which AudioContext owns the bed graph (null when detached). Tests for
      // #3289 assert this identity after rebuildCtx / a closed-ctx swap.
      ctx: actx,
      bedGain: bedGain,
      bedPan: bedPan,
    };
  }
  function tSwell() {
    const t = now();
    return t < swellUntil ? swellAmt : 0;
  }

  const api = {
    bindHost, bind, attach, detach, silence, update, fireCheer, swell, excite,
    inspect, liveOk, idle,
    // test hooks (inspect().bedGain already exposes the GainNode)
    _resetEvents() { forget(heard); swellUntil = 0; swellAmt = 0; lastCheerT = -1e9; lastOvertakeSwellT = -1e9; },
    _standPan(b, sx, sz) { return standPan(b, sx, sz); },
    _setPos(p) { heard.car = new WeakRef(G.player); heard.place = p | 0; heard.gainT = NaN; },
    _cheerPool() { return cheers ? cheers.length : 0; },
  };
  if (AUDIO_LAYER_KEY) Object.defineProperty(api, AUDIO_LAYER_KEY, { value: crowdHooks });
  return api;
})();
Object.freeze(CrowdAudio);
