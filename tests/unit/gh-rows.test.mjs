// gh-rows — the shared GitHub row helpers (tools/ci/lib/gh-rows.mjs), moved out of the retired dispatch.mjs (#6536):
// closing keywords in prose only, a batch issue's members, label names, pagination until a short page, the adoption line.
import test from "node:test";
import assert from "node:assert/strict";
import { ADOPT_RE, PAGE_SIZE, batchMembers, branchPrPath, closingIssues, getAll, labelsOf } from "../../tools/ci/lib/gh-rows.mjs";

test("closingIssues: prose closing keywords for this repository; code, comments, other repos and Refs reserve nothing", () => {
  for (const [body, want] of [["Closes #10", [10]], ["Fixes brycejmurrin/f1-game#10", [10]], ["Closes https://github.com/another/repository/issues/10", []],
    ["Refs #10", []], ["```\nCloses #10\n```", []], ["Example: `Closes #10`", []], ["<!-- Closes #10 -->", []], ["Closes #11, resolves #10", [11, 10]]]) {
    assert.deepEqual(closingIssues(body), want, body);
  }
  assert.deepEqual(closingIssues("Closes other/repo#4", "other/repo"), [4]);
  // #7877 follow-up: the GH-N form, as closing-refs.mjs reads it; a bare GH-N without a keyword reserves nothing.
  for (const [body, want] of [["Closes GH-12", [12]], ["fixes: gh-12", [12]], ["Resolves GH-12, closes #13", [12, 13]], ["Refs GH-12", []],
    ["`Closes GH-12`", []], ["Closes GH-12x", []], ["Closes XGH-12", []], ["Closes:GH-12", [12]], ["Closes:#12", [12]], ["ClosesGH-12", []]]) assert.deepEqual(closingIssues(body), want, body);
});

test("batchMembers: the first #n of each top-level bullet under ## Members; sub-bullets and other sections name none", () => {
  const body = ["One PR fixes every member.", "", "## Members", "- #11 — a bug", "  - a sub-bullet naming #999", "- #12 — another", "- #11 again", "",
    "## Notes", "- #998 also edits this"].join("\n");
  assert.deepEqual(batchMembers(body), [11, 12]);
  assert.deepEqual(batchMembers("no members"), []);
});

test("labelsOf, ADOPT_RE and getAll: string or object labels; the adoption line; pages until a short page, pick unwraps", () => {
  assert.deepEqual(labelsOf({ labels: ["a", { name: "b" }, null] }), ["a", "b"]);
  assert.deepEqual(ADOPT_RE.exec("adopts PR #42 — claude:session_x at abc")?.slice(1), ["42", "claude:session_x"]);
  const calls = [];
  const api = (p) => { calls.push(p); return { json: Array.from({ length: p.endsWith("page=1") ? PAGE_SIZE : 3 }, (_, i) => i) }; };
  assert.equal(getAll(api, "issues?state=open").length, PAGE_SIZE + 3);
  assert.deepEqual(calls, ["issues?state=open&per_page=100&page=1", "issues?state=open&per_page=100&page=2"]);
  assert.deepEqual(getAll(() => ({ json: { check_runs: [{ id: 1 }] } }), "commits/x/check-runs", { pick: (j) => j.check_runs }), [{ id: 1 }]);
  assert.throws(() => getAll(() => ({ error: "HTTP 500" }), "pulls"), /pulls\?per_page=100&page=1: HTTP 500/);
  // #10729 C2/C3: a stub of full pages forever is refused at the cap, never returned as if complete.
  let pages = 0;
  const endless = () => { pages++; return { json: Array.from({ length: PAGE_SIZE }, (_, i) => i) }; };
  assert.throws(() => getAll(endless, "issues?state=open", { maxPages: 3 }), /issues\?state=open: truncated at 3 full pages \(300 rows\)/);
  assert.equal(pages, 3);
});

test("branchPrPath: each caller's pinned pulls?head= string, including key order and head encoding", () => {
  const owner = "brycejmurrin";
  const deploy = "claude/f1-game-project-26h3ng";
  // head-first, branch-only encoding: pr-board.test.mjs (pr-snapshot's own copy; tools/lib cannot import
  // this module), queue-depth.test.mjs, needs-sync.test.mjs.
  // state-first: prepush-live-run.test.mjs (prefix) and deploy-pr-rest.test.mjs (the full URL).
  // pair encoding keeps the colon as %3A where that caller encoded owner:branch as one value.
  const rows = [
    ["pr-snapshot", { perPage: 10 }, "pulls?head=brycejmurrin:cursor%2Fx&state=open&per_page=10"],
    ["needs-sync open", { perPage: 10 }, "pulls?head=brycejmurrin:cursor%2Fx&state=open&per_page=10"],
    ["needs-sync all", { state: "all", perPage: 10 }, "pulls?head=brycejmurrin:cursor%2Fx&state=all&per_page=10"],
    ["queue-depth", { perPage: 10 }, "pulls?head=brycejmurrin:cursor%2Fx&state=open&per_page=10"],
    ["remote-group", { perPage: 5, order: "state", encodeHead: "pair" }, "pulls?state=open&head=brycejmurrin%3Acursor%2Fx&per_page=5"],
    ["session-status", { order: "state", encodeHead: "pair" }, "pulls?state=open&head=brycejmurrin%3Acursor%2Fx"],
    ["open-pr", { perPage: 10, order: "state", encodeHead: "pair" }, "pulls?state=open&head=brycejmurrin%3Acursor%2Fx&per_page=10"],
    ["prepush-live-run", { branch: "claude/x", perPage: 5, order: "state", encodeHead: "pair" }, "pulls?state=open&head=brycejmurrin%3Aclaude%2Fx&per_page=5"],
    ["deploy", { branch: "claude/unit-branch", perPage: 1, base: deploy, order: "state" },
      "pulls?state=open&head=brycejmurrin:claude%2Funit-branch&base=claude%2Ff1-game-project-26h3ng&per_page=1"],
  ];
  for (const [name, opts, want] of rows) {
    const { branch = "cursor/x", ...rest } = opts;
    assert.equal(branchPrPath(branch, { owner, ...rest }), want, name);
  }
  assert.throws(() => branchPrPath("b", { order: "page" }), /order page/);
  assert.throws(() => branchPrPath("b", { encodeHead: "full" }), /encodeHead full/);
  assert.throws(() => branchPrPath("b", { base: deploy }), /base follows a state-first head/);
});
