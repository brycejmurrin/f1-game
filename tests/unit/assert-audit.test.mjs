// assert-audit — a test that asserts nothing is prose too.
//
// tools/ci/test-observed.mjs answers "has this test ever run?". This is the
// question that survives a yes: when it ran, did it CHECK anything? A body with
// no assertion passes as long as the page does not throw, and it reports as a
// green tick beside real tests.
//
// The tool's own failure mode is the one that matters most here, and the first
// version shipped it: a lexical scan of the test BODY calls hud-audit's eight
// steer-mode tests vacuous, because every one of them asserts through
// `assertHud(page, mode)` and nothing else. Fifty "zero-assertion tests" of
// which ten were false positives is a report nobody acts on. Helper following
// is therefore not a refinement of this tool, it is the tool — and it gets the
// first two tests below.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as espree from "espree";
import { scanSource, audit, CAPTURE_HARNESSES } from "../../tools/ci/assert-audit.mjs";

import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const one = (src) => scanSource(src).tests[0];

test("a bare body with no assertion is vacuous", () => {
  const t = one(`test("captures a screen", async ({ page }) => {
    await page.goto("/");
    await page.screenshot({ path: "x.png" });
  });`);
  assert.equal(t.verdict, "vacuous");
});

test("an assertion reached ONLY through a helper still counts", () => {
  // The exact shape of hud-audit's eight steer-mode tests.
  const t = one(`
    async function assertHud(page) { await expect(page.locator("#hud")).toBeVisible(); }
    test("touch", async ({ page }) => { await assertHud(page); await shot(page, "x"); });`);
  assert.equal(t.verdict, "asserting");
  assert.equal(t.viaHelper, true);
});

test("helper following is transitive, and terminates on a cycle", () => {
  const t = one(`
    const a = async (p) => b(p);
    const b = async (p) => { a(p); await expect(p).toBeTruthy(); };
    test("x", async ({ page }) => { await a(page); });`);
  assert.equal(t.verdict, "asserting");
});

test("a wait-only body is IMPLICIT — weak, but not nothing", () => {
  // waitForFunction fails on timeout, so it does check something. Grading it
  // as vacuous overstates the problem; grading it as asserting hides it.
  const t = one(`test("boots", async ({ page }) => {
    await page.waitForFunction(() => window.__apex);
    await page.locator("#hud").waitFor({ state: "visible" });
  });`);
  assert.equal(t.verdict, "implicit");
  assert.equal(t.direct, 0);
});

test("an empty .catch(() => {}) is reported — a rejection becomes a pass", () => {
  const t = one(`test("x", async ({ page }) => {
    await page.waitForFunction(() => done, { timeout: 8000 }).catch(() => {});
    expect(1).toBe(1);
  });`);
  assert.equal(t.swallow, 1);
});

test("a skipped test is flagged, not counted among the live ones", () => {
  const t = one(`test.skip("not now", async () => {});`);
  assert.equal(t.skipped, true);
});

test("test.describe is a suite, not a test", () => {
  const src = `test.describe("group", () => { test("leaf", async () => { expect(1).toBe(1); }); });`;
  const { tests } = scanSource(src);
  assert.deepEqual(tests.map((t) => t.title), ["leaf"]);
});

test("every spec parses", () => {
  // A parse failure drops a whole file from the denominator, which reads as
  // "nothing to worry about in there".
  const bad = audit().filter((r) => r.parseError);
  assert.deepEqual(bad.map((b) => `${b.file}: ${b.parseError}`), []);
});

test("the audit sees the whole suite — anti-vacuity on itself", () => {
  // If extraction broke, every count would collapse to zero and the tool would
  // report a perfectly clean tree rather than failing.
  const all = audit().flatMap((r) => r.tests);
  // Floors follow the tree: every spec/unit file declares at least one test, and nearly all assert.
  const files = audit().length;
  assert.ok(all.length >= files, `${all.length} declared tests across ${files} files`);
  assert.ok(all.filter((t) => t.verdict === "asserting").length > all.length * 0.8,
    "most declared tests should read as asserting");
  assert.ok(all.some((t) => t.viaHelper), "helper following resolved nothing at all");
});

test("hud-audit's steer-mode tests assert through assertHud — the false positive, pinned", () => {
  const row = audit().find((r) => r.file === "tests/specs/hud-audit.spec.js");
  assert.ok(row, "tests/specs/hud-audit.spec.js has moved or gone");
  const steer = row.tests.filter((t) => /tilt|buttons|touch/.test(t.title));
  assert.ok(steer.length >= 1, "the steer-mode tests were found");
  for (const t of steer) {
    assert.equal(t.verdict, "asserting", `${t.title} read as ${t.verdict}`);
    assert.equal(t.viaHelper, true);
  }
});

test("NO test in the default suite is vacuous outside a declared capture harness", () => {
  // The ratchet. A capture harness whose product is a PNG gallery is
  // legitimately assertion-free — the fix for those is to move them out of the
  // default suite, not to bolt an expect() on. Anywhere else, a body that
  // checks nothing is a green tick that means nothing.
  const bad = audit().flatMap((r) =>
    CAPTURE_HARNESSES.has(r.file)
      ? []
      : r.tests.filter((t) => t.verdict === "vacuous" && !t.skipped)
               .map((t) => `${r.file}:${t.line} ${t.title}`));
  assert.deepEqual(bad, []);
});

test("the declared capture harnesses are still capture harnesses", () => {
  // The allow-list is only safe while it stays small and stays true. A file
  // that grew real assertions should leave the list; one that no longer exists
  // must not sit here granting an exemption to nothing.
  const rows = audit();
  for (const file of CAPTURE_HARNESSES) {
    const row = rows.find((r) => r.file === file);
    assert.ok(row, `${file} is exempted but does not exist`);
    assert.equal(row.tests.filter((t) => t.verdict === "asserting").length, 0,
      `${file} now has real assertions — take it off the capture-harness list`);
  }
});

test("an aliased test import is still a test — `import { test as freshTest }`", () => {
  // An unrecognised name is not a warning, it is silence: those tests drop out
  // of the ratchet entirely, so one could lose its last assertion and nothing
  // would say so. tests/specs/tracks-walls.spec.js imports BOTH sharedTest and the
  // virgin `test` under an alias, because one of its tests mutates physics the
  // shared reset does not rewind — a legitimate shape the tool must not blind
  // itself to.
  const src = `import { sharedTest as test, test as freshTest, expect } from "./fixtures.js";
    test("shared one", async () => { expect(page).toBeTruthy(); });
    freshTest("virgin one", async () => {});`;
  const { tests } = scanSource(src);
  assert.deepEqual(tests.map((t) => [t.title, t.verdict]),
    [["shared one", "asserting"], ["virgin one", "vacuous"]]);
});

test("an alias of something that is NOT a test function is not a test", () => {
  const src = `import { expect as check } from "./fixtures.js";
    check("not a test", 1);`;
  assert.deepEqual(scanSource(src).tests, []);
});

// ── tests/unit joins the vacuity ratchet (round 6) ───────────────────────────
// audit() defaulted to tests/specs for the tool's whole life, so the 960+ unit
// suites were never vacuity-scanned — a blind spot in the repo's own
// truth-instrument. "Asserting" is what scanSource checks, no more: some
// expect()/assert() (directly or via a same-file helper) that is not inside a
// try whose catch swallows and does not take only literal arguments. It does
// not prove the assert runs (one in a callback nobody calls still counts).
// This test keeps every unit test (.test.mjs and .test.cjs) at that bar.
const UNIT_SUITE = /\.test\.(?:mjs|cjs)$/;
test("every tests/unit suite is scanned and none is vacuous or swallowing", () => {
  const dir = path.join(ROOT, "tests/unit");
  const rows = [];
  for (const f of fs.readdirSync(dir).filter((n) => UNIT_SUITE.test(n)).sort()) {
    rows.push(scanSource(fs.readFileSync(path.join(dir, f), "utf8"), "tests/unit/" + f));
  }
  const all = rows.flatMap((r) => r.tests);
  const unitFiles = fs.readdirSync(dir).filter((n) => UNIT_SUITE.test(n)).length;
  assert.ok(rows.some((r) => r.file.endsWith(".test.cjs")), "the .test.cjs suites dropped out of the scan");
  assert.ok(rows.length === unitFiles && all.length >= unitFiles,
    `unit scan looks broken: ${rows.length} files / ${all.length} tests`);
  const bad = all.filter((t) => !t.skipped && t.verdict !== "asserting")
    .map((t) => `${t.title} [${t.verdict}]`);
  assert.deepEqual(bad, [],
    "a tests/unit test asserts nothing — give it a real assertion or skip-with-reason");
  const swallows = rows.flatMap((r) => r.tests.filter((t) => t.swallow > 0)
    .map((t) => `${r.file}:${t.line} ${t.title}`));
  assert.deepEqual(swallows, [], "a tests/unit test swallows a rejection");
});

// titleOf() keeps a Literal or a TemplateLiteral and drops every other title
// expression. The ratchet above only grades tests scanSource returned, so
// test(name, () => {}) never appears in `all` and can assert nothing forever.
// A template literal is the title form the scanner already records.
const TITLE_TEST_FNS = new Set(["test", "sharedTest", "it"]);
const TITLE_MODS = new Set(["only", "skip", "fixme", "serial", "parallel", "slow"]);

function titleCallee(node) {
  let cur = node;
  const mods = [];
  while (cur.type === "MemberExpression" && !cur.computed && cur.property.type === "Identifier") {
    mods.unshift(cur.property.name);
    cur = cur.object;
  }
  return cur.type === "Identifier" ? { base: cur.name, mods } : null;
}

function walkTitleAst(node, fn) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const n of node) walkTitleAst(n, fn); return; }
  fn(node);
  for (const k of Object.keys(node)) {
    if (k === "loc" || k === "range" || k === "start" || k === "end") continue;
    walkTitleAst(node[k], fn);
  }
}

test("every tests/unit test() is visible to the vacuity scan", () => {
  const dir = path.join(ROOT, "tests/unit");
  const missed = [];
  for (const f of fs.readdirSync(dir).filter((n) => UNIT_SUITE.test(n)).sort()) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    const scanned = scanSource(src, "tests/unit/" + f);
    if (scanned.parseError) {
      missed.push(`tests/unit/${f}: ${scanned.parseError}`);
      continue;
    }
    const seen = new Map();
    for (const t of scanned.tests) seen.set(t.line, (seen.get(t.line) || 0) + 1);
    const ast = espree.parse(src, { ecmaVersion: "latest", sourceType: "module", loc: true });
    const declared = new Map();
    walkTitleAst(ast, (n) => {
      if (n.type !== "CallExpression") return;
      const r = titleCallee(n.callee);
      if (!r || !TITLE_TEST_FNS.has(r.base)) return;
      if (r.mods.includes("describe") || !r.mods.every((m) => TITLE_MODS.has(m))) return;
      const body = [...n.arguments].reverse().find(
        (a) => a && (a.type === "ArrowFunctionExpression" || a.type === "FunctionExpression"));
      if (!body) return;
      declared.set(n.loc.start.line, (declared.get(n.loc.start.line) || 0) + 1);
    });
    for (const [line, count] of declared) {
      if ((seen.get(line) || 0) < count) {
        missed.push(`tests/unit/${f}:${line} scanSource drops a test whose title is not a literal or template — use a template literal title`);
      }
    }
  }
  assert.deepEqual(missed, []);
});

// ── #10310: what the audit could not see ─────────────────────────────────────
test("P4: an assert inside a try whose catch swallows is not an assertion", () => {
  const swallowed = one(`test("x", async () => { try { assert.equal(f(), 2); } catch {} });`);
  assert.equal(swallowed.verdict, "vacuous");
  const logged = one(`test("x", async () => { try { assert.equal(f(), 2); } catch (e) { console.log(e); } });`);
  assert.equal(logged.verdict, "vacuous", "a catch that only logs still swallows");
  const rethrown = one(`test("x", async () => { try { assert.equal(f(), 2); } catch (e) { cleanup(); throw e; } });`);
  assert.equal(rethrown.verdict, "asserting", "a rethrowing catch keeps the assert");
  const inHandler = one(`test("x", () => { try { parse(s); } catch (e) { assert.equal(e.code, "BAD"); } });`);
  assert.equal(inHandler.verdict, "asserting", "the handler's own asserts count");
  const viaHelper = one(`const check = () => { try { expect(x).toBe(1); } catch {} };
    test("x", () => { check(); });`);
  assert.equal(viaHelper.verdict, "vacuous", "a helper that swallows its own assert lends none");
});

test("P4: an assert whose arguments are all literals is not an assertion; assert.fail is", () => {
  assert.equal(one(`test("x", () => { assert.ok(true); });`).verdict, "vacuous");
  assert.equal(one(`test("x", () => { expect(1).toBe(1); });`).verdict, "vacuous");
  assert.equal(one("test(`x`, () => { assert.equal(`a`, 'a'); });").verdict, "vacuous");
  assert.equal(one(`test("x", () => { assert.ok(v, "msg"); });`).verdict, "asserting");
  assert.equal(one(`test("x", () => { if (bad) assert.fail("unreachable"); });`).verdict, "asserting");
});

test("P3: audit() walks subdirectories and plain modules that declare tests (tests/specs/foundation/*.js)", () => {
  const dir = mkTmpDir("assert-audit-");
  try {
    fs.mkdirSync(path.join(dir, "foundation"));
    fs.writeFileSync(path.join(dir, "foundation", "planted.js"), `import { test, expect } from "@playwright/test";
export default function register() {
  test("asserts", async ({ page }) => { expect(await page.title()).toBeTruthy(); });
  test("checks nothing", async ({ page }) => { await page.goto("/"); });
  test.skip("later", async ({ page }) => { expect(page).toBeTruthy(); });
}\n`);
    fs.writeFileSync(path.join(dir, "foundation", "helper.js"), "export const BOOT = 1;\n");
    const rows = audit(dir);
    assert.deepEqual(rows.map((r) => path.basename(r.file)), ["planted.js"], "a module that declares no test is not a test file");
    assert.deepEqual(rows[0].tests.map((t) => [t.title, t.verdict, t.skipped]),
      [["asserts", "asserting", false], ["checks nothing", "vacuous", false], ["later", "asserting", true]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("P3: the shipped audit includes tests/specs/foundation", () => {
  const files = audit().map((r) => r.file);
  assert.ok(files.some((f) => f.startsWith("tests/specs/foundation/")), "tests/specs/foundation/*.js dropped out of the audit");
});
