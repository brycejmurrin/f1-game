// tools/ci/ratchet-explain.mjs (#13524 PR 4): --changed prints deltas, CEILING-HISTORY need, carve candidates; writes nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { explainChanged, main } from "../../tools/ci/ratchet-explain.mjs";

const has = (text, needle) => String(text).split(needle).length > 1;

test("explainChanged reports deltas, historyNeed and carve arrays without writing", async () => {
  // Injected rows: the live tree (measure + git base) made this a ~60 s whole-tree walk whose verdict moved with
  // every unrelated PR; the live ceilings are ratchets.test.mjs "every ratcheted metric is at or under its ceiling".
  const file = ["tools/ci/example-green", "mjs"].join(".");
  const rows = [{ file, metric: "lines", value: 90, ceiling: 100, over: 0, slack: 10, slackMax: 60 }];
  const doc = await explainChanged({
    changedOnly: true,
    measureFn: async () => rows,
    relativizeFn: async (r) => r,
    changedFn: () => new Set([file]),
    base: null,
    data: { files: {}, tree: {} },
  });
  assert.equal(doc.ok, true);
  assert.deepEqual(doc.deltas, []);
  assert.deepEqual(doc.carve, []);
  assert.deepEqual(doc.rows.map((r) => r.file), [file]);
  assert.equal(typeof doc.ok, "boolean");
  assert.equal(Array.isArray(doc.deltas), true);
  assert.equal(Array.isArray(doc.historyNeed), true);
  assert.equal(Array.isArray(doc.carve), true);
  const joined = doc.lines.join("\n");
  assert.equal(has(joined, "ratchets --explain") || has(joined, "DELTA") || has(joined, "CEILING-HISTORY") || has(joined, "CARVE"), true);
});

test("injected OVER row becomes a carve candidate", async () => {
  const file = ["tools/ci/example-over", "mjs"].join(".");
  const rows = [{ file, metric: "lines", value: 200, ceiling: 100, over: 100, slack: -100, slackMax: 60 }];
  const doc = await explainChanged({
    changedOnly: true,
    measureFn: async () => rows,
    relativizeFn: async (r) => r,
    changedFn: () => new Set([file]),
    base: null,
  });
  assert.equal(doc.ok, false);
  assert.equal(doc.carve.length, 1);
  assert.equal(has(doc.carve[0].hint, `extract from ${file}`), true);
  assert.equal(doc.deltas.filter((d) => d.file === file && d.delta === 100).length, 1);
});

test("main --help names --changed and json keys; unknown flag exits 2", async () => {
  const out = [];
  assert.equal(await main(["--help"], { log: (l) => out.push(l) }), 0);
  const help = out.join("\n");
  assert.equal(has(help, "--changed"), true);
  assert.equal(has(help, "json keys:"), true);
  const err = [];
  assert.equal(await main(["--changd"], { err: (l) => err.push(l) }), 2);
  assert.equal(has(err.join("\n"), "did you mean --changed"), true);
});
