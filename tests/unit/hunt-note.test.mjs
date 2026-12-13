// hunt-note.test.mjs — the runtime-hunt note skeleton (tools/docs/hunt-note.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { noteName, rankRows, renderNote, pacificDate } from "../../tools/docs/hunt-note.mjs";

test("the note name follows SKILL.md step 5", () => {
  assert.equal(noteName("race entry", "2026-12-12"), "RUNTIME-HUNT-RACE-ENTRY-2026-12-12.md");
  assert.throws(() => noteName("", "2026-12-12"));
  assert.throws(() => noteName("perf", "12/12/2026"));
  // A well-shaped but impossible day names --date, never a bare RangeError or a silent rollover (#11538 m3c).
  assert.throws(() => noteName("perf", "2026-13-45"), /--date/);
  assert.throws(() => noteName("perf", "2026-02-30"), /--date/);
  assert.equal(noteName("perf", "2028-02-29"), "RUNTIME-HUNT-PERF-2028-02-29.md");
  assert.equal(pacificDate(new Date("2026-12-12T05:00:00Z")), "2026-12-11");
});

test("rows rank crash/black > freeze/hitch > leak > noise, unknown last", () => {
  const rows = [{ impact: "noise" }, { impact: "leak" }, { impact: "??" }, { impact: "black" }, { impact: "hitch" }, { impact: "crash" }];
  assert.deepEqual(rankRows(rows).map((r) => r.impact), ["crash", "black", "hitch", "leak", "noise", "??"]);
});

test("the note carries the table, est. marks and the hand-off block", () => {
  const md = renderNote({ mode: "play", date: "2026-12-12", sha: "0123456789abcdef", rows: [
    { repro: "a|b", at: "f:1", impact: "leak", measured: true }, { repro: "c", impact: "black" }] }).split("\n");
  assert.equal(md[2], "Kind: measurement · Re-measure-by: 2027-02-10");
  const rows = md.filter((l) => /^\| \d+ \|/.test(l));
  assert.deepEqual(rows, ["| 1 | c | ? | ? | black (est.) | ? | ? |", "| 2 | a\\|b | f:1 | ? | leak | ? | ? |"]);
  const h = md.indexOf("```handoff");
  assert.deepEqual(md.slice(h + 1, h + 3), ["note: docs/notes/" + noteName("play", "2026-12-12"), "sha: 0123456789abcdef"]);
});
