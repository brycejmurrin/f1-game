# Track debug sweeps and one-off recipes

Load this when comparing circuits, auditing street half-widths, or capturing
orbit PNGs. The hook tables and corner-name rules are in track-geometry.md.

## One-off queries

In a subagent only the `--vm` forms of these `tools/shot/*.mjs` calls run (a browser form throws from
`launchChromium` under `APEX_SUBAGENT`); otherwise use a `scratch/` `createGame` script (track-geometry.md).

```sh
# official turn count vs curvature peaks:
node tools/shot/apex-eval.mjs spa "({official:a.info().turns, peaks:a.corners().length})" --vm
node tools/shot/apex-eval.mjs spa "a.trackInfo({what:'corners'})" --raw --vm   # curated FIA list

node tools/shot/apex-eval.mjs monza "a.wallStats()" --vm
node tools/shot/apex-eval.mjs monaco "a.groundY(0.18, 10)" --vm          # gap finder at a corner
node tools/shot/apex-eval.mjs suzuka "a.trackProfile(40)" --raw --vm     # full elevation profile
```

## Street circuits (`street: true`)

Street layouts are track defs with `street: true` — continuous barrier envelope. They can still carry terrain
off the road (Monaco samples it), so measure `overRoad`, never assume it null from the flag. List them with `grep -l 'street: true' js/circuits/*.js`. `wallStats().street` mirrors the flag; `trackProfile().hw` is still the
**road** half-width — compare the two, not either alone.

### Half-width vs barrier (one-liner)

```sh
for id in monaco singapore vegas baku jeddah; do
  node tools/shot/apex-eval.mjs "$id" "(({id:'$id', hw:a.trackProfile(80).map(p=>p.hw), w:a.wallStats()}))" --raw --vm
done
```

Compute min/max/mean of `hw` from the profile array; compare against `w.minOverHw`.

## Parallel multi-track sweep (compare all circuits fast)

`node tools/track/track-sweep.cjs "<expr>" --tracks a,b | --all [--json]`: one `__apex` expression (`a`) per circuit,
one VM game each, closed in `finally`.

Use `createGame({track})` from `tools/lib/game-vm.cjs` for numeric profiles,
close each game in `finally`, and process tracks sequentially. Browser fallbacks
are parent-owned and serialized; geometry alone needs no Chromium. Recompute elevation each time (`max y - min y` over `trackProfile(1000)`); do not quote old figures.
Does terrain clip a section? Sweep `groundY` over a frac window and lateral offsets, print the worst `overRoad`:
see [terrain-sweep](#terrain-over-road-sweep-vm) below. `terrainY` is null across the carved road by design, so a
`groundY` sweep sees terrain only at the edges; the mesh check is `APEX_CIRCUITS=<id> TERRAIN_OVER_ROAD_TABLE=1 node
--test tests/unit/terrain-over-road-fleet.test.mjs` (the Node twin of `terrain-over-road.spec.js`, same TOL 0.18;
prints `road=… terr=…`). Quote both for "does terrain poke through anywhere".

Night/floodlit tell: `lightState().trackNight` / `builtNight`, not `numLights` (per-frame, 0 in the VM; state.md).

## Validate visually

```sh
node tools/shot/apex-capture.mjs tracks scratch/captures/apex-capture/tracks            # one orbit PNG per circuit
node tools/shot/apex-capture.mjs tracks scratch/captures/apex-capture/tracks spa monza  # just these two
```
Main session only (it boots a browser). The manifest flags any `blank:true` render. For geometry regressions
`terrain-over-road.spec.js` and the `tracks-walls*.spec.js` specs (CI group `circuits`, run by the PR's own CI;
a whole-group run is Bryce's opt-in) are the assertions; these hooks are how you investigate a failure. After any `js/circuits/*` edit, run
`node tools/track/verify-track.cjs <id>` first (see the **new-track** skill).

## Terrain-over-road sweep (VM)

`node tools/track/lap-grade.cjs <id> --window f0-f1 [--lats -12,-6,0,6,12]` runs it; the script below is the narrow version,
for one known window (the spa id and the 0.13-0.18 frac range below are an example: change both).
Script under `scratch/`; `f` is the RACING frac (`s = f * total`, already past `_sceneryShift`), `lat` is metres, +right.
```js
const {createGame}=require("../tools/lib/game-vm.cjs");
(async()=>{let g;try{g=await createGame({track:"spa"});const a=g.apex;let w={overRoad:-9};
for(let f=0.13;f<=0.18;f+=0.0025)for(const lat of [-12,-6,0,6,12]){const r=a.groundY(f,lat);
if(r&&r.overRoad!=null&&r.overRoad>w.overRoad)w={f,lat,overRoad:r.overRoad};}
console.log(w);}finally{if(g)g.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
```
`overRoad > 0` is terrain above the banked surface (a defect). Pick lat values inside the half-width (`trackProfile(n)[i].hw`).
