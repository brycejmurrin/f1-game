// track-build-vm-release.test.mjs — the sweeps harness's two memory contracts.
//
// tools/lib/track-build-vm.cjs shares ONE VM context across every circuit a
// sweep builds, deliberately: a fresh context per circuit was measured far more
// expensive. The cost of sharing is that nothing is reclaimed unless the caller
// says so, and the harness offers exactly two ways to say it:
//
//   trim(from)       drops the PRIMITIVE records this context accumulated (each
//                    one pins the whole mesh buffer its emitter wrote into).
//   release(track)   drops a finished build's own VERTEX BUFFERS — `propsGeo`
//                    and friends, plus this harness's per-mesh `__cap` capture
//                    — and the light occluder index. trim() cannot reach these
//                    because they hang off the returned track.
//
// Both were being skipped. `pit-complex.test.mjs` and `pit-signs.test.mjs`
// build all 52 circuits and cache them to avoid rebuilding, and measured on
// this tree they peaked at 6173 MB and 5563 MB — half again over the 4088 MB
// that has already OOM-killed a sweep's audit child on CI (the note on ci.yml's
// prop-clipping step). With both calls they peak at 1342 MB and 799 MB.
//
// This file is the guard on the mechanism, not the symptom: a release() that
// quietly stopped releasing would put those suites straight back over the
// limit, and the suites themselves would still pass. So the assertions are on
// SLOTS REACHABLE from a track — a deterministic count, no timing, no RSS.
//
// Run: node --test tests/unit/track-build-vm-release.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";


const require = createRequire(import.meta.url);

const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

// Monza: the heaviest props buffer in the fleet, and the circuit the harness's
// own retention note is measured on.
const ID = "monza";

const ctxOnce = (() => { let c = null; return () => (c || (c = buildContext())); })();
const build = (id) => { const T = ctxOnce().Tracks; return T.build(T.LIST.find((d) => d.id === id)); };

/** Every array slot reachable from `o`, counting each object once. The measure
 *  that decides whether a release freed anything: bytes move with the
 *  allocator, slots do not. */
function slots(o, seen = new WeakSet(), depth = 0) {
  if (!o || typeof o !== "object" || depth > 8) return 0;
  if (seen.has(o)) return 0;
  seen.add(o);
  if (ArrayBuffer.isView(o)) return o.length;
  let n = 0;
  if (Array.isArray(o)) {
    n += o.length;
    for (const v of o) if (v && typeof v === "object") n += slots(v, seen, depth + 1);
    return n;
  }
  for (const k of Object.keys(o)) n += slots(o[k], seen, depth + 1);
  return n;
}

test("an unreleased build really does pin millions of slots — the problem is real", () => {
  const t = build(ID);
  ctxOnce().trim(0);
  const held = slots(t);
  // Measured 9.22 M on this tree (propsGeo 7.82 M of it). Asserted as a FLOOR
  // so this test cannot pass by the fleet getting smaller: if a build ever
  // holds little enough that the floor fails, the release below is pointless
  // and this whole file should go.
  assert.ok(held > 3e6,
    `a built track pinned only ${(held / 1e6).toFixed(2)} M slots. If a build no ` +
    `longer holds the geometry, release() is obsolete — delete it and this file.`);
});

test("release() drops the geometry buffers, mesh capture and light occluder index", () => {
  const t = build(ID);
  ctxOnce().trim(0);
  assert.ok(t._lightOccluders?.boxes.length > 0, "Monza builds a light occluder index");
  const before = slots(t);
  assert.equal(ctxOnce().release(t), t, "release returns the track it was given");
  assert.equal(t._lightOccluders, undefined, "release drops the complete light occluder index");
  const after = slots(t);
  assert.ok(after < before / 10,
    `release() freed ${(before / 1e6).toFixed(2)} M -> ${(after / 1e6).toFixed(2)} M slots; ` +
    "it must drop at least nine tenths of what a build pins");
  for (const k of Object.keys(t)) {
    if (!/Geo$/.test(k) || !t[k] || typeof t[k] !== "object") continue;
    for (const f of Object.keys(t[k])) {
      const v = t[k][f];
      if (Array.isArray(v) || (v && ArrayBuffer.isView(v))) {
        assert.equal(v.length, 0, `track.${k}.${f} still holds ${v.length} slots`);
      }
    }
  }
  for (const [name, m] of Object.entries(t.meshes || {})) {
    if (!m || !m.__cap) continue;
    assert.equal(m.__cap.pos.length, 0, `meshes.${name}.__cap.pos still holds vertices`);
  }
});

test("release() keeps every measurement a sweep reads off the track", () => {
  // The whole point of caching a build is the numbers on it. Releasing the
  // buffers must not touch the centreline, the pit model, the graph, the
  // surface, the lamp registry or a mesh's identity — the fields
  // pit-complex.test.mjs and pit-signs.test.mjs actually assert on.
  const t = build(ID);
  ctxOnce().trim(0);
  const keep = {
    n: t.n, total: t.total, px: t.px.length, py: t.py.length, pz: t.pz.length,
    hw: t.hw.length, graph: t.graph.nodes.length, boxes: t.pit.row.boxes.length,
    rowS0: t.pit.row.s0, side: t.pit.side, mode: t.pit.mode,
    lamps: (t.lampPosts || []).length, roadVerts: t.meshes.road.verts,
    surface: typeof t.surface, uv: t.propsGeo.uv,
  };
  ctxOnce().release(t);
  assert.deepEqual({
    n: t.n, total: t.total, px: t.px.length, py: t.py.length, pz: t.pz.length,
    hw: t.hw.length, graph: t.graph.nodes.length, boxes: t.pit.row.boxes.length,
    rowS0: t.pit.row.s0, side: t.pit.side, mode: t.pit.mode,
    lamps: (t.lampPosts || []).length, roadVerts: t.meshes.road.verts,
    surface: typeof t.surface, uv: t.propsGeo.uv,
  }, keep, "release() changed something a sweep reads");
  assert.ok(keep.n > 100 && keep.boxes === 12 && keep.graph > 100,
    "the kept fields were non-trivial to begin with");
});

test("trim(from) drops the primitive records and the live-buffer set", () => {
  const ctx = ctxOnce();
  const mark = ctx.mark();
  build(ID);
  assert.ok(ctx.prims.length > mark, "a build records primitives");
  assert.ok(ctx.liveBufs.size > 0, "…and the meshes they reached");
  ctx.trim(mark);
  assert.equal(ctx.prims.length, mark, "trim truncates to the mark");
  assert.equal(ctx.liveBufs.size, 0, "trim clears the live-buffer set");
});

// P1 (docs/notes/SCENERY-QA-PLAN.md §2b): the build strips never-visible prop
// triangles from the INDEX buffer only (js/track/core/hidden-faces.js). Pinned
// per circuit at the measured share, deterministic across rebuilds, vertex
// buffer untouched, every surviving index in range. Measured 2026-09-24,
// re-measured after P2 moved the grandstand shell out from behind the crowd
// (fewer rows are enclosed, so fewer are stripped), and again after the verge
// carve fix raised the terrain beside descents (buried counts moved), and
// after T3 draped groundPatch over the terrain (monza +834 patch triangles),
// and after merging landmark wave 3's Tribuna/podium densify on top.
// Re-measured 2026-09-24 after the scenery ground-audit (nature/city stop
// emitting never-visible palm stubs / underground facade detail) plus the
// tip engine grounding (tyre footings, marshal boards, hoarding legs, cable
// posts, pit exit signal): ship merge had restored the pre-audit STRIP
// numbers; tip then moved both circuits again.
// Re-measured 2026-10-01: venue facilities, supported crowd heads and camera
// guard panels; secondary facade panes reduced to pay for nearby detail.
const STRIP = {
  // ship 293659/258313 → audit 287677/252433 → tip 287821/258089
  // → fix-top-counts 285112/256710 (yachts/pontoons under the quay land no
  // longer moored; buried harbour balconies skipped; ground-audit)
  // → merged follow-ups 286489/257979 (yachts moored in open water, not
  // dropped; engine-helpers plinth sink)
  // → track limits 285994/257518 (two moored hulls over the road hole dropped)
  // → start-gantry lights 285946/257466 (the gantry housing is one bar, not three boxes: −48 indices)
  // → full-track-scenery onto tip aa4197c 263920/241522 (venue facilities +
  //   secondary facade pane reduction; measured 2026-10-02)
  // → white Haas 263920/241530 (2026-10-03: the VF-26 team colour went dark
  //   graphite → white, js/data/teams.js; its garage bay — GarageScene
  //   .buildStatic off the team colour — now carries an HDR-bright box, which
  //   hidden-faces never lets enclose, so 8 indices it used to strip stay.
  //   Bisected: the Haas colour alone moves both circuits by +8.)
  // → start gantry on the real line 263920/241547 (2026-10-04: gantry(0.0)
  //   re-keyed from 624 m past the grid to the line; same emission, 17 fewer
  //   of its triangles buried or enclosed where it stands now)
  // → open sea + city fill + near foothills 282536/260163 (2026-10-04: the
  //   beige out-world fix in scenery/monaco.js — ~340 sea slabs, ~900 city
  //   blocks, four hills inside the 900 m far plane)
  // → elevation on the real corners 280743/258460 (2026-10-04: the crest
  //   moved from arc 0.12 to Massenet/Casino, so props re-seat on new ground
  //   and the scenery's height-gated emitters place fewer prims)
  // → street retail block yields to towers 280119/259033 (2026-10-05:
  //   build-props.js every(34) retail box + skirt no longer emitted where a
  //   neonTower stands — −624 emitted; the tower faces those buried boxes
  //   enclosed now survive the strip, +573 kept)
  // → coplanar z-fight cleanup tip 280119/259008 (2026-10-05): casino box
  //   0.2 m wider + yacht glow band; then landmark re-key on this PR.
  // → post-rekey hairpin cityFront removed + Fairmont thinned (CI sweeps):
  //   273417/254782 (2026-10-05)
  // → city.js day-section early-return: monaco STRIP unchanged on that row.
  // → DETAIL pass (quay/Fairmont rails/paddock/banners) #1062: 279741/258567
  // → marshalPost seat/pole brace (2026-10-07): +96 emitted / +96 survive
  //   (deeper pole + brace arm on every post; roofs reseated, no new strip)
  // → bank zones on Massenet T3 / Mirabeau T7 (2026-10-10; were on Ste Devote
  //   T1 / T4): same emission, the 3° camber re-seats roadside prims, −46 survive
  // → survey fixes (2026-10-15, #2049: night far fill, mountains, landmark boxes, sailboats in
  //   scenery/monaco.js): +702 emitted / +702 survive (280539/259319); the strip share is unchanged
  // → extend the hairpin cliff city/foliage exclusion (Monaco eye at 0.4):
  //   −3894 emitted / −3121 kept; hand-built Fairmont/Mirabeau remain.
  // → #1617 kenney_→k_ kit swap (2026-10-19): harbour suburban boxes → Racing
  //   Kit pits/tents/billboard; emission 276645 → 273889, strip-after
  //   256198 → 254325.
  // → #2204 curved tiered stands (2026-10-19, merged over #1617): emission
  //   273889 → 273709, strip-after 254317 → 254112.
  // → garage fixture hangers end at the ceiling (2026-10-20, design integration
  //   #3145 / B·G3): the pit bays' rods no longer run 22 cm through the roof, so
  //   faces the strip used to bury now survive. Emission unchanged; strip-after
  //   254112 → 254772.
  // → #3044 (merged over #3145) harbour houses (2026-10-19): the three sunk 4 m Racing Kit pieces
  //   on the shore lip become 10 m procedural houses again. Emission 273709 →
  //   274207, strip-after 254112 → 254614.
  //   Re-measured on the merged tree (#3044 over #3145): 274207/255274.
  // → #3368 Fairmont-cliff plane crowns past orbit ring (2026-10-26): gap 9–11
  //   → 58–68; one plane onTrack-suppressed. Emission 274207 → 274147,
  //   strip-after 255274 → 255214.
  // → #3280 cantilever gantries keep one mast (2026-10-26): the two Monaco
  //   spans lose their second leg pair. Emission 274147 → 274099, strip-after 255214 → 255176.
  // → #4967 outside-of-bend tier rows run their full chord (2026-11-09): same
  //   emission, longer risers enclose 5 fewer triangles; strip-after 255176 → 255181.
  // → #5079 pit taper pocket capped (2026-11-10): the street barrier now runs
  //   along the exit taper (nodes 37-41) at the lane wall instead of the 14 m
  //   run-off default. Emission 274099 → 274383, strip-after 255181 → 255453.
  // → #5084 / #5088 (PR #5254, 2026-11-10): city.js awning posts are left out where the
  //   ground is above the awning (-24 emitted); the street-panel skirt buries its
  //   bottom faces (buried 633 → 722, bottom 661 → 668). Emission on top of #5079 274383 → 274359,
  //   strip-after 255453 → 255333.
  // → #5511 official FIA turn list (2026-11-11): corner and braking boards
  //   re-seat on the 19 official apexes (the hash-picked braking-board sets
  //   key on the apex node). +432 emitted / +432 survive; the strip itself
  //   is unchanged (19026). Emission 274359 → 274791, strip-after 255333 → 255765.
  // → W21 #2204 curveTier midpoint-to-midpoint rows (2026-11-10): curved
  //   bleacher/scaffold rows span to their chord midpoints and rails take their
  //   own tier. Emission 274099 → 274135, strip-after 255181 → 255289.
  // → merged (#5303 over #5254, 2026-11-10): the deltas add exactly (+36 emitted) → 274395 / 255441.
  // → curveTier drops a sub-10 cm sideways sagitta (2026-11-11, mexico coplanar): same
  //   emission, 34 more enclosed faces stripped: strip-after 255441 → 255407.
  // → merged (#5303 over #5511, 2026-11-11): the deltas add exactly (+36 emitted, +74 strip-after) → 274827 / 255839.
  // Bank-aware terrain and re-seated scenery change which faces survive.
  // → #7132 one terrain sampler (2026-11-27): terrainYAt is Tracks.terrainY, so props read the
  //   1 cm-slack edge height instead of the old 0.01-barycentric one. Same emission; 5 more faces
  //   stripped: strip-after 255754 → 255749.
  // → #7636 floodlight masts stand past the driving limit / clear of solids (2026-11-30):
  //   same emission; the moved poles leave 4 more faces unstripped: strip-after 255749 → 255753.
  // → #7704 street-edge wraps + 3.5 m debris fence (lap-long Armco at 1.1 m, two partial
  //   fences dropped), measured on the tip with #7636: 312549 / 293917.
  // → #7768 the phone-tier fence walks a 5/10/15 m curvature stride with 3-facet posts
  //   (detail 2 keeps the 5 m lattice): 287220 / 268739.
  // → no debris fence on the Fairmont hairpin's -1 side (barrier.fenceGaps, turn 6 ±32 m;
  //   Bryce 2026-11-30, the flyby turn-mid frame): 286926 / 268453.
  // → #7682 palm fronds run radial, clear the terrain and seed on dist, crank plate its own instance: 286248 / 267852.
  // → #8029 the Ste-Devote yellow gantry: 286284 / 267884.
  // → #8104 the debris fence mounts on the street wall's top (no base plates), on the tip carrying #8029: 286260 / 267628.
  // → #8189 the detail-0 wall-top fence bakes its mesh sheets and stands a post every 20 m: 281490 / 263064.
  // → #15314 the quay wall stands behind the sponsor wall, 0.4 m thick: 31 slabs that the on-road
  //   guard refused at 1 m now fit; the 1.0 m pit wall hidden behind it is gone: 281262 / 263418.
  // 2026-12-30 #15322 (PR #15324): wall and fence panels grow to meet their neighbours, and the inner of two overlapping
  //   walls sinks MIN_SEP. Emission 281262 -> 281490, strip-after 263418 -> 262480.
  monaco: { before: 281490, after: 262480 },
  // ship 342395/315326 → tip +156 emitted (tyre footings / LED legs / etc.)
  // → fix-top-counts 342563/315709 (mist wedges lifted off the ditch bank,
  // banking tiers abut, moss band out of the lower tier; ground-audit)
  // → bahrain hollow-stand guard: grandstandEx suppresses when crowdBank
  // places 0 risers, so monza's fold-site shells (no seating) no longer emit
  // → back to ship emission 342395; strip after 315572
  // → start-gantry lights 342347/315520 (one housing bar per gantry: −48 indices)
  // → Racing Kit barriers/pylons 341367/314511 (k_barrierwhite ×1.5 / k_pylon
  //   ×1.3 replace the synthetic construction barrier/cone along the Rettifilo:
  //   fewer indices per stamp; measured on the tip merge, 2026-10-02)
  // → full-track-scenery onto tip aa4197c 340719/313794 (venue + clearance on
  //   the Racing Kit tip; measured 2026-10-02)
  // → white Haas 340719/313802 (the same +8 as monaco: the Haas bay's
  //   HDR-bright box cannot enclose; emission unchanged)
  // → track-realism batch (2026-10-04): 14 terrain-conforming gravel-margin
  //   patches add 264 triangles. All survive; existing strip count is unchanged.
  // → T7 on Lesmo 2 340839/313922 (2026-10-04: turns[6] 0.3827 → 0.4321,
  //   so corner board 7 and its footing stand at Lesmo 2's apex)
  // → towers yield to trees / round footprints 340821/313906 (2026-10-05:
  //   city.js neonTower registers a round kind's true footprint and yields
  //   to a planted tree — one fewer unit emitted, −18 / −16)
  // → signature scenery + Parabolica camp/pines 336984/303329 (2026-10-06:
  //   tribuna/podium/canopy + Rank-C stonePine at Parabolica; camp grounded)
  // → marshalPost seat/pole brace (2026-10-07): +144 emitted / +118 survive
  // → generic green-theme grey shed removed (2026-10-14): −480 emitted (40
  //   sheds × 12); the guardrail/fence runs they enclosed survive, +716
  // → monza survey fix PR #2027 (2026-10-15): the circuit's own scenery re-pitch
  //   moves emission 336648/304163 → 325542/294892
  // → terrainY #1940 (2026-10-16): the 1 cm world-distance margin replaces a 1 %
  //   barycentric slack, so 3 faces that only the slack buried now survive
  //   (emission unchanged): 294892 → 294895
  // → #2209 Rettifilo entry chamfer (2026-10-18): one control point split,
  //   centreline moves at most 0.52 m, so along-road dress reseats. Emission
  //   325542 → 325396, strip-after 294895 → 294760.
  // → #1617 kenney_→k_ kit swap (2026-10-19): paddock industrial boxes → Racing
  //   Kit pits/tents/radar/banner; Rettifilo drops synthetic barrier/cone
  //   fallback. Emission 325396 → 320558, strip-after 294760 → 290837.
  // → #2204 curved tiered stands (2026-10-19, merged over #1617): emission
  //   320558 → 320414, strip-after 290837 → 290722.
  // → garage fixture hangers end at the ceiling (2026-10-20, #3145 / B·G3):
  //   emission unchanged, strip-after 290722 → 291390.
  // → #3044 (merged over #3145) paddock pit blocks (2026-10-19): one x2.6 garage per block becomes
  //   a row of 3-4 kit garage modules. Emission 320414 → 321026, strip-after
  //   290722 → 291224 (modules turned to face the road, MAT.FLAT).
  //   Re-measured on the merged tree (#3044 over #3145): 321026/291892.
  // → #3374 D·W32b Monza coplanar/clip (2026-10-26): Curva Grande near ranks
  //   skip the hedge corridor; west-park lake hedge split; Parabolica Rank C/D
  //   clear the steel stand. Emission 321026 → 315410, strip-after 291892 → 286386.
  // → #3859 D scenery train fix (2026-10-26): Curva Grande stonePines at gap 22.
  //   Re-measured on the mega wave 5 merged tree: 315410 → 315393, strip-after
  //   286386 → 286363. #3374: stand-span pine clear + lake hedge split → 313432 / 284510.
  // → #4967 outside-of-bend tier rows run their full chord, Curva Grande bowl gap 24 → 25
  //   (2026-11-09): longer rows and crowd bands. Emission 313432 → 313768, strip-after 284510 → 284782.
  // → #5080 (PR #5254, 2026-11-10): the Rettifilo gravel is trimmed per cell instead
  //   of dropped whole; cells under the asphalt are left out. Emission 313768 → 313916,
  //   strip-after 284782 → 284930.
  // → W21 #2204 curveTier midpoint-to-midpoint rows (2026-11-10): the bowl
  //   tiers meet on the outside of the Curva Grande / Parabolica bends, fascia
  //   lip at seg. Emission 313768 → 313948, strip-after 284782 → 284931.
  // → merged (#5303 over #5254, 2026-11-10): the deltas add exactly (+180 emitted) → 314096 / 285079.
  // Surveyed Lesmo–Ascari descent and re-seated paddock and verge scenery.
  // #5652: props drape on the reshaped banks, remeasured on the same layout.
  // #7639: bleacher bays and outside hill treads at full pitch (2026-11-30). Emission 313448 → 313436, strip-after 284701 → 284693.
  // Trackside pass: corner run-off and walls on the outside, verge shrubs and near
  // pines cleared from the barrier line (trackside-monza.test.mjs).
  // #7824 (#7703): the 18 stray start-straight decor boxes are removed. Emission 316071 → 315855 (−216 = 18 × 12),
  // strip-after 287154 → 286974.
  // #7887 (#7493 row 1): grandstand back shells over 30 m split into ~30 m sections, each seated
  // on its own footprint's terrain samples (runs within 0.25 m merge). Emission 315855 → 315891, strip-after 286974 → 287000.
  // 2026-12-03 #7910: monza takes kit.tyre "tecpro" (TecPro blocks for its scenery tyre walls; every
  // other block MIN_SEP lower). Emission 315891 → 316272, strip-after 287000 → 287895 (props-tris.cjs).
  // 2026-12-04 #7910 m3 (PR #8458, on the tip carrying the TecPro change): spectator catch fences (one 12 m bay
  // model behind the barrier in front of a stand). Emission 316272 → 316776, strip-after 287895 → 288239 (props-tris.cjs).
  // 2026-12-16 #12290 (PR #12813): one pit-side panel 36 -> 35.9 m clears a 19 mm z-fight with a slab; emission
  //   unchanged, 2 fewer tris stripped as enclosed. Strip-after 288239 -> 288241.
  // 2026-12-17 #12815 (PR #12936): hedge fold skip + MIN_SEP lattice (nature.js), PL_SINK 0.08 (city.js), pit shell
  //   caps MIN_SEP under the roof (pits.js). Emission 316776 -> 316320, strip-after 288241 -> 287887.
  // 2026-12-21 #14130 (PR #14179): Lesmo 2 R=65 m fillet (monza.js, lap 4.3 m shorter, T7 run-off/walls reshape)
  //   and verge shrubs skipped beside the marshal posts (scenery/monza.js). Emission 316320 -> 316372,
  //   strip-after 287887 -> 287853 (props-tris.cjs monza: identical).
  // 2026-12-29 #15322 (PR #15324): the guardrail skips the pit complex (96 more stations, 31 -> 127) and the default
  //   armco is 6 cm thicker. Emission 316372 -> 314116, strip-after 287853 -> 278892.
  // 2026-12-29 #15316 (PR #15334): six new sponsor board runs, 81 boards x 36 tris (panel and two posts).
  //   On top of #15324: emission 314116 -> 317032, strip-after 278892 -> 281128 (props-tris.cjs monza: identical).
  // 2026-12-30 #15323 (PR #15335): scenery/monza.js moves the start-straight catch fence from gap 8 to 10.3 m, behind
  //   the driving limit; the floodlight masts behind it step out with it. Emission unchanged, strip-after 281128 -> 281131.
  // 2026-12-30 #15283 (PR #15348): light posts all round the lap (lamps.js). Emission 317032 -> 322534,
  //   strip-after 281131 -> 285865 (props-tris.cjs monza: identical).
  monza: { before: 322534, after: 285865 },
};
for (const [id, want] of Object.entries(STRIP)) {
  test(`${id}: props index strip is at the measured share and deterministic`, () => {
    const a = build(id);
    const s = a.propsGeo._hidden;
    const V = a.propsGeo.pos.length / 3;
    const idxA = Array.from(a.propsGeo.idx);
    assert.equal(s.trisBefore, want.before, "props emission moved: re-measure STRIP");
    assert.equal(s.trisAfter, want.after,
      `stripped ${s.trisBefore - s.trisAfter} (enclosed ${s.enclosed}, buried ${s.buried}, bottom ${s.bottom})`);
    assert.equal(idxA.length, s.trisAfter * 3);
    assert.equal(s.enclosed + s.buried + s.bottom, s.trisBefore - s.trisAfter);
    assert.ok(idxA.every((i) => i >= 0 && i < V), "surviving indices in range");
    ctxOnce().release(a);
    const b = build(id);
    assert.equal(b.propsGeo.pos.length / 3, V, "vertex buffer untouched");
    assert.deepEqual(Array.from(b.propsGeo.idx), idxA, "deterministic across rebuilds");
    ctxOnce().release(b);
  });
}

test("the props accumulators start at a per-circuit estimate and spare capacity stays small (M-6)", () => {
  // The sealed geometry is a VIEW of the accumulator: its buffer is the capacity that stays resident.
  // Doubling from 8192 left up to 2x of it (vegas: 129.7 MB of buffers for 73.8 MB of data).
  const ctx = ctxOnce(), original = ctx.sandbox.TrackModels, calls = [], ratios = {};
  // Observe allocations rather than prescribing the expression used to select one.
  ctx.sandbox.TrackModels = { ...original, scratch(estimate) {
    calls.push(estimate);
    return original.scratch(estimate);
  } };
  try {
    let last;
    for (const id of ["monza", "vegas", "silverstone"]) {
      const first = calls.length, t = build(id);
      assert.equal(calls[first], Math.round(t.total * 100), `${id}: per-circuit initial allocation`);
      const pos = t.propsGeo.pos;
      ratios[id] = +(pos.buffer.byteLength / pos.byteLength).toFixed(3);
      ctx.trim(0);
      last = t;
    }
    console.log("M-6 props capacity/data:", JSON.stringify(ratios));
    for (const id in ratios) assert.ok(ratios[id] < 1.3, `${id}: capacity ${ratios[id]}x the data`);
    const first = calls.length;
    const steps = ctx.sandbox.TrackBuildProps.buildSteps(last, {
      region: { intersects: () => false, maxVertices: 240000, maxIndices: 720000 }, skipPits: true,
    });
    for (let step = steps.next(); !step.done; step = steps.next()) { /* exhaust regional build */ }
    assert.equal(calls[first], 8192, "regional build starts with a bounded allocation");
    ctx.release(last);
  } finally {
    ctx.sandbox.TrackModels = original;
    ctx.trim(0);
  }
});
