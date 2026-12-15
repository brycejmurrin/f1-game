import { test } from "node:test";
import assert from "node:assert/strict";
import { declKinds, rankFunctions, rankLines } from "../../tools/lib/function-crossings.mjs";

const SRC = `const M = (function () {
  let state = 0;
  const K = 2;
  function leaf(x) { return x * 2; }
  function busy() { state += K; return leaf(state); }
  const arrow = () => busy() + leaf(1);
  return { busy, arrow };
})();
if (typeof window !== "undefined") window.M = M;`;

test("rankFunctions ranks top-level functions of the IIFE by crossings", () => {
  const rows = rankFunctions(SRC);
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.deepEqual(Object.keys(by).sort(), ["arrow", "busy", "leaf"]);
  assert.deepEqual(by.busy.outNames, ["K", "leaf", "state"]);
  assert.equal(by.leaf.out, 0);
  assert.equal(by.leaf.in, 2);
  assert.equal(by.arrow.in, 1);
  assert.equal(rows.at(-1).name, "busy");
  assert.equal(rankLines(rows).find((l) => l.startsWith("arrow")), "arrow×3  L6-6 (1 lines) out=2 in=1");
});

test("declKinds names each module-scope declaration (IIFE first, then the program)", () => {
  assert.deepEqual([...declKinds(SRC)].sort(), [["K", "const"], ["M", "const"], ["arrow", "const"],
    ["busy", "function"], ["leaf", "function"], ["state", "let"]]);
});

test("a plain program uses the global scope", () => {
  const rows = rankFunctions("function a() { return b(); }\nfunction b() { return 1; }\n");
  assert.deepEqual(rows.map((r) => [r.name, r.crossings]), [["a", 1], ["b", 1]]);
});
