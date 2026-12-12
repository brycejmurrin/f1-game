import { test } from "node:test";
import assert from "node:assert/strict";
import { findLoaders } from "../../tools/check/vm-loader-hunt.mjs";

const U = "tests/unit/", HL = "tests/helpers/";
const SRC = [
  { file: `${U}a.test.mjs`, text: 'load("js/race/pit-lane.js"); const stubs = { PitLane: 1 };' },
  { file: `${HL}race-load.mjs`, text: 'path.join(ROOT, "js", "race/pit-lane.js")' },
  { file: `${U}b.test.mjs`, text: 'load("js/race/pit-lane' + '.json")' },
  { file: `${U}c.test.mjs`, text: 'load("js/race/other-' + 'pit-lane.js")' },
];

test("findLoaders lists helpers first and checks the stub name", () => {
  assert.deepEqual(findLoaders(SRC, "js/race/pit-lane.js", "PitLane"), [
    { file: `${HL}race-load.mjs`, helper: true, stub: false },
    { file: `${U}a.test.mjs`, helper: false, stub: true },
  ]);
  assert.equal(findLoaders(SRC, "js/race/pit-lane.js")[0].stub, null);
});
