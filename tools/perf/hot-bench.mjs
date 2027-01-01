#!/usr/bin/env node
// @doc VM microbench of step, physState and nodeAt: 6x hang ceiling vs a checked-in per-call baseline.
// tools/perf/hot-bench.mjs — the hot-function microbench behind tests/unit/perf-hot-bench.test.mjs.
//
// The renderer is stubbed (tools/lib/game-vm.cjs), so these times are the
// simulation, not a GPU. Wall-clock on a shared runner moves; a 15% baseline
// would flake. The gate is therefore a hang ceiling: the fastest window's
// ms/call at most GENEROUS_RATIO times the checked-in baseline, and the slowest
// of three windows at most SPREAD_RATIO times the fastest (a stall mid-bench,
// not a slow box). Every window is at least MIN_WINDOW_MS long so that one
// scheduler preemption cannot pass for a stall. APEX_PERF_HOT_STRICT=1 (or APEX_PERF_STRICT=1) tightens the
// ceiling to STRICT_RATIO. Rewrite the baseline only when the hot path
// changed on purpose:
//
//   node tools/perf/hot-bench.mjs
//   node tools/perf/hot-bench.mjs --update
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/hot-bench.mjs") ? process.argv.slice(2) : [], "Usage: node tools/perf/hot-bench.mjs [options]\nVM microbench of step, physState and nodeAt: 6x hang ceiling vs a checked-in per-call baseline.\n--help prints this and exits 0.");
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../lib/game-vm.cjs");

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BASELINE_PATH = path.join(HERE, "baselines", "hot-bench.json");

export const TRACK = "monza";
export const WINDOWS = 3;
export const WARM_STEPS = 80;
export const SPREAD_RATIO = 4;
export const GENEROUS_RATIO = 6;
export const STRICT_RATIO = 1.75;
// Each window must be long against the box's own off-CPU gaps: a window shorter than a scheduler slice measures
// whether a preemption landed in it, not a stall in the function (#2394: physState at 200 iters was a ~1.8 ms
// window, and one 8-25 ms gap made it 5-6x its sibling on a loaded box, 6/30 runs red at 8 busy neighbours).
// MIN_WINDOW_MS is the floor on baseline msPerCall x iters; the per-call baseline and both ratios are unchanged.
export const MIN_WINDOW_MS = 20;
export const BENCHES = {
  step: { iters: 80 },
  physState: { iters: 2800 },
  nodeAt: { iters: 20000 },
};

// #16441: the 6x clock stays. Extra work is a lookup count, not a tighter ratio.
// Measured on this tip: monza, default VM seed 1, headless, warm 80, 80 race steps, 22 cars.
// Totals were identical across three runs: sample 3840, curvature 5224, nodeAt 0.
export const LOOKUP_WARM = 80;
export const LOOKUP_STEPS = 80;
export const LOOKUP_TOTALS = Object.freeze({ sample: 3840, curvature: 5224, nodeAt: 0 });

export const STRICT = process.env.APEX_PERF_HOT_STRICT === "1"
  || process.env.APEX_PERF_STRICT === "1";

export function windowMs(fn, iters) {
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) fn(i);
  return performance.now() - t0;
}

/** Three window totals → median ms/call and the max/min spread. */
export function summariseWindows(samples, iters) {
  if (!samples.length || !(iters > 0)) {
    return { samples, medianMs: null, msPerCall: null, minMs: null, maxMs: null, ratio: Infinity };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const minMs = sorted[0];
  const maxMs = sorted[sorted.length - 1];
  const mid = sorted.length >> 1;
  const medianMs = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    // Keep verdict inputs at full precision. One microsecond is half the nodeAt baseline.
    samples: [...samples],
    medianMs,
    msPerCall: medianMs / iters,
    minMs,
    maxMs,
    ratio: minMs > 0 ? maxMs / minMs : Infinity,
    iters,
  };
}

/**
 * @param {{ msPerCall: number, ratio: number }} row
 * @param {{ msPerCall: number }|null} baseline
 */
export function judgeHot(row, baseline, { strict = STRICT, spreadRatio = SPREAD_RATIO, generousRatio = GENEROUS_RATIO, strictRatio = STRICT_RATIO } = {}) {
  const base = baseline && Number.isFinite(baseline.msPerCall) ? baseline.msPerCall : null;
  const factor = strict ? strictRatio : generousRatio;
  const cap = base != null ? base * factor : null;
  // The cap judges the FASTEST window: a hang slows every window, a noisy neighbour only some (Pages #4559: median
  // 0.069 vs cap 0.066 with windows 13.871/12.058/24.743 ms; #4225 saw the same physState bench red twice).
  const best = row.minMs > 0 && row.iters > 0 ? row.minMs / row.iters : row.msPerCall;
  const overCap = cap != null && best > cap;
  const overSpread = !(row.ratio <= spreadRatio);
  const pass = base != null && cap != null && row.msPerCall > 0 && !overCap && !overSpread;
  return { pass, cap, factor, overCap, overSpread, base, strict };
}

function benchFn(g, name) {
  if (name === "step") return () => { g.apex.step(1 / 60, 1); };
  if (name === "physState") return () => { g.apex.physState(); };
  if (name === "nodeAt") return (i) => { g.apex.nodeAt((i % 1000) / 1000); };
  throw new Error("unknown bench " + name);
}

function wrapCount(obj, key, counts, bucket, live) {
  const orig = obj[key];
  obj[key] = function (...args) {
    if (live.on) counts[bucket]++;
    return orig.apply(this, args);
  };
}

/** Count Tracks.sample, Tracks.curvature and __apex.nodeAt over a fixed seed race window.
 *  `extraSamplePerCar` adds one sample lookup per car per measured step, which must fail judgeLookups. */
export async function measureLookups({ extraSamplePerCar = false } = {}) {
  const counts = { sample: 0, curvature: 0, nodeAt: 0 };
  const live = { on: false };
  const g = await createGame({
    track: TRACK,
    onEval(rel, ctx) {
      if (/\/track\/tracks\.js$/.test(rel) && ctx.Tracks) {
        wrapCount(ctx.Tracks, "sample", counts, "sample", live);
        wrapCount(ctx.Tracks, "curvature", counts, "curvature", live);
      }
    },
  });
  try {
    g.apex.headless(true);
    g.apex.setInput({ throttle: true, steer: 0.04 });
    wrapCount(g.apex, "nodeAt", counts, "nodeAt", live);
    g.step(LOOKUP_WARM);
    live.on = true;
    const cars = g.G.cars.length;
    const track = g.G.track;
    for (let i = 0; i < LOOKUP_STEPS; i++) {
      g.apex.step(1 / 60, 1);
      if (extraSamplePerCar && g.sandbox.Tracks && track) {
        for (let c = 0; c < cars; c++) g.sandbox.Tracks.sample(track, 0, { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 });
      }
    }
    return { track: TRACK, warm: LOOKUP_WARM, steps: LOOKUP_STEPS, cars, seed: 1, totals: { ...counts } };
  } finally {
    g.close();
  }
}

export function judgeLookups(measured, expect = LOOKUP_TOTALS) {
  const totals = measured && measured.totals ? measured.totals : {};
  const bad = [];
  for (const k of ["sample", "curvature", "nodeAt"]) {
    if (totals[k] !== expect[k]) bad.push(`${k} ${totals[k]} != ${expect[k]}`);
  }
  return { ok: bad.length === 0, bad, totals, expect };
}

/** One monza boot, a warm throttle run, then WINDOWS of each hot function. */
export async function measureHot() {
  const g = await createGame({ track: TRACK });
  try {
    g.apex.headless(true);
    g.apex.setInput({ throttle: true, steer: 0.04 });
    g.step(WARM_STEPS);
    const benches = {};
    for (const [name, spec] of Object.entries(BENCHES)) {
      const fn = benchFn(g, name);
      windowMs(fn, spec.iters);
      const samples = [];
      for (let w = 0; w < WINDOWS; w++) samples.push(windowMs(fn, spec.iters));
      benches[name] = summariseWindows(samples, spec.iters);
    }
    return { track: TRACK, windows: WINDOWS, warmSteps: WARM_STEPS, benches };
  } finally {
    g.close();
  }
}

export function loadBaseline() {
  if (!existsSync(BASELINE_PATH)) return null;
  return JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
}

export function baselineFromMeasure(measured) {
  const benches = {};
  for (const [name, spec] of Object.entries(BENCHES)) {
    const row = measured.benches[name];
    benches[name] = { iters: spec.iters, msPerCall: row.msPerCall };
  }
  return {
    track: TRACK,
    windows: WINDOWS,
    warmSteps: WARM_STEPS,
    generousRatio: GENEROUS_RATIO,
    strictRatio: STRICT_RATIO,
    spreadRatio: SPREAD_RATIO,
    benches,
    measured: new Date().toISOString(),
  };
}

export function writeBaseline(measured) {
  const doc = baselineFromMeasure(measured);
  writeFileSync(BASELINE_PATH, JSON.stringify(doc, null, 2) + "\n");
  return doc;
}

if (isMain(import.meta.url)) {
  const update = process.argv.includes("--update");
  const measured = await measureHot();
  const lines = [];
  for (const [name, row] of Object.entries(measured.benches)) {
    lines.push(`${name}  ms/call ${row.msPerCall}  windows ${row.samples.join(",")}  spread ${row.ratio}`);
  }
  console.log(lines.join("\n"));
  if (update) {
    const doc = writeBaseline(measured);
    console.log("wrote " + BASELINE_PATH);
    console.log(JSON.stringify(doc.benches));
  }
}
