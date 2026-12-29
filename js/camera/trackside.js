/* Apex 26 — TRACKSIDE fixed cameras: one eye per measured corner, outside the
 * fence, auto-switching as the subject car passes. Appended CAM_MODES id
 * "trackside" (mode-switch.js); vantage.js asks pose() each frame. Pure track /
 * prop geometry — broadcast-only, no sim RNG, no car forces. */
const TracksideCams = (function () {
  "use strict";

  const FENCE = 1.5;           // metres beyond half-width (or barrier)
  const HEIGHT = 4.8;          // metres above the road
  const LOOK_UP = 0.9;
  const HYST_M = 18;           // hold the previous cam until the car is this far past the next
  const FOV = 42;
  const FOV_NEAR = 50;         // car filling the lens
  const FOV_FAR = 18;          // long lens so a car down the straight stays readable
  const SIGHT_ENTER = 0.35;    // Tdrawn below this drops to the road shot (unchanged)
  const SIGHT_LEAVE = 0.6;     // ...and it takes this much to return to the fixed post
  const SIGHT_HOLD = 3;        // consecutive 5 m samples a later flip needs
  const FOV_SPAN = 16;         // metres of circuit the lens is framed to hold
  const _smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  const _eye = [0, 0, 0], _tgt = [0, 0, 0];
  const _ray = { T: 1, near: 0, Tdrawn: 1 };   // the sight test's pooled result
  // Pooled pose bag: vantage copies eye/tgt/fov synchronously. Callers that
  // compare two pose() results must snapshot scalars (fov/index) first.
  const _poseOut = { eye: _eye, tgt: _tgt, fov: FOV, index: 0, count: 0, n: 0, cut: false };

  const wrapS = (track, s) => TrackSpace.wrapS(track, s);

  /** Arc distance of `b` ahead of `a` on a loop of length `L` (0..L). */
  function ahead(a, b, L) {
    let d = b - a;
    if (d < 0) d += L;
    return d;
  }

  /** Build fixed cameras for a built track (cached on the track object). */
  function build(track) {
    if (!track) return [];
    if (track._tsCams) return track._tsCams;
    const out = [];
    if (typeof FlybySeq !== "undefined" && FlybySeq.cornerS) {
      FlybySeq.cornerS(track, 1);
    }
    const corners = track._fbCorners || [];
    for (let i = 0; i < corners.length; i++) {
      const n = i + 1;
      const s = wrapS(track, (corners[i].f || 0) * track.total);
      const side = (typeof FlybySeq !== "undefined" && FlybySeq.cornerSide)
        ? FlybySeq.cornerSide(track, n) : ((n % 2) ? 1 : -1);
      Tracks.sample(track, s, _smp);
      let lat = (_smp.hw || 7) + FENCE;
      if (track.def && track.def.street && Tracks.wallAt) {
        const w = Tracks.wallAt(track, s, side > 0 ? 1 : -1);
        if (w > 0) lat = Math.min(lat, w + FENCE);
      }
      const eye = [
        _smp.p[0] + _smp.r[0] * side * lat,
        _smp.p[1] + HEIGHT,
        _smp.p[2] + _smp.r[2] * side * lat,
      ];
      // Prefer a clear eye (open-circuit buildings) without re-planning the slot.
      if (typeof CamAvoid !== "undefined") {
        CamAvoid.freeEye(track, eye, _smp);
      } else if (typeof FlybyClear !== "undefined") {
        FlybyClear.clearEye(track, eye);
      }
      out.push({
        n: n,
        s: s,
        eye: eye,
        lookS: s,
        fov: FOV,
      });
    }
    // Sort by arc so pick() walks in track order.
    out.sort((a, b) => a.s - b.s);
    track._tsCams = out;
    return out;
  }

  /** Index of the camera the car has most recently passed (with hysteresis). */
  function pick(cams, s, total, prev, snap) {
    if (!cams || !cams.length) return 0;
    const L = total || 1;
    const ss = wrapS({ total: L }, s);
    let best = 0, bestBehind = Infinity;
    for (let i = 0; i < cams.length; i++) {
      const behind = ahead(cams[i].s, ss, L);   // how far the car is past this cam
      if (behind < bestBehind) { bestBehind = behind; best = i; }
    }
    const prevIdx = ((prev | 0) % cams.length + cams.length) % cams.length;
    if (!snap && prevIdx !== best) {
      // Stick with the previous cam until the car is HYST_M past the new one's s,
      // so a weave near a corner does not flicker.
      const pastNew = ahead(cams[best].s, ss, L);
      if (pastNew < HYST_M) return prevIdx;
    }
    return best;
  }

  /**
   * Live pose for vantage.js. Mutates nothing on the car; caches the active
   * index on the track. `extra.carPos` (when present) aims at the subject car.
   */
  function pose(track, s, x, extra) {
    const cams = build(track);
    if (!cams.length) return null;
    const prev = track._tsIdx | 0;
    const idx = pick(cams, s, track.total, prev, extra && extra.snap);
    track._tsIdx = idx;
    const c = cams[idx];
    let cut = idx !== prev;
    _eye[0] = c.eye[0]; _eye[1] = c.eye[1]; _eye[2] = c.eye[2];
    if (extra && extra.carPos) {
      // vantage free-world path passes [px, pz]; keep a 3-vector path for tests.
      const cp = extra.carPos;
      if (cp.length >= 3) {
        _tgt[0] = cp[0]; _tgt[1] = cp[1] + LOOK_UP; _tgt[2] = cp[2];
      } else {
        Tracks.sample(track, wrapS(track, s), _smp);
        _tgt[0] = cp[0]; _tgt[1] = _smp.p[1] + LOOK_UP; _tgt[2] = cp[1];
      }
    } else {
      Tracks.sample(track, wrapS(track, c.lookS), _smp);
      _tgt[0] = _smp.p[0]; _tgt[1] = _smp.p[1] + LOOK_UP; _tgt[2] = _smp.p[2];
    }
    // A fixed 42° lens makes the car a speck once it is a straight away, and
    // a fisheye when it passes the camera. Hold ~FOV_SPAN metres of circuit
    // in frame and clamp so neither end blows out. `cut` is the auto-switch:
    // the live rig snaps instead of damping across the circuit.
    let dist = Math.hypot(_tgt[0] - _eye[0], _tgt[1] - _eye[1], _tgt[2] - _eye[2]) || 1;
    // A previous-lap corner can be kilometres away on a long straight. Keep
    // the car readable without widening every gameplay camera's far plane.
    const sight = track._tsSight || (track._tsSight = { index: -1, x: 0, z: 0, clear: true, streak: 0, flips: 0 });
    // The sight scene (25-35 ms cold) is never built on a frame: until it exists the
    // sight is treated as clear and one slice is stepped per pose (#9433). A new
    // scene forces a fresh test (sight.index = -1).
    const FS = typeof FlybySight === "undefined" ? null : FlybySight;
    let building = !!(FS && FS.sceneSteps && !track._fsScene);
    if (building) {
      if (!track._tsBuild) track._tsBuild = FS.sceneSteps(track);
      if (track._tsBuild.next().done) { track._tsBuild = null; sight.index = -1; building = false; }
    } else if (track._tsBuild) { track._tsBuild = null; sight.index = -1; }   // another builder (FlybySeq) finished it
    if (sight.index !== idx || extra?.snap || Math.hypot(_tgt[0] - sight.x, _tgt[2] - sight.z) >= 5) {
      const fresh = sight.index !== idx || !!(extra && extra.snap);
      sight.index = idx; sight.x = _tgt[0]; sight.z = _tgt[2];
      // Hysteresis (#9432): one ray against a hard threshold flipped the fixed
      // post and the road shot several times a second behind a tree line. Enter the
      // fallback below SIGHT_ENTER, leave above SIGHT_LEAVE; after the first flip
      // since a fresh start, a flip needs SIGHT_HOLD consecutive samples (~15 m).
      let want = dist <= 250;
      if (want && !building && FS) want = FS.transmit(track, _eye, _tgt, null, _ray).Tdrawn >= (sight.clear || fresh ? SIGHT_ENTER : SIGHT_LEAVE);
      if (fresh) { sight.clear = want; sight.streak = 0; sight.flips = 0; }
      else if (want === sight.clear) sight.streak = 0;
      else if (++sight.streak >= SIGHT_HOLD || sight.flips === 0) { sight.clear = want; sight.streak = 0; sight.flips++; }
    }
    const fallback = dist > 250 || !sight.clear;
    if (fallback) {
      // Nearby coverage stays over the road instead of looking through trees
      // from a distant fixed corner. The original fixed shot resumes when clear.
      Tracks.sample(track, wrapS(track, s - 10), _smp);
      _eye[0] = _smp.p[0]; _eye[1] = _smp.p[1] + 6; _eye[2] = _smp.p[2];
      if (typeof CamAvoid !== "undefined") CamAvoid.freeEye(track, _eye, _smp);
      dist = Math.hypot(_tgt[0] - _eye[0], _tgt[1] - _eye[1], _tgt[2] - _eye[2]) || 1;
    }
    cut = cut || (track._tsFallback != null && track._tsFallback !== fallback);
    track._tsFallback = fallback;
    let fov = 2 * Math.atan((FOV_SPAN * 0.5) / dist) * (180 / Math.PI);
    if (fov < FOV_FAR) fov = FOV_FAR;
    if (fov > FOV_NEAR) fov = FOV_NEAR;
    _poseOut.fov = fov; _poseOut.index = idx; _poseOut.count = cams.length; _poseOut.n = c.n; _poseOut.cut = cut;
    return _poseOut;
  }

  /** A restart / seek is a CUT: forget the held cam so hysteresis cannot keep the old one. */
  function reset(track) { if (track) { track._tsIdx = 0; track._tsSight = null; track._tsFallback = null; } }

  function status(track) {
    if (!track) return { count: 0, index: 0 };
    const cams = build(track);
    return { count: cams.length, index: track._tsIdx | 0, n: cams.length ? cams[track._tsIdx | 0].n : 0 };
  }

  return Object.freeze({ build, pick, pose, reset, status, HYST_M });
})();
// Only snapGameCam's full cut (ctx.snap) drops the held fixed cam; a mode switch leaves it to its own hysteresis.
if (typeof Scopes !== "undefined") Scopes.register("camera-mode", { id: "trackside", on: ["cut"], touches: ["trackside"], exit: (c) => { if (c.snap) TracksideCams.reset(c.track); } });
