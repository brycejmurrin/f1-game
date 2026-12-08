// tree-counts-gwrites.test.mjs — AT_REF.gWrites (#9281 m2): a topic branch books its OWN drop in G façade writes
// at the merge-base, and an unchanged branch books nothing. Before it, gWrites (an exact ceiling) had no
// at-ref measure, so a G carve that removed a write could not commit (ratchets.mjs called it "not this branch's
// own change"). Behaviour over injected fixture text; no git.
//
// Run: node --test tests/unit/tree-counts-gwrites.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { AT_REF, gWritesAt } from "../../tools/check/tree-counts.mjs";
import { attributeTree, mergeFragment } from "../../tools/check/ratchets.mjs";

const REL = ["js", "net", "mod.js"].join("/");
const viaG = "const Mod = (() => { function create(G) { G.netNow = 1; G.netStart = 2; G.netNow++; } return { create }; })();";
const viaDeps = "const Mod = (() => { function create(deps) { deps.netNow = 1; deps.netStart = 2; deps.netNow++; } return { create }; })();";
/** gWritesAt over one changed module: `base` its text at the ref, `headWrites` today's real-scan count for it. */
const at = (base, headWrites, now) => gWritesAt("base", { now, nowByFile: new Map([[REL, headWrites]]), changed: [REL], readAt: () => base, owners: {} });
const none = (now) => gWritesAt("base", { now, nowByFile: new Map(), changed: [], owners: {} });
const row = (value, ceiling) => ({ tree: true, file: "(tree)", metric: "gWrites", value, ceiling, slack: ceiling - value, slackMax: 0, over: Math.max(0, value - ceiling) });

test("AT_REF measures gWrites, so ratchets.mjs can attribute a gWrites drop", () => {
  assert.equal(typeof AT_REF.gWrites, "function");
});

test("a branch that moves a module's G writes to a deps bag measures them back at the base", async () => {
  assert.equal(await at(viaG, 0, 97), 100, "the base had the 3 writes the head no longer makes");
  assert.equal(await at(viaG, 3, 100), 100, "a changed file with the same writes cancels");
  assert.equal(await at(null, 3, 100), 97, "a module the branch adds was not at the base");
  assert.equal(await at(viaDeps, 0, 100), 100, "a create(deps) module was never handed G: its deps writes are not façade writes");
  assert.equal(await none(100), 100, "nothing changed: the base is today's count");
});

test("a module's own writes (its g-owners entry) are not façade writes on either side", async () => {
  const owned = await gWritesAt("base", { now: 0, nowByFile: new Map(), changed: [REL], readAt: () => viaG, owners: { netNow: REL, netStart: REL } });
  assert.equal(owned, 0);
});

test("the branch's own drop books in its fragment; an unchanged branch books nothing", async () => {
  const own = await attributeTree([row(328, 334)], { name: "x.json", base: "base", own: {}, at: { gWrites: () => at(viaG.replace("G.netNow++;", "G.netNow++; G.a = 1; G.b = 2; G.c = 3;"), 0, 328) } });
  assert.equal(own[0].ownMin, -6);
  assert.deepEqual(mergeFragment({}, own), { tree: { gWrites: -6 } });

  const loose = await attributeTree([row(328, 334)], { name: "x.json", base: "base", own: {}, at: { gWrites: () => none(328) } });
  assert.equal(loose[0].ownMin, 0, "the slack is the tip's, not this branch's");
  assert.deepEqual(mergeFragment({}, loose), { tree: {} });
});
