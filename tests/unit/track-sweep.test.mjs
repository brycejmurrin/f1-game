// track-sweep.test.mjs — argument and row-format logic of tools/track/track-sweep.cjs (no VM boot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { resolveTracks, exprFrom, rowLine } = createRequire(import.meta.url)("../../tools/track/track-sweep.cjs");
const ROSTER = ["monza", "spa", "monaco"];

test("--tracks keeps the caller's order and refuses an unknown id", () => {
  assert.deepEqual(resolveTracks(["x", "--tracks", "spa,monza"], ROSTER, () => []), ["spa", "monza"]);
  assert.deepEqual(resolveTracks(["--tracks=monaco"], ROSTER, () => []), ["monaco"]);
  assert.throws(() => resolveTracks(["--tracks", "nope"], ROSTER, () => []));
  assert.throws(() => resolveTracks(["a.info()"], ROSTER, () => []), "no roster flag is an error, not an empty sweep");
});

test("--all goes through the circuit-scope hook", () => {
  assert.deepEqual(resolveTracks(["--all"], ROSTER, (ids) => ids.slice(0, 1)), ["monza"]);
});

test("the expression is the first positional that is not a --tracks value", () => {
  assert.equal(exprFrom(["--tracks", "spa", "a.corners().length", "--json"]), "a.corners().length");
  assert.equal(exprFrom(["--all"]), null);
});

test("rowLine prints value or ERR and truncates long values", () => {
  assert.equal(rowLine({ id: "spa", value: 3 }), `${"spa".padEnd(14)} 3`);
  assert.equal(rowLine({ id: "spa", err: "boom" }), `${"spa".padEnd(14)} ERR boom`);
  assert.ok(rowLine({ id: "spa", value: "x".repeat(300) }, 50).length < 80);
});
