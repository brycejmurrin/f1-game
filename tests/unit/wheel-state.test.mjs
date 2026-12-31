/* wheel-state.test.mjs — js/physics/wheel-state.js (#1628 scoped slice).
 * Pins: default OFF; stamp brake locks at low grip; hard throttle at low
 * speed spins the rear; free-roll κ≈0.
 *
 * Run: node --test tests/unit/wheel-state.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const DT = 1 / 60;

function load() {
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, isNaN, isFinite, console,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  ctx.window = ctx;
  seedLog(ctx);
  for (const f of [
    "js/core/mat4.js",
    "js/physics/consts.js",
    "js/physics/tyre-model.js",
    "js/physics/wheel-state.js",
  ]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return {
    WheelState: vm.runInContext("WheelState", ctx),
    TyreModel: vm.runInContext("TyreModel", ctx),
  };
}

test("WheelState defaults OFF and exposes axleStep / stepPlayer", () => {
  const { WheelState } = load();
  assert.equal(WheelState.enabled(), false);
  assert.equal(typeof WheelState.axleStep, "function");
  assert.equal(typeof WheelState.stepPlayer, "function");
  assert.equal(typeof WheelState.setEnabled, "function");
});

// Demand / capacity are accel units, billed by PlayerForces on the legacy
// LONG_GRIP circle. A dry BB_REF stop sits at ~0.64 of capacity.
const opts = (o) => Object.assign({
  dt: DT, braking: false, thrOn: false, aReqF: 0, aReqR: 0, muLongF: 34, muLongR: 34,
  slipF: 0, slipR: 0, csFront: 130, csRear: 160, muLatF: 14, muLatR: 12,
}, o);

test("a brake demand above the front's capacity locks it (κ → −, wheelLock > 0, shortfall > 0)", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const c = { speed: 28, vwF: 28, vwR: 28, kappaF: 0, kappaR: 0 };
  let maxLock = 0, minKappaF = 0, short = 0;
  for (let i = 0; i < 30; i++) {
    const r = WheelState.stepPlayer(c, opts({ braking: true, aReqF: -14, aReqR: -8, muLongF: 9, muLongR: 20 }));
    maxLock = Math.max(maxLock, c.wheelLock || 0);
    minKappaF = Math.min(minKappaF, c.kappaF || 0);
    short = r.shortfall;
  }
  assert.ok(minKappaF < -0.2, `expected lockup κF < -0.2, got ${minKappaF}`);
  assert.ok(maxLock > 0.5, `expected wheelLock > 0.5, got ${maxLock}`);
  assert.ok(c.vwF < c.speed - 5, `locked rim slower than body: vwF=${c.vwF} speed=${c.speed}`);
  assert.ok(short > 0.05 && short < 1, `a sliding tyre delivers less than asked: shortfall ${short}`);
});

test("the same demand inside capacity never locks: κ settles at demand/capacity × peak", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const c = { speed: 55, vwF: 55, vwR: 55, kappaF: 0, kappaR: 0 };
  let r;
  for (let i = 0; i < 60; i++) {
    r = WheelState.stepPlayer(c, opts({ braking: true, aReqF: -0.64 * 34, aReqR: -0.3 * 34 }));
    c.speed -= 20 * DT;   // the body decelerates; the rim must follow it, not lag
  }
  assert.equal(c.wheelLock, 0);
  assert.equal(r.shortfall, 0);
  assert.ok(Math.abs(c.kappaF + 0.064) < 0.004, `κF ${c.kappaF} ≈ −0.064`);
});

test("drive demand above the rear's capacity spins it (κR → +, wheelSpin > 0)", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const c = { speed: 4, vwF: 4, vwR: 4, kappaF: 0, kappaR: 0 };
  let maxSpin = 0, maxKappaR = 0, short = 0;
  for (let i = 0; i < 30; i++) {
    const r = WheelState.stepPlayer(c, opts({ thrOn: true, aReqR: 21, muLongR: 14 }));
    maxSpin = Math.max(maxSpin, c.wheelSpin || 0);
    maxKappaR = Math.max(maxKappaR, c.kappaR || 0);
    short = r.shortfall;
  }
  assert.ok(maxKappaR > 0.3, `expected wheelspin κR > 0.3, got ${maxKappaR}`);
  assert.ok(maxSpin > 0.5, `expected wheelSpin > 0.5, got ${maxSpin}`);
  assert.ok(c.vwR > c.speed + 1, `spinning rim faster than body: vwR=${c.vwR} speed=${c.speed}`);
  assert.ok(short > 0.2, `shortfall ${short}`);
});

test("an accelerating body under a gripping throttle reads no phantom lock (κR stays +)", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const c = { speed: 0.5, vwF: 0.5, vwR: 0.5, kappaF: 0, kappaR: 0 };
  let minK = 1;
  for (let i = 0; i < 60; i++) {
    WheelState.stepPlayer(c, opts({ thrOn: true, aReqR: 21 }));
    c.speed += 7 * DT;
    if (i > 5) minK = Math.min(minK, c.kappaR);
  }
  assert.ok(minK > 0, `κR ${minK} went negative while driving`);
  assert.equal(c.wheelSpin, 0);
});

test("combined slip: a cornering rear pays for the same drive with more κ and less lateral grip", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const run = (slipR) => {
    const c = { speed: 25, vwF: 25, vwR: 25, kappaF: 0, kappaR: 0 };
    let r;
    for (let i = 0; i < 30; i++) r = WheelState.stepPlayer(c, opts({ thrOn: true, aReqR: 21, slipR }));
    return { k: c.kappaR, lat: r.latScaleR, short: r.shortfall };
  };
  const straight = run(0), cornering = run(0.11);
  assert.ok(cornering.k > straight.k + 0.01, `κR straight ${straight.k} cornering ${cornering.k}`);
  assert.ok(cornering.lat < straight.lat - 0.03, `latScaleR straight ${straight.lat} cornering ${cornering.lat}`);
  // Rounding only: the runaway settles where Fx = aReq, so 1 − ach/want is 0 to the last ulp.
  assert.ok(cornering.short < 1e-12, `still under the combined peak: the drive is delivered (shortfall ${cornering.short})`);
});

test("a placement (speed step > RESYNC_A·dt) re-syncs the rims instead of reading slip", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const c = { speed: 60, vwF: 60, vwR: 60, kappaF: 0, kappaR: 0 };
  WheelState.stepPlayer(c, opts({}));
  c.speed = 10;   // jump()
  WheelState.stepPlayer(c, opts({}));
  assert.ok(Math.abs(c.kappaF) < 0.01 && Math.abs(c.kappaR) < 0.01, `κ ${c.kappaF}/${c.kappaR}`);
  assert.equal(c.wheelLock, 0);
});

test("#7733: ON → OFF → ON at the same speed re-syncs the rims; no κ history from before the OFF spell", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true, false);
  const c = { speed: 28, vwF: 28, vwR: 28, kappaF: 0, kappaR: 0 };
  for (let i = 0; i < 30; i++) WheelState.stepPlayer(c, opts({ braking: true, aReqF: -14, aReqR: -8, muLongF: 9, muLongR: 20 }));
  assert.ok(c.kappaF < -0.2, `setup: the front is locked (κF ${c.kappaF})`);
  WheelState.setEnabled(false, false);
  for (let i = 0; i < 20; i++) WheelState.stepPlayer(c, opts({}));   // OFF: early return, rims untouched
  WheelState.setEnabled(true, false);
  WheelState.stepPlayer(c, opts({}));   // same speed, zero demand
  const fresh = { speed: 28, vwF: 28, vwR: 28, kappaF: 0, kappaR: 0 };
  WheelState.stepPlayer(fresh, opts({}));
  assert.equal(c.kappaF, fresh.kappaF, "first tick back ON reads a fresh car's κF");
  assert.ok(Math.abs(c.kappaF) < 1e-9, `κF ${c.kappaF}`);
  assert.equal(c.wheelLock, 0);
  // A repeat ON (no OFF between) is not a re-enable: the live κ survives.
  for (let i = 0; i < 30; i++) WheelState.stepPlayer(c, opts({ braking: true, aReqF: -14, aReqR: -8, muLongF: 9, muLongR: 20 }));
  const k = c.kappaF;
  WheelState.setEnabled(true, false);
  WheelState.stepPlayer(c, opts({ braking: true, aReqF: -14, aReqR: -8, muLongF: 9, muLongR: 20 }));
  assert.ok(c.kappaF < -0.2 && k < -0.2, `still locked: ${k} → ${c.kappaF}`);
});

test("coast / free-roll keeps |κ| small and latScale ≈ 1", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const c = { speed: 40, vwF: 40, vwR: 40, kappaF: 0, kappaR: 0 };
  const out = WheelState.stepPlayer(c, opts({}));
  assert.ok(Math.abs(c.kappaF) < 0.02, `κF coast ${c.kappaF}`);
  assert.ok(Math.abs(c.kappaR) < 0.02, `κR coast ${c.kappaR}`);
  assert.equal(c.wheelLock, 0);
  assert.equal(c.wheelSpin, 0);
  assert.equal(out.shortfall, 0);
  assert.ok(out.latScaleF > 0.95 && out.latScaleR > 0.95, `latScale ${out.latScaleF}/${out.latScaleR}`);
});

test("past the peak the lateral share is the sliding force's direction, not a 0.05 cliff", () => {
  const { WheelState } = load();
  const part = WheelState.axleStep({ vw: 21 }, { dt: DT, vx: 30, aReq: -30, muLong: 10, alphaN: 0.5 }, {});
  const full = WheelState.axleStep({ vw: 0 }, { dt: DT, vx: 30, aReq: -30, muLong: 10, alphaN: 0.5 }, {});
  assert.ok(part.kappa < -0.25 && part.latScale > 0.1 && part.latScale < 0.5, `κ ${part.kappa} latScale ${part.latScale}`);
  assert.ok(full.kappa <= -0.9 && full.latScale <= 0.08, `a fully locked front does not steer: ${full.latScale}`);
});

test("axleStep runaway brake drives κ negative within ~100 ms", () => {
  const { WheelState } = load();
  const state = { vw: 40 };
  const out = {};
  for (let i = 0; i < 12; i++) {
    WheelState.axleStep(state, {
      dt: DT, vx: 40, aReq: -20,
      muLong: 8, alphaN: 0,
    }, out);
    state.vw = out.vw;
  }
  assert.ok(out.kappa < -0.1, `κ after stamp ${out.kappa}`);
  assert.ok(out.locked > 0.3, `locked ${out.locked}`);
});

test("reverse travel: a rim slower than the body is LOCKED, faster is SPINNING (travel direction, not raw κ sign)", () => {
  const { WheelState } = load();
  const run = (vw, vx) => {
    const out = {};
    WheelState.axleStep({ vw }, { dt: DT, vx, aReq: 0, muLong: 8, alphaN: 0 }, out);
    return out;
  };
  const fwdLock = run(5, 40), revLock = run(-5, -40);
  assert.ok(fwdLock.locked > 0 && fwdLock.spinning === 0, "forward sanity: slow rim reads locked");
  assert.ok(revLock.locked > 0 && revLock.spinning === 0, `reverse slow rim reads locked, got locked=${revLock.locked} spinning=${revLock.spinning}`);
  const revSpin = run(-80, -10);
  assert.ok(revSpin.spinning > 0 && revSpin.locked === 0, `reverse fast rim reads spinning, got locked=${revSpin.locked} spinning=${revSpin.spinning}`);
});

test("ABS level: default off; medium/full cap front lock vs off (#3983)", () => {
  const run = (level) => {
    const { WheelState } = load();
    WheelState.setEnabled(true, false);
    if (level) WheelState.setAssistLevel(level);
    const c = { speed: 55, vwF: 55, vwR: 55, kappaF: 0, kappaR: 0 };
    let minK = 0;
    for (let i = 0; i < 120; i++) {
      WheelState.stepPlayer(c, opts({ braking: true, aReqF: -40, aReqR: -10, muLongF: 20, muLongR: 20 }));
      c.speed = Math.max(3.5, c.speed - 20 * DT);
      minK = Math.min(minK, c.kappaF);
    }
    return { minK, level: WheelState.assistLevel() };
  };
  const off = run(null), med = run("medium"), full = run("full");
  assert.equal(off.level, "off");
  assert.ok(off.minK < -0.5, `off locks: ${off.minK}`);
  assert.ok(med.minK > off.minK + 0.2, `medium sheds lock: ${med.minK} vs ${off.minK}`);
  assert.ok(full.minK >= med.minK - 1e-9, `full no worse than medium: ${full.minK} vs ${med.minK}`);
});

test("chassis shortfall includes ABS and TC demand cuts", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true, false);
  const brake = opts({ braking: true, aReqF: -20.6, aReqR: -3.5 });
  const drive = opts({ thrOn: true, aReqR: 10 });
  const run = (level, kappaF, kappaR, demand) => {
    WheelState.setAssistLevel(level, false);
    const c = { speed: 32, vwF: 32 * (1 + kappaF), vwR: 32 * (1 + kappaR), kappaF, kappaR };
    return WheelState.stepPlayer(c, demand).shortfall;
  };
  assert.equal(run("off", -0.14, 0, brake), 0);
  assert.equal(run("full", -0.05, 0, brake), 0);
  assert.ok(run("full", -0.14, 0, brake) > 0.35);
  assert.equal(run("off", 0, 0.2, drive), 0);
  assert.ok(run("full", 0, 0.2, drive) > 0.4);
});

// #7741 (#7613 row 5 = A): ABS means all four wheels. Rear brake demand ~2× the rear's capacity locked the rear
// with ABS selected because only the front demand was clamped. ABS pulses (latch past |κ| = abs, hold, release), and
// the medium threshold sits past the lock readout's start, as on the front, so the bound is on the 30-step mean;
// full's threshold is tighter and holds the peak too. Measured: off mean 0.85, medium 0.20 (peak 0.76), full 0.01 (0.24).
test("ABS medium/full also clamps the REAR brake demand: rear demand 2× muLongR holds wheelLock < 0.25", () => {
  const run = (level) => {
    const { WheelState } = load();
    WheelState.setEnabled(true, false);
    WheelState.setAssistLevel(level, false);
    const c = { speed: 55, vwF: 55, vwR: 55, kappaF: 0, kappaR: 0 };
    let sum = 0, peak = 0;
    for (let i = 0; i < 30; i++) {
      WheelState.stepPlayer(c, opts({ braking: true, aReqF: -10, aReqR: -24, muLongF: 30, muLongR: 12 }));
      c.speed = Math.max(3.5, c.speed - 15 * DT);
      sum += c.wheelLock || 0;
      peak = Math.max(peak, c.wheelLock || 0);
    }
    return { mean: sum / 30, peak };
  };
  const off = run("off");
  assert.ok(off.mean > 0.5, `assists off: the over-braked rear locks (mean ${off.mean})`);
  for (const level of ["medium", "full"]) {
    const r = run(level);
    assert.ok(r.mean < 0.25, `${level}: ABS holds the rear under lock, mean wheelLock ${r.mean} (off ${off.mean})`);
  }
  assert.ok(run("full").peak < 0.25, "full: the tighter threshold holds the peak too");
});

test("TC still clamps rear drive demand after the rear ABS latch (#7741)", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true, false);
  WheelState.setAssistLevel("full", false);
  const c = { speed: 20, vwF: 20, vwR: 20, kappaF: 0, kappaR: 0 };
  let maxK = 0;
  for (let i = 0; i < 60; i++) {
    WheelState.stepPlayer(c, opts({ thrOn: true, aReqF: 0, aReqR: 30, muLongR: 10 }));
    maxK = Math.max(maxK, c.kappaR);
  }
  assert.ok(maxK < 0.6, `TC caps rear spin: max κR ${maxK}`);
});

test("setAssistLevel rejects junk to off", () => {
  const { WheelState } = load();
  assert.equal(WheelState.setAssistLevel("full"), "full");
  assert.equal(WheelState.setAssistLevel("bogus"), "off");
});

test("settings row (#3983): mode off|on|medium|full round-trips and persists, default OFF", () => {
  const mem = {};
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, isNaN, isFinite, console,
    localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem() {} },
  });
  ctx.window = ctx; seedLog(ctx);
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/physics/wheel-state.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  const W = vm.runInContext("WheelState", ctx);
  assert.equal(W.mode(), "off", "default OFF: classic feel");
  for (const m of ["on", "medium", "full", "off"]) {
    assert.equal(W.setMode(m), m);
    assert.equal(W.enabled(), m !== "off");
  }
  W.setMode("full");
  assert.deepEqual([mem["apex26.wheelState"], mem["apex26.wheelAssist"]], ["1", "full"]);
  assert.equal(W.setMode("on"), "on");
  assert.equal(mem["apex26.wheelAssist"], "off", "plain WHEELS clears the ABS/TC level");
});

// #7895 m2: the three persisted flags go through ONE reader / writer. Save in one
// VM, reload a FRESH module over the same storage: each flag reads back; junk
// keeps the default; a throwing storage keeps the default and never throws.
test("persisted flags round-trip through a save: wheelState, wheelAssist, brakeThermal (#7895)", () => {
  const boot = (storage) => {
    const ctx = vm.createContext({ Math, JSON, Object, Array, Number, isNaN, isFinite, console, localStorage: storage });
    ctx.window = ctx; seedLog(ctx);
    for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/physics/wheel-state.js"]) {
      vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
    }
    return vm.runInContext("WheelState", ctx);
  };
  const mem = {};
  const disk = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem() {} };
  const a = boot(disk);
  a.setEnabled(true); a.setAssistLevel("medium"); a.setThermal(true);
  assert.deepEqual([mem["apex26.wheelState"], mem["apex26.wheelAssist"], mem["apex26.brakeThermal"]], ["1", "medium", "1"]);
  const b = boot(disk);
  assert.deepEqual([b.enabled(), b.assistLevel(), b.thermalEnabled()], [true, "medium", true], "a fresh module reads every saved flag");
  b.setEnabled(false); b.setAssistLevel("off"); b.setThermal(false);
  const c = boot(disk);
  assert.deepEqual([c.enabled(), c.assistLevel(), c.thermalEnabled()], [false, "off", false]);
  for (const [raw, want] of [["on", true], ["true", true], ["off", false], ["false", false], ["junk", false]]) {
    mem["apex26.wheelState"] = raw;
    assert.equal(boot(disk).enabled(), want, `wheelState "${raw}"`);
  }
  mem["apex26.wheelAssist"] = "bogus";
  assert.equal(boot(disk).assistLevel(), "off");
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() {} };
  const d = boot(blocked);
  assert.deepEqual([d.enabled(), d.assistLevel(), d.thermalEnabled()], [false, "off", false], "blocked storage keeps the defaults");
  d.setEnabled(true); d.setAssistLevel("full"); d.setThermal(true);
  assert.deepEqual([d.enabled(), d.assistLevel(), d.thermalEnabled()], [true, "full", true], "a blocked write still sets the session value");
});

// W26 6a: each axle reads its OWN lateralCurve, with ρ = 1 at that axle's
// peak — the front's hold-less branch peaks at CURVE_PEAK_X_F, the rear (floor,
// fall and hold passed, as PlayerForces' Fyr) at CURVE_PEAK_X and holds to
// CURVE_HOLD_R. Before: both axles called the front-shaped curve at ρ·π/2, so
// the front was already past its peak at ρ = 1 and the rear lost its hold.
test("axleStep: Fx(ρ) is the axle's own curve, normalised to 1 at that axle's peak", () => {
  const { WheelState, TyreModel: TM } = load();
  // A runaway step keeps the Fx of the state it was handed: κ = kn·KAPPA_PEAK, α = 0.
  const fxAt = (kn, rear) => {
    const vx = 30;
    const o = WheelState.axleStep({ vw: vx * (1 + kn * 0.10) }, { dt: DT, vx, aReq: 1000, muLong: 10, alphaN: 0, rear }, {});
    return o.fx / 10;
  };
  assert.ok(Math.abs(fxAt(1, false) - 1) < 1e-9, `front at its peak: ${fxAt(1, false)}`);
  assert.ok(Math.abs(fxAt(1, true) - 1) < 1e-9, `rear at its peak: ${fxAt(1, true)}`);
  const rearCurve = Math.abs(TM.lateralCurve(1.4 * TM.CURVE_PEAK_X, TM.CURVE_FLOOR_R, TM.CURVE_FALL_W_R, TM.CURVE_HOLD_R));
  const frontCurve = Math.abs(TM.lateralCurve(1.4 * TM.CURVE_PEAK_X_F));
  assert.equal(rearCurve, 1, "1.4× the rear peak is still inside the rear hold");
  assert.ok(Math.abs(fxAt(1.4, true) - rearCurve) < 1e-9, `rear past peak follows the rear curve: ${fxAt(1.4, true)}`);
  assert.ok(Math.abs(fxAt(1.4, false) - frontCurve) < 1e-9, `front past peak follows the front curve: ${fxAt(1.4, false)}`);
  assert.ok(frontCurve < 0.97, `the front has already started its fall: ${frontCurve}`);
});

test("stepPlayer passes the rear curve to the rear axle (fxR inside the hold = full μ)", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const c = { speed: 30, vwF: 30, vwR: 30 * 1.14, kappaF: 0, kappaR: 0.14 };
  const r = WheelState.stepPlayer(c, opts({ thrOn: true, aReqR: 1000, muLongR: 10 }));
  assert.ok(Math.abs(r.fxR - 10) < 1e-9, `rear spinning at 1.4× peak κ keeps μ in its hold: fxR ${r.fxR}`);
});

// #7399 row 16: axleStep's lateral share used two closures per call (twice per player step),
// against the file's no-alloc rule. The named forcePerSlip must give the same numbers.
test("axleStep allocates no closures and its latScale matches the closure form bit for bit", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/physics/wheel-state.js"), "utf8");
  const body = src.slice(src.indexOf("function axleStep("), src.indexOf("// Scratch bags"));
  assert.ok(body.length > 200, "axleStep body found");
  assert.ok(!/=>/.test(body), "axleStep builds an arrow function per call");
  const legacy = src.replace(
    "o.latScale = clamp(forcePerSlip(rhoL, rear) / forcePerSlip(aN, rear), 0.05, 1);",
    "const g = (x) => curveAt(x, rear);\n    const per = (x) => (x > 1e-3 ? g(x) / x : g(1e-3) / 1e-3);\n    o.latScale = clamp(per(rhoL) / per(aN), 0.05, 1);");
  assert.notEqual(legacy, src, "legacy substitution applied");
  const cur = load().WheelState;
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, isNaN, isFinite, console,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  ctx.window = ctx;
  seedLog(ctx);
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  vm.runInContext(legacy, ctx, { filename: absSrc("js/physics/wheel-state.js") });
  const old = vm.runInContext("WheelState", ctx);
  for (const rear of [false, true]) {
    for (const alphaN of [0, 5e-4, 0.2, 0.9, 1.6]) {
      for (const [vw, aReq] of [[30, 0], [21, -30], [0, -30], [36, 40]]) {
        const p = { dt: DT, vx: 30, aReq, muLong: 10, alphaN, rear };
        const a = cur.axleStep({ vw, kappa: 0 }, p, {}), b = old.axleStep({ vw, kappa: 0 }, p, {});
        assert.equal(a.latScale, b.latScale, `rear=${rear} alphaN=${alphaN} vw=${vw} aReq=${aReq}`);
      }
    }
  }
});

// #11033 G470: pad fade cuts the torque the axle sees, not just the chassis correction,
// and brake power is force × RIM speed, so a locked disc does no work.
test("G470: a faded brake at the same pedal locks later than a cold one", () => {
  const lockStep = (T0) => {
    const { WheelState } = load();
    WheelState.setEnabled(true); WheelState.setThermal(true, false);
    const c = { speed: 28, vwF: 28, vwR: 28, kappaF: 0, kappaR: 0, brakeTF: T0, brakeTR: T0, brakeFade: 1 };
    for (let i = 1; i <= 120; i++) {
      WheelState.stepPlayer(c, opts({ braking: true, aReqF: -0.15 * i, aReqR: -0.05 * i, muLongF: 9, muLongR: 20 }));
      if (c.wheelLock > 0.5) return i;
    }
    return Infinity;
  };
  const cold = lockStep(100), faded = lockStep(950);
  assert.ok(Number.isFinite(cold), "the cold disc locks inside the ramp");
  assert.ok(faded > cold + 10, `faded pads lock later at the same pedal ramp: cold step ${cold}, faded step ${faded}`);
});

test("G470: a locked wheel does not heat its disc; a rolling one under the same demand does", () => {
  const run = (aReqF) => {
    const { WheelState } = load();
    WheelState.setEnabled(true); WheelState.setThermal(true, false);
    const c = { speed: 28, vwF: 28, vwR: 28, kappaF: 0, kappaR: 0, brakeTF: 100, brakeTR: 100, brakeFade: 1 };
    const T = [];
    for (let i = 0; i < 60; i++) { WheelState.stepPlayer(c, opts({ braking: true, aReqF, muLongF: 9, muLongR: 20 })); T.push(c.brakeTF); }
    return { c, T };
  };
  const locked = run(-40);
  assert.ok(locked.c.vwF < 0.5, `the front is locked: vwF ${locked.c.vwF}`);
  const tail = locked.T.slice(20);
  assert.ok(tail.every((t, i) => i === 0 || t <= tail[i - 1]), `a locked disc only cools: ${tail[0]} → ${tail[tail.length - 1]}`);
  const rolling = run(-8);
  assert.ok(rolling.c.vwF > 20, "inside capacity the rim rolls");
  assert.ok(rolling.T[59] > locked.T[59] + 5, `rolling disc heats: ${rolling.T[59]} vs locked ${locked.T[59]}`);
});

test("G470: with the disc cold, thermal ON changes nothing (shortfall and lock match thermal OFF)", () => {
  const run = (thermal) => {
    const { WheelState } = load();
    WheelState.setEnabled(true); WheelState.setThermal(thermal, false);
    const c = { speed: 28, vwF: 28, vwR: 28, kappaF: 0, kappaR: 0, brakeTF: 100, brakeTR: 100 };
    const r = WheelState.stepPlayer(c, opts({ braking: true, aReqF: -6, aReqR: -4, muLongF: 9, muLongR: 20 }));
    return [r.shortfall, c.kappaF, c.kappaR];
  };
  assert.deepEqual(run(true), run(false));
});

// #11033 G471: the runaway brake branch stopped vw crossing vx only; nothing floored it at 0.
test("G471: a 1 s lock-up never spins the rim backwards (vw ≥ 0)", () => {
  const { WheelState } = load();
  const st = { vw: 28, kappa: 0 }, out = {};
  let minVw = Infinity;
  for (let i = 0; i < 60; i++) {
    WheelState.axleStep(st, { dt: DT, vx: 28, aReq: -40, muLong: 9 }, out);
    st.vw = out.vw; st.kappa = out.kappa;
    minVw = Math.min(minVw, out.vw);
  }
  assert.ok(minVw >= 0, `axleStep vw ≥ 0, got ${minVw}`);
  assert.equal(out.vw, 0, "fully locked: the rim stands still");
  assert.equal(out.kappa, -1, "κ saturates at −1, not past it");
  WheelState.setEnabled(true);
  const c = { speed: 28, vwF: 28, vwR: 28, kappaF: 0, kappaR: 0 };
  for (let i = 0; i < 60; i++) {
    WheelState.stepPlayer(c, opts({ braking: true, aReqF: -40, aReqR: -40, muLongF: 9, muLongR: 9 }));
    assert.ok(c.vwF >= 0 && c.vwR >= 0, `stepPlayer step ${i}: vwF ${c.vwF} vwR ${c.vwR}`);
  }
  // At walking pace the KAPPA_VMIN floor must not push a braked rim below 0 either.
  const slow = { vw: 1, kappa: -0.9 }, o2 = {};
  WheelState.axleStep(slow, { dt: DT, vx: 1, aReq: -0.5, muLong: 34 }, o2);
  assert.ok(o2.vw >= 0, `torque-limited branch at 1 m/s: vw ${o2.vw}`);
});

test("G471: from a standstill a reverse drive demand still turns the rim backwards (the clamp needs vx > 0)", () => {
  const { WheelState } = load();
  const o = {};
  WheelState.axleStep({ vw: 0, kappa: 0 }, { dt: DT, vx: 0, aReq: -3, muLong: 34, rear: true }, o);
  assert.ok(o.vw < 0, `reverse pull-away: vw ${o.vw}`);
  assert.equal(o.locked, 0, "and it does not read as a lock");
});

// #16055: under over-demand the rim integrated without a bound (243 m/s after 5 s), so the next brake
// application met a tyre still driving forwards and billed that force as braking delivered.
test("#16055: 5 s of over-demand keeps the rim within κ = ±1 of the body, in every direction", () => {
  const { WheelState } = load();
  for (const [vx, aReq] of [[20, 25], [20, -25], [1, 25], [0, 25], [0, -25], [-10, 25], [-10, -25]]) {
    const st = { vw: vx, kappa: 0 }, o = {}, span = Math.max(Math.abs(vx), 3);
    for (let i = 0; i < 300; i++) {
      WheelState.axleStep(st, { dt: DT, vx, aReq, muLong: 12, rear: true }, o);
      st.vw = o.vw; st.kappa = o.kappa;
      assert.ok(Math.abs(o.vw - vx) <= span + 1e-9, `vx ${vx} aReq ${aReq} step ${i}: vw ${o.vw}`);
    }
    assert.ok(Math.abs(o.kappa) > 0.9, `anti-vacuity: the axle ran away (κ ${o.kappa})`);
  }
});

test("#16055: a force that opposes the demand is not credited as delivered", () => {
  const { WheelState } = load();
  const o = {};
  // Spinning forwards (κ > 0), then a brake demand above capacity: the tyre still pushes forwards.
  WheelState.axleStep({ vw: 40, kappa: 1 }, { dt: DT, vx: 20, aReq: -15, muLong: 12, rear: true }, o);
  assert.ok(o.fx > 0, `anti-vacuity: fx ${o.fx} opposes the brake`);
  assert.equal(o.ach, 0);
  // Aligned force still counts in full.
  WheelState.axleStep({ vw: 10, kappa: -0.5 }, { dt: DT, vx: 20, aReq: -15, muLong: 12, rear: true }, o);
  assert.ok(o.fx < 0 && o.ach === Math.min(15, -o.fx), `fx ${o.fx} ach ${o.ach}`);
});

test("#16055: a brake after 1 s of wheelspin bills the forward-driving rear as undelivered, then grips again", () => {
  const { WheelState } = load();
  WheelState.setEnabled(true);
  const c = { speed: 20, vwF: 20, vwR: 20, kappaF: 0, kappaR: 0 };
  for (let i = 0; i < 60; i++) WheelState.stepPlayer(c, opts({ thrOn: true, aReqR: 25, muLongR: 12 }));
  assert.ok(c.vwR > 30 && c.vwR <= 40 + 1e-9, `spun up, bounded at 2 × body speed: ${c.vwR}`);
  const brake = () => WheelState.stepPlayer(c, opts({ braking: true, aReqR: -15, muLongR: 12 }));
  const first = brake();
  assert.ok(first.fxR > 0, `anti-vacuity: the rear still drives (fxR ${first.fxR})`);
  assert.equal(first.shortfall, 1, "none of the rear brake demand was delivered");
  let r = first, n = 0;
  while (r.fxR >= 0 && n < 60) { r = brake(); n++; }
  assert.ok(n < 15, `the rim sheds its spin within 0.25 s, took ${n} steps`);
  assert.ok(r.fxR < 0, "and then brakes");
  r = brake();
  assert.ok(r.shortfall < 1, `delivering again: shortfall ${r.shortfall}`);
});
