// land-stall — retro #7837: the merge-gate `gate` commit status as pr-board reads it (tools/ci/lib/merge-status.mjs,
// F1) and the land stall watchdog (tools/ci/land-stall.mjs, F3). Pure; no network.
import test from "node:test";
import assert from "node:assert/strict";
import { mergeStatus, mergeFlags, mergeLabel, measuredTip, refusedRows, trainBoardable, STALE_MIN } from "../../tools/ci/lib/merge-status.mjs";
import { stalls, footer, staleGate, parkedGate, openTrainCars, lastTrainClose, measure, idleMinutes, configWaitMinutes, tipReds, tipRedAct, boardPath, isCiApp, printLine, cliResult, codexHeartbeat, codexSilent, busPath, landAgeMinutes, redRides, CONFLICT_STALL_MIN, RED_FOLD_MIN, LAND_AGE_MIN, CODEX_SILENT_MIN, BUS_HOURS, BULLETIN_HOURS, RECENT_PULLS, PARK_IDLE_MIN, UNMOVED_MIN, TRAIN_IDLE_MIN, QUEUE_MIN, EXCLUDE_MIN, STALL_IDLE_MIN, labelWaits, mayRaise } from "../../tools/ci/land-stall.mjs";
import { measure as boardMeasure } from "../../tools/ci/pr-board.mjs";
import { evaluate, brief } from "../../tools/ci/pr-board.mjs";
import fs from "node:fs";
import path from "node:path";
import { STUCK_RUNS_FILE, stuckRunIds, dropStuckRuns } from "../../tools/ci/lib/gh-rows.mjs";
import { runsForSha } from "../../tools/ci/ci-watch.mjs";
import { ROOT } from "../helpers/root.mjs";

const NOW = Date.parse("2026-12-01T00:50:00Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const TIP = "83e211083cd7aa00000000000000000000000000";
const st = (state, description, min, context = "gate") => ({ context, state, description, created_at: ago(min), target_url: "u" });
const REFUSED = "= merge-gate refused — open=ok hold=ok plan=ok ci=ok config=ok base=ok gen=ok ratchets=ok retest=FAIL";
const MOVED = "= merge-gate waiting — the deploy tip moved since the gate measured 3dc1b245bdb8 (now 76bbda0093fb): re-gating";

test("mergeStatus reads the newest `gate` status only: state word, age, measured tip, refused rows", () => {
  const m = mergeStatus([st("success", "x", 1, "other"), st("pending", MOVED, 30), st("failure", REFUSED, 90)]);
  assert.equal(m.state, "waiting");
  assert.equal(m.tip, "3dc1b245bdb8");
  assert.deepEqual(m.rows, []);
  assert.equal(mergeStatus([]).state, "none");
  assert.deepEqual(mergeStatus([st("failure", REFUSED, 5)]).rows, ["retest"]);
  assert.equal(measuredTip("= merge-gate passed — open=ok pr=#1 sha=abc tip=83e211083cd7"), "83e211083cd7");
  assert.equal(measuredTip("between trusted-rows (76bbda0093fb) and land-gate (83e211083cd7)"), "83e211083cd7");
  assert.deepEqual(refusedRows("gen=FAIL ratchets=FAIL retest=ok"), ["gen", "ratchets"]);
  assert.equal(mergeLabel(mergeStatus([st("pending", MOVED, 90)]), NOW), "waiting 2h @3dc1b245");
});

test("mergeFlags: the 00:50Z board — refused retest, waiting on a moved tip, hours-old pass, arm race", () => {
  const ctx = { deployTip: TIP, land: true, boardable: true, now: NOW };
  assert.deepEqual(mergeFlags(mergeStatus([st("failure", REFUSED, 240)]), ctx), ["REFUSED retest (boards a train)"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("failure", REFUSED, 240)]), { ...ctx, boardable: false }), ["REFUSED retest"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("pending", MOVED, 12)]), ctx), ["STALE 12m measured 3dc1b245, tip 83e21108"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("pending", MOVED, 3)]), ctx), [], "a re-gate in flight is not stale yet");
  assert.deepEqual(mergeFlags(mergeStatus([st("pending", "= merge-gate waiting — train #7806 in flight", STALE_MIN + 1)]), ctx), [`STALE ${STALE_MIN + 1}m`]);
  assert.deepEqual(mergeFlags(mergeStatus([st("success", "= merge-gate passed — ok tip=83e211083cd7", 20)]), ctx), ["ARM-RACE 20m"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("success", "= merge-gate passed — ok tip=83e211083cd7", 20)]), { ...ctx, armed: true }), []);
  assert.deepEqual(mergeFlags(mergeStatus([]), ctx), []);
  const pass = mergeStatus([st("success", "= merge-gate passed — ok tip=83e211083cd7", 40)]);
  assert.deepEqual(mergeFlags(pass, { ...ctx, mergeableState: "clean" }), ["CLEAN-UNARMED 40m"], "replaces STALE and ARM-RACE");
  assert.deepEqual(mergeFlags(pass, { ...ctx, mergeableState: "blocked" }), ["ARM-RACE 40m"]);
  assert.deepEqual(mergeFlags(mergeStatus([st("success", "= merge-gate passed — ok tip=3dc1b245bdb8", 6)]), { ...ctx, mergeableState: "clean" }), ["CLEAN-UNARMED 6m"], "a moved tip");
});

test("trainBoardable mirrors merge-train carCandidates: ready, land, no hold, unarmed, not a train", () => {
  const car = { draft: false, land: true, hold: false, armed: false, branch: "claude/x" };
  assert.equal(trainBoardable(car), true);
  for (const k of [{ draft: true }, { land: false }, { hold: true }, { armed: true }, { branch: "train/1" }]) assert.equal(trainBoardable({ ...car, ...k }), false, JSON.stringify(k));
});

test("pr-board: a `land` row the old board printed `gate=passed → NONE` now shows its refused merge gate", () => {
  const SHA = "a".repeat(40);
  const pr = { number: 7780, title: "t", draft: false, head: { sha: SHA, ref: "claude/x" }, labels: [{ name: "land" }], body: "", auto_merge: null };
  const guards = [{ name: "Structural guards", status: "completed", conclusion: "success", head_sha: SHA }];
  const runs = [{ id: 1, path: ".github/workflows/ci.yml", status: "completed", conclusion: "success", check_suite_id: 10 }];
  const ciCheck = { id: 2, name: "CI", status: "completed", conclusion: "success", app: { slug: "github-actions" }, check_suite: { id: 10 }, head_sha: SHA };
  const r = evaluate([{ pr, runs, checkRuns: [...guards, ciCheck], statuses: [st("failure", REFUSED, 240)] }], { now: NOW, deployTip: TIP });
  const row = r.rows[0];
  assert.equal(row.ready, "passed");
  assert.equal(row.merge.state, "refused");
  assert.deepEqual(row.mergeFlags, ["REFUSED retest (boards a train)"]);
  assert.equal(row.suggest, "NONE");
  assert.equal(row.why, "labelled land: merge gate refused retest only; the next train re-tests it on the fold (not a sync reason)");
  const out = brief(r, { now: NOW }).split("\n");
  assert.equal(out[0], "#7780 ready+land ci=success ready=passed merge=refused/4h → NONE | aaaaaaa | plan - | - | t | REFUSED retest (boards a train); lease landing | labelled land: merge gate refused retest only; the next train re-tests it on th…");
  assert.equal(out.at(-1), "= pr-board: 1 open (1 NONE); merge gate: 1 REFUSED");
});

test("land-stall: unmoved land PR, idle train with >= 2 cars, queued land.yml job; one line each", () => {
  const pr = (number, extra = {}) => ({ number, title: `pr ${number}`, draft: false, head: { sha: `${number}`, ref: `claude/${number}` }, labels: [{ name: "land" }], updated_at: ago(5), created_at: ago(500), ...extra });
  const open = [pr(1), pr(2), pr(3, { labels: [{ name: "land" }, { name: "hold" }] }), pr(4, { draft: true })];
  const statuses = { 1: [st("failure", REFUSED, UNMOVED_MIN + 30)], 2: [st("pending", MOVED, 10)] };
  const recentTrains = [{ number: 9, head: { ref: "train/abc" }, created_at: ago(TRAIN_IDLE_MIN + 75) }];
  const landJobs = [{ runId: 5, job: { name: "post", status: "queued", created_at: ago(QUEUE_MIN + 4) } }, { runId: 5, job: { name: "arm", status: "queued", created_at: ago(2) } }];
  const s = stalls({ open, statuses, recentTrains, landJobs, now: NOW });
  assert.deepEqual(s.map((x) => x.line), [
    "LAND-STALL #1 unmoved 2h: merge gate refused 2h (retest=FAIL) — pr 1",
    "TRAIN-IDLE 2h: no train opened since " + ago(TRAIN_IDLE_MIN + 75) + " with 2 boardable car(s) (#1 #2); read land.yml train-screen logs for `= merge-train idle`",
    "LAND-QUEUE run 5 \"post\" queued 14m: land.yml control job waiting for a runner",
  ]);
  assert.equal(footer(s), "= land-stall 3 stall(s) (1 land unmoved, 0 clean-unarmed, 0 stale-gate, train idle, 1 queued)");
  const passed = { 1: [st("success", "= merge-gate passed — ok tip=83e211083cd7", 300)] };
  assert.deepEqual(stalls({ open: [pr(1)], statuses: passed, mergeable: { 1: "clean" }, deployTip: TIP, now: NOW }).map((x) => x.line),
    ["CLEAN-UNARMED #1 5h: merge gate passed 5h @83e21108, mergeable clean, not armed — pr 1"], "#7803 #7808: one CLEAN-UNARMED line, no LAND-STALL");
  assert.deepEqual(stalls({ open: [...open, pr(8, { head: { ref: "train/x" } })], statuses, recentTrains, now: NOW }).map((x) => x.kind), ["land"], "an open train is not idle");
  assert.equal(footer([]), "= land-stall none");
});

test("land-stall measure: 30 queued land.yml runs never crowd out the in-progress screen (#11420 m2)", () => {
  const pr = (number) => ({ number, title: `pr ${number}`, draft: false, state: "open", head: { sha: `${number}`.padStart(40, "0"), ref: `claude/${number}` }, labels: [{ name: "land" }], updated_at: ago(5), created_at: ago(500) });
  const queued = Array.from({ length: 30 }, (_, i) => ({ id: 100 + i, status: "queued" }));
  const request = (path) => {
    if (path === RECENT_PULLS) return { json: [{ number: 9, head: { ref: "train/abc" }, created_at: ago(TRAIN_IDLE_MIN + 75), closed_at: ago(TRAIN_IDLE_MIN + 70) }] };
    if (path.startsWith("pulls?")) return { json: [pr(1), pr(2)] };
    if (path.includes("/statuses")) return { json: [st("pending", MOVED, 10)] };
    if (path.startsWith("branches/")) return { json: { commit: { sha: TIP } } };
    if (path.includes("land.yml/runs?status=queued")) return { json: { workflow_runs: queued } };
    if (path.includes("land.yml/runs?status=in_progress")) return { json: { workflow_runs: [{ id: 7, status: "in_progress" }] } };
    const m = path.match(/^actions\/runs\/(\d+)\/jobs/);
    if (m) return { json: { jobs: m[1] === "7" ? [{ name: "merge train screen", status: "in_progress", created_at: ago(3) }] : [{ name: "post", status: "queued", created_at: ago(1) }] } };
    return { json: [] };
  };
  const v = measure({ request, now: NOW, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(v.ok, true, v.error);
  const idle = v.stalls.find((x) => x.kind === "train");
  assert.ok(idle, JSON.stringify(v.stalls.map((x) => x.line)));
  assert.equal(idle.act, "screen in flight: run 7 — wait, never dispatch");
});

// CI review 2026-12-03b #4 (lens 12 B2/N2): the park text named a train, so STALE-GATE ("names a closed train") fired
// for every parked PR ~30 min after each park; at 23:47Z 12 of 15 lines were cars of the OPEN train #8500, and the line
// replaced the real LAND-STALL of #8458 (a conflict). The text now names no train; STALE-GATE = parked with no train
// open for PARK_IDLE_MIN.
const PARK = "= merge-gate waiting — a train is in flight; this PR boards the next train";
const PARK_OLD = "= merge-gate waiting — train #8476 in flight; this PR boards the next train";
const sha = (n) => String(n).padStart(40, "0");
const land = (number, extra = {}) => ({ number, title: `pr ${number}`, draft: false, head: { sha: sha(number), ref: `claude/${number}` }, labels: [{ name: "land" }], updated_at: ago(5), ...extra });
const trainOf = (number, cars, extra = {}) => land(number, { head: { sha: sha(number), ref: "train/20261203T2337-x" }, labels: [{ name: "land" }, { name: "train" }],
  body: `<!-- merge-train ${JSON.stringify({ base: sha(1), cars: cars.map((pr) => ({ pr, head: sha(pr), ref: `claude/${pr}` })) })} -->`, ...extra });

test("STALE-GATE helpers: the park in both spellings, the open trains' cars at their heads, the newest train close", () => {
  for (const d of [PARK, PARK_OLD, "= merge-gate waiting — a stacked train (#6531,#6532) in flight; this PR boards the next train"]) assert.equal(parkedGate(mergeStatus([st("pending", d, 5)])), true, d);
  assert.equal(parkedGate(mergeStatus([st("pending", MOVED, 5)])), false);
  assert.equal(parkedGate(mergeStatus([st("pending", "= merge-gate waiting — no train open; this PR boards the next train (arms alone in 60 min)", 5)])), false, "no train open is not a park");
  assert.equal(parkedGate(mergeStatus([st("failure", PARK, 5)])), false, "only a pending status parks");
  assert.equal(parkedGate(mergeStatus([])), false);
  const open = [land(1), land(2, { head: { sha: sha(99), ref: "claude/2" } }), land(3), trainOf(8500, [1, 2])];
  assert.deepEqual([...openTrainCars(open)], [[1, 8500]], "#2 pushed since it boarded: no longer a car; #3 never boarded");
  assert.deepEqual([...openTrainCars([land(1), land(8500, { head: { sha: sha(8500), ref: "train/x" }, body: "no manifest" })])], []);
  assert.equal(lastTrainClose([{ head: { ref: "train/a" }, closed_at: ago(90) }, { head: { ref: "train/b" }, closed_at: ago(20) }, { head: { ref: "claude/x" }, closed_at: ago(1) }, { head: { ref: "train/c" }, closed_at: null }]), ago(20));
  assert.equal(lastTrainClose([]), null);
  const ms = mergeStatus([st("pending", PARK, 240)]);
  assert.equal(staleGate(ms, { openTrains: new Set(), trainClosedAt: ago(PARK_IDLE_MIN + 5), now: NOW }), PARK_IDLE_MIN + 5, "counted from the train's close, not from the park");
  assert.equal(staleGate(ms, { openTrains: new Set(), trainClosedAt: ago(PARK_IDLE_MIN - 5), now: NOW }), null, "a gap between trains is not a stall");
  assert.equal(staleGate(ms, { openTrains: new Set(), now: NOW }), 240, "no close known: the park's own age");
  assert.equal(staleGate(mergeStatus([st("pending", PARK, 10)]), { openTrains: new Set(), trainClosedAt: ago(300), now: NOW }), null, "a park newer than the close (post's promote window) starts the clock");
  assert.equal(staleGate(ms, { openTrains: new Set([8500]), trainClosedAt: ago(300), now: NOW }), null, "any open train: the park is true");
  assert.equal(staleGate(ms, { openTrains: null, trainClosedAt: ago(300), now: NOW }), null, "unknown open list never flags");
  assert.equal(staleGate(mergeStatus([st("pending", MOVED, 240)]), { openTrains: new Set(), now: NOW }), null);
});

test("land-stall: a car of an open train gets no STALE-GATE and no LAND-STALL; a parked PR left off the train keeps its real LAND-STALL", () => {
  // 2026-12-03 23:47Z: #1 and #2 ride open train #8500 with a park that names train #8476 (closed hours ago); #3 is
  // parked too but every build refused it (a conflict), so nothing measures it: the LAND-STALL line is the real one.
  const statuses = { 1: [st("pending", PARK_OLD, 150)], 2: [st("pending", PARK, 150)], 3: [st("pending", PARK_OLD, 150)], 8500: [st("pending", "= merge-gate waiting — ci=WAIT", 10)] };
  const open = [land(1), land(2), land(3), trainOf(8500, [1, 2])];
  const s = stalls({ open, statuses, recentTrains: [{ number: 8476, head: { ref: "train/old" }, created_at: ago(200), closed_at: ago(140) }], now: NOW });
  assert.deepEqual(s.map((x) => x.line), ["LAND-STALL #3 unmoved 3h: merge gate waiting 3h — pr 3"]);
  // The train's own PR is not a car: its stuck gate is still a stall.
  assert.deepEqual(stalls({ open, statuses: { ...statuses, 8500: [st("pending", "= merge-gate waiting — ci=WAIT", UNMOVED_MIN + 5)] }, now: NOW }).map((x) => x.line.split(":")[0]),
    ["LAND-STALL #3 unmoved 3h", "LAND-STALL #8500 unmoved 1h"]);
  // A car that pushed since boarding is no car: its unmoved gate is reported again.
  const moved = stalls({ open: [land(1, { head: { sha: sha(77), ref: "claude/1" } }), land(2), trainOf(8500, [1, 2])], statuses, now: NOW });
  assert.deepEqual(moved.map((x) => x.line.split(":")[0]), ["LAND-STALL #1 unmoved 3h"]);
});

test("STALE-GATE: a parked PR with no train open for PARK_IDLE_MIN gets one STALE-GATE line (not LAND-STALL); a gap between trains gets none", () => {
  const statuses = { 1: [st("pending", PARK, 240)], 2: [st("pending", PARK, 240)], 3: [st("pending", PARK_OLD, 55)] };
  const open = [land(1), land(2, { labels: [{ name: "land" }, { name: "hold" }] }), land(3)];
  const closed = (min) => [{ number: 8500, head: { ref: "train/x" }, created_at: ago(min + 30), closed_at: ago(min) }];
  let s = stalls({ open, statuses, recentTrains: closed(50), now: NOW }).filter((x) => x.kind !== "train");
  assert.deepEqual(s.map((x) => x.line), [
    "STALE-GATE #1 parked 50m: merge gate waiting 4h says a train is in flight, but none has been open for 50m; nothing measures this PR until land.yml re-gates it — pr 1",
    "STALE-GATE #3 parked 50m: merge gate waiting 55m says a train is in flight, but none has been open for 50m; nothing measures this PR until land.yml re-gates it — pr 3",
  ]);
  assert.equal(footer(s), "= land-stall 2 stall(s) (0 land unmoved, 0 clean-unarmed, 2 stale-gate, trains ok, 0 queued)");
  // A train closed 10 min ago: the sweep has not had its turn. The 4 h park falls back to the unmoved rule; #3 is quiet.
  s = stalls({ open, statuses, recentTrains: closed(10), now: NOW });
  assert.deepEqual(s.map((x) => x.line), ["LAND-STALL #1 unmoved 4h: merge gate waiting 4h — pr 1"]);
  // A train open (whatever number the old text names): never STALE-GATE.
  assert.deepEqual(stalls({ open: [...open, trainOf(8510, [9])], statuses, recentTrains: closed(50), now: NOW }).map((x) => x.kind), ["land"]);
});

// Surface audit S9 (2026-12-08): pr-board printed STALE for 8 cars of open train #9178; a car is measured by its train.
test("pr-board: a car of an open train (openTrainCars) gets no STALE or STALE-GATE flag", () => {
  const SHA = "b".repeat(40);
  const row = (o) => evaluate([{ pr: { ...land(1), head: { sha: SHA, ref: "claude/1" }, body: "", auto_merge: null }, runs: [], checkRuns: [], statuses: [st("pending", PARK, 240)] }], { now: NOW, ...o }).rows[0];
  assert.ok(row({}).mergeFlags.some((f) => f.startsWith("STALE ")), "not a car: STALE by age");
  const car = row({ trainCars: new Map([[1, 9178]]), openTrains: new Set(), trainClosedAt: ago(50) });
  assert.equal(car.trainCar, 9178);
  assert.deepEqual(car.mergeFlags.filter((f) => /^STALE/.test(f)), []);
  assert.equal(car.staleGateMin, null);
});

test("pr-board: STALE-GATE on a parked land row only with no train open for PARK_IDLE_MIN; the newest close is read only then", () => {
  const SHA = "b".repeat(40);
  const row = (o) => evaluate([{ pr: { ...land(1), head: { sha: SHA, ref: "claude/1" }, body: "", auto_merge: null }, runs: [], checkRuns: [], statuses: [st("pending", PARK, 240)] }], { now: NOW, ...o }).rows[0];
  let r = row({ openTrains: new Set(), trainClosedAt: ago(50) });
  assert.equal(r.staleGateMin, 50);
  assert.deepEqual(r.mergeFlags.filter((f) => f.startsWith("STALE-GATE")), ["STALE-GATE 50m (parked behind a train, none open that long; nothing measures it)"]);
  for (const o of [{ openTrains: new Set([8500]), trainClosedAt: ago(50) }, { openTrains: new Set(), trainClosedAt: ago(10) }, { openTrains: null }, {}]) {
    r = row(o);
    assert.equal(r.staleGateMin, null, JSON.stringify(Object.keys(o)));
    assert.equal(r.mergeFlags.some((f) => f.startsWith("STALE-GATE")), false);
  }
  // measure(): the recent-pulls read happens only for a parked row with no train open, and an unreadable one flags nothing.
  const pull = { ...land(1), state: "open", base: { ref: "claude/f1-game-project-26h3ng" }, head: { sha: SHA, ref: "claude/1" }, body: "", auto_merge: null, created_at: ago(900) };
  const board = ({ gate = PARK, trains = [], recent = [{ number: 8500, head: { ref: "train/x" }, created_at: ago(90), closed_at: ago(50) }] } = {}) => {
    const seen = [];
    const request = (path) => {
      seen.push(path);
      if (path === RECENT_PULLS) return recent ? { json: recent } : { error: "HTTP 502" };
      if (path.startsWith("pulls?")) return { json: [pull, ...trains] };
      if (/^pulls\/\d+$/.test(path)) return { json: [pull, ...trains].find((p) => `pulls/${p.number}` === path) || {} };
      if (path.includes("/statuses")) return { json: path.includes(SHA) ? [st("pending", gate, 240)] : [] };
      if (path.startsWith("branches/")) return { json: { commit: { sha: TIP } } };
      if (path.includes("/check-runs")) return { json: { check_runs: [] } };
      if (path.includes("/runs")) return { json: { workflow_runs: [] } };
      if (path.includes("/comments")) return { json: [] };
      return { json: [] };
    };
    const v = boardMeasure({ request, now: NOW, env: { APEX_PR_SNAPSHOT: "0" }, only: 1 });
    assert.equal(v.ok, true, v.error);
    return { flags: v.rows[0].mergeFlags.filter((f) => f.startsWith("STALE-GATE")).length, recent: seen.filter((p) => p === RECENT_PULLS).length };
  };
  assert.deepEqual(board(), { flags: 1, recent: 1 });
  assert.deepEqual(board({ recent: null }), { flags: 0, recent: 1 }, "unreadable close: nothing flagged");
  assert.deepEqual(board({ gate: MOVED }), { flags: 0, recent: 0 }, "no parked row: no extra read");
  assert.deepEqual(board({ trains: [{ ...pull, number: 8510, head: { sha: "c".repeat(40), ref: "train/y" }, labels: [{ name: "land" }, { name: "train" }] }] }), { flags: 0, recent: 0 }, "a train is open: no extra read");
});

test("land-stall measure: the open list's train bodies decide the cars (no extra request)", () => {
  const open = [land(1), land(3), trainOf(8500, [1])].map((p) => ({ ...p, created_at: ago(500) }));
  const seen = [];
  const request = (path) => {
    seen.push(path);
    if (path === RECENT_PULLS) return { json: [] };
    if (path.startsWith("pulls?")) return { json: open };
    if (path.includes("/statuses")) return { json: [st("pending", PARK_OLD, 150)] };
    if (path.startsWith("branches/")) return { json: { commit: { sha: TIP } } };
    if (path.includes("/runs")) return { json: { workflow_runs: [] } };
    return { json: [] };
  };
  const v = measure({ request, now: NOW, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(v.ok, true, v.error);
  assert.deepEqual(v.stalls.map((x) => x.line.split(":")[0]), ["LAND-STALL #3 unmoved 3h", "LAND-STALL #8500 unmoved 3h"]);
  // #12729 R2: mergeable_state is read for #3 (CONFLICT-STALL), never for a car (#1) or the train (#8500).
  assert.deepEqual(seen.filter((p) => /^pulls\/\d+$/.test(p)), ["pulls/3"]);
});

test("EXCLUDED: a land PR named in the newest train's dropped list for EXCLUDE_MIN prints that line", () => {
  assert.equal(EXCLUDE_MIN, 30);
  const why = "alone in a red train at this head";
  const dropped = `## Not in this train\n\n- #3: ${why}\n## Notes\n- #9: ignored`;
  const train = (age) => trainOf(9000, [], { created_at: ago(age), body: `${trainOf(9000, []).body}\n${dropped}` });
  const hit = stalls({ open: [land(3, { updated_at: ago(5) }), train(40)], now: NOW });
  assert.deepEqual(hit.filter((x) => x.kind === "excluded").map((x) => x.line), [`EXCLUDED #3 40m: ${why}`]);
  assert.equal(hit.some((x) => x.line.startsWith("LAND-STALL #3 ")), false, "a fresh gate that was left out is EXCLUDED, not silence and not LAND-STALL");
  assert.equal(footer(hit), "= land-stall 1 stall(s) (0 land unmoved, 0 clean-unarmed, 0 stale-gate, 1 excluded, trains ok, 0 queued)");
  const young = stalls({ open: [land(3), train(10)], now: NOW });
  assert.equal(young.some((x) => x.line.startsWith("EXCLUDED ")), false, "under EXCLUDE_MIN the drop is not a stall yet");
  const replaced = stalls({ open: [land(3, { updated_at: ago(90) }), train(40)], now: NOW });
  assert.equal(replaced.some((x) => x.line.startsWith("LAND-STALL #3 ")), false);
  assert.equal(replaced.find((x) => x.kind === "excluded").line, `EXCLUDED #3 40m: ${why}`);
});

test("#9184 row 8 STALL-IDLE: green cars with no train open > STALL_IDLE_MIN, one line, oldest first; row 6b CONFIG-WAIT lists config=FAIL cars", () => {
  const pr = (number, extra = {}) => ({ number, title: `pr ${number}`, draft: false, head: { sha: `${number}`, ref: `claude/${number}` }, labels: [{ name: "land" }], updated_at: ago(1), created_at: ago(500), ...extra });
  const PASS = "= merge-gate passed — ok tip=83e211083cd7";
  const CONFIG = "= merge-gate refused — open=ok plan=ok ci=ok config=FAIL base=ok";
  // #1 green 40 min (re-gated 2 min ago: the run's first green counts); #2 green 50 min; the last train closed 35 min
  // ago, so both have waited 35 min with no train open;
  // #3 refused on config 3 h (re-posted 5 min ago); #4 waiting on CI (not green).
  const statuses = {
    1: [st("success", PASS, 2), st("failure", REFUSED, 40), st("failure", CONFIG, 90)],
    2: [st("success", PASS, 50)],
    3: [st("failure", CONFIG, 5), st("failure", CONFIG, 180)],
    4: [st("pending", "= merge-gate waiting — ci=WAIT", 50)],
  };
  assert.equal(Math.round(idleMinutes(statuses[1], null, NOW)), 40);
  assert.equal(Math.round(idleMinutes(statuses[2], ago(20), NOW)), 20);
  assert.equal(idleMinutes(statuses[3], ago(20), NOW), null);
  assert.equal(Math.round(configWaitMinutes(statuses[3], NOW)), 180);
  assert.equal(configWaitMinutes(statuses[1], NOW), null);
  const open = [pr(1), pr(2), pr(3), pr(4)];
  const recentTrains = [{ number: 9, head: { ref: "train/abc" }, created_at: ago(60), closed_at: ago(35) }];
  const s = stalls({ open, statuses, recentTrains, now: NOW });
  assert.deepEqual(s.filter((x) => x.kind === "idle" || x.kind === "config").map((x) => x.line), [
    `STALL-IDLE 35m: no train open; 2 green car(s) waiting > ${STALL_IDLE_MIN}m: #1 35m, #2 35m`,
    "CONFIG-WAIT 1 car(s) at config=FAIL, waiting on Bryce's config-ok: #3 3h",
  ]);
  assert.equal(footer(s), "= land-stall 3 stall(s) (0 land unmoved, 0 clean-unarmed, 0 stale-gate, train idle, cars idle, config wait, 0 queued)");
  // An open train: no STALL-IDLE (the config wait still prints).
  const withTrain = stalls({ open: [...open, pr(8, { head: { sha: "8", ref: "train/x" }, labels: [] })], statuses, recentTrains, now: NOW });
  assert.deepEqual(withTrain.filter((x) => x.kind === "idle").length, 0);
  assert.equal(withTrain.filter((x) => x.kind === "config").length, 1);
});

// #16210, from retro #16286: #16245 sat parked behind trains for 2 h while it needed Bryce's config-ok, and nothing said so.
const SHA = "a".repeat(40), FRAGS = "tests/data/ratchets.d";
const labelEvent = (event, name, min, agent) => ({ event, label: { name }, created_at: ago(min), actor: { login: "brycejmurrin" }, performed_via_github_app: agent ? { slug: "claude" } : null });
/** GitHub for one parked PR #1: its changed files, labels, label events and newest ci.yml run. */
const parkedGet = ({ files, labels = ["land"], events = [], pushed = 200, broken = null }) => {
  const pull = { number: 1, title: "pr 1", draft: false, state: "open", head: { sha: SHA, ref: "claude/1" }, labels: labels.map((name) => ({ name })), updated_at: ago(1), created_at: ago(500) };
  const rows = files.map((x) => typeof x === "string" ? { filename: x, status: "modified" } : x);
  const request = (p) => {
    if (broken && p.includes(broken)) return { error: "HTTP 502" };
    if (p === RECENT_PULLS) return { json: [] };
    if (p.startsWith("pulls?")) return { json: [pull] };
    if (p.startsWith("pulls/1/files")) return { json: rows };
    if (p.startsWith("issues/1/events")) return { json: events };
    if (p.includes("/statuses")) return { json: [st("pending", PARK_OLD, 5), st("pending", PARK_OLD, 125)] };
    if (p.startsWith("branches/")) return { json: { commit: { sha: TIP } } };
    if (p.includes("ci.yml/runs")) return { json: { workflow_runs: [{ head_sha: SHA, created_at: ago(pushed), pull_requests: [{ number: 1 }] }] } };
    if (p.includes("/runs")) return { json: { workflow_runs: [] } };
    return { json: [] };
  };
  return { pull, request };
};
const waitLines = (o) => {
  const v = measure({ request: parkedGet(o).request, now: NOW, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(v.ok, true, v.error);
  return v.stalls.filter((x) => x.kind === "config").map(printLine);
};

test("CONFIG-WAIT names a parked land PR that needs a label, and who adds it (#16210, #16245)", () => {
  assert.deepEqual(waitLines({ files: ["tests/unit/pick-tests.test.mjs", "tools/check/ratchets.mjs", "tools/ci/pick-tests.mjs"] }),
    ["CONFIG-WAIT #1 2h: parked, needs config-ok (tools/check/ratchets.mjs) → Bryce: tap config-ok"]);
  const routine = ["js/ui/hud.js", "tools/ci/pick-tests.mjs"];
  assert.deepEqual(waitLines({ files: routine }), ["CONFIG-WAIT #1 2h: parked, needs config-ok (tools/ci/pick-tests.mjs) → Bryce: tap config-ok"], "a routine path too");
  const ok = { labels: ["land", "config-ok"] };
  // A label older than the push, whose config diff cannot be matched to the one he saw: stale, so a re-add.
  const stale = parkedGet({ files: routine, ...ok, events: [labelEvent("labeled", "config-ok", 60, true)], pushed: 30 });
  const blob = (sha) => ({ json: { merge_base_commit: { sha: "b".repeat(40) }, files: [{ filename: "tools/ci/pick-tests.mjs", status: "modified", sha, patch: `@@ -1 +1 @@\n-a\n+${sha}` }] } });
  const old = "c".repeat(40), runs = [[SHA, 30], [old, 200]].map(([head_sha, m]) => ({ head_sha, created_at: ago(m), pull_requests: [{ number: 1 }] }));
  const moved = (p) => p.includes("ci.yml/runs") ? { json: { workflow_runs: runs } } : p.startsWith("compare/") ? blob(p.endsWith(SHA) ? "new" : "old")
    : p.startsWith("git/trees/") ? { json: { tree: [{ path: "tools/ci/pick-tests.mjs", mode: "100644", type: "blob", sha: "x" }] } } : stale.request(p);
  assert.deepEqual(labelWaits(stale.pull, moved), { waits: [{ label: "config-ok", who: "Bryce", stale: true, files: ["tools/ci/pick-tests.mjs"] }] });
  const train = parkedGet({ files: ["tools/check/ratchets.mjs"] });
  assert.deepEqual(labelWaits({ ...train.pull, head: { sha: SHA, ref: "train/x" } }, train.request), { waits: [] }, "a train's cars carry the labels");
  assert.deepEqual(waitLines({ files: ["js/ui/hud.js"] }), [], "no config path");
  assert.deepEqual(waitLines({ files: routine, ...ok, events: [labelEvent("labeled", "config-ok", 60, true)] }), [], "an agent's label covers a routine path");
  assert.deepEqual(waitLines({ files: ["tools/check/ratchets.mjs"], ...ok, events: [labelEvent("labeled", "config-ok", 60)] }), [], "his tap covers a protected one");
  assert.equal(waitLines({ files: ["tools/check/ratchets.mjs"], ...ok, events: [labelEvent("labeled", "config-ok", 60, true)] }).length, 1, "an agent's label does not");
  assert.deepEqual(waitLines({ files: ["tools/check/ratchets.mjs"], labels: ["land", "hold"] }), [], "a held PR is not next in line");
});

test("CONFIG-WAIT: an unread PR is never called waiting, and says so on stderr (#16210)", (t) => {
  const err = t.mock.method(console, "error", () => {});
  for (const broken of ["pulls/1/files", "issues/1/events"]) assert.deepEqual(waitLines({ files: ["tools/check/ratchets.mjs"], broken }), [], broken);
  assert.equal(err.mock.calls.filter((c) => /#1 label needs unread .*HTTP 502/.test(c.arguments[0])).length, 2);
  // The push time decides whether an old label still covers the head: unread, it is no verdict.
  const { pull, request } = parkedGet({ files: ["tools/ci/pick-tests.mjs"], labels: ["land", "config-ok"], events: [labelEvent("labeled", "config-ok", 60)], broken: "ci.yml/runs" });
  assert.deepEqual(labelWaits(pull, request), { error: "actions/workflows/ci.yml/runs: HTTP 502" });
});

test("CONFIG-WAIT: ratchet-raise is asked only for a fragment past the absorb (#16210)", () => {
  const frag = (tree, o) => ({ filename: `${FRAGS}/x.json`, status: "added", patch: `@@ -0,0 +1,3 @@\n${JSON.stringify({ tree }, null, 2).split("\n").map((l) => `+${l}`).join("\n")}`, ...o });
  assert.equal(mayRaise([frag({ assertPins: 5 })], { assertPins: 5 }), false);
  assert.equal(mayRaise([frag({ assertPins: 6 })], { assertPins: 5 }), true);
  assert.equal(mayRaise([frag({ cssClasses: 1 })], { assertPins: 5 }), true);
  assert.equal(mayRaise([frag({ assertPins: 3 }), frag({ assertPins: 3 }, { filename: `${FRAGS}/y.json` })], { assertPins: 5 }), true, "fragments add up");
  for (const o of [{ status: "removed" }, { patch: undefined }, { filename: "tests/data/ratchets.json" }]) assert.equal(mayRaise([frag({}, o)], {}), true, JSON.stringify(o));
  assert.equal(mayRaise([{ filename: "js/ui/hud.js", status: "modified" }]), false);
  // The full read: ceilings at the merge base and at the head, through GitHub.
  const file = (json) => ({ json: { encoding: "base64", content: Buffer.from(JSON.stringify(json)).toString("base64") } });
  const base = "b".repeat(40), { pull, request } = parkedGet({ files: [frag({ cssClasses: 1 })] });
  const get = (p) => p.startsWith("compare/") ? { json: { merge_base_commit: { sha: base }, files: [] } }
    : p.startsWith("contents/tests/data/ratchets.json") ? file({ tree: { cssClasses: { ceiling: 683 } } })
      : p.startsWith(`contents/${FRAGS}?`) ? { json: p.endsWith(SHA) ? [{ type: "file", name: "x.json", path: `${FRAGS}/x.json` }] : [] }
        : p.startsWith(`contents/${FRAGS}/`) ? file({ tree: { cssClasses: 1 } }) : request(p);
  assert.deepEqual(labelWaits(pull, get, { root: null, absorb: {} }), { waits: [{ label: "ratchet-raise", who: "orchestrator", stale: false, files: [`${FRAGS}/x.json`] }] });
  const vetoed = (p) => p.startsWith("issues/1/events") ? { json: [labelEvent("unlabeled", "ratchet-raise", 30)] } : get(p);
  assert.equal(labelWaits(pull, vetoed, { root: null, absorb: {} }).waits[0].who, "Bryce", "he took it off himself");
});

// #12051 fix 1: train #12026 (2026-12-14 20:06Z) confirmed menu-baseline.spec.js red on the tip's own base; the
// apex26-ci app posted the bulletin, no worker owned the fix, and admit read 0. Now land-stall names it with its act.
const bulletin = (id, at, login, first) => ({ id, created_at: at, user: { login }, body: `${first}\n\nmore`, html_url: `u${id}` });
const BASE_RED = bulletin(7712278215, "2026-12-14T20:06:30Z", "apex26-ci-7341[bot]", "tip-red: ci.yml run 49378801557 on 50bf00ad — merge-train base run (base-run.yml) for train #12026: `tests/specs/menu-baseline.spec.js` fails");
const labelled = (n, label, extra = {}) => ({ number: n, labels: [{ name: label }], ...extra });

test("TIP-RED (#12051 fix 1): an open bulletin, the CI app's included; a tip-green or a later merged deploy:red PR closes it", () => {
  assert.equal(isCiApp("apex26-ci-7341[bot]"), true);
  assert.equal(isCiApp("apex26-ci"), false, "a user login without [bot] is not the app");
  assert.deepEqual(tipReds([BASE_RED]), [{ workflow: "ci.yml", runId: 49378801557, at: "2026-12-14T20:06:30Z", url: "u7712278215" }]);
  assert.deepEqual(tipReds([bulletin(1, "2026-12-14T20:00:00Z", "someone", "tip-red: ci.yml run 5 on x")]), [], "a stranger's bulletin is not read");
  const green = bulletin(9, "2026-12-14T21:00:00Z", "github-actions[bot]", "tip-green: ci.yml run 49400000000 on 6bbc7ef1 passed");
  assert.deepEqual(tipReds([BASE_RED, green]), []);
  assert.deepEqual(tipReds([BASE_RED], { pulls: [labelled(12060, "deploy:red", { merged_at: "2026-12-14T21:30:00Z" })] }), []);
  assert.equal(tipReds([BASE_RED], { pulls: [labelled(12060, "deploy:red", { merged_at: "2026-12-14T19:00:00Z" })] }).length, 1, "a fix merged before the red closes nothing");
  assert.equal(tipReds([BASE_RED], { pulls: [labelled(12060, "area:tooling", { merged_at: "2026-12-14T21:30:00Z" })] }).length, 1);
  const pages = bulletin(3, "2026-12-14T19:00:00Z", "github-actions[bot]", "tip-red: pages.yml run 77 on 50bf00ad failure");
  assert.deepEqual(tipReds([BASE_RED, pages]).map((r) => r.workflow), ["pages.yml", "ci.yml"], "oldest first, one per workflow");
});

test("TIP-RED act: an open deploy:red PR is the fix in flight; none → ONE DEPLOY-RED fixer, exempt from admit 0", () => {
  const [red] = tipReds([BASE_RED]);
  assert.equal(tipRedAct(red, [labelled(12061, "deploy:red")]), "fix in flight: #12061 (deploy:red) — wait for it to land, then sync");
  assert.equal(tipRedAct(red, []), "launch ONE DEPLOY-RED 49378801557 fixer unless one is live for this tip (brief.mjs dup --deploy-red 49378801557); exempt from admit 0");
  const now = Date.parse("2026-12-14T20:26:30Z");
  const out = stalls({ open: [], tipRed: [red], now });
  assert.equal(printLine(out[0]), `TIP-RED ci.yml run 49378801557 20m: open tip-red bulletin on Board #1780 (u7712278215) → ${tipRedAct(red, [])}`);
  assert.equal(footer(out), "= land-stall 1 stall(s) (1 tip red, 0 land unmoved, 0 clean-unarmed, 0 stale-gate, trains ok, 0 queued)");
  assert.equal(boardPath(now), "issues/1780/comments?since=2026-12-13T20:00:00Z");
  assert.equal(BULLETIN_HOURS, 24);
});

test("land-stall measure: reads the Board's bulletins page by page; an unreadable Board loses only TIP-RED", () => {
  const now = Date.parse("2026-12-14T20:26:30Z");
  const filler = Array.from({ length: 100 }, (_, i) => bulletin(i + 1, "2026-12-14T10:00:00Z", "apex26-ci-7341[bot]", `note ${i}`));
  const make = (board) => (path) => {
    if (path === RECENT_PULLS) return { json: [] };
    if (path.startsWith("pulls?")) return { json: [] };
    if (path.startsWith("branches/")) return { json: { commit: { sha: TIP } } };
    if (path.includes("/runs")) return { json: { workflow_runs: [] } };
    if (path.startsWith("issues/1780/comments")) return board(path);
    return { json: [] };
  };
  const ok = measure({ request: make((p) => ({ json: p.endsWith("page=1") ? filler : [BASE_RED] })), now, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(ok.ok, true, ok.error);
  assert.deepEqual(ok.stalls.map((x) => x.line.split(":")[0]), ["TIP-RED ci.yml run 49378801557 20m"], "the bulletin on page 2 is read");
  const err = console.error; console.error = () => {};
  try {
    const down = measure({ request: make(() => ({ error: "HTTP 502" })), now, env: { APEX_PR_SNAPSHOT: "0" } });
    assert.equal(down.ok, true);
    assert.deepEqual(down.stalls, []);
    // #16364 item 3: routines read stdout / cliResult, not only stderr.
    const shown = cliResult(down, []);
    assert.equal(shown.text.split("\n")[0], "BOARD-UNREAD #1780: HTTP 502 — TIP-RED not checked");
    assert.equal(shown.text.split("\n").at(-1), "= land-stall none; Board #1780 unread");
    assert.equal(shown.code, 1);
    assert.equal(cliResult(down, ["--exit-zero"]).code, 0);
    assert.equal(cliResult(down, ["--exit-zero"]).text, shown.text);
  } finally { console.error = err; }
});

test("#12856 --exit-zero: routines get the same verdict with exit 0; the default keeps exit 1 (orch-cycle reads it)", () => {
  const stall = { kind: "land", line: "LAND-STALL #1 gate unmoved 70m", act: "re-gate" };
  const v = { stalls: [stall], requests: 3 };
  const def = cliResult(v, []);
  assert.equal(def.code, 1);
  const zero = cliResult(v, ["--exit-zero"]);
  assert.equal(zero.code, 0);
  assert.equal(zero.text, def.text, "the verdict is unchanged");
  assert.equal(zero.text.split("\n")[0], "LAND-STALL #1 gate unmoved 70m → re-gate");
  assert.equal(zero.text.split("\n")[1], footer([stall]));
  assert.equal(cliResult(v, ["--json", "--exit-zero"]).code, 0);
  assert.deepEqual(JSON.parse(cliResult(v, ["--json", "--exit-zero"]).text).stalls, [stall]);
  assert.deepEqual(cliResult({ stalls: [], requests: 1 }, []), { text: "= land-stall none", code: 0 });
});

// #12860 (#12741 R14): a 10-minute Codex sweep went silent 46 h with no alarm. Each Codex orchestrator cycle edits one
// heartbeat comment on bus #8679; CODEX-SILENT fires when the newest one says `active` and is older than 30 min.
test("CODEX-SILENT (#12860): a 31-min-old active heartbeat emits the line; a 10-min-old one, `stopped` or none does not", () => {
  const hb = (id, min, state = "active", owner = "codex:task_a") => ({ id, body: `codex-heartbeat: ${ago(min)} ${owner} ${state}\nsweep 280`, updated_at: ago(min), html_url: `u${id}` });
  const silent = stalls({ open: [], codex: codexHeartbeat([hb(1, 31)]), now: NOW });
  assert.equal(silent.length, 1);
  assert.equal(silent[0].kind, "codex");
  assert.equal(printLine(silent[0]), "CODEX-SILENT 31m: Codex orchestrator codex:task_a heartbeat on bus #8679 last 2026-12-01T00:19:00.000Z (u1) → orchestrator: the Codex sweep stopped; put its restart on Bryce's Needs list");
  assert.equal(footer(silent), "= land-stall 1 stall(s) (0 land unmoved, 0 clean-unarmed, 0 stale-gate, trains ok, 0 queued, codex silent)");
  assert.deepEqual(stalls({ open: [], codex: codexHeartbeat([hb(1, 10)]), now: NOW }), [], "a 10-min-old heartbeat is fresh");
  assert.deepEqual(stalls({ open: [], codex: codexHeartbeat([hb(1, 90, "stopped")]), now: NOW }), [], "a stopped orchestrator is not ACTIVE");
  assert.deepEqual(stalls({ open: [], codex: codexHeartbeat([]), now: NOW }), [], "no heartbeat, no Codex orchestrator");
  assert.equal(codexHeartbeat([hb(1, 120), hb(2, 5, "stopped", "codex:task_b")]).state, "stopped", "the newest heartbeat decides");
  assert.equal(codexHeartbeat([{ id: 3, body: "ACK\ncodex-heartbeat: x codex:t active", updated_at: ago(40) }]), null, "first line only");
  assert.equal(codexSilent(codexHeartbeat([hb(1, CODEX_SILENT_MIN)]), NOW), null, "exactly 30 min is not yet silent");
  assert.equal(busPath(Date.parse("2026-12-14T20:26:30Z")), "issues/8679/comments?since=2026-12-11T20:00:00Z");
  assert.equal(BUS_HOURS, 72);
});

test("land-stall measure: reads the bus heartbeat; an unreadable bus loses only CODEX-SILENT", () => {
  const make = (bus) => (path) => {
    if (path === RECENT_PULLS || path.startsWith("pulls?")) return { json: [] };
    if (path.startsWith("branches/")) return { json: { commit: { sha: TIP } } };
    if (path.includes("/runs")) return { json: { workflow_runs: [] } };
    if (path.startsWith("issues/8679/comments")) return bus(path);
    return { json: [] };
  };
  const body = `codex-heartbeat: ${ago(31)} codex:task_a active`;
  const ok = measure({ request: make(() => ({ json: [{ id: 1, body, updated_at: ago(31) }] })), now: NOW, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(ok.ok, true, ok.error);
  assert.deepEqual(ok.stalls.map((x) => x.line.split(":")[0]), ["CODEX-SILENT 31m"]);
  const err = console.error; console.error = () => {};
  try {
    const down = measure({ request: make(() => ({ error: "HTTP 502" })), now: NOW, env: { APEX_PR_SNAPSHOT: "0" } });
    assert.equal(down.ok, true);
    assert.deepEqual(down.stalls, []);
  } finally { console.error = err; }
});

// #13612 (#12729 R2 R3, #13080 R8): three land alarms. A conflicted land car waited a day with no line naming the
// conflict; nothing counted a car's red-train rides; nothing aged an unboarded land PR (boarding p90 4.1 h, max 9.2 h).
const REPO_ROW = { full_name: "brycejmurrin/f1-game" };
const redTrain = (number, cars, closedMin) => ({ number, head: { ref: `train/r${number}`, sha: sha(number), repo: REPO_ROW }, labels: [{ name: "train" }], merged_at: null,
  created_at: ago(closedMin + 30), closed_at: ago(closedMin), body: `<!-- merge-train ${JSON.stringify({ base: sha(1), cars: cars.map((pr) => ({ pr, head: sha(pr), ref: `claude/${pr}` })) })} -->` });

test("CONFLICT-STALL, RED-FOLD, LAND-AGE: each fixture prints its line; a fresh PR prints none", () => {
  assert.deepEqual([CONFLICT_STALL_MIN, RED_FOLD_MIN, LAND_AGE_MIN], [120, 2, 360]);
  const WAIT = "= merge-gate waiting — ci=WAIT";
  // #1 conflicted, gate unmoved 3 h; #2 rode 2 red trains; #3 first gated 7 h ago, re-gated 5 min ago; #4 fresh.
  const statuses = { 1: [st("pending", WAIT, 180)], 2: [st("pending", WAIT, 5)], 3: [st("pending", WAIT, 5), st("failure", REFUSED, 420)], 4: [st("pending", WAIT, 5)] };
  const recentTrains = [redTrain(900, [2, 4], 200), redTrain(901, [2], 100), { ...redTrain(902, [2], 50), merged_at: ago(50) }];
  const open = [land(1), land(2), land(3), land(4)];
  const s = stalls({ open, statuses, mergeable: { 1: "dirty", 2: "blocked", 4: "clean" }, recentTrains, now: NOW }).filter((x) => x.kind !== "train" && x.kind !== "idle");
  assert.deepEqual(s.map(printLine), [
    "CONFLICT-STALL #1 3h: mergeable dirty, merge gate waiting 3h; past auto-sync's window — pr 1 → owner or CONTINUE PR #1: sync-pr.mjs and resolve the conflict by hand",
    "RED-FOLD #2 2: rode red trains #900 #901 — pr 2 → owner: read those trains' failed specs against this diff (the car may be the culprit)",
    "LAND-AGE #3 7h: land PR unboarded on this head past 6h (first gate 7h ago) — pr 3",
  ]);
  assert.equal(footer(s), "= land-stall 3 stall(s) (0 land unmoved, 0 clean-unarmed, 0 stale-gate, trains ok, 1 conflict, 1 red-fold, 1 land-age, 0 queued)");
  // The fresh PR alone: none of the three.
  const fresh = stalls({ open: [land(4)], statuses, mergeable: { 4: "clean" }, recentTrains, now: NOW });
  assert.equal(fresh.some((x) => ["conflict", "red-fold", "land-age"].includes(x.kind)), false, JSON.stringify(fresh));
});

test("CONFLICT-STALL edges: a young conflict is auto-sync's (no line, no LAND-STALL); a car of an open train and a hold get none", () => {
  const WAIT = "= merge-gate waiting — ci=WAIT";
  const young = stalls({ open: [land(1)], statuses: { 1: [st("pending", WAIT, 90)] }, mergeable: { 1: "dirty" }, now: NOW });
  assert.deepEqual(young, [], "90 min conflicted: inside auto-sync's window, and no LAND-STALL either");
  const old = { 1: [st("pending", WAIT, 500)] };
  assert.deepEqual(stalls({ open: [land(1), trainOf(8500, [1])], statuses: old, mergeable: { 1: "dirty" }, now: NOW }).filter((x) => x.kind === "conflict"), []);
  assert.deepEqual(stalls({ open: [land(1, { labels: [{ name: "land" }, { name: "hold" }] })], statuses: old, mergeable: { 1: "dirty" }, now: NOW }), []);
  // A conflict names the cause: no LAND-AGE on top of it, though its first gate is past LAND_AGE_MIN.
  assert.deepEqual(stalls({ open: [land(1)], statuses: old, mergeable: { 1: "dirty" }, now: NOW }).map((x) => x.kind), ["conflict"]);
});

test("RED-FOLD and LAND-AGE helpers: red rides per car (merged and stale trains do not count); the oldest gate on the head", () => {
  const stale = { ...redTrain(903, [5], 30), body: `${redTrain(903, [5], 30).body}\n<!-- merge-train-result {"outcome":"stale","why":"x"} -->` };
  const rides = redRides([redTrain(900, [5, 6], 200), redTrain(901, [5], 100), { ...redTrain(902, [5], 60), merged_at: ago(60) }, stale, land(7)]);
  assert.deepEqual(rides.get(5), [900, 901]);
  assert.deepEqual(rides.get(6), [900]);
  assert.equal(redRides([{ ...redTrain(900, [5], 10), head: { ref: "train/x", repo: { full_name: "fork/f1-game" } } }]).size, 0, "a fork's train is no train");
  assert.equal(Math.round(landAgeMinutes([st("success", "x", 10), st("failure", REFUSED, 400), st("success", "y", 999, "other")], NOW)), 400);
  assert.equal(landAgeMinutes([st("success", "y", 999, "other")], NOW), null);
  assert.equal(landAgeMinutes(undefined, NOW), null);
  // A car of an open train is boarded: no LAND-AGE.
  assert.deepEqual(stalls({ open: [land(1), trainOf(8500, [1])], statuses: { 1: [st("pending", PARK, 420)] }, now: NOW }).filter((x) => x.kind === "land-age"), []);
});

// #13805: six Actions runs stay queued and answer 409 on cancel. tests/data/stuck-runs.json lists them, and pr-board,
// land-stall and ci-watch skip a listed run (tools/ci/lib/gh-rows.mjs dropStuckRuns), so the fleet stops reporting them.
const STUCK = [...stuckRunIds()][0];

test("stuck-runs.json: every row has an id, an ISO firstSeen and a reason; the six #13805 runs are listed", () => {
  assert.equal(path.relative(ROOT, STUCK_RUNS_FILE), path.join("tests", "data", "stuck-runs.json"));
  const { runs } = JSON.parse(fs.readFileSync(STUCK_RUNS_FILE, "utf8"));
  for (const r of runs) {
    assert.ok(Number.isSafeInteger(r.id) && r.id > 0, JSON.stringify(r));
    assert.ok(!Number.isNaN(Date.parse(r.firstSeen)) && /Z$/.test(r.firstSeen), JSON.stringify(r));
    assert.ok(typeof r.reason === "string" && r.reason.length > 0, JSON.stringify(r));
  }
  assert.equal(new Set(runs.map((r) => r.id)).size, runs.length, "no duplicate id");
  for (const id of [47587260652, 47899978600, 47900321427, 47900716196, 47900797736, 47900874781]) assert.ok(stuckRunIds().has(id), String(id));
});

test("dropStuckRuns: drops listed ids only; a missing file or a non-array skips nothing", () => {
  const ids = new Set([5]);
  assert.deepEqual(dropStuckRuns([{ id: 4 }, { id: 5 }, { id: 6 }], ids).map((r) => r.id), [4, 6]);
  assert.equal(dropStuckRuns(undefined, ids), undefined);
  assert.equal(stuckRunIds(path.join(ROOT, "tests", "data", "no-such-stuck-runs.json")).size, 0);
  const runs = [{ id: 5 }];
  assert.equal(dropStuckRuns(runs, new Set()), runs);
});

test("land-stall measure: a deny-listed queued land.yml run raises no LAND-QUEUE; an unlisted one still does", () => {
  const request = (p) => {
    if (p === RECENT_PULLS) return { json: [] };
    if (p.startsWith("pulls?")) return { json: [] };
    if (p.startsWith("branches/")) return { json: { commit: { sha: "f".repeat(40) } } };
    if (p.includes("land.yml/runs?status=queued")) return { json: { workflow_runs: [{ id: STUCK, status: "queued" }, { id: 11, status: "queued" }] } };
    if (p.includes("land.yml/runs?status=in_progress")) return { json: { workflow_runs: [] } };
    const m = p.match(/^actions\/runs\/(\d+)\/jobs/);
    if (m) return { json: { jobs: [{ name: `post ${m[1]}`, status: "queued", created_at: ago(QUEUE_MIN + 60) }] } };
    return { json: [] };
  };
  const v = measure({ request, now: NOW, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(v.ok, true, v.error);
  const queue = v.stalls.filter((s) => s.kind === "queue").map((s) => s.line);
  assert.equal(queue.length, 1, JSON.stringify(queue));
  assert.match(queue[0], /^LAND-QUEUE run 11 /);
});

test("ci-watch runsForSha: a deny-listed run on the head is dropped", () => {
  const r = runsForSha(() => ({ json: { total_count: 2, workflow_runs: [{ id: STUCK, status: "queued" }, { id: 12, status: "completed" }] } }), "abc");
  assert.deepEqual(r.json.workflow_runs.map((x) => x.id), [12]);
});

test("pr-board measure: a head whose only ci.yml run is deny-listed reads no queued CI", () => {
  const SHA = "a".repeat(40);
  const pull = { number: 1, title: "pr 1", draft: true, state: "open", labels: [], base: { ref: "claude/f1-game-project-26h3ng" }, head: { sha: SHA, ref: "claude/1" }, body: "", auto_merge: null, created_at: ago(900), updated_at: ago(5) };
  const board = (runs) => {
    const request = (p) => {
      if (p.startsWith("pulls?")) return { json: [pull] };
      if (/^pulls\/\d+$/.test(p)) return { json: pull };
      if (p.startsWith("branches/")) return { json: { commit: { sha: "f".repeat(40) } } };
      if (p.includes("/check-runs")) return { json: { check_runs: [] } };
      if (p.includes("/runs")) return { json: { total_count: runs.length, workflow_runs: runs } };
      return { json: [] };
    };
    const v = boardMeasure({ request, now: NOW, env: { APEX_PR_SNAPSHOT: "0" }, only: 1 });
    assert.equal(v.ok, true, v.error);
    return v.rows[0].ci;
  };
  const run = (id) => ({ id, name: "CI", path: ".github/workflows/ci.yml", status: "queued", conclusion: null, head_sha: SHA, created_at: ago(30), run_attempt: 1 });
  assert.equal(board([run(13)]), "queued", "control: an unlisted queued run is live CI");
  assert.notEqual(board([run(STUCK)]), "queued");
});
