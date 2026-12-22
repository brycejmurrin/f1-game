// tools/track/audit-circuit.cjs — the float check's verdict is the COUNT against
// the baseline cap, not float-audit's exit code.
//
// float-audit exits 1 on ANY floating cluster, so `ok: r.status === 0 && n <= cap`
// could never pass for a circuit whose cap is non-zero: madrid, donington and
// mexico (cap 2, measured 2) printed `float:FAIL 2 unsupported floating
// cluster(s), cap 2` and the circuit's overall `ok:false` (hunt F10,
// 2026-10-10). A genuine tool failure (spawn error, usage exit 2, a crash with
// no JSON) must still fail.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeJob } from "../../tools/shot/shot-jobs.mjs";

const require = createRequire(import.meta.url);
const AC = require("../../tools/track/audit-circuit.cjs");
const GA = require("../../tools/track/ground-audit.cjs");

test("audit CLI rejects empty, inherited, missing and unknown check selections before execution", (t) => {
  t.mock.method(console, "error", () => {});
  for (const args of [
    ["monza", "--checks", ""], ["monza", "--checks", ", ,"],
    ["monza", "--checks", "toString"], ["monza", "--checks", "__proto__"],
    ["monza", "--checks"], ["monza", "--checks", "--json"],
    ["monza", "--cheks", "verify"], ["monza", "spa", "--checks", "verify"],
    ["--checks", "verify"],
  ]) assert.equal(AC.main(args), 2, JSON.stringify(args));
});

test("audit CLI runs the selected check with options before the circuit and equals syntax", (t) => {
  const ids = [], output = [];
  t.mock.method(AC.CHECKS, "verify", (id) => { ids.push(id); return { ok: true, ms: 0 }; });
  t.mock.method(console, "log", (line) => output.push(line));
  assert.equal(AC.main(["--checks=verify", "--json", "monza"]), 0);
  assert.deepEqual(ids, ["monza"]);
  const result = JSON.parse(output[0]);
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.checks), ["verify"]);
});

test("float verdict: floaters equal to the cap pass despite float-audit exiting 1", () => {
  assert.equal(AC.floatOk({ status: 1, error: null }, 2, 2), true);
  assert.equal(AC.floatOk({ status: 1, error: null }, 1, 2), true);
  assert.equal(AC.floatOk({ status: 0, error: null }, 0, 0), true);
});

test("float verdict: over the cap, or no cap, still fails", () => {
  assert.equal(AC.floatOk({ status: 1, error: null }, 3, 2), false);
  assert.equal(AC.floatOk({ status: 1, error: null }, 1, 0), false, "a circuit missing from the baseline reads as cap 0");
});

test("float verdict: a real tool error fails whatever the count says", () => {
  assert.equal(AC.floatOk({ status: 2, error: null }, 0, 2), false, "usage exit");
  assert.equal(AC.floatOk({ status: null, error: "spawn ENOENT" }, 0, 2), false, "spawn error");
  assert.equal(AC.floatOk({ status: 1, error: null }, null, 2), false, "exit 1 with no JSON is a crash, not a floater count");
});

test("CHECKS.float on a real circuit: ok is exactly count <= cap", () => {
  // A circuit with a non-zero cap is the case the exit-code verdict got wrong.
  const caps = JSON.parse(fs.readFileSync(new URL("../../tools/track/float-baseline.json", import.meta.url), "utf8"));
  const id = caps.mexico > 0 ? "mexico" : Object.keys(caps).find((k) => caps[k] > 0);
  assert.ok(id, "float-baseline.json carries at least one non-zero cap");
  const res = AC.CHECKS.float(id);
  assert.notEqual(res.floating, null, "float-audit produced JSON");
  assert.equal(res.ok, res.floating <= res.cap, `${id}: ${res.summary}`);
});

test("CHECKS.ground: a missing baseline row is cap 0, matching ground-audit --gate", () => {
  // Hunt 2026-10-10: audit-circuit treated absent rows as "no cap" (always ok)
  // while ground-audit --gate reads cap 0 — hungaroring flatCoplanar 1 slipped.
  // Run the real check against a baseline with hungaroring's rows removed: the
  // circuit's real counts must then read as over a cap of 0.
  const BASE = "scenery-audit-baseline.json";
  const real = JSON.parse(fs.readFileSync(new URL(`../../tests/data/${BASE}`, import.meta.url), "utf8"));
  assert.ok(real.flatCoplanar?.hungaroring > 0, "fixture: hungaroring carries a non-zero flatCoplanar cap");
  const stub = {};
  for (const [k, rows] of Object.entries(real))
    stub[k] = rows && typeof rows === "object" ? Object.fromEntries(Object.entries(rows).filter(([id]) => id !== "hungaroring")) : rows;
  const orig = fs.readFileSync;
  fs.readFileSync = function patched(file, ...rest) {
    return String(file).endsWith(BASE) ? JSON.stringify(stub) : orig.call(this, file, ...rest);
  };
  let res;
  try { res = AC.CHECKS.ground("hungaroring"); } finally { fs.readFileSync = orig; }
  assert.equal(res.ok, false, `absent baseline row must fail, got: ${res.summary}`);
  assert.ok(res.over.some((o) => /^flatCoplanar: [1-9]\d* > baseline 0$/.test(o)), `over: ${res.over.join(", ")}`);
});

test("CHECKS.ground: a new flagged id fails at a flat count, matching ground-audit --gate's named rows", (t) => {
  // #11422 T3: one named offender fixed and another added keeps every count at its
  // cap; the check compared counts only and said ok while ground-audit --gate failed.
  const base = JSON.parse(fs.readFileSync(new URL("../../tests/data/scenery-audit-baseline.json", import.meta.url), "utf8"));
  const id = Object.keys(base.named.buried).find((k) => base.named.buried[k].length > 0);
  assert.ok(id, "fixture: some circuit carries named buried rows");
  const named = (c) => ((base.named[c] || {})[id] || []).slice();
  const row = (swap) => {
    const ids = Object.fromEntries(GA.CHECKS.map((c) => [c, named(c)]));
    if (swap) ids.buried[0] = "fixture-new-prop@0,0";
    return { id, counts: Object.fromEntries(GA.CHECKS.map((c) => [c, ids[c].length])), ids };
  };
  for (const c of GA.CHECKS) assert.ok(named(c).length <= (base[c][id] || 0), `fixture: ${id} ${c} named rows fit the cap`);
  let swap = false;
  t.mock.method(AC, "measureGround", () => ({ r: { status: 0 }, row: row(swap) }));
  assert.equal(AC.CHECKS.ground(id).ok, true, "the named rows themselves are within the baseline");
  swap = true;
  const res = AC.CHECKS.ground(id);
  assert.equal(res.ok, false, `a new id at the same count must fail, got: ${res.summary}`);
  assert.deepEqual(res.over, ["buried: new fixture-new-prop@0,0 (not a named baseline row)"]);
});

test("CHECKS.ground: retain footprint advisories without treating them as baseline failures", () => {
  const result = AC.CHECKS.ground("monaco");
  assert.equal(result.ok, true);
  assert.ok(Array.isArray(result.advisory.footprintSupport));
  assert.equal(result.warnings, result.advisory.total);
  assert.equal(result.advisory.footprintSupport.length, Math.min(3, result.warnings));
  assert.equal(result.advisory.omitted, result.warnings - result.advisory.footprintSupport.length);
  assert.ok(result.advisory.footprintSupport.every((f) => !Object.hasOwn(f, "samples") && !Object.hasOwn(f, "shots")),
    "the health response carries compact examples; detailed sampling stays in the ground report");
  assert.match(result.advisory.detailCommand, /ground-audit\.cjs monaco --why --json/);
  assert.ok(result.warnings > 0, "this hillside has review warnings despite passing existing gates");
  assert.match(result.summary, new RegExp(`footprint warnings ${result.warnings}`));
  assert.ok(!Object.hasOwn(result.counts, "footprintSupport"));
});

test("footprint CLI: JSON remains parseable with source attribution, gates and review shot jobs", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const artifacts = path.join(root, "artifacts");
  fs.mkdirSync(artifacts, { recursive: true });
  const dir = fs.mkdtempSync(path.join(artifacts, "footprint-cli-"));
  try {
    const shots = path.join(dir, "shots.json");
    const stdout = execFileSync(process.execPath, [path.join(root, "tools/track/ground-audit.cjs"),
      "monaco", "--json", "--why", "--gate", "--shots", shots], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const [row] = JSON.parse(stdout);
    assert.equal(row.id, "monaco");
    assert.deepEqual(Object.keys(row.counts), GA.CHECKS, "advisories never enter ratcheted counts");
    assert.ok(row.advisory.footprintSupport.length > 0);
    assert.ok(row.advisory.footprintSupport.every((f) => f.source && f.source !== "?"));
    const { jobs } = JSON.parse(fs.readFileSync(shots, "utf8"));
    assert.equal(jobs.length, Math.min(3, row.advisory.footprintSupport.length) * 3);
    assert.ok(jobs.map((job) => normalizeJob(job, { ROOT: root })).every((job) => job.trackId === "monaco"));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("groundAt verdict: over the cap fails, under it warns to lower, a missing count fails", () => {
  assert.deepEqual([AC.fallbackVerdict(0, 0).ok, AC.fallbackVerdict(0, 0).warnings], [true, 0]);
  assert.deepEqual([AC.fallbackVerdict(3, 3).ok, AC.fallbackVerdict(3, 3).warnings], [true, 0]);
  const over = AC.fallbackVerdict(4, 3);
  assert.equal(over.ok, false);
  assert.equal(over.summary.split(" — ")[0], "4 groundAt fallback(s), baseline 3");
  const slack = AC.fallbackVerdict(1, 3);
  assert.deepEqual([slack.ok, slack.warnings], [true, 1]);
  assert.equal(slack.summary, "1 groundAt fallback(s), baseline 3 — lower tests/data/ground-fallback-baseline.json to 1");
  assert.equal(AC.fallbackVerdict(null, 0).ok, false, "a build with no counter is a tool failure, not 0");
});

test("direct audit CLI initializes the groundAt builder before running checks", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const stdout = execFileSync(process.execPath, [path.join(root, "tools/track/audit-circuit.cjs"),
    "fuji", "--checks", "groundAt", "--json"], { cwd: root, encoding: "utf8" });
  const result = JSON.parse(stdout);
  assert.equal(result.id, "fuji");
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.checks), ["groundAt"]);
  const { fallbacks, cap, ok } = result.checks.groundAt;
  assert.equal(ok, true);
  assert.ok(Number.isInteger(fallbacks) && fallbacks >= 0 && fallbacks <= cap, "the circuit build measured a count within its cap");
});

test("CHECKS.groundAt reads the built circuit's counter against its baseline row (missing = 0)", (t) => {
  t.mock.method(AC, "measureFallback", () => 2);
  const caps = JSON.parse(fs.readFileSync(new URL(`../../${AC.FALLBACK_BASELINE}`, import.meta.url), "utf8"));
  assert.equal(caps.monza, undefined, "fixture: monza has no row");
  const res = AC.CHECKS.groundAt("monza");
  assert.equal(res.cap, 0);
  assert.equal(res.fallbacks, 2);
  assert.equal(res.ok, false, "an absent circuit reads as cap 0");
});

test("CHECKS.groundAt: a build that throws fails with the error, never a count", (t) => {
  t.mock.method(AC, "measureFallback", () => { throw new Error("no such track: nowhere"); });
  const res = AC.CHECKS.groundAt("nowhere");
  assert.equal(res.ok, false);
  assert.equal(res.fallbacks, null);
  assert.equal(res.summary, "build threw: no such track: nowhere");
});

// #14405: a child that died early left only "no severe-spot line from clip-audit".
// Every check that runs a child names the cause; these children are real processes.
const CHILD_CHECKS = AC.ORDER.filter((c) => c !== "groundAt");
const TOOL = { verify: "verify-track", float: "float-audit", clip: "clip-audit", coplanar: "coplanar-audit", props: "props-tris", ground: "ground-audit" };
const causeOf = (res) => res.summary.slice(res.summary.indexOf(" — ") + 3);
const eachDeadChild = (t, child, verify) => {
  t.mock.method(AC, "run", child);
  for (const name of CHILD_CHECKS) {
    const res = AC.CHECKS[name]("monza");
    assert.equal(res.ok, false, name);
    verify(res, name);
  }
};

test("a child that crashes: every check's row names the exit status and the thrown error", (t) => {
  eachDeadChild(t, () => AC.runNode(["-e", "throw new Error('boom in the audit')"]), (res, name) => {
    assert.equal(causeOf(res), `${TOOL[name]} exit 1; stderr: ${res.child.stderr.join(" | ")}`);
    assert.equal(res.child.status, 1);
    assert.equal(res.child.stderr.at(-1), "Error: boom in the audit", "stack frames do not push the error out");
    assert.ok(res.child.stderr.length <= 3);
  });
});

test("a child killed by a signal: every check's row names the signal", (t) => {
  const code = "require('fs').writeSync(2, 'half way\\n'); process.kill(process.pid, 'SIGKILL'); setInterval(() => {}, 1000)";
  eachDeadChild(t, () => AC.runNode(["-e", code]), (res, name) => {
    assert.equal(causeOf(res), `${TOOL[name]} killed by SIGKILL; stderr: half way`);
    assert.deepEqual(res.child, { status: null, signal: "SIGKILL", error: null, stderr: ["half way"] });
  });
});

test("a child that cannot start: every check's row names the spawn error", (t) => {
  const missing = path.join(path.dirname(fileURLToPath(import.meta.url)), "no-such-node");
  const real = process.execPath;
  process.execPath = missing;
  try {
    eachDeadChild(t, () => AC.runNode(["-e", "0"]), (res, name) => {
      assert.equal(causeOf(res), `${TOOL[name]} spawn error: spawnSync ${missing} ENOENT; stderr: (empty)`);
      assert.deepEqual(res.child, { status: null, signal: null, error: `spawnSync ${missing} ENOENT`, stderr: [] });
    });
  } finally { process.execPath = real; }
});

test("a child that exits 0 with no result, or prints one and exits 2, names the exit status", (t) => {
  let r = { status: 0, signal: null, stdout: "", stderr: "", ms: 1, error: null };
  t.mock.method(AC, "run", () => r);
  assert.equal(AC.CHECKS.clip("monza").summary, "no severe-spot line from clip-audit — clip-audit exit 0; stderr: (empty)");
  r = { ...r, status: 2, stdout: "monza: 0 severe spot(s)", stderr: "late failure\n" };
  const res = AC.CHECKS.clip("monza");
  assert.equal(res.ok, false);
  assert.equal(res.summary, `0 severe spot(s), baseline ${res.cap} — clip-audit exit 2; stderr: late failure`);
});

test("an ordinary failure keeps its row: the audit's own verdict is not a dead child", (t) => {
  let r;
  t.mock.method(AC, "run", () => ({ signal: null, stderr: "progress noise\n", ms: 1, error: null, ...r }));
  const plain = (name, child, summary) => {
    r = child;
    const res = AC.CHECKS[name]("monza");
    assert.equal(res.ok, false, name);
    assert.ok(!Object.hasOwn(res, "child"), name);
    assert.equal(res.summary, summary(res.cap), name);
  };
  plain("clip", { status: 0, stdout: "999 severe spot(s)" }, (cap) => `999 severe spot(s), baseline ${cap}`);
  plain("coplanar", { status: 0, stdout: "999 spot(s)" }, (cap) => `999 same-facing coplanar spot(s), baseline ${cap}`);
  plain("float", { status: 1, stdout: JSON.stringify({ floating: Array(999).fill({}) }) }, (cap) => `999 unsupported floating cluster(s), cap ${cap}`);
  plain("props", { status: 1, stdout: JSON.stringify([{ id: "monza", tris: 5, identical: false }]) }, () => "5 tris after compaction, identical=false");
  plain("verify", { status: 1, stdout: "", stderr: "FAIL monza: mesh has invalid indices\n" }, () => "FAIL monza: mesh has invalid indices");
});
