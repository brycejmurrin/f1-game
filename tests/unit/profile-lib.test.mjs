/* profile-lib.test.mjs — tools/perf/lib.mjs: median/spread aggregation and the
 * "a delta inside the spread is noise" rule. Run: node --test tests/unit/profile-lib.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import * as espree from "espree";
import { aggregate, diff, verdict, formatDiff, formatTable, median, intervalStats } from "../../tools/perf/lib.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { quantile, median as statsMedian } from "../../tools/lib/stats.mjs";

const run = (p50, p95 = p50 * 2) => ({ spans: { physics: { p50, p95, p99: p95, max: p95, n: 100 } } });

test("median and aggregate: median across repeats, spread = max-min", () => {
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([1, 2, 3, 4]), 2.5);
  const a = aggregate([run(1.0), run(1.2), run(1.1)]).physics;
  assert.equal(a.p50, 1.1); assert.equal(a.spread50, 0.2); assert.equal(a.runs, 3); assert.equal(a.n, 300);
});

test("a delta inside the spread is noise, outside it is a WIN / REGRESS", () => {
  const base = aggregate([run(1.0), run(1.2), run(1.1)]);   // spread 0.2
  const same = aggregate([run(1.15), run(1.0), run(1.1)]);
  assert.equal(diff(base, same)[0].verdict, "noise");
  const faster = aggregate([run(0.5), run(0.55), run(0.52)]);
  assert.equal(diff(base, faster)[0].verdict, "WIN");
  const slower = aggregate([run(2.0), run(2.1), run(2.05)]);
  assert.equal(diff(base, slower)[0].verdict, "REGRESS");
});

test("a hundredth-ms aggregate tied with the spread is noise in both directions", () => {
  const a = aggregate([run(1), run(1), run(1.1)]);
  const b = aggregate([run(1.1), run(1.1), run(1.1)]);
  for (const [row] of [diff(a, b), diff(b, a)]) {
    assert.deepEqual([row.verdict, row.verdict95], ["noise", "noise"]);
  }
  // A saved measurement just outside the spread still counts, even below display precision.
  assert.equal(verdict(a.physics, { ...b.physics, p50: 1.101 }), "REGRESS");
});

test("fewer than 3 repeats prove nothing; raf is info; a span on one side only is n/a", () => {
  const one = aggregate([run(1), run(1.1)]), other = aggregate([run(0.1), run(0.1)]);
  assert.equal(diff(one, other)[0].verdict, "unproven");
  const raf = (x) => aggregate([1, 2, 3].map(() => ({ spans: { raf: { p50: x, p95: x, p99: x, max: x, n: 9 } } })));
  assert.equal(diff(raf(10), raf(1))[0].verdict, "info");
  assert.equal(verdict(null, one.physics), "n/a");
  const d = diff({}, one); assert.equal(d[0].dp50, null); assert.equal(d[0].verdict, "n/a");
});

test("unknown saved frame statistics cannot manufacture an improvement", () => {
  const base = { frame: { runs: 3, n: 300, p50: 10, p95: 16, spread50: 0, spread95: 0 } };
  const head = { frame: { ...base.frame, p50: null, spread50: null } };
  const [row] = diff(base, head);
  assert.deepEqual([row.dp50, row.pct50, row.verdict], [null, null, "unproven"]);
  assert.deepEqual([row.dp95, row.verdict95], [0, "noise"]);
  assert.equal(verdict(base.frame, { ...base.frame, p50: 5, spread50: null }), "unproven");
  assert.equal(verdict(base.frame, { ...base.frame, runs: undefined }), "unproven");
  assert.equal(verdict(base.frame, { ...base.frame, p50: 0 }), "WIN");
});

test("a verdict needs a whole-number sample count of at least one per repeat on both sides", () => {
  const slow = { runs: 3, n: 3, p50: 10, p95: 16, spread50: 0, spread95: 0 }, fast = { ...slow, p50: 5, p95: 8 };
  const verdicts = (b, h) => { const [r] = diff({ frame: b }, { frame: h }); return [r.verdict, r.verdict95]; };
  assert.deepEqual(verdicts(slow, fast), ["WIN", "WIN"]);
  for (const n of [0, undefined, null, 2, 3.5, NaN, "300"]) {
    assert.deepEqual(verdicts(slow, { ...fast, n }), ["unproven", "unproven"], `head n=${n}`);
    assert.deepEqual(verdicts({ ...slow, n }, fast), ["unproven", "unproven"], `base n=${n}`);
  }
});

test("tables render and sort by p50", () => {
  const agg = aggregate([{ spans: { a: { p50: 1, p95: 2, p99: 2, max: 3, n: 5 }, b: { p50: 4, p95: 5, p99: 5, max: 6, n: 5 } } }]);
  assert.match(formatTable(agg).split("\n")[1], /^b /);
  assert.match(formatDiff(diff(agg, agg), "x", "y"), /A\/B  base=x  head=y/);
  const steady = (p50, p95) => aggregate(Array.from({ length: 3 }, () => run(p50, p95)));
  const [, header, row] = formatDiff(diff(steady(2, 10), steady(1, 20)), "x", "y").split("\n");
  assert.equal(header.split(/\s{2,}/).at(-1), "verdict (p50 / p95)");
  assert.equal(row.split(/\s{2,}/).at(-1), "WIN / REGRESS");
});

test("rAF counts retain hitches hidden by percentiles and use strict cutoffs", () => {
  const stats = intervalStats([...Array(100).fill(16), 33, 33.01, 50, 50.01, 100, 100.001]);
  assert.equal(stats.p99, 100);
  assert.deepEqual([stats.n, stats.n33, stats.n50, stats.n100], [106, 5, 3, 1]);
});

test("intervalStats", () => {
  assert.equal(intervalStats([]), null);
  assert.equal(intervalStats([10, 20, 30, 40]).p50, 20);
});

import { summariseCpu } from "../../tools/perf/query.mjs";
test("summariseCpu: self vs total, fn filter", () => {
  const cf = (functionName, url = "game.js") => ({ functionName, url, lineNumber: 0 });
  const profile = { nodes: [{ id: 1, callFrame: cf("root"), children: [2] }, { id: 2, callFrame: cf("update"), children: [3] }, { id: 3, callFrame: cf("collide") }], samples: [2, 3, 3, 3] };
  const s = summariseCpu(profile);
  const upd = s.bySelf.find((r) => r.fn === "update"), col = s.bySelf.find((r) => r.fn === "collide");
  assert.equal(upd.selfPct, 25); assert.equal(upd.totalPct, 100); assert.equal(col.selfPct, 75);
  assert.equal(summariseCpu(profile, { fn: "^coll" }).bySelf.length, 1);
});

test("summariseCpu ranks self and inclusive samples before rounding percentages", () => {
  const nodes = [
    { id: 1, callFrame: { functionName: "root" }, children: [2, 3] },
    { id: 2, callFrame: { functionName: "first" } },
    { id: 3, callFrame: { functionName: "second" }, children: [4] },
    { id: 4, callFrame: { functionName: "child" } },
  ];
  const samples = [...Array(29_999).fill(2), ...Array(30_001).fill(3)];
  const top = () => summariseCpu({ nodes, samples }, { fn: "^(first|second)$", top: 1 });
  const direct = top();
  assert.deepEqual([direct.bySelf[0].fn, direct.byTotal[0].fn], ["second", "second"]);
  assert.equal(direct.bySelf[0].selfPct, 50);
  samples.fill(4, -4); // Second now has 29,997 self samples but still 30,001 inclusive.
  const nested = top();
  assert.deepEqual([nested.bySelf[0].fn, nested.byTotal[0].fn], ["first", "second"]);
  assert.equal(nested.byTotal[0].totalPct, 50);
});

test("incomparable: arms with different capture modes never read as noise/WIN/REGRESS", async () => {
  const { supportsCaptureKey } = await import("../../tools/perf/lib.mjs");
  assert.equal(supportsCaptureKey(["x", 'sessionStorage.getItem("apex26.wgxCapture")']), true);
  assert.equal(supportsCaptureKey(["x", ""]), false);
  const base = aggregate([run(1300), run(1200), run(1400)]), head = aggregate([run(54), run(50), run(60)]);
  assert.equal(diff(base, head)[0].verdict, "WIN");
  const r = diff(base, head, { incomparable: true })[0];
  assert.equal(r.verdict, "incomparable"); assert.equal(r.verdict95, "incomparable");
});


import { profileScenario, profileScenarioSignature, profileComparability } from "../../tools/perf/lib.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scenario = () => profileScenario({ track: "monaco", frames: 40,
  viewport: { width: 320, height: 180, deviceScaleFactor: 1 }, capture: "disabled",
  environment: { backend: "three", api: "webgl2", device: "ANGLE SwiftShader", browser: "Chromium 140" } });

test("saved profiles require complete matching workload, capture and observed renderer", () => {
  const base = { scenario: scenario() }, head = { scenario: scenario() };
  assert.equal(profileComparability(base, head).comparable, true);
  assert.equal(profileScenarioSignature(base.scenario), profileScenarioSignature({ ...head.scenario, environment: { ...head.scenario.environment } }));
  for (const [key, value] of [["track", "monza"], ["frames", 600], ["capture", "enabled"], ["warmupFrames", 10], ["workload", "different-v2"], ["version", 2]]) {
    assert.equal(profileComparability(base, { scenario: { ...scenario(), [key]: value } }).comparable, false, key);
  }
  for (const key of ["backend", "api", "device", "browser"]) {
    const changed = scenario(); changed.environment[key] += " changed";
    assert.equal(profileComparability(base, { scenario: changed }).comparable, false, key);
    delete changed.environment[key];
    assert.equal(profileScenarioSignature(changed), null, key + " unknown");
  }
  for (const key of ["width", "height", "deviceScaleFactor"]) {
    const changed = scenario(); changed.viewport[key] *= 2;
    assert.equal(profileComparability(base, { scenario: changed }).comparable, false, key);
  }
  assert.equal(profileComparability({ track: "monaco", frames: 40 }, head).comparable, false, "legacy reports cannot establish capture/renderer");
  assert.equal(profileScenarioSignature({ ...scenario(), frames: NaN }), null);
});

// Evaluate the actual browser callbacks without importing the CLI (which starts
// Chromium). AST extraction avoids a duplicate implementation or a new API.
function profileCallbacks(apex) {
  const source = readFileSync(new URL("../../tools/perf/profile.mjs", import.meta.url), "utf8");
  const ast = espree.parse(source, { ecmaVersion: "latest", sourceType: "module", range: true });
  const declarations = ["prepareRace", "measureSteps", "stepSpans"].map(name => {
    const node = ast.body.find(n => n.type === "FunctionDeclaration" && n.id.name === name);
    assert.ok(node, name); return source.slice(...node.range);
  });
  const ctx = vm.createContext({ window: { __apex: apex }, track: "monza", WAIT_MS: 30000, performance, quantile });
  vm.runInContext(declarations.join("\n"), ctx, { filename: absSrc("tools/perf/profile.mjs") });
  return ctx;
}

test("profile race setup seeds before creation, awaits readiness and rejects an unbuilt world", async () => {
  const events = []; let built = false, state = "menu", actual = "bahrain";
  const apex = {
    seed: n => events.push(["seed", n]),
    race: t => { events.push(["race", t]); return { track: t, then(resolve) {
      events.push(["settled"]); built = true; state = "count"; actual = t; resolve({ track: t });
    } }; },
    info: () => ({ track: actual, state, n: built ? 100 : 0, total: built ? 1000 : 0 }),
    fieldState: () => built ? [{ id: 0, lap: 0, frac: 0 }, { id: 1, lap: 0, frac: 0.1 }] : [],
  };
  const ctx = profileCallbacks(apex);
  const page = { evaluate: (fn, arg) => fn(arg), waitForFunction: (fn, arg) => {
    events.push(["ready"]); assert.equal(fn(arg), true, "must observe the actual built world and grid");
  } };
  await ctx.prepareRace(page);
  assert.deepEqual(events, [["seed", 42], ["race", "monza"], ["settled"], ["ready"]]);
  apex.race = t => ({ track: t }); // old refs may return a plain descriptor
  await ctx.prepareRace(page);
  actual = "bahrain";
  await assert.rejects(ctx.prepareRace(page), /actual built world/);
  actual = "monza"; state = "menu";
  await assert.rejects(ctx.prepareRace(page), /actual built world/);
  state = "count"; built = false;
  await assert.rejects(ctx.prepareRace(page), /actual built world/);
  apex.race = () => Promise.resolve(false);
  await assert.rejects(ctx.prepareRace(page), /race setup rejected/);
  apex.race = () => Promise.reject(new Error("entry failed"));
  await assert.rejects(ctx.prepareRace(page), /entry failed/);
});

test("profile fixed-step samples require real motion, count the final partial batch and restore input/rendering", () => {
  const steps = [], cleanup = []; let prog = 0, moves = true, reset = true;
  const ctx = profileCallbacks({
    go: () => "race", reset: () => reset && {}, info: () => ({ state: "race" }),
    headless: v => cleanup.push(["headless", v]), clearInput: () => cleanup.push(["clear"]), setInput() {},
    step: (dt, n) => { assert.equal(dt, 1 / 60); steps.push(n); if (moves) prog += n; },
    fieldState: () => [{ id: 0, lap: 0, frac: prog / 1000 }, { id: 1, lap: 0, frac: (prog + 10) / 1000 }],
  });
  const result = ctx.measureSteps({ n: 101, w: 3 });
  assert.equal(steps.reduce((a, b) => a + b, 0), 104, "three warm steps plus exactly 101 measured steps");
  assert.equal(steps.at(-1), 1); assert.equal(result.per.length, 11); assert.equal(result.cars, 2);
  assert.deepEqual(cleanup, [["headless", true], ["clear"], ["headless", false]]);
  moves = false; cleanup.length = 0;
  assert.throws(() => ctx.measureSteps({ n: 100, w: 0 }), /did not advance/);
  assert.deepEqual(cleanup, [["headless", true], ["clear"], ["headless", false]]);
  reset = false;
  assert.throws(() => ctx.measureSteps({ n: 100, w: 0 }), /reset failed/);
  reset = true; prog = NaN;
  assert.throws(() => ctx.measureSteps({ n: 100, w: 0 }), /invalid field/);
});

test("step-mode percentiles use the shared nearest rank (spans mode's intervalStats agrees)", () => {
  const ctx = profileCallbacks({});
  const spike = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
  const step = ctx.stepSpans(spike).step;
  assert.equal(step.p50, 5, "floor(n*p) would give 6"); assert.equal(step.p95, 100); assert.equal(step.max, 100); assert.equal(step.n, 10);
  assert.equal(step.p50, intervalStats(spike).p50);
});

test("garage-census p90 of a short spike series is not its max; the median fields take the median", () => {
  const source = readFileSync(new URL("../../tools/perf/garage-census.mjs", import.meta.url), "utf8");
  const ast = espree.parse(source, { ecmaVersion: "latest", sourceType: "module", range: true });
  const decls = ["pct", "med"].map(name => {
    const node = ast.body.find(n => n.type === "FunctionDeclaration" && n.id.name === name);
    assert.ok(node, name); return source.slice(...node.range);
  });
  const ctx = vm.createContext({ quantile, median: statsMedian });
  vm.runInContext(decls.join("\n"), ctx, { filename: absSrc("tools/perf/garage-census.mjs") });
  const spike = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
  assert.equal(ctx.pct(spike, 0.9), 9, "floor(p*n) made the one spike the p90");
  assert.equal(ctx.med(spike), 5.5); assert.equal(ctx.pct([], 0.9), null); assert.equal(ctx.med([]), null);
});

test("query CLI never awards a win to incompatible or unknown saved profiles; matching captures retain noise rule", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const parent = join(root, "artifacts/profiles"); mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "compare-unit-"));
  const baseline = { scenario: scenario(), head: aggregate([run(10), run(10), run(10)]) };
  const candidate = { scenario: scenario(), head: aggregate([run(1), run(1), run(1)]) };
  const query = (a, b) => {
    writeFileSync(join(dir, "base.json"), JSON.stringify(a)); writeFileSync(join(dir, "head.json"), JSON.stringify(b));
    const p = spawnSync(process.execPath, [join(root, "tools/perf/query.mjs"), join(dir, "base.json"), join(dir, "head.json"), "--json"], { encoding: "utf8", timeout: 5000 });
    assert.equal(p.status, 0, p.stderr);
    return { rows: JSON.parse(p.stdout), warning: p.stderr };
  };
  try {
    assert.equal(query(baseline, candidate).rows[0].verdict, "WIN");
    const incompatible = { ...candidate, scenario: { ...scenario(), track: "monza", frames: 600 } };
    let r = query(baseline, incompatible);
    assert.equal(r.rows[0].verdict, "incomparable"); assert.equal(r.rows[0].verdict95, "incomparable");
    assert.match(r.warning, /incompatible/); assert.equal(r.rows[0].pct50, -90, "observations stay available without a win");
    r = query({ track: "monaco", frames: 40, head: baseline.head }, { track: "monza", frames: 600, head: candidate.head });
    assert.equal(r.rows[0].verdict, "incomparable"); assert.match(r.warning, /unknown scenario/);
    const slower = { ...candidate, head: aggregate([run(20), run(20), run(20)]) };
    assert.equal(query(baseline, slower).rows[0].verdict, "REGRESS");
    assert.equal(query(baseline, { ...slower, scenario: null }).rows[0].verdict, "incomparable");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test("CPU summaries preserve full source and column identity, including pipe characters", () => {
  const cf = (url, columnNumber = 0) => ({ functionName: "up|date", url, scriptId: "7", lineNumber: 10, columnNumber });
  const profile = { nodes: [
    { id: 1, callFrame: { functionName: "root", url: "", lineNumber: -1 }, children: [2, 3, 4] },
    { id: 2, callFrame: cf("http://localhost/js/circuits/monza.js") },
    { id: 3, callFrame: cf("http://localhost/js/circuits/scenery/monza.js") },
    { id: 4, callFrame: cf("http://localhost/js/circuits/scenery/monza.js", 20) },
  ], samples: [2, 3, 3, 4] };
  const rows = summariseCpu(profile, { fn: "up\\|date" }).bySelf;
  assert.equal(rows.length, 3);
  assert.equal(rows.find(r => r.loc.endsWith("/circuits/monza.js:11:1")).selfPct, 25);
  assert.equal(rows.find(r => r.loc.endsWith("/scenery/monza.js:11:1")).selfPct, 50);
  assert.equal(rows.find(r => r.loc.endsWith("/scenery/monza.js:11:21")).selfPct, 25);
  assert.equal(summariseCpu(profile, { file: "scenery" }).bySelf.length, 2);
  assert.equal(summariseCpu({ nodes: [] }).samples, 0, "empty profile has no observed samples");
});

test("query keeps the script ID of same-location functions through ranking and display (#14642)", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const parent = join(root, "scratch"); mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "profile-script-id-"));
  const file = join(dir, "cpu.cpuprofile");
  const frame = (scriptId) => ({ functionName: "tick", url: "eval.js", lineNumber: 0, columnNumber: 0, scriptId });
  const query = (...args) => {
    const p = nodeRun("tools/perf/query.mjs", [file, ...args]);
    assert.equal(p.status, 0, p.stderr);
    return p.stdout;
  };
  const save = (a, b) => writeFileSync(file, JSON.stringify({
    nodes: [{ id: 1, callFrame: frame(a), children: [2] }, { id: 2, callFrame: frame(b) }], samples: [1, 2, 2, 2],
  }));
  const textRows = () => query().trimEnd().split("\n").slice(2).map((line) => line.trim().replace(/\s+/g, " "));
  try {
    save("7", "8");
    const { bySelf, byTotal } = JSON.parse(query("--json", "--top=1", "--file=eval.js:1:1$"));
    assert.deepEqual(bySelf, [{ fn: "tick", loc: "eval.js:1:1", scriptId: "8", selfPct: 75, totalPct: 75 }]);
    assert.deepEqual(byTotal, [{ fn: "tick", loc: "eval.js:1:1", scriptId: "7", selfPct: 25, totalPct: 100 }]);
    assert.deepEqual(textRows(), ["75 75 tick eval.js:1:1 [script 8]", "25 100 tick eval.js:1:1 [script 7]"]);
    save(undefined, undefined);
    assert.deepEqual(JSON.parse(query("--json")).bySelf, [{ fn: "tick", loc: "eval.js:1:1", selfPct: 100, totalPct: 100 }]);
    assert.deepEqual(textRows(), ["100 100 tick eval.js:1:1"], "a profile without IDs prints no suffix");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("CPU summaries reject cyclic and ambiguous saved trees instead of hanging or misattributing samples", () => {
  const node = (id, children = []) => ({ id, callFrame: { functionName: "update", url: "game.js", lineNumber: 0 }, children });
  for (const nodes of [
    [node(1, [1])], [node(1, [2]), node(2, [1])],
    [node(1), node(2, [3]), node(3, [2])], // unreachable cycle also invalid
    [node(1, [3]), node(2, [3]), node(3)],
    [node(1, [99])], [node(1), node(1)],
  ]) assert.throws(() => summariseCpu({ nodes, samples: [1] }), /invalid CPU profile/);
  assert.throws(() => summariseCpu({ nodes: [node(1)], samples: [99] }), /unknown sample/);
  const deep = Array.from({ length: 10000 }, (_, i) => node(i, i < 9999 ? [i + 1] : []));
  assert.equal(summariseCpu({ nodes: deep, samples: [9999] }).bySelf[0].totalPct, 100, "iterative validation handles deep stacks");
});

test("query CLI handles shared flag spellings and rejects invalid limits, cyclic artifacts and symlink escapes", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const parent = join(root, "scratch"); mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "profile-query-unit-"));
  const file = join(dir, "cpu.cpuprofile");
  const cf = functionName => ({ functionName, url: "http://localhost/js/game.js", lineNumber: 0 });
  writeFileSync(file, JSON.stringify({ nodes: [{ id: 1, callFrame: cf("root"), children: [2] }, { id: 2, callFrame: cf("update") }], samples: [2] }));
  const query = (...args) => spawnSync(process.execPath, [join(root, "tools/perf/query.mjs"), ...args], { encoding: "utf8", timeout: 3000 });
  try {
    for (const args of [["--top=1"], ["--top", "1"]]) {
      const r = query(file, "--json", ...args);
      assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).bySelf.length, 1);
    }
    const filtered = query(file, "--json", "--fn=^update$", "--file=js/game");
    assert.equal(filtered.status, 0, filtered.stderr); assert.equal(JSON.parse(filtered.stdout).bySelf[0].fn, "update");
    for (const args of [["--top"], ["--top=0"], ["--top=-1"], ["--top=1.5"], ["--top=101"], ["--top=Infinity"], ["--fn"], ["--file"]]) {
      const r = query(file, ...args); assert.equal(r.status, 1, args.join(" ")); assert.match(r.stderr, /must be|requires/); assert.equal(r.stdout, "");
    }
    const link = join(dir, "outside.json"); symlinkSync(join(root, "package.json"), link);
    const escaped = query(link, "--json"); assert.equal(escaped.status, 1); assert.match(escaped.stderr, /must be under/); assert.equal(escaped.stdout, "");
    writeFileSync(file, JSON.stringify({ nodes: [{ id: 1, callFrame: cf("root"), children: [1] }], samples: [1] }));
    const cycle = query(file, "--json"); assert.equal(cycle.status, 1, cycle.error?.message); assert.match(cycle.stderr, /cycle/); assert.equal(cycle.stdout, "");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Copies the production entrypoint and policy, with real inert child processes.
// Any browser/server acquisition is recorded and refused before it can start.
function profileCliFixture() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const scratch = join(root, "scratch"); mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, "profile-cli-unit-"));
  const cli = join(dir, "tools/perf/profile.mjs"), marker = join(dir, "acquisitions.jsonl");
  for (const sub of ["tools/perf", "tools/lib", "tools/shot", "tools/gfx"]) mkdirSync(join(dir, sub), { recursive: true });
  for (const file of ["tools/perf/profile.mjs", "tools/perf/lib.mjs", "tools/lib/cli-args.mjs", "tools/lib/stats.mjs"])
    writeFileSync(join(dir, file), readFileSync(join(root, file), "utf8"));
  writeFileSync(join(dir, "tools/lib/harness.mjs"), `
    import { appendFileSync } from "node:fs";
    const refuse = kind => { appendFileSync(process.env.PROFILE_MARKER, JSON.stringify({ kind }) + "\\n"); throw new Error("forbidden " + kind); };
    export function launchChromium() { refuse("browser"); }
    export function startStaticServer() { refuse("server"); }
    export async function shutdown() {}
  `);
  const child = `
    import { appendFileSync } from "node:fs";
    appendFileSync(process.env.PROFILE_MARKER, JSON.stringify({ kind: "child", argv: process.argv.slice(2) }) + "\\n");
    console.error("inert profiler diagnostic");
    if (process.argv[2] === "signal") process.kill(process.pid, "SIGTERM");
    else process.exit(process.argv[2] === "7" ? 7 : 0);
  `;
  for (const file of ["tools/shot/profile-gameloop.mjs", "tools/gfx/frame-hitch.mjs"])
    writeFileSync(join(dir, file), child);
  return {
    dir,
    invoke(args, env = {}) {
      rmSync(marker, { force: true });
      const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir,
        env: { ...cleanEnv(), PROFILE_MARKER: marker, ...env }, encoding: "utf8", timeout: 3000 });
      let acquisitions = [];
      try { acquisitions = readFileSync(marker, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); }
      catch (e) { if (e.code !== "ENOENT") throw e; }
      return { ...r, acquisitions };
    },
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("profile child modes preserve numeric exits and reject signal or spawn failure", () => {
  const f = profileCliFixture();
  try {
    for (const mode of ["cpu", "hitch"]) {
      const script = mode === "cpu" ? "tools/shot/profile-gameloop.mjs" : "tools/gfx/frame-hitch.mjs";
      for (const code of [0, 7]) {
        const r = f.invoke([String(code), "--mode", mode]);
        assert.deepEqual({ status: r.status, stderr: r.stderr },
          { status: code, stderr: "inert profiler diagnostic\n" }, `${mode} preserves the complete numeric-exit outcome`);
      }
      const signalled = f.invoke(["signal", "--mode", mode]);
      assert.deepEqual({ status: signalled.status, stderr: signalled.stderr },
        { status: 1, stderr: `inert profiler diagnostic\nprofile child ${script} terminated by SIGTERM\n` },
        `${mode} reports the complete signalled-child outcome`);
      const missing = f.invoke(["0", "--mode", mode], { PATH: f.dir });
      assert.deepEqual({ status: missing.status, stderr: missing.stderr, acquisitions: missing.acquisitions },
        { status: 1, stderr: `profile child ${script} failed: spawnSync node ENOENT\n`, acquisitions: [] },
        `${mode} reports the complete failed-spawn outcome`);
    }
  } finally { f.close(); }
});

test("profile CLI validates every mode's explicit controls before acquisition, in both valued spellings", () => {
  const f = profileCliFixture();
  const controls = { frames: "90", steps: "100", warm: "0", repeat: "3", base: "HEAD", json: null, capture: null, "cpu-throttle": "2" };
  const supported = {
    spans: ["frames", "repeat", "base", "json", "capture"], cpu: [], hitch: ["frames", "capture"],
    trace: ["frames", "capture"], step: ["steps", "warm", "repeat", "base", "json", "capture", "cpu-throttle"],
  };
  try {
    for (const [mode, allowed] of Object.entries(supported)) {
      const plain = f.invoke(["--mode", mode]);
      assert.equal(plain.status, ["cpu", "hitch"].includes(mode) ? 0 : 1);
      assert.deepEqual(plain.acquisitions, ["cpu", "hitch"].includes(mode)
        ? [{ kind: "child", argv: mode === "cpu" ? ["vegas"] : ["vegas", "--seconds", "10"] }] : [{ kind: "server" }]);
      for (const [name, value] of Object.entries(controls)) {
        const spellings = value == null ? [[`--${name}`]] : [[`--${name}`, value], [`--${name}=${value}`]];
        for (const flags of spellings) {
          const r = f.invoke(["monza", "--mode", mode, ...flags]);
          if (!allowed.includes(name)) {
            assert.deepEqual({ status: r.status, stderr: r.stderr, acquisitions: r.acquisitions },
              { status: 2, stderr: `profile: --mode ${mode} does not support --${name}\n`, acquisitions: [] });
          } else if (mode === "hitch") {
            assert.deepEqual({ status: r.status, acquisitions: r.acquisitions }, { status: 0,
              acquisitions: [{ kind: "child", argv: ["monza", "--seconds", name === "frames" ? "15" : "10", ...(name === "capture" ? ["--capture"] : [])] }] });
          } else {
            assert.equal(r.status, 1, "valid browser modes reach the forbidden-server boundary");
            assert.deepEqual(r.acquisitions, [{ kind: "server" }]);
            if (mode === "step" && name === "warm")
              assert.equal(r.stderr.split("\n")[0], "profile step: monza, warm 0 + 3000 steps x 1 repeat", "warm zero is preserved");
          }
        }
      }
      for (const name of ["json", "capture", "help"]) for (const value of ["true", "false"]) {
        const r = f.invoke(["monza", "--mode", mode, `--${name}=${value}`]);
        const message = name !== "help" && !allowed.includes(name) ? `--mode ${mode} does not support --${name}`
          : `--${name} takes no assigned value; use the bare switch`;
        assert.deepEqual({ status: r.status, stderr: r.stderr, acquisitions: r.acquisitions },
          { status: 2, stderr: `profile: ${message}\n`, acquisitions: [] });
      }
    }
    const capture = f.invoke(["monza", "--mode=hitch", "--frames=600", "--capture"]);
    assert.deepEqual(capture.acquisitions, [{ kind: "child", argv: ["monza", "--seconds", "100", "--capture"] }]);
    assert.equal(capture.status, 0);
    for (const help of ["--help", "-h"]) {
      const r = f.invoke(["--mode", "cpu", "--repeat", "3", "--capture=false", help]);
      assert.equal(r.status, 0, "bare help remains an early successful exit");
      assert.deepEqual(r.acquisitions, []);
    }
  } finally { f.close(); }
});

test("CPU time CLI separates same-line methods and counts recursive time once", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const dir = mkTmpDir("cpu-time-");
  const file = join(dir, "cpu.cpuprofile");
  const node = (id, columnNumber, children = []) => ({
    id, children, callFrame: { functionName: "clone", url: "bundle.js", lineNumber: 5, columnNumber },
  });
  const run = (nodes, timeDeltas = [2000, 7000]) => {
    writeFileSync(file, JSON.stringify({ nodes, samples: [1, 3], timeDeltas }));
    return spawnSync(process.execPath, [join(root, "tools/perf/cpuprofile-summary.mjs"), file],
      { encoding: "utf8", env: cleanEnv(), timeout: 3000 });
  };
  try {
    const r = run([node(1, 0, [2]), node(2, 0, [3]), node(3, 20)]);
    assert.equal(r.status, 0, r.stderr);
    const rows = r.stdout.split("\n").map(s => s.trim()).filter(s => s.endsWith("bundle.js") || s.includes("ms  clone"));
    assert.deepEqual(rows, [
      "9 ms  bundle.js",
      "7 ms  clone bundle.js:6:21", "2 ms  clone bundle.js:6:1",
      "9 ms  clone bundle.js:6:1", "7 ms  clone bundle.js:6:21",
    ]);
    const a = node(1, 0, [3]), b = node(3, 0);
    a.callFrame.scriptId = "21"; b.callFrame.scriptId = "22";
    const duplicate = run([a, b]);
    assert.equal(duplicate.status, 0, duplicate.stderr);
    assert.deepEqual(duplicate.stdout.match(/script \d+/g), ["script 22", "script 21", "script 21", "script 22"]);
    for (const weights of [[2000], [2000, null], [2000, "7000"]]) {
      const invalid = run([a, b], weights);
      assert.equal(invalid.status, 1);
      assert.equal(invalid.stdout, "");
    }
    const bad = run([node(1, 0, [3]), node(3, 20, [1])]);
    assert.equal(bad.status, 1, bad.stderr);
    assert.equal(bad.error, undefined);
    assert.equal(bad.stdout, "");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
