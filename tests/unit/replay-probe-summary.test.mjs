// replay-probe-summary.test.mjs — the per-phase reduction of tools/shot/replay-probe-summary.mjs on a fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { summarise } from "../../tools/shot/replay-probe-summary.mjs";

const s = (phase, frameIndex, d, extra = {}) => ({ phase, frameIndex, eyeDeltaMetres: d, renderer: { positive: true }, screen: { errorOverlay: null },
  frame: { camera: { eye: [0, 0, 0] } }, ...extra });

test("phases keep probe order; the first frame's delta is the boundary jump, the rest the within-phase steps", () => {
  const sum = summarise({ ok: true, exit: { replay: { active: false } }, preferences: { restored: true },
    samples: [s("entry", 0, null), s("entry", 1, 0.2), s("entry", 2, 0.4), s("seek", 0, 35.5), s("seek", 1, 0.1)] });
  assert.deepEqual(sum.phases.map((p) => p.phase), ["entry", "seek"]);
  assert.deepEqual([sum.phases[0].boundaryJumpM, sum.phases[0].maxStepM, sum.phases[0].medianStepM], [null, 0.4, 0.3]);
  assert.equal(sum.phases[1].boundaryJumpM, 35.5);
  assert.deepEqual([sum.ok, sum.exitReplayActive, sum.preferencesRestored], [true, false, true]);
});

test("render failures, overlays and synthetic cameras are counted per phase", () => {
  const sum = summarise({ ok: false, phase: "follow:3:render-frame", samples: [
    s("follow", 0, 1, { renderer: { positive: false } }), s("follow", 1, 1, { screen: { errorOverlay: "x" } }), s("follow", 2, 1, { frame: { camera: { synthetic: true } } })] });
  const p = sum.phases[0];
  assert.deepEqual([p.notRendered, p.overlays, p.synthetic], [1, 1, 1]);
  assert.equal(sum.failedPhase, "follow:3:render-frame");
});
