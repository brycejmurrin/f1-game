// Regression ratchet: per-circuit props TRIANGLES after the hidden-face strip.
//
// Every triangle in the props buffer is submitted by the chunked mesh on every
// pass that reaches its cell, and until now nothing bounded how many a circuit
// may carry: verify-track caps VERTICES fleet-wide at one number, so a circuit
// could double its triangles under that cap and no test would say so.
// tools/track/props-tris-baseline.json holds the EXACT post-strip triangle
// count per circuit (the index buffer after TrackHiddenFaces.strip — what a
// browser build uploads). Semantics:
//   * a circuit NOT in the baseline fails (a new circuit writes its number),
//   * a circuit whose count GROWS more than 0.5 % over its baseline fails —
//     raise it in a commit that says which circuit and why,
//   * a circuit measuring under 99 % of its baseline fails as STALE — lower it,
//     so the ratchet keeps following the tree down.
//
// The same sweep proves the vertex compaction (TrackHiddenFaces.compact, run by
// js/track/tracks.js after the strip) is render-identical: every triangle
// corner reads the same position, normal, colour and material before and after
// (tools/track/props-tris.cjs identity()).
//
// Pure Node — tools/track/props-tris.cjs runs the real track build in a VM.

import { test } from "node:test";
import assert from "node:assert/strict";
import { assertNoStale } from "../../tools/lib/stale-rows.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
// 2026-12-30 #15537 (Sochi's pits are on the right): sochi 203892 -> 203571. The four decorative pit bays and the generic
// pit-straight stand go; the circuit's own main grandstand, never built on the pit side, stands across the road.
// 2026-12-30 #15283 (PR #15348): light posts stand all round the 34 circuits that had them only at the start line, one about every 44 m,
// and fill holes elsewhere. Only added posts; compaction stays identical on all 52. Rows over the 0.5 % band, set to the exact count:
// silverstone 414789 -> 417902, spa 387362 -> 392252, monza 281128 -> 285865, suzuka 295161 -> 297472,
// cota 280856 -> 284780, interlagos 221531 -> 225145, zandvoort 270965 -> 274505, albert_park 336887 -> 339315,
// shanghai 250737 -> 255112, montreal 253903 -> 255895, nurburgring 361521 -> 365055, catalunya 182762 -> 186340,
// paul_ricard 190886 -> 195636, portimao 236678 -> 239928, mugello 248703 -> 252349, magny_cours 238430 -> 241534,
// estoril 162632 -> 165502, kyalami 217074 -> 220688, watkins_glen 313072 -> 316868, okayama 319892 -> 322998,
// korea 232178 -> 236741, jerez 174621 -> 177213, donington 226500 -> 229236, anderstorp 293629 -> 297311,
// zolder 294691 -> 297473, dijon 240686 -> 242842, buddh 200342 -> 201783, mont_tremblant 199761 -> 202657,
// mosport 225424 -> 228172.
// 2026-12-29 #15314 (wall and board colours): albert_park 332475 -> 336907 (+1.3 %), mexico 343891 -> 345927
// (+0.6 %), miami 288299 -> 290135 (+0.6 %), madrid 224501 -> 225646 (+0.5 %): advertising boards on stretches that
// had only a rail or a fence. jeddah 306078 -> 287890: one-colour wraps drop the banded panel's second box.
// 2026-12-29 #15315 (wall and board colours) + #15311: abudhabi 285519 -> 293063 (two wrapped walls on the recorded
// 4.5 m line, boards opposite the pits), cota 276277 -> 280856 (board runs), hungaroring 215237 -> 215927, interlagos 221751 -> 221531 (board
// runs on the armco). bahrain 194041 -> 192481: board runs and the main tribunas' seat rakes come in, and the generic
// pit-straight stand that hid both goes (ownPitStraight). Compaction stays identical.
// 2026-12-30, on the merge with #15324 / #15316 (which lowered these five rows): catalunya 180990 -> 182762, istanbul 257344 -> 259343,
// estoril 160514 -> 162632, buenos_aires 208745 -> 211209, jacarepagua 175409 -> 177514: #15315's own board runs and coloured walls.
// 2026-12-03 #7910 (TecPro follow-up): spa 382665 -> 384722 (+0.54 %), monza 287154 -> 287895,
// shanghai 246297 -> 246868 take kit.tyre "tecpro" (their scenery tyre walls draw TecPro blocks,
// not tyre stacks); interlagos 220526 -> 221751 (+0.56 %, all already TecPro): every other block
// now sits MIN_SEP lower so overlapping neighbours stop sharing a top plane (flatCoplanar), and the
// hidden-face strip keeps the faces it used to drop there (+175 of it measured with the drop
// reverted). Compaction stays identical on all four.
// 2026-12-04 #7910 m3 (PR #8458, spectator catch fence: a 3.6 m fence behind the barrier in front of each
// stand, one 12 m bay model, at most 320 m a circuit; re-measured on the merge with tip 5920fd2d):
// bahrain 192688 -> 194041 (tip measures 193549; the fence adds 492), catalunya 182353 -> 183672 (tip
// 183212, +460). Interlagos (tip 221751, +232) and monza (tip 287895, +344) stay inside their band,
// so their caps are unchanged. Compaction stays identical.
// 2026-10-04: Spa tightened to the measured 415554 after reconciling the
// woodland/backdrop pass with the shared elevation and registered landmarks.
// Shared default measures 418801 under its 418845 cap. Compaction remains
// identical; other default baseline rows are preserved.
// 2026-10-05: Buddh 210980 -> 190604 (sparse field-boundary scatter) and
// Korea 264747 -> 235195 (tree:"none" on the salt fill) after the fold-clear
// chord samples. Fuji 612418 stays inside the 612361 ±0.5 % band.
// 2026-11-11 W21 (#5303): cota 301685 -> 303352 (+0.55 %), mexico 342242 -> 344035
// (+0.52 %), fuji 564203 -> 567976 (+0.67 %). Two visible fixes add geometry: a
// grandstandEx that seats no rows no longer records its solid, so trees now grow
// where the phantom stand stood (mexico +17 trees, cota +2); and curved stand rows
// span midpoint to midpoint instead of stopping short (#2204: fuji's back terraces
// gapped up to 28.8 m). Compaction stays identical on every circuit.
// 2026-11-21 (#6035/#6036): spa 348438 -> 390048 (+11.9 %). Spa's furniture.bakedPines was OFF, so every pine was
// the procedural tiered cone again. The VM always saw the pack models, so the prior row had measured the baked pine
// (a square trunk with six leaf slivers: no crown) that players got only on 2026-11-20.
// 2026-11-21 (#6037): spa 390048 -> 376884 with bakedPines ON again after the crown rebake (instanced pack pine).
// Compaction stays identical (props-tris.cjs spa: identical true).
// 2026-11-18 (#5303, Bryce `decision: A`): hungaroring 213167 -> 214279 (+0.52 %). The
// deploy tip alone measured 214232 (+0.4996 %); this PR's midpoint-to-midpoint stand
// rows (stands.js, #2204) add the last 47 tris.
// 2026-11-10 W5 (#5279): Magny-Cours 249802 -> 240416 (-3.8 %): the Adelaide and
// Lycée kits moved onto their corners and three treeline/poplar runs were trimmed
// clear of the relocated stands.
// 2026-10-09: Silverstone 398229 -> 422978 (+6.2 %): Racing Kit light posts, banner towers,
// camera pods and radar (baked CC0 models), generic lamp posts (furniture.lamp "post")
// and far-hedgerow understorey bushes — the survey found the circuit using 7 of 77 models.
// 2026-10-10: Silverstone 422978 -> 427464 (+1.1 %): pass-2 paddock facade dress
// (Kenney com/sub buildings + Racing Kit pit office/garage modules).
// 2026-10-10 round-2 bug hunt (#1309): buddh 192055 -> 197450 (+2.8 %) and bahrain
// 197195 -> 194611 (-1.3 %). The hairpin fold clamp re-seats both centrelines and the
// along-the-road dress follows the new chord samples; the per-emitter split of buddh's
// +5395 was not broken down. Compaction stays identical (props-tris.cjs identity()
// true for both). Re-measured on the merged tree, not widened.
// 2026-10-14: the generic green-theme grey "shed" (build-props.js) is gone, and
// pre-strip tris fall on all 39 circuits it touched. Post-strip, six rise:
// korea +2.85 %, mosport +1.52 %, buddh +1.48 %, donington +1.04 %, fuji +0.89 %,
// brands_hatch +0.56 %. Each 22 m slab stood across the circuit's own guardrail /
// fence line and the hidden-face strip deleted the enclosed run, so the growth
// is authored barrier coming back into view (korea: +4830 of +7154 from
// structures.js guardrail/fence instances), not new geometry.
// 2026-11-09 (#4967): curveTier's curve cap had the bend sign inverted, so tier rows on the OUTSIDE of a
// bend were cut short (gaps) and inside rows were not. Rows on the outside now run their full chord, which
// keeps rows that were dropped under 1 m and lengthens crowd bands (speckle per ~6 m). Measured, not widened:
// abudhabi 283451 -> 285519 (+0.73 %), catalunya 187691 -> 188873 (+0.63 %), jerez 202989 -> 205360 (+1.17 %).
// 2026-11-10 (#5080 #5088, PR #5254): a groundPatch the road hits is trimmed per cell instead of dropped
// whole, so qatar draws 51 green verges the base dropped. Sochi's plaza strips are draped groundPatches
// (6 columns of cells and skirts) instead of flat road-frame boxes. Measured, not widened:
// qatar 193250 -> 194966 (+0.89 %), sochi 199785 -> 202847 (+1.53 %).
// 2026-11-18 (#5652, PR #5696): hungaroring 213167 -> 215237 (+0.97 %). Measured per edit on the
// merged tree: the tip with neither file changed is 214232; the six bank zones re-anchored onto
// T2-T14 ({ turn: N }) add +465 (props drape on the banked edges); the T1 tyre wall moved to the
// outside of the hairpin, the T11 terrace and the T5 gravel moved onto their corners add +540.
// Measured, not widened.
// 2026-11-19 (#5699 row 18, PR #5747, sync onto 8bb193ac / #5303): remeasured on the merged
// tree with tools/track/props-tris.cjs. fuji 567976 — the W21 pin; row 18's reserve-after-land
// is already in that count (the earlier 567046 pin was against tip f25747de, before W21).
// cota 303352 -> 301674 and mexico 344035 -> 343891: the W21 ceilings sat above the current
// build, so they are pinned to the measured post-strip counts. hungaroring stays 215237.
// Measured, not widened.
// 2026-11-20 (#5998, PR #6006, Bryce `decision: A` 15:01Z): the pit-straight crowd moves behind
// the run-off and yields to the circuit's own stand. Lowered to the measured count:
// brands_hatch 322469, mosport 245130, jacarepagua 177137, magny_cours 237733, indianapolis
// 267530. buenos_aires 226645 -> 227818 (+0.52 %): pre-strip 239587 on the tip and on this PR
// (fence or banks put back alike), so nothing is added; the strip removes 475 fewer faces once
// the crowd emits after def.scenery().
// 2026-12-02 (#8104, PR #8119, on the tip carrying #8029's Singapore/Vegas wraps): jeddah 269467 ->
// 288081 — its striped street wall is grey concrete with a sponsor band (a second box per panel, one
// model per stripe colour, fused into the props buffer as well); singapore 310251 / vegas 337204
// re-measured exact on the merge (wrapped, no band); measured, not widened.
// 2026-12-18 (landmark audit): registered hero landmarks that the engine had always dropped now ship, so their
// triangles count for the first time. shanghai 246868 -> 249303 (+0.99 %): `shanghai-circles-stand` moved clear of
// the pit complex. jacarepagua 177137 -> 178145 (+0.57 %): the pit grandstand, timing box, lagoon shore and shore
// reeds ship, the grandstand gains columns, rafters and cross walls so it stands on the ground, and the palm rank
// no longer loses palms to the pit straight. Fourteen other circuits ship a landmark anew and stay in band.
const BASELINE = JSON.parse(readFileSync(path.join(ROOT, "tools", "track", "props-tris-baseline.json"), "utf8"));
const GROW = 1.005, STALE = 0.99;

let cached = null;
const sweep = () => (cached ||= JSON.parse(execFileSync(
  process.execPath,
  [path.join(ROOT, "tools", "track", "props-tris.cjs"), "--all", "--json"],
  { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)));

test("every circuit is measured", () => {
  // The SCOPED roster: APEX_CIRCUITS (ci.yml's circuit lane) narrows the CLI's
  // --all and this floor together (tools/lib/circuit-scope.cjs).
  const roster = require("../../tools/lib/circuit-scope.cjs").scope(require("../../tools/manifest.cjs").CIRCUITS).length;
  assert.equal(sweep().length, roster, `expected ${roster} circuits${process.env.APEX_CIRCUITS ? ` (APEX_CIRCUITS=${process.env.APEX_CIRCUITS})` : ""}, got ${sweep().length}`);
});

test("props triangles stay within 0.5 % of the per-circuit baseline", () => {
  const grown = [];
  for (const r of sweep()) {
    if (!Object.prototype.hasOwnProperty.call(BASELINE, r.id)) {
      grown.push(`${r.id}: ${r.tris} tris, NOT in props-tris-baseline.json — add it`);
      continue;
    }
    const cap = BASELINE[r.id];
    if (r.tris > cap * GROW)
      grown.push(`${r.id}: ${r.tris} tris > baseline ${cap} (+${(100 * (r.tris / cap - 1)).toFixed(2)} %)`);
  }
  assert.deepEqual(grown, [], `props triangles grew:\n  ${grown.join("\n  ")}`);
});

test("baseline has no stale entries — a cap far above the measured count is a lie", () => {
  const measured = new Map(sweep().map((r) => [r.id, r.tris]));
  const slack = [];
  // Only the SCOPED baseline rows: under APEX_CIRCUITS the sweep measured that subset.
  const { scope } = require("../../tools/lib/circuit-scope.cjs");
  for (const [id, cap] of Object.entries(BASELINE).filter(([id]) => scope([id]).length)) {
    const now = measured.get(id);
    assert.notEqual(now, undefined, `baseline names unknown circuit "${id}"`);
    if (now < cap * STALE) slack.push(`${id}: baseline ${cap} but measured ${now} — lower it`);
  }
  assertNoStale(slack, "stale baseline entries");
});

test("vertex compaction keeps every triangle identical and drops only unreferenced vertices", () => {
  const bad = sweep().filter((r) => !r.identical).map((r) => `${r.id}: ${r.mismatch}`);
  assert.deepEqual(bad, [], `compaction changed what is drawn:\n  ${bad.join("\n  ")}`);
  for (const r of sweep()) assert.ok(r.vertsAfter <= r.vertsBefore, `${r.id}: compaction grew the buffer`);
});

test("compact() on a hand-built buffer: order-preserving remap, blocks shifted", () => {
  const src = readFileSync(path.join(ROOT, "js", "track", "core", "hidden-faces.js"), "utf8");
  const THF = new Function(`${src}\nreturn TrackHiddenFaces;`)();
  // 5 vertices; vertex 1 and 3 unreferenced
  const geo = {
    pos: new Float64Array([0, 0, 0, 9, 9, 9, 1, 0, 0, 8, 8, 8, 0, 1, 0]),
    nrm: new Float64Array(15).map((_, i) => i),
    col: new Float64Array(15).map((_, i) => i / 15),
    mat: new Float64Array([0, 5, 2, 5, 4]),
    idx: new Uint32Array([0, 2, 4, 4, 2, 0]),
    __blocks: [{ base: 0, count: 2, id: "a" }, { base: 2, count: 3, id: "b" }],
  };
  const st = THF.compact(geo);
  assert.deepEqual([st.vertsBefore, st.vertsAfter], [5, 3]);
  assert.deepEqual(Array.from(geo.pos), [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.deepEqual(Array.from(geo.mat), [0, 2, 4]);
  assert.deepEqual(Array.from(geo.nrm), [0, 1, 2, 6, 7, 8, 12, 13, 14]);
  assert.deepEqual(Array.from(geo.idx), [0, 1, 2, 2, 1, 0]);
  assert.ok(geo.pos instanceof Float64Array && geo.idx instanceof Uint32Array, "column types kept");
  assert.deepEqual(geo.__blocks.map((b) => [b.base, b.count, b.id]), [[0, 1, "a"], [1, 2, "b"]]);
  // nothing to drop: untouched, same arrays
  const pos = geo.pos;
  assert.equal(THF.compact(geo).vertsAfter, 3);
  assert.equal(geo.pos, pos);
});

test("strip() survives a non-finite or far-outlier terrain vertex (#9058 row 1)", () => {
  const src = readFileSync(path.join(ROOT, "js", "track", "core", "hidden-faces.js"), "utf8");
  const THF = new Function(`${src}\nreturn TrackHiddenFaces;`)();
  const geo = () => ({
    pos: new Float64Array([0, 1, 0, 1, 1, 0, 0, 1, 1]), nrm: new Float64Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
    idx: new Uint32Array([0, 1, 2]),
  });
  const terrain = (x) => ({ pos: [0, 0, 0, 10, 0, 0, x, 0, 10], idx: [0, 1, 2] });
  // 2e10 m: past 2^31 cells, the `|0` floor wrapped the width negative and
  // Float64Array threw. 1e8 m: 25 M cells, 200 MB for one stray vertex.
  for (const x of [2e10, 1e8, Infinity, NaN]) {
    const st = THF.strip(geo(), { groundY: () => 0, terrain: terrain(x) });
    assert.equal(st.trisAfter, 1, `terrain vertex x=${x}: the triangle above ground is kept`);
  }
});

// #11423: `--json` wrote the rows and returned before the identity check, so a
// mismatch exited 0. A stubbed non-identical row must set exit code 1 in both modes.
test("props-tris exits 1 on a non-identical row, with and without --json (#11423)", () => {
  const { main } = require("../../tools/track/props-tris.cjs");
  const row = { id: "stub", tris: 1, trisBefore: 1, vertsBefore: 3, vertsAfter: 3, vboBytesSaved: 0, identical: false, mismatch: "tri 0" };
  const write = process.stdout.write, log = console.log, saved = process.exitCode;
  for (const args of [["stub", "--json"], ["stub"]]) {
    process.exitCode = undefined;
    process.stdout.write = () => true; console.log = () => {};
    try { main(args, () => [row]); } finally { process.stdout.write = write; console.log = log; }
    const code = process.exitCode;
    process.exitCode = saved;
    assert.equal(code, 1, `props-tris ${args.join(" ")} with a mismatch row set exit code ${code}`);
  }
});
