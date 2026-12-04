// tools/ci/gfx-shard.mjs: the renderer-macos matrix rows run a partition of test:gfx (CI review 2026-12-03b item 8).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pieces, groupFiles, parseArgs, METAL_SEC } from "../../tools/ci/gfx-shard.mjs";

const ci = fs.readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
const job = ci.slice(ci.indexOf("\n  renderer-macos:\n"), ci.indexOf("\n  # EMULATED-VR"));

test("the matrix rows run every test:gfx spec exactly once", () => {
  const n = Number(job.match(/gfx-shard\.mjs test:gfx \$\{\{ matrix\.shard \}\}\/(\d+)/)[1]);
  assert.deepEqual(job.match(/^        shard: \[(.*)\]$/m)[1].split(/,\s*/).map(Number), Array.from({ length: n }, (_, i) => i + 1));
  const files = groupFiles("test:gfx");
  const ps = pieces(files, n);
  assert.deepEqual(ps.flat().sort(), [...files].sort());
  assert.ok(ps.every((p) => p.length), "no empty piece");
});

test("the pieces are balanced by measured seconds, and a spec with no measurement is priced, not dropped", () => {
  const files = groupFiles("test:gfx");
  for (const f of files) assert.ok(f in METAL_SEC, `${f} has no Metal measurement: add it from a green renderer-macos log`);
  const cost = (p) => p.reduce((s, f) => s + METAL_SEC[f], 0);
  const [a, b] = pieces(files, 2).map(cost);
  assert.ok(Math.max(a, b) / Math.min(a, b) < 1.1, `pieces ${a} / ${b} s`);
  const unmeasured = ["tests", "specs", "unmeasured.spec.js"].join("/");   // joined: no such file on disk
  const ps = pieces([...files, unmeasured], 2);
  assert.equal(ps.flat().filter((f) => f === unmeasured).length, 1);
});

test("arguments: group, i/n, then playwright options after --", () => {
  assert.deepEqual(parseArgs(["test:gfx", "2/2", "--", "--config=x.js"]), { group: "test:gfx", index: 2, total: 2, print: false, rest: ["--config=x.js"] });
  assert.throws(() => parseArgs(["test:gfx", "3/2"]), /out of range/);
  assert.throws(() => parseArgs(["gfx", "1/2"]), /usage/);
  assert.throws(() => groupFiles("test:game-vm-b1"), /not a browser group/);
});
