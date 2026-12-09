// @doc gh-body read-only routes (#9591 m2): --issues a,b,c --fields rows and --issue n --section cuts, one GET per issue, no write. Fixture API only.
import test from "node:test";
import assert from "node:assert/strict";
import { main, issueRow, sectionCut, READ_FIELDS } from "../../tools/ci/gh-body.mjs";

const BODY = ["**remaining:** m1", "", "## Source", "- relays", "", "## Members", "", "- [ ] **m1: watch**",
  "  - Done when: x", "### m2 detail", "- reads", "```md", "## not a heading", "```", "", "## Merge order", "m2 → m3", ""].join("\n");
const ISSUES = {
  7: { number: 7, title: "batch: reads", state: "open", labels: [{ name: "ready" }, { name: "batch" }], body: BODY, user: { login: "b" } },
  8: { number: 8, title: "tab\there", state: "closed", state_reason: "completed", labels: [], body: null },
};

function fixture() {
  const calls = [], out = [];
  return {
    calls, out,
    deps: {
      get: (kind, n) => { calls.push([kind, n]); return ISSUES[n] ? { json: ISSUES[n] } : { error: "HTTP 404" }; },
      patch: () => { throw new Error("a read must never PATCH"); },
      log: (l) => out.push(l),
    },
  };
}

test("issueRow: tab-separated, default fields title,labels,state; blanks read -, tabs flatten, closed carries its reason", () => {
  assert.equal(issueRow(7, ISSUES[7]), "#7\tbatch: reads\tready,batch\topen");
  assert.equal(issueRow(8, ISSUES[8], ["title", "labels", "state", "pr", "author"]), "#8\ttab here\t-\tclosed:completed\tissue\t-");
  assert.ok(Object.keys(READ_FIELDS).includes("labels"));
});

test("--issues a,b,c: one GET per issue, one row each, never a write; a failed GET rows its error and exits 3", () => {
  const f = fixture();
  assert.equal(main(["--issues", "7,#8", "--fields", "title,state"], f.deps), 0);
  assert.deepEqual(f.calls, [["issues", "7"], ["issues", "8"]]);
  assert.deepEqual(f.out, ["#7\tbatch: reads\topen", "#8\ttab here\tclosed:completed"]);
  const g = fixture();
  assert.equal(main(["--issues", "7,9"], g.deps), 3);
  assert.deepEqual(g.out, ["#7\tbatch: reads\tready,batch\topen", "#9\terror: HTTP 404"]);
});

test("--section: the heading through the line before the next same-or-higher heading; fenced # lines are not headings", () => {
  assert.equal(sectionCut(BODY, "Members").text, ["## Members", "", "- [ ] **m1: watch**", "  - Done when: x", "### m2 detail", "- reads",
    "```md", "## not a heading", "```"].join("\n"));
  assert.equal(sectionCut(BODY, "### m2").text, "### m2 detail\n- reads\n```md\n## not a heading\n```", "a prefix matches; a deeper heading stops at the next ## ");
  assert.equal(sectionCut(BODY, "merge ORDER").text, "## Merge order\nm2 → m3", "case-insensitive; trailing blanks dropped");
  const none = sectionCut(BODY, "Plan");
  assert.equal(none.error, 'section "Plan" matched 0 headings; the headings:');
  assert.deepEqual(none.candidates, ["    ## Source", "    ## Members", "    ### m2 detail", "    ## Merge order"]);
  assert.ok(sectionCut("## M a\n## M b", "M").error.startsWith('section "M" matched 2 headings'));
});

test("main --issue n --section: prints the cut; --issues with --section heads each; misuse refuses before any GET", () => {
  const f = fixture();
  assert.equal(main(["--issue", "7", "--section", "Merge order"], f.deps), 0);
  assert.deepEqual(f.out, ["## Merge order\nm2 → m3"]);
  const g = fixture();
  assert.equal(main(["--issues", "7,8", "--section", "Source"], g.deps), 1, "#8 has no such section");
  assert.deepEqual(g.out.slice(0, 3), ["== #7", "## Source\n- relays", "== #8"]);
  assert.deepEqual(g.out.slice(3), ['gh-body: #8 section "Source" matched 0 headings; the headings:'], "a null body has no headings to list");
  const p = fixture();
  assert.equal(main(["--pr", "7", "--section", "Source"], p.deps), 0);
  assert.deepEqual(p.calls, [["pulls", "7"]]);
  for (const argv of [["--issue", "7", "--section", "Source", "--tick", "x"], ["--issues", "7", "--pr", "8"], ["--issue", "7", "--fields", "title"],
    ["--issues", "7", "--fields", "title,nope"], ["--issues", "7,x"], ["--issues", "7", "--fields", "title", "--section", "Source"]]) {
    const h = fixture();
    assert.equal(main(argv, h.deps), 1, argv.join(" "));
    assert.deepEqual(h.calls, [], `${argv.join(" ")}: no GET`);
  }
});
