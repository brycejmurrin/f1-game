// #12338 (Bryce, option B, 2026-12-15): the coordination CLIs are allowed in .claude/settings.json so overnight
// orchestrator and shepherd runs skip classifier denials. Owner-only labels (hold, config-ok, ratchet-raise) stay
// refused by bash-guard.py, which runs before any allow rule (tests/unit/bash-guard-hardening.test.mjs). A blanket
// PATCH of issues/comments/* is NOT allowed: the hook checks only the new body, not whose comment it rewrites.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const settings = JSON.parse(readFileSync(new URL("../../.claude/settings.json", import.meta.url), "utf8"));
const { allow = [], deny = [], ask = [] } = settings.permissions || {};

const COORDINATION_ALLOWS = [
  "Bash(node tools/ci/ship-pr.mjs:*)",
  "Bash(node tools/ci/gh-body.mjs:*)",
  "Bash(node tools/ci/brief.mjs:*)",
  "Bash(node tools/ci/orch-restore.mjs:*)",
  "Bash(node tools/ci/status-board.mjs:*)",
  "Bash(node tools/ci/pr-board.mjs:*)",
  "Bash(node tools/ci/ready-sweep.mjs:*)",
  "Bash(gh api -X POST repos/brycejmurrin/f1-game/issues/*/labels*)",
];

const inner = (rule) => rule.replace(/^Bash\(/, "").replace(/\)$/, "");
// A Bash(...) rule as a regex over the command it names: `:*` is a prefix match, `*` any run of characters.
function ruleRegex(rule) {
  const body = inner(rule).replace(/:\*$/, "*");
  return new RegExp("^" + body.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
}
const sample = (rule) => inner(rule).replace(/:\*$/, " --x").replace(/\*/g, "1");

test("every coordination allow rule is present", () => {
  for (const r of COORDINATION_ALLOWS) assert.ok(allow.includes(r), `missing allow: ${r}`);
});

test("no deny or ask rule shadows a coordination allow", () => {
  const blockers = [...deny, ...ask].filter((x) => x.startsWith("Bash("));
  for (const r of COORDINATION_ALLOWS) {
    const cmd = sample(r);
    assert.ok(ruleRegex(r).test(cmd), `sample ${cmd} does not match its own rule ${r}`);
    for (const d of blockers) assert.ok(!ruleRegex(d).test(cmd), `${d} shadows ${r} (sample: ${cmd})`);
  }
});

test("no allow rule edits issue comments wholesale (option B)", () => {
  const cmd = "gh api -X PATCH repos/brycejmurrin/f1-game/issues/comments/1 -f body=x";
  const hit = allow.filter((x) => x.startsWith("Bash(") && ruleRegex(x).test(cmd));
  assert.deepEqual(hit, [], `an allow rule lets any comment be rewritten unchecked: ${hit.join(", ")}`);
});
