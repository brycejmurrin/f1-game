// black-frame-check.test.mjs — the black-frame verdict and the page sampler against a fake DOM (tools/gfx/black-frame-check.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { blackVerdict, lumaStats, unwrap, pageExpression } from "../../tools/gfx/black-frame-check.mjs";

const sample = (luma, lost = false) => ({ state: "race", backend: "three", lost, soft: { w: 4, h: 4, n: luma.length, luma } });

test("verdicts: lit, black, lost context, unreadable", () => {
  assert.equal(blackVerdict(sample([0, 40, 90, 200])).kind, "lit");
  const b = blackVerdict(sample([0, 1, 2, 3]));
  assert.equal(b.kind, "black");
  assert.equal(b.finding, true);
  assert.equal(blackVerdict(sample([0, 0], true)).kind, "context-lost");
  assert.equal(blackVerdict({ ...sample([]), soft: null }).kind, "unreadable");
  assert.equal(blackVerdict(null).finding, true);
  assert.deepEqual(lumaStats([10, 20, 30]), { mean: 20, max: 30, p90: 20 });
});

test("an MCP envelope is unwrapped down to the sample", () => {
  assert.equal(unwrap({ structuredContent: { result: { value: sample([5]) } } }).state, "race");
  assert.equal(unwrap({ result: 3 }), null);
});

test("the page expression runs against a fake page and samples #game-soft", async () => {
  const px = new Uint8ClampedArray([100, 100, 100, 255]);
  const ctx = {
    window: { __apex: { awaitPresent: async () => true, info: () => ({ state: "race" }),
      diag: () => ({ env: { backend: "three" }, glCaps: { lost: false } }) } },
    document: { getElementById: (id) => (id === "game-soft" ? { width: 8, height: 4, getContext: () => ({ getImageData: () => ({ data: px }) }) } : null) },
    Date, Math, String,
  };
  const out = await vm.runInNewContext(pageExpression(2), ctx, { filename: absSrc("tools/gfx/black-frame-check.mjs") });
  assert.equal(out.backend, "three");
  assert.equal(out.lost, false);
  assert.equal(out.soft.n, 4);
  assert.equal(out.soft.luma[0], 100);
  assert.throws(() => pageExpression(1));
});
