/* perf-session-budgets.test.mjs — hang ceilings vs recorded lines, no browser.
 *
 * The spec applies sessionReport() to a live software-GL session. This file
 * pins the verdict: a value between record and gate passes, over the gate
 * fails, a null gate never fails, and a missing sample is not a failure.
 * The frame hang ceilings stay above the blessed SwiftShader sample.
 *
 * Run: node --test tests/unit/perf-session-budgets.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { menuQuiet } from "../helpers/perf-session.mjs";
import { installSessionPins } from "../helpers/perf-session-pins.mjs";
import {
  BUDGETS, MIN_STEADY_FRAMES, frameWindow, heapGrowth, judge, sessionReport,
} from "../../tools/perf/session-budgets.mjs";
import { ROOT } from "../helpers/root.mjs";

test("the first frame crossing the race deadline closes the sample window", () => {
  let tick;
  const window = { requestAnimationFrame(callback) { tick = callback; } };
  installSessionPins(window);
  const bag = window.__perfSessionFrames;
  Object.assign(bag, { last: 100, until: 30_100, on: true });
  tick(85); // Callback queued before arming.
  tick(14_853);
  assert.equal(bag.on, true);
  tick(30_200);
  assert.equal(bag.on, false);
  tick(30_216); // A delayed collector must not record another frame.
  assert.deepEqual(Array.from(bag.samples), [14_753, 15_347]);
});

test("frame hang ceilings sit above the blessed SwiftShader sample", () => {
  const blessed = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/perf-frametime-baseline.json"), "utf8"));
  assert.ok(BUDGETS.worstFrameMs.gate > blessed.metrics.max,
    `worst gate ${BUDGETS.worstFrameMs.gate} must exceed blessed max ${blessed.metrics.max}`);
  assert.ok(BUDGETS.steadyP50Ms.gate > blessed.metrics.p50,
    `steady gate ${BUDGETS.steadyP50Ms.gate} must exceed blessed p50 ${blessed.metrics.p50}`);
  assert.equal(BUDGETS.worstOverSteady.gate, null, "worst/steady is a record, not a software-GL gate");
  assert.ok(BUDGETS.garageFirstDrawMs.record < BUDGETS.garageFirstDrawMs.gate);
  assert.ok(BUDGETS.heapGrowthMB.record < BUDGETS.heapGrowthMB.gate);
});

test("judge: between record and gate passes, over the gate fails, strict uses the record", () => {
  const budget = { gate: 100, record: 20 };
  const mid = judge("x", 50, budget, false);
  assert.equal(mid.pass, true);
  assert.equal(mid.gated, true);
  assert.equal(mid.overRecord, true);
  const over = judge("x", 101, budget, false);
  assert.equal(over.pass, false);
  assert.match(over.detail, /gate 100/);
  const strict = judge("x", 50, budget, true);
  assert.equal(strict.pass, false);
  assert.match(strict.detail, /strict 20/);
  const missing = judge("x", null, budget, false);
  assert.equal(missing.pass, true);
  assert.equal(missing.gated, false);
});

test("a null gate records the ratio and does not fail", () => {
  const row = judge("worstOverSteady", 12, BUDGETS.worstOverSteady, false);
  assert.equal(row.pass, true);
  assert.equal(row.gated, false);
  assert.equal(row.overRecord, true);
  const under = judge("worstOverSteady", 2, BUDGETS.worstOverSteady, false);
  assert.equal(under.overRecord, false);
});

test("frameWindow drops the entry and withholds a thin steady sample", () => {
  const thin = frameWindow([100, 200, 300, 400]);
  assert.equal(thin.frames, 4);
  assert.equal(thin.worst, 400);
  assert.equal(thin.steadyP50, null);
  assert.ok(thin.steadyFrames < MIN_STEADY_FRAMES);
  const samples = [];
  for (let i = 0; i < 10; i++) samples.push(5000);
  for (let i = 0; i < 10; i++) samples.push(40);
  const wide = frameWindow(samples);
  assert.equal(wide.worst, 5000);
  assert.equal(wide.steadyP50, 40);
  assert.ok(wide.worstOverSteady > 8);
});

test("session budgets count even a deadline-crossing stall of two minutes", () => {
  const report = sessionReport({ frames: [0, NaN, -1, Infinity, 16, 120_000] }, { strict: false });
  assert.equal(report.frames.frames, 2);
  assert.equal(report.frames.worst, 120_000);
  assert.equal(report.pass, false);
});

test("session budgets compare frame deltas and ratios before rounding", () => {
  for (const [name, frames, strict] of [
    ["worstFrameMs", [25_000.001], false],
    ["steadyP50Ms", Array(8).fill(34.001), true],
    ["worstOverSteady", [80.01, 10, 10, 10, 10, 10, 10], true],
  ]) {
    const report = sessionReport({ frames }, { strict });
    const row = report.rows.find((r) => r.name === name);
    assert.equal(row.pass, false, row.detail);
    assert.ok(row.value > row.cap, row.detail);
  }
  assert.equal(sessionReport({ frames: [80, 10, 10, 10, 10, 10, 10] }, { strict: true }).pass, true);
});

test("heapGrowth is signed, and a missing side is unavailable", () => {
  const grew = heapGrowth(80, 95.5);
  assert.equal(grew.ok, true);
  assert.equal(grew.growthMB, 15.5);
  const shrunk = heapGrowth(90, 70);
  assert.equal(shrunk.growthMB, -20);
  assert.equal(heapGrowth(null, 10).ok, false);
  assert.equal(judge("heapGrowthMB", shrunk.growthMB, BUDGETS.heapGrowthMB, false).pass, true);
  assert.equal(judge("heapGrowthMB", 201, BUDGETS.heapGrowthMB, false).pass, false);
});

test("sessionReport gates the hang ceilings and records an unquiet heap", () => {
  const quiet = sessionReport({
    garageFirstDrawMs: 1200,
    raceGridMs: 40_000,
    frames: [100, 120, 110, 4000, 130, 140, 125, 135, 128, 132],
    heapBeforeMB: 70,
    heapAfterMB: 88,
    heapGate: true,
  }, { strict: false });
  assert.equal(quiet.pass, true, quiet.rows.map((r) => r.detail).join(" | "));
  assert.equal(quiet.heap.growthMB, 18);

  const hung = sessionReport({
    garageFirstDrawMs: 1200,
    raceGridMs: 40_000,
    frames: [100, 120, 110, 30_000, 130, 140, 125, 135, 128, 132],
    heapBeforeMB: 70,
    heapAfterMB: 88,
    heapGate: true,
  }, { strict: false });
  assert.equal(hung.pass, false);
  assert.ok(hung.rows.find((r) => r.name === "worstFrameMs" && r.pass === false));

  const noisyHeap = sessionReport({
    garageFirstDrawMs: 100,
    raceGridMs: 1000,
    frames: [80, 80, 80, 80, 80, 80, 80, 80, 80, 80],
    heapBeforeMB: 10,
    heapAfterMB: 500,
    heapGate: false,
  }, { strict: false });
  assert.equal(noisyHeap.pass, true, "an unquiet menu records heap and does not fail");
  assert.equal(noisyHeap.heap.growthMB, 490);
  assert.equal(noisyHeap.rows.find((r) => r.name === "heapGrowthMB").gated, false);
});

// #10405 M3: the header quoted a stale sample (p50 5783 / max 16366 / six frames) after the baseline was re-blessed.
test("the session-budgets header quotes the blessed frametime sample the file holds", () => {
  const blessed = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/perf-frametime-baseline.json"), "utf8"));
  const src = fs.readFileSync(path.join(ROOT, "tools/perf/session-budgets.mjs"), "utf8");
  const m = /blessed\s*\n?\/\/\s*software-GL sample in tests\/data\/perf-frametime-baseline\.json is p50 ([\d.]+) ms\s*\n\/\/\s*and max ([\d.]+) ms, (\d+) frames/.exec(src);
  assert.ok(m, "the header names the blessed sample as p50 <n> ms and max <n> ms, <n> frames");
  assert.deepEqual([+m[1], +m[2], +m[3]], [blessed.metrics.p50, blessed.metrics.max, blessed.metrics.frames],
    "re-bless the baseline, then refresh the header figures in tools/perf/session-budgets.mjs");
});

// #10405 M3: the gates are hang ceilings BY DESIGN and no CI lane runs the phone-class record lines strictly:
// software GL cannot meet a phone line, so a strict lane would be red on every run. This pins that choice;
// a lane that wants strict session budgets needs a real GPU and a change here that names it.
test("no CI lane runs the session budgets strict (APEX_PERF_SESSION_STRICT / APEX_PERF_STRICT unset in every workflow)", () => {
  const dir = path.join(ROOT, ".github", "workflows");
  const hits = [];
  for (const f of fs.readdirSync(dir).filter((x) => /\.ya?ml$/.test(x))) {
    fs.readFileSync(path.join(dir, f), "utf8").split("\n").forEach((line, i) => {
      const code = line.replace(/(^|\s)#.*$/, "");
      if (/\bAPEX_PERF_(?:SESSION_)?STRICT\b/.test(code)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, [], "the session gates are hang ceilings by design (tools/perf/session-budgets.mjs header)");
  const groups = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "groups.json"), "utf8")).groups;
  assert.ok((groups["test:perf-session"].files || []).includes("tests/specs/perf-session-budgets.spec.js"),
    "the spec still runs on its group, at the hang ceilings");
});

test("each menu heap reading waits for its own uninterrupted quiet period", async () => {
  let now = 0;
  const window = { __apex: {
    menuPrep: () => ({ building: now === 32_500 }),
    garagePrebuild: () => ({ running: false }),
  } };
  const inPage = (fn) => runInNewContext(`(${fn})`, { window, performance: { now: () => now } });
  const page = {
    evaluate: (fn) => inPage(fn)(),
    async waitForFunction(fn, ms, { polling, timeout }) {
      const poll = inPage(fn);
      for (const end = now + timeout; now < end; now += polling) if (poll(ms)) return;
      throw new Error("timed out");
    },
  };
  assert.equal((await menuQuiet(page)).quiet, true);
  assert.equal(now, 2000);
  now += 30_000;
  assert.equal((await menuQuiet(page)).quiet, true);
  assert.equal(now, 34_750, "two seconds from the first idle poll after the build");
});
