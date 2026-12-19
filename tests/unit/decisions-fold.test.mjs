/* decisions-fold.test.mjs — DECISIONS.md is written only by the fold; a PR adds a fragment.
 *
 * Run: node --test tests/unit/decisions-fold.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import {
  parseFragment,
  fold,
  collectFragments,
  ledgerIds,
  DIR,
  TARGET,
} from "../../tools/ci/decisions-fold.mjs";

const LEDGER = `# Title

| id | date | words | scope | via | related files | superseded by |
|---|---|---|---|---|---|---|
| D-001 | 2026-01-01 | "a" | s | session | — | — |
| D-002 | 2026-01-02 | "b" | s | session | — | — |

## Scoped orchestration

Footer prose.
`;

const ROW3 = '| D-003 | 2026-12-18 | "c" | scope | session | AGENTS.md | — |';
const ROW4 = '| D-004 | 2026-12-18 | "d" | scope | session | AGENTS.md | — |';

test("parseFragment accepts ledger table rows and reports bad lines", () => {
  const ok = parseFragment("f.md", `${ROW3}\n\n# note\n${ROW4}\n`);
  assert.deepEqual(ok.ids, ["D-003", "D-004"]);
  assert.equal(ok.problems.length, 0);
  const bad = parseFragment("f.md", "not a row\n| D-99 | only five |\n");
  assert.ok(bad.problems.length >= 2);
  assert.equal(parseFragment("f.md", "\n").problems.length, 1);
});

test("collectFragments orders rows by D-NNN and catches duplicate ids", () => {
  const root = mkTmpDir("decisions-frag-");
  const fragDir = path.join(root, DIR);
  fs.mkdirSync(fragDir, { recursive: true });
  fs.writeFileSync(path.join(root, TARGET), LEDGER);
  fs.writeFileSync(path.join(fragDir, "b-pr.md"), `${ROW4}\n`);
  fs.writeFileSync(path.join(fragDir, "a-pr.md"), `${ROW3}\n`);
  const good = collectFragments(root);
  assert.deepEqual(good.ids, ["D-003", "D-004"]);
  assert.equal(good.problems.length, 0);
  fs.writeFileSync(path.join(fragDir, "dup.md"), `${ROW3}\n`);
  const dup = collectFragments(root);
  assert.ok(dup.problems.some((p) => /duplicate id D-003/.test(p)));
  fs.unlinkSync(path.join(fragDir, "dup.md"));
  fs.writeFileSync(path.join(fragDir, "dup.md"), '| D-002 | 2026-12-18 | "x" | s | session | — | — |\n');
  const clash = collectFragments(root);
  assert.ok(clash.problems.some((p) => /already exists/.test(p)));
});

test("fold appends rows before the first ## section and is idempotent", () => {
  const once = fold(LEDGER, [`${ROW3}\n`]);
  assert.deepEqual(ledgerIds(once), ["D-001", "D-002", "D-003"]);
  assert.match(once, /\| D-003 \|[^\n]+\n\n## Scoped orchestration\n\nFooter/);
  const twice = fold(once, [`${ROW3}\n`]);
  assert.equal(twice, once, "folding the same row again does not duplicate");
  const two = fold(LEDGER, [`${ROW4}\n`, `${ROW3}\n`]);
  assert.deepEqual(ledgerIds(two), ["D-001", "D-002", "D-003", "D-004"]);
});

test("committed ledger has no stray fragments with colliding ids", () => {
  const { problems, names } = collectFragments(ROOT);
  assert.equal(problems.length, 0, problems.join("\n"));
  if (names.length) assert.fail(`unexpected committed fragments: ${names.join(", ")}`);
});