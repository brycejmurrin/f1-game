// #15467: a RESTART must reserve the full rain field for a MIXED WET to RAIN arc, and must not
// carry an active lightning flash onto the new grid. Real game VM, no browser, ~5 s.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createGame } from '../../tools/lib/game-vm.cjs';

async function restart(g) {
  const { G } = g, old = G.cars;
  g.sandbox.document.getElementById("pausebtn").onclick();
  assert.ok(G.paused);
  g.sandbox.document.getElementById("pm-restart").onclick();
  await g.settle(() => G.cars !== old && G.state === "count", 8000);
  assert.equal(G.state, "count");
  assert.equal(G.raceT, 0);
}

test("MIXED WET to RAIN keeps enough drops as rain builds after RESTART", async () => {
  const g = await createGame({ pinCircuits: ["monza"], carMeshes: false });
  const { G, apex: A } = g;
  try {
    const P = vm.runInContext("Particles", g.ctx);
    let drops = 0;
    P.init({ drawParticles(_data, floats, _add, _dirty, stream) { if (stream === 2) drops += floats / 60; } });
    A.seed(81);
    G.raceChangeable = true;
    G.wxArcPlan = { to: "rain", dur: 241 };
    await A.race("monza", "day", "wet", { laps: 10, grid: "tier" });
    const sample = () => {
      assert.equal(G.weatherArc.to, "rain");
      assert.ok(!G.weatherArc.cell);
      A.go(); A.headless(true); g.step(1);
      const counts = [];
      for (const t of [0.1, 50, 95, 110, 118]) {
        G.weatherArc.t = t;
        G.wxArc.tick(0);
        drops = 0;
        P.rainUpdate(0, [0, 1, 0], G.viewRainfall());
        P.draw();
        counts.push(drops);
      }
      return counts;
    };
    const first = sample();
    await restart(g);
    const second = sample();
    assert.ok(first[2] > first[0] * 1.5, "initial shower grows");
    assert.ok(second[2] > second[0] * 1.5, "restarted shower grows");
  } finally { g.close(); }
});

test("RESTART clears an active flash before a new grid", async () => {
  const g = await createGame({ track: "monza", carMeshes: false });
  const { G, apex: A } = g;
  try {
    vm.runInContext("TitleFx", g.ctx).setChoice("off");
    G.gfx.makeFrustumPlanes = vm.runInContext("Frustum", g.ctx).makeFrustumPlanes;
    G.raceChangeable = false;
    A.seed(81);
    await A.race("monza", "day", "storm", { laps: 10, grid: "tier" });
    A.go(); A.headless(true);
    let presents = 0;
    const present = G.gfx.present.bind(G.gfx);
    G.gfx.present = (...args) => { presents++; return present(...args); };
    for (let n = 0; n < 180 && !G._ltFlash; n++) {
      G.raceT += 0.5; A.snapCam(true);
    }
    assert.ok(G._ltFlash > 0.5 && presents > 0);
    const base = G._ltBase.exposure;
    await restart(g);
    const before = presents;
    A.snapCam(true);
    assert.equal(presents, before + 1);
    assert.equal(G.frameSky.lightning, 0);
    assert.equal(G.frame.exposure, base);
  } finally { g.close(); }
});
