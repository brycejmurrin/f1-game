/* pass-census-park.test.mjs — the parked cell of pass-census and its exact baseline compare (#4783 row 1).
 *
 * Run: node --test tests/unit/pass-census-park.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parkKey, parkPasses, baselineCell, uboFlat, compareParkBaseline, collectBaseline, staleParkNotice, PARK_ADAPTER, PARK_MEMORY_KEYS, holdRain } from "../../tools/gfx/pass-census-lib.mjs";
import { fieldCell, fieldFails, mainPassRows, installCarFamilies, formatField, FIELD_MIN_CARS } from "../../tools/perf/mesh-census-lib.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { trainCars, parkReport } from "../../tools/gfx/pass-census-lib.mjs";

// Rows as the page records them: [pass key, draw calls, triangles, presented frame] per top-level render().
const ROWS = [["output 640x360", 60, 143067, 7], ["rt 256x256", 1, 15496, 7], ["output 640x360", 60, 143067, 8], ["output 230x66", 23, 29595, 8], ["output 640x360", 61, 143100, 9]];
const MEM = { geometries: 193, textures: 45, renderTargets: 14, uniformBuffers: 352, uniformBuffersSize: 95264 };

test("the cell key names circuit, camera, tier, backend and the parked lap fraction", () => {
  assert.deepEqual([
    parkKey({ track: "monaco", camera: "chase", mobile: false, backend: "webgpu", at: 0.1 }),
    parkKey({ track: "monza", camera: null, mobile: true, backend: "webgl2-stubbed", at: 0.5 }),
    parkKey({ track: "spa", camera: "helmet", mobile: false, backend: "webgpu" }),
  ], ["monaco|chase|desktop|webgpu|at0.1", "monza|default|mobile|webgl2-stubbed|at0.5", "spa|helmet|desktop|webgpu|at0.1"]);
});

test("a cell keeps each pass's [min, max] per render and per frame, never the window's render count; memory keeps only the boot-stable counter", () => {
  const passes = parkPasses(ROWS);
  assert.deepEqual(passes, {
    "output 640x360": { renders: 3, perFrame: [1, 1], calls: [60, 61], tris: [143067, 143100] },
    "rt 256x256": { renders: 1, perFrame: [0, 1], calls: [1, 1], tris: [15496, 15496] },
    "output 230x66": { renders: 1, perFrame: [0, 1], calls: [23, 23], tris: [29595, 29595] },
  });
  assert.deepEqual(baselineCell(passes, MEM), {
    passes: { "output 230x66": { perFrame: [0, 1], calls: [23, 23], tris: [29595, 29595] }, "output 640x360": { perFrame: [1, 1], calls: [60, 61], tris: [143067, 143100] }, "rt 256x256": { perFrame: [0, 1], calls: [1, 1], tris: [15496, 15496] } },
    memory: { renderTargets: 14 },
  });
  assert.deepEqual([...PARK_MEMORY_KEYS], ["renderTargets"]);
});

// #16429: the heavy phone frame (the grid in view, at night, in the wet) and how often each pass runs.
const FIELD_CELL = { track: "monza", camera: "chase", mobile: true, backend: "webgpu", at: 0.9669411444127509, field: true, night: true, wet: true };
const window_ = (frames, each) => Array.from({ length: frames }, (_, f) => each(f).map((r) => [...r, 100 + f])).flat();
const MAIN = ["output 640x360", 119, 563632], BLOOM = ["output 320x180", 1, 1], SHADOW = ["rt 256x256", 1, 16824];

test("a cell with the grid, night or wet has its own key, and the grid's lap fraction is not in it", () => {
  assert.equal(parkKey(FIELD_CELL), "monza|chase|mobile|webgpu|field|night|wet");
  assert.equal(parkKey({ ...FIELD_CELL, at: 0.1, field: false, night: false }), "monza|chase|mobile|webgpu|at0.1|wet");
});

test("runs per frame do not depend on the window, and a pass run twice a frame or twice as often is a diff", () => {
  const frame = (f) => [MAIN, BLOOM, BLOOM, ...(f % 2 ? [SHADOW] : [])], cell = (n, each) => baselineCell(parkPasses(window_(n, each)), MEM);
  const want = cell(60, frame), base = { cells: { k: want } }, diffs = (c) => compareParkBaseline(base, "k", c).diffs;
  assert.deepEqual(Object.values(want.passes).map((p) => p.perFrame), [[2, 2], [1, 1], [0, 1]]);
  assert.deepEqual(cell(45, frame), want, "a shorter, odd window gives the same cell");
  assert.deepEqual(diffs(cell(60, (f) => [...frame(f), MAIN])), ['pass "output 640x360" runs per frame [2,2] != baseline [1,1]']);
  assert.deepEqual(diffs(cell(60, () => [...frame(1)])), ['pass "rt 256x256" runs per frame [1,1] != baseline [0,1]']);
  const r = parkReport(base, [{ key: "k", cell: cell(60, (f) => [...frame(f), MAIN]) }]);
  assert.equal(r.lines[0], "k: output 640x360 runs per frame 1 -> 2 (+1)");
});

test("a parked wet cell draws the same rain on every boot and every frame, and the fall speed and Math.random come back", () => {
  const boot = (seed, hold) => {
    let s = seed;
    const quads = [], random = () => (s = (s * 48271) % 2147483647) / 2147483647;
    const LT = { rainCount: 360, drizzleCount: 0.3, rainSpeed: 1, rainStreak: 1, rainWind: 0.18, windDir: 0, rainOpacity: 1 };
    const ctx = vm.createContext({ LightTune: { LT }, PerfGov: { autoShed: () => 0 }, Wind: { state: () => null } });
    seedLog(ctx);
    const M = vm.runInContext("Math", ctx);
    M.random = random;
    const P = vm.runInContext(fs.readFileSync(path.join(ROOT, "js/fx/particles.js"), "utf8") + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
    const held = () => vm.runInContext(`(${holdRain})()`, ctx, { filename: absSrc("tools/gfx/pass-census-lib.mjs") });
    P.init({ mobileTier: true, drawParticles: (data, floats, add, dirty, stream) => { if (stream === 2) quads.push(floats / 60); } });
    if (hold) assert.equal(held(), false, "nothing armed yet");
    P.rainSeed(true); P.rainShow(true);
    if (hold) assert.equal(held(), true);
    assert.deepEqual([LT.rainSpeed, M.random === random], [1, true]);
    for (let i = 0; i < 1200; i++) { P.rainUpdate(1 / 60, [0, 1, 0], 0.5, "chase"); P.draw(); }
    return [...new Set(quads)];
  };
  const held = [1, 2, 3, 4, 5, 6].map((seed) => boot(seed, true));
  assert.ok(held[0].length === 1 && held[0][0] >= 100, "one count, and the streaks are drawn: " + held[0]);
  for (const h of held) assert.deepEqual(h, held[0]);
  assert.ok([1, 2, 3, 4, 5, 6].some((seed) => boot(seed, false).length > 1), "falling rain does move the count");
});

test("the committed baseline covers the phone with the grid at night in the wet, and one extra draw per rival or a doubled pass fails it", () => {
  const b = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/pass-census-park.json"), "utf8")), key = parkKey(FIELD_CELL);
  assert.ok(b.cells[key], "the committed baseline has " + key);
  for (const [k, c] of Object.entries(b.cells)) for (const [pass, p] of Object.entries(c.passes)) {
    assert.ok(Array.isArray(p.perFrame) && p.perFrame[1] >= 1, `${k} ${pass} has its runs per frame`);
  }
  const main = (k) => b.cells[k].passes["output 640x360"], empty = main("monza|chase|mobile|webgpu|at0.1");
  assert.ok(main(key).tris[0] > 2 * empty.tris[0] && main(key).calls[0] > empty.calls[0] + 21, "the rivals are in the cell");
  const moved = (edit) => { const c = structuredClone(b.cells[key]); edit(c.passes["output 640x360"]); return compareParkBaseline(b, key, c); };
  assert.equal(moved(() => {}).status, "ok");
  assert.equal(moved((p) => { p.calls = p.calls.map((n) => n + 21); }).status, "diff", "one more draw for each of the 21 rivals");
  assert.equal(moved((p) => { p.perFrame = p.perFrame.map((n) => n * 2); }).status, "diff", "the main pass run twice");
});

test("uniform buffers must be flat over the parked window, and an absent count is a failure, not a pass", () => {
  assert.deepEqual(uboFlat(MEM, MEM), []);
  assert.deepEqual(uboFlat({ uniformBuffers: 350, uniformBuffersSize: 94864 }, { uniformBuffers: 351, uniformBuffersSize: 95072 }),
    ["uniformBuffers 350 -> 351 over the parked window", "uniformBuffersSize 94864 -> 95072 over the parked window"]);
  assert.deepEqual(uboFlat(null, MEM), ["uniformBuffers not reported (null -> 352)", "uniformBuffersSize not reported (null -> 95264)"]);
});

test("the baseline compare is exact: one triangle, a pass that vanished, a new pass and a render target are each a diff", () => {
  const cell = baselineCell(parkPasses(ROWS), MEM), key = "monza|default|desktop|webgl2-stubbed|at0.1";
  const base = { cells: { [key]: JSON.parse(JSON.stringify(cell)) } };
  assert.deepEqual(compareParkBaseline(null, key, cell), { status: "no-baseline", diffs: [] });
  assert.deepEqual(compareParkBaseline(base, key, cell), { status: "ok", diffs: [] });
  assert.deepEqual(compareParkBaseline(base, "spa|x", cell), { status: "no-cell", diffs: ['no baseline cell "spa|x" (the file has 1)'] });
  const moved = JSON.parse(JSON.stringify(cell));
  moved.passes["output 640x360"].tris = [143067, 143101];
  delete moved.passes["rt 256x256"];
  moved.passes["rt 512x512"] = { calls: [1, 1], tris: [9, 9] };
  moved.memory.renderTargets = 15;
  assert.deepEqual(compareParkBaseline(base, key, moved), { status: "diff", diffs: [
    'pass "output 640x360" tris [143067,143101] != baseline [143067,143100]',
    'pass "rt 256x256" did not run (baseline calls 1,1 tris 15496,15496)',
    'pass "rt 512x512" is not in the baseline (calls 1,1 tris 9,9)',
    "memory.renderTargets 15 != baseline 14",
  ] });
});

test("collectBaseline builds sorted cells from run JSONs, skips unparked files and reports two files that disagree", () => {
  const cell = baselineCell(parkPasses(ROWS), MEM), other = baselineCell(parkPasses(ROWS.slice(0, 2)), MEM);
  const file = (name, key, c) => ({ name, json: { summary: { park: { key, cell: c } } } });
  const { baseline, conflicts } = collectBaseline([file("b.json", "spa|k", cell), file("a.json", "monaco|k", cell), { name: "driven.json", json: { summary: {} } }, { name: "bad.json", json: null }, file("c.json", "spa|k", other)], { run: "1", sha: "abc" });
  assert.deepEqual(Object.keys(baseline.cells), ["monaco|k", "spa|k"]);
  assert.deepEqual(baseline.source, { run: "1", sha: "abc" });
  assert.deepEqual(conflicts, ["spa|k (c.json)"]);
});

test("pass-census documents the parked flags in its usage line and refuses a lap fraction outside 0..1", () => {
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, "tools/gfx/pass-census.mjs"), ...args], { encoding: "utf8" });
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.equal(help.stdout.split("\n")[0], "usage: node tools/gfx/pass-census.mjs [track=monaco] [--frames 120] [--warm 60] [--real-link] [--mobile] [--by-object] [--camera MODE] [--park] [--park-at 0.1] [--baseline FILE] [--ls key=value]... [--tune knob=value]... [--field] [--night] [--wet] [--json PATH]");
  const bad = run("monza", "--park", "--park-at", "1.5");
  assert.equal(bad.status !== 0 && bad.stderr.includes("--park-at must be a lap fraction from 0 to 1"), true);
});

test("the committed baseline was built by --collect from a cited run", () => {
  const file = path.join(ROOT, "tests/data", "pass-census-park.json");
  assert.ok(fs.existsSync(file), "tests/data/pass-census-park.json is committed (#4783 row 1); deleting it is a red, not a skip");
  const b = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(typeof b.source.run === "string" && b.source.run.length > 0 && typeof b.source.sha === "string" && b.source.sha.length >= 7, true);
  for (const [key, cell] of Object.entries(b.cells)) assert.deepEqual(compareParkBaseline(b, key, cell), { status: "ok", diffs: [] });
});

// #15811: the real step of 2026-12-30 (monza chase mobile, 121,799 to 124,325 triangles) and train #15775's marker shape.
const TRAIN_BODY = 'Goal\n<!-- merge-train {"base":"da55","cars":[{"pr":15670,"head":"a221","ref":"claude/census-field-draws-15630"},{"pr":15699,"head":"e581","ref":"x::error::y"}]} -->';
const CHASE = "monza|chase|mobile|webgpu|at0.1", HELMET = "monza|helmet|mobile|webgpu|at0.1";
const mainPass = (tris) => ({ passes: { "output 640x360": { calls: [30, 30], tris: [tris, tris] } }, memory: { renderTargets: 14 } });

test("the cars come from the train marker, as numbers and plain branch names only", () => {
  assert.deepEqual(trainCars(TRAIN_BODY), [{ pr: 15670, ref: "claude/census-field-draws-15630" }, { pr: 15699, ref: "" }]);
  assert.deepEqual([trainCars(""), trainCars(undefined), trainCars("<!-- merge-train {bad} -->"), trainCars('<!-- merge-train {"cars":[{"pr":"1; rm"},null]} -->')], [[], [], [], []]);
});

test("a changed count names the cell, the old and new numbers and the cars, and says when a step can be older", () => {
  const baseline = { source: { run: "48661651956", sha: "e8680699a9a2" }, cells: { [CHASE]: mainPass(121799), [HELMET]: mainPass(113440) } };
  const r = parkReport(baseline, [{ key: CHASE, cell: mainPass(124325) }], { body: TRAIN_BODY, headRef: "train/20261230T1702-15700-on15775" });
  assert.equal(r.title, "Frame counts changed in 1 of 1 measured cells");
  assert.deepEqual(r.lines, [
    `${CHASE}: output 640x360 triangles 121,799 -> 124,325 (+2,526)`,
    "Cars on this train: #15670 (claude/census-field-draws-15630), #15699.",
    "Stacked on train #15775: its cars are in this tree too.",
    "Old numbers: tests/data/pass-census-park.json, collected at e8680699a9 (run 48661651956). If the train before this one shows the same new number, the step is older than these cars.",
    `Not measured: ${HELMET}.`,
  ]);
  assert.deepEqual(r.markdown.split("\n").filter((l) => l.startsWith("| monza")), ["| monza chase mobile webgpu at0.1 | output 640x360 triangles | 121,799 | 124,325 | +2,526 |"]);
  const same = parkReport(baseline, [{ key: CHASE, cell: mainPass(121799) }, { key: HELMET, cell: mainPass(113440) }]);
  assert.deepEqual([same.title, same.changed, same.incomplete, same.lines.length], ["No frame count changed in 2 measured cells", false, false, 1]);
  const gone = parkReport(baseline, [{ key: CHASE, cell: { passes: {}, memory: { renderTargets: 15 } } }]);
  assert.deepEqual(gone.lines.slice(0, 3), [`${CHASE}: output 640x360 triangles 121,799 -> none`, `${CHASE}: output 640x360 draw calls 30 -> none`, `${CHASE}: memory renderTargets 14 -> 15 (+1)`]);
});

test("--report prints one warning command, writes the job summary and exits 0, with no results at all too", () => {
  const dir = mkTmpDir("census-report-"), summary = path.join(dir, "summary.md"), base = path.join(dir, "base.json"), res = path.join(dir, "res");
  fs.mkdirSync(res);
  fs.writeFileSync(base, JSON.stringify({ source: {}, cells: { [CHASE]: mainPass(121799) } }));
  fs.writeFileSync(path.join(res, "park.json"), JSON.stringify({ summary: { park: { key: CHASE, cell: mainPass(124325) } } }));
  const run = (from) => nodeRun("tools/gfx/pass-census-lib.mjs", ["--report", from, "--baseline", base],
    { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary, GITHUB_HEAD_REF: "train/x", PR_BODY: TRAIN_BODY });
  const r = run(res), warn = r.stdout.split("\n").filter((l) => l.startsWith("::"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(warn.length, 1);
  assert.ok(warn[0].startsWith("::warning title=Frame counts changed in 1 of 1 measured cells::" + CHASE) && warn[0].includes("%0ACars on this train: #15670"), warn[0]);
  assert.ok(fs.readFileSync(summary, "utf8").includes("124,325"));
  const none = run(path.join(dir, "absent"));
  assert.equal(none.status, 0, none.stderr);
  assert.deepEqual(none.stdout.split("\n").filter((l) => l.startsWith("Not measured")), [`Not measured: ${CHASE}.`]);
});

// #5535: Monaco's park held 158,237 output triangles after #5511 moved T2's boards out of view (158,177 measured).
// A drop is a diff like a rise, and a diff is reported as its own failure naming the park's provenance, the measured
// count and the regeneration command, so a stale park cannot pass for noise in a continue-on-error job.
test("a park that drifted, up or down, is reported as a stale park or regression with the measured number", () => {
  const key = "monaco|chase|desktop|webgpu|at0.1", mem = { renderTargets: 14 };
  const park = { source: { run: "42979924558", sha: "d2bb399ce726e28e5716775fbbffb957449e4d9a" },
    cells: { [key]: { passes: { "output 640x360": { calls: [29, 29], tris: [158237, 158237] } }, memory: mem } } };
  const measured = { passes: { "output 640x360": { calls: [29, 29], tris: [158177, 158177] } }, memory: mem };
  const cmp = compareParkBaseline(park, key, measured);
  assert.deepEqual(cmp, { status: "diff", diffs: ['pass "output 640x360" tris [158177,158177] != baseline [158237,158237]'] });
  assert.equal(staleParkNotice(park, key, cmp, { run: "43103297534", sha: "7e490eb7" }),
    "STALE PARK OR REGRESSION monaco|chase|desktop|webgpu|at0.1: this tree draws differently from the park collected at "
    + 'd2bb399ce7 (run 42979924558): pass "output 640x360" tris [158177,158177] != baseline [158237,158237]. A regression: '
    + "fix the change. An intended change (or one already merged on the tip): regenerate, never hand-edit: download this "
    + "run's perf-census-webgpu artifact to DIR, then node tools/gfx/pass-census-lib.mjs --collect DIR --run 43103297534 "
    + "--sha 7e490eb7 > tests/data/pass-census-park.json");
  const up = { passes: { "output 640x360": { calls: [29, 29], tris: [158300, 158300] } }, memory: mem };
  assert.equal(compareParkBaseline(park, key, up).status, "diff", "a rise is a diff too");
  assert.equal(staleParkNotice(park, key, compareParkBaseline(park, key, park.cells[key])), "", "a matching park has no notice");
  assert.equal(PARK_ADAPTER, "perf-census-webgpu.yml on ubuntu-latest; adapterInfo vendor google, architecture swiftshader (software WebGPU)");
});

// #15630: the cell with the grid in view. Family totals measured on Monza by day, phone tier, on this tool (2026-12-30),
// the same on three's WebGL2 and WebGPU backends: [family, draws, instances, triangles].
const MONZA_DAY = [["bodies", 18, 22, 209774], ["decals", 17, 17, 3326], ["wheels", 45, 160, 131328], ["flaps", 12, 22, 10728],
  ["lights", 5, 5, 40], ["rings", 2, 64, 2304], ["blobs", 1, 22, 44], ["world", 41, 3615, 209865]];
const fieldRows = (render, key = "output 640x360", list = MONZA_DAY) => list.map(([family, calls, inst, tris]) => ({ key, render, family, calls, inst, tris }));

test("the field cell draws at least 15 cars, splits the main pass by family and ignores the bloom targets", () => {
  const bloom = [{ key: "output 320x180", render: 3, family: "world", calls: 1, tris: 1, inst: 1 }];
  const cell = fieldCell(mainPassRows([...fieldRows(1), ...bloom, ...fieldRows(4)]));
  assert.equal(FIELD_MIN_CARS, 15);
  assert.deepEqual([cell.renders, cell.cars, cell.calls, cell.tris], [2, [22, 22], [141, 141], [567409, 567409]]);
  assert.deepEqual(Object.keys(cell.families), MONZA_DAY.map((r) => r[0]));
  assert.deepEqual(cell.families.wheels, { calls: [45, 45], tris: [131328, 131328], inst: [160, 160] });
  assert.deepEqual(fieldFails(cell, { skipBatches: false }), []);
  assert.equal(formatField(cell, "t").split("\n").at(-1), "cars drawn 22 over 2 renders");
});

test("a field cell under 15 cars, with batches skipped, or with nothing recorded is not a measurement", () => {
  const few = fieldCell(fieldRows(1, "output 640x360", [["bodies", 14, 14, 9], ["world", 1, 1, 1]]));
  assert.deepEqual(fieldFails(few, { skipBatches: true }), ["14 cars drawn, wanted at least 15", "skipBatches is true, wanted false (apex26.tlxForceBatches=1)"]);
  assert.deepEqual(fieldFails(fieldCell([]), { skipBatches: false }), ["no main-pass render was recorded"]);
  const flicker = fieldCell([...fieldRows(1), ...fieldRows(2, "output 640x360", [["world", 41, 41, 9]])]);
  assert.deepEqual(flicker.cars, [0, 22], "a render without cars pulls the minimum down");
  assert.equal(fieldFails(flicker, { skipBatches: false }).length, 1);
});

test("installCarFamilies tags a geometry by the car function that drew it, and a run over the same buffers inherits it", () => {
  const mesh = () => ({ geo: { attributes: { position: {} } } });
  const drawn = [], ring = mesh(), body = mesh(), wheel = mesh(), decal = mesh(), road = mesh();
  const saved = { window: globalThis.window, CarMesh: globalThis.CarMesh, TyreModel: globalThis.TyreModel };
  globalThis.window = { GLX: { draw: (m) => drawn.push(m), drawDecal: (m) => drawn.push(m) } };
  globalThis.CarMesh = { getBrakeRing: () => ring, getSpinDisc: () => null, getCompoundRing: () => null };
  globalThis.TyreModel = { AI_CLASS: {} };
  try {
    assert.equal(installCarFamilies(), true);
    const gfx = window.GLX;
    const drawPlayerWheels = () => { gfx.draw(wheel); gfx.draw(ring); };
    const drawCarDecals = () => { gfx.drawDecal(decal); };
    const drawWorldMeshes = () => { gfx.draw(road); };
    const render = () => { drawWorldMeshes(); gfx.draw(body); drawPlayerWheels(); drawCarDecals(); };
    render();
    assert.equal(drawn.length, 5, "every wrapped draw still reaches the backend");
    const of = (m, extra) => window.__carFamily({ geometry: { attributes: { ...m.geo.attributes, ...extra } }, count: 88 });
    assert.deepEqual([of(body), of(wheel), of(ring), of(decal), of(road), of(mesh())].map((f) => f.family), ["bodies", "wheels", "rings", "decals", "world", "world"]);
    assert.deepEqual(of(wheel, { iM0: {} }), { family: "wheels", inst: 88 });
    const quad = { geometry: { attributes: { position: {} } }, isInstancedMesh: true, count: 22, material: { customProgramCacheKey: () => "tlx-fx-blob" } };
    assert.deepEqual(window.__carFamily(quad), { family: "blobs", inst: 22 });
  } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete globalThis[k]; else globalThis[k] = saved[k]; } }
});
