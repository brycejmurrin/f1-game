// The braking and suspension labs teach load transfer on the same car: one set of chassis numbers (#11879).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const NAMES = ["mass", "gravity", "cgHeight", "wheelbase", "frontShare"];
const LABS = ["learn/braking/lab.js", "learn/suspension/lab.js"];
const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

function constants(source) {
  const out = {};
  for (const name of NAMES) {
    const match = source.match(new RegExp(`^  const ${name} = ([\\d.]+);$`, "m"));
    assert.ok(match, `missing top-level const ${name}`);
    out[name] = Number(match[1]);
  }
  return out;
}

test("both labs declare the same chassis constants", () => {
  const [braking, suspension] = LABS.map(path => constants(read(path)));
  assert.deepEqual(braking, suspension);
  assert.deepEqual(braking, { mass: 800, gravity: 9.81, cgHeight: .3, wheelbase: 3.4, frontShare: .47 });
});

// Mass, CG height, wheelbase, front and rear share, gravity: each written once, as a named constant.
const INLINE = String.raw`\b800\b|(?<![\d.])0?\.30?\b(?!\d)|\b3\.40?\b|(?<![\d.])0?\.47\b|(?<![\d.])0?\.53\b|\b9\.81\b`;

test("neither lab repeats the chassis numbers inline", () => {
  const leftovers = LABS.flatMap(path => read(path).split("\n")
    .filter(line => !NAMES.some(name => line.startsWith(`  const ${name} = `)))
    .flatMap(line => (line.match(new RegExp(INLINE, "g")) || []).map(hit => `${path}: ${hit} in ${line.trim()}`)));
  assert.deepEqual(leftovers, []);
});
