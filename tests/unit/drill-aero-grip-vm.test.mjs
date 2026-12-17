/* drill-aero-grip-vm.test.mjs — the Aero Lab's "grip −N %" readout is the measured wake loss (#7040, #6559 step 5 A5).
 * Each tick of a flat-out Aero drill run in the real game VM, AeroDrill.gripLossPct(player, G) (the readout and the card's
 * peak) is within 1 % of 100·(1 − wakeAeroGrip / clearGrip) (#12434), the grip player-forces kept from the
 * DirtyAir.mul game.js hands it, in X-mode and Z-mode; in Classic air and again after the card's RE-RUN IN CFD AIR
 * (host.rerun("cfd"), A6).
 * The driver: tests/helpers/drill-drive-vm.mjs (the game's own host; no steering, as the Aero refs drive).
 *
 * Run: node --test tests/unit/drill-aero-grip-vm.test.mjs
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { drillDrive } from "../helpers/drill-drive-vm.mjs";

let run;
after(() => run?.close());

/** One flat-out run: the per-tick worst readout error, how many ticks the wake cost grip (in X-mode and in Z-mode),
 *  and the result. The truth is 1 − wakeAeroGrip / clearGrip (#12434): the wake comes off the aero term only. */
function measure() {
  const { G, ev } = run;
  const DirtyAir = ev("PhysicsConsts.DirtyAir"), DOWNFORCE = ev("PhysicsConsts.DOWNFORCE"), AeroDrill = ev("AeroDrill");
  const wakeAeroGrip = ev("PlayerForces.wakeAeroGrip");
  let worst = 0, lossy = 0, peak = 0, ticks = 0, xLossy = 0, zLossy = 0, rawOver = 0;
  const r = run.drive(() => ({ throttle: true, brake: false, steer: 0 }), {
    maxS: 50,
    onTick: () => {
      const p = G.player;
      if (G.state !== "race" || !Number.isFinite(p._dirtyAirMul)) return;
      const shown = AeroDrill.gripLossPct(p, G);
      const mul = DirtyAir.mul(p.wake || 0, p.speed, G.raceDirtyAir, DOWNFORCE, G.vTop()), aeroDf = G.aeroDfMult(p);
      const aeroZ = DOWNFORCE * Math.min(1, (Math.abs(p.speed) / G.vTop()) ** 2);
      const measured = 100 * (1 - wakeAeroGrip(aeroZ, aeroDf, mul) / (1 + aeroZ * aeroDf));
      worst = Math.max(worst, Math.abs(shown - measured));
      if (measured >= 1) { lossy++; if (aeroDf < 1) xLossy++; else zLossy++; }
      rawOver = Math.max(rawOver, 100 * (1 - mul) - measured);   // what the raw 1 − _dirtyAirMul readout overstated
      peak = Math.max(peak, shown);
      ticks++;
    },
  });
  return { r, worst, lossy, peak, ticks, xLossy, zLossy, rawOver };
}

test("Classic air: the grip readout is the applied wake loss to ±1 % on every tick", async () => {
  run = await drillDrive("aero");
  assert.equal(run.G.raceDirtyAir, "classic");
  const m = measure();
  assert.ok(m.r, "the slipstream run finished");
  assert.ok(m.ticks > 60 && m.lossy > 30, `the run spent time in the wake: ${m.lossy} of ${m.ticks} ticks cost grip`);
  assert.ok(m.worst <= 1, `worst readout error ${m.worst.toFixed(3)} %`);
  const card = m.r.metrics.find(([k]) => k === "Grip lost (peak)");
  assert.ok(card, "the card shows the peak grip loss");
  assert.equal(+card[1], m.peak, "the card's peak is the readout's peak");
});

test("RE-RUN IN CFD AIR: the variant's level, and the readout still matches to ±1 %", () => {
  assert.ok(run, "the first test booted");
  assert.equal(run.rerun("cfd"), true);
  assert.equal(run.G.raceDirtyAir, "cfd");
  assert.equal(run.host.state().variant, "cfd");
  const m = measure();
  assert.ok(m.r, "the CFD run finished");
  assert.equal(m.r.variant, "cfd");
  assert.ok(m.ticks > 60 && m.lossy > 30, `the run spent time in the wake: ${m.lossy} of ${m.ticks} ticks cost grip`);
  assert.ok(m.worst <= 1, `worst readout error ${m.worst.toFixed(3)} %`);
});

// #12434: the flat-out run holds Z-mode, so X-mode is pinned on the drill's own readout with the game's own aeroDfMult:
// a car at each speed and wake, flaps shut (aeroX 0) and open (aeroX 1).
test("X-mode and Z-mode: the displayed loss is 1 − wakeAeroGrip / clearGrip, not the raw 1 − _dirtyAirMul", () => {
  assert.ok(run, "the first test booted");
  const { G, ev } = run;
  const DirtyAir = ev("PhysicsConsts.DirtyAir"), DOWNFORCE = ev("PhysicsConsts.DOWNFORCE"), AeroDrill = ev("AeroDrill");
  const wakeAeroGrip = ev("PlayerForces.wakeAeroGrip"), vT = G.vTop();
  let x = 0, z = 0, rawOff = 0;
  for (const level of ["classic", "cfd"]) for (const wake of [0.3, 0.7, 1]) for (const f of [0.4, 0.7, 0.9, 1]) for (const aeroX of [0, 1]) {
    const c = { ...G.player, speed: f * vT, wake, aeroX, _dirtyAirMul: DirtyAir.mul(wake, f * vT, level, DOWNFORCE, vT) };
    const aeroDf = G.aeroDfMult(c), aeroZ = DOWNFORCE * Math.min(1, f * f);
    const truth = 1 - wakeAeroGrip(aeroZ, aeroDf, c._dirtyAirMul) / (1 + aeroZ * aeroDf);
    assert.equal(AeroDrill.gripLossPct(c, G), Math.max(0, Math.round(100 * truth)), `${level} wake ${wake} v ${f}·vTop aeroX ${aeroX}`);
    if (aeroDf < 1) { x++; rawOff = Math.max(rawOff, Math.round(100 * (1 - c._dirtyAirMul)) - AeroDrill.gripLossPct(c, G)); } else z++;
  }
  assert.ok(x > 10 && z > 10, `both modes: X ${x}, Z ${z}`);
  assert.ok(rawOff >= 5, `fail-before: the raw readout overstated an X-mode loss by ${rawOff} %`);
});
