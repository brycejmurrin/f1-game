#!/usr/bin/env node
// pass-census-lib.mjs — the parked-camera cell of pass-census, its key, and the exact baseline compare.
// @doc Pure helpers for pass-census --park: the exact cell, its key, the baseline compare and --collect.
// @skill renderer-debug
//
// #4783 row 1. A driven census is not exact between runs (docs/notes/PERF-CENSUS-WEBGPU-2026-11-04.md: main-pass calls
// move by 0.1 to 0.2 a frame and the shadow target fires on a different number of frames), so the gate is on a PARKED
// frame: frozen sim, camera snapped to a fixed fraction of the lap, tier and render scale pinned. A parked pass draws
// the same thing every time it runs, so what is compared is the count PER RENDER of each pass (its minimum and its
// maximum over the window), never a per-frame mean, which carries the pass's cadence. The cadence is its own count
// (#16429): how many times the pass ran in one PRESENTED frame, [min, max], which no window length changes. A pass that
// runs every second frame is [0, 1]; the same pass twice a frame, or on every frame, is a diff. Limit: every fourth
// frame is [0, 1] too, so a step between two rates below once a frame is not seen (no pass runs below every second).
//
// The compare is exact: no tolerance exists here, and adding one is Bryce's call (#4783).
//
//   node tools/gfx/pass-census-lib.mjs --collect DIR --run RUN_ID --sha SHA   # print a baseline from DIR/*.json
//   node tools/gfx/pass-census-lib.mjs --report DIR --baseline FILE           # the cells whose counts changed, and the train's cars
import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { isMain } from "../lib/is-main.mjs";

/** The memory counter a parked cell GATES on (three's renderer.info.memory through tlx.js memState().resources).
 *  Only `renderTargets`, the one that was the same in every cell of every run (16 of 16). The others are lifetime
 *  totals that are not the same on two boots of one tree, with every pass count identical: `geometries` 193 vs 194 and
 *  `uniformBuffers` 352 vs 362 (monza, SwiftShader WebGL2), and `textures` 40 vs 39 on the phone tier (monza helmet,
 *  perf-census-webgpu runs 42979924558 and 42983871455; #5451). They are printed and kept out of the exact compare. */
export const PARK_MEMORY_KEYS = Object.freeze(["renderTargets"]);
/** Printed with the cell, never compared. */
export const PARK_MEMORY_REPORTED = Object.freeze(["textures", "geometries", "uniformBuffers", "uniformBuffersSize"]);

/** One cell's identity: circuit, camera, tier, backend, where the camera is parked and a scene that is not the
 *  circuit's own. `field` is a place by itself: behind the last car of the grid, whatever lap fraction that is. */
export function parkKey({ track, camera, mobile, backend, at, field, night, wet }) {
  return [track, camera || "default", mobile ? "mobile" : "desktop", backend, field ? "field" : "at" + (at == null ? 0.1 : +at),
    ...(night ? ["night"] : []), ...(wet ? ["wet"] : [])].join("|");
}

/** rows: [passKey, drawCalls, triangles, frame] per top-level render() →
 *  { passKey: { renders, perFrame: [min, max], calls: [min, max], tris: [min, max] } }. `frame` is the presented-frame
 *  number the render belongs to; a frame the pass sat out counts as 0 in `perFrame`. */
export function parkPasses(rows) {
  const out = {}, runs = {}, frames = new Set((rows || []).map((r) => r[3]));
  for (const [key, calls, tris, frame] of rows || []) {
    const e = out[key] || (out[key] = { renders: 0, perFrame: [0, 0], calls: [calls, calls], tris: [tris, tris] });
    const n = runs[key] || (runs[key] = new Map());
    n.set(frame, (n.get(frame) || 0) + 1);
    e.renders++;
    e.calls = [Math.min(e.calls[0], calls), Math.max(e.calls[1], calls)];
    e.tris = [Math.min(e.tris[0], tris), Math.max(e.tris[1], tris)];
  }
  for (const k of Object.keys(out)) {
    const n = [...runs[k].values()];
    out[k].perFrame = [runs[k].size < frames.size ? 0 : Math.min(...n), Math.max(...n)];
  }
  return out;
}

/**
 * Page-side, self-contained: hang the "wet" drizzle still, at the same places on every boot. __apex.freeze() stops the
 * sim and not the rain, and a drop within 0.4 m of the eye is not drawn, so the cell moved by one quad on about one
 * boot in three (#16429). Reseeds the field from a fixed stream at a fall speed of 1 nm/s; 0 would draw no streak at all.
 * Returns false when no rain is armed.
 */
export function holdRain() {
  if (!Particles.rainActive()) return false;
  const LT = LightTune.LT, speed = LT.rainSpeed, random = Math.random;
  let s = 0x16429;
  try {
    LT.rainSpeed = 1e-9;   // read per drop, at the seed only
    Math.random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    Particles.rainSeed(true);
  } finally { LT.rainSpeed = speed; Math.random = random; }
  return true;
}

/** What goes in the baseline for one cell: the counts and the runs per frame, not `renders`, which depends on the window. */
export function baselineCell(passes, memory) {
  const p = {};
  for (const k of Object.keys(passes || {}).sort()) p[k] = { perFrame: passes[k].perFrame, calls: passes[k].calls, tris: passes[k].tris };
  const m = {};
  for (const k of PARK_MEMORY_KEYS) if (memory && typeof memory[k] === "number") m[k] = memory[k];
  return { passes: p, memory: m };
}

/** `rUboKB` flat once warm (#4783 row 4): three's uniform-buffer count and bytes at both ends of a parked window. */
export function uboFlat(start, end) {
  const fails = [];
  for (const k of ["uniformBuffers", "uniformBuffersSize"]) {
    const a = start && start[k], b = end && end[k];
    if (typeof a !== "number" || typeof b !== "number") fails.push(`${k} not reported (${a} -> ${b})`);
    else if (a !== b) fails.push(`${k} ${a} -> ${b} over the parked window`);
  }
  return fails;
}

/** Exact compare of one measured cell against the baseline file's content (null: no file).
 *  status: "no-baseline" (no file), "no-cell" (file without this key), "ok", "diff". */
export function compareParkBaseline(baseline, key, cell) {
  if (!baseline || !baseline.cells) return { status: "no-baseline", diffs: [] };
  const want = baseline.cells[key];
  if (!want) return { status: "no-cell", diffs: [`no baseline cell "${key}" (the file has ${Object.keys(baseline.cells).length})`] };
  const diffs = [], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of [...new Set([...Object.keys(want.passes || {}), ...Object.keys(cell.passes)])].sort()) {
    const w = (want.passes || {})[k], g = cell.passes[k];
    if (!w) diffs.push(`pass "${k}" is not in the baseline (calls ${g.calls} tris ${g.tris})`);
    else if (!g) diffs.push(`pass "${k}" did not run (baseline calls ${w.calls} tris ${w.tris})`);
    else {
      if (!same(w.perFrame, g.perFrame)) diffs.push(`pass "${k}" runs per frame ${JSON.stringify(g.perFrame)} != baseline ${JSON.stringify(w.perFrame)}`);
      if (!same(w.calls, g.calls)) diffs.push(`pass "${k}" calls ${JSON.stringify(g.calls)} != baseline ${JSON.stringify(w.calls)}`);
      if (!same(w.tris, g.tris)) diffs.push(`pass "${k}" tris ${JSON.stringify(g.tris)} != baseline ${JSON.stringify(w.tris)}`);
    }
  }
  for (const k of PARK_MEMORY_KEYS) {
    const w = (want.memory || {})[k], g = cell.memory[k];
    if (w !== g) diffs.push(`memory.${k} ${g} != baseline ${w}`);
  }
  return { status: diffs.length ? "diff" : "ok", diffs };
}

/** The adapter every committed park was measured on (perf-census-webgpu.yml, #5450): the --collect default. */
export const PARK_ADAPTER = "perf-census-webgpu.yml on ubuntu-latest; adapterInfo vendor google, architecture swiftshader (software WebGPU)";

/** #5535: a park that no longer matches the tree is either a regression or a STALE baseline (a merged change moved
 *  what the frame draws and nobody re-collected). The compare cannot tell which, so a diff is reported as its own
 *  failure that names both readings, the park's provenance, the measured numbers and the one regeneration command,
 *  never a bare "diff" line a reader takes for noise. Returns "" when the compare is ok. `run`/`sha`: this run. */
export function staleParkNotice(baseline, key, cmp, { run, sha } = {}) {
  if (!cmp || cmp.status !== "diff") return "";
  const src = (baseline && baseline.source) || {};
  const at = (src.sha ? String(src.sha).slice(0, 10) : "?") + " (run " + (src.run || "?") + ")";
  return `STALE PARK OR REGRESSION ${key}: this tree draws differently from the park collected at ${at}: `
    + cmp.diffs.join("; ") + ". A regression: fix the change. An intended change (or one already merged on the tip): "
    + "regenerate, never hand-edit: download this run's perf-census-webgpu artifact to DIR, then "
    + `node tools/gfx/pass-census-lib.mjs --collect DIR --run ${run || "<run id>"} --sha ${sha || "<sha>"} > tests/data/pass-census-park.json`;
}

/** Build a baseline from pass-census --park JSONs ({ summary: { park: { key, cell } } }). Two files with one key must agree. */
export function collectBaseline(files, source) {
  const cells = {}, conflicts = [];
  for (const { name, json } of files) {
    const park = json && json.summary && json.summary.park;
    if (!park || !park.key || !park.cell) continue;
    // Re-derived with the CURRENT key list, so a run recorded before a counter left the compare still collects.
    const cell = baselineCell(park.cell.passes, park.memoryEnd || park.cell.memory);
    if (cells[park.key] && JSON.stringify(cells[park.key]) !== JSON.stringify(cell)) conflicts.push(`${park.key} (${name})`);
    cells[park.key] = cell;
  }
  const sorted = {};
  for (const k of Object.keys(cells).sort()) sorted[k] = cells[k];
  return { baseline: { _doc: "pass-census --park exact baselines (#4783 row 1): per pass the [min, max] runs per presented frame, and the [min, max] draw calls and triangles per render, on a parked, frozen frame, and three's memory counters. Built by `node tools/gfx/pass-census-lib.mjs --collect`; never hand-edited. No tolerance: a diff is a change in what the frame draws.", source, cells: sorted }, conflicts };
}

/** The cars in a merge train's PR body (tools/ci/merge-train.mjs renderManifest): [{ pr, ref }]; [] when it has none.
 *  The body is untrusted text that ends up in a workflow command: only a number and a plain branch name come through. */
export function trainCars(body) {
  const m = /<!-- merge-train (\{[^\n]*\}) -->/.exec(String(body || ""));
  let cars = null;
  try { cars = m && JSON.parse(m[1]).cars; } catch (_) { /* malformed: no cars */ }
  return (Array.isArray(cars) ? cars : []).filter((c) => c && Number.isInteger(c.pr))
    .map((c) => ({ pr: c.pr, ref: /^[\w./-]{1,120}$/.test(c.ref) ? c.ref : "" }));
}

/** Every number that differs between the baseline and the measured parks ({ key, cell }): [{ cell, what, old, now }],
 *  null for an absent side. `unmeasured`: baseline cells no park covers (a leg that died, or the job's cap). Exact. */
export function parkChanges(baseline, parks) {
  const cells = (baseline && baseline.cells) || {}, changes = [];
  const add = (cell, what, old, now) => { if (JSON.stringify(old ?? null) !== JSON.stringify(now ?? null)) changes.push({ cell, what, old: old ?? null, now: now ?? null }); };
  for (const { key, cell } of [...parks].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    const want = cells[key] || {}, wp = want.passes || {}, gp = cell.passes || {};
    for (const k of [...new Set([...Object.keys(wp), ...Object.keys(gp)])].sort()) {
      add(key, `${k} triangles`, wp[k]?.tris, gp[k]?.tris);
      add(key, `${k} draw calls`, wp[k]?.calls, gp[k]?.calls);
      add(key, `${k} runs per frame`, wp[k]?.perFrame, gp[k]?.perFrame);
    }
    for (const k of PARK_MEMORY_KEYS) add(key, `memory ${k}`, want.memory?.[k], cell.memory?.[k]);
  }
  const seen = new Set(parks.map((p) => p.key));
  return { changes, unmeasured: Object.keys(cells).filter((k) => !seen.has(k)).sort() };
}

const count = (v) => (v == null ? "none" : [...new Set([].concat(v))].map((n) => n.toLocaleString("en-US")).join(" to "));
function step(old, now) {
  if (old == null || now == null) return "";
  const d = [].concat(now).at(-1) - [].concat(old).at(-1);
  return (d > 0 ? "+" : "") + d.toLocaleString("en-US");
}

/** The report of one census run: { title, lines (the annotation), markdown (the job summary) }. The numbers are against
 *  the committed baseline, so an old step shows on every later train until it is regenerated: the text says so, since
 *  a car named here is a suspect and not a verdict. */
export function parkReport(baseline, parks, { body, headRef } = {}) {
  const { changes, unmeasured } = parkChanges(baseline, parks), cars = trainCars(body), src = (baseline && baseline.source) || {};
  const stacked = /^train\/.*-on(\d+)$/.exec(headRef || "");
  const who = cars.length ? "Cars on this train: " + cars.map((c) => `#${c.pr}` + (c.ref ? ` (${c.ref})` : "")).join(", ") + "."
    : "No train manifest: the change is this branch's own, or already on its base.";
  const notes = [who];
  if (stacked) notes.push(`Stacked on train #${stacked[1]}: its cars are in this tree too.`);
  if (changes.length) notes.push(`Old numbers: tests/data/pass-census-park.json, collected at ${String(src.sha || "?").slice(0, 10)} (run ${src.run || "?"}). If the train before this one shows the same new number, the step is older than these cars.`);
  if (unmeasured.length) notes.push(`Not measured: ${unmeasured.join(", ")}.`);
  const cells = new Set(changes.map((c) => c.cell)).size;
  const title = changes.length ? `Frame counts changed in ${cells} of ${parks.length} measured cells` : `No frame count changed in ${parks.length} measured cells`;
  const lines = [...changes.map((c) => `${c.cell}: ${c.what} ${count(c.old)} -> ${count(c.now)}${step(c.old, c.now) && ` (${step(c.old, c.now)})`}`), ...notes];
  const table = changes.length ? ["| cell | count | old | new | step |", "|---|---|---|---|---|",
    ...changes.map((c) => `| ${[c.cell.replaceAll("|", " "), c.what, count(c.old), count(c.now), step(c.old, c.now)].join(" | ")} |`), ""] : [];
  return { title, lines, changed: changes.length > 0, incomplete: unmeasured.length > 0, markdown: [`### ${title}`, "", ...table, notes.join("\n\n"), ""].join("\n") };
}

/** A workflow command's message: GitHub ends it at a newline and decodes %XX. */
const annotation = (s) => s.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

const readJsonDir = (dir) => (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith(".json")).sort().map((name) => {
  try { return { name, json: JSON.parse(readFileSync(join(dir, name), "utf8")) }; } catch (_) { return { name, json: null }; }
});

/** --report: advisory, so a changed count is a warning and exit 0; the park step has already failed on it. */
function report(dir, baselineFile, env) {
  const parks = readJsonDir(dir).map((f) => f.json?.summary?.park).filter((p) => p && p.key && p.cell);
  const r = parkReport(JSON.parse(readFileSync(baselineFile, "utf8")), parks, { body: env.PR_BODY, headRef: env.GITHUB_HEAD_REF });
  console.log([r.title, ...r.lines].join("\n"));
  if (env.GITHUB_ACTIONS && (r.changed || r.incomplete)) console.log(`::warning title=${r.title}::${annotation(r.lines.join("\n"))}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, r.markdown + "\n");
  return 0;
}

function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; };
  if (arg("--report") && arg("--baseline")) return report(arg("--report"), arg("--baseline"), process.env);
  const dir = arg("--collect");
  if (!dir || argv.includes("--help") || argv.includes("-h")) {
    console.log("usage: node tools/gfx/pass-census-lib.mjs --collect DIR --run RUN_ID --sha SHA [--adapter TEXT]\n  prints the baseline JSON built from every pass-census --park --json file in DIR; exit 1 when two files disagree on one cell\n       node tools/gfx/pass-census-lib.mjs --report DIR --baseline FILE\n  prints every count that differs from FILE and the cars of the train in $PR_BODY; always exit 0 (advisory)");
    return dir ? 0 : 2;
  }
  const files = readJsonDir(dir);
  const { baseline, conflicts } = collectBaseline(files, { run: arg("--run"), sha: arg("--sha"), adapter: arg("--adapter") || PARK_ADAPTER });
  console.log(JSON.stringify(baseline, null, 1));
  for (const c of conflicts) console.error("pass-census-lib: two files disagree on cell " + c);
  return conflicts.length ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
