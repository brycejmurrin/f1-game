// R10 E6 (#13426): steward references/vendors.md §Hook refusals maps each hook refusal's text to a route, so a DAD or
// Cursor lane that hits a Claude hook takes the documented route instead of stopping. Each row's text must still be in
// its hook's source (a reworded hook fails here, and the table is edited with it), and the hooks that refuse with a
// final or not-run shape name the table (the anchor, landing by GUARD-PATCH on PR #13438, D-084). Pure file reads.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ROOT } from "../helpers/root.mjs";
import path from "node:path";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const VENDORS = ".claude/skills/steward/references/vendors.md";

function rows() {
  const md = read(VENDORS);
  const start = md.indexOf("\n## Hook refusals\n");
  assert.ok(start >= 0, "vendors.md has a ## Hook refusals section");
  const end = md.indexOf("\n## ", start + 5);
  const out = [];
  for (const line of md.slice(start, end < 0 ? undefined : end).split("\n")) {
    const m = /^\| `([^`]+)` \| `([^`]+)` \| (.+) \|$/.exec(line);
    if (m) out.push({ shape: m[1], hook: m[2], route: m[3] });
  }
  return out;
}

test("vendors.md §Hook refusals: every shape is pinned to text its hook source still prints", () => {
  const table = rows();
  assert.ok(table.length >= 6, `expected the bash-guard, contract, not-run and browser shapes; got ${table.length}`);
  const stale = table.filter(({ shape, hook }) => !read(hook).includes(shape)).map(({ shape, hook }) => `${hook}: "${shape}"`);
  assert.deepEqual(stale, [], "a hook no longer prints its row's text: update the row with the hook");
  for (const { shape, route } of table) assert.ok(route.trim().length > 20, `${shape}: a route, not a placeholder`);
  for (const need of ["This refusal is final for this command", "stop BLOCKED; paste the failing assertion into not-run", "Report contract ("])
    assert.ok(table.some((r) => r.shape === need), `the table carries the ${need} shape (retro E6)`);
  assert.equal(new Set(table.map((r) => r.shape)).size, table.length, "one row per shape");
});

// The anchor half was a guard-path edit (D-084, PR #13438); it has landed, so a hook that loses it is a red, not a skip.
const ANCHOR = "vendors.md §Hook refusals";
const ANCHORED = [".claude/hooks/bash-guard.py", ".cursor/hooks/stop-gate.py"];
test("bash-guard and the Cursor stop-gate name the route table in their refusals", () => {
  assert.deepEqual(ANCHORED.filter((hook) => !read(hook).includes(ANCHOR)), [], `these hooks no longer name "${ANCHOR}" in their refusal (R10 E6)`);
  assert.deepEqual(ANCHORED.filter((hook) => !rows().some((r) => r.hook === hook)), [], "a hook that points at the table has a row in it");
});
