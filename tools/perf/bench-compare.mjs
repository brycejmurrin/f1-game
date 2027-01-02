#!/usr/bin/env node
// tools/perf/bench-compare.mjs — is one build faster than another? Reads COMPARE BUILDS result files (js/perf/bench-run.js).
// @doc Compares two COMPARE BUILDS phone results: faster, slower or unknown, with middle and spread; refuses unlike runs.
// @skill phone-bridge
//   node tools/perf/bench-compare.mjs <base.json> <new.json> [--same <base-again.json>]... [--json]
// Each file is BENCHMARK's SAVE FILE, or the bridge's `bench result` reply. Run the base build twice and pass the second
// run as --same: how far one build drifts from itself is the smallest change this can claim, and without it the answer
// is never more than "unknown". Order that hides heat best: base, new, base again.
// Both builds must have driven the same race: same cars, same road, no more race time lost to slow frames (#16442).
// Exit 0: an answer (faster, slower, unknown). Exit 2: refused, the runs were not made under the same conditions.
// Also exit 2: a possible slowdown, every race of new at 30 screen updates a second and base's at more (#16683).
import { readFileSync } from "node:fs";
import { CliArgError, exitIfHelp, runCli } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

export const MIN_LEGS = 6;
// Lower is better for all of them. `floor`: a smaller change is not worth a claim, however steady the phone.
export const METRICS = [
  { id: "cpuMs", label: "game work per frame (CPU ms)", floor: 0.1, read: (s) => s.spans?.frame?.mean },
  { id: "frameMs", label: "time between drawn frames (ms)", floor: 0.2, read: (s) => (s.fps > 0 ? 1000 / s.fps : null) },
  { id: "missedPerMin", label: "missed refreshes per minute", floor: 3, read: (s) => s.missedPerMin },
];

// The race itself (SoakRun.fingerprint, #16442). Race time lost to frames too slow to keep up is time the cars stood still:
// more than a quarter second apart is not the same half minute. A leg is stopped by the wall clock, so 30 m (about a third
// of a second at speed) is its own slack; `cars` is read at a fixed race time and has none.
export const MAX_LOST_S = 0.25, MAX_APART_M = 30;
const has = (...v) => v.every((x) => x !== null && x !== undefined);
function otherRace(a, b) {
  if (!a || !b) return null;
  if (has(a.droppedS, b.droppedS) && Math.abs(a.droppedS - b.droppedS) > MAX_LOST_S) return `race time lost to slow frames (${a.droppedS} s and ${b.droppedS} s)`;
  if (has(a.cars, b.cars) && a.carsAtS === b.carsAtS && a.cars !== b.cars) return `where the cars were after ${a.carsAtS} s`;
  const far = (d) => d.lap * d.lapM + d.atM;   // from the grid, so 5 m over the line is not a lap away from 5 m before it
  if (has(a.atM, b.atM) && Math.abs(far(a) - far(b)) > MAX_APART_M) return `where the race ended on the track (lap ${a.lap}, ${a.atM} m and lap ${b.lap}, ${b.atM} m)`;
  return null;
}
const raceKnown = (d) => !!d && has(d.droppedS, d.cars, d.lap, d.lapM, d.atM);

const r2 = (n) => Math.round(n * 100) / 100;
export function middle(list) {
  const a = [...list].sort((x, y) => x - y), h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
}
const spread = (list) => Math.max(...list) - Math.min(...list);

/** A results file, or the bridge's `{ ok, value }` reply around one. */
export function unwrap(doc) {
  const run = doc && doc.value && doc.value.legs ? doc.value : doc;
  if (!run || !Array.isArray(run.legs)) throw new CliArgError("not a benchmark result: no legs");
  return run;
}
const counted = (run) => run.legs.filter((l) => l && l.state === "done" && !l.warmup && l.steps?.[0]?.frames > 0);

/** The conditions one leg was measured under, by name. The build and its switches are apart: they are the change. */
function legConditions(l) {
  const q = l.steps[0].quality || {}, at = (e) => (e ? [e.tier, e.scale, e.px] : null), rate = l.steps[0].renderRate;
  return { scene: [l.track, l.weather, l.tod], renderer: [l.backend, l.api], "graphics preset": l.made?.preset, "number of cars": l.made?.field, mirror: l.made?.mirror,
    "quality and resolution": [at(q.start), at(q.end), q.changes], "frame-rate mode": rate ? [rate.start?.mode, rate.end?.mode] : null };
}
function device(run) {
  const f = run.facts;
  return f ? { browser: f.ua, "pixel ratio": f.dpr, screen: f.screen, "window size": f.inner } : null;
}
const differ = (a, b) => Object.keys(a).filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null));

/** Why this run cannot be compared with anything, or null. */
export function unusable(run, name) {
  if (run.test !== "compare") return `${name}: a ${run.test || "unknown"} run, not COMPARE BUILDS`;
  const legs = counted(run);
  if (!legs.length) return `${name}: no finished sample`;
  if (run.mixed?.length || new Set(run.legs.filter((l) => l.made).map((l) => JSON.stringify([l.made.sha, l.made.labs]))).size > 1)
    return `${name}: a mixed run, something changed between its legs (${(run.mixed || ["build or switches"]).join(", ")})`;
  if (legs.some((l) => !l.made?.sha)) return `${name}: it does not say which build it measured`;
  if (!device(run)) return `${name}: it does not say which device it ran on`;
  if (legs.some((l) => l.made.labs?.includes("unlisted"))) return `${name}: a test switch the game does not know, so its build cannot be matched`;
  if (legs.some((l) => l.rendererMismatch || l.fallbackWhy)) return `${name}: the renderer fell back during the run`;
  const first = legConditions(legs[0]);
  for (const l of legs) { const d = differ(first, legConditions(l)); if (d.length) return `${name}: ${d.join(", ")} changed during the run`; }
  if (legs.some(({ steps: [{ quality: q }] }) => q?.changes > 0 || q?.start?.px !== q?.end?.px)) return `${name}: quality or resolution moved while it was measured`;
  return null;
}
const build = (run) => { const m = counted(run)[0].made; return { sha: m.sha, labs: [...(m.labs || [])].sort() }; };
const sameBuild = (a, b) => JSON.stringify(build(a)) === JSON.stringify(build(b));

// The refresh rate a run's callbacks sat on, or none. At 30 it may be a screen held there (iOS Low Power Mode) or a build that slow.
const refresh = (run) => counted(run).map((l) => [30, 60, 90, 120].find((hz) => Math.abs(l.steps[0].callbacks?.fps - hz) <= 1.5)).filter(Boolean);

// The one rate every counted race of a run sat on, or null.
const heldRate = (run) => { const hz = refresh(run); return hz.length === counted(run).length && new Set(hz).size === 1 ? hz[0] : null; };

/** base, next: results. same: more runs of base's own build. Pure. */
export function compare(base, next, same = []) {
  const named = [["base", base], ["new", next], ...same.map((r, i) => [`same ${i + 1}`, r])];
  const no = (why) => ({ answer: "refused", why });
  for (const [name, run] of named) { const why = unusable(run, name); if (why) return no(why); }
  const ref = { ...device(base), ...legConditions(counted(base)[0]) };
  for (const [name, run] of named.slice(1)) {
    const d = differ(ref, { ...device(run), ...legConditions(counted(run)[0]) });
    if (d.length) return no(`${name} and base differ in: ${d.join(", ")}`);
  }
  const again = same.findIndex((r, i) => [base, ...same.slice(0, i)].some((o) => o.startedAt === r.startedAt));
  if (again >= 0) return no(`same ${again + 1} is a run already given: run the base build a second time`);
  const wrong = same.findIndex((r) => !sameBuild(base, r));
  if (wrong >= 0) return no(`same ${wrong + 1} is not base's build and switches`);
  const a = build(base), b = build(next), oneBuild = sameBuild(base, next);
  if (a.sha !== b.sha && JSON.stringify(a.labs) !== JSON.stringify(b.labs)) return no("base and new differ in both the build and the test switches: change one at a time");
  const rates = named.map(([, run]) => heldRate(run)), [was, now] = rates;
  if (!oneBuild && was && now && was !== now && Math.min(was, now) === 30 && rates.slice(2).every((hz) => hz === was)) {
    const slow = now === 30 ? "new" : "base";
    return { answer: slow === "new" ? "possible slowdown" : "unknown", base: a, new: b, rows: [],
      why: `every finished race of ${slow} ran at 30 screen updates a second and every one of the other build at ${Math.max(was, now)}. ${slow} may be much slower, or Low Power Mode was on for it. Check Low Power Mode is off, then run each build once more, in turn` };
  }
  if (new Set(named.flatMap(([, run]) => refresh(run))).size > 1) return no("the screen ran at more than one refresh rate (Low Power Mode?)");
  const first = counted(base)[0].drive, unproved = named.find(([, run]) => counted(run).some((l) => !raceKnown(l.drive)));
  for (const [name, run] of named) for (const [i, l] of counted(run).entries()) {
    const d = otherRace(first, l.drive);
    if (d) return no(`${name}, race ${i + 1}, was not the same race as base's first: they differ in ${d}. Run it again`);
  }

  const rows = [];
  for (const m of METRICS) {
    const of = (run) => counted(run).map((l) => m.read(l.steps[0])).filter(Number.isFinite);
    const av = of(base), bv = of(next), sv = same.map(of);
    if ([av, bv, ...sv].some((v) => v.length < MIN_LEGS)) continue;
    const am = middle(av), change = middle(bv) - am;
    const smallest = Math.max(m.floor, spread(av), spread(bv), ...sv.map(spread), ...sv.map((v) => Math.abs(middle(v) - am)));
    rows.push({ id: m.id, label: m.label, base: r2(am), baseSpread: r2(spread(av)), new: r2(am + change), newSpread: r2(spread(bv)), change: r2(change), smallest: r2(smallest),
      says: Math.abs(change) <= smallest ? "unknown" : change < 0 ? "faster" : "slower" });
  }
  const says = (w) => rows.filter((r) => r.says === w), out = (answer, why) => ({ answer, why, base: a, new: b, rows });
  if (!rows.length) return out("unknown", `run more: a run needs ${MIN_LEGS} finished samples`);
  if (unproved) return out("unknown", `cannot tell: ${unproved[0]} does not say how its races were driven (saved by an older version?), so they may not be the same race`);
  if (oneBuild) return out("unknown", "both runs are the same build and switches: this shows the phone's own noise");
  if (!same.length) return out("unknown", "run more: run the base build a second time and pass it as --same");
  if (says("faster").length && says("slower").length) return out("unknown", "run more: one measure improved and another got worse");
  const won = says("faster").length ? "faster" : says("slower").length ? "slower" : null;
  return won ? out(won, says(won).map((r) => r.label).join(", ")) : out("unknown", "run more: no change larger than the phone's own noise");
}

export function report(r) {
  if (r.answer === "refused") return `refused: ${r.why}`;
  const name = (b) => b.sha.slice(0, 8) + (b.labs.length ? ` [${b.labs.join(", ")}]` : "");
  return [`${r.answer}: ${r.why}`, `base ${name(r.base)}, new ${name(r.new)}`,
    ...r.rows.map((m) => `  ${m.label}: ${m.base} (spread ${m.baseSpread}) -> ${m.new} (spread ${m.newSpread}), change ${m.change}, smallest claim ${m.smallest}: ${m.says}`)].join("\n");
}

const USAGE = "node tools/perf/bench-compare.mjs <base.json> <new.json> [--same <base-again.json>]... [--json]";
async function main() {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, USAGE);
  const files = [], same = [];
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--json") json = true;
    else if (argv[i] === "--same") { if (!argv[i + 1] || argv[i + 1].startsWith("-")) throw new CliArgError("--same needs a file"); same.push(argv[++i]); }
    else if (argv[i].startsWith("-")) throw new CliArgError(`unknown flag ${argv[i]}\n${USAGE}`);
    else files.push(argv[i]);
  }
  if (files.length !== 2) throw new CliArgError(USAGE);
  const read = (f) => {
    let doc;
    try { doc = JSON.parse(readFileSync(f, "utf8")); } catch (e) { throw new CliArgError(`cannot read ${f}: ${e.message}`); }
    return unwrap(doc);
  };
  const r = compare(read(files[0]), read(files[1]), same.map(read));
  console.log(json ? JSON.stringify(r, null, 2) : report(r));
  if (r.answer === "refused" || r.answer === "possible slowdown") process.exitCode = 2;
}
if (isMain(import.meta.url)) runCli(main);
