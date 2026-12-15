// physics-ab-sweep.test.mjs — list parsing, base pick and the delta table of tools/check/physics-ab-sweep.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseList, pickBase, deltaTable, SWEEP_KEYS, paramError } from "../../tools/check/physics-ab-sweep.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { read } from "../helpers/root.mjs";

test("SWEEP_KEYS is setPhysics' own numeric key list (js/agent/apex.js finite check)", () => {
  const src = read("js/agent/apex.js");
  const m = /setPhysics\(o\) \{[\s\S]*?for \(const key of \[([^\]]+)\]\)/.exec(src);
  assert.notEqual(m, null, "setPhysics finite-check loop not found in js/agent/apex.js");
  assert.deepEqual([...SWEEP_KEYS], m[1].split(",").map((s) => s.trim().replace(/"/g, "")));
});

test("an unknown --param exits 2 naming the honoured keys, before any game is built", () => {
  const r = nodeRun("tools/check/physics-ab-sweep.mjs", ["--param", "bogusKey", "--values", "0.5,1", "--weights", "5"]);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, paramError("bogusKey") + "\n");
  assert.equal(paramError("bogusKey"), `--param bogusKey is not a setPhysics key (it would be ignored); honoured: ${SWEEP_KEYS.join(", ")}`);
  assert.equal(paramError("yawInertia"), null);
});

test("parseList takes numbers and refuses junk", () => {
  assert.deepEqual(parseList("0.94, 1,1.06", "values"), [0.94, 1, 1.06]);
  assert.throws(() => parseList("a,1", "values"));
  assert.throws(() => parseList("", "values"));
});

test("pickBase: --base must be swept; otherwise the value nearest 1", () => {
  assert.equal(pickBase([0.9, 1.05, 1.2], null), 1.05);
  assert.equal(pickBase([3.0, 3.23], 3.23), 3.23);
  assert.throws(() => pickBase([0.9, 1], 2));
});

test("deltaTable compares each value to base at the same weight, v and steer", () => {
  const row = (carWeight, value, yaw) => ({ carWeight, value, slow: [{ v: 20, steer: 0.4, yaw, uF: 0.5, uR: 0.4, aF: 1, aR: 1 }] });
  const d = deltaTable([row(10, 1, 0.3), row(10, 1.06, 0.35), row(5, 1.06, 0.2)], 1);
  assert.equal(d.length, 1, "weight 5 has no base row: skipped");
  assert.deepEqual([d[0].value, d[0].yaw, d[0].uF], [1.06, 0.05, 0]);
});
