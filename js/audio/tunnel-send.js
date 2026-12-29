/* GameAudioTunnel: the enclosed-tunnel send (#13572). Inside a circuit's tunnel arc the engine and tyre noise
 * bloom into a short, bright reverb; leaving it plays a brief whoosh back to open air. Pure helpers (arc lookup,
 * crossfade curve, camera weight) plus one layer that builds its nodes on the first tunnel race, drops them on a circuit without
 * a tunnel, and only aims gains per frame. */
"use strict";

var GameAudioTunnel = (function () {
  // The tunnel arc is the circuit's measured bore, `def.rainShelter` (racing-space lap fractions, the same
  // window the roof mesh and the rain cover read; js/circuits/monaco.js). A circuit without one has no tunnel.
  // Short and bright: concrete a few metres away on every side, nothing like the open venue tail (venue.js).
  const IR = Object.freeze({ decay: 0.55, damp: 7200 });
  const WET = 0.34;                 // tunnel return at full enclosure, onboard
  const WET_PHONE = 0.26;           // the delay-pair stand-in is drier per unit gain than the convolver
  const XFADE_S = 0.18;             // s: portal crossfade, walked through crossfade() (~12 m at 250 km/h)
  const AIM_TAU = 0.03;             // s: smoothing of each per-frame aim only
  const FB = 0.3;                   // phone delay pair: both taps sum into one feedback gain, loop 2*FB < 1
  const MAX_JUMP = 0.02;            // lap fraction per frame: more is a respawn or teleport, not driving
  // Onboard ears sit inside the bore; a TV camera on the outside hears it from a distance. Keyed like CAM_MIX.
  const CAM_WEIGHT = Object.freeze({ onboard: 1.0, chase: 0.75, tv: 0.35 });
  const WHOOSH_PEAK = 0.09, WHOOSH_LEN = 0.5, WHOOSH_HZ0 = 2600, WHOOSH_HZ1 = 520;
  const DROP_MS = 500;              // ms: 10 time constants of silence()'s 0.05 s fade, then the graph is dropped
  const MIN_INSIDE_S = 0.25;        // no whoosh for a grazing frame at the portal

  /** Tunnel arc ranges of a (built) def as [{ start, end }] lap fractions; [] when the circuit has none. */
  function ranges(def) {
    const b = def && def.rainShelter;
    if (!b || !(b.end > b.start) || !(b.start >= 0) || !(b.end <= 1)) return [];
    return [{ start: b.start, end: b.end }];
  }

  /** True when lap fraction `frac` lies in a range; both portals count as inside. */
  function inTunnel(list, frac) {
    if (!list || !list.length || !Number.isFinite(frac)) return false;
    let f = frac - Math.floor(frac);
    for (let i = 0; i < list.length; i++) if (f >= list[i].start && f <= list[i].end) return true;
    return false;
  }

  /** Equal-power crossfade: x 0 = open air, 1 = fully enclosed. Returns the tunnel send's share. */
  function crossfade(x) {
    const c = x > 1 ? 1 : x > 0 ? x : 0;
    return Math.sin(c * Math.PI / 2);
  }

  /** The camera's weight on the effect; unknown kinds read as chase (the neutral mix). */
  function camWeight(kind) {
    return CAM_WEIGHT[kind] != null ? CAM_WEIGHT[kind] : CAM_WEIGHT.chase;
  }

  /** Return gain for enclosure x, camera kind and tier. 0 whenever x is 0. */
  function wetGain(x, kind, phone) {
    return crossfade(x) * camWeight(kind) * (phone ? WET_PHONE : WET);
  }

  // ---- the layer: one instance, fed by venue.js (def, camera, source node) and the engine's layer hooks ----
  let host = null, G = null;
  let list = [], camKind = "chase", source = null, sfxOn = true;
  let actx = null, input = null, ret = null, wet = null, out = null, phoneGraph = false;
  let inner = [];                   // the nodes between input and ret: the convolver, or the phone delay loop
  let idled = false;                // engine off (engine.js idleLayers): the graph is kept but unplugged
  let dropTimer = null;             // pending detach after a circuit without a tunnel was picked
  let whBuf = null, whFilt = null, whGain = null;
  let inside = false, enteredAt = 0, aimedWet = NaN, x = 0, lastT = NaN, lastFrac = NaN;
  const IR_CACHE = new WeakMap();   // ctx -> AudioBuffer

  function now() { return host && host.now ? host.now() : actx ? actx.currentTime : 0; }
  function ctxNow() { return host && host.context ? host.context() : null; }
  function busNow() { return host && host.sfxBus ? host.sfxBus() : null; }
  function masterNow() { return host && host.master ? host.master() : null; }
  function phone() { return !!(host && host.lowTier && host.lowTier()); }

  function buildIR(ctx) {
    const hit = IR_CACHE.get(ctx);
    if (hit) return hit;
    const sr = ctx.sampleRate, len = Math.max(1, Math.floor(sr * IR.decay));
    const buf = ctx.createBuffer(2, len, sr), a = Math.exp((-2 * Math.PI * IR.damp) / sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      // A dense early cluster (slap off walls a few metres away), then a fast tail.
      for (let i = 0; i < len; i++) {
        lp = (1 - a) * (Math.random() * 2 - 1) + a * lp;
        d[i] = lp * Math.pow(1 - i / len, 3.2);
      }
    }
    IR_CACHE.set(ctx, buf);
    return buf;
  }

  function whooshBuffer(ctx) {
    const sr = ctx.sampleRate, len = Math.max(1, Math.floor(sr * WHOOSH_LEN));
    const buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1);
    return buf;
  }

  /* Build the nodes, kept until detach(): sfx bus -> input -> (convolver | filtered delay pair) -> ret -> wet -> master.
   * The tap is the SFX bus itself (engine, tyres, rivals; post SFX volume and mute), so the send needs neither the
   * venue reverb's send (absent on phones, muted by SPACE) nor an engine.js change. It returns into master, never
   * the SFX bus, so it cannot feed itself. */
  function attach() {
    const ctx = ctxNow(), bus = busNow(), master = masterNow();
    if (!ctx || !bus || !master) return false;
    if (actx === ctx && input && out === master) { if (source !== bus) tap(bus); return true; }
    detach();
    actx = ctx; out = master; phoneGraph = phone();
    input = ctx.createGain();
    ret = ctx.createBiquadFilter(); ret.type = "highshelf"; ret.frequency.value = 2500; ret.gain.value = 4;   // bright
    wet = ctx.createGain(); wet.gain.value = 0;
    if (phoneGraph) {
      // Phones: a ConvolverNode is among the most expensive nodes (engine.js mobile tiering) — two short
      // cross-fed delays through a lowpass read as the same slap for a fraction of the cost.
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 5200;
      const dl = ctx.createDelay(0.1), dr = ctx.createDelay(0.1), fb = ctx.createGain();
      dl.delayTime.value = 0.029; dr.delayTime.value = 0.043; fb.gain.value = FB;
      inner = [lp, dl, dr, fb];
      input.connect(lp); lp.connect(dl); lp.connect(dr);
      dl.connect(fb); dr.connect(fb); fb.connect(lp);
      dl.connect(ret); dr.connect(ret);
    } else {
      const conv = ctx.createConvolver();
      conv.buffer = buildIR(ctx);
      inner = [conv];
      input.connect(conv).connect(ret);
    }
    ret.connect(wet);
    whBuf = whooshBuffer(ctx);
    whFilt = ctx.createBiquadFilter(); whFilt.type = "bandpass"; whFilt.Q.value = 0.9; whFilt.frequency.value = WHOOSH_HZ1;
    whGain = ctx.createGain(); whGain.gain.value = 0;
    whFilt.connect(whGain);
    source = null; aimedWet = NaN; x = 0;
    tap(bus);
    return true;
  }

  /** Plug the graph in: bus -> input, wet -> master, and the whoosh -> bus (an SFX: it rides the bus volume and
   *  mute). `source` is the bus it is plugged into; a bus rebuilt on the same context drops the old edges. */
  function tap(bus) {
    untap();
    try { bus.connect(input); wet.connect(out); whGain.connect(bus); source = bus; } catch (e) { source = null; }
  }

  function untap() {
    if (source) try { source.disconnect(input); } catch (e) { /* closed */ }
    for (const n of [wet, whGain]) if (n) try { n.disconnect(); } catch (e) { /* closed */ }
    source = null;
  }

  function detach() {
    if (dropTimer) { clearTimeout(dropTimer); dropTimer = null; }
    untap();
    // `inner` too: the phone delay pair feeds itself, so cutting only its ends would leave the loop connected.
    for (const n of [input, ret, whFilt, ...inner]) if (n) try { n.disconnect(); } catch (e) { /* closed */ }
    actx = input = ret = wet = out = whFilt = whGain = whBuf = null; inner = [];
    inside = false; aimedWet = NaN; x = 0; lastT = lastFrac = NaN;
  }

  /** Engine off: unplug the kept graph so it renders nothing in the menus. Engine on: plug it back. */
  function idle(on) {
    idled = !!on;
    if (!input) return;
    if (idled) { silence(); untap(); } else if (list.length) attach();
  }

  function setDef(def) {
    list = ranges(def);
    if (list.length) { if (dropTimer) { clearTimeout(dropTimer); dropTimer = null; } return; }
    if (!input) return;
    silence();
    if (!dropTimer) dropTimer = setTimeout(detach, DROP_MS);   // a second pick inside the fade keeps the deadline
  }
  function setCamera(kind) { camKind = typeof kind === "string" ? kind : "chase"; aimedWet = NaN; }
  function bind(game) { if (game) G = game; }

  function aimWet(v, tau) {
    if (!wet || v === aimedWet) return;
    wet.gain.setTargetAtTime(v, now(), tau);
    aimedWet = v;
  }

  function silence() {
    inside = false; x = 0; lastT = lastFrac = NaN;
    aimWet(0, 0.05);
    if (whGain) { const t = now(); whGain.gain.cancelScheduledValues(t); whGain.gain.setTargetAtTime(0, t, 0.02); }
  }

  function whoosh() {
    if (!actx || !whBuf || !whFilt) return;
    const t = now(), src = actx.createBufferSource();   // a one-shot source per exit, not per frame
    src.buffer = whBuf; src.connect(whFilt);
    whFilt.frequency.cancelScheduledValues(t);
    whFilt.frequency.setValueAtTime(WHOOSH_HZ0, t);
    whFilt.frequency.exponentialRampToValueAtTime(WHOOSH_HZ1, t + WHOOSH_LEN);
    const peak = WHOOSH_PEAK * (0.5 + 0.5 * camWeight(camKind));
    whGain.gain.cancelScheduledValues(t);
    whGain.gain.setValueAtTime(0.0001, t);
    whGain.gain.linearRampToValueAtTime(peak, t + 0.04);
    whGain.gain.exponentialRampToValueAtTime(0.0001, t + WHOOSH_LEN);
    src.start(t); src.stop(t + WHOOSH_LEN + 0.02);
    src.onended = () => { try { src.disconnect(); } catch (e) { /* */ } };
  }

  /** Per frame (after GameAudio.setEngine): aim the tunnel wet from the player's lap fraction. */
  function update() {
    if (!list.length || idled) return;
    if (!sfxOn || !G || G.state !== "race" || G.paused || !attach()) { if (inside || aimedWet > 0) silence(); return; }
    const p = G.player, L = G.track && G.track.total, t = now();
    const frac = p && L > 0 ? p.s / L : NaN;
    const in_ = inTunnel(list, frac);
    let jump = Math.abs(frac - lastFrac);
    if (jump > 0.5) jump = 1 - jump;                       // the line crossing is not a teleport
    const teleport = jump > MAX_JUMP;
    if (in_ && !inside) enteredAt = t;
    else if (!in_ && inside && !teleport && t - enteredAt >= MIN_INSIDE_S) whoosh();
    // Walk the enclosure toward its target over XFADE_S; a teleport snaps it.
    const dt = Number.isFinite(lastT) ? Math.max(0, t - lastT) : 0, step = dt / XFADE_S, goal = in_ ? 1 : 0;
    x = teleport ? goal : goal > x ? Math.min(goal, x + step) : Math.max(goal, x - step);
    inside = in_; lastT = t; lastFrac = frac;
    aimWet(wetGain(x, camKind, phoneGraph), AIM_TAU);
  }

  function inspect() {
    return { ranges: list.slice(), inside, enclosure: x, cam: camKind, phone: phoneGraph, attached: !!input,
      wet: wet ? +wet.gain.value.toFixed(4) : 0, sourced: !!source };
  }

  const hooks = {
    order: 40,
    idle,
    bindHost(h) { if (h) host = h; },
    before: { sfxEnabled(b) { sfxOn = !!b; } },
    after: {
      setEngine() { try { update(); } catch (e) { /* a layer must not break the engine */ } },
      stop() { try { silence(); } catch (e) { /* */ } },
      gridIdle() { try { silence(); } catch (e) { /* */ } },
      sfxEnabled(b) { if (!b) try { silence(); } catch (e) { /* */ } },
    },
  };
  (function publish() {
    let ga = null;
    try { const sig = globalThis.GameAudioSignal; ga = sig && sig.audio ? sig.audio() : null; } catch (e) { ga = null; }
    if (ga && typeof ga.registerLayer === "function") ga.registerLayer("tunnel", hooks);
    else if (ga) {
      const q = ga._layerQueue || (ga._layerQueue = []);
      const at = q.findIndex((r) => r && r.name === "tunnel");
      if (at >= 0) q[at] = { name: "tunnel", hooks }; else q.push({ name: "tunnel", hooks });
    }
  })();

  return Object.freeze({
    WET, FB, ranges, inTunnel, crossfade, camWeight, wetGain,
    setDef, setCamera, bind, update, inspect, hooks, _detach: detach,
  });
})();
