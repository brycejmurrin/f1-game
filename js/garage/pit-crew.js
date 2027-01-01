/* Apex 26 — PitCrewAnim: the garage's crew at the in-race pit stop. When the
 * PLAYER's car is held in its box (PitLane.stopAnim), the Blender "pit" clip
 * (js/garage/crew-choreo.js) plays on the garage's articulated bodies in the
 * team's overalls: two jack men pump the car up, a gunner and a tyre man work
 * each corner — the tyre men's hands ride the wheels out and back in on
 * stopAnim's own slide — and the gunners raise a hand as the car drops.
 *
 * Drawn from the stop's existing service fraction u, never the other way: the
 * clip has no clock of its own, so it cannot move the stop's timing, physics
 * or determinism. An AI car keeps CarMesh.getCrewMesh's single static mesh (one
 * draw instead of ~130), and so does the player when a dependency is missing.
 * js/car/car-draw.js drawPitCrew asks draw() first. */
const PitCrewAnim = (function () {
  "use strict";
  const NEAR_M = 60;   // past this the static crew mesh (car-draw's 90 m) stands in
  // The stop's steps, on stopAnim's own u boundaries (js/race/pit-lane.js).
  const STEPS = [[0.15, "jack"], [0.27, "off"], [0.68, "swap"], [0.80, "on"], [0.88, "check"], [1.0001, "drop"]];
  /* REDUCE MOTION: the crew holds ONE pose a step, the clip at this u, and snaps to the next. The jack men are at their
   * jacks whenever the car is up. The tyre men stand clear until the wheels are home ("on" keeps the "off"
   * pose), so no wheel slides through them. "drop" stops before the front jack man walks his jack away (0.96), with every boot near the ground. */
  const HOLD = { jack: 0.13, off: 0.27, swap: 0.27, on: 0.27, check: 0.82, drop: 0.94 };
  const calmNow = () => typeof TitleFx !== "undefined" && TitleFx.mode() === "reduce";   // the player's choice, else the OS's
  /** Which step of the stop u (stopAnim(c).u) is in, and the clip time it plays, written into `out`. */
  function phaseInto(anim, out) {
    const u = anim && Number.isFinite(anim.u) ? anim.u : -1;
    if (u < 0) { out.step = "none"; out.t = -1; return out; }
    const len = typeof GarageCrewChoreo !== "undefined" && GarageCrewChoreo.CLIPS.pit ? GarageCrewChoreo.CLIPS.pit.len : 2.2;
    let step = "drop";
    for (const [end, name] of STEPS) if (u < end) { step = name; break; }
    out.step = step; out.t = Math.min(1, u) * len;
    return out;
  }
  /** Which step of the stop u is in, and the clip time it plays (a fresh object; draw uses a scratch, #12461 H8). */
  const phase = (anim) => phaseInto(anim, { step: "none", t: -1 });
  const scratchPhase = { step: "none", t: -1 };
  let gfx = null, on = true;
  const rigs = new Map();   // team colour → { body, props, hi }
  const DEF_C1 = [0.30, 0.32, 0.36], DEF_C2 = [0.85, 0.86, 0.88], NO_TEAM = {};
  // The colour key memoised per team object, so a boxed draw frame builds no string (#12461 H8). It is re-made
  // when the team's colour arrays are swapped; an in-place edit of an array keeps the old key.
  const keys = new WeakMap();   // team → { c1, c2, key }
  const freeRig = (o, g) => { GarageCrewMotion.free(o.body, g); GarageCrewChoreo.freeProps(o.props, g); };
  function rigFor(c) {
    const team = c.team || NO_TEAM, c1 = team.color || DEF_C1, c2 = team.color2 || DEF_C2;
    let k = keys.get(team);
    if (!k || k.c1 !== c1 || k.c2 !== c2) keys.set(team, k = { c1, c2, key: c1.join(",") + "|" + c2.join(",") });
    const key = k.key, hi = !!GaragePrims.crewHi;   // EXTREME: GarageHiPrims' landing sets the bit (ready() implies GaragePrims)
    let r = rigs.get(key);
    if (r && r.hi === hi) return r;
    // Hi-prims landed (or left) for this colour: the old-detail rig is freed, not orphaned (#7720).
    if (r) { rigs.delete(key); freeRig(r, gfx); }
    if (rigs.size >= 2) {   // a third colour pair: free the old rigs' meshes on this live backend, then forget them
      for (const o of rigs.values()) freeRig(o, gfx);
      rigs.clear();
    }
    // EXTREME (crewHi): GaragePrims.run builds denser crew parts once GarageHiPrims has landed.
    r = GaragePrims.run("pit", () => {
      const body = GarageCrewMotion.create(gfx, c1, c2, GarageCrew.helmet);
      try { return { body, props: GarageCrewChoreo.createProps(gfx, c2) }; }
      catch (error) { GarageCrewMotion.free(body, gfx); throw error; }
    });
    r.hi = hi;
    rigs.set(key, r);
    return r;
  }
  /** Free every rig's meshes (GaragePrebuild.release off the menu: race start, quit). Returns the rigs dropped. */
  function free(g) {
    const n = rigs.size;
    // Only on the backend that built them: after a backend switch they went with the old one.
    if (gfx && (!g || g === gfx)) for (const o of rigs.values()) freeRig(o, gfx);
    rigs.clear();
    return n;
  }
  const ready = () => typeof GarageCrewChoreo !== "undefined" && GarageCrewChoreo.has("pit") && typeof GarageCrewMotion !== "undefined" && typeof GarageCrew !== "undefined" && !!GarageCrew.helmet;
  /** Build the player's rig ahead of the stop (car-draw.js drainDeferredCarWarm, under the start lights), so the
   *  frame the car reaches its box draws a rig that exists instead of building its meshes (#5051). False when
   *  there is nothing to build yet (an AI car, the clip data not loaded): draw() still builds on demand. */
  function warm(G, c) {
    if (!on || !c || !c.isPlayer || !G || !G.gfx || !ready()) return false;
    if (G.gfx !== gfx) { gfx = G.gfx; rigs.clear(); }
    rigFor(c);
    return true;
  }
  /** Draw the animated crew round car c in its grounded basis `base`; false
   *  leaves the stop to the static crew mesh. */
  function draw(G, c, base, opts) {
    if (!on || !c || !c.isPlayer || c.pitState !== "box" || !G || !G.gfx || !G.pits || !G.pits.stopAnim) return false;
    if (!ready()) return false;
    const eye = G.camEye;
    if (eye) {
      const dx = base[12] - eye[0], dy = base[13] - eye[1], dz = base[14] - eye[2];
      if (dx * dx + dy * dy + dz * dz > NEAR_M * NEAR_M) return false;
    }
    const anim = G.pits.stopAnim(c), p = phaseInto(anim, scratchPhase);
    if (p.t < 0) return false;
    if (G.gfx !== gfx) { gfx = G.gfx; rigs.clear(); }   // the old backend is gone: its meshes went with it
    const r = rigFor(c);
    const calm = calmNow(), t = calm ? HOLD[p.step] * GarageCrewChoreo.CLIPS.pit.len : p.t;
    GarageCrewChoreo.draw(r.body, r.props, gfx, "pit", t, 1, t, calm, opts, base, anim.lift || 0);
    return true;
  }
  /** The A/B switch (perf census, the PR's table): off hands every stop to the static mesh. */
  function setEnabled(v) { if (v != null) on = !!v; return on; }
  return Object.freeze({ draw, warm, free, phase, setEnabled, STEPS });
})();
