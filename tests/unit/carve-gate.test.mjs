import { test } from "node:test";
import assert from "node:assert/strict";
import { carveRows, renderRows, isGardenerPr, main } from "../../tools/ci/carve-gate.mjs";

const base = { deployRed: [], pages: { conclusion: "success", head_sha: "abc" }, tipSha: "abc", prs: [], collisions: [] };
const pr = (number, extra = {}) => ({ number, draft: true, labels: [], title: "x", ...extra });

test("all rows ok → go", () => {
  const rows = carveRows(base);
  assert.equal(rows.every((r) => r.ok), true);
  assert.equal(renderRows(rows)[0], "= carve-gate go: deploy-red=ok pages-tip=ok queue=ok gardener=ok collisions=ok");
});

test("queue counts ready or land PRs, ignoring --ignore-pr", () => {
  const prs = [...Array(11)].map((_, i) => pr(i + 1, { draft: false }));
  assert.equal(carveRows({ ...base, prs }).find((r) => r.row === "queue").ok, false);
  assert.equal(carveRows({ ...base, prs, ignorePr: 1 }).find((r) => r.row === "queue").ok, true);
  assert.equal(carveRows({ ...base, prs: [pr(1, { labels: [{ name: "land" }] })], maxQueue: 0 }).find((r) => r.row === "queue").ok, false);
});

test("red tip, stale Pages run, Gardener PR and collisions each say wait", () => {
  const rows = carveRows({ ...base, deployRed: [9], pages: { conclusion: "success", head_sha: "old" }, prs: [pr(5, { title: "Gardener: carve pit" })], collisions: [{ pr: 7, path: "js/core/log.js" }] });
  assert.deepEqual(rows.filter((r) => !r.ok).map((r) => r.row), ["deploy-red", "pages-tip", "gardener", "collisions"]);
  assert.equal(isGardenerPr(pr(1, { labels: [{ name: "source:gardener" }] })), true);
});

test("main: usage and a failed read", () => {
  const out = [];
  assert.equal(main([], { log: (l) => out.push(l) }), 2);
  assert.equal(main(["js/core/log.js"], { request: () => ({ error: "boom" }), log: (l) => out.push(l) }), 3);
  assert.equal(out.at(-1), "= carve-gate unknown: boom; boom; boom; boom");
});
