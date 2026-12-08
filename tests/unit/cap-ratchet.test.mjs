// tools/lib/cap-ratchet.cjs: the one-way count ratchet the track audits share (#7935 m5, #7408 row 11).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { overCaps, lowerCaps } = createRequire(import.meta.url)("../../tools/lib/cap-ratchet.cjs");

test("overCaps: a count above its cap is over; a missing cap is 0", () => {
  assert.deepEqual(overCaps({ a: 3, b: 2, c: 1 }, { a: 3, b: 1 }), [{ id: "b", n: 2, cap: 1 }, { id: "c", n: 1, cap: 0 }]);
  assert.deepEqual(overCaps({ a: 0 }, undefined), []);
});

test("lowerCaps: lowers only, never raises or adds; an unmeasured circuit keeps its cap", () => {
  const caps = { a: 5, b: 2, d: 9 };
  assert.deepEqual(lowerCaps(caps, { a: 3, b: 4, c: 1 }), [{ id: "a", from: 5, to: 3 }]);
  assert.deepEqual(caps, { a: 3, b: 2, d: 9 });
});

test("lowerCaps dropZero: a cap lowered to 0 is deleted; without it, 0 is stored", () => {
  const kept = { a: 2 }, dropped = { a: 2 };
  lowerCaps(kept, { a: 0 });
  lowerCaps(dropped, { a: 0 }, { dropZero: true });
  assert.deepEqual(kept, { a: 0 });
  assert.deepEqual(dropped, {});
});
