// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// merge-priority: landing tiers (red-fix > priority > normal > docs), the docs|code lane and the boarding order (#13306).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { TIERS, TIER, LANES, tierOf, laneOf, proseOnly, isDocsPath, boardOrder, rank, splitLanes, isProse, isCiDocs, PROSE_GLOBS } from "../../tools/ci/merge-priority.mjs";
import * as rearm from "../../tools/ci/pages-rearm.mjs";
import * as kind from "../../tools/ci/change-kind.mjs";

const L = (...names) => names.map((name) => ({ name }));

test("TIERS: red-fix > priority > normal > docs, numbered by index", () => {
  assert.deepEqual(TIERS, ["red-fix", "priority", "normal", "docs"]);
  assert.deepEqual([TIER["red-fix"], TIER.priority, TIER.normal, TIER.docs], [0, 1, 2, 3]);
  assert.deepEqual(LANES, ["docs", "code"]);
});

test("tierOf: every tier, and the first match wins", () => {
  assert.equal(tierOf({ labels: L("land", "deploy:red"), files: ["js/core/log.js"] }), 0, "deploy:red");
  assert.equal(tierOf({ head: { ref: "revert/2e5d2e9ec05e" }, labels: L("land"), files: ["js/core/log.js"] }), 0, "revert/* branch (pulls row)");
  assert.equal(tierOf({ ref: "revert/2e5d2e9ec05e", head: "0".repeat(40), files: ["js/core/log.js"] }), 0, "revert/* branch (a merge-train car: ref, head sha)");
  assert.equal(tierOf({ labels: L("land"), body: "## Hand-off\n- redFix: true\n", files: ["js/core/log.js"] }), 0, "redFix body line");
  assert.equal(tierOf({ labels: L("land", "priority"), files: ["js/core/log.js"] }), 1, "priority");
  assert.equal(tierOf({ labels: L("land"), files: ["js/core/log.js", "docs/DECISIONS.md"] }), 2, "normal");
  assert.equal(tierOf({ labels: L("land"), files: ["docs/DECISIONS.md", ".claude/skills/a/SKILL.md"] }), 3, "docs");
  assert.equal(tierOf({ labels: L("deploy:red", "priority"), files: ["docs/DECISIONS.md"] }), 0, "a prose-only red fix stays tier 0");
  assert.equal(tierOf({ labels: ["priority"], files: ["README.md"] }), 1, "a prose-only priority PR stays tier 1; string labels read too");
  assert.equal(tierOf({ labels: L("land") }), 2, "unread files are never docs");
  assert.equal(tierOf({ labels: L("land"), files: [] }), 2, "an empty diff is never docs");
});

test("redFix body marker: a whole `redFix: true` line only", () => {
  const tier = (body) => tierOf({ body, files: ["js/core/log.js"] });
  for (const ok of ["redFix: true", "- redFix: true", "* `redFix`: `true`", "  REDFIX:true  ", "## Hand-off\nredFix: true\nhead: abc"]) assert.equal(tier(ok), 0, ok);
  for (const no of ["redFix: false", "not a redFix: true here", "redFix: truely", "- redFix: true, maybe"]) assert.equal(tier(no), 2, no);
});

test("docs = pages.yml's paths-ignore AND CI's isCiDocs, both imported (no copy of either)", () => {
  assert.equal(isProse, rearm.isProse, "the very function pages-rearm exports");
  assert.equal(isCiDocs, kind.isCiDocs, "the very function change-kind exports");
  assert.equal(PROSE_GLOBS, rearm.PROSE_GLOBS);
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/pages.yml"), "utf8");
  const block = yml.split(/\n\s*paths-ignore:\s*\n/)[1];
  const globs = [];
  for (const line of block.split("\n")) { const m = line.match(/^\s*-\s*"([^"]+)"\s*$/); if (!m) break; globs.push(m[1]); }
  assert.deepEqual(globs, PROSE_GLOBS, "pages.yml paths-ignore, verbatim");
  // pages.yml ignores all of .claude/**; CI tests hooks, settings and skill scripts: those are never docs.
  for (const f of [".claude/hooks/bash-guard.py", ".claude/settings.json", ".claude/skills/x/run.mjs", ".codex/config.toml", ".githooks/README.md"])
    assert.equal(isDocsPath(f), false, f);
  for (const f of ["docs/agent-index.json", "README.md", ".claude/skills/steward/SKILL.md", ".cursor/rules/apex-shared.mdc", "js/circuits/AGENTS.md"])
    assert.equal(isDocsPath(f), true, f);
  assert.equal(proseOnly([".agents/skills/round"]), false);
  assert.equal(proseOnly(["./docs/ARCHITECTURE.md"]), true, "a ./ prefix reads as the bare path");
});

test("laneOf: docs only when every path is prose; independent of the tier", () => {
  assert.equal(laneOf({ files: ["docs/ARCHITECTURE.md", "AGENTS.md"] }), "docs");
  assert.equal(laneOf({ labels: L("deploy:red"), files: ["docs/ARCHITECTURE.md"] }), "docs", "a prose-only red fix rides the docs lane");
  assert.equal(laneOf({ files: ["docs/ARCHITECTURE.md", "tools/ci/merge-train.mjs"] }), "code");
  assert.equal(laneOf({}), "code", "unread: code");
});

test("boardOrder: tier, then STARVED, then the fold seat, then age, then PR number; a total order", () => {
  const car = (pr, o = {}) => ({ pr, tier: 2, starved: false, pos: Infinity, created: "2026-12-17T10:00:00Z", ...o });
  const cars = [
    car(9, { tier: 3, starved: true }),           // docs, even starved, after every normal car
    car(8),                                        // normal, unseated, same age as 7: lower number first
    car(7),
    car(6, { created: "2026-12-17T09:00:00Z" }),  // normal, older
    car(5, { pos: 1 }),                            // normal, seated second
    car(4, { pos: 0 }),                            // normal, seated first
    car(3, { starved: true }),                     // normal, starved
    car(2, { tier: 1 }),                           // priority
    car(1, { tier: 0, created: "2026-12-17T18:00:00Z" }), // red fix, newest
  ];
  assert.deepEqual([...cars].sort(boardOrder).map((c) => c.pr), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  for (const a of cars) for (const b of cars) {
    const ab = Math.sign(boardOrder(a, b)), ba = Math.sign(boardOrder(b, a));
    assert.ok(ab === -ba, `antisymmetric #${a.pr} #${b.pr}`);
    assert.equal(ab === 0, a === b, `only a car equals itself (#${a.pr} #${b.pr})`);
  }
  assert.equal(boardOrder(car(1), { pr: 2, created: car(2).created }), -1, "a missing tier is normal, a missing pos is unseated");
});

// A real board: the open `land` PRs of 2026-12-17 ~19:17Z (pulls list, labels, created_at, pulls/<n>/files), plus
// three real PRs of the same day for the tiers that board had none of: #12993 (revert-red, deploy:red), #13195
// (priority) and #12926 (prose-only). Files abridged to what decides the lane.
const BOARD = [
  { number: 13302, head: { ref: "claude/hud-fill-transform-13065" }, created: "2026-12-17T19:06:45Z", labels: L("land", "lane:claude"), files: ["css/hud.css", "js/ui/hud.js", "tests/unit/hud-feel.test.mjs"] },
  { number: 13289, head: { ref: "claude/guard-reset-ahead" }, created: "2026-12-17T18:46:45Z", labels: L("land", "lane:claude", "config-ok"), files: [".claude/hooks/bash-guard.py", "tests/unit/bash-guard-hardening.test.mjs"] },
  { number: 13285, head: { ref: "claude/track-maps-dead-plan-13125" }, created: "2026-12-17T18:32:39Z", labels: L("land", "lane:claude"), files: ["js/ui/track-maps.js", "tests/groups.json"] },
  { number: 13276, head: { ref: "claude/hunt-data-1217-13141" }, created: "2026-12-17T18:17:03Z", labels: L("land", "lane:claude"), files: ["docs/ARCHITECTURE.md", "js/data/export.js"] },
  { number: 13243, head: { ref: "claude/physics-specs-13158" }, created: "2026-12-17T13:45:13Z", labels: L("land", "lane:claude"), files: ["tests/specs/physics-boot.spec.js"] },
  { number: 13210, head: { ref: "cursor/hook-messages-dedupe" }, created: "2026-12-17T10:35:18Z", labels: L("land", "lane:cursor", "config-ok"), files: [".cursor/hooks/stop-gate.py", ".githooks/pre-push"] },
  { number: 13195, head: { ref: "claude/mesa-socket-path-13192" }, created: "2026-12-17T09:35:42Z", labels: L("land", "priority", "lane:claude"), files: ["tests/unit/ci-ship-smoke-renderer.test.mjs"] },
  { number: 13190, head: { ref: "claude/fix-retro-hooks" }, created: "2026-12-17T09:23:02Z", labels: L("land", "lane:claude", "config-ok", "ratchet-raise"), files: [".claude/hooks/bash-guard.py", ".claude/skills/check-changes/SKILL.md", "docs/agent-index.json"] },
  { number: 12993, head: { ref: "revert/2e5d2e9ec05e" }, created: "2026-12-17T06:54:48Z", labels: L("land", "deploy:red"), files: [".agents/skills/round", ".claude/skills/README.md"] },
  { number: 12945, head: { ref: "cursor/career-backup-batch-12927" }, created: "2026-12-17T03:32:46Z", labels: L("land", "lane:cursor"), files: ["docs/changelog.d/README.md", "js/career/career-backup.js"] },
  { number: 12926, head: { ref: "claude/codex-delegation-ownership" }, created: "2026-12-17T02:46:26Z", labels: L("land", "config-ok"), files: [".claude/skills/handoff/SKILL.md", "AGENTS.md", "docs/DECISIONS.md"] },
];

test("a real mixed queue: red fix, priority, starved, seated, oldest, then docs; lanes split in order", () => {
  const starved = new Set([13243]);
  const seat = new Map([[13285, 0], [13302, 1]]); // the last screen measured #13285 then #13302 green at these heads
  const cars = BOARD.map((p) => ({ ...p, pr: p.number, starved: starved.has(p.number), pos: seat.get(p.number) ?? Infinity }));
  const ranked = rank(cars);
  assert.deepEqual(ranked.map((c) => `${c.pr}:${TIERS[c.tier]}`), [
    "12993:red-fix", "13195:priority",
    "13243:normal", // starved
    "13285:normal", "13302:normal", // seated, in seat order
    "12945:normal", "13190:normal", "13210:normal", "13276:normal", "13289:normal", // oldest first (#13190: a hook is code)
    "12926:docs",
  ]);
  const lanes = splitLanes(ranked);
  assert.deepEqual(lanes.docs.map((c) => c.pr), [12926], "#13276 touches js/, #13190 a hook, #12993 an .agents link: all code");
  assert.deepEqual(lanes.code.map((c) => c.pr), ranked.filter((c) => c.pr !== 12926).map((c) => c.pr), "order kept");
  assert.deepEqual(BOARD.map((p) => p.number), cars.map((c) => c.pr), "rank copies; the input order is untouched");
});
