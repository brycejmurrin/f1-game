// The flyby planner judges its framing at the OWNER'S phone aspect, not 16:9
// (#7680 member 1, from #7612 D4). Bryce plays in the Home Screen app at
// 852x393 CSS px (tests/data/phone-windows.json `standalone`, ≈2.17), and a
// landscape lens keeps its VERTICAL fov (js/camera/fov-fit.js), so a 16:9 judge
// scored a narrower picture than the one on his screen: the sides of every
// flyby frame — near props, ground, the planner's ground share — went unseen.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function loadSight() {
  const ctx = vm.createContext({ Math, Float32Array, Int32Array, Uint8Array, Map, Set, Array, Object, Number, console });
  vm.runInContext(read("js/camera/flyby-sight.js") + "\nthis.FlybySight = FlybySight;", ctx, { filename: absSrc("js/camera/flyby-sight.js") });
  return ctx.FlybySight;
}

const JUDGE = (S) => { const c = S.camera([0, 5, 0], [0, 5, 100], 40); return c.tanX / c.tanY; };

test("camera() with no aspect judges at the owner's Home Screen window from phone-windows.json", () => {
  const S = loadSight();
  const w = JSON.parse(read("tests/data/phone-windows.json")).windows.standalone;
  assert.ok(w.owner, "the standalone window is the owner's");
  assert.ok(Math.abs(JUDGE(S) - w.width / w.height) < 1e-12, `judge aspect ${JUDGE(S)} != ${w.width}/${w.height}`);
});

test("the judge frame is wider than 16:9 at the same vertical fov", () => {
  const S = loadSight();
  const dflt = S.camera([0, 5, 0], [0, 5, 100], 40);
  const wide = S.camera([0, 5, 0], [0, 5, 100], 40, 16 / 9);
  assert.strictEqual(dflt.tanY, wide.tanY, "vertical fov is the lens");
  // A point at 1.1x the 16:9 half-width is outside the 16:9 frame and inside the phone frame.
  const p = (k) => [wide.tanX * 100 * k, 5, 100];
  assert.ok(Math.abs(S.project(wide, p(1.1)).x) > 1, "outside the 16:9 frame");
  assert.ok(Math.abs(S.project(dflt, p(1.1)).x) <= 1, "inside the 852x393 frame");
});

test("no flyby judge call site passes a literal 16/9", () => {
  for (const f of ["js/camera/flyby-sight.js", "js/camera/flyby-seq.js"]) {
    const src = read(f).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));
    const hits = src.filter((l) => /16\s*\/\s*9/.test(l));
    assert.deepStrictEqual(hits, [], f + " judges at 16:9 again");
  }
});
