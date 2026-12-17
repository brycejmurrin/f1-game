// orch-cycle.mjs: the parallel cycle-read steps, the act-line filter, the summary and the usage paths (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import path from "node:path";
import { cycleSteps, actLines, gateLines, summarize, main, failed, run, sessionPages } from "../../tools/ci/orch-cycle.mjs";

test("cycleSteps: the routine reads, every sessions page passed to each pr-board read", () => {
  const steps = cycleSteps(["a.json", "b.json"]);
  assert.deepEqual(steps.map((s) => s.name), ["tip", "bus", "prboard", "stall", "gates", "carry", "sync", "deploy", "status"]);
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
    assert.equal(seen[0].split("\n").length, 9);
    assert.equal(await main(["--bogus"]), 2);
    assert.equal(await main(["--only", "nope"]), 2);
    assert.equal(await main(["--timeout", "0"]), 2);
  } finally { console.log = log; console.error = err; }
});

// #12081 shepherd blockers: a failed spawn resolves once (error and close both fire); exit 1 with no verdict line fails.
test("failed: exit 1 counts as act lines only with a verdict line; tip fails on any non-zero exit", () => {
  assert.equal(failed({ name: "stall", code: 0, timedOut: false, text: "" }), false);
  assert.equal(failed({ name: "stall", code: 1, timedOut: false, text: "LAND-STALL #1\n= land-stall: 1\n" }), false);
  assert.equal(failed({ name: "stall", code: 1, timedOut: false, text: "TypeError: x is undefined\n    at main" }), true);
  assert.equal(failed({ name: "tip", code: 1, timedOut: false, text: "= x\n" }), true);
  assert.equal(failed({ name: "sync", code: 2, timedOut: false, text: "= x\n" }), true);
  assert.equal(failed({ name: "sync", code: 0, timedOut: true, text: "" }), true);
});

test("run: a command that cannot spawn resolves once with 127, no EBADF", async () => {
  const dir = mkTmpDir("orch-cycle-");
  try {
    const r = await run({ name: "ghost", cmd: "/nonexistent/orch-cycle-no-such-cmd", args: [] }, dir, 5);
    assert.equal(r.code, 127);
    assert.match(r.text, /orch-cycle: .*ENOENT/);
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
  const board = (rows) => `pr-board: degraded note on stderr\n${JSON.stringify({ rows }, null, 2)}\n`;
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
