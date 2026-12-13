// look-survey-n10 — the N10 lighting survey wrapper (tools/lighting/look-survey-n10.mjs) refuses contradictory
// flags (#11539 m3c). Its missing-frame count runs only after a real capture, so it is not exercised here.
// No browser, no Python: only the arg checks and --dry-run run.
//
// Run: node --test tests/unit/look-survey-n10.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { nodeRun } from "../helpers/node-run.mjs";

const TOOL = join(ROOT, "tools/lighting/look-survey-n10.mjs");
const run = (args) => nodeRun(TOOL, args);

test("--force with --sheets-only is refused with exit 2 and runs nothing", () => {
  const r = run(["--force", "--sheets-only", "--dry-run"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stdout, "", "no plan printed");
});

test("--sheets-only --dry-run plans exactly one step: the sheet stitch, no capture", () => {
  const r = run(["--sheets-only", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  const cmds = r.stdout.split("\n").filter((l) => l.startsWith("$ ")).map((l) => l.slice(2).split(" "));
  assert.equal(cmds.length, 1);
  assert.equal(cmds[0][1], "tools/lighting/look-survey-sheet.py");
});

test("an unknown flag exits 2", () => {
  assert.equal(run(["--bogus"]).status, 2);
});
