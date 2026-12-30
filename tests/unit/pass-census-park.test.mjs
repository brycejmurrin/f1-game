/* pass-census-park.test.mjs — the parked cell of pass-census and its exact baseline compare (#4783 row 1).
 *
 * Run: node --test tests/unit/pass-census-park.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parkKey, parkPasses, baselineCell, uboFlat, compareParkBaseline, collectBaseline, staleParkNotice, PARK_ADAPTER, PARK_MEMORY_KEYS } from "../../tools/gfx/pass-census-lib.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { trainCars, parkReport } from "../../tools/gfx/pass-census-lib.mjs";

// Rows as the page records them: [pass key, draw calls, triangles] per top-level render().
const ROWS = [["output 640x360", 60, 143067], ["rt 256x256", 1, 15496], ["output 640x360", 60, 143067], ["output 230x66", 23, 29595], ["output 640x360", 61, 143100]];
const MEM = { geometries: 193, textures: 45, renderTargets: 14, uniformBuffers: 352, uniformBuffersSize: 95264 };

test("the cell key names circuit, camera, tier, backend and the parked lap fraction", () => {
  assert.deepEqual([
    parkKey({ track: "monaco", camera: "chase", mobile: false, backend: "webgpu", at: 0.1 }),
    parkKey({ track: "monza", camera: null, mobile: true, backend: "webgl2-stubbed", at: 0.5 }),
    parkKey({ track: "spa", camera: "helmet", mobile: false, backend: "webgpu" }),
  ], ["monaco|chase|desktop|webgpu|at0.1", "monza|default|mobile|webgl2-stubbed|at0.5", "spa|helmet|desktop|webgpu|at0.1"]);
});

test("a cell keeps each pass's [min, max] per render and drops the cadence; memory keeps only the boot-stable counter", () => {
  const passes = parkPasses(ROWS);
  assert.deepEqual(passes, {
    "output 640x360": { renders: 3, calls: [60, 61], tris: [143067, 143100] },
    "rt 256x256": { renders: 1, calls: [1, 1], tris: [15496, 15496] },
    "output 230x66": { renders: 1, calls: [23, 23], tris: [29595, 29595] },
  });
  assert.deepEqual(baselineCell(passes, MEM), {
    passes: { "output 230x66": { calls: [23, 23], tris: [29595, 29595] }, "output 640x360": { calls: [60, 61], tris: [143067, 143100] }, "rt 256x256": { calls: [1, 1], tris: [15496, 15496] } },
    memory: { renderTargets: 14 },
  });
  assert.deepEqual([...PARK_MEMORY_KEYS], ["renderTargets"]);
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
  assert.equal(help.stdout.split("\n")[0], "usage: node tools/gfx/pass-census.mjs [track=monaco] [--frames 120] [--warm 60] [--real-link] [--mobile] [--by-object] [--camera MODE] [--park] [--park-at 0.1] [--baseline FILE] [--ls key=value]... [--tune knob=value]... [--json PATH]");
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
