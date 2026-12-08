// pr-line.mjs — one line per PR in any state (bash-mining 2026-12-08 row 1). Pure over stubbed REST reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { prNumbers, prRow, line, main } from "../../tools/ci/pr-line.mjs";

const SHA = "659de914".padEnd(40, "0");
const pull = (o = {}) => ({ number: 9444, state: "open", draft: false, merged_at: null, mergeable_state: "blocked", title: "docs: note",
  head: { sha: SHA, ref: "claude/x" }, labels: [{ name: "land" }, { name: "lane:claude" }], changed_files: 1, ...o });
const stub = (map) => (p) => (p in map ? { json: map[p] } : { error: "HTTP 404" });
const run = (argv, map) => { const out = []; const code = main(argv, { log: (l) => out.push(l), request: stub(map) }); return { code, out }; };

test("prNumbers takes spaces, commas and a leading #, keeps order, drops repeats, refuses a non-number", () => {
  assert.deepEqual(prNumbers(["9444,9428", "#9399", "9444"]), [9444, 9428, 9399]);
  assert.equal(prNumbers(["9444", "claude/x"]), null);
  assert.deepEqual(prNumbers([]), []);
});

test("prRow carries the fields sessions hand-wrote jq for, in every state", () => {
  assert.deepEqual(prRow(pull()), { number: 9444, head: "659de914", sha: SHA, ref: "claude/x", state: "ready", draft: false, merged: false,
    mergedAt: null, mergeCommit: null, mergeable: "blocked", labels: ["land", "lane:claude"], title: "docs: note" });
  assert.equal(prRow(pull({ draft: true })).state, "draft");
  assert.equal(prRow(pull({ state: "closed" })).state, "closed");
  const m = prRow(pull({ state: "closed", merged_at: "2026-12-08T18:36:37Z", merge_commit_sha: "fcafa568aa" }));
  assert.deepEqual([m.state, m.merged, m.mergedAt, m.mergeCommit], ["merged", true, "2026-12-08T18:36:37Z", "fcafa568aa"]);
});

test("line is ci-watch's PR line, with the merge time and commit before the title on a merged PR", () => {
  assert.equal(line(pull()), "PR #9444 head=659de914 ready mergeable=blocked labels=land,lane:claude — docs: note");
  assert.equal(line(pull({ state: "closed", merged_at: "2026-12-08T18:36:37Z", merge_commit_sha: "fcafa568aabb" })),
    "PR #9444 head=659de914 merged mergeable=blocked labels=land,lane:claude merged=2026-12-08T18:36:37Z as fcafa568 — docs: note");
});

test("main prints one line per PR, lists files with --files, and exits 3 when one PR is unreadable", () => {
  const map = { "pulls/9444": pull(), "pulls/9428": pull({ number: 9428, state: "closed", merged_at: "2026-12-08T18:36:37Z" }),
    "pulls/9444/files?per_page=100": [{ filename: "docs/AGENT-SURFACE.md", status: "added", additions: 129, deletions: 0 }, { filename: "tools/ci/pr-line.mjs", status: "modified", additions: 2, deletions: 1 }] };
  const a = run(["9444,9428"], map);
  assert.equal(a.code, 0);
  assert.equal(a.out.length, 2);
  assert.equal(a.out[1], "PR #9428 head=659de914 merged mergeable=blocked labels=land,lane:claude merged=2026-12-08T18:36:37Z — docs: note");
  const f = run(["9444", "--files"], map);
  assert.deepEqual(f.out.slice(1), ["  +129 -0 docs/AGENT-SURFACE.md (added)", "  +2 -1 tools/ci/pr-line.mjs"]);
  const bad = run(["9444", "1"], map);
  assert.equal(bad.code, 3);
  assert.equal(bad.out[1], "PR #1 unreadable — PR #1 lookup: HTTP 404");
  const j = JSON.parse(run(["9444", "--files", "--json"], map).out.join("\n"));
  assert.deepEqual(Object.keys(j), ["prs", "errors"]);
  assert.equal(j.prs[0].files.length, 2);
});

test("main refuses no number, a non-number and an unknown flag with exit 2", () => {
  assert.equal(run([], {}).code, 2);
  assert.equal(run(["claude/x"], {}).code, 2);
  assert.equal(run(["9444", "--file"], {}).code, 2);
  assert.equal(run(["--help"], {}).code, 0);
});
