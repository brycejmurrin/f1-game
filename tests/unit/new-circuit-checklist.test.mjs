import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRows, hasRow, goldenHash, setGoldenRow } from "../../tools/track/new-circuit-checklist.mjs";

const facts = (extra = {}) => ({
  id: "monaco", files: new Set(["js/circuits/monaco.js", "js/circuits/scenery/monaco.js"]), circuits: ["a", "monaco"], map: { monaco: "it-1" },
  geoIds: ["it-1"], defText: 'country: "Italy",', flagsText: '"Italy": "it"', shellCount: 2, golden: { monaco: "h1" },
  tyreLiteral: 2, defCount: 2, baselines: { "tools/track/clip-baseline.json": { monaco: 0 }, "tests/data/scenery-audit-baseline.json": { buried: {} } }, ...extra });

test("a complete circuit has no TODO; absent baselines are info", () => {
  const rows = checkRows(facts());
  assert.deepEqual(rows.filter((r) => r.state === "TODO"), []);
  assert.equal(rows.find((r) => r.item === "baseline scenery-audit-baseline").state, "info");
});

test("each missing touchpoint is a TODO", () => {
  const rows = checkRows(facts({ files: new Set(["js/circuits/monaco.js"]), circuits: ["a"], map: {}, shellCount: 3, flagsText: "", golden: { monaco: "PENDING" }, tyreLiteral: 1 }));
  assert.deepEqual(rows.filter((r) => r.state === "TODO").map((r) => r.item), ["scenery", "CIRCUITS", "CIRCUIT_MAP", "geojson", "shell-count", "flag", "golden", "tyre-count"]);
});

test("hasRow looks one level down; goldenHash reads the test's line", () => {
  assert.equal(hasRow({ buried: { monaco: 1 } }, "monaco"), true);
  assert.equal(hasRow(null, "monaco"), false);
  assert.equal(goldenHash("not ok 1\n  monaco: 9f3a != golden PENDING\n", "monaco"), "9f3a");
  assert.equal(goldenHash("ok", "monaco"), null);
});

test("setGoldenRow changes one hashes row and keeps every other byte, escapes included (#11189)", () => {
  const raw = '{\n  "_doc": "a \\u2014 b \\u00e9",\n  "hashes": {\n    "monaco": "aaaa",\n    "spa": "bbbb"\n  }\n}\n';
  assert.equal(setGoldenRow(raw, "spa", "cccc"), raw.replace("bbbb", "cccc"));
  assert.equal(setGoldenRow(raw, "imola", "PENDING"), raw.replace('    "monaco"', '    "imola": "PENDING",\n    "monaco"'));
  assert.equal(setGoldenRow(raw, "zolder", "dddd"), raw.replace('"spa": "bbbb"', '"spa": "bbbb",\n    "zolder": "dddd"'));
  assert.throws(() => setGoldenRow('{"hashes": {}}', "spa", "x"), /hashes/);
});
