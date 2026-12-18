// hash32 — golden vectors for js/core/hash32.js (#13509 m1). Every other test compares the real Hash32 with itself
// or reimplements FNV-1a locally, so a changed constant would reroll every career seed, daily challenge and
// ghost-share hash with no unit failure. These literals are the published FNV-1a 32-bit vectors plus values
// recorded from the shipped file; a change here is a reviewed reroll, never a refresh.
//
// Run: node --test tests/unit/hash32.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function loadHash32() {
  const src = fs.readFileSync(path.join(ROOT, "js/core/hash32.js"), "utf8");
  const ctx = vm.createContext({});
  vm.runInContext(src + "\n;globalThis.__H = Hash32;", ctx, { filename: absSrc("js/core/hash32.js") });
  return ctx.__H;
}

test("Hash32.fnv1a matches the published FNV-1a 32-bit vectors", () => {
  const H = loadHash32();
  assert.equal(H.fnv1a(""), 0x811c9dc5, "empty string is the offset basis");
  assert.equal(H.fnv1a("a"), 0xe40c292c);
  assert.equal(H.fnv1a("apex"), 0xc6cd0dc1);
  assert.equal(H.fnv1a(4242), H.fnv1a("4242"), "non-strings hash as their String()");
});

test("Hash32.mix is a fixed uint32 finaliser", () => {
  const H = loadHash32();
  assert.equal(H.mix(0), 0, "zero is a fixed point");
  assert.equal(H.mix(1), 1753845952);
  assert.equal(H.mix(0x811c9dc5), 1947474976);
  assert.equal(H.mix(H.fnv1a("4242:2026:offer:n")), 2785054334);
});

test("Hash32.unit(4242, 2026, 'offer', 'n') ≈ 0.648 — the career-season spec's extra 2026 offer", () => {
  const H = loadHash32();
  const u = H.unit(4242, 2026, "offer", "n");
  assert.equal(u, 2785054334 / 4294967296);
  assert.ok(Math.abs(u - 0.6484459931962192) < 1e-15, `unit = ${u}`);
  assert.ok(u >= 0 && u < 1);
});
