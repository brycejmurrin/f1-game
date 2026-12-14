// sentinel-reconcile.mjs (#10549) — the PR sentinel's one reconcile route. Pure over saved REST fixtures (the
// shapes `pulls/<n>`, `issues/<n>/events`, `actions/runs?head_sha=` and `actions/runs/<id>/jobs` return).
import { test } from "node:test";
import assert from "node:assert/strict";
import { watchFileNumbers, ciWord, row, main } from "../../tools/ci/sentinel-reconcile.mjs";
import { DEPLOY, REPO } from "../../tools/ci/ci-watch.mjs";

const sha = (p) => p.padEnd(40, "0");
const GREEN = sha("a1b2c3d4"), RED = sha("e5f6a7b8"), MERGED = sha("c0ffee00");
const pull = (number, head, o = {}) => ({ number, state: "open", draft: false, merged_at: null, mergeable_state: "blocked",
  title: `PR ${number}`, created_at: "2026-12-10T18:00:00Z", updated_at: "2026-12-10T19:00:00Z",
  head: { sha: head, ref: `claude/x-${number}`, repo: { full_name: REPO } }, base: { ref: DEPLOY, repo: { full_name: REPO } },
  labels: [{ name: "land" }, { name: "lane:claude" }], ...o });
const ciRun = (id, head, number, conclusion, at) => ({ id, name: "CI", workflow_id: 7, path: ".github/workflows/ci.yml", event: "pull_request",
  head_sha: head, status: "completed", conclusion, created_at: at, run_attempt: 1, html_url: `https://x/runs/${id}`,
  pull_requests: [{ number, base: { ref: DEPLOY } }] });
const job = (id, name, conclusion) => ({ id, name, status: "completed", conclusion, steps: [] });

const FIXTURES = {
  "pulls/10198": pull(10198, RED),
  "issues/10198/events?per_page=100&page=1": [{ event: "ready_for_review", created_at: "2026-12-10T19:00:00Z" }],
  [`actions/runs?head_sha=${RED}&per_page=50`]: { total_count: 1, workflow_runs: [ciRun(501, RED, 10198, "failure", "2026-12-10T19:00:05Z")] },
  "actions/runs/501/jobs?per_page=100": { total_count: 2, jobs: [job(1, "Smoke", "failure"), job(2, "CI", "failure")] },
  "pulls/10211": pull(10211, GREEN, { draft: true, labels: [{ name: "lane:claude" }] }),
  "issues/10211/events?per_page=100&page=1": [],
  [`actions/runs?head_sha=${GREEN}&per_page=50`]: { total_count: 1, workflow_runs: [ciRun(502, GREEN, 10211, "success", "2026-12-10T19:10:00Z")] },
  "actions/runs/502/jobs?per_page=100": { total_count: 1, jobs: [job(3, "CI (draft fast tier)", "success")] },
  "pulls/10200": pull(10200, MERGED, { state: "closed", merged_at: "2026-12-10T20:02:03Z", merge_commit_sha: sha("deadbeef") }),
};
const recorder = (map) => { const calls = []; const request = (p) => { calls.push(p); return p in map ? { json: map[p] } : { error: "HTTP 404" }; }; return { calls, request }; };
const run = async (argv, map = FIXTURES, readFile) => {
  const out = [], rec = recorder(map);
  const code = await main(argv, { log: (l) => out.push(l), request: rec.request, ...(readFile ? { readFile } : {}) });
  return { code, out, calls: rec.calls };
};

test("watchFileNumbers reads #n and bare numbers, keeps order, drops repeats and `# ` comments", () => {
  assert.deepEqual(watchFileNumbers("#10198 #10211\n10200, 10201\n# note about #9999\n#10300 # was red"), [10198, 10211, 10200, 10201, 10300]);
  assert.deepEqual(watchFileNumbers(""), []);
});

test("#11894 m3: an all-digit sha8 beside a #<n> is no PR number", () => {
  assert.deepEqual(watchFileNumbers("#11850 37505029"), [11850]);
  assert.deepEqual(watchFileNumbers("#11850 37505029\n#11863 a1b2c3d4\n10200, #10198"), [11850, 11863, 10198]);
});

test("ciWord takes the verdict word of a `= ci` line", () => {
  assert.equal(ciWord(`= ci passed (1 jobs, 0 failed, 0 skipped) sha=${GREEN}`), "passed");
  assert.equal(ciWord("= ci none-yet — PR #1 carries …"), "none-yet");
  assert.equal(ciWord("nothing"), "unknown");
});

test("row: a merged PR reads no CI and carries merged_at", () => {
  const r = row(FIXTURES["pulls/10200"], null);
  assert.equal(r.text, "PR #10200 head=c0ffee00 merged labels=land,lane:claude ci=- merged=2026-12-10T20:02:03Z");
  assert.deepEqual([r.row.state, r.row.merged, r.row.ci], ["merged", true, "-"]);
});

test("main: one line per PR (head, draft, labels, CI verdict, merged), one pull GET per PR, no CI read for a merged PR", async () => {
  const { code, out, calls } = await run(["10198,10211", "#10200"]);
  assert.equal(code, 0, out.join("\n"));
  assert.deepEqual(out, [
    "PR #10198 head=e5f6a7b8 ready labels=land,lane:claude ci=failed merged=no",
    "PR #10211 head=a1b2c3d4 draft labels=lane:claude ci=passed merged=no",
    "PR #10200 head=c0ffee00 merged labels=land,lane:claude ci=- merged=2026-12-10T20:02:03Z",
  ]);
  for (const n of [10198, 10211, 10200]) assert.equal(calls.filter((c) => c === `pulls/${n}`).length, 1, `one pulls/${n} GET`);
  assert.ok(!calls.some((c) => c.includes(MERGED)), "a merged PR reads no runs");
  assert.ok(!calls.some((c) => /check-runs|annotations|logs/.test(c)), `verdict only, no per-job reads: ${calls.join(" ")}`);
});

test("main --json and --watch-file: rows from the file, merged with argv numbers", async () => {
  const { code, out } = await run(["10211", "--watch-file", "scratch/sentinel/watch.txt", "--json"], FIXTURES, () => "#10200\n#10211\n");
  assert.equal(code, 0);
  const j = JSON.parse(out.join("\n"));
  assert.deepEqual(j.rows.map((r) => [r.number, r.state, r.ci, r.mergedAt]), [[10211, "draft", "passed", null], [10200, "merged", "-", "2026-12-10T20:02:03Z"]]);
  assert.deepEqual(j.errors, []);
});

test("main: an unreadable PR keeps its line and exits 3; usage errors exit 2", async () => {
  const bad = await run(["10198", "4242"]);
  assert.equal(bad.code, 3);
  assert.equal(bad.out[1], "PR #4242 unreadable — PR #4242 lookup: HTTP 404");
  assert.equal((await run([])).code, 2);
  assert.equal((await run(["claude/x"])).code, 2);
  assert.equal((await run(["--watch-file", "nope"], FIXTURES, () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); })).code, 2);
});
