// orch-cycle.mjs: the parallel cycle-read steps, the act-line filter, the summary and the usage paths (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import path from "node:path";
import { cycleSteps, actLines, gateLines, summarize, main, failed, run, sessionPages, codexSteps, codexActions, stepsFor, CODEX_LAUNCH, routineSteps, routineActs, mergeSessionPages, sessionCounts, saveSessions, readDeployTipCheckRuns, tipReadMain, tipState, cycleVerdict, launchGap } from "../../tools/ci/orch-cycle.mjs";

test("cycleSteps: the routine reads, every sessions page passed to each pr-board read", () => {
  const steps = cycleSteps(["a.json", "b.json"]);
  assert.deepEqual(steps.map((s) => s.name), ["tip", "bus", "prboard", "stall", "gates", "carry", "sync", "deploy", "train", "status"]);
  for (const name of ["prboard", "gates"]) {
    assert.deepEqual(steps.find((s) => s.name === name).args.slice(-4), ["--sessions", "a.json", "--sessions", "b.json"], name);
  }
  assert.ok(steps.filter((s) => !["prboard", "gates"].includes(s.name)).every((s) => !s.args.includes("--sessions")));
});

test("sessionPages: repeated flags, a comma list, pages after one flag and --sessions= all count (#12827 T3)", () => {
  const all = (argv) => {
    const pages = [];
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === "--sessions" || argv[i].startsWith("--sessions=")) { const r = sessionPages(argv, i); pages.push(...r.pages); i = r.next; }
    }
    return pages;
  };
  assert.deepEqual(all(["--sessions", "a", "--sessions", "b"]), ["a", "b"]);
  assert.deepEqual(all(["--sessions", "a,b,c"]), ["a", "b", "c"]);
  assert.deepEqual(all(["--sessions", "a", "b", "--only", "prboard"]), ["a", "b"]);
  assert.deepEqual(all(["--sessions=a,b", "--sessions", "c"]), ["a", "b", "c"]);
  assert.deepEqual(sessionPages(["--sessions", "a", "b", "--dir", "d"], 0), { pages: ["a", "b"], next: 2 });
  assert.deepEqual(sessionPages(["--sessions"], 0).pages, [""], "a bare flag is a usage error upstream");
});

test("main: a bare or empty --sessions is a usage error", async () => {
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal(await main(["--sessions"]), 2);
    assert.equal(await main(["--sessions", "a,"]), 2);
  } finally { console.error = err; }
});

test("actLines keeps the lines a routine acts on and the tallies", () => {
  const text = "#12023 draft ci=success → WAIT\nNEEDS-ORCH #12065 38m STALE (PR)\nLAND-STALL #12002 unmoved 3h\n= pr-board: 80 open\n";
  assert.deepEqual(actLines("prboard", text), ["NEEDS-ORCH #12065 38m STALE (PR)", "LAND-STALL #12002 unmoved 3h", "= pr-board: 80 open"]);
});

test("actLines keeps the admit line, read or not: `admit ?` tells the routine to launch nothing (#14153)", () => {
  const unread = "admit ? (scratch/orch/pr-board.json is missing or unreadable: landing and active drafts unknown)";
  assert.deepEqual(actLines("status", `board.html: 0 PRs\n${unread}\n`), [unread]);
  assert.deepEqual(actLines("status", "board.html: 0 PRs\nadmit 2 (1 merges/h)\n"), ["admit 2 (1 merges/h)"]);
});

test("actLines: every tip line counts; long output is capped", () => {
  assert.deepEqual(actLines("tip", "land-gate (#1) in_progress null\n"), ["land-gate (#1) in_progress null"]);
  const many = Array.from({ length: 30 }, (_, i) => `LAND-STALL #${i}`).join("\n");
  const out = actLines("stall", many, 5);
  assert.equal(out.length, 6);
  assert.equal(out[5], "… 25 more in the log");
});

test("summarize: header names the exit and log; a green tip says so", () => {
  const s = summarize({ name: "tip", code: 0, secs: 1, timedOut: false, text: "", log: "d/tip.log" });
  assert.equal(s, "### tip exit=0 1s → d/tip.log\n(tip green)");
  assert.equal(summarize({ name: "stall", code: null, secs: 900, timedOut: true, text: "", log: "x" }), "### stall exit=TIMEOUT 900s → x");
});

test("main: --list and usage need no network", async () => {
  const log = console.log, err = console.error;
  const seen = [];
  console.log = (m) => seen.push(m); console.error = (m) => seen.push(m);
  try {
    assert.equal(await main(["--list"]), 0);
    assert.equal(seen[0].split("\n").length, 10);
    assert.equal(await main(["--bogus"]), 2);
    assert.equal(await main(["--only", "nope"]), 2);
    assert.equal(await main(["--timeout", "0"]), 2);
  } finally { console.log = log; console.error = err; }
});

test("main: unknown --only names and a missing --dir value exit 2 with a named error (#13085 m2)", async () => {
  const err = console.error;
  const seen = [];
  console.error = (m) => seen.push(String(m));
  try {
    assert.equal(await main(["--only", "tip,typo"]), 2);
    assert.match(seen.at(-1), /unknown step name\(s\) in --only: typo/);
    seen.length = 0;
    assert.equal(await main(["--dir"]), 2);
    assert.match(seen.at(-1), /--dir requires a value/);
  } finally { console.error = err; }
});

const TIP = "a".repeat(40);
const tipRun = (id, extra = {}) => ({ id, name: `check${id}`, head_sha: TIP, status: "completed", conclusion: "success", ...extra });
/** Pages' finished deploy, which every judged tip carries. */
const DEPLOYED = tipRun(9000, { name: "deploy" });
/** status-board's admit line and a sweep that offers one issue to each host. */
const ADMIT = "admit 3 (1.5 merges/h over 6 h, 0 landing, 0 active drafts)\n";
const SWEEP = "LAUNCHABLE #7 — a\nRESERVED #8 lane:codex (that host launches it, not Claude) — b\n";
/** `rows` plus a clean result for every other step of both hosts' cycles: a complete checkpoint. */
const complete = (rows) => [...rows, ...["tip", "bus", "prboard", "gates", "stall", "sync", "sweep", "needs", "status"]
  .filter((n) => !rows.some((r) => r.name === n)).map((name) => ({ name, code: 0, text: name === "gates" ? '{"rows":[]}' : name === "status" ? ADMIT : "" }))];
/** A fake GitHub: the deploy ref (`heads` in turn, the last one repeating), its check-run pages and its workflow runs (`wf`). */
function tipApi(runs, { heads = [TIP], page = null, wf = [], wfPage = null } = {}) {
  const calls = [];
  const request = (p) => {
    calls.push(p);
    if (p.startsWith("git/ref/heads/")) return { json: { object: { sha: heads.length > 1 ? heads.shift() : heads[0] } } };
    const n = Number(/[?&]page=(\d+)$/.exec(p)[1]);
    if (p.startsWith("actions/runs?")) return wfPage?.(n) || { json: { total_count: wf.length, workflow_runs: wf.slice((n - 1) * 100, n * 100) } };
    return page?.(n, calls) || { json: { total_count: runs.length, check_runs: runs.slice((n - 1) * 100, n * 100) } };
  };
  return { request, calls };
}
/** The tip step as run() returns it, from a fake GitHub. */
function tipStep(runs, opts) {
  const out = [], api = tipApi(runs, opts);
  const code = tipReadMain({ request: api.request, log: (l) => out.push(l) });
  return { name: "tip", code, timedOut: false, secs: 1, text: out.map((l) => `${l}\n`).join(""), err: "", log: "d/tip.log", out, calls: api.calls };
}

test("readDeployTipCheckRuns pages past 100 and prints a failure on page 3 red (#13085 m1)", () => {
  const runs = Array.from({ length: 200 }, (_, i) => tipRun(i + 1)).concat([tipRun(201, { name: "land-gate", conclusion: "failure" })]);
  runs[0].name = "deploy";
  const { request, calls } = tipApi(runs);
  const { act, truncated } = readDeployTipCheckRuns(request, { sha: TIP, maxPages: 10 });
  assert.equal(truncated, false);
  assert.deepEqual(act, ["land-gate completed failure"]);
  assert.equal(calls.length, 3, "three pages for 201 runs");
  assert.ok(calls.every((c) => c.startsWith(`commits/${TIP}/check-runs?filter=latest&`)), "exact head, latest attempts");
  assert.equal(readDeployTipCheckRuns(request, { sha: TIP, maxPages: 2 }).error, "read 200 of 201 check run(s)", "a capped read is cut");
  const tip = tipStep(runs);
  assert.equal(tip.code, 1);
  assert.deepEqual(tip.out, ["land-gate completed failure", "= tip HOLD aaaaaaaa: 1 not green (1 failure)"]);
});

test("#16207: a complete tip read with cancelled, running or failed checks is a hold: not a failed step, never green", () => {
  const cancelled = { conclusion: "cancelled" }, running = { status: "in_progress", conclusion: null }, queued = { status: "queued", conclusion: null };
  for (const [runs, tally, card] of [
    [[tipRun(1), tipRun(2, cancelled), tipRun(3, running), tipRun(4, queued)], "3 not green (1 cancelled, 1 running, 1 queued)", "HOLD"],
    [[tipRun(1, cancelled), tipRun(2, { conclusion: "failure" })], "2 not green (1 failure, 1 cancelled)", "RED"],
    [[tipRun(1, { conclusion: "timed_out" })], "1 not green (1 timed_out)", "RED"],
    [[tipRun(1, { status: "waiting", conclusion: null })], "1 not green (1 waiting)", "HOLD"],
    // Another suite's green under the same name hides neither its cancel nor a run in progress.
    [[tipRun(1, { name: "CI", ...cancelled }), tipRun(2, { name: "CI" })], "1 not green (1 cancelled)", "HOLD"],
  ]) {
    const tip = tipStep([...runs, DEPLOYED]);
    assert.equal(tip.code, 1);
    assert.equal(tip.out.at(-1), `= tip HOLD aaaaaaaa: ${tally}`);
    assert.equal(failed(tip), false, tally);
    assert.equal(tipState([tip]), "hold");
    assert.deepEqual(["tip green", "tip unread"].filter((t) => summarize(tip).includes(t)), []);
    assert.equal(trainCard([tip])[1].split(": ")[0], `tip ${card}`);
    const sweep = { name: "sweep", code: 0, text: SWEEP };
    assert.equal(codexActions(complete([tip, sweep]))[3], `3. launch nothing: tip HOLD aaaaaaaa: ${tally}`);
    const acts = routineActs(complete([tip, sweep]), "full");
    assert.ok(acts.some((l) => l.includes(`tip HOLD aaaaaaaa: ${tally}`)));
    assert.ok(acts.some((l) => l.includes("1 issue(s) held by the tip above")) && !acts.some((l) => l.includes("launchable")), "no launch is offered on a held tip");
    const v = cycleVerdict([tip, sweep], 4);
    assert.deepEqual(v, { code: 1, line: `= orch-cycle 2 step(s) in 4s; all ran; tip HOLD aaaaaaaa: ${tally}` });
    assert.equal(cycleVerdict([tip, { ...sweep, code: 2 }]).code, 3, "a failed step outranks the hold");
  }
  const green = tipStep([tipRun(1), tipRun(2, { conclusion: "skipped" }), tipRun(3, { conclusion: "neutral" }), DEPLOYED]);
  assert.deepEqual([green.code, green.out, tipState([green]), trainCard([green])[1], cycleVerdict([green]).code], [0, [], "green", "tip green", 0]);
  assert.ok(routineActs(complete([green, { name: "sweep", code: 0, text: "LAUNCHABLE #7\n" }])).some((l) => l.includes("1 launchable issue(s)")));
  assert.equal(tipState([{ ...green, text: "x failure\n" }]), "hold", "a printed check is never green, whatever the exit");
});

test("#16207: green needs the tip's own deploy; checks that have only begun to register are a hold", () => {
  const early = tipStep([tipRun(1, { name: "label" })]);
  assert.deepEqual([early.code, early.out], [1, ["deploy unregistered null", "= tip HOLD aaaaaaaa: 1 not green (1 unregistered)"]]);
  assert.deepEqual([failed(early), trainCard([early])[1]], [false, "tip HOLD: deploy unregistered null"]);
});

test("#16363: a cancelled check stops holding only when a newer run of its own workflow on the tip succeeded", () => {
  const wfRun = (n, extra = {}) => ({ id: 500 + n, run_number: n, workflow_id: 1, check_suite_id: 70 + n, head_sha: TIP, status: "completed", conclusion: "success",
    run_started_at: new Date(Date.UTC(2027, 0, 2, 0, n)).toISOString(), ...extra });
  const old = wfRun(1, { conclusion: "cancelled" }), suite = (n) => ({ check_suite: { id: 70 + n } });
  const cancel = tipRun(1, { name: "land", conclusion: "cancelled", ...suite(1) }), checks = [cancel, tipRun(2, { name: "land", ...suite(2) }), DEPLOYED];
  const fill = Array.from({ length: 100 }, (_, i) => wfRun(i + 200, { workflow_id: 9 }));
  const skipped = wfRun(3, { conclusion: "skipped" });
  for (const [why, wf] of [["newer success", [wfRun(2), old]], ["the newest is skipped, the one before it succeeded", [skipped, wfRun(2), old]],
    ["the two runs are on different pages", [wfRun(2), ...fill, old]]]) {
    const tip = tipStep(checks, { wf });
    assert.deepEqual([tip.code, tip.out, tipState([tip])], [0, [], "green"], why);
    assert.ok(tip.calls.some((c) => c.startsWith(`actions/runs?head_sha=${TIP}&`)));
  }
  const hold = "= tip HOLD aaaaaaaa: 1 not green (1 cancelled)", unread = (e) => `${hold.slice(0, -1)}; replacements unread: ${e})`;
  for (const [why, opts, last = hold, runs = checks] of [
    ["the newer run failed", { wf: [wfRun(2, { conclusion: "failure" }), old] }],
    ["the newer run is running", { wf: [wfRun(2, { status: "in_progress", conclusion: null }), old] }],
    ["the newest failed after a success", { wf: [wfRun(3, { conclusion: "startup_failure" }), wfRun(2), old] }],
    ["only a skipped run is newer", { wf: [skipped, old] }],
    ["another workflow's same-named check", { wf: [wfRun(2, { workflow_id: 2 }), old] }],
    ["the success is older", { wf: [wfRun(0), old] }],
    ["the cancelled run was re-run after the success", { wf: [wfRun(2), { ...old, run_started_at: wfRun(5).run_started_at }] }],
    ["the cancelled run is being re-run", { wf: [wfRun(2), { ...old, status: "in_progress", conclusion: null }] }],
    ["no run has the suite", { wf: [wfRun(2)] }],
    ["two runs have the suite", { wf: [wfRun(2), old, { ...old, id: 9 }] }],
    ["the check has no suite", { wf: [wfRun(2), old] }, hold, [{ ...cancel, check_suite: null }, DEPLOYED]],
    ["the lookup failed", { wfPage: () => ({ error: "HTTP 502" }) }, unread("HTTP 502")],
    ["the lookup's second page failed", { wf: [wfRun(2), old, ...fill], wfPage: (n) => (n === 2 ? { error: "HTTP 502" } : null) }, unread("HTTP 502")],
    ["the lookup was cut", { wfPage: () => ({ json: { total_count: 3, workflow_runs: [wfRun(2), old] } }) }, unread("read 2 of 3 workflow run(s)")],
    ["the lookup has no list", { wfPage: () => ({ json: {} }) }, unread("malformed workflow-run page")],
    ["a run on another commit", { wf: [wfRun(2, { head_sha: "b".repeat(40) }), old] }, unread("workflow run 502 is not on aaaaaaaa")],
    ["a run without a workflow", { wf: [wfRun(2, { workflow_id: undefined }), old] }, unread("workflow run 502 is malformed")],
  ]) {
    const tip = tipStep(runs, opts);
    assert.deepEqual([tip.code, tip.out, tipState([tip]), failed(tip)], [1, ["land completed cancelled", last], "hold", false], why);
  }
  const mixed = tipStep([...checks, tipRun(3, { name: "unit", conclusion: "failure", ...suite(2) })], { wf: [wfRun(2), old] });
  assert.deepEqual(mixed.out, ["unit completed failure", "= tip HOLD aaaaaaaa: 1 not green (1 failure)"], "only the replaced cancel is dropped");
  const deploy = (id, conclusion, n) => tipRun(id, { name: "deploy", conclusion, ...suite(n) }), gone = deploy(1, "cancelled", 1);
  for (const [why, rows] of [["lacks", []], ["skipped", [deploy(2, "skipped", 2)]], ["did not run, though another suite deployed,", [deploy(2, "success", 8)]]]) {
    assert.deepEqual(tipStep([gone, ...rows], { wf: [wfRun(2), old] }).out, ["deploy completed cancelled", hold], `the newer run ${why} deploy`);
  }
  assert.equal(tipStep([gone, deploy(2, "success", 2)], { wf: [wfRun(2), old] }).code, 0, "the newer run deployed");
  let fails = 1;
  const retried = tipStep(checks, { wf: [wfRun(2), old], wfPage: () => (fails-- > 0 ? { error: "HTTP 502" } : null) });
  assert.deepEqual([retried.code, retried.out], [0, []], "one failed lookup is read again");
  assert.ok(!tipStep([tipRun(1), DEPLOYED]).calls.some((c) => c.startsWith("actions/")), "no cancel, no lookup");
});

test("#16207: the train card names a red first and never hides a check named like a verdict", () => {
  const cancel = { conclusion: "cancelled" };
  assert.equal(trainCard([tipStep([tipRun(1, cancel), tipRun(2, cancel), tipRun(3, { conclusion: "failure" }), DEPLOYED])])[1],
    "tip RED: check3 completed failure; check1 completed cancelled (+1)");
  assert.equal(trainCard([tipStep([tipRun(1, { name: "= x\ny", conclusion: "failure" }), tipRun(2, cancel), DEPLOYED])])[1],
    "tip RED: = x y completed failure; check2 completed cancelled");
});

test("#16207: a tip read that fails, is cut or is malformed is a failed step, whatever it did read", () => {
  const red = tipRun(1, { conclusion: "failure" }), full = Array.from({ length: 101 }, (_, i) => tipRun(i + 1));
  const cancel = [tipRun(1, { conclusion: "cancelled" }), ...full.slice(1)];
  const one = (json) => ({ page: () => ({ json }) });
  for (const [why, runs, opts] of [
    ["HTTP 503", [], { page: () => ({ error: "HTTP 503" }) }],
    ["HTTP 502", cancel, { page: (n) => (n === 2 ? { error: "HTTP 502" } : null) }],
    ["read 1 of 2", [], one({ total_count: 2, check_runs: [red] })],
    ["malformed check-run page", [], one({ check_runs: [red] })],
    ["malformed check-run page", [], one(null)],
    ["twice", [], one({ total_count: 2, check_runs: [red, red] })],
    ["is not on aaaaaaaa", [tipRun(1, { head_sha: "b".repeat(40) })], {}],
    ["without an id", [{ name: "x", head_sha: TIP, status: "completed", conclusion: "success" }], {}],
    ["completed with conclusion null", [tipRun(1, { conclusion: null })], {}],
    ["in_progress with conclusion success", [tipRun(1, { status: "in_progress" })], {}],
    ["no check run on the tip yet", [], {}],
    ["total moved from 101 to 102", full, { page: (n) => (n === 2 ? { json: { total_count: 102, check_runs: [tipRun(101)] } } : null) }],
    ["the deploy ref has no sha", [tipRun(1)], { heads: [undefined] }],
  ]) {
    const tip = tipStep(runs, opts);
    assert.equal(tip.code, 1, why);
    assert.equal(tip.out.at(-1).split(": ")[0], "= tip unknown");
    assert.ok(tip.out.at(-1).includes(why), `${tip.out.at(-1)} names ${why}`);
    assert.equal(failed(tip), true, why);
    assert.equal(tipState([tip]), "unread");
    assert.equal(trainCard([tip])[1], "tip unread (exit 1)");
    const sweep = { name: "sweep", code: 0, text: SWEEP };
    assert.equal(codexActions(complete([tip, sweep]))[3], "3. launch nothing: admission unknown (failed: tip)");
    const acts = routineActs(complete([tip, sweep]));
    assert.ok(acts.some((l) => l.includes("deploy tip FAILED ") && l.endsWith(" unknown, not green")) && acts.some((l) => l.endsWith("launch nothing: admission unknown (failed: tip)")));
    assert.equal(cycleVerdict([tip]).code, 3);
  }
});

test("#16207: a launch is offered only from a complete checkpoint, in the act list itself", () => {
  const sweep = { name: "sweep", code: 0, text: SWEEP }, offers = (acts) => acts.filter((l) => /launchable issue|`lane:codex` issue\(s\)/.test(l)).length;
  const both = (rows) => [codexActions(rows), routineActs(rows, "full")];
  for (const acts of both(complete([sweep]))) assert.equal(offers(acts), 1, "green, read whole");
  for (const [name, res] of [["prboard", { code: 4, text: "NEEDS-ORCH #1780 unknown\n= pr-board: 1 open\n" }], ["gates", { code: 0, text: "{" }],
    ["tip", { code: 1, text: "= tip unknown: HTTP 502\n" }], ["sweep", { code: 3, text: sweep.text }]]) {
    for (const acts of both(complete([{ name, ...res }, ...(name === "sweep" ? [] : [sweep])]))) {
      assert.equal(offers(acts), 0, name);
      assert.ok(acts.some((l) => l.includes(name === "sweep" ? "FAILED" : `launch nothing: admission unknown (failed: ${name})`) || l.includes(`failed: ${name}`)), name);
    }
  }
  assert.equal(codexActions(complete([sweep, { name: "stall", code: 3, text: "" }]))[3], "3. launch nothing: admission unknown (failed: stall)");
  assert.equal(codexActions([sweep])[3], "3. launch nothing: admission unknown (not read: tip,bus,prboard,gates,stall,sync,status,needs)", "--only sweep");
  assert.equal(launchGap([sweep]), "not read: tip,prboard,gates,status");
  assert.equal(offers(routineActs([sweep], "full")), 0);
});

test("#16207: the tip read starts over when the list or the head moves under it", () => {
  const next = "c".repeat(40), runs = Array.from({ length: 101 }, (_, i) => tipRun(i + 1, i ? {} : { name: "deploy" }));
  let once = true;
  const shifted = tipStep(runs, { page: (n) => { if (n !== 2 || !once) return null; once = false; return { json: { total_count: 101, check_runs: [tipRun(100)] } }; } });
  assert.deepEqual([shifted.code, shifted.out], [0, []], "the second read is whole");
  const moved = tipStep([tipRun(1, { name: "deploy", head_sha: next })], { heads: [TIP, next] });
  assert.deepEqual([moved.code, moved.out], [0, []], "judged on the new head");
  const racing = tipStep([DEPLOYED], { heads: [TIP, next, TIP, next, TIP, next] });
  assert.deepEqual([racing.code, racing.out], [1, ["= tip unknown: the tip moved from aaaaaaaa to cccccccc"]]);
  const lost = tipStep([DEPLOYED], { heads: [TIP, undefined, TIP, undefined, TIP, undefined] });
  assert.deepEqual([lost.code, lost.out], [1, ["= tip unknown: the deploy ref has no sha"]], "an unread second head proves nothing");
});

test("cycleSteps: the tip step pages check-runs via --tip-read", () => {
  const tip = cycleSteps().find((s) => s.name === "tip");
  assert.deepEqual(tip.args, ["tools/ci/orch-cycle.mjs", "--tip-read"]);
});

// #12081 shepherd blockers: a failed spawn resolves once (error and close both fire); exit 1 with no verdict line fails.
test("failed: exit 1 counts as act lines only with a verdict line; tip only with its HOLD line, last", () => {
  assert.equal(failed({ name: "stall", code: 0, timedOut: false, text: "" }), false);
  assert.equal(failed({ name: "stall", code: 1, timedOut: false, text: "LAND-STALL #1\n= land-stall: 1\n" }), false);
  assert.equal(failed({ name: "stall", code: 1, timedOut: false, text: "TypeError: x is undefined\n    at main" }), true);
  assert.equal(failed({ name: "tip", code: 1, timedOut: false, text: "= x\n" }), true);
  const holdLine = "= tip HOLD aaaaaaaa: 1 not green (1 cancelled)";
  assert.equal(failed({ name: "tip", code: 1, timedOut: false, text: `x completed cancelled\n${holdLine}\n` }), false);
  assert.equal(failed({ name: "tip", code: 1, timedOut: false, text: `${holdLine}\n= tip unknown: HTTP 502\n` }), true);
  assert.equal(failed({ name: "tip", code: 1, timedOut: true, text: `${holdLine}\n` }), true);
  assert.equal(failed({ name: "sync", code: 2, timedOut: false, text: "= x\n" }), true);
  assert.equal(failed({ name: "sync", code: 0, timedOut: true, text: "" }), true);
});

test("run: a command that cannot spawn resolves once with 127, no EBADF", async () => {
  const dir = mkTmpDir("orch-cycle-");
  try {
    const r = await run({ name: "ghost", cmd: "/nonexistent/orch-cycle-no-such-cmd", args: [] }, dir, 5);
    assert.equal(r.code, 127);
    assert.match(r.err, /orch-cycle: .*ENOENT/, "the spawn note goes to the err log");
    assert.equal(failed(r), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("run: a crash on exit 1 with no verdict line is a failure; a timeout is killed", async () => {
  const dir = mkTmpDir("orch-cycle-");
  try {
    const crash = await run({ name: "stall", cmd: process.execPath, args: ["-e", "throw new Error('boom')"] }, dir, 10);
    assert.equal(crash.code, 1);
    assert.equal(failed(crash), true);
    const slow = await run({ name: "slow", cmd: process.execPath, args: ["-e", "setTimeout(() => {}, 60000)"] }, dir, 0.2, { graceS: 0.2 });
    assert.equal(slow.timedOut, true);
    assert.equal(failed(slow), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Retro #11889 R14: the stall check's per-PR gate read is the `gates` step, `pr-board --json` read once for every
// land PR, never one `merge-gate --pr` (60–163 s) each.
test("gates step: pr-board --json, one GATE line per land PR, never merge-gate --pr", () => {
  const steps = cycleSteps(["a.json"]);
  assert.deepEqual(steps.find((s) => s.name === "gates").args, ["tools/ci/pr-board.mjs", "--json", "--sessions", "a.json"]);
  assert.ok(steps.every((s) => !s.args.some((a) => /merge-gate/.test(a))));
  const now = Date.parse("2026-12-15T09:00:00Z");
  const row = (number, extra = {}) => ({ number, land: true, merge: { state: "none", at: null, tip: null, rows: [] }, mergeFlags: [], ...extra });
  const board = (rows) => `${JSON.stringify({ rows }, null, 2)}\n`; // stdout only: stderr is the .err.log (R10 B8)
  const text = board([
    row(12001, { merge: { state: "refused", at: "2026-12-15T08:00:00Z", tip: "abcdef1234", rows: ["config", "ci"] }, mergeFlags: ["REFUSED config,ci"] }),
    row(12002, { merge: { state: "passed", at: "2026-12-15T08:50:00Z", tip: null, rows: [] }, armed: true }),
    row(12003, { land: false }),
  ]);
  const lines = gateLines(text, { now });
  assert.match(lines[0], /^GATE #12001 refused \S+ @abcdef12 rows=config,ci \| REFUSED config,ci$/);
  assert.match(lines[1], /^GATE #12002 passed \S+ \| armed$/);
  assert.deepEqual(lines.slice(2), ["= gates 2 land PR(s) (1 flagged)"], "a PR without land gets no line");
  assert.equal(actLines("gates", text).at(-1), "= gates 2 land PR(s) (1 flagged)");
  const many = board(Array.from({ length: 6 }, (_, i) => row(i + 1)));
  assert.equal(gateLines(many, { max: 3, now })[3], "… 3 more in the log");
});

test("failed: the gates step fails on unreadable JSON or any non-zero exit", () => {
  const ok = `${JSON.stringify({ rows: [] }, null, 2)}\n`;
  assert.equal(failed({ name: "gates", code: 0, timedOut: false, text: ok }), false);
  assert.equal(failed({ name: "gates", code: 0, timedOut: false, text: "TypeError: boom" }), true);
  assert.equal(failed({ name: "gates", code: 1, timedOut: false, text: ok }), true);
  assert.equal(failed({ name: "gates", code: 4, timedOut: false, text: ok }), true);
});

// D-083 (#12917): `--host codex`, one Codex checkpoint as one background job; GitHub is its whole bus.
test("--host codex: the checkpoint steps read no sessions pages; --list prints them; bad hosts and pages are usage errors", async () => {
  const steps = codexSteps();
  assert.deepEqual(steps.map((s) => s.name), ["tip", "bus", "prboard", "gates", "stall", "sync", "status", "sweep", "needs"]);
  assert.deepEqual(["bus", "sweep", "needs"].map((n) => steps.find((s) => s.name === n).args),
    [["tools/ci/orch-restore.mjs", "--bus-only", "--host", "codex"], ["tools/ci/ready-sweep.mjs"], ["tools/ci/orch-restore.mjs", "--needs-only"]]);
  assert.deepEqual(steps.filter((s) => s.args.includes("--sessions")), []);
  assert.deepEqual(stepsFor("claude", ["a.json"]), cycleSteps(["a.json"]));
  const seen = [];
  const log = console.log, err = console.error;
  console.log = (m) => seen.push(String(m)); console.error = (m) => seen.push(String(m));
  try {
    assert.equal(await main(["--host", "codex", "--list"]), 0);
    assert.deepEqual(seen[0].split("\n").map((l) => l.split(":")[0]), steps.map((s) => s.name));
    assert.equal(await main(["--host", "grok"]), 2);
    assert.equal(await main(["--host", "codex", "--sessions", "a.json"]), 2, "a Codex thread has no list_sessions pages");
  } finally { console.log = log; console.error = err; }
});

test("--host codex codexActions: GitHub-only actions, the launch tool named, a queue hold launches nothing", () => {
  const head = "### codex checkpoint (D-083: GitHub is the bus; no create_session, send_message or send_later)";
  const tick = "5. next checkpoint: Bryce types `tick` (no timer on Codex)";
  assert.equal(CODEX_LAUNCH, "node tools/ci/codex-launch.mjs");
  assert.deepEqual(codexActions(complete([
    { name: "bus", text: "BUS-PENDING 301 ASK grok:DAD → codex https://x\n= orch-restore: bus.json; 1 unmatched bus request(s) for codex\n" },
    { name: "prboard", text: "#12900 RED owner live\n= pr-board 1 PR\n" },
    { name: "sweep", text: "LAUNCHABLE #12900 — z\nRESERVED #12917 lane:codex (that host launches it, not Claude) — a\nRESERVED #12918 lane:codex (x) — b\nRESERVED #12919 lane:cursor (x) — c\n= ready-sweep: 2\n" },
    { name: "needs", text: "NEEDS #1 pick https://x — decision: A\n= orch-restore needs: 1 item(s)\n" },
  ])), [head,
    "1. ACK 1 bus request(s) on #8679: one ```bus block each (FROM: codex:<this thread>, KIND: ACK, an `ACK-ID: <id>` line), after acting on it",
    "2. 1 PR line(s) above: a red on a live owner's head is the owner's; steer on GitHub (an `orchestrator:` PR comment or the Hand-off `next:`), adopt only by steward lease.md",
    "3. 2 `lane:codex` issue(s) (#12917, #12918), admit 3: launch up to 2, attended or not (D-#16371), each through `node tools/ci/codex-launch.mjs reserve`, then park, bind and deliver once. Verify before edits and pushes. Never retry an unclear result",
    "4. 1 Needs item(s): ONE list in Bryce's chat while he is chatting here (links + the exact `decision:` line), else `needs-decision` + one comment",
    tick]);
  assert.equal(codexActions(complete([{ name: "sweep", text: "= ready-sweep: hold — 40 queued\nRESERVED #1 lane:codex (x) — x\n" }]))[3], "3. launch nothing: ready-sweep reads a queue hold");
  assert.deepEqual(codexActions(complete([])), [head, "1. bus #8679: no request to codex awaits an ACK", "2. PRs: nothing to act on",
    "3. launch: no `lane:codex` issue ready", "4. Needs: none listed", tick]);
  assert.deepEqual(actLines("sweep", "noise\nLAUNCHABLE #3 — y\n= ready-sweep: 1"), ["LAUNCHABLE #3 — y", "= ready-sweep: 1"]);
});

test("#16371: admit 0, admit ?, an unread ledger or a queue hold launches no Codex worker; admit N caps it", () => {
  const sweep = { name: "sweep", code: 0, text: `${SWEEP}RESERVED #9 lane:codex (x) — c\n` };
  const at = (status, more = []) => codexActions(complete([...more, ...(more.length ? [] : [sweep]), { name: "status", code: 0, text: status }]))[3];
  assert.match(at("admit 1 (x)\n"), /^3\. 2 `lane:codex` issue\(s\) \(#8, #9\), admit 1: launch up to 1,/);
  for (const [name, status, want] of [
    ["admit 0", "admit 0 (1 merges/h over 6 h)\n", "admit 0"],
    ["admit ?", "admit ? (pr-board.json is missing or unreadable)\n", "admit ? (status-board printed no number)"],
    ["no admit line", "TRAIN none\n", "admit ? (status-board printed no number)"],
    ["unread ledger", `${ADMIT}codex admit ? (admission ledger missing or unread): no Codex launch\n`, "codex admit ? (admission ledger missing or unread)"],
  ]) assert.equal(at(status), `3. launch nothing: ${want}`, name);
  assert.equal(at(ADMIT, [{ ...sweep, text: `= ready-sweep: hold — 40 queued\n${sweep.text}` }]), "3. launch nothing: ready-sweep reads a queue hold");
  assert.equal(codexActions(complete([sweep, { name: "status", code: 4, text: ADMIT }]))[3], "3. launch nothing: admission unknown (failed: status)");
  assert.equal(codexActions(complete([{ ...sweep, text: "LAUNCHABLE #7 — a\n" }]))[3], "3. launch: no `lane:codex` issue ready", "a Claude issue is not Codex's");
});

// Retro R10 B8 (#13426): a degraded-read note on stderr holding a `{` made the gates JSON read start at the note.
test("run: stdout and stderr go to separate logs; the gates JSON reads stdout only", async () => {
  const dir = mkTmpDir("orch-cycle-");
  try {
    const json = JSON.stringify({ rows: [{ number: 7, land: true, merge: { state: "passed", at: null, tip: null, rows: [] }, mergeFlags: [] }] });
    const r = await run({ name: "gates", cmd: process.execPath, args: ["-e", `console.error("{degraded: pulls page 2 HTTP 502}"); console.log(${JSON.stringify(json)})`] }, dir, 10);
    assert.equal(r.code, 0);
    assert.equal(r.err, "{degraded: pulls page 2 HTTP 502}\n");
    assert.equal(fs.readFileSync(r.errLog, "utf8"), r.err);
    assert.equal(r.errLog, path.join(dir, "gates.err.log"));
    assert.equal(r.text, `${json}\n`, "stdout holds only the JSON");
    assert.deepEqual(gateLines(r.text).at(-1), "= gates 1 land PR(s) (0 flagged)");
    assert.equal(failed(r), false);
    // A crash's trace is on stderr: still a failure, and the summary shows its tail.
    const crash = await run({ name: "stall", cmd: process.execPath, args: ["-e", "throw new Error('boom')"] }, dir, 10);
    assert.equal(failed(crash), true);
    assert.equal(summarize(crash).split("\n")[1], `stderr (${path.join(dir, "stall.err.log")}):`);
    // A verdict line printed on stderr still counts as the step's verdict.
    assert.equal(failed({ name: "sync", code: 1, timedOut: false, text: "", err: "= needs-sync 2 to act\n" }), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Retro R10 B5: the FULL / LIGHT routine's own reads as one background job, then a numbered act list.
test("--routine: FULL adds reap, child-health, ready-sweep, queue-depth to the cycle steps; LIGHT drops reap and sweep", async () => {
  const full = routineSteps("full", { sessions: ["a.json", "b.json"], triggers: "t.json", blocks: "c.json" });
  const cycle = cycleSteps(["a.json", "b.json"]), own = full.slice(cycle.length);
  assert.deepEqual(full.slice(0, cycle.length), cycle, "a superset of the plain job");
  assert.deepEqual(own.map((s) => s.name), ["reap", "health", "sweep", "queue"]);
  assert.deepEqual(own[0].args, ["tools/ci/brief.mjs", "reap", "--triggers", "t.json", "--blocks", "c.json", "--sessions", "a.json"]);
  assert.deepEqual(own[1].args, ["tools/ci/child-health.mjs", "--sessions", "a.json", "--sessions", "b.json", "--blocks", "c.json", "--triggers", "t.json"]);
  assert.deepEqual(routineSteps("light", { sessions: ["a.json"] }).map((s) => s.name), [...cycle.map((s) => s.name), "health", "queue"]);
  const err = console.error, log = console.log, seen = [];
  console.error = (m) => seen.push(String(m)); console.log = (m) => seen.push(String(m));
  try {
    assert.equal(await main(["--routine", "full", "--sessions", "a.json"]), 2, "FULL needs --triggers");
    assert.equal(await main(["--routine", "light"]), 2, "a routine needs --sessions");
    assert.equal(await main(["--routine", "hourly"]), 2);
    assert.equal(await main(["--routine", "light", "--host", "codex", "--sessions", "a.json"]), 2);
    seen.length = 0;
    assert.equal(await main(["--routine", "light", "--sessions", "a.json", "--list"]), 0);
    assert.deepEqual(seen[0].split("\n").map((l) => l.split(":")[0]), [...cycle.map((s) => s.name), "health", "queue"]);
  } finally { console.error = err; console.log = log; }
});

test("--routine never runs status without gates in the same job, and status waits for this job's board (#15579)", async () => {
  const dir = mkTmpDir("orch-cycle-routine-"), err = console.error, seen = [];
  try {
    for (const kind of ["full", "light"]) {
      const steps = routineSteps(kind, { sessions: ["a.json"], triggers: "t.json" }), names = steps.map((s) => s.name);
      assert.equal(new Set(names).size, names.length, `${kind}: each step runs once (one log per name)`);
      const file = path.join(dir, kind, "pr-board.json"), doc = JSON.stringify({ rows: [] });
      let boardAtStatus = null;
      const runStep = async (s) => {
        if (s.name === "status") boardAtStatus = fs.existsSync(file);
        if (s.name === "gates") await new Promise((r) => setTimeout(r, 10));
        return { name: s.name, code: 0, text: s.name === "gates" ? doc : "" };
      };
      await runAll(steps, dir, 5, { runStep, boardFile: file });
      assert.equal(boardAtStatus, true, `${kind}: status starts after gates saved its board`);
    }
    console.error = (m) => seen.push(String(m));
    assert.equal(await main(["--routine", "light", "--sessions", "a.json", "--only", "queue,status", "--dir", dir]), 2);
    assert.match(seen[0], /status only with gates/);
  } finally { console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});

test("routineActs: one numbered act per line to act on; a failed step says so instead of acting", () => {
  const ok = (name, text) => ({ name, code: 0, timedOut: false, text, err: "", log: `d/${name}.log` });
  const acts = routineActs(complete([
    ok("reap", "keep trig_s — bound to the newest block's sentinel: session_s\ndisable trig_old (LIGHT) — recurring\n= routines 3/4 armed (x)\n= brief reap — 1 trigger(s) to disable\n"),
    { ...ok("health", "= child-health: 4 children, 1 dead, 1 PR\nDEAD session_x quota\nPARK     #12 owner session_x (quota) → add needs-owner\nSENTINEL-NONE — 2 open land PRs → launch\n"), code: 1 },
    ok("sweep", "LAUNCHABLE #5 — a\nLAUNCHABLE #6 — b\n= ready-sweep: 2\n"),
    ok("queue", "= queue hold (30 Linux jobs in flight / 20)\n"),
    ok("status", "= status-board written\n"),
  ]), "full");
  assert.deepEqual(acts, ["### act list (--routine full)",
    "1. update_trigger enabled:false trig_old (log it) — disable trig_old (LIGHT) — recurring",
    "2. routines 3/4 armed (x): re-create the missing routine(s) (routines.md), then record their ids in the block",
    "3. DEAD session_x quota",
    "4. PARK     #12 owner session_x (quota) → add needs-owner",
    "5. SENTINEL-NONE — 2 open land PRs → launch",
    "6. 2 launchable issue(s): launch per orchestrator-brief §Launch precedence, each logged with board-log.mjs --launch",
    "7. queue hold (30 Linux jobs in flight / 20) — informational: nothing holds a push on it",
    "8. publish scratch/orch/status/board.html to the status page URL (orchestrator-brief §Status page)"]);
  const light = routineActs([{ name: "health", code: 3, timedOut: false, text: "", err: "child-health: HTTP 502", log: "d/health.log" }, ok("queue", "= queue ok\n")], "light");
  assert.deepEqual(light, ["### act list (--routine light)", "1. child-health FAILED (exit 3; read d/health.log)", "2. status-board not run"]);
  assert.equal(routineActs([ok("reap", "= routines 4/4 armed (x)\n= brief reap — 0\n"), ok("sweep", "= ready-sweep: hold — 40 queued\nLAUNCHABLE #1 — x\n")], "full")[2],
    "2. launch nothing: ready-sweep reads a queue hold");
});

// Retro R10 B11: list_sessions pages merged once on disk, so a cycle never carries each page's JSON in context.
test("--save-sessions: pages merged and deduped by id, saved under artifacts/tmp/orch/launch, counts printed", () => {
  const p1 = { data: [{ id: "session_a", status_bucket: "working", tags: ["apex:task-pr-sentinel-3"] }, { id: "session_b", status_bucket: "completed" }] };
  const p2 = [{ id: "session_b", status_bucket: "working" }, { id: "session_c", status_bucket: "failed" }, { title: "no id" }];
  const { rows, dup } = mergeSessionPages([p1, p2]);
  assert.deepEqual([rows.map((r) => r.id), dup], [["session_a", "session_b", "session_c"], 1]);
  assert.equal(rows[1].status_bucket, "completed", "the first (newest) page's copy wins");
  assert.equal(sessionCounts(rows, { dup, pages: 2 }), "= sessions 3 from 2 page(s), 1 duplicate(s) dropped: working 1, completed 1, failed 1; fleet Sentinel 1");
  const dir = mkTmpDir("orch-cycle-");
  try {
    const f1 = path.join(dir, "p1.json"), f2 = path.join(dir, "p2.json");
    fs.writeFileSync(f1, JSON.stringify(p1)); fs.writeFileSync(f2, JSON.stringify(p2));
    const out = [];
    assert.equal(saveSessions([f1, f2], { now: new Date("2026-12-18T02:00:00Z"), outDir: dir, log: (l) => out.push(l) }), 0);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "sessions-2026-12-18T02-00-00-000Z.json"), "utf8"));
    assert.deepEqual(saved.data.map((r) => r.id), ["session_a", "session_b", "session_c"]);
    assert.equal(out[1], "= sessions 3 from 2 page(s), 1 duplicate(s) dropped: working 1, completed 1, failed 1; fleet Sentinel 1");
    const err = console.error; console.error = () => {};
    try { assert.equal(saveSessions([path.join(dir, "missing.json")], { outDir: dir, log: () => {} }), 2); } finally { console.error = err; }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #13328: Bryce's /train — the train step and the ≤ 6-line card.
import { trainSteps, trainCard } from "../../tools/ci/orch-cycle.mjs";
test("trainSteps: tip, train, stall, status with a --since snapshot under the dir", () => {
  const s = trainSteps("artifacts/logs/x");
  assert.deepEqual(s.map((x) => x.name), ["tip", "train", "stall", "status"]);
  assert.deepEqual(s[3].args.slice(-2), ["--since", path.join("artifacts/logs/x", "train-since.json")]);
  assert.ok(cycleSteps().some((x) => x.name === "train" && x.args[0] === "tools/ci/train-status.mjs"));
});
test("trainCard: URL first, ≤ 6 lines, ≤ 3 stalls, unchanged-since wins over NEXT", () => {
  const r = (name, text) => ({ name, text });
  const card = trainCard([
    r("tip", "CI (fast) completed failure\nPages completed failure\nX completed failure"),
    r("train", "train #900 [open] train/a head 1234567 base 7654321\ncars (2): #1@aaa #2@bbb\nCI on head: 9 check run(s) — 8 success, 1 failed, 0 skipped, 0 running"),
    r("stall", "LAND-STALL #1 a\nTRAIN-IDLE b\nSTALE-GATE #2 c\nTIP-RED d\n= land-stall 4"),
    r("status", "TRAIN x\nBLOCKER y\nNEXT nothing for you · asks 0\nunchanged since Dec 17, 1:00 PM Pacific"),
  ]);
  assert.equal(card[0], "https://github.com/brycejmurrin/f1-game/pull/900");
  assert.match(card[1], /^tip RED: CI \(fast\) completed failure; Pages completed failure \(\+1\)$/);
  assert.match(card[2], /^train #900 .* · ci 9 check run/);
  assert.equal(card.length, 6);
  assert.equal(card.at(-1), "LAND-STALL #1 a".length && card.at(-1)); // stalls fill to the cap
  const quiet = trainCard([r("tip", ""), r("train", "no train/ PR found"), r("stall", ""), r("status", "NEXT nothing for you · asks 0")]);
  assert.deepEqual(quiet, ["https://github.com/brycejmurrin/f1-game/commits/claude/f1-game-project-26h3ng", "tip green", "no train/ PR found", "NEXT nothing for you · asks 0"]);
  const same = trainCard([r("tip", ""), r("train", ""), r("stall", ""), r("status", "NEXT a\nunchanged since 1 PM Pacific")]);
  assert.equal(same.at(-1), "unchanged since 1 PM Pacific");
});
test("--train refuses --only, --sessions and --host codex (exit 2)", async () => {
  assert.equal(await main(["--train", "--only", "tip"]), 2);
  assert.equal(await main(["--train", "--host", "codex"]), 2);
});
test("actLines keeps the train status lines", () => {
  const text = "probes [inspect] base success run 70 #11@11111111 failure run 71";
  assert.deepEqual(actLines("train", text), [text]);
  assert.equal(trainCard([{ name: "train", text: "train #5 [red]\n" + text }])[2], "train #5 [red] · " + text);
  assert.deepEqual(actLines("train", "train #5 [open] x\nnoise\ncars (1): #1@a\nCI on head: 1\ngate: success"), ["train #5 [open] x", "cars (1): #1@a", "CI on head: 1", "gate: success"]);
});

// #15021 (hunt #15012 R25, R28, R29, R27, R30, R31): the cycle's reads said green, zero or "re-home" from a read that failed.
import { saveBoard, runAll } from "../../tools/ci/orch-cycle.mjs";
test("R25: a tip step that timed out or failed with no output is unread, never green", () => {
  const dead = { name: "tip", code: null, secs: 900, timedOut: true, text: "", err: "", log: "d/tip.log" };
  assert.equal(summarize(dead), "### tip exit=TIMEOUT 900s → d/tip.log\n(tip unread: timed out with no output)");
  assert.equal(summarize({ ...dead, code: 1, timedOut: false }), "### tip exit=1 900s → d/tip.log\n(tip unread: exit 1 with no output)");
  assert.equal(summarize({ ...dead, code: 0, timedOut: false }).split("\n")[1], "(tip green)");
  const card = (tip) => trainCard([tip, { name: "train", text: "no train/ PR found" }, { name: "stall", text: "" }, { name: "status", text: "NEXT a" }])[1];
  assert.equal(card(dead), "tip unread (exit TIMEOUT)");
  assert.equal(card({ ...dead, code: 1, timedOut: false, err: "gh: HTTP 502" }), "tip unread (exit 1)");
  assert.equal(card({ ...dead, code: 0, timedOut: false }), "tip green");
  assert.equal(trainCard([{ name: "train", text: "" }])[1], "tip unread");
});

test("actLines: the = tallies survive the cap", () => {
  const rows = Array.from({ length: 30 }, (_, i) => `UNCOVERED #${i} (no owner) → re-home`);
  const out = actLines("prboard", [...rows, "#9 draft ci=success → WAIT", "= pr-board: 80 open", "= coverage 80 open: owner 40, sentinel 9, shepherd 1, foreign 0; uncovered 30: #0 #1"].join("\n"));
  assert.equal(out.length, 23);
  assert.deepEqual(out.slice(19), ["UNCOVERED #19 (no owner) → re-home", "… 10 more in the log", "= pr-board: 80 open", "= coverage 80 open: owner 40, sentinel 9, shepherd 1, foreign 0; uncovered 30: #0 #1"]);
  assert.deepEqual(actLines("prboard", "UNCOVERED #5 (owner gone)\n#9 draft → WAIT\n"), ["UNCOVERED #5 (owner gone)"]);
});

test("R29: --save-sessions refuses an error object (exit 3, nothing saved) and carries has_more", () => {
  const dir = mkTmpDir("orch-cycle-r29-");
  const err = console.error; const said = []; console.error = (l) => said.push(l);
  try {
    const good = path.join(dir, "p1.json"), bad = path.join(dir, "p2.json"), out = path.join(dir, "out");
    fs.writeFileSync(good, JSON.stringify({ data: [{ id: "session_a", status_bucket: "working" }], has_more: true }));
    fs.writeFileSync(bad, JSON.stringify({ error: "rate limited" }));
    assert.deepEqual(mergeSessionPages([{ error: "x" }, null, { data: [] }]).bad, [0, 1]);
    assert.equal(saveSessions([good, bad], { outDir: out, log: () => {} }), 3);
    assert.equal(fs.existsSync(out), false, "nothing saved");
    assert.deepEqual(said, [`orch-cycle: --save-sessions: ${bad}: not a list_sessions page (no data[] or sessions[]; error: rate limited); nothing saved`]);
    const lines = [];
    assert.equal(saveSessions([good], { now: new Date("2026-12-25T02:00:00Z"), outDir: out, log: (l) => lines.push(l) }), 0);
    assert.equal(lines[1], "= sessions 1 from 1 page(s), 0 duplicate(s) dropped: working 1; has_more: older page(s) NOT saved (a session past them reads as gone)");
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, "sessions-2026-12-25T02-00-00-000Z.json"), "utf8")).has_more, true);
    // A last page (has_more false) among them: the set is whole.
    assert.equal(mergeSessionPages([{ data: [], has_more: true }, { data: [], has_more: false }]).more, false);
    assert.equal(mergeSessionPages([[{ id: "a" }]]).more, false);
  } finally { console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});

test("R27: the cycle saves its gates board before status reads it; a cut or timed-out document is not saved", async () => {
  const dir = mkTmpDir("orch-cycle-r27-");
  try {
    const file = path.join(dir, "orch", "pr-board.json"), doc = JSON.stringify({ rows: [{ number: 1, land: true }] });
    const order = [];
    const runStep = async (s) => { order.push(`start ${s.name}${s.name === "status" ? ` board=${fs.existsSync(file)}` : ""}`); if (s.name === "gates") await new Promise((r) => setTimeout(r, 20)); return { name: s.name, code: 0, text: s.name === "gates" ? doc : "" }; };
    const res = await runAll([{ name: "tip" }, { name: "gates" }, { name: "status" }], dir, 5, { runStep, boardFile: file });
    assert.deepEqual(res.map((r) => r.name), ["tip", "gates", "status"]);
    assert.deepEqual(order, ["start tip", "start gates", "start status board=true"]);
    assert.equal(fs.readFileSync(file, "utf8"), doc);
    assert.equal(saveBoard({ text: "{\"rows\": [", code: 0 }, file), false);
    assert.equal(saveBoard({ text: doc, code: null, timedOut: true }, file), false);
    assert.equal(saveBoard({ text: "{}", code: 0 }, file), false);
    assert.equal(fs.readFileSync(file, "utf8"), doc, "a bad read leaves the last good board");
    // No gates step (--train): status runs beside the rest.
    order.length = 0;
    await runAll([{ name: "tip" }, { name: "status" }], dir, 5, { runStep, boardFile: path.join(dir, "none.json") });
    assert.deepEqual(order, ["start tip", "start status board=true"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#15579: routines.md prescribes one orch-cycle job per cycle and no survey subagent in FULL step 3", () => {
  const page = fs.readFileSync(new URL("../../.claude/skills/dispatcher/references/routines.md", import.meta.url), "utf8");
  const jobs = [...page.replace(/\s+/g, " ").matchAll(/`node tools\/ci\/orch-cycle\.mjs ([^`]*)`/g)].map((m) => m[1])
    .filter((a) => !/^--(tip-read|save-sessions)\b/.test(a));
  assert.equal(jobs.length, 1, jobs.join(" | "));
  assert.match(jobs[0], /^--routine full\|light --sessions /);
  const full = page.slice(page.indexOf("## FULL"), page.indexOf("## LIGHT"));
  const step3 = /^3\. [\s\S]*?(?=^4\. )/m.exec(full)[0];
  assert.doesNotMatch(step3, /subagent|survey/i);
  assert.match(step3, /prboard\.log/);
  for (const act of ["CONTINUE PR", "rerun_failed_jobs", "config-ok", "needs-decision", "--taps"]) assert.ok(step3.includes(act), `step 3 keeps ${act}`);
});

test("R30/R31: routines.md confirms an uncovered PR before re-homing, and reads the tip and the label GET fail-closed", () => {
  const page = fs.readFileSync(new URL("../../.claude/skills/dispatcher/references/routines.md", import.meta.url), "utf8");
  const step = (n, from) => { const body = page.slice(page.indexOf(from)); const m = new RegExp(`^${n}\\. [\\s\\S]*?(?=^\\d+\\. |^## )`, "m").exec(body); return m ? m[0] : ""; };
  const tip = step(4, "## Both cycles start"), cover = step(6, "## Both cycles start"), req = step(2, "## REQUESTS");
  const has = (text, phrase) => text.replace(/\s+/g, " ").split(phrase).length - 1;
  assert.deepEqual({ tipRead: has(tip, "`node tools/ci/orch-cycle.mjs --tip-read`"), bareGreen: has(tip, "(no line = green"),
    confirm: has(cover, "only after `node tools/ci/pr-line.mjs <n>` confirms it"), failedGet: has(req, "or the GET failed"), onlyWhen: has(req, "only when it lists any") },
  { tipRead: 1, bareGreen: 0, confirm: 1, failedGet: 1, onlyWhen: 0 });
});
