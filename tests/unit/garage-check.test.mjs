// garage-check.test.mjs — the gate plan of tools/car/garage-check.mjs (runs nothing).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CORE, EXTRAS, jsRefs, planChecks } from "../../tools/car/garage-check.mjs";

test("jsRefs lists the js/ sources a test names, once each", () => {
  assert.deepEqual(jsRefs('load("js/car/liveries.js"); load("js/car/liveries.js"); "js/data/teams.js"'), ["js/car/liveries.js", "js/data/teams.js"]);
});

test("the plan always runs CORE and adds only the extras the change touches", () => {
  const refs = { "fixture-a": ["js/car/liveries.js"], "fixture-b": ["js/car/crest-draw.js"] };
  const plan = planChecks(["js/car/crest-draw.js", "README.md"], refs);
  assert.equal(plan.length, CORE.length + 1);
  assert.deepEqual(plan.at(-1).cmd, ["node", "--test", "fixture-b"]);
  assert.equal(planChecks([], refs, true).length, CORE.length + 2, "--all runs every extra");
});

test("every CORE and EXTRA test file exists", () => {
  const files = [...CORE.flatMap((c) => c.cmd.filter((x) => x.endsWith(".test.mjs"))), ...EXTRAS];
  for (const f of files) assert.ok(fs.existsSync(new URL(`../../${f}`, import.meta.url)), f);
});
