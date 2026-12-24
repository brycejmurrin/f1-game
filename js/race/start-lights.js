/* Apex 26 — the start gantry's lights. Five red lamps on the gantry nearest the
   start line come on one a second with the countdown and go out together at
   green, so the sequence the HUD shows is also in the world the player is
   looking at. Until 2026-10-01 the gantry carried three static grey boxes and
   nothing drove them (the second graphics-detail survey, item 5).

   The lamps are not geometry: each lit frame issues one additive ONE-FRAME
   disc per lit lamp (Particles.flare, from the flare budget's lamp reserve),
   so the glow blooms like a floodlight, needs no uniform and no per-frame
   mesh, and takes nothing from the particle pool. Until 2026-10-04 each lamp
   was a pooled particle of life 0.1 s re-spawned every frame, so the copies
   alive at once — and the brightness — scaled with the refresh rate (1.1× at
   30 Hz, 2.8× at 60, 7.1× at 144); GAIN keeps the 60 Hz look at every rate. The gantry comes
   from the scenery registry (track.props.list, kind "gantry", side 0) — the one
   with the fewest nodes to the start line, within 3 % of a lap. A record names
   its lamp row (`lamp`, the row's centre, and `face`, how far toward the grid
   it stands): gantry() its housing bar; a start/finish overheadSpan built
   with `startLights` its deck's grid-facing face, and it wins a tie with a
   gantry() at the same node. A record without them falls back to its
   measured box (DROP/FACE below). Without a gantry there, the
   lamps hang on the grid-facing face of the engine's start gate beam
   (track.startGate, js/track/tracks.js buildGate), which every circuit has —
   until 2026-10-04 the fallback was no lights at all, and 22 of 52 circuits
   started in the dark. Positions are memoised per track. Read by js/game.js:
   StartLights.create(G).update() each frame before Particles.draw. */
var StartLights = (function () {
  "use strict";
  const LAMPS = 5;          // COUNTDOWN_S in js/game.js lights one a second
  const SPACING = 0.9;      // metres between lamp centres
  const DROP = 0.62;        // housing centre below the beam top (structures.js gantry)
  const FACE = 0.30;        // disc sits proud of the housing's grid-facing face
  // The pooled glow's additive sum at 60 Hz (life 0.1 s, the pool's fade), now
  // drawn as one disc: the same lamp at 60 Hz, and at every other rate too.
  const GAIN = 2.84;
  const NEAR = 0.03;        // the start gantry is within this fraction of a lap of the line
  const CATCHUP_S = 1;      // most wall time one frame may hand the countdown (a lamp's worth)

  /* The countdown's WALL-CLOCK top-up for one frame (#1882). countT advances
     inside update(), i.e. on the fixed physics steps, and tickBody clamps a
     frame to 0.25 s and keeps at most 5 steps (83 ms): a frame slower than
     12 fps lost the rest, so the five lights stretched with the frame time —
     at 1 fps a 6 s sequence took ~70 s of 0 KPH, and a phone's first-frame
     hitches ate tenths off every start. Real lights run on the clock, and on
     the grid nothing is integrated that a long step could destabilise, so the
     countdown gets back what the clamp (`wallS` vs `dtS`) and the dropped
     backlog (`droppedS`) took — capped, so a resumed tab steps one lamp. */
  function countCredit(wallS, dtS, droppedS) {
    const wall = Math.min(CATCHUP_S, wallS > 0 ? wallS : 0);
    const drop = droppedS > 0 ? droppedS : 0;
    // Cap the SUM: a resumed tab that also hits the 5-step frame cap used to
    // add an uncapped `dropped` on top of the wall catch-up and skip several
    // lamps in one frame (the comment said "one lamp"; only wallS was capped).
    return Math.min(CATCHUP_S, Math.max(0, wall - (dtS > 0 ? dtS : 0)) + drop);
  }

  /* The solo start on the tape (#6860 phase 3). js/game.js counts the solo
     countdown's fixed steps from the lights arming and records the step each
     lamp lit and the green step. countCredit's wall-clock top-up stays for
     feel, so a live start's green step depends on the frame times; replay(t)
     arms the next solo start to light its lamps and go green on t's steps
     instead, with no wall clock: the fifth lamp's hold draw and raceT = 0 then
     fall on the recorded steps. Arm it on the grid (after the count arms:
     arm() disarms a replay a quit or a net start left armed); one start per arm. */
  const rec = { step: 0, lamps: [], green: -1, force: null };
  const tape = Object.freeze({
    // "apex:race-start": the start signal for UI that may not reach into #lights (DockLayout's race-start offer, #14055).
    arm() { rec.step = 0; rec.lamps = []; rec.green = -1; rec.force = null; globalThis.dispatchEvent?.(new Event("apex:race-start")); },
    // One solo count step: the countdown clock after it (forced: whole lamps lit by this step).
    count(countT, dtS) { const k = ++rec.step, f = rec.force; return f ? f.lamps.filter(s => s <= k).length : countT + dtS; },
    lamp(i) { rec.lamps[i] = rec.step; },
    due: () => rec.force ? rec.step >= rec.force.green : null,   // null: not forced, the hold decides
    green() { rec.green = rec.step; rec.force = null; },
    last: () => ({ lamps: rec.lamps.slice(), green: rec.green }),   // green -1 until lights out
    // Five non-decreasing lamp steps (from 1), green at or after the last; false (and disarmed) otherwise.
    replay(t) {
      const l = t && t.lamps, ok = Array.isArray(l) && l.length === LAMPS && [...l, t.green].every((s, i, a) => Number.isInteger(s) && s >= (i ? a[i - 1] : 1));
      rec.force = ok ? { lamps: l.slice(), green: t.green } : null;
      return ok;
    },
  });

  function create(G, deps) {
    const P = (deps && deps.Particles) || (typeof Particles !== "undefined" ? Particles : null);
    // Memoised per track object, WEAKLY: a plain `_track` field pinned the whole
    // previous world (props list, node arrays) through the next circuit's build.
    const _lampsBy = new WeakMap();

    // Where the lamp row hangs: { c: its centre, tx/tz: the direction of
    // travel there, face: metres it stands toward the grid }, or null.
    function anchorFor(track) {
      const list = track.props && track.props.list, n = track.n;
      if (list && track.px && n > 2) {
        let best = null, bestD = Infinity;
        for (const r of list) {
          if (r.kind !== "gantry" || r.side !== 0 || !(r.k >= 0)) continue;
          const d = Math.min(r.k, n - r.k);   // nodes from the start line, either way round
          // On a tie, a span the circuit built as its start lights wins.
          if (d < bestD || (d === bestD && r.startLights && !best.startLights)) { bestD = d; best = r; }
        }
        if (best && bestD <= n * NEAR) {
          const k = best.k, k0 = (k + n - 1) % n, k1 = (k + 1) % n;
          return { c: best.lamp || [best.x, best.y + best.h / 2 - DROP, best.z],
                   tx: track.px[k1] - track.px[k0], tz: track.pz[k1] - track.pz[k0],
                   face: best.face > 0 ? best.face : FACE };
        }
      }
      const g = track.startGate;   // the fallback beam ahead of pole (TrackStartLine.buildGate)
      if (g && g.c && g.t) return { c: g.c, tx: g.t[0], tz: g.t[2], face: g.face > 0 ? g.face : FACE };
      return null;
    }

    // World positions of the five lamps on the start gantry, or null.
    function lampsFor(track) {
      if (!track) return null;
      if (_lampsBy.has(track)) return _lampsBy.get(track);
      const a = anchorFor(track);
      // A miss is remembered only once the props list exists to have been searched: a call before
      // the build populates it (props.list not there yet) is transient, and a memoised null would
      // leave this track's countdown dark for the whole session.
      if (!a) { if (track.props && track.props.list) _lampsBy.set(track, null); return null; }
      // Tangent from the neighbouring nodes; right = tangent rotated to +x-of-travel.
      const tl = Math.hypot(a.tx, a.tz) || 1, tx = a.tx / tl, tz = a.tz / tl;
      const rx = -tz, rz = tx;
      const lamps = [];
      for (let i = 0; i < LAMPS; i++) {
        const lat = (i - (LAMPS - 1) / 2) * SPACING;
        // Proud of the face that looks back down the grid (−tangent).
        lamps.push([a.c[0] + rx * lat - tx * a.face, a.c[1], a.c[2] + rz * lat - tz * a.face]);
      }
      _lampsBy.set(track, lamps);
      return lamps;
    }

    // Lights 1–3 keep the broadcast on the standing field; light 4 is the
    // handoff to the player's selected camera. `lightsLit`, not countT, is the
    // source so network starts and slow-frame catch-up choose the same shot as
    // the gantry. The owned object is cleared only if nobody replaced it.
    let _countCam = null;
    function countdownCamera() {
      // Paused, a photo or flyby camera keeps the frame: Photo Studio's capture draws without publishing it again (#14772).
      if (G.paused && G.dbgCam && G.dbgCam !== _countCam) return;
      const lit = G.lightsLit | 0;
      if (G.state === "count" && lit >= 1 && lit <= 3 && G.track &&
          typeof FlybySeq !== "undefined" && FlybySeq.solve && FlybySeq.countdownCue) {
        const cue = FlybySeq.countdownCue(lit, G.flybyShots);
        const fb = FlybySeq.solve(G.track, cue.u, cue.shots);
        if (!_countCam) _countCam = { eye: [0, 0, 0], target: [0, 0, 0], fov: 50, far: FlybySeq.FAR, fog: FlybySeq.FOG, cine: true, startLights: true };
        for (let i = 0; i < 3; i++) { _countCam.eye[i] = fb.eye[i]; _countCam.target[i] = fb.tgt[i]; }
        _countCam.fov = fb.fov;
        G.dbgCam = _countCam;
      } else if (_countCam && G.dbgCam === _countCam) {
        G.dbgCam = null;
      }
    }

    function update() {
      if (typeof FlybySeq !== "undefined" && FlybySeq.setHeroCars) {
        const flying = G.state === "menu" && G.loadingScreen && G.loadingScreen.active && G.loadingScreen.active();
        FlybySeq.setHeroCars(flying ? G.cars : null, G);
      }
      countdownCamera();
      if (!P || !P.flare || G.state !== "count") return;
      const lit = G.lightsLit | 0;
      if (lit <= 0) return;
      const lamps = lampsFor(G.track);
      if (!lamps) return;
      for (let i = 0; i < lit && i < lamps.length; i++) {
        const l = lamps[i];
        P.flare(l[0], l[1], l[2], 0.55, 1.0 * GAIN, 0.10 * GAIN, 0.05 * GAIN, 0.95, true);
      }
    }

    // countdownCamera stays create-local: update() owns the grid-shot handoff.
    return { update, lampsFor, countCredit };
  }

  return { create, countCredit, tape };
})();
Object.freeze(StartLights);
