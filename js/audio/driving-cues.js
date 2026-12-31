/* Apex 26 — assist-gated audio driving cues (braking tone + L/R corner calls).
   DrivingCues.create(G). Own slider `audioCues` (1 = OFF). Reads Tracks.curvature
   only when the slider is ON — never the race-radio / coach text queue.
   Distinct timbre from GameAudio.brakeCue; ducks while BrakeCue is already
   pulsing. Product #9: docs/notes/PRODUCT-BRAINSTORM-2026-09-16.md. */
var DrivingCues = (function () {
  "use strict";

  const FIXED_DT = (typeof PhysicsConsts !== "undefined" && PhysicsConsts.FIXED_DT) || 1 / 60, PC = PhysicsConsts;
  const LOOK_LO = 0.9, LOOK_HI = 2.0;
  const K_CALL = 0.012;          // |k| above this is a corner worth calling
  const CALL_COOLDOWN_M = 80;    // metres of arc between calls
  // ANY two calls (opposite side included) need both gaps: crawling through a
  // chicane flipped the peak side every few ticks (8 calls in ~3 s at Monza T1
  // while nearly stopped); the closest legitimate race-pace pair measured was
  // 1.38 s / 69 m apart (Suzuka, Monza), well clear of both.
  const CALL_MIN_GAP_S = 0.7, CALL_MIN_GAP_M = 12;
  const BRAKE_GATE = 0.14;
  const PERIOD_LO = 0.50, PERIOD_HI = 0.11;
  const clamp = M4.clamp;   // shared scalar helper (js/core/mat4.js)
  // The PREDICTIVE brake cue owns the pulse (the drive tone ducks under it).
  const brakeCueBusy = () => (typeof BrakeCue !== "undefined") && !!BrakeCue.on
    && BrakeCue.on() && !!BrakeCue.debug && (BrakeCue.debug().urgency || 0) >= BRAKE_GATE;

  // v1 = OFF. v2..10 = cues on; lookahead grows with the notch.
  function fromSlider(v) {
    const n = +v;
    if (!(n > 1)) return { on: false, lookSec: 1.2 };
    return { on: true, lookSec: LOOK_LO + (LOOK_HI - LOOK_LO) * (n - 2) / 8 };
  }
  function labelOf(v) { return v <= 1 ? "OFF" : "CUES " + v; }

  // The urgency maths has ONE home, BrakeCue.urgencyOf (#11251 H15): read at call time, because this
  // LAZY_AUDIO file can evaluate before the race-tier brake-cue.js. No BrakeCue yet reads as 0 (no cue).
  // Output 0..1 only — never a brake command.
  function urgencyOf(speed, k, dist, axEstSm, latMax, brake, df, vTop) {
    return typeof BrakeCue !== "undefined" && BrakeCue.urgencyOf
      ? BrakeCue.urgencyOf(speed, k, dist, axEstSm, latMax, brake, df, vTop) : 0;
  }

  // Sign of a peak curvature: +1 = LEFT (+k), -1 = RIGHT, 0 = straight.
  function sideOfPeak(bestK) {
    if (Math.abs(bestK) < K_CALL) return 0;
    return bestK > 0 ? 1 : -1;
  }

  // Metres ahead of s0 where the called corner ends: from the NEAREST entry of
  // `side` in the window (first sample with k*side >= K_CALL), walk on until the
  // turn opens (|k| < K_CALL/2, hysteresis so a double-apex dip stays one turn)
  // or flips side. Nearest — not sharpest — so a sharper second turn already in
  // the lookahead does not stretch exit past the first. Capped at one lap / 3 km.
  const EXIT_STEP_M = 5, EXIT_CAP_M = 3000;
  function cornerExit(track, s0, lookM, samples, side) {
    if (!track || typeof Tracks === "undefined" || !(lookM > 0) || !side) return 0;
    const L = track.total || 1;
    const n = Math.max(2, samples | 0);
    let entryD = 0, found = false;
    for (let i = 1; i <= n; i++) {
      const dist = lookM * i / n;
      const k = Tracks.curvature(track, ((s0 + dist) % L + L) % L) * side;
      if (k >= K_CALL) { entryD = dist; found = true; break; }
    }
    if (!found) return 0;
    const cap = Math.min(L, EXIT_CAP_M);
    let d = entryD;
    while (d < cap) {
      d += EXIT_STEP_M;
      const k = Tracks.curvature(track, ((s0 + d) % L + L) % L) * side;
      if (k < K_CALL * 0.5) break;
    }
    return Math.min(d, cap);
  }

  let inst = null;

  /** Real-race WATCH (js/race/real-race.js): nobody is driving — same gate as assist cues in engine.js. */
  function watchPlayback() {
    return !!(GameAudio && GameAudio.assistPlaybackQuiet && GameAudio.assistPlaybackQuiet());
  }

  function create(G) {
    // The audible gate is RadioVoice.audioOn(G) (#7934 member 7): stored setting AND mixer.
    Log.info("audio", "DrivingCues.create");
    // THE SAVED LEVEL, not OFF. steer-tuning.js restores it at boot, but under
    // LAZY_AUDIO that restore lands on the stub's noop setLevel, and this
    // create() (game.js onAudioReady) is the real module's first breath.
    const saved = G && G.store && G.store.get ? +G.store.get("audioCues", 1) : 1;
    let level = Number.isFinite(saved) ? clamp(saved, 1, 10) : 1;
    let cfg = fromSlider(level);
    let nextBrakeT = 0, lastMs = 0, lastU = 0;
    // callArmed: a SAME-side call needs the called turn to be behind the car —
    // either the window ran straight, or the car has travelled past that turn's
    // exit (callExitM, metres from lastCallS). Distance alone re-called a turn
    // still inside the lookahead every CALL_COOLDOWN_M (a 400 m sweeper said "L"
    // six times); straight-only re-arming missed a second same-side turn after a
    // straight shorter than the window.
    let lastCallS = null, lastCallSide = 0, callArmed = true, callExitM = 0;
    let lastCallMs = -Infinity;
    let brakeFired = 0, callFired = 0;
    let conditionAware = !(G && G.store && G.store.get("conditionCues", true) === false);   // default ON (#2177)
    const capacity = {};
    function setConditionAware(on) { conditionAware = on === true; delete capacity.lat; delete capacity.brake; }

    function setLevel(v) {
      if (typeof v === "number" && isFinite(v)) {
        level = clamp(v, 1, 10);
        cfg = fromSlider(level);
      }
    }

    // Inject the row (keeps shellNodes flat). Sits after PREDICTIVE CUE and its help (#15786).
    // Under LAZY_AUDIO this runs long after steer-tuning's boot wiring, so the
    // row paints and wires ITSELF (store, live level, label). steer-tuning only
    // adds the preset-chip clear, by delegation on #advanced-inner.
    (function ensureSlider() {
      if (typeof document === "undefined" || !G.$) return;
      if (!G.$("pm-audiocues")) {
        const cue = G.$("pm-brakecue");
        const row = cue && cue.closest ? cue.closest("label") : null;
        const host = row && row.parentNode;
        if (!host) return;
        const lab = document.createElement("label");
        lab.className = "tune-row";
        lab.innerHTML = '<span class="tune-label">AUDIO DRIVING CUES <b id="pm-audiocues-v">OFF</b></span>'
          + '<input id="pm-audiocues" type="range" min="1" max="10" step="1" value="1" '
          + 'aria-label="Audio driving cues: braking tone and left right corner calls" aria-describedby="pm-audiocues-help">';
        const help = row.nextElementSibling;
        const after = help && help.classList && help.classList.contains("adv-help") ? help : row;
        const note = document.createElement("p");
        note.id = "pm-audiocues-help"; note.className = "adv-help";
        note.textContent = "A braking tone and LEFT / RIGHT corner calls ahead of each bend. 1 is OFF; higher means earlier. It never steers or brakes for you.";
        host.insertBefore(lab, after.nextSibling);
        host.insertBefore(note, lab.nextSibling);
      }
      const el = G.$("pm-audiocues"), out = G.$("pm-audiocues-v");
      if (!el) return;
      el.value = level;
      if (out) out.textContent = labelOf(level);
      el.oninput = (e) => {
        const v = clamp(+e.target.value, 1, 10);
        if (G.store && G.store.set) G.store.set("audioCues", v);
        if (inst) inst.setLevel(v);
        if (out) out.textContent = labelOf(v);
      };
    })();

    function tick() {
      // OFF path: no curvature reads, no audio. Assists-off contract.
      if (!cfg.on || !G || G.paused || G.state !== "race" || watchPlayback()) {
        nextBrakeT = 0; lastU = 0; lastMs = 0;
        lastCallS = null; lastCallSide = 0; callArmed = true; callExitM = 0;   // a new race (or a resume) starts with no call pending
        lastCallMs = -Infinity;
        return;
      }
      const p = G.player, track = G.track;
      if (!p || !track || typeof Tracks === "undefined" || p.finished || p.retired) {
        lastU = 0;
        return;
      }
      const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
      const dt = lastMs ? Math.min(0.1, (now - lastMs) / 1000) : FIXED_DT;
      lastMs = now;

      const estimate = conditionAware && typeof BrakeCue !== "undefined" && BrakeCue.conditionCapacity
        ? BrakeCue.conditionCapacity(p, PC, capacity, dt) : null;
      const lat = estimate ? estimate.lat : PC.LAT_REF, brake = estimate ? estimate.brake : PC.BRAKE, df = (estimate && estimate.df) || 0;
      const vRef = PC.VMAX;
      const vt = (G.vTop ? G.vTop() : 0) || vRef;
      const lookLo = 28 * Math.max(vt / vRef, 0.05);
      const lookHi = Math.max(lookLo, vt * vt / (2 * Math.max(brake, 1)));
      // Condition-aware, the lookahead keeps its SECONDS of warning before the braking point: a
      // wet stop is longer by BRAKE/brake, so the same lookSec would see the corner that much later.
      const reach = estimate ? PC.BRAKE / Math.max(brake, 1) : 1;
      const look = clamp(Math.abs(p.speed) * cfg.lookSec * reach, lookLo, lookHi);
      const L = track.total || 1;
      const nS = clamp(Math.round(look / 30), 4, 16);

      // Corner-call spacing: inside the post-call gap no call can fire whatever the side (#10222).
      const ds = lastCallS == null ? Infinity
        : Math.min(Math.abs(p.s - lastCallS), L - Math.abs(p.s - lastCallS));
      const spaced = (now - lastCallMs) >= CALL_MIN_GAP_S * 1000 && ds >= CALL_MIN_GAP_M;

      // One curvature pass feeds both cues (#12602 R3): the urgency samples inside the
      // call window (look * 0.85) also give the corner side's peak, and a spaced tick adds
      // one read at the window's far edge: nS + 1 curvatures, not up to 2 * nS.
      const callLook = look * 0.85;
      let u = 0, peakK = 0, peakAbs = 0, nearK = 0;
      for (let i = 1; i <= nS + 1; i++) {
        const edge = i > nS;
        if (edge && !spaced) break;
        const dist = edge ? callLook : look * i / nS;
        const k = Tracks.curvature(track, ((p.s + dist) % L + L) % L);
        if (!edge) {
          const ui = urgencyOf(p.speed, k, dist, p.axEstSm, lat, brake, df, vt);
          if (ui > u) u = ui;
        }
        if (dist <= callLook && Math.abs(k) > peakAbs) { peakAbs = Math.abs(k); peakK = k; }
        if (!nearK && dist <= callLook && Math.abs(k) >= K_CALL) nearK = k;
      }
      lastU = u;

      // Braking tone — duck when the existing PREDICTIVE CUE owns the pulse.
      // Asked only past the gate: debug() builds two objects and two strings, and this ran every frame.
      if (u >= BRAKE_GATE && !brakeCueBusy()) {
        nextBrakeT -= dt;
        if (nextBrakeT <= 0) {
          nextBrakeT = PERIOD_LO + (PERIOD_HI - PERIOD_LO) * u;
          const ga = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
          if (RadioVoice.audioOn(G) && ga && ga.driveBrakeTone) {
            ga.driveBrakeTone(u);
            brakeFired++;
          }
        }
      } else {
        nextBrakeT = 0;
      }

      // Corner call — once per turn, +k = LEFT; the side comes from the pass above.
      // The FIRST call after a reset takes the nearest bend: a resume can open with a whole chicane
      // in view, and its harder second bend must not go first (#14105). Later calls keep the peak.
      const side = spaced ? sideOfPeak(lastCallSide ? peakK : nearK) : 0;
      // Re-arm once the called turn is behind the car (forward arc past callExitM).
      // Forward-only (fwd < L/2): a rewind/flashback behind lastCallS wraps the
      // long way (~L) and must not re-arm. side===0 alone is not enough — a
      // flashback onto the straight before the same turn would re-arm and call it
      // twice.
      if (!callArmed && lastCallS != null) {
        const fwd = ((p.s - lastCallS) % L + L) % L;
        if (fwd >= callExitM && fwd < L * 0.5) callArmed = true;
      }
      // A flip suppressed by the gap is dropped, not queued: lastCallSide
      // stays, so flipping back to it within the gap calls nothing.
      if (side !== 0) {
        if (spaced && (side !== lastCallSide || (callArmed && ds > CALL_COOLDOWN_M))) {
          lastCallMs = now;
          lastCallS = p.s;
          lastCallSide = side;
          callArmed = false;
          callExitM = cornerExit(track, p.s, callLook, nS, side);
          const gaCorner = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
          if (RadioVoice.audioOn(G) && gaCorner && gaCorner.cornerCall) {
            gaCorner.cornerCall(side > 0 ? "L" : "R");
            callFired++;
          }
        }
      }
    }

    function debug() {
      return {
        level, on: cfg.on, lookSec: +cfg.lookSec.toFixed(2),
        urgency: +lastU.toFixed(3), conditionAware, capacity: Object.assign({}, capacity), brakeFired, callFired, lastCallSide,
      };
    }

    inst = { tick, setLevel, setConditionAware, debug, fromSlider, urgencyOf, on: () => cfg.on };
    return inst;
  }

  return Object.freeze({
    create, fromSlider, urgencyOf, labelOf,
    tick() { if (inst) inst.tick(); },
    on() { return !!inst && inst.on(); },
    debug() { return inst ? inst.debug() : null; },
    setLevel(v) { if (inst) inst.setLevel(v); },
    setConditionAware(on) { if (inst) inst.setConditionAware(on); },
  });
})();
