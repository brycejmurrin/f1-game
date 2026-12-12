import { test } from "node:test";
import assert from "node:assert/strict";
import { candidates, recorded, gateRow } from "../../tools/ci/shepherd-state.mjs";

const row = (number, extra = {}) => ({ number, draft: true, ci: "success", sha: `sha${number}`, ciAt: `2026-12-0${number}`, branch: "claude/x", ...extra });

test("candidates: green drafts not reviewed at their head, oldest first, capped", () => {
  const rows = [row(3), row(1), row(2, { ci: "failure" }), row(4, { draft: false }), row(5, { hold: true }), row(6, { branch: "train/1" }), row(7)];
  assert.deepEqual(candidates(rows, { 7: "sha7" }).map((r) => r.number), [1, 3]);
  assert.deepEqual(candidates(rows, { 7: "old" }, { max: 1 }).map((r) => r.number), [1]);
});

test("recorded returns a new state", () => {
  const s = { 1: "a" };
  assert.deepEqual(recorded(s, 2, "b"), { 1: "a", 2: "b" });
  assert.deepEqual(s, { 1: "a" });
});

test("gateRow decides from the gates and the same-head review line", () => {
  const sha = "abcdef1234";
  const covered = "```handoff\nhead: abcdef1\nreview: REVIEW abcdef1 blockers=0 nits=1 agents=2\n```";
  assert.equal(gateRow({ n: 1, sha, body: covered, readyExit: 0, mergeLine: "= merge-gate passed — config=ok raise=ok", mergeExit: 0 }).decision, "SHIP");
  assert.equal(gateRow({ n: 1, sha, body: "", readyExit: 0, mergeLine: null, mergeExit: 0 }).decision, "REVIEW (no same-head REVIEW line)");
  assert.equal(gateRow({ n: 1, sha, body: covered, readyExit: 1, mergeLine: null, mergeExit: 0 }).decision, "BLOCK (ready-gate)");
  assert.equal(gateRow({ n: 1, sha, body: covered, readyExit: 0, mergeLine: "= merge-gate refused — config=FAIL raise=ok", mergeExit: 1 }).decision, "SHIP + NEEDS config-ok");
});
