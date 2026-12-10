/* GARAGE TRACE REFILL CAP (#10500, from the #10487 review).
 * A trace tick whose refillTexture throws frees the atlas and leaves liveTex null (#10171); the next frame's
 * uploadLive rebuilds it. That rebuild must not clear the trace strikes, or a refill that ALWAYS throws cycles a full
 * 512² re-upload every tick forever. The real uploadLive + tickTrace run in a VM over a stub gfx, as
 * garage-error-paths does, driven by draw()'s gate (liveTex && traceFail < 3). */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const SCENE = "js/garage/scene.js";
const SRC = readFileSync(new URL("../../" + SCENE, import.meta.url), "utf8");
function slice() {
  const start = SRC.indexOf("function reuploadTex("), end = SRC.indexOf("function rebuild(", start);
  assert.ok(start > 0 && end > start, "reuploadTex..rebuild slice moved");
  assert.ok(SRC.slice(start, end).includes("function tickTrace("), "tickTrace sits between uploadLive and rebuild");
  return SRC.slice(start, end);
}

function rig(refill) {
  const n = { refill: 0, create: 0, freed: 0, ticks: 0 };
  const c = vm.createContext({
    liveTex: null, liveCanvas: null, liveMesh: {}, liveMeshesReady: true, liveFail: 0, liveRetryAt: 0, traceFail: 0, lastTrace: 0,
    TRACE: {}, traceRegion: () => ({}), paintLive() {}, paintTrace() {}, GarageExperience: { paintCareer() {} }, LiveryTex: {},
    Log: { warn() {} }, document: { createElement: () => ({}) },
    _gfx: { createTexture: () => (n.create++, { id: n.create }), createTexMesh() {}, freeTexture: () => n.freed++,
      refillTexture: (...a) => (n.refill++, refill(...a)) },
  });
  vm.runInContext(slice(), c, { filename: absSrc(SCENE) });
  // One frame of rebuild() + draw(): rebuild uploads a missing atlas; draw ticks the trace past 1.5 s.
  const frame = (now) => {
    if (!c.liveTex && c.liveFail < 3) c.uploadLive({}, {}, {}, now);
    if (c.liveTex && c.liveCanvas && c.traceFail < 3 && now - c.lastTrace > 1500) { n.ticks++; c.tickTrace({}, now); }
  };
  return { c, n, frame };
}

test("a refill that always throws stops after three strikes, not one re-upload per tick (#10500)", () => {
  const { c, n, frame } = rig(() => { throw Error("refill"); });
  for (let i = 0; i < 40; i++) frame(i * 1600);
  assert.equal(c.traceFail, 3, "three strikes");
  assert.equal(n.refill, 3, "the trace tick stops after its third throwing refill");
  assert.ok(n.create <= 4, `bounded full uploads (got ${n.create})`);
  assert.ok(c.liveTex, "the atlas stays up with its last traces");
});

test("a refill that works keeps ticking and never strikes (#10500 control)", () => {
  const { c, n, frame } = rig(() => true);
  for (let i = 0; i < 40; i++) frame(i * 1600);
  assert.equal(c.traceFail, 0);
  assert.ok(n.ticks > 30, `the trace keeps ticking (${n.ticks} ticks)`);
  assert.equal(n.refill, n.ticks, "every tick refills in place");
  assert.equal(n.create, 1, "one upload, then in-place refills");
});
