// tools/ci/config-paths.mjs (#8055 S6): merge-gate's own predicates classify files; the PR's needed label follows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, classOf, main } from "../../tools/ci/config-paths.mjs";

test("protected / routine / plain, and the label each set needs (Done-when 6)", () => {
  assert.equal(classOf("tools/ci/ready-gate.mjs"), "protected");
  assert.equal(classOf("tools/ci/ship-pr.mjs"), "routine");
  assert.equal(classOf("README.md"), "plain");
  assert.equal(classify(["README.md"]).needs, "none");
  assert.equal(classify(["./tools/ci/ship-pr.mjs", "tools/ci/ship-pr.mjs"]).files.length, 1, "deduped after ./ is stripped");
  assert.equal(classify(["tools/ci/ship-pr.mjs"]).needs, "config-ok (routine)");
  const out = [];
  assert.equal(main(["tools/ci/ready-gate.mjs", "tools/ci/ship-pr.mjs", "README.md"], { log: (l) => out.push(l) }), 0);
  assert.deepEqual(out, ["protected  tools/ci/ready-gate.mjs", "routine    tools/ci/ship-pr.mjs", "plain      README.md",
    "= config config-ok (Bryce's tap) — 1 protected, 1 routine, 1 plain"]);
});

test("--pr pages the PR's files (a rename counts both names); an API error is exit 3; usage is exit 2", () => {
  const calls = [];
  const page1 = Array.from({ length: 100 }, (_, i) => ({ filename: `docs/n${i}.md` }));
  const request = (p) => { calls.push(p); return { json: /page=1$/.test(p) ? page1 : [{ filename: "tools/ci/pr-board.mjs", previous_filename: "tools/ci/merge-gate.mjs" }] }; };
  const out = [];
  assert.equal(main(["--pr", "8055", "--json"], { log: (l) => out.push(l), request }), 0);
  const j = JSON.parse(out.join("\n"));
  assert.deepEqual(Object.keys(j), ["files", "counts", "needs"]);
  assert.deepEqual(j.counts, { protected: 1, routine: 1, plain: 100 });
  assert.equal(calls.length, 2);
  assert.equal(main(["--pr", "1"], { log: () => {}, request: () => ({ error: "HTTP 401" }) }), 3);
  assert.equal(main([], { log: () => {} }), 2);
  assert.equal(main(["--pr", "x"], { log: () => {} }), 2);
  assert.equal(main(["--prr", "1"], { log: () => {} }), 2);
});
