// ground-fallback-baseline.test.mjs — api.groundAt fallbacks per circuit may only
// fall (batch #7874 member 2, architecture review #7332 row 3).
//
// groundAt() counts every call whose EVERY sample fell off the rendered ribbon on
// modelDiagnostics.groundFallback (#7333): the prop stood at its caller's
// fallback, not the ground. tests/data/ground-fallback-baseline.json caps that
// count per circuit (missing = 0); `audit-circuit.cjs <id> --checks groundAt`
// is the one-circuit read. Growth fails everywhere; a cap above the measured
// count is stale and fails under the #2183 policy (tools/lib/stale-rows.mjs:
// local strict, a PR strict for its own circuits or when it edits the
// baseline). Scoped by APEX_CIRCUITS like every sweep.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { staleStrictIds } from "../../tools/lib/stale-rows.mjs";

const require = createRequire(import.meta.url);
const AC = require("../../tools/track/audit-circuit.cjs");
const MANIFEST = require("../../tools/manifest.cjs");
const { scope } = require("../../tools/lib/circuit-scope.cjs");
const BASELINE = JSON.parse(fs.readFileSync(new URL(`../../${AC.FALLBACK_BASELINE}`, import.meta.url), "utf8"));
const caps = Object.fromEntries(Object.entries(BASELINE).filter(([k]) => !k.startsWith("_")));

test("baseline names only real circuits with positive integer caps", () => {
  const roster = new Set(MANIFEST.CIRCUITS);
  for (const [id, cap] of Object.entries(caps)) {
    assert.ok(roster.has(id), `${id} is a circuit`);
    assert.ok(Number.isInteger(cap) && cap > 0, `${id}: a cap of 0 is the default — drop the row`);
  }
});

test("groundAt fallbacks never exceed the baseline, and no cap is stale (fleet)", { timeout: 900000 }, (t) => {
  const ids = scope(MANIFEST.CIRCUITS);
  assert.ok(ids.length > 0, "measured at least one circuit");
  const strict = staleStrictIds(AC.FALLBACK_BASELINE);
  const grown = [], stale = [];
  for (const id of ids) {
    const n = AC.measureFallback(id), cap = caps[id] || 0;
    assert.ok(Number.isInteger(n), `${id}: the build reports modelDiagnostics.groundFallback`);
    if (n > cap) grown.push(`${id}: ${n} groundAt fallback(s) > baseline ${cap}`);
    else if (n < cap) {
      const line = `${id}: baseline ${cap} but measured ${n} — lower it`;
      if (strict === null || strict.has(id)) stale.push(line);
      else t.diagnostic(`STALE (advisory: not in this diff) ${line}`);
    }
  }
  assert.deepEqual(grown, [], "a foot fell off the ribbon (node tools/track/audit-circuit.cjs <id> --checks groundAt; docs/SCENERY-API.md §Grounding)");
  assert.deepEqual(stale, [], `stale caps in ${AC.FALLBACK_BASELINE}`);
});
