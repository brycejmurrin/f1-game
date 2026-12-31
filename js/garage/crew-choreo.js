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
  const ROWS = "marshal,in,1.6,10.3,MARSHAL CREW|inspect,in,4.2,12.9,INSPECTION CREW|debrief,in,3.4,12.1,DEBRIEF CREW|sendoff,out,0.6,11.159,SEND-OFF CREW|pushout,out,0,10.559,PUSH-OUT CREW|check,out,3.0,13.559,FINAL CHECK CREW|pit,pit,0,2.2,PIT STOP CREW|celebrate,in,2.6,15.11,CELEBRATION CREW,win|applause,in,2.4,13.52,PODIUM CREW,podium|recover,in,3.0,17.06,RECOVERY CREW,dnf|console,in,3.6,12.3,CONSOLATION CREW,finish|coldstart,out,2.9,13.459,COLD START,-|practice,in,4.6,13.3,PRACTICE RETURN,-|qualifying,out,2.9,13.459,QUALIFYING RELEASE,-|wingtrim,out,2.9,13.459,FRONT WING TRIM,-|repair,in,4.6,13.3,DAMAGE ASSESSMENT,-|rainchange,in,4.6,13.3,WET TYRE SERVICE,-|pushback,in,4.6,13.3,PUSH BACK,-|scales,in,4.6,13.3,WEIGHBRIDGE CHECK,-|doublebay,out,2.9,13.459,DOUBLE STACK HOLD,-|victory,in,4.6,17.11,WINNING RETURN,win|retirement,in,4.6,18.66,RETIREMENT DEBRIEF,dnf";
  // @blender-choreo-index:end
  const CLIPS = {}, IDS = { in: [], out: [], pit: [] };
  for (const row of ROWS.split("|")) {
    const [id,dir,e,l,label,r] = row.split(",");
    const c = CLIPS[id] = {dir,extra:+e,len:+l,label};
    if (r) c.mix = false;
    if (r && r!=="-") c.result = r;
    IDS[dir].push(id);
  }
  // THE PER-VISIT ROTATION ("mix"): the shipped crews and the Blender variants,
  // one after another, so consecutive visits never repeat a crew. A clip with
  // mix false (a manual scene or result crew) is never dealt.
  const dealt = (ids) => ids.filter((id) => CLIPS[id].mix !== false);
  const MIX = { in: ["current"].concat(dealt(IDS.in), ["service"]), out: ["current"].concat(dealt(IDS.out), ["service"]) };
  function pick(dir, visit) {
    const list = MIX[dir === "out" ? "out" : "in"], n = Number.isFinite(visit) ? Math.floor(visit) : 0;
    return list[((n % list.length) + list.length) % list.length];
  }
  // CLIPS above is the eager index (pickers, labels, timing); a clip PLAYS once
  // its key tables (the lazy js/garage/garage-data.js) have landed. has() tests
  // that, known() only the index.
  const known = (id) => typeof id === "string" && Object.hasOwn(CLIPS, id);
  const keys = (id) => known(id) && typeof GarageData !== "undefined" && GarageData.CLIPS?.[id] || null;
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
    return Array.from({ length: n }, () => ({ door:1, hipLean:0, walkDistance:0, steps: new Float32Array(6), pivot: new Float32Array(2) }));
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
