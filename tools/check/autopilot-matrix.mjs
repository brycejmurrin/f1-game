#!/usr/bin/env node
// @doc Compare VM autopilot laps. Use --preset for the 68-case suite or --random N for reproducible holdouts.
// @skill tune-physics
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, isDeepStrictEqual } from "node:util";
import vm from "node:vm";
import { ownerStore, storeEntries } from "../lib/bryce-phone.mjs";
import { createGame } from "../lib/game-vm.cjs";

const file = fileURLToPath(import.meta.url);
const root = resolve(dirname(file), "../..");
const profile = "tests/data/settings-live-export-2026-11-26.json";
const digest = name => createHash("sha256").update(readFileSync(resolve(root, name))).digest("hex");
const usage = `Usage: node tools/check/autopilot-matrix.mjs [options] > before.json
  --preset                 All circuits dry, plus four variants on four circuits
  --tracks monza,monaco    Default monza. Use all for the circuit roster
  --weather dry|wet        Default dry
  --seat shipped|alt       Default shipped. Alternate team 2, driver 1
  --profile desktop|phone  Missing carWeight defaults to 5 or 10 respectively
  --seed N                 Positive 31-bit integer, default 42
  --random N               Draw N repeatable track/weather/seat/seed cases from
                           the whole roster. --seed controls the draw
  --compare before.json    Repeat the same options on another checkout to
                           report paired deltas by case and clean regressions
  --help                   Show usage without running the game

Run from a stable checkout. Each fresh VM warms up for 12 s then drives one
timed lap within 240 simulated seconds. Contact counts include car collisions.
Exit 0 for all clean, 1 for driving failures, 2 for invalid inputs or VM errors.
Progress goes to stderr. Keep stdout as the machine-readable report.`;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function plan(args, roster) {
  const options = Object.fromEntries(["tracks", "weather", "seat", "profile", "seed", "random", "compare"]
    .map(key => [key, { type: "string" }]));
  const { values: v, tokens } = parseArgs({ args, tokens: true, options: { ...options, preset: { type: "boolean" } } });
  check(new Set(tokens.map(t => t.name)).size === tokens.length, "duplicate option");
  const weight = v.profile ?? "desktop";
  check(["desktop", "phone"].includes(weight), "unknown profile");
  if (v.compare !== undefined) check(v.compare.trim(), "missing comparison file");
  const cases = [];
  const add = (track, weather = "dry", seat = "shipped", seed = 42) =>
    cases.push({ track, weather, seat, seed });
  const seed = Number(v.seed ?? 42);
  check(Number.isInteger(seed) && seed > 0 && seed < 2 ** 31, "invalid seed");
  if (v.preset || v.random !== undefined) {
    check([v.tracks, v.weather, v.seat].every(x => x === undefined), "matrix selects tracks, weather and seats");
  }
  if (v.preset) {
    check(v.seed === undefined && v.random === undefined, "preset selects fixed seeds");
    for (const track of roster) add(track);
    for (const t of ["monza", "monaco", "spa", "portimao"]) {
      add(t, "wet");
      add(t, "dry", "alt");
      for (const s of [7, 113]) add(t, "dry", "shipped", s);
    }
  } else if (v.random !== undefined) {
    const count = Number(v.random);
    check(Number.isInteger(count) && count >= 1 && count <= 1000, "expected 1 to 1000 trials");
    let state = seed;
    // Park-Miller in the exact integer range of Number.
    check(state < 2147483647, "random seed must be below 2147483647");
    const next = () => (state = state * 48271 % 2147483647);
    for (let i = 0; i < count; i++)
      add(roster[next() % roster.length], next() % 2 ? "dry" : "wet", next() % 2 ? "shipped" : "alt", next());
  } else {
    const tracks = v.tracks === "all" ? roster : (v.tracks ?? "monza").split(",");
    check(new Set(tracks).size === tracks.length && tracks.every(t => roster.includes(t)), "unknown or duplicate track");
    check(["dry", "wet"].includes(v.weather ?? "dry"), "unknown weather");
    check(["shipped", "alt"].includes(v.seat ?? "shipped"), "unknown seat");
    for (const t of tracks) add(t, v.weather, v.seat, seed);
  }
  return { profile: weight, cases, compare: v.compare };
}

export function settings(store, config, device) {
  const storage = { carWeight: device === "phone" ? 10 : 5, ...store.json, trackId: config.track };
  if (config.seat === "alt") Object.assign(storage, { team: 2, driver: 1 });
  const raw = storeEntries({ raw: store.raw });
  return { storage, onSandbox(s) {
    for (const [k, v] of Object.entries(raw)) s.localStorage.setItem(k, v);
  } };
}

export function verdict(row) {
  if (row.error) return "error";
  if (!row.completed) return "incomplete";
  if (!(Number.isFinite(row.lapS) && row.lapS > 0)) return "invalid";
  if (row.contacts > 0) return "contact";
  if (row.offTrackS > 0) return "excursion";
  check(row.contacts === 0 && row.offTrackS === 0, "missing telemetry");
  return "clean";
}

async function drive(config, device) {
  const { track, weather, seat, seed } = config;
  const init = settings(ownerStore({ file: profile }).store, config, device);
  const g = await createGame({ ...init, seat: "shipped", track, tod: "day", wx: weather, search: "?seed=" + seed });
  try {
    const a = g.apex;
    check(a.seed() === seed, "seed mismatch");
    a.go();
    await vm.runInContext("LazyBundles.live().ensurePerfRig()", g.ctx);
    const alt = seat === "alt";
    check(g.seat.teamIdx === (alt ? 2 : 3) && g.G.driverIdx === (alt ? 1 : 0), "seat mismatch");
    check(g.G.raceWeather === weather && a.info().track === track, "race mismatch");
    const warm = a.rollout({ seconds: 12, samples: 2 });
    check(warm.ran?.ticks === 720, "warmup failed");
    const lap = () => a.world({ detail: "brief" }).ego.lap;
    const target = Math.max(lap(), 1) + 1;
    let ticks = 0, off = 0, contacts = 0, lapS = null;
    while (ticks < 14400 && lap() < target) {
      const d = a.rollout({ policy: "autopilot", seconds: Math.min(120, 240 - ticks / 60),
        laps: target - lap(), samples: 2 });
      check(d.ran?.ticks > 0 && d.ok !== false, "rollout failed");
      ticks += d.ran.ticks;
      off += d.offTrack.seconds;
      contacts += Array.isArray(d.wallContacts) ? d.wallContacts.length : d.wallContacts;
      lapS = d.lastLapS;
      if (d.ran.stoppedEarly && d.ran.stoppedEarly.reason !== "policy:laps") break;
    }
    return { completed: lap() >= target, lapS, offTrackS: +off.toFixed(3), contacts };
  } finally { g.close(); }
}

export function compare(before, after) {
  check(isDeepStrictEqual(before.matrix, after.matrix) && before.rows.length === after.rows.length,
    "incompatible cases, runtime, settings or harness");
  return after.rows.map((b, i) => {
    const a = before.rows[i];
    check(isDeepStrictEqual(a.config, b.config), "case mismatch");
    const from = verdict(a), to = verdict(b);
    check(from !== "error", "baseline contains harness errors");
    const timed = a.completed && b.completed && a.lapS > 0 && b.lapS > 0;
    return { config: b.config, from, to, regression: from === "clean" && to !== "clean" && to !== "error",
      deltaLapS: timed ? +(b.lapS - a.lapS).toFixed(3) : null };
  });
}

function run(args) {
  const roster = readdirSync(resolve(root, "js/circuits")).filter(n => n.endsWith(".js")).sort().map(n => n.slice(0, -3));
  const { compare: base, ...spec } = plan(args, roster);
  const matrix = { ...spec, node: process.version, harness: digest(file), settings: digest(profile) };
  const report = { matrix, head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    controller: digest("js/perf/soak-run.js"), rows: [], counts: {} };
  const prior = base && JSON.parse(readFileSync(base, "utf8"));
  if (base) check(isDeepStrictEqual(prior?.matrix, matrix), "incompatible comparison matrix");
  for (const config of spec.cases) {
    const child = spawnSync(process.execPath, [file, "--worker", JSON.stringify(config), spec.profile],
      { cwd: root, timeout: 180000, encoding: "utf8" });
    const result = child.status === 0 ? JSON.parse(child.stdout) :
      { error: child.error?.message || child.stderr.trim() || "worker stopped" };
    const status = verdict(result);
    report.rows.push({ config, ...result, status });
    report.counts[status] = (report.counts[status] || 0) + 1;
    console.error(config.track, config.weather, config.seat, config.seed, status, result.lapS ?? result.error ?? "");
    check(report.controller === digest("js/perf/soak-run.js"), "controller changed during measurement");
  }
  if (prior) report.comparison = compare(prior, report);
  console.log(JSON.stringify(report, null, 2));
  return report.counts.error ? 2 : report.counts.clean === report.rows.length ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === file) {
  try {
    const args = process.argv.slice(2);
    if (args.includes("--help") || args.includes("-h")) console.log(usage);
    else if (args[0] === "--worker") console.log(JSON.stringify(await drive(JSON.parse(args[1]), args[2])));
    else process.exitCode = run(args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
