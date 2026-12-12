// scenery-shift.test.mjs — authored <-> racing frac conversion of tools/track/scenery-shift.cjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { toRacing, toAuthored, rowOf } = createRequire(import.meta.url)("../../tools/track/scenery-shift.cjs");

test("racing = (authored + shift) mod 1, and back", () => {
  assert.equal(toRacing(0.904, 0.958), 0.862);
  assert.equal(toAuthored(0.862, 0.958), 0.904);
  assert.equal(toAuthored(toRacing(0.3, 0.7), 0.7), 0.3);
  assert.equal(toRacing(0.5, undefined), 0.5, "an unshifted circuit is the identity");
});

test("rowOf reports shift 0 and shifted:false for a plain def", () => {
  assert.deepEqual(rowOf({ id: "monza" }), { id: "monza", sceneryStartFrac: null, reverse: false, shift: 0, shifted: false });
  const r = rowOf({ id: "spa", sceneryStartFrac: 0.9875, _sceneryShift: 0.95771 });
  assert.deepEqual([r.shift, r.shifted], [0.9577, true]);
});
