import { test } from "node:test";
import assert from "node:assert/strict";
import { scaffold, fillPrompt, unfilled } from "../../tools/track/survey-packet.mjs";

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
