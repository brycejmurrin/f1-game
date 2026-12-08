// An exact (slack 0) tree ratchet and a branch's OWN drop (friction 2026-12-08 r2 row 1). Before: gWrites had no
// at-ref measure, so a branch that removed six writes (334 -> 328) stayed LOOSE at commit, and the printed cure was
// `--update --lower-only --absolute`, which writes ratchets.json, a file a topic branch must not touch. Now the drop
// is the branch's fragment, bounded by what the branch itself removed, and a topic branch is never told `--absolute`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { attributeTree, scopeToBranch, mergeFragment, updateReceipt, exactCure, EXACT_CURE, triage, verdict, fragmentName } from "../../tools/check/ratchets.mjs";

const DEPLOY = "claude/f1-game-project-26h3ng";
const loose = (value, ceiling) => ({ file: "(tree)", metric: "gWrites", value, ceiling, over: Math.max(0, value - ceiling), slack: ceiling - value, slackMax: 0, slackRule: "the entry's own slack 0 (exact)", tree: true });

async function snap(row, baseValue) {
  const at = { gWrites: async (ref) => (assert.equal(ref, "BASE"), baseValue) };
  const rows = await attributeTree([row], { name: "claude--topic.json", base: "BASE", at, own: {} });
  const taken = scopeToBranch(updateReceipt(rows).changes, new Set());
  return { rows, frag: mergeFragment({}, taken) };
}

test("a branch's own drop on an exact tree ratchet lowers its fragment (334 -> 328, the evidence row)", async () => {
  const { rows, frag } = await snap(loose(328, 334), 334);
  assert.equal(rows[0].ownMin, -6, "measured at the merge base: the branch removed six");
  assert.deepEqual(frag, { tree: { gWrites: -6 } });
});

test("the lowering stops at the branch's own drop; what the tip removed stays the deploy branch's", async () => {
  // The base already counted 330: the branch removed 2, the other 4 came from elsewhere.
  const { frag } = await snap(loose(328, 334), 330);
  assert.deepEqual(frag, { tree: { gWrites: -2 } });
  // A branch that removed nothing writes no fragment, so no sibling goes over when it merges.
  assert.deepEqual((await snap(loose(328, 334), 328)).frag, {});
});

test("exactCure: a topic branch is never told --absolute; the deploy branch and a detached HEAD keep it", () => {
  const br = "claude/ratchet-groups-r2";
  assert.equal(exactCure(br), "exact ceiling (slack 0): this branch's own drop is its fragment's, never ratchets.json: "
    + `node tools/check/ratchets.mjs --update --lower-only (writes tests/data/ratchets.d/${fragmentName(br)}; the commit hook does it at commit); `
    + `a drop it did not make (the tip moved): node tools/ci/sync-pr.mjs ${br}`);
  assert.equal(fragmentName(br), "claude--ratchet-groups-r2.json");
  assert.equal(exactCure(br).split(" ").filter((w) => w === "--absolute").length, 0, "no --absolute on a topic branch");
  assert.equal(EXACT_CURE.split(" ").filter((w) => w === "--absolute").length, 1, "the deploy branch's cure keeps it");
  assert.equal(exactCure(DEPLOY), EXACT_CURE);
  assert.equal(exactCure("HEAD"), EXACT_CURE);
  assert.equal(exactCure(null), EXACT_CURE);
});

test("--failing triage prints the branch's cure on an exact LOOSE row", () => {
  const v = verdict([loose(328, 334)]);
  const head = "LOOSE  (tree) gWrites: 328 but ceiling 334";
  for (const branch of ["claude/ratchet-groups-r2", DEPLOY]) {
    const [line] = triage(v, { failing: true, branch }).lines;
    assert.equal(line.slice(0, head.length), head, line);
    assert.equal(line.slice(-exactCure(branch).length), exactCure(branch), `${branch}: its own cure ends the line`);
  }
});
