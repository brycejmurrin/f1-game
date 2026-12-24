// owned-registration.mjs (#13319): the registration files a brief's OWNED needs for a NEW tool or test file, so a
// worker's first commit is not refused by test:guards. Fixtures are the four BLOCKED issues of 2026-12-17.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registrationPaths, isIndexedTool, isTestFile, kindOf, ownedSuffix, trackedFiles, main } from "../../tools/ci/owned-registration.mjs";
import { walkTools } from "../../tools/gen/gen-tools-readme.mjs";

/** Fixture paths built from names, so docs-integrity does not read them as file references. */
const ci = (n) => `tools/ci/${n}.mjs`, unit = (n) => `tests/unit/${n}.test.mjs`;
const TOOL = ["tools/README.md", "docs/agent-output/policies.json", "docs/agent-output/catalog.json"];
const TEST = ["tests/groups.json", "docs/agent-index.json"];
/** Tracked = everything but the issue's new files. */
const notNew = (fresh) => (p) => !fresh.includes(p);
const paths = (r) => r.add.map((a) => a.path).sort();

// Each issue's new files, and the registration paths its worker asked the orchestrator for (the ruled OWNED lines).
// They also asked for package.json; a new test file no longer moves it (#14777 probes), so it is left out here.
const ISSUES = {
  13303: { fresh: [ci("auto-sync"), unit("auto-sync")], other: [".github/workflows/auto-sync.yml", "docs/DECISIONS.md"],
    asked: ["tests/groups.json", "docs/agent-output/policies.json"] },
  13305: { fresh: [ci("ci-freeze"), unit("ci-freeze"), "tools/ci/tip-alarm.mjs", "tests/unit/tip-alarm.test.mjs"], other: ["tools/ci/pr-board.mjs"],
    asked: ["tests/groups.json", "docs/agent-output/policies.json", "docs/agent-output/catalog.json", "tools/README.md"] },
  13306: { fresh: [ci("merge-priority"), unit("merge-priority")], other: ["docs/DECISIONS.md"],
    asked: ["tests/groups.json"] },
  13308: { fresh: [ci("train-size"), unit("train-size"), ci("train-replay"), unit("train-replay")], other: ["docs/DECISIONS.md"],
    asked: ["tests/groups.json", "tools/README.md", "docs/agent-output/catalog.json"] },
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

// #14777: #14746 and #14748 stopped to ask, because npm run gen rewrote docs/agent-index.json outside their OWNED.
test("#14777: a new unit test or spec adds docs/agent-index.json as generated, and not package.json", () => {
  for (const f of [unit("zz-new"), `tests/specs/${"zz-new.spec.js"}`]) {
    const r = registrationPaths([f], { tracked: () => false });
    assert.deepEqual(r.add.map((a) => [a.path, a.kind]), [["tests/groups.json", "hand"], ["docs/agent-index.json", "generated"]], f);
  }
});

test("an OWNED of existing files adds nothing", () => {
  const owned = ["tools/ci/orch-launch.mjs", "tests/unit/orch-launch.test.mjs", "docs/DECISIONS.md"];
  assert.deepEqual(registrationPaths(owned, { tracked: () => true }), { add: [], protected: [], fresh: [] });
});

test("a path OWNED already names is not added again; generated paths are tagged", () => {
  const r = registrationPaths([ci("x"), unit("x"), "docs/agent-index.json", "docs/agent-output/policies.json"], { tracked: notNew([ci("x"), unit("x")]) });
  assert.deepEqual(paths(r), ["docs/agent-output/catalog.json", "tests/groups.json", "tools/README.md"]);
  const kinds = Object.fromEntries(r.add.map((a) => [a.path, a.kind]));
  assert.deepEqual(kinds, { "tools/README.md": "generated", "docs/agent-output/catalog.json": "generated", "tests/groups.json": "hand" });
  assert.equal(kindOf("docs/agent-index.json"), "generated");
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

// #13333: a new skill implies its Codex mirror link and, when user-only, the USER_ONLY_SKILLS line; a new skill
// reference implies one link line in its SKILL.md. Fixture: #13328's OWNED as first filed (4 new skills).
const skill = (n) => `.claude/skills/${n}/SKILL.md`;
const PHONE = ["train", "needs", "seat", "new-orch"];
const GRANTED = [...PHONE.map((n) => `.agents/skills/${n}`), "tests/unit/agent-surface.test.mjs", skill("dispatcher")];

test("#13328: four new user-only skills + a dispatcher reference add exactly the three granted registrations", () => {
  const fresh = [...PHONE.map(skill), ".claude/skills/dispatcher/references/commands.md", ci("orch-successor"), unit("orch-successor")];
  const owned = [...fresh, ".claude/skills/dispatcher/references/orchestrator-brief.md", ".claude/skills/README.md",
    "tests/data/skill-routing/phone.json", "tools/ci/orch-cycle.mjs", "docs/DECISIONS.md", "tests/groups.json", "docs/TESTING.md",
    "docs/agent-output/policies.json", "package.json", "tools/README.md", "docs/agent-output/catalog.json",
    "docs/agent-index.json"]; // the last one is #14777's row, added so this pins the skill rows alone
  const r = registrationPaths(owned, { tracked: notNew(fresh), readText: () => null });
  assert.deepEqual(paths(r), [...GRANTED].sort());
  assert.deepEqual([...new Set(r.add.map((a) => a.rule))].sort(), ["skill-mirror", "skill-reference", "skill-user-only"]);
  assert.deepEqual(r.protected, []);
  const byPath = Object.fromEntries(r.add.map((a) => [a.path, a]));
  assert.equal(byPath[".agents/skills/train"].kind, "generated");
  assert.equal(byPath["tests/unit/agent-surface.test.mjs"].kind, "hand");
  assert.equal(byPath[skill("dispatcher")].kind, "hand");
  assert.equal(ownedSuffix([byPath[".agents/skills/needs"], byPath["tests/unit/agent-surface.test.mjs"], byPath[skill("dispatcher")]]),
    ".agents/skills/needs (mirror-skills.sh output only), tests/unit/agent-surface.test.mjs (USER_ONLY_SKILLS line only), "
    + `${skill("dispatcher")} (one link line only)`);
});

test("a new model-invokable skill gets only its mirror; the frontmatter flag decides USER_ONLY_SKILLS", () => {
  const fm = (extra) => `---\nname: x\ndescription: d\n${extra}---\n# x\ndisable-model-invocation: true\n`;
  const plain = registrationPaths([skill("x")], { tracked: () => false, readText: () => fm("") });
  assert.deepEqual(paths(plain), [".agents/skills/x"]);
  const userOnly = registrationPaths([skill("x")], { tracked: () => false, readText: () => fm("disable-model-invocation: true\n") });
  assert.deepEqual(paths(userOnly), [".agents/skills/x", "tests/unit/agent-surface.test.mjs"]);
});

test("existing skills, a new reference under a new skill, and non-skill .md files add no skill rows", () => {
  assert.deepEqual(registrationPaths([skill("steward"), ".claude/skills/steward/references/push.md"], { tracked: () => true }).add, []);
  // The new skill's SKILL.md is in OWNED already, so its reference adds no link row (only the skill's own rows).
  const r = registrationPaths([skill("y"), ".claude/skills/y/references/a.md"], { tracked: () => false, readText: () => "---\nname: y\n---\n" });
  assert.deepEqual(paths(r), [".agents/skills/y"]);
  const other = [".claude/skills/README.md", ".claude/skills/y/notes.md", ".claude/skills/y/references/deep/b.md", ".claude/agents/z.md"];
  assert.deepEqual(registrationPaths(other, { tracked: () => false, readText: () => null }).add, []);
});

test("the skill rows' registration paths are not PROTECTED", async () => {
  const merge = await import("../../tools/ci/merge-gate.mjs");
  for (const p of GRANTED) assert.equal(merge.isProtectedConfigPath(p), false, p);
});
