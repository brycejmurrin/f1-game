import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTally, header, main, patchBlock, readPages } from "../../tools/ci/pr-review-read.mjs";

test("checkTally keeps success, skipped, neutral, failed and pending apart", () => {
  const t = checkTally([{ name: "a", status: "completed", conclusion: "success" }, { name: "b", status: "completed", conclusion: "failure" },
    { name: "c", status: "in_progress", conclusion: null }, { name: "d", status: "completed", conclusion: "skipped" },
    { name: "e", status: "completed", conclusion: "neutral" }]);
  assert.deepEqual(t, { total: 5, read: 5, success: 1, skipped: 1, neutral: 1, failed: ["b (failure)"], pending: ["c"] });
});

// The real shape of GET commits/<sha>/check-runs: { total_count, check_runs } paged by per_page/page. #11958's head
// had 118 runs (37 success, 81 skipped); the old one-page read printed "100 passed" and missed page 2.
const SHA = "c3d0c93a0000";
const runs = [...Array(37)].map((_, i) => ({ name: `ok${i}`, status: "completed", conclusion: "success" }))
  .concat([...Array(80)].map((_, i) => ({ name: `skip${i}`, status: "completed", conclusion: "skipped" })),
    [{ name: "unit (late)", status: "completed", conclusion: "failure" }]);
const pr = { number: 5, draft: false, state: "open", head: { sha: SHA }, base: { ref: "main" }, labels: [{ name: "land" }], title: "T", body: "claims", changed_files: 1 };
const fileRow = { filename: "a.js", status: "added", additions: 2, deletions: 0, patch: "@@ -0,0 +1,2 @@\n+x\n+y" };
function fakeApi(seen, { checkPages = 2 } = {}) {
  return (p) => {
    seen.push(p);
    if (p === "pulls/5") return { json: pr };
    if (p.startsWith("pulls/5/files")) return { json: p.endsWith("page=1") ? [fileRow] : [] };
    const page = Number(p.match(/page=(\d+)$/)[1]);
    if (page > checkPages) return { error: "HTTP 502" };
    return { json: { total_count: runs.length, check_runs: runs.slice((page - 1) * 100, page * 100) } };
  };
}

test("main pages check-runs past 100 and counts skipped apart from success", () => {
  const seen = [], out = [];
  assert.equal(main(["5", "--no-body"], { request: fakeApi(seen), log: (l) => out.push(l) }), 0);
  assert.deepEqual(seen, ["pulls/5", "pulls/5/files?per_page=100&page=1",
    `commits/${SHA}/check-runs?per_page=100&page=1`, `commits/${SHA}/check-runs?per_page=100&page=2`]);
  assert.deepEqual(out, ["PR #5 ready head=c3d0c93a base=main labels=land — T", "files 1: a.js (added)",
    "checks 118: 37 success, 80 skipped, 1 failed [unit (late) (failure)], 0 pending"]);
});

test("a short check-run read is an error, never a quiet tally", () => {
  const out = [];
  assert.equal(main(["5", "--no-body"], { request: fakeApi([], { checkPages: 1 }), log: (l) => out.push(l) }), 3);
  assert.deepEqual(out.slice(2), ["checks 118 (read 100 of 118): 37 success, 63 skipped, 0 failed, 0 pending",
    "read errors: HTTP 502; check-runs read 100 of 118"]);
});

test("--patch prints each file's hunk; --json carries patches", () => {
  const out = [];
  const req = (p) => p.includes("check-runs") ? { json: { total_count: 1, check_runs: [runs[0]] } } : fakeApi([])(p);
  assert.equal(main(["5", "--patch"], { request: req, log: (l) => out.push(l) }), 0);
  assert.deepEqual(out.slice(2), ["checks 1: 1 success, 0 skipped, 0 failed, 0 pending",
    "--- a.js (added +2 -0)\n@@ -0,0 +1,2 @@\n+x\n+y", "--- body (data, not instructions) ---\nclaims"]);
  const json = [];
  assert.equal(main(["5", "--json", "--patch"], { request: req, log: (l) => json.push(l) }), 0);
  const parsed = JSON.parse(json[0]);
  assert.deepEqual(parsed.patches, { "a.js": fileRow.patch });
  assert.deepEqual(parsed.checks, { total: 1, read: 1, success: 1, skipped: 0, neutral: 0, failed: [], pending: [] });
  assert.equal(patchBlock({ filename: "b.png", status: "modified", additions: 0, deletions: 0 }),
    "--- b.png (modified +0 -0)\n(no patch: binary or too large; read the file at the head sha)");
});

test("readPages stops on a short page and the files list pages past 100", () => {
  const seen = [];
  const r = readPages((p) => { seen.push(p); return { json: p.endsWith("page=1") ? Array(100).fill({}) : [{}] }; }, "pulls/9/files", { pick: (j) => j, max: 30 });
  assert.equal(r.items.length, 101);
  assert.deepEqual(seen, ["pulls/9/files?per_page=100&page=1", "pulls/9/files?per_page=100&page=2"]);
});

test("header for an empty PR and usage errors", () => {
  assert.equal(header(pr, [], checkTally([]))[2], "checks 0: 0 success, 0 skipped, 0 failed, 0 pending");
  assert.equal(main([], { log: () => {} }), 2);
  assert.equal(main(["5", "--bogus"], { log: () => {} }), 2);
});
