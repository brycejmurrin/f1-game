/* fx-paused-7716-vm.test.mjs — batch #7716 (#7664 rows 1 and 6), js/game.js render fx block, in the game VM.
 *
 * Row 1: a paused render (photo mode, a tuner, SETTINGS) fed the raw frame dt to the skid stamp and the
 *   particle emitters/update, so a car paused mid-slide kept pouring smoke and stacking skid marks at one
 *   spot. The render now runs the world fx on fxDt (0 on a held solo frame).
 * Row 6: a collision spark burst (c.fxSparkI) was cleared only inside the camera's emit ball, so a far TV
 *   camera fired it seconds later when the car came near. A culled car now drops it.
 *
 * Run: node --test tests/unit/fx-paused-7716-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
// game.js keeps its skid trail off G: capture the instance SkidMarks.create() hands it at boot.
const skidSpy = () => {
  const box = { skids: null };
  box.onEval = (f, ctx) => {
    if (!/skidmarks\.js$/.test(f)) return;
    const mod = ctx.SkidMarks, orig = mod.create;
    ctx.SkidMarks = Object.freeze(Object.assign({}, mod, { create() { return (box.skids = orig.apply(this, arguments)); } }));
  };
  return box;
};

test("row 1: paused photo-mode frames lay no skid mark and leave the particle pool unchanged", async () => {
  const spy = skidSpy();
  const g = await createGame({ track: "monza", onEval: spy.onEval });
  try {
    const G = g.G;
    assert.ok(spy.skids, "captured game.js's skid trail");
    let t = 1000;
    g.apex.setInput({ throttle: true, steer: 0 });
    for (let i = 0; i < 240; i++) g.pumpFrame(t += 1000 / 60);
    const P = G.player;
    assert.ok(P.speed > 10, `the player is moving (${P.speed})`);
    G.cmd.pause(true, "test");
    g.made.Photomode.photoState.mode = true;   // the render gate's photo flag (enterPhotoMode's DOM work is not under test)
    assert.equal(g.made.Photomode.photoState.mode, true, "photo mode is on");
    // Held mid-slide: the frozen car reads as sliding hard on every held frame.
    P.skidIntensity = 1; P.offroad = true;
    const presents = { n: 0 }, GLX = g.sandbox.GLX, present = GLX.present;
    GLX.present = (...a) => { presents.n++; return typeof present === "function" ? present(...a) : undefined; };
    g.pumpFrame(t += 1000 / 60);
    const skids0 = spy.skids.count, parts0 = g.ctx.Particles.count();
    for (let i = 0; i < 90; i++) { P.skidIntensity = 1; P.offroad = true; g.pumpFrame(t += 1000 / 60); }
    assert.ok(presents.n >= 60, `photo mode keeps rendering while paused (${presents.n} presents)`);
    assert.equal(spy.skids.count, skids0, "no skid mark laid on held frames");
    assert.equal(g.ctx.Particles.count(), parts0, "no particle spawned or aged on held frames");
  } finally { g.close(); }
});

test("row 6: a spark burst latched while the camera is far is dropped, not fired when the camera comes near", async () => {
  // collideFx's flag at 0.5 fires sparks(…, spd 4 + 0.5 * 10 = 9, n 6 + 7 = 13): count only that signature.
  // Particles is frozen: rebind the global to a frozen copy whose sparks counts, before game.js runs.
  let burst = 0, near = false;
  const onEval = (f, ctx) => {
    // PerfGov is frozen too: a copy whose autoShed reads -1 while `near` (a zero divisor: an infinite emit ball).
    if (/perf\/governor\.js$/.test(f)) {
      const pg = ctx.PerfGov, shed = pg.autoShed;
      ctx.PerfGov = Object.freeze(Object.assign({}, pg, { autoShed() { return near ? -1 : shed.apply(this, arguments); } }));
    }
    if (!/fx\/particles\.js$/.test(f)) return;
    const mod = ctx.Particles, orig = mod.sparks;
    ctx.Particles = Object.freeze(Object.assign({}, mod, {
      sparks(x, y, z, dx, dz, spd, n) { if (spd === 9 && n === 13) burst++; return orig.apply(this, arguments); } }));
  };
  const g = await createGame({ track: "monza", onEval });
  try {
    const G = g.G;
    let t = 1000;
    g.apex.setInput({ throttle: true, steer: 0 });
    for (let i = 0; i < 60; i++) g.pumpFrame(t += 1000 / 60);
    const eye = () => [G.camEye[0], G.camEye[2]];
    const d2 = (c) => { const [x, z] = eye(); return (c.px - x) ** 2 + (c.pz - z) ** 2; };
    const far = G.cars.filter((c) => !c.isPlayer).sort((a, b) => d2(b) - d2(a))[0];
    assert.ok(d2(far) > 115 * 115, `the back of the grid is outside the 110 m emit ball (${Math.sqrt(d2(far)).toFixed(1)} m)`);
    far.fxSparkI = 0.5;
    g.pumpFrame(t += 1000 / 60);
    assert.equal(burst, 0, "no burst while the camera is far");
    assert.equal(far.fxSparkI, 0, "the far frame drops the latched burst (base kept it latched)");
    // Bring the camera near: a zero divisor makes the emit ball infinite for this frame.
    near = true;
    try {
      g.pumpFrame(t += 1000 / 60);
      assert.equal(burst, 0, "no stale burst fires once the camera is near");
      // Control: a fresh latch on a car the camera sees (the player is never culled) fires once.
      G.player.fxSparkI = 0.5;
      g.pumpFrame(t += 1000 / 60);
      assert.equal(burst, 1, "a burst inside the emit ball fires once");
    } finally { near = false; }
  } finally { g.close(); }
});
