import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const file = "js/render/shared/chunk-bins.js";
const source = readFileSync(absSrc(file), "utf8");

test("binSteps looks up each run once, even across a yield, and reuses returning buckets", () => {
  const lookups = [];
  class CountingMap extends Map {
    get(key) { lookups.push(key); return super.get(key); }
  }
  const bins = vm.runInNewContext(source + "\nChunkBins", { Map: CountingMap }, { filename: absSrc(file) });
  const pos = new Float32Array([
    11, 0, 1,  12, 1, 1,  11, 0, 2,
    -3, 2, 1,  -1, 0, 1,  -2, 1, 3,
    15, -4, 5,  16, 3, 5,  15, 0, 6,
  ]);
  const run = Array.from({ length: 2049 * 3 }, (_, i) => i % 3);
  const idx = new Int32Array([...run, 3, 4, 5, 5, 4, 3, 6, 7, 8]);
  const buckets = bins.bin(pos, idx, 10);
  const a = bins.key(bins.BIAS + 1, bins.BIAS);
  const b = bins.key(bins.BIAS - 1, bins.BIAS);
  assert.equal(lookups.length, 3);
  assert.deepEqual(lookups, [a, b, a]);
  assert.deepEqual(Array.from(buckets, ([key, { idx, mn, mx }]) =>
    [key, [...idx], [...mn], [...mx]]), [
    [a, [...run, 6, 7, 8], [11, -4, 1], [16, 3, 6]],
    [b, [3, 4, 5, 5, 4, 3], [-3, 0, 1], [-1, 2, 3]],
  ]);
});
