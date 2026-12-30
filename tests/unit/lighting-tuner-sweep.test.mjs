/* lighting-tuner-sweep pure helpers — no browser. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONDS,
  FLOOR,
  KNOB_OPEN,
  knobGateReason,
  pushExtreme,
  sampleKnob,
  usableRows,
  verdict,
} from "../../tools/lighting/lighting-tuner-sweep.mjs";

test("pushExtreme uses min for sunElev on day conditions", () => {
  const def = { id: "sunElev", min: -50, max: 50, def: 0 };
  assert.equal(pushExtreme(def, "day-dry"), -50);
  assert.equal(pushExtreme(def, "night-dry"), 50);
});

test("knobGateReason marks night-only and lamp knobs on day-dry", () => {
  const c = CONDS["day-dry"];
  assert.equal(knobGateReason("moonBright", "day-dry", c), "night-only");
  assert.equal(knobGateReason("nightAmbLift", "day-dry", c), "night-only");
  assert.equal(knobGateReason("bounceK", "day-dry", c), "lamps-off");
  assert.equal(knobGateReason("pcssPen", "day-dry", c), "software-gl2-no-pcss");
  assert.equal(knobGateReason("ambientMul", "day-dry", c), null);
});

test("verdict treats gated rows separately from inert", () => {
  assert.equal(verdict({ gated: "night-only", signal: 0, noise: 0 }), "gated");
  assert.equal(verdict({ signal: 10, noise: 1 }), "live");
  assert.equal(verdict({ signal: 0.5, noise: 0.4 }), "inert");
  assert.equal(verdict({ signal: 5, noise: 4 }), "noisy");
});

test("KNOB_OPEN fog and overcast gates match wx", () => {
  assert.ok(KNOB_OPEN.overcastFogMul(CONDS["day-overcast"]));
  assert.ok(!KNOB_OPEN.overcastFogMul(CONDS["day-dry"]));
  assert.ok(KNOB_OPEN.fogWxMul(CONDS["day-fog"]));
  assert.ok(!KNOB_OPEN.fogWxMul(CONDS["day-dry"]));
});

test("FLOOR stays above measured idle noise", () => {
  assert.ok(FLOOR >= 2.0);
});

test("a knob a preset moved off its default is pushed away from, and restored to, its live value (#15400)", async () => {
  // Shipped 0.9 against a default of 0.2: from the default the far end is 1, from the live value it is 0.
  const def = { id: "k", min: 0, max: 1, def: 0.2 };
  const live = { k: 0.9 }, writes = [];
  const io = {
    read: async (id) => live[id],
    write: async (id, v) => { writes.push(v); live[id] = v; },
    shot: async () => { const v = live.k * 100; return [v, v, v, 255]; },
  };
  const r = await sampleKnob(io, def, "day-dry");
  assert.deepEqual(writes, [0, 0.9]);
  assert.equal(live.k, 0.9, "the next knob is measured in the shipped scene");
  assert.deepEqual(r, { from: 0.9, pushedTo: 0, signal: 90, noise: 0 });
  assert.equal(verdict(r), "live");
});

test("pushExtreme never pushes a day sunElev to where it already is (#15400)", () => {
  const def = { id: "sunElev", min: -50, max: 50, def: 0 };
  assert.equal(pushExtreme(def, "day-dry", -5), -50);
  assert.equal(pushExtreme(def, "day-dry", -50), 50);
});

test("a resume redoes rows measured against the default, keeps gated and new ones (#15400)", () => {
  const rows = { old: { signal: 1, noise: 1 }, gated: { gated: "night-only" }, now: { from: 0, signal: 1, noise: 0 } };
  assert.deepEqual(Object.keys(usableRows(rows)), ["gated", "now"]);
});
