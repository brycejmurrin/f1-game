/* Apex 26 — GarageCrewChoreo: Blender-authored crew choreography. The garage's
 * extra ENTER / LEAVE crews and the in-race pit-stop crew, each a clip of crew
 * members whose channels are eased key tables exported by
 * tools/gen/blender/crew-choreo.py (SINE ease-in-out, the curve Blender plays).
 * Bodies are GarageCrewMotion's shared articulated rig in the livery; props are
 * a wheel gun, a tablet and a manual jack. No mesh is built during playback,
 * nothing reads or writes the simulation, and a clip is a pure function of its
 * clock, so the same time always draws the same crew. */
const GarageCrewChoreo = (function () {
  "use strict";
  // @blender-choreo-index:start
  // tools/gen/blender/crew-choreo.py: each clip's direction, timing and label; the key tables are js/garage/garage-data.js (lazy).
  const CLIPS = {"marshal":{"dir":"in","extra":1.6,"len":10.3,"label":"MARSHAL CREW"},"inspect":{"dir":"in","extra":4.2,"len":12.9,"label":"INSPECTION CREW"},"debrief":{"dir":"in","extra":3.4,"len":12.1,"label":"DEBRIEF CREW"},"sendoff":{"dir":"out","extra":0.6,"len":11.159,"label":"SEND-OFF CREW"},"pushout":{"dir":"out","extra":0,"len":10.559,"label":"PUSH-OUT CREW"},"check":{"dir":"out","extra":3.0,"len":13.559,"label":"FINAL CHECK CREW"},"pit":{"dir":"pit","extra":0,"len":2.2,"label":"PIT STOP CREW"},"celebrate":{"dir":"in","extra":2.6,"len":15.11,"label":"CELEBRATION CREW","result":"win","mix":false},"applause":{"dir":"in","extra":2.4,"len":13.52,"label":"PODIUM CREW","result":"podium","mix":false},"recover":{"dir":"in","extra":3.0,"len":17.06,"label":"RECOVERY CREW","result":"dnf","mix":false},"console":{"dir":"in","extra":3.6,"len":12.3,"label":"CONSOLATION CREW","result":"finish","mix":false}};
  // @blender-choreo-index:end
  const IDS = { in: [], out: [], pit: [] };
  for (const id of Object.keys(CLIPS)) IDS[CLIPS[id].dir].push(id);
  // THE PER-VISIT ROTATION ("mix"): the shipped crews and the Blender variants,
  // one after another, so consecutive visits never repeat a crew. A clip with
  // mix false (an AFTER THE RACE result crew) is never dealt.
  const dealt = (ids) => ids.filter((id) => CLIPS[id].mix !== false);
  const MIX = { in: ["current"].concat(dealt(IDS.in), ["service"]), out: ["current"].concat(dealt(IDS.out), ["service"]) };
  function pick(dir, visit) {
    const list = MIX[dir === "out" ? "out" : "in"], n = Number.isFinite(visit) ? Math.floor(visit) : 0;
    return list[((n % list.length) + list.length) % list.length];
  }
  // CLIPS above is the eager index (pickers, labels, timing); a clip PLAYS once
  // its key tables (the lazy js/garage/garage-data.js) have landed. has() tests
  // that, known() only the index.
  const known = (id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(CLIPS, id);
  const keys = (id) => known(id) && typeof GarageData !== "undefined" && GarageData.CLIPS ? GarageData.CLIPS[id] || null : null;
  const has = (id) => !!keys(id);
  const extra = (id) => has(id) ? CLIPS[id].extra : 0;
  const label = (id) => known(id) ? CLIPS[id].label : "";
  // One channel at t: Blender's SINE ease-in-out between keys, or linear for a
  // member baked off the car (lin). Flat [t0, v0, t1, v1, …]; before the first
  // key and after the last the channel holds.
  function value(k, t, lin) {
    const n = k.length;
    if (!(t > k[0])) return k[1];
    if (t >= k[n - 2]) return k[n - 1];
    let i = 2;
    while (k[i] < t) i += 2;
    const f = (t - k[i - 2]) / (k[i] - k[i - 2]), e = lin ? f : (1 - Math.cos(Math.PI * f)) / 2;
    return k[i - 1] + (k[i + 1] - k[i - 1]) * e;
  }
  function actors(n = 10) {
    return Array.from({ length: n }, () => ({ x: 0, z: 0, yaw: 0, door: 1, seconds: 0, calm: false, crouch: 0, lean: 0, hipLean: 0,
      handY: .85, reach: .03, walkDistance: 0, feet: null, steps: new Float32Array(6), footYaw: null, pivot: new Float32Array(2), wave: 0, hold: 0, prop: "none" }));
  }
  // Keep the picker, timing and actor pools available before the lazy
  // bundle arrives. No rest parameters or per-frame argument arrays.
  let runtime;
  function crew() {
    if (!runtime) runtime = GarageData.makeCrew(GaragePrims, GarageCrewDraw, keys, actors, value);
    return runtime;
  }
  function sample(id, t, side, out, seconds, calm) {
    return has(id) ? crew().sample(id, t, side, out, seconds, calm) : 0;
  }
  function createProps(gfx, stripe, paint) { return crew().createProps(gfx, stripe, paint); }
  function freeProps(p, gfx) { return p ? crew().freeProps(p, gfx) : 0; }
  function draw(body, props, gfx, id, t, side, seconds, calm, opts, parent, lift) {
    return has(id) ? crew().draw(body, props, gfx, id, t, side, seconds, calm, opts, parent, lift) : 0;
  }
  return Object.freeze({ CLIPS, IDS, MIX, pick, known, has, extra, label, value, actors, sample, createProps, freeProps, draw });
})();
