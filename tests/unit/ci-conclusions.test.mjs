// tools/ci/lib/conclusions.mjs — one named set per meaning of "red" (#7408 row 1, #8021).
// The table is what each tool decides TODAY, per conclusion; a change to a set or a caller shows up here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { RED, FAILED_JOB, STOPS_WAIT, isRed } from "../../tools/ci/lib/conclusions.mjs";
import { wantsAnnotations } from "../../tools/ci/ci-watch.mjs";
import { decideRedTip } from "../../tools/ci/pages-rearm.mjs";

// conclusion → [RED, FAILED_JOB, STOPS_WAIT]
const TABLE = {
  success: [0, 0, 0], failure: [1, 1, 1], timed_out: [1, 1, 1], startup_failure: [1, 0, 1],
  action_required: [0, 0, 1], cancelled: [0, 0, 0], skipped: [0, 0, 0], neutral: [0, 0, 0], stale: [0, 0, 0], "": [0, 0, 0],
};

test("each named set, per conclusion", () => {
  const got = Object.fromEntries(Object.keys(TABLE).map((c) => [c, [RED, FAILED_JOB, STOPS_WAIT].map((s) => Number(isRed(c, s)))]));
  assert.deepEqual(got, TABLE);
  assert.equal(isRed(null), false);
  assert.equal(isRed("failure"), true, "RED is the default set");
  assert.equal("add" in RED || "delete" in RED || "clear" in RED, false, "no caller can change a shared set");
  assert.deepEqual([[...RED].length, RED.size, [...STOPS_WAIT].length], [3, 3, 4]);
});

test("callers decide by their set: ci-watch annotations (FAILED_JOB), pages-rearm red tip (RED)", () => {
  const tipRun = (conclusion) => decideRedTip({ sha: "a".repeat(40), tip: "a".repeat(40), files: ["docs/PHYSICS.md"],
    runs: [{ id: 1, status: "completed", conclusion, created_at: "2026-12-02T00:00:00Z", head_sha: "b".repeat(40) }] }).rearm;
  for (const [c, [red, job]] of Object.entries(TABLE)) {
    assert.equal(wantsAnnotations({ conclusion: c }), Boolean(job), `ci-watch ${c}`);
    assert.equal(tipRun(c), Boolean(red), `pages-rearm ${c}`);
  }
});

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

test("the one-file sparse callers keep an inline copy equal to RED", () => {
  for (const f of ["tools/ci/tip-alarm.mjs", "tools/ci/pages-rearm.mjs"]) {
    const src = read(f);
    const at = src.indexOf("lib/conclusions.mjs RED, inlined");
    assert.ok(at > 0, `${f} names the set it copies`);
    const literal = JSON.parse(src.slice(at).match(/\[("[a-z_]+"(?:, "[a-z_]+")*)\]/)[0]);
    assert.deepEqual(literal, [...RED], f);
  }
});
