/* drill-reps.test.mjs — the LEARN drills' run structure (TASK drill-length-a, 2026-12-18). A scored drill that used to
 * end on ONE goal event (a 3-26 s run) now names `reps` (goal events per run, from the begin() checkpoint) and
 * `repScore` ("best" or "median": which rep the run is scored by). Measured single-event lengths (VM, 2026-12-18):
 * aero 2.8 s, dive 4.7 s, harvest 6.2 s, grip ~18 s, lines ~26 s, rain ~70 s; charge (a ~121 s lap) and stint
 * (a sim drill of three rounds) keep one. The host counting reps is DrillRegistry's (the SHARED-CAUSE diff on the PR). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const EXPECT = { aero: [10, "best"], dive: [5, "median"], grip: [5, "best"], harvest: [8, "best"], lines: [4, "best"], rain: [3, "median"] };
// One goal event's length in seconds (measured above): a run is reps x this, the checkpoint rewind costs ~0 s.
const EVENT_S = { aero: 2.8, dive: 4.7, harvest: 6.2, grip: 18, lines: 26, rain: 70 };
const FILES = ["aero", "charge", "dive", "grip", "harvest", "lines", "rain-groove", "stint"];

function load() {
  const el = () => ({ hidden: false, setAttribute() {}, append() {}, addEventListener() {}, remove() {}, getContext: () => null });
  const ctx = { document: { createElement: el, body: { append() {} } }, Log: { warn() {}, info() {} }, Float32Array };
  vm.createContext(ctx);
  for (const f of ["registry", ...FILES]) {
    const p = absSrc("js/learn-drills/" + f + ".js");
    vm.runInContext(readFileSync(p, "utf8"), ctx, { filename: absSrc("js/learn-drills/" + f + ".js") });
  }
  vm.runInContext("DrillRegistry.ensureDefined(); this.DrillRegistry = DrillRegistry;", ctx);
  return ctx.DrillRegistry;
}

test("each repeated drill names its reps and how a run is scored", () => {
  const R = load();
  for (const [id, [reps, how]] of Object.entries(EXPECT)) {
    const d = R.get(id);
    assert.ok(d, id + " is defined");
    assert.equal(d.reps, reps, id + " reps");
    assert.equal(d.repScore, how, id + " repScore");
    assert.ok(Number.isInteger(d.reps) && d.reps >= 2, id + ": reps is an integer of at least 2");
  }
});

test("a single-event drill keeps one event per run; a long one stays retryable", () => {
  const R = load();
  for (const id of ["charge", "stint"]) assert.equal(R.get(id).reps, undefined, id + " keeps one event per run");
  for (const [id, [reps]] of Object.entries(EXPECT)) {
    const s = reps * EVENT_S[id];
    assert.ok(s >= 20 && s <= 300, id + ": a run of " + s.toFixed(0) + " s stays short enough to RETRY");
  }
});
