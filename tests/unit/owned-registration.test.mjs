// owned-registration.mjs (#13319): the registration files a brief's OWNED needs for a NEW tool or test file, so a
// worker's first commit is not refused by test:guards. Fixtures are the four BLOCKED issues of 2026-12-17.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registrationPaths, isIndexedTool, isTestFile, kindOf, ownedSuffix, trackedFiles, main } from "../../tools/ci/owned-registration.mjs";
import { walkTools } from "../../tools/gen/gen-tools-readme.mjs";

/** Fixture paths built from names, so docs-integrity does not read them as file references. */
const ci = (n) => `tools/ci/${n}.mjs`, unit = (n) => `tests/unit/${n}.test.mjs`;
const TOOL = ["tools/README.md", "docs/agent-output/policies.json", "docs/agent-output/catalog.json"];
const TEST = ["tests/groups.json", "package.json"];
/** Tracked = everything but the issue's new files. */
const notNew = (fresh) => (p) => !fresh.includes(p);
const paths = (r) => r.add.map((a) => a.path).sort();

// Each issue's new files, and the registration paths its worker asked the orchestrator for (the ruled OWNED lines).
const ISSUES = {
  13303: { fresh: [ci("auto-sync"), unit("auto-sync")], other: [".github/workflows/auto-sync.yml", "docs/DECISIONS.md"],
    asked: ["tests/groups.json", "package.json", "docs/agent-output/policies.json"] },
  13305: { fresh: [ci("ci-freeze"), unit("ci-freeze"), "tools/ci/tip-alarm.mjs", "tests/unit/tip-alarm.test.mjs"], other: ["tools/ci/pr-board.mjs"],
    asked: ["tests/groups.json", "package.json", "docs/agent-output/policies.json", "docs/agent-output/catalog.json", "tools/README.md"] },
  13306: { fresh: [ci("merge-priority"), unit("merge-priority")], other: ["docs/DECISIONS.md"],
    asked: ["tests/groups.json", "package.json"] },
  13308: { fresh: [ci("train-size"), unit("train-size"), ci("train-replay"), unit("train-replay")], other: ["docs/DECISIONS.md"],
    asked: ["tests/groups.json", "package.json", "tools/README.md", "docs/agent-output/catalog.json"] },
};

for (const [n, f] of Object.entries(ISSUES)) {
  test(`#${n}: a new tool + its unit test add the tool rows and the test group, covering what the worker asked for`, () => {
    const r = registrationPaths([...f.fresh, ...f.other], { tracked: notNew(f.fresh) });
    assert.deepEqual(paths(r), [...TOOL, ...TEST].sort());
    assert.deepEqual(r.fresh, f.fresh);
    assert.deepEqual(f.asked.filter((p) => !paths(r).includes(p)), [], "a path the worker had to ask for is missing");
    assert.deepEqual(r.protected, []);
  });
}

test("an OWNED of existing files adds nothing", () => {
  const owned = ["tools/ci/orch-launch.mjs", "tests/unit/orch-launch.test.mjs", "docs/DECISIONS.md"];
  assert.deepEqual(registrationPaths(owned, { tracked: () => true }), { add: [], protected: [], fresh: [] });
});

test("a path OWNED already names is not added again; generated paths are tagged", () => {
  const r = registrationPaths([ci("x"), unit("x"), "package.json", "docs/agent-output/policies.json"], { tracked: notNew([ci("x"), unit("x")]) });
  assert.deepEqual(paths(r), ["docs/agent-output/catalog.json", "tests/groups.json", "tools/README.md"]);
  const kinds = Object.fromEntries(r.add.map((a) => [a.path, a.kind]));
  assert.deepEqual(kinds, { "tools/README.md": "generated", "docs/agent-output/catalog.json": "generated", "tests/groups.json": "hand" });
  assert.equal(kindOf("package.json"), "generated");
  assert.equal(ownedSuffix(r.add.filter((a) => a.path === "tools/README.md")), "tools/README.md (generator output only: npm run gen)");
});

test("only tool and test files trigger; globs, dirs and other new files do not", () => {
  const fresh = [`js/${"new.js"}`, `docs/notes/${"X.md"}`, "tests/unit/*.test.mjs", "tools/ci/", ci("_scratch"), `tests/helpers/${"h.mjs"}`];
  assert.deepEqual(registrationPaths(fresh, { tracked: () => false }).add, []);
  assert.ok(isTestFile(`tests/specs/${"a.spec.js"}`) && isTestFile(`tests/unit/${"a.test.cjs"}`) && !isTestFile(`tests/unit/${"a.mjs"}`));
  assert.ok(isIndexedTool("tools/gen/x.py") && !isIndexedTool("tools/README.md") && !isIndexedTool("tools/x/__pycache__/a.pyc"));
});

test("no registration path is PROTECTED today (orch-launch.test.mjs covers the REG-PROTECTED route)", async () => {
  const merge = await import("../../tools/ci/merge-gate.mjs");
  // None of today's registration paths is PROTECTED; pin that, so a policy change surfaces here.
  for (const p of [...TOOL, ...TEST]) assert.equal(merge.isProtectedConfigPath(p), false, p);
});

test("isIndexedTool agrees with gen-tools-readme's walkTools over the tracked tree", () => {
  const indexed = new Set(walkTools().map((r) => `tools/${r}`));
  const tracked = [...trackedFiles()].filter((p) => p.startsWith("tools/"));
  assert.ok(tracked.length > 100);
  assert.deepEqual(tracked.filter((p) => isIndexedTool(p) !== indexed.has(p)), []);
});

test("the CLI prints one +REG line per path and a tally", () => {
  const out = [];
  assert.equal(main([ci("new")], { log: (l) => out.push(l), tracked: () => false }), 0);
  assert.deepEqual(out, [`+REG tools/README.md (generated) for ${ci("new")}`, `+REG docs/agent-output/policies.json (hand) for ${ci("new")}`,
    `+REG docs/agent-output/catalog.json (generated) for ${ci("new")}`, "= owned-registration 1 new, 3 added, 0 protected"]);
  assert.equal(main([], { log: () => {} }), 2);
});

test("the CLI parses argv strictly: an unknown flag is usage (2), --help is 0", (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "log", () => {});
  assert.equal(main([ci("new"), "--jsn"], { log: () => {}, tracked: () => false }), 2);
  assert.equal(main(["--help"], { log: () => {} }), 0);
  assert.equal(main([ci("new"), "--json"], { log: () => {}, tracked: () => false }), 0);
});

// Dogfood (#13319 Done-when): this PR's own new files need exactly what it registers.
test("dogfood: this module and its test need the rows this PR adds", () => {
  const r = registrationPaths(["tools/ci/owned-registration.mjs", "tests/unit/owned-registration.test.mjs"], { tracked: notNew(["tools/ci/owned-registration.mjs", "tests/unit/owned-registration.test.mjs"]) });
  assert.deepEqual(paths(r), [...TOOL, ...TEST].sort());
});
