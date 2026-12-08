/* FLYBY SHOT TABLE — the DEFAULT list moved out of js/camera/flyby-seq.js (#7927 m4a).
 *
 * The pin is the sha256 of JSON.stringify(FlybySeq.DEFAULT), captured on deploy
 * tip e89fd99ece before the literal left flyby-seq.js. A shot id, order or
 * field that changes fails this hash. Comments are not in the JSON.
 *
 * Run: node --test tests/unit/flyby-shots-data.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

const PIN = "0ed13f8ccbe7545b34a40601532d8a05beec78e0ee9b218ae0b98228fcf9d240";

function load() {
  const sb = withM4(vm.createContext({
    Math, JSON, Object, Array, Number, String, Map, Set, isFinite, setTimeout: () => 0,
  }));
  const run = (rel) => vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), sb, { filename: absSrc(rel) });
  run("js/camera/flyby-shots-data.js");
  run("js/camera/flyby-marks.js");
  run("js/camera/flyby-seq.js");
  return {
    data: vm.runInContext("FlybyShotsData", sb),
    seq: vm.runInContext("FlybySeq", sb),
  };
}

test("FlybySeq.DEFAULT is the shot table pinned before the move (sha256 of JSON.stringify)", () => {
  const { data, seq } = load();
  assert.equal(seq.DEFAULT, data.DEFAULT, "FlybySeq.DEFAULT is the data file's array");
  const json = JSON.stringify(seq.DEFAULT);
  const hash = crypto.createHash("sha256").update(json).digest("hex");
  assert.equal(hash, PIN, "shot ids, order and fields drifted from the pre-move table");
  assert.deepEqual(seq.GRID_SHOTS.map((s) => s.id), seq.DEFAULT.filter((s) => /^grid/.test(s.id || "")).map((s) => s.id));
});
