// Every exact (slack 0) tree ratchet can be measured at a git ref (friction 2026-12-08 r2 row 1): without an AT_REF
// measure, attributeTree gives a branch's own drop no ownMin, the commit hook cannot lower it into the branch's
// fragment, and the row stays LOOSE ("gWrites: 328 but ceiling 334 (slack 6 > the entry's own slack 0 (exact))").
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import cp from "node:child_process";
import { load, entry } from "../../tools/check/ratchets.mjs";
import { AT_REF, AT_REF_EXEMPT, perFileAt, sourceSliceTestsReport } from "../../tools/check/tree-counts.mjs";
import { ROOT } from "../helpers/root.mjs";

test("every exact tree ratchet has an at-ref measure, or sits at ceiling 0 where no drop exists", () => {
  const tree = load().tree || {};
  const exact = Object.entries(tree).filter(([m, raw]) => entry(raw, `tree ${m}`).slackMax === 0);
  assert.ok(exact.length >= 10, `found ${exact.length} exact tree metrics`);
  for (const [m, raw] of exact) {
    const { ceiling } = entry(raw, `tree ${m}`);
    if (Object.hasOwn(AT_REF_EXEMPT, m)) assert.equal(ceiling, 0, `${m} is exempt as "${AT_REF_EXEMPT[m]}" but its ceiling is ${ceiling}: give it an AT_REF measure`);
    else assert.equal(typeof AT_REF[m], "function", `exact tree metric ${m} (ceiling ${ceiling}) has no AT_REF measure`);
  }
  for (const m of ["gWrites", "sourceSliceTests", "implicitAsserts"]) assert.equal(typeof AT_REF[m], "function", m);
});

test("perFileAt: now minus each changed file's own delta (modified, deleted, added)", async () => {
  const now = { "a.js": "xx", "b.js": null, "c.js": "z", "d.txt": "ignored" };
  const then = { "a.js": "x", "b.js": "yyy", "c.js": null, "d.txt": "ignored too" };
  const count = (file, text) => (text == null || !file.endsWith(".js") ? 0 : text.length);
  const at = await perFileAt("REF", { total: 10, files: Object.keys(now), count,
    nowText: (f) => now[f], refText: (ref, f) => (assert.equal(ref, "REF"), then[f]) });
  // own = (2-1) + (0-3) + (1-0) + 0 = -1: the branch removed one net, so the ref had one more.
  assert.equal(at, 11);
  assert.equal(await perFileAt("REF", { total: 7, files: [], count }), 7, "no changed file: the count now");
});

test("sourceSliceTests at HEAD equals a full walk of HEAD's tests/", async (t) => {
  let names;
  try { names = cp.execFileSync("git", ["ls-tree", "-r", "--name-only", "HEAD", "tests/"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 }); }
  catch { t.skip("no git history in this checkout"); return; }
  const scanned = names.split("\n").filter((f) => /\.(m?js|cjs)$/.test(f)
    && !f.split("/").slice(1, -1).some((d) => d === "data" || /fixtures?$/.test(d)));
  const files = scanned.map((file) => ({ file, text: cp.execFileSync("git", ["show", `HEAD:${file}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 }) }));
  assert.equal(await AT_REF.sourceSliceTests("HEAD"), sourceSliceTestsReport(files).length);
});
