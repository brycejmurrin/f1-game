import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { scaffold, fillPrompt, unfilled, dirtyPaths, baselineFrom } from "../../tools/track/survey-packet.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { ROOT } from "../helpers/root.mjs";

const MD = "# x\n\n```\nCircuit <id>, target <year/layout>. Start SHA <sha>.\n  <main-checkout>/scratch/survey-track/<id>/evidence.json\nGoal: <3-5 observable improvements, each with an evidence id>\n```\n";

test("fillPrompt fills the known fields and unfilled lists the rest", () => {
  const t = fillPrompt(MD, { id: "spa", sha: "abc", main: "/m" });
  assert.equal(t.split("\n")[1], "  /m/scratch/survey-track/spa/evidence.json");
  assert.deepEqual(unfilled(t), ["<year/layout>", "<3-5 observable improvements, each with an evidence id>"]);
  assert.deepEqual(unfilled(fillPrompt(MD, { id: "spa", sha: "abc", main: "/m", year: "2025", goal: "T1 (ref-01)" })), []);
});

test("scaffold sets circuit and startingSha without touching the template", () => {
  const tpl = { circuit: null, startingSha: null, sources: [{ id: "ref-01" }] };
  const s = scaffold(tpl, { id: "spa", sha: "abc" });
  assert.deepEqual(s, { circuit: "spa", startingSha: "abc", sources: [{ id: "ref-01" }] });
  assert.equal(tpl.circuit, null);
});

// --prompt refuses these: a prompt printed before the prerequisite commit stamps a stale Start SHA, and
// merge-surveyor's two-dot scope diff then REJECTs the parent's own prerequisite files (skill audit 2026-12-14).
test("dirtyPaths reads `git status --porcelain --untracked-files=no` (modified, staged-new, renamed)", () => {
  const porcelain = " M tools/track/survey-packet.mjs\nA  js/track/core/def.js\nR  js/circuits/imola.js -> js/circuits/monza.js\n";
  assert.deepEqual(dirtyPaths(porcelain), ["tools/track/survey-packet.mjs", "js/track/core/def.js", "js/circuits/monza.js"]);
  assert.deepEqual(dirtyPaths(""), []);
});

test("baselineFrom fills the VM fields from the real apex-eval --vm shape and leaves the rest", () => {
  // imola at c5603fb4, `survey-packet.mjs imola --baseline` (profile trimmed to its first rows and the summit).
  const vm = {
    total: 4870.753108900024, cornerCount: 17, startFrac: 0,
    sectors: [{ sector: 1, fromFrac: 0, toFrac: 0.33451341 }, { sector: 2, fromFrac: 0.33451341, toFrac: 0.6539309 },
      { sector: 3, fromFrac: 0.6539309, toFrac: 1 }],
    profile: [[0, 14], [0.4, 14], [-1.4, 14], [32.7, 14], [32.1, 14], [15.4, 14]],
  };
  const old = { measurementMethods: ["survey-packet --baseline @00000000: stale", "tape on site"], builtLengthM: null,
    cornerCount: null, widthRangeM: null, elevationRangeM: null, gradeWindows: [], startSectorOffsets: {}, liveBatches: null };
  const b = baselineFrom(old, vm, "c5603fb4162a41ab");
  assert.equal(b.builtLengthM, 4870.8);
  assert.equal(b.cornerCount, 17);
  assert.deepEqual(b.widthRangeM, [14, 14]);
  assert.deepEqual(b.elevationRangeM, [-1.4, 32.7]);
  assert.deepEqual(b.startSectorOffsets, { startFrac: 0, sectorFracs: [0.33451341, 0.6539309] });
  assert.equal(b.liveBatches, null);
  assert.equal(b.measurementMethods.length, 2);
  assert.equal(b.measurementMethods[0], "tape on site");
  assert.equal(b.measurementMethods[1].slice(0, 35), "survey-packet --baseline @c5603fb4:");
  assert.equal(old.builtLengthM, null);
  assert.deepEqual(baselineFrom(old, { ...vm, sectors: null }, "c5603fb4").startSectorOffsets, { startFrac: 0, sectorFracs: null });
});

test("exactly one mode: two modes or none is usage (exit 2)", () => {
  const tool = path.join(ROOT, "tools/track/survey-packet.mjs");
  assert.equal(nodeRun(tool, ["imola", "--init", "--baseline"]).status, 2);
  assert.equal(nodeRun(tool, ["imola"]).status, 2);
});
