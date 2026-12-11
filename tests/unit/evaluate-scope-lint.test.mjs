// evaluate-scope-lint — page.evaluate() callbacks may not close over Node.
//
// `page.evaluate(fn)` does not CALL fn. It serialises it, ships it to the
// browser and evaluates it there, so the callback has no access to the module
// scope it was written in. A Node-side `const` read inside it is not a closure,
// it is a ReferenceError in the page — and the test then fails for a reason
// with nothing to do with what it asserts.
//
// This cost a commit. 58614db2 introduced FLAT_LAUNCH / CLIMB_LAUNCH as module
// constants and used them inside the evaluate; every elevation track died, four
// of which had been green, and it read as a physics regression. The lint finds
// exactly those two sites in that commit — asserted below against the real
// file, not a fixture, because a lint that only catches its own examples
// catches nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lintSource, lintAll } from "../../tools/check/evaluate-scope-lint.mjs";
import { ROOT } from "../helpers/root.mjs";


test("a Node-side const read inside evaluate() is an error", () => {
  const src = `const LAUNCH = 40;
    await page.evaluate(() => { window.__apex.jump(0, LAUNCH, 0); });`;
  const bad = lintSource(src);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].name, "LAUNCH");
});

test("passing it in as an argument is the fix, and lints clean", () => {
  const src = `const LAUNCH = 40;
    await page.evaluate(({ LAUNCH }) => { window.__apex.jump(0, LAUNCH, 0); }, { LAUNCH });`;
  assert.deepEqual(lintSource(src), []);
});

test("page globals and the game's own globals are allowed", () => {
  const src = `await page.evaluate(() => {
      const a = window.__apex; Tracks.LIST.length; Math.max(1, 2);
      return document.querySelectorAll("div").length;
    });`;
  assert.deepEqual(lintSource(src), []);
});

test("waitForFunction is checked too — same boundary, same trap", () => {
  const src = `const TIMEOUT_SPEED = 5;
    await page.waitForFunction(() => window.__apex.probe().speed > TIMEOUT_SPEED);`;
  const bad = lintSource(src);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].method, "waitForFunction");
});

for (const method of ["$eval", "$$eval"]) {
  test(`${method} checks the second argument callback for Node captures`, () => {
    const bad = lintSource(`const LIMIT = 40;
      await page.${method}(".car", (elements) => elements.length > LIMIT);`);
    assert.equal(bad.length, 1);
    assert.equal(bad[0].name, "LIMIT");
    assert.equal(bad[0].method, method);
  });

  test(`${method} allows a value passed through its third argument`, () => {
    assert.deepEqual(lintSource(`const LIMIT = 40;
      await page.${method}(".car", (elements, limit) => elements.length > limit, LIMIT);`), []);
  });
}

// The exact shape 58614db2 shipped, kept inline so this file asserts something
// real even where the commit is unreachable. CI's guards job checked out SHALLOW
// (`actions/checkout` with no fetch-depth) when this was written, so a
// `git show <old-sha>` there failed outright — which is how the first version of this test turned CI red
// while passing locally on a full clone. A guard that only works on one machine
// is the same species of problem as a test that never runs.
const BROKEN_SHAPE = `
const FLAT_LAUNCH = 40;
const CLIMB_LAUNCH = 10;
test("x", async ({ page }) => {
  const r = await page.evaluate(() => {
    window.__apex.jump(0.0, FLAT_LAUNCH, 0);
    window.__apex.jump(upAt, CLIMB_LAUNCH, 0);
    return 1;
  });
});`;

test("it catches the shape that actually broke — both sites", () => {
  const bad = lintSource(BROKEN_SHAPE);
  assert.deepEqual(bad.map((b) => b.name).sort(), ["CLIMB_LAUNCH", "FLAT_LAUNCH"]);
});

test("and catches it in the REAL file, wherever history is available", (t) => {
  // Strongest form of the check, run whenever the clone has the commit: if the
  // analysis ever stops resolving module bindings, the synthetic cases above
  // could keep passing while the lint silently detects nothing in real code.
  // Skipped rather than failed on a shallow clone — absence of history is not
  // evidence of a defect.
  let broken;
  try {
    execFileSync("git", ["cat-file", "-e", "58614db2^{commit}"], { cwd: ROOT, stdio: "ignore" });
    broken = execFileSync("git", ["show", "58614db2:tests/specs/elevation-tracks.spec.js"],
                          { cwd: ROOT, encoding: "utf8", maxBuffer: 8 << 20 });
  } catch (_) {
    // Shallow clone (CI guards job): say so, rather than pass having checked nothing.
    t.skip("commit 58614db2 is not in this clone (shallow) — the real-file check did not run; the inline shape above did");
    return;
  }
  const bad = lintSource(broken);
  assert.deepEqual(bad.map((b) => b.name).sort(), ["CLIMB_LAUNCH", "FLAT_LAUNCH"]);
});

test("a Node binding named like a page global is still a Node binding (#10728 K4)", () => {
  const bad = lintSource(`const Teams = require("x");
    await page.evaluate(() => Teams.length);`);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].name, "Teams");
  assert.equal(bad[0].shadowsPageGlobal, true);
  assert.equal(lintSource(`import Teams from "./x.js";
    await page.evaluate(() => Teams);`).length, 1);
});

// A spec root with the violation one directory down, as tests/specs/foundation/ has.
function fixtureRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-scope-lint-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "sub"));
  fs.writeFileSync(path.join(dir, "ok.spec.js"), "await page.evaluate(() => window.__apex);\n");
  fs.writeFileSync(path.join(dir, "sub", "x.js"),
    "const nodeVar = 1;\nexport const f = (page) => page.evaluate(() => nodeVar);\n");
  return dir;
}

test("spec subdirectories and non-.spec.js helpers are linted (#10728 K2)", (t) => {
  const root = fixtureRoot(t);
  const rows = lintAll(root);
  assert.equal(rows.length, 1);
  assert.equal(path.relative(root, rows[0].file), path.join("sub", "x.js"));
  assert.deepEqual(rows[0].violations.map((v) => v.name), ["nodeVar"]);
});

test("--json exits 1 when it reports a violation (#10728 K3)", (t) => {
  const cli = path.join(ROOT, "tools/check/evaluate-scope-lint.mjs");
  const r = spawnSync(process.execPath, [cli, "--json", "--root", fixtureRoot(t)], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(JSON.parse(r.stdout)[0].violations[0].name, "nodeVar");
});

test("the tree is clean", () => {
  const rows = lintAll();
  const msg = rows.flatMap((r) => r.parseError
    ? [`${r.file}: ${r.parseError}`]
    : r.violations.map((v) => `${r.file}:${v.line} ${v.method}() closes over ${v.name}`));
  assert.deepEqual(msg, []);
});
