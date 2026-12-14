// orch-cycle.mjs: the parallel cycle-read steps, the act-line filter, the summary and the usage paths (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cycleSteps, actLines, summarize, main } from "../../tools/ci/orch-cycle.mjs";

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
