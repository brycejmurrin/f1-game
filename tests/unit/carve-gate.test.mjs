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

// #11765: Bryce picked rows 1-5 of #10617 at once, so each sibling carve runs the gate with --ignore-pr for its own
// PR AND its siblings. The fake request answers in the GitHub REST shapes main and collectOverlap read.
test("main: --ignore-pr repeats, so sibling carves of one pick neither block nor collide", () => {
  const file = "js/render/three/tlx.js";
  const sib = (number) => ({ number, draft: true, labels: [{ name: "source:gardener" }], title: `Gardener carve: row ${number}`, head: { sha: `h${number}` }, body: "" });
  const request = (url) => {
    if (url.startsWith("issues?")) return { json: [] };
    if (url.startsWith("branches/")) return { json: { commit: { sha: "abc" } } };
    if (url.startsWith("actions/")) return { json: { workflow_runs: [{ conclusion: "success", head_sha: "abc" }] } };
    if (url.startsWith("pulls?")) return { json: [sib(11763), sib(11764), sib(11765)] };
    const files = /^pulls\/(\d+)\/files/.exec(url);
    if (files) return { json: [{ filename: file }] };
    const one = /^pulls\/(\d+)$/.exec(url);
    if (one) return { json: { head: { sha: `h${one[1]}` } } };
    return { error: `unexpected ${url}` };
  };
  const out = [];
  assert.equal(main([file, "--ignore-pr", "11765", "--ignore-pr", "11764", "--ignore-pr", "11763"], { request, log: (l) => out.push(l) }), 0);
  assert.equal(out[0], "= carve-gate go: deploy-red=ok pages-tip=ok queue=ok gardener=ok collisions=ok");
  out.length = 0;
  assert.equal(main([file, "--ignore-pr", "11765"], { request, log: (l) => out.push(l) }), 1);
  assert.deepEqual(out.slice(4), ["  NO gardener: open Gardener PR #11763 #11764",
    "  NO collisions: #11763 js/render/three/tlx.js, #11764 js/render/three/tlx.js"]);
  assert.equal(main([file, "--ignore-pr"], { request, log: () => {} }), 2);
  assert.equal(main([file, "--ignore-pr", "x"], { request, log: () => {} }), 2);
});
