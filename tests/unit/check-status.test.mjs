import { test } from "node:test";
import assert from "node:assert/strict";
import { gateStatus, ciLine, newestRun, shape } from "../../tools/ci/check-status.mjs";

test("gateStatus takes the newest gate context", () => {
  const s = [{ context: "gate", state: "pending", description: "old", updated_at: "2026-12-01T00:00:00Z" },
    { context: "gate", state: "success", description: "new", updated_at: "2026-12-02T00:00:00Z" },
    { context: "other", state: "failure", updated_at: "2026-12-03T00:00:00Z" }];
  assert.deepEqual(gateStatus(s), { state: "success", description: "new" });
  assert.equal(gateStatus([]), null);
});

test("ciLine reads ci-watch's last = ci line, prefix or not", () => {
  assert.equal(ciLine("[ci-watch] x\n[ci-watch] = ci passed (3 jobs) sha=a"), "= ci passed (3 jobs) sha=a");
  assert.equal(ciLine("= ci none"), "= ci none");
  assert.equal(ciLine("nothing"), null);
});

test("newestRun ignores logs older than the head commit", () => {
  const logs = [{ log: "a.log", mtimeMs: 5, verdict: "passed" }, { log: "b.log", mtimeMs: 20, verdict: "" }];
  assert.equal(newestRun(logs, 10), "running (no closing line) (b.log)");
  assert.equal(newestRun(logs, 30), null);
});

test("shape prints the /check lines and drops what does not apply", () => {
  const lines = shape({ pr: { number: 7, draft: true, state: "open", head: { sha: "bbbbbbbbb" } }, branch: "b", head: "aaaaaaaaa",
    push: "pushed", ci: "= ci passed", gate: null, run: null, live: "no (open, unmerged)" });
  assert.deepEqual(lines, ["PR #7 draft · b", "head aaaaaaa · pushed", "  PR head is bbbbbbb, local aaaaaaa: push or sync first",
    "CI: = ci passed", "gate: absent (expected on a draft or a PR without land)", "run: none", "live: no (open, unmerged)"]);
  assert.equal(shape({ pr: null, branch: "b", head: "a", push: "dirty (1)", ci: null, run: null, live: null })[0], "PR none · b");
});
