// Characterization pin for the replay pair's lap formatter (#9207, Gardener plan #9195 row 14).
// DataRealRaceScript.fmtLap (the DATA HUB lap board) and RealReplay.fmtLap (the WATCH
// FASTEST LAP caption) print every row below byte for byte; since #9207 both are
// Dom.fmtLap(+t, "—", 3, true), the one home. A change to any
// row is a behaviour change, not a carve.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { ROOT } from "../helpers/root.mjs";

const TABLE = [
  [0, "—"],
  [59.9995, "1:00.000"],
  [61.2345, "1:01.235"],
  [3599.999, "59:59.999"],
  [NaN, "—"],
  [-1, "—"],
  [null, "—"],
  [Infinity, "—"],
  [45.1, "0:45.100"],   // under the minute keeps its "0:"
  ["58.4", "0:58.400"],   // a numeric string formats (the copies coerced it; the delegate passes +t)
];

// Each module evaluated whole, with the real Dom seeded first; `const X` is
// lifted onto the context so the test can read it back.
function load(files, name) {
  const ctx = vm.createContext({ Log: { info() {}, warn() {}, debug() {} },
    M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) }, PaceMath: { V_FALLBACK: 80 } });
  seedDom(ctx);
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/m, "var");
    vm.runInContext(src, ctx, { filename: absSrc(f) });
  }
  return ctx[name];
}

const SUBJECTS = {
  "DataRealRaceScript.fmtLap": () => load(["js/data/tab-utils.js", "js/data/real-race-script.js"], "DataRealRaceScript").fmtLap,
  "RealReplay.fmtLap": () => load(["js/race/car-fields.js", "js/race/real-replay.js"], "RealReplay").fmtLap,
  'Dom.fmtLap(+t, "—", 3, true)': () => { const D = load([], "Dom"); return (t) => D.fmtLap(+t, "—", 3, true); },
};

for (const [name, get] of Object.entries(SUBJECTS)) {
  test(`${name} prints the pinned lap table`, () => {
    const f = get();
    for (const [t, want] of TABLE) assert.equal(f(t), want, `${name}(${t})`);
  });
}

// The WATCH highlight caption reads the same bound formatter (#11573 H5): one spelling, not an inline copy.
test("RealReplay.highlightsFor captions the fastest lap through the pinned formatter", () => {
  const R = load(["js/race/car-fields.js", "js/race/real-replay.js"], "RealReplay");
  const caption = (dur) => R.highlightsFor({ drivers: [{ num: 1, code: "VER" }], fastest: { t: 100, lap: 40, num: 1, dur } })
    .find((h) => h.kind === "fastest").text;
  assert.equal(caption(81.1634), "FASTEST LAP · VER 1:21.163");
  assert.equal(caption("58.4"), "FASTEST LAP · VER 0:58.400");
  assert.equal(caption(null), "FASTEST LAP · VER —");
  for (const [t, want] of TABLE) assert.equal(caption(t), "FASTEST LAP · VER " + want, `caption(${t})`);
});
