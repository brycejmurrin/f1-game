// orch-cycle.mjs: the parallel cycle-read steps, the act-line filter, the summary and the usage paths (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cycleSteps, actLines, summarize, main, failed, run } from "../../tools/ci/orch-cycle.mjs";

test("cycleSteps: the routine reads, sessions passed to pr-board only", () => {
  const steps = cycleSteps(["a.json", "b.json"]);
  assert.deepEqual(steps.map((s) => s.name), ["tip", "bus", "prboard", "stall", "carry", "sync", "deploy", "status"]);
  const pr = steps.find((s) => s.name === "prboard");
  assert.deepEqual(pr.args.slice(-4), ["--sessions", "a.json", "--sessions", "b.json"]);
  assert.ok(steps.filter((s) => s.name !== "prboard").every((s) => !s.args.includes("--sessions")));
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
    assert.equal(seen[0].split("\n").length, 8);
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-cycle-"));
  try {
    const r = await run({ name: "ghost", cmd: "/nonexistent/orch-cycle-no-such-cmd", args: [] }, dir, 5);
    assert.equal(r.code, 127);
    assert.match(r.text, /orch-cycle: .*ENOENT/);
    assert.equal(failed(r), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("run: a crash on exit 1 with no verdict line is a failure; a timeout is killed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-cycle-"));
  try {
    const crash = await run({ name: "stall", cmd: process.execPath, args: ["-e", "throw new Error('boom')"] }, dir, 10);
    assert.equal(crash.code, 1);
    assert.equal(failed(crash), true);
    const slow = await run({ name: "slow", cmd: process.execPath, args: ["-e", "setTimeout(() => {}, 60000)"] }, dir, 0.2, { graceS: 0.2 });
    assert.equal(slow.timedOut, true);
    assert.equal(failed(slow), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
