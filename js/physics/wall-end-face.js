// @ts-check
/* Apex 26 — WALL END FACE: the one case the lateral wall clamp gets wrong.
 *
 * WallClamp pins c.x to the barrier at the car's NEW s. Where the barrier steps
 * inward along the track (a pit-wall taper, the end of a run-off) a car that was
 * inside the old, wider limit lands outside the new one and the pin teleports
 * it sideways by the whole step — measured 9 m on Monaco's pit entry, 9 m at
 * Monza's pit exit (docs/notes/DEFECT-LEDGER.md "Pit-edge end-face clamp").
 *
 * That step is not a side wall, it is the END of a wall: the car meets a face
 * square on. So the response is along-track — hold s, scrub the speed, keep the
 * lateral position — until the driver steers past the face. Anything below
 * FACE_DROP is a slope the normal clamp already handles, and so is the pit's
 * working lane closing after the last box: node steps of up to 1.7 m that held a
 * car leaving its box on gas for good (#16332). Reads the same limits
 * as WallClamp (ContactGeometry.wallLimits); touches no tunable or curvature,
 * so nothing here reaches the player's assists-off feel. */
const WallEndFace = (function () {
  "use strict";

  const FACE_DROP = 1.5;      // m: a limit that tightens by more than this in one step is a face
  const FACE_KEEP = 0.2;      // fraction of speed kept per FIXED_DT tick at the face (scaled by dt, so a 1/30 step keeps 0.04)
  const FIXED_DT = PhysicsConsts.FIXED_DT;   // one home: js/physics/consts.js
  const NOSE_GRAZE = 0.5;     // m: a glancing pit entry can slide onto the lane
  const _prev = { r: 0, l: 0, laneMin: 0, side: 0 };
  const _post = { r: 1e9, l: 1e9, minOut: 0, side: 0 };

  // Called by WallClamp.apply BEFORE the lateral pin, with the limits at the new
  // s. Returns true when it held the car at the face (c.s restored, speed scrubbed).
  function apply(c, track, lim, dt) {
    // Player or AI, when the previous s is finite (#8343). AI advances s after
    // this call, so a normal step has ds ≈ 0 and the travel test declines; a
    // shove leaves _prevS behind and meets the same FACE_DROP hold.
    if (!Number.isFinite(c._prevS)) return false;
    let ds = c.s - c._prevS;
    const L = track.total;
    if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
    if (!(Math.abs(ds) > 1e-6) || Math.abs(ds) > 20) return false;   // forward or reverse travel, never a teleport
    ContactGeometry.wallLimits(track, c._prevS, c.x, _prev, _post);
    const right = c.x > lim.r;
    if (right || c.x < -lim.l) {
      const oldLim = right ? _prev.r : _prev.l, newLim = right ? lim.r : lim.l;
      if (!(oldLim - newLim > FACE_DROP)) return false;
      // The working lane's own flare, and no nearer wall (pit face, post) setting either limit.
      const sd = right ? 1 : -1;
      if (track.pit && TrackPit.inFlare(track, c._prevS, c.s, sd)
          && oldLim === Tracks.wallAt(track, c._prevS, sd) && newLim === Tracks.wallAt(track, c.s, sd)) return false;
      // A scrape can put the centre past the old barrier during this step.
      if (Math.abs(c.x) > oldLim) { c.x = right ? oldLim : -oldLim; c.vLat = 0; }
    } else {
      // Hold a forward strike on the lane side of the pit-wall nose. Farther
      // along the wall, at a post, or on a shallow graze the lane pin applies.
      if (ds <= 0 || !(lim.laneMin - c.x * lim.side > NOSE_GRAZE)
          || !(lim.laneMin - _prev.laneMin > FACE_DROP)
          || c.x > _prev.r || c.x < -_prev.l
          || !ContactGeometry.pitWallX(track, c.s)) return false;
    }
    c.s = c._prevS;                                       // the face stops the car where it was
    // An AI's ds is a contact shove already banked in prog; game.js unbanks only the human's (_pushD) (#16055).
    if (!c.human) c.prog -= ds;
    c.speed *= Number.isFinite(dt) && dt > 0 ? Math.pow(FACE_KEEP, dt / FIXED_DT) : FACE_KEEP;   // pow(x, 1) === x: 60 Hz bit-identical
    c.wallT = 0.35;
    c.wasOnWall = true;                                   // on a wall: a side wall next tick is not a second first strike
    return true;
  }

  // FACE_DROP is the one home: Collide's shove-hold reads it at call time.
  return { apply, FACE_DROP };
})();
Object.freeze(WallEndFace);
