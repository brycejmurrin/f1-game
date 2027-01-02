// Regression ratchet: prop-vs-prop interpenetration must not grow.
//
// The engine guards scenery horizontally against the ROAD (onTrack/rejBox) and
// vertically against the GROUND (float-audit). This is the third axis — models
// passing through each other. tools/track/clip-audit.cjs finds them; this locks the
// count in.
//
// Semantics are copied from tests/specs/props-over-road.spec.js deliberately:
//   * a circuit NOT in BASELINE must read 0 — that is what makes a NEW defect,
//     or a newly added circuit, fail,
//   * a circuit IN BASELINE fails when its count GROWS,
//   * no ALLOW escape hatch.
// A hard fleet-wide zero is not reachable in one pass, so the caps ratchet down
// as circuits are cleaned rather than gating on an unreachable ideal.
//
// Pure Node — clip-audit runs the real track build in a VM with no browser, so
// this belongs in `npm run test:tooling`, not the Playwright projects.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { staleStrictIds as staleRows, assertNoStale } from "../../tools/lib/stale-rows.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

// SEVERE spots = distinct 40 m locations where two DIFFERENT models penetrate
// each other by >= 1 m. Spots, not pairs: a pair count swings by several when a
// single tree moves, whereas a spot appears or disappears.
//
// Street circuits dominate what remains — their city generators place building
// rows by centreline arc length, which compresses on the inside of a corner
// until adjacent footprints share volume.
// Kept in tools/track/clip-baseline.json so the tool's own --gate and this test can
// never disagree about what the caps are.
//
// KNOWN LIMITATION behind silverstone's cap. The emission-adjacency filter
// (|q_a - q_b| <= 8) is how the detector recognises "these primitives are one
// assembly", and it is what makes same-model overlap — accepted as blending —
// invisible to the report. It fails for a helper that emits MANY primitives per
// along() step: crowdMound emits 3 earth steps plus ~10 spectators per node, so
// consecutive steps of the same run land >8 apart in emission order and read as
// cross-model. They are the same colour and material and the shared volume is
// interior, so nothing is visible on screen (verified by eye at frac 0.021).
// Widening the window would blind the detector to real defects, so the cap
// carries the cost instead. Tightening this properly needs a real model token
// rather than an emission-order proxy.
//
// estoril 101 -> 102 and indianapolis 93 -> 94 are the SAME two limitations,
// nudged by the banking placement fix (both circuits had a bank zone re-seated
// off a straight onto a real corner, which moves the ground the scenery beside
// it is anchored to). Attributed with `clip-audit <id> --why`, diffed against
// the pre-fix tree:
//   estoril      one NEW pairing, scenery-nature.js's crowdMound x itself — two terrace
//                treads of ONE crowdMound run, same call site, same CONCRETE
//                material, shared volume interior. The limitation above, exactly.
//   indianapolis NO new pairing at all; three existing city-row pairings
//                (js/track/scenery/build-props.js x neonTower) each gained one hit — the
//                arc-length row compression named above.
// Neither is a new defect class and neither is visible. Raised rather than
// chased: the alternative is re-authoring two circuits' scenery to suit a
// detector that already documents both of these as false positives.
//
// 2026-08-17 pine S4 remesh (scenery-nature.js): geometry is linear in a 12 m
// reference height so TrackGraph can instance. Tall forestEdge pines (15–40 m
// on hockenheim / nurburgring / spa) scale their canopy width with height —
// the old mesh kept width ~2.7 m at every h — and grow into along() prisms
// and neighbouring crowns. clip-audit --why on hockenheim: addCone (replay
// pine) × circuit along() prisms. Measured and locked; suzuka shrank 9→8.
//
// zandvoort 24 → 31 (2026-08-18): same e1c1cb2f sceneryStartFrac drop.
// clip-audit --why: 31 severe spots (45 total, 228 pairs). Placement
// rotated with the S/F; not a leftover-sweep or WGX change. Locked.
//
// indianapolis 94 → 100 (2026-08-18): same oval-stand remesh as the
// coplanar 8→9 raise. clip-audit --why: 100 severe / 107 total from
// 305 pairs. Dominant pairings stay the documented neonTower × city-row
// / tree class (js/track/scenery/build-props.js); grandstandEx × neonTower appears at
// 6 hits (max 1.80 m). More shorter bays, more existing-class contacts.
// No new defect class. Locked to the measured count.
//
// baku 30 -> 31 -> 30, shanghai 15 -> 17 -> 15 (2026-09-02): RAISED, THEN
// WITHDRAWN. 1daf4a3 un-suppressed scenery on seven circuits, and a prop that
// now EXISTS can now overlap. Measured with --why either side of that commit:
//   baku      the `baku < buildProps x addBox < replay` pairing moved from
//             max 4.38 m @frac 0.390 to max 2.22 m @frac 0.487 and gained one
//             spot; 15 call-site pairings and 53 pairs on both sides. The
//             marshal posts (gap 3.0 -> 3.5 m, restoring 7 of 9 that onTrack
//             was culling) reached into the city boxes they now stand beside.
//   shanghai  three new pairings at frac 0.015-0.018, two severe (5.02 m,
//             3.20 m), all `place < buildProps` against buildings and trees —
//             the buildings restored from 23 suppressed to 3.
// Both caps were raised here to unblock a deploy branch that had been red for
// an hour, then WITHDRAWN: another session fixed the baku frontage and reverted
// the shanghai rows (1665391) so the spots stop existing, and lowered the caps
// (9757946). That is the silverstone 16 -> 15 outcome again and it is the right
// one — the raise buys time, the geometry fix is the answer.
//
// montreal 11 -> 9, suzuka 8 -> 6, bahrain 3 -> 2 (2026-09-15): pit-lane
// ribbon + one-hall kit dropped two spots each on Montreal/Suzuka and one
// on Bahrain. Lowered to the measured counts so the stale-entry ratchet
// cannot hide a later regression back up to the old cap.
//
// monaco 25 -> 24, bahrain 4 -> 3 (2026-09-02): the same commit's suppression
// fixes REMOVED overlaps on these two. Lowered and STAYED lowered — the
// stale-entry test is right that a cap above the measured count silently
// permits regressions up to it.
//
// jerez 27 -> 29, mexico 88 -> 89, mont_tremblant 30 -> 32, spa 9 -> 10
// (2026-09-16, evening): `TrackPit.window` now leaves MOUTH_RUN (20 m) of
// straight between the last corner and the entry road's mouth, so on the 21
// circuits whose mouth sat inside a corner the window opens later and is
// shorter — these four among them — and the circuits' own masses stand again
// where the complex used to supersede them, carrying the overlaps they always
// had. The same trade, and the same class, as the coplanar note for the 2026-09
// window shortening (tests/unit/coplanar-faces.test.mjs). Established, not
// assumed: `clip-audit spa --why` names grandstands, motorhomes, backdrop cones
// and nature — not one pits.js call site — and the counts read the same before
// and after the entrance lamps moved in that commit, so the lamps are not in
// them.
//
// PROCESS, and this is the second time: 1daf4a3 shipped the scenery change
// without touching either baseline, so test:sweeps was red on the deploy branch
// itself — exactly the failure the silverstone note above already records ("a
// cap left behind reads exactly like a regression you caused"). It cost this
// session a full before/after audit to establish the reds were not its own
// renderer change. A geometry edit owns its caps.
// brands_hatch 43 -> 42 (2026-09-22): along()'s new seam tag stops an abutting
// run from emitting its shared end node twice, and one of those duplicate
// panels was also an interpenetrating pair here. No prop moved — one stopped
// being emitted twice.
// suzuka 2 -> 1 (2026-09-24): SRTM elevation bake for the stair-step twins
// dropped one severe cone×cyl pair; measured, not assumed.
// portimao 51 -> 44 (2026-09-24): SRTM Algarve bake + hillside escarpment
// ground-seat; mid-sector terrace split cleared floaters and six severe spots.
// brands_hatch 31→34, hungaroring 2→1 (#1311 re-key), jerez 16→17, mont_tremblant 38→52,
// zolder 39→46; singapore 6→5, spa 11→8, imola 9→8 (2026-10-01):
// transformSceneryApi wraps every() to authored-frame k (same as along), so
// pine/marshalPost/backdrop no longer double-shift. Caps follow the measured
// counts — raises where correctly placed stands now overlap, lowers where the
// double-shift had been inventing contacts.
// 2026-10-04: Spa retains the shared elevation/registration cap of 7.
// All seven severe locations match shared default 4f71c2b; the woodland
// pass reduces total >=0.5m spots from 13 to 12 without adding a severe spot.
// 2026-10-10 round-2 bug hunt (#1309): sepang 2 -> 1 and bahrain 1 -> 0 — the hwZone
// re-key (Sepang's final hairpin) and the hairpin fold clamp moved the road off
// two props that used to clip it. Lowered to the measured tree.
// 2026-11-10 (#5080, PR #5254): monza 2 -> 3. The Rettifilo gravel trap
// (monza-rettifilo-gravel, frac 0.099 left) was dropped WHOLE on the base,
// because the whole-box road test fired. The per-cell guard now draws its clear
// cells, and the default tyre-wall stack (sunk base, structures.js tyreWall) stands
// in one of them: the one new spot (1.03 m, frac 0.093) is emit[groundPatch] x
// addCyl[tyre stack]. The 1.03 m is the bounding box of one draped cell over a
// ~1 m terrain rise. Visually it is a barrier standing in gravel, not a prop
// through a prop. Fleet clip-audit --all: only monza moved (46 -> 47).

mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
const BASELINE = JSON.parse(
  readFileSync(path.join(ROOT, "tools", "track", "clip-baseline.json"), "utf8"),
);

// The sweep rebuilds every circuit (~90 s), so run it ONCE and share it.
let cached = null;
const sweep = () => (cached ||= JSON.parse(execFileSync(
  process.execPath,
  [path.join(ROOT, "tools", "track", "clip-audit.cjs"), "--all", "--json"],
  { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)));

test("prop interpenetration stays within the per-circuit baseline", () => {
  const results = sweep();
  // The floor is the ROSTER, not a number typed once: `>= 24` kept passing after
  // the roster reached 40, so the sweep could have silently dropped 16 circuits.
  // …and the roster is the SCOPED one: APEX_CIRCUITS (ci.yml's circuit lane, a
  // circuit-only PR) narrows the CLI's --all and this floor together.
  const roster = createRequire(import.meta.url)("../../tools/lib/circuit-scope.cjs")
    .scope(createRequire(import.meta.url)("../../tools/manifest.cjs").CIRCUITS).length;
  assert.equal(results.length, roster, `expected ${roster} circuits${process.env.APEX_CIRCUITS ? ` (APEX_CIRCUITS=${process.env.APEX_CIRCUITS})` : ""}, got ${results.length}`);

  const grown = [];
  for (const r of results) {
    const cap = Object.prototype.hasOwnProperty.call(BASELINE, r.id) ? BASELINE[r.id] : 0;
    if (r.severe > cap) grown.push(`${r.id}: ${r.severe} severe spots > baseline ${cap}`);
  }
  assert.deepEqual(grown, [], `prop interpenetration grew:\n  ${grown.join("\n  ")}`);
});

// WHICH stale rows fail (#2183): tools/lib/stale-rows.mjs holds the policy,
// shared with scenery-ground-audit. Local runs are strict for every row, a PR
// fails only its own circuits' stale rows (or all of them when it edits the
// baseline), the train is advisory.
const staleStrictIds = (env = process.env, changed) =>
  staleRows("tools/track/clip-baseline.json", env, changed);

test("stale-row policy: strict locally, scoped to the diff on a PR, advisory on the train", () => {
  const pr = { GITHUB_EVENT_NAME: "pull_request", GITHUB_BASE_REF: "ship" };
  assert.equal(staleStrictIds({}), null, "a local run checks every row");
  assert.deepEqual([...staleStrictIds(pr, () => ({ ref: "HEAD", files: ["js/circuits/monza.js", "js/track/scenery/build-props.js"] }))], ["monza"]);
  assert.deepEqual([...staleStrictIds(pr, () => ({ ref: "HEAD", files: ["js/track/scenery/build-props.js"] }))], [],
    "a shared-engine diff hard-fails no unrelated stale row");
  assert.equal(staleStrictIds(pr, () => ({ ref: "HEAD", files: ["tools/track/clip-baseline.json"] })), null,
    "editing the baseline makes the whole file answerable");
  assert.equal(staleStrictIds(pr, () => null), null, "an unreadable diff fails safe");
  for (const ev of ["push", "schedule", "workflow_dispatch", "workflow_call"])
    assert.equal(staleStrictIds({ GITHUB_EVENT_NAME: ev }).size, 0, ev);
  // A merge train is a pull_request run on a train/* head: advisory, even when a car touches the circuit or the
  // baseline (trains #8038/#8064 went red on another PR's miami improvement).
  const train = { ...pr, GITHUB_HEAD_REF: "train/20261201T1932-8037-7983-7987" };
  for (const files of [["js/circuits/miami.js"], ["tools/track/clip-baseline.json"]])
    assert.equal(staleStrictIds(train, () => ({ ref: "HEAD", files })).size, 0, `train: ${files}`);
  assert.deepEqual([...staleStrictIds({ ...pr, GITHUB_HEAD_REF: "claude/x" }, () => ({ ref: "HEAD", files: ["js/circuits/monza.js"] }))],
    ["monza"], "a non-train PR head stays strict for its own circuits");
});

test("assertNoStale: a stale shrink-only row fails on a PR and locally, warns on a train head (#8080)", () => {
  const rows = ["js/race/pit-lane: baseline 4, now 2"], warned = [];
  const warn = (m) => warned.push(m);
  assertNoStale([], "none", { GITHUB_HEAD_REF: "train/x" }, warn);
  for (const env of [{}, { GITHUB_EVENT_NAME: "pull_request", GITHUB_HEAD_REF: "claude/x" }, { GITHUB_EVENT_NAME: "push" }])
    assert.throws(() => assertNoStale(rows, "lower it", env, warn), /lower it/, JSON.stringify(env));
  assert.equal(warned.length, 0);
  assertNoStale(rows, "lower it", { GITHUB_EVENT_NAME: "pull_request", GITHUB_HEAD_REF: "train/20261201T2041-8003", GITHUB_ACTIONS: "true" }, warn);
  assert.equal(warned.length, 1);
  assert.equal(warned[0], "::warning title=stale baseline::stale baseline (advisory on train head train/20261201T2041-8003): "
    + "lower it — js/race/pit-lane: baseline 4, now 2");
});

test("clip-audit --lower ratchets one row down and is idempotent", () => {
  // APEX_CIRCUITS narrows this to the scoped circuit; one build, a few seconds.
  const { scope } = createRequire(import.meta.url)("../../tools/lib/circuit-scope.cjs");
  // A scoped circuit with no baseline row (kyalami: 0 severe) leaves nothing to lower:
  // the run then exercises --lower on the first baseline circuit instead of on `undefined`.
  const id = scope(Object.keys(BASELINE))[0] || Object.keys(BASELINE)[0];
  const dir = mkdtempSync(path.join(ROOT, "scratch", "clip-lower-"));
  try {
    const file = path.join(dir, "baseline.json");
    writeFileSync(file, JSON.stringify({ ...BASELINE, [id]: BASELINE[id] + 3 }, null, 2) + "\n");
    const run = () => execFileSync(process.execPath, [path.join(ROOT, "tools", "track", "clip-audit.cjs"), id, "--json", "--lower", "--baseline", file],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const measured = JSON.parse(run())[0].severe;
    const once = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(once[id], Math.min(measured, BASELINE[id] + 3), "the slack row drops to the measurement");
    for (const [k, v] of Object.entries(BASELINE)) if (k !== id) assert.equal(once[k], v, `${k} untouched`);
    const before = readFileSync(file, "utf8");
    run();
    assert.equal(readFileSync(file, "utf8"), before, "a second --lower changes nothing");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("baseline has no stale entries — a cap below the measured count is a lie", (t) => {
  const measured = new Map(sweep().map((r) => [r.id, r.severe]));
  const strict = staleStrictIds();
  // A cap far above the real number silently permits regressions up to it.
  const slack = [];
  // Only the SCOPED baseline rows: under APEX_CIRCUITS the sweep measured that subset.
  const { scope } = createRequire(import.meta.url)("../../tools/lib/circuit-scope.cjs");
  for (const [id, cap] of Object.entries(BASELINE).filter(([id]) => scope([id]).length)) {
    const now = measured.get(id);
    assert.notEqual(now, undefined, `BASELINE names unknown circuit "${id}"`);
    if (!(now < cap)) continue;
    const line = `${id}: baseline ${cap} but measured ${now} — lower it with node tools/track/clip-audit.cjs --all --lower`;
    if (strict === null || strict.has(id)) slack.push(line);
    else t.diagnostic(`STALE (advisory: not in this diff) ${line}`);
  }
  assert.deepEqual(slack, [], `stale baseline entries:\n  ${slack.join("\n  ")}`);
});

// #11423: the track audit CLIs dropped an unknown `--flag` from their ids and exited 0 having
// checked nothing (`ground-audit monaco --gat`), and clip-audit took `--depth abc` as NaN, which
// filters nothing. Each must refuse with exit 2 before it builds a circuit.
test("track audit CLIs exit 2 on an unknown flag or a non-numeric threshold (#11423)", async () => {
  const { spawnSync } = await import("node:child_process");
  const rows = [
    ["clip-audit.cjs", ["monaco", "--bogus"]],
    ["ground-audit.cjs", ["monaco", "--bogus"]],
    ["centreline-kinks.cjs", ["monaco", "--bogus"]],
    ["props-tris.cjs", ["monaco", "--bogus"]],
    ["clip-audit.cjs", ["monaco", "--depth", "abc"]],
    ["clip-audit.cjs", ["monaco", "--adj", "abc"]],
    ["clip-audit.cjs", ["monaco", "--depth=abc"]],
    ["clip-audit.cjs", ["monaco", "--adj=abc"]],
    ["clip-audit.cjs", ["monaco", "--depth="]],
    ["clip-audit.cjs", ["monaco", "--baseline="]],
    ["clip-audit.cjs", ["monaco", "--baseline"]],
    ["clip-audit.cjs", ["monaco", "-x"]],
    ["clip-audit.cjs", ["monaco", "--gate", "--depth"]],
    ["clip-audit.cjs", ["monaco", "--gate", "--adj"]],
    ["clip-audit.cjs", ["monaco", "--gate=1"]],
    ["clip-audit.cjs", ["monaco", "--gate=true"]],
    ["clip-audit.cjs", ["--all=1"]],
    // #16719: a second circuit was dropped and the run passed on the first alone.
    ["clip-audit.cjs", ["monaco", "monza", "--gate"]],
    ["clip-audit.cjs", ["monaco", "5", "--gate"]],
    ["clip-audit.cjs", ["--all", "monaco", "--gate"]],
    // #16736: float-audit had the same fault.
    ["float-audit.cjs", ["monaco", "monza"]],
    ["float-audit.cjs", ["--all", "monaco"]],
    // #16744: an unknown flag, `--top=3` included, was ignored and the run kept the default.
    ["float-audit.cjs", ["monaco", "--bogus"]],
    ["float-audit.cjs", ["monaco", "--top=3"]],
    ["float-audit.cjs", ["monaco", "-x"]],
  ];
  for (const [tool, args] of rows) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "track", tool), ...args], { encoding: "utf8", timeout: 60000 });
    assert.equal(r.status, 2, `${tool} ${args.join(" ")} exited ${r.status}, want 2\n${r.stderr}`);
    assert.match(r.stderr, /unknown flag|needs a non-negative number|needs a file path|takes one <trackId> or --all/, `${tool} ${args.join(" ")} names no reason`);
    if (tool === "float-audit.cjs" && !args[1].startsWith("-")) assert.match(r.stderr, new RegExp(`extra: "${args[1]}"`), `${args.join(" ")} does not name the operand`);
  }
});

// #16744: seven more tools took the first circuit and dropped the rest; verify-track is the circuit gate.
// Each row ends with the operand the refusal must name.
test("one-circuit track tools exit 2 on a second circuit and name it (#16744)", () => {
  const rows = [
    ["verify-track.cjs", ["monaco", "monza"], "monza"],
    ["verify-track.cjs", ["--quiet", "monaco", "--quiet", "monza"], "monza"],
    ["verify-track.cjs", ["monaco", "--all"], "monaco"],
    ["verify-track.cjs", ["--all", "monaco"], "monaco"],
    ["verify-track.cjs", ["--custom", "APXT1.x", "monaco"], "monaco"],
    ["scenery-triage.cjs", ["monaco", "monza"], "monza"],
    ["scenery-triage.cjs", ["--context", "3", "monaco", "5"], "5"],
    ["scenery-shift.cjs", ["monaco", "--racing", "0.5", "monza"], "monza"],
    ["scenery-shift.cjs", ["--all", "monaco"], "monaco"],
    ["lap-grade.cjs", ["monaco", "monza"], "monza"],
    ["lap-grade.cjs", ["--top", "3", "monaco", "--json", "monza"], "monza"],
    ["aero-zone-turns.cjs", ["monaco", "monza"], "monza"],
    ["aero-zone-turns.cjs", ["--all", "monaco"], "monaco"],
    ["new-circuit-checklist.mjs", ["monaco", "monza", "--json"], "monza"],
    ["survey-packet.mjs", ["monaco", "monza", "--prompt"], "monza"],
    ["survey-packet.mjs", ["--goal", "kerbs", "monaco", "--init", "monza"], "monza"],
  ];
  for (const [tool, args, named] of rows) {
    const r = nodeRun(path.join(ROOT, "tools", "track", tool), args, {}, { timeout: 60000 });
    assert.equal(r.status, 2, `${tool} ${args.join(" ")} exited ${r.status}, want 2\n${r.stderr}`);
    assert.match(r.stderr, new RegExp(`extra: "${named}"`), `${tool} ${args.join(" ")} does not name the operand`);
  }
});

test("one-circuit track tools still take one circuit beside a flag's value, or around flags (#16744)", () => {
  const run = (tool, args) => {
    const r = nodeRun(path.join(ROOT, "tools", "track", tool), args, {}, { timeout: 120000 });
    return { ...r, say: `${tool} ${args.join(" ")} exited ${r.status}\n${r.stderr}` };
  };
  for (const args of [["monaco", "--quiet"], ["--quiet", "monaco"]]) {
    const r = run("verify-track.cjs", args);
    assert.equal(r.status, 0, r.say);
  }
  const shift = run("scenery-shift.cjs", ["--racing", "0.5", "monaco", "--json"]);
  assert.equal(shift.status, 0, shift.say);
  assert.equal(JSON.parse(shift.stdout).id, "monaco");
  const grade = run("lap-grade.cjs", ["--top", "2", "--steps", "10", "--lats", "-2,2", "monaco", "--json"]);
  assert.equal(grade.status, 0, grade.say);
  assert.equal(JSON.parse(grade.stdout).id, "monaco");
  const turns = run("aero-zone-turns.cjs", ["monaco"]);
  assert.equal(turns.status, 0, turns.say);
  assert.match(turns.stdout, /^monaco /m);
  const list = run("new-circuit-checklist.mjs", ["--json", "monaco"]);
  assert.equal(JSON.parse(list.stdout).id, "monaco", list.say);
  // An unknown id stops each of these before any write, and shows which token was read as the circuit.
  const packet = run("survey-packet.mjs", ["--goal", "kerbs", "--year", "2026", "zzz_none", "--prompt"]);
  assert.equal(packet.status, 1, packet.say);
  assert.match(packet.stderr, /js\/circuits\/zzz_none\.js/);
  const triage = run("scenery-triage.cjs", ["--context", "3", "--max", "8", "monaco", "--json"]);
  assert.equal(JSON.parse(triage.stdout).id, "monaco", triage.say);
});

test("float-audit still takes one circuit beside --top's value, or around flags (#16736)", () => {
  for (const args of [["monaco", "--json", "--top", "3"], ["--top", "3", "--json", "monaco"]]) {
    const r = nodeRun(path.join(ROOT, "tools", "track", "float-audit.cjs"), args, {}, { timeout: 60000 });
    assert.ok(r.status === 0 || r.status === 1, `${args.join(" ")} exited ${r.status}\n${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).id, "monaco", args.join(" "));
  }
});

test("clip-audit still takes one circuit beside a flag's value, or after a flag (#16719)", () => {
  for (const args of [["monaco", "--depth", "0.5", "--gate", "--json"], ["--json", "--gate", "monaco"]]) {
    const r = nodeRun(path.join(ROOT, "tools", "track", "clip-audit.cjs"), args, {}, { timeout: 60000 });
    assert.equal(r.status, 0, `${args.join(" ")}\n${r.stderr}`);
    assert.deepEqual(JSON.parse(r.stdout).map((row) => row.id), ["monaco"], args.join(" "));
  }
});

test("clip-audit accepts --depth=M and --baseline=FILE, and the gate reads that file", () => {
  const dir = mkTmpDir("clip-args-");
  const file = (name, cap) => {
    const f = path.join(dir, name);
    writeFileSync(f, JSON.stringify({ monaco: cap }));
    return f;
  };
  const gateRun = (...args) => nodeRun(path.join(ROOT, "tools", "track", "clip-audit.cjs"), ["monaco", "--gate", ...args], {}, { timeout: 60000 });
  const loose = gateRun("--depth=0.5", `--baseline=${file("loose.json", 9999)}`);
  assert.equal(loose.status, 0, loose.stderr);
  // A cap below any count: the same run must now fail, so the file named after `=` is the one in force.
  const strict = gateRun("--depth=0.75", `--baseline=${file("strict.json", -1)}`);
  assert.equal(strict.status, 1, strict.stderr);
  assert.equal(strict.stderr.startsWith("FAIL monaco: "), true, strict.stderr);
  assert.equal(strict.stdout.includes("(>=0.75m)"), true, "--depth=0.75 reaches the report");
});
