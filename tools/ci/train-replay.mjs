#!/usr/bin/env node
// train-replay.mjs — measure the merge train over a window of closed trains, and replay that window under the
// train-size.mjs policies (risk-budget packing, deeper stacking, eject and continue) for #13308.
// @doc Merge-train replay: fetch closed trains + cars, the Step 0 table, simulated merges/h and time-to-land per policy.
// @skill dispatcher
//
//   node tools/ci/train-replay.mjs fetch --since <iso> --save <file>   # train PRs closed since, their manifests and
//                                                                      # results, each car's files, size, land events, merge
//   node tools/ci/train-replay.mjs stats --from <file> [--json]         # the Step 0 table: cars per train, per-car red rate
//                                                                      # by path class, red→next-train gap, queue depth
//   node tools/ci/train-replay.mjs replay --from <file> [--json]        # the policies over the same arrivals
//
// Read-only: GitHub REST GETs and the saved file (`--save`, under artifacts/). Never edits or runs a train.
// Exit: 0 printed, 1 unreadable input or a failed fetch, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { makeFlags } from "../lib/cli-args.mjs";
import { ghExecAsync } from "../lib/gh-cli.mjs";
import { REPO } from "./github-api.mjs";
import { trainManifest, trainResult, TRAIN_PREFIX, TRAIN_BASE } from "./merge-train.mjs";
import { PATH_CLASSES, carClass, carRisk, fitStats, packTrain, DEFAULT_BUDGET } from "./train-size.mjs";

// ---- fetch ------------------------------------------------------------------------------------------------

/** A closed train PR (REST shape) → the replay's train row, or null when it is not a train with a manifest. Pure. */
export function trainRow(p) {
  if (!String(p?.head?.ref || "").startsWith(TRAIN_PREFIX) || !p.closed_at) return null;
  const m = trainManifest(p.body);
  if (!m) return null;
  const r = trainResult(p.body);
  const outcome = p.merged_at ? "merged" : r?.outcome || "closed";
  return {
    pr: p.number, created: p.created_at, closed: p.closed_at, outcome,
    cars: m.cars.map(({ pr, head }) => ({ pr, head })),
    ...(m.rebased ? { rebased: true } : {}), ...(m.onto ? { onto: m.onto } : {}),
    ...(r?.cause ? { cause: r.cause } : {}), ...(r?.tipRed ? { tipRed: true } : {}),
    ...(r?.probe ? { probed: r.probe.cars.map((c) => c.pr) } : {}),
  };
}

/** One REST GET through `gh api`, async, so the per-car reads run side by side (one sync read is ~1.3 s here). */
export async function ghGet(pathQs) {
  let out;
  try { ({ stdout: out } = await ghExecAsync(["api", `repos/${REPO}/${pathQs}`], { maxBuffer: 64 << 20 })); }
  catch (err) { return { error: String(err?.stderr || err?.message || err).trim().split("\n")[0] }; }
  try { return { json: JSON.parse(out) }; } catch { return { error: "bad JSON" }; }
}
/** Run `fn` over `items`, `width` at a time, in order of results. */
export async function pool(items, width, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all([...Array(Math.min(width, items.length))].map(async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

/** Live fetch: trains closed since `since`, then per car its files, size, merge and `land` label events. `get` is
 *  async (ghGet), the cars `width` at a time. */
export async function fetchWindow(since, { get = ghGet, log = () => {}, width = 8 } = {}) {
  const trains = [];
  for (let page = 1; page <= 40; page++) {
    const r = await get(`pulls?state=closed&sort=created&direction=desc&per_page=100&page=${page}`);
    if (r.error) throw new Error(`pulls page ${page}: ${r.error}`);
    const list = r.json || [];
    for (const p of list) { const t = p.created_at >= since ? trainRow(p) : null; if (t) trains.push(t); }
    log(`pulls page ${page}: ${trains.length} trains`);
    if (list.length < 100 || list[list.length - 1].created_at < since) break;
  }
  const cars = {};
  const ids = [...new Set(trains.flatMap((t) => t.cars.map((c) => c.pr)))];
  let done = 0;
  await pool(ids, width, async (n) => {
    const [pr, ev] = await Promise.all([get(`pulls/${n}`), get(`issues/${n}/events?per_page=100`)]);
    if (pr.error) throw new Error(`pull #${n}: ${pr.error}`);
    const files = [];
    for (let page = 1; page <= 3; page++) {
      const f = await get(`pulls/${n}/files?per_page=100&page=${page}`);
      if (f.error) throw new Error(`files of #${n}: ${f.error}`);
      files.push(...(f.json || []).map((x) => x.filename));
      if ((f.json || []).length < 100) break;
    }
    if (ev.error) throw new Error(`events of #${n}: ${ev.error}`);
    const lands = (ev.json || []).filter((e) => e.event === "labeled" && e.label?.name === "land").map((e) => e.created_at);
    cars[n] = { pr: n, lines: (pr.json.additions || 0) + (pr.json.deletions || 0), files, lands,
      merged: pr.json.merged_at || null, mergedHead: pr.json.merged_at ? String(pr.json.head?.sha || "").toLowerCase() : null };
    if (++done % 100 === 0) log(`cars ${done}/${ids.length}`);
  });
  return { since, fetched: new Date().toISOString(), trains, cars };
}

// ---- stats (Step 0) ---------------------------------------------------------------------------------------

const carRedTrain = (t) => t.outcome === "red" && !t.cause && !t.tipRed;
/** Nearest-rank percentile. Pure. */
export const pct = (xs, p) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : 0; };
const mins = (a, b) => (Date.parse(b) - Date.parse(a)) / 60_000;

/** Which car heads were culprits: a car head that rode a car-red train and never merged at that head (it pushed a fix
 *  or never landed). A head that rode a red train and later merged unchanged was an innocent. Pure. */
export function culpritHeads(data) {
  const out = new Set();
  for (const t of data.trains) {
    if (!carRedTrain(t)) continue;
    for (const c of t.cars) { const car = data.cars[c.pr]; if (!car || car.mergedHead !== c.head) out.add(`${c.pr}@${c.head}`); }
  }
  return out;
}

/** The Step 0 table. Pure. */
export function windowStats(data) {
  const trains = [...data.trains].sort((a, b) => a.created.localeCompare(b.created));
  const by = (o) => trains.filter((t) => t.outcome === o);
  const size = (ts) => ts.map((t) => t.cars.length);
  const culprits = culpritHeads(data);
  // Per-car-head red rate by class: of every distinct head that boarded, how many were culprits.
  const heads = new Map();
  for (const t of trains) for (const c of t.cars) heads.set(`${c.pr}@${c.head}`, c.pr);
  const cls = {};
  for (const [key, pr] of heads) {
    const k = carClass(data.cars[pr]?.files || []);
    cls[k] ||= { heads: 0, red: 0, lines: [] };
    cls[k].heads++; cls[k].lines.push(data.cars[pr]?.lines || 0);
    if (culprits.has(key)) cls[k].red++;
  }
  const gaps = [];
  for (const [i, t] of trains.entries()) {
    if (!carRedTrain(t)) continue;
    const next = trains.slice(i + 1).find((u) => u.created >= t.closed);
    if (next) gaps.push(mins(t.closed, next.created));
  }
  const cycle = by("merged").map((t) => mins(t.created, t.closed));
  // Queue depth: cars between their last `land` before boarding and their merge (or the window end), hourly.
  const spans = Object.values(data.cars).map((c) => {
    const first = trains.find((t) => t.cars.some((x) => x.pr === c.pr));
    const land = (c.lands || []).filter((x) => !first || x <= first.created).sort().pop() || first?.created;
    return land ? [Date.parse(land), Date.parse(c.merged || data.fetched)] : null;
  }).filter(Boolean);
  const depth = [];
  const t0 = Date.parse(data.since), t1 = Date.parse(data.fetched);
  for (let t = t0; t <= t1; t += 3600_000) depth.push(spans.filter(([a, b]) => a <= t && t < b).length);
  const merged = by("merged");
  return {
    window: { since: data.since, until: data.fetched, hours: Math.round((t1 - t0) / 3600_000) },
    trains: { total: trains.length, merged: merged.length, red: by("red").length, carRed: trains.filter(carRedTrain).length, stale: by("stale").length, closed: by("closed").length },
    carsPerTrain: { all: spread(size(trains)), merged: spread(size(merged)), red: spread(size(by("red"))) },
    mergedCars: merged.reduce((s, t) => s + t.cars.length, 0),
    classes: Object.fromEntries(PATH_CLASSES.filter((k) => cls[k]).map((k) => [k, { heads: cls[k].heads, red: cls[k].red, rate: +(cls[k].red / cls[k].heads).toFixed(3), medianLines: pct(cls[k].lines, 50) }])),
    redToNextMin: spread(gaps), cycleMin: spread(cycle), queueDepth: spread(depth),
  };
}
const spread = (xs) => ({ n: xs.length, p50: +pct(xs, 50).toFixed(1), p90: +pct(xs, 90).toFixed(1), max: +pct(xs, 100).toFixed(1), mean: xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : 0 });

export function renderStats(s) {
  const sp = (o) => `p50 ${o.p50} · p90 ${o.p90} · max ${o.max} · mean ${o.mean} (n ${o.n})`;
  return [
    `| measure | value |`, `|---|---|`,
    `| window | ${s.window.since} → ${s.window.until} (${s.window.hours} h) |`,
    `| trains | ${s.trains.total}: ${s.trains.merged} merged, ${s.trains.red} red (${s.trains.carRed} car-caused), ${s.trains.stale} stale, ${s.trains.closed} closed other |`,
    `| cars merged by trains | ${s.mergedCars} (${(s.mergedCars / s.window.hours).toFixed(2)}/h) |`,
    `| cars per train, all | ${sp(s.carsPerTrain.all)} |`, `| cars per train, merged | ${sp(s.carsPerTrain.merged)} |`, `| cars per train, red | ${sp(s.carsPerTrain.red)} |`,
    ...Object.entries(s.classes).map(([k, c]) => `| per-car red, ${k} | ${c.red}/${c.heads} heads = ${c.rate} (median ${c.medianLines} lines) |`),
    `| red close → next train open (min) | ${sp(s.redToNextMin)} |`, `| merged train open → close (min) | ${sp(s.cycleMin)} |`,
    `| queue depth, hourly (cars landed, not merged) | ${sp(s.queueDepth)} |`,
  ].join("\n");
}

// ---- replay -----------------------------------------------------------------------------------------------

/** The arrivals the replay feeds every policy: one per car head that boarded, at its last `land` before it boarded
 *  (else its first boarding), with its class, size and whether it was a culprit. Pure. */
export function arrivals(data) {
  const trains = [...data.trains].sort((a, b) => a.created.localeCompare(b.created));
  const culprits = culpritHeads(data);
  const seen = new Map();
  for (const t of trains) for (const c of t.cars) {
    const key = `${c.pr}@${c.head}`;
    if (seen.has(key)) continue;
    const car = data.cars[c.pr] || { files: [], lines: 0, lands: [] };
    const land = (car.lands || []).filter((x) => x <= t.created).sort().pop() || t.created;
    seen.set(key, { pr: c.pr, head: c.head, at: Date.parse(land), files: car.files, lines: car.lines, bad: culprits.has(key) });
  }
  return [...seen.values()].sort((a, b) => a.at - b.at || a.pr - b.pr);
}

/** One policy over the arrivals: a discrete-event queue. A train of cars C launched at t lands at t + cycle when no
 *  car in C is bad. A red: `eject` with exactly one bad car rebuilds at once without it (cycle × rerunShare);
 *  otherwise the red closes and the next train takes half the cars (the bisect), the bad cars leaving the queue once
 *  ridden alone. `depth` > 1 stacks speculative trains; a red under them restarts each one above (time lost).
 *  `pack`: "fixed" (TRAIN_BASE, the default train size) or "risk" (packTrain). Pure. */
export function simulate(cars, { pack = "fixed", max = TRAIN_BASE, depth = 1, eject = false, cycleMs, rerunShare = 1, stats, budget = DEFAULT_BUDGET, min = 2, hardMax = 20 }) {
  const queue = [], landed = [], ejected = [];
  let i = 0, now = cars.length ? cars[0].at : 0, bisect = 0;
  const admit = (t) => { while (i < cars.length && cars[i].at <= t) queue.push(cars[i++]); };
  const take = () => {
    if (!queue.length) return [];
    let n;
    if (bisect) n = bisect;
    else if (pack === "risk") n = packTrain(queue.map((c) => ({ ...c, risk: carRisk(c, stats) })), { budget, min, max: hardMax }).cars.length;
    else n = max;
    return queue.splice(0, Math.max(1, Math.min(n, queue.length)));
  };
  let guard = 0;
  while ((i < cars.length || queue.length) && guard++ < 1e6) {
    admit(now);
    if (!queue.length) { now = cars[i].at; continue; }
    // Build a stack of up to `depth` trains from the queue; each runs one cycle, in parallel, on the one under it.
    const stack = [];
    for (let d = 0; d < depth && queue.length; d++) { const t = take(); if (!t.length) break; stack.push(t); if (bisect) break; }
    const end = now + cycleMs;
    let redAt = -1;
    for (const [k, t] of stack.entries()) {
      const bad = t.filter((c) => c.bad);
      if (!bad.length) { for (const c of t) landed.push({ ...c, landed: end }); continue; }
      redAt = k;
      if (eject && bad.length === 1) {
        const rest = t.filter((c) => !c.bad);
        ejected.push(bad[0]);
        const done = end + cycleMs * rerunShare;
        for (const c of rest) landed.push({ ...c, landed: done });
        now = done;
      } else if (t.length === 1) {
        ejected.push(t[0]); now = end; bisect = 0;
      } else {
        queue.unshift(...t); bisect = Math.max(1, Math.floor(t.length / 2)); now = end;
      }
      // Every train above a red restarts: its cars go back to the queue head in order.
      queue.splice(bisect || eject ? 0 : 0, 0, ...stack.slice(k + 1).flat().filter((c) => !queue.includes(c)));
      break;
    }
    if (redAt < 0) { now = end; bisect = 0; }
  }
  const ttl = landed.map((c) => (c.landed - c.at) / 60_000);
  const span = landed.length ? (Math.max(...landed.map((c) => c.landed)) - cars[0].at) / 3600_000 : 0;
  return { landed: landed.length, ejected: ejected.length, mergesPerH: span ? +(landed.length / span).toFixed(2) : 0, ttlMin: { p50: +pct(ttl, 50).toFixed(0), p90: +pct(ttl, 90).toFixed(0), mean: ttl.length ? +(ttl.reduce((a, b) => a + b, 0) / ttl.length).toFixed(0) : 0 } };
}

/** What happened: each car head that merged, time from its arrival to its merge. Pure. */
export function actual(data, cars) {
  const ttl = [], at = [];
  for (const c of cars) { const car = data.cars[c.pr]; if (car?.merged && car.mergedHead === c.head) { ttl.push((Date.parse(car.merged) - c.at) / 60_000); at.push(Date.parse(car.merged)); } }
  const span = at.length ? (Math.max(...at) - cars[0].at) / 3600_000 : 0;
  return { landed: ttl.length, mergesPerH: span ? +(ttl.length / span).toFixed(2) : 0, ttlMin: { p50: +pct(ttl, 50).toFixed(0), p90: +pct(ttl, 90).toFixed(0), mean: ttl.length ? +(ttl.reduce((a, b) => a + b, 0) / ttl.length).toFixed(0) : 0 } };
}

/** Every policy over one window. Pure. */
export function replay(data, { rerunShare = 0.6 } = {}) {
  const cars = arrivals(data);
  const s = windowStats(data);
  const stats = fitStats(cars);
  const cycleMs = s.cycleMin.p50 * 60_000;
  const base = { cycleMs, stats };
  const policies = {
    "fixed 8 (model of now)": { pack: "fixed", max: TRAIN_BASE },
    "risk-budget packing": { pack: "risk" },
    "risk + eject": { pack: "risk", eject: true, rerunShare },
    "risk + eject + stack 2": { pack: "risk", eject: true, rerunShare, depth: 2 },
    "risk + eject + stack 3": { pack: "risk", eject: true, rerunShare, depth: 3 },
    "fixed 8 + eject + stack 2": { pack: "fixed", max: TRAIN_BASE, eject: true, rerunShare, depth: 2 },
  };
  return { cars: cars.length, bad: cars.filter((c) => c.bad).length, cycleMin: s.cycleMin.p50, rerunShare, stats,
    actual: actual(data, cars), policies: Object.fromEntries(Object.entries(policies).map(([k, o]) => [k, simulate(cars, { ...base, ...o })])) };
}

export function renderReplay(r) {
  const row = (k, v) => `| ${k} | ${v.landed} | ${v.mergesPerH} | ${v.ttlMin.p50} | ${v.ttlMin.p90} | ${v.ttlMin.mean} |`;
  return [`replay: ${r.cars} car heads (${r.bad} culprits), cycle ${r.cycleMin} min, eject re-runs ${r.rerunShare} of a cycle`,
    `| policy | landed | merges/h | time-to-land p50 (min) | p90 | mean |`, `|---|---|---|---|---|---|`,
    row("what happened", r.actual), ...Object.entries(r.policies).map(([k, v]) => row(k, v))].join("\n");
}

// ---- cli --------------------------------------------------------------------------------------------------

const USAGE = "usage: node tools/ci/train-replay.mjs fetch --since <iso> --save <file> | stats --from <file> [--json] | replay --from <file> [--json] [--rerun-share <0..1>]\n  stats json keys: { window, trains, carsPerTrain, mergedCars, classes, redToNextMin, cycleMin, queueDepth }\n  replay json keys: { cars, bad, cycleMin, rerunShare, stats, actual, policies }";
export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  const f = makeFlags(rest, ["--since", "--save", "--from", "--json", "--rerun-share", "--help"]);
  if (!["fetch", "stats", "replay"].includes(cmd) || f.has("--help")) { console.error(USAGE); return 2; }
  if (cmd === "fetch") {
    const since = f.flag("--since"), save = f.flag("--save");
    if (!since || !save) { console.error(USAGE); return 2; }
    try {
      const data = await fetchWindow(since, { log: (m) => console.error(m) });
      fs.mkdirSync(path.dirname(save), { recursive: true });
      fs.writeFileSync(save, JSON.stringify(data) + "\n");
      console.log(`= fetch ${data.trains.length} trains, ${Object.keys(data.cars).length} cars → ${save}`);
      return 0;
    } catch (e) { console.error(`= fetch failed: ${e.message}`); return 1; }
  }
  const from = f.flag("--from");
  if (!from) { console.error(USAGE); return 2; }
  let data;
  try { data = JSON.parse(fs.readFileSync(from, "utf8")); } catch (e) { console.error(`= ${cmd} cannot read ${from}: ${e.message}`); return 1; }
  const out = cmd === "stats" ? windowStats(data) : replay(data, { rerunShare: f.has("--rerun-share") ? Number(f.flag("--rerun-share")) : undefined });
  console.log(f.has("--json") ? JSON.stringify(out, null, 2) : cmd === "stats" ? renderStats(out) : renderReplay(out));
  return 0;
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exitCode = await main();
