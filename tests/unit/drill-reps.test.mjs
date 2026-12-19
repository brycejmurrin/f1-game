/* drill-reps.test.mjs — the LEARN drills' run structure (TASK drill-length-a, 2026-12-18). A scored drill that used to
 * end on ONE goal event (a 3-26 s run) now names `reps: {n, pick}`: n goal events per run from the begin() checkpoint
 * (next: the host's default coach retry), pick "best" or "median" the rep it is scored by. One event (VM, 2026-12-18):
 * aero 2.8 s, harvest 6.2 s, grip ~18 s, rain ~70 s. charge (a ~121 s lap) and stint (a sim drill of three rounds)
 * keep one; so do dive and lines: lines' score() books each run and moves the cone, and dive's value (load moved) is
 * not the stop its gold compares, so a per-rep score() or pick would be wrong (#13601 review). The host counting reps
 * is DrillRegistry (#13604). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const EXPECT = { aero: [10, "best"], grip: [5, "best"], harvest: [8, "best"], rain: [3, "median"] };
// One goal event's length in seconds (measured above): a run is reps x this, the checkpoint rewind costs ~0 s.
const EVENT_S = { aero: 2.8, harvest: 6.2, grip: 18, rain: 70 };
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
    assert.equal(d.reps.n, reps, id + " reps.n");
    assert.equal(d.reps.pick, how, id + " reps.pick");
    assert.ok(Number.isInteger(d.reps.n) && d.reps.n >= 2 && !("next" in d.reps), id + ": n is an integer of at least 2; next is the host default");
  }
});

test("a single-event drill keeps one event per run; a long one stays retryable", () => {
  const R = load();
  for (const id of ["charge", "stint", "dive", "lines"]) assert.equal(R.get(id).reps, undefined, id + " keeps one event per run");
  for (const [id, [reps]] of Object.entries(EXPECT)) {
    const s = reps * EVENT_S[id];
    assert.ok(s >= 20 && s <= 300, id + ": a run of " + s.toFixed(0) + " s stays short enough to RETRY");
  }
});
