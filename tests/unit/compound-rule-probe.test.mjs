// compound-rule-probe.test.mjs — DSQ collection and the verdict of tools/check/compound-rule-probe.mjs (no VM boot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { dsqRows, verdict } from "../../tools/check/compound-rule-probe.mjs";

test("dsqRows reads the cars' dsq field and adds console-only rows once", () => {
  const rows = dsqRows([{ code: "NOR", dsq: "one dry compound" }, { code: "VER" }], [["info", "[game] DSQ car=NOR why=one dry compound"], ["info", "[game] DSQ car=HAM why=x"]]);
  assert.deepEqual(rows, [{ code: "NOR", why: "one dry compound" }, { code: "HAM", why: "x" }]);
  assert.deepEqual(dsqRows(null, null), []);
});

test("verdict: off, enforced, not enforced, and a two-compound DSQ", () => {
  const nor = [{ code: "NOR", why: "one dry compound" }];
  assert.equal(verdict({ applies: false, playerCode: "NOR", dsq: [], compounds: 1 }),
    "rule OFF at the flag (lanes/wear off, laps under the minimum, or wet): no player DSQ");
  assert.equal(verdict({ applies: true, playerCode: "NOR", dsq: nor, compounds: 1 }), "ok: 1 compound, player DSQ'd");
  assert.equal(verdict({ applies: true, playerCode: "NOR", dsq: [], compounds: 1 }), "NOT ENFORCED: 1 compound and no player DSQ");
  assert.equal(verdict({ applies: true, playerCode: "NOR", dsq: nor, compounds: 2 }), "BUG? player ran 2 compounds and was DSQ'd");
});
