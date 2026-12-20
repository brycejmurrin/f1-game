// tools/ci/ratchet-fix-hint.mjs (#13994): FIX-HINT, the over-ceiling delta and the top 3 carve candidates; writes nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixHints, main, topCandidates } from "../../tools/ci/ratchet-fix-hint.mjs";

const has = (text, needle) => String(text).split(needle).length > 1;
const SRC = `(function () {
  let shared = 0;
  function a() { return shared + b(); }
  function b() { return 1; }
  function c() { return 2; }
  function d() { return 3; }
  window.X = { a, c, d };
})();
`;

const overDoc = (file) => async () => ({
  ok: false,
  deltas: [{ file, metric: "lines", value: 220, ceiling: 200, over: 20, slack: -20, delta: 20 }],
});

test("topCandidates returns at most 3 ranked functions; [] on a parse error or no source", () => {
  const rows = topCandidates(SRC);
  assert.equal(rows.length, 3);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["crossings", "endLine", "line", "lines", "name"]);
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i - 1].crossings <= rows[i].crossings, true);
  assert.deepEqual(topCandidates("function ("), []);
  assert.deepEqual(topCandidates(null), []);
});

test("an over row prints FIX-HINT, its delta and the carve candidates", async () => {
  const file = ["js/example-over", "js"].join(".");
  const doc = await fixHints({ explainFn: overDoc(file), readFn: () => SRC });
  assert.equal(doc.ok, false);
  assert.equal(doc.hints.length, 1);
  assert.equal(doc.hints[0].delta, 20);
  assert.equal(doc.hints[0].candidates.length, 3);
  const joined = doc.lines.join("\n");
  assert.equal(has(joined, `FIX-HINT ${file} lines: 220 > ceiling 200 (+20)`), true);
  assert.equal(doc.lines.filter((l) => l.startsWith("  carve ")).length, 3);
});

test("a non-JS over row says so; a green tree prints nothing over", async () => {
  const md = ["docs/example", "md"].join(".");
  const doc = await fixHints({ explainFn: overDoc(md), readFn: () => { throw new Error("must not read"); } });
  assert.equal(has(doc.lines.join("\n"), "no ranked function"), true);
  const green = await fixHints({ explainFn: async () => ({ ok: true, deltas: [] }) });
  assert.equal(green.ok, true);
  assert.deepEqual(green.lines, ["FIX-HINT: nothing over its ceiling"]);
});

test("main --help names --changed; unknown flag exits 2; --json exits 1 when over", async () => {
  const out = [];
  assert.equal(await main(["--help"], { log: (l) => out.push(l) }), 0);
  assert.equal(has(out.join("\n"), "--changed"), true);
  const err = [];
  assert.equal(await main(["--changd"], { err: (l) => err.push(l) }), 2);
  assert.equal(has(err.join("\n"), "did you mean --changed"), true);
  const js = [];
  const file = ["js/example-over", "js"].join(".");
  assert.equal(await main(["--json"], { log: (l) => js.push(l), explainFn: overDoc(file), readFn: () => SRC }), 1);
  assert.equal(JSON.parse(js.join("\n")).hints[0].file, file);
});
