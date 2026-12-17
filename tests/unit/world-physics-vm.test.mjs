/* world-physics-vm.test.mjs — tests/specs/world-physics.spec.js replayed in the
 * Node VM (tools/lib/game-vm.cjs): the world-space player model's observable
 * contract — progress with speed, steer direction, running wide with the
 * assist off, the AI getting away — with the SAME assertions and PACE pin.
 *
 * Ported: 6 of 7 tests. "loads and runs with no uncaught errors" reads the
 * VM's console/rejection record where the browser reads pageerror + console
 * error events (an exception inside step() throws straight into the test).
 * Not portable: "RESPONSE slider is wired to the wheelbase" — it drives the
 * `#pm-rate` DOM slider with an input event; the VM's DOM is inert. That test
 * used to also carry the PHYSICS claim, which meant the claim that can break
 * silently was pinned only behind a slider and could not be replayed here. The
 * spec split them; this ports the half that is physics.
 *
 * The browser spec stays the truth until CI has run this twin.
 * Run: node --test tests/unit/world-physics-vm.test.mjs   (~6 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const gt = (a, b, m) => assert.ok(a > b, m || `${a} > ${b}`);
const lt = (a, b, m) => assert.ok(a < b, m || `${a} < ${b}`);

let g = null, PHYS0 = null;
before(async () => { g = await createGame({ track: "monza" }); PHYS0 = { ...g.apex.tuning() }; });
after(() => { if (g) g.close(); });

// The browser spec gets a FRESH page per test; one boot here, so put back the
// physics knobs and the headless flag a previous test may have left behind.
const fresh = () => { g.apex.setPhysics(PHYS0); g.apex.headless(false); };

// The VM's stand-in for page.on("pageerror") + console "error" events: new
// console.error lines and unhandled rejections since `mark`.
const errorsSince = (mark) => [
  ...g.record.console.slice(mark.c).filter((c) => c[0] === "error").map((c) => c[1]),
  ...g.record.rejections.slice(mark.r),
];
const mark = () => ({ c: g.record.console.length, r: g.record.rejections.length });

async function startRace() {
  fresh();
  await g.race("monza", "day", "dry");
  // PACE pinned: "ds > 35 in 1 s" is in metres — see the browser spec.
  g.apex.setPhysics({ pace: 1 });
}

test("loads and runs a race with no uncaught errors", async () => {
  const m = mark();
  await startRace();
  g.apex.setInput({ steer: 0.4, throttle: true });
  for (let i = 0; i < 300; i++) g.apex.step(1 / 60, 1);
  g.apex.clearInput();
  assert.deepEqual(errorsSince(m).filter((e) => !e.includes("favicon")), []);
});

test("progress advances ~linearly with speed", async () => {
  await startRace();
  const a = g.apex;
  a.jump(0.30, 50, 0);
  a.setInput({ steer: 0, throttle: false });
  const s0 = a.probe().s;
  for (let i = 0; i < 60; i++) a.step(1 / 60, 1);  // 1 s
  const p = a.probe();
  a.clearInput();
  // Unwrap by the LAP length, not 1e6: `(ds + 1e6) % 1e6` turned a backward
  // move into ~1e6 and passed it (#13155 m1). A forward second crossing the
  // line still unwraps to ~40 m; a backward one becomes ~total and fails.
  const total = a.info().total;
  const ds = (((p.s - s0) % total) + total) % total;
  gt(ds, 35);          // ~39 m: 50 m/s coasting for 1 s at PACE 1
  lt(ds, 60);          // and not the far side of the lap
  assert.ok(Number.isFinite(p.x));
});

test("steer direction: +steer goes right (+x), -steer goes left", async () => {
  await startRace();
  const measure = (steer) => {
    const a = g.apex;
    a.jump(0.0, 40, 0);
    a.setInput({ steer, throttle: false });
    const x0 = a.probe().x;
    for (let i = 0; i < 30; i++) a.step(1 / 60, 1);
    const x1 = a.probe().x;
    a.clearInput();
    return x1 - x0;
  };
  gt(measure(0.5), 0);
  lt(measure(-0.5), 0);
});

test("no input runs wide with road-follow off; tracks the corner once switched on", async () => {
  await startRace();
  const a = g.apex;
  const def = 0.6;                      // explicit opted-in assist
  const corners = a.corners();
  const meas = (frac, rf) => {
    a.setPhysics({ roadFollow: rf });
    a.jump(frac, 24, 0);
    a.setInput({ steer: 0, throttle: false });
    a.step(1 / 60, 3);
    const b = a.probe();
    a.step(1 / 60, 40);
    const p = a.probe();
    a.clearInput();
    return { k: b.k, dx: p.x - b.x };
  };
  const out = [];
  for (const frac of corners.slice(0, 12)) {
    const off = meas(frac, 0);            // pure world-space: no auto-steer
    if (Math.abs(off.k) < 0.012) continue;
    const on = meas(frac, def);           // opted in: road-follow tracks
    out.push({ k: off.k, dxOff: off.dx, dxOn: on.dx });
  }
  a.setPhysics({ roadFollow: 0 });   // restore the shipped default
  gt(out.length, 0);
  for (const { k, dxOff, dxOn } of out) {
    assert.equal(Math.sign(dxOff), Math.sign(k), `k=${k} dxOff=${dxOff}`);
    lt(Math.abs(dxOn), Math.abs(dxOff));
  }
});

test("AI stays on track and progresses after the racing-line flip", async () => {
  await startRace();
  const a = g.apex;
  const at0 = new Map(a.cars().map((c) => [c.id, c.prog]));
  a.setInput({ steer: 0, throttle: true });
  for (let i = 0; i < 600; i++) a.step(1 / 60, 1);  // ~10 s
  a.clearInput();
  const cars = a.cars();
  const ai = cars.filter((c) => !c.p);   // the player is hand-driven here
  const offTrack = ai.filter((c) => Math.abs(c.x) > 18).length;
  const minGain = Math.min(...ai.map((c) => c.prog - at0.get(c.id)));
  const minSpeed = Math.min(...ai.map((c) => c.speed));
  assert.equal(offTrack, 0);
  gt(minGain, 100, "an AI car barely left its grid slot");
  gt(minSpeed, 2, "an AI car is stationary 10 s after the green light");
});

test("a shorter wheelbase turns in more", async () => {
  // The physics half of what was the RESPONSE-slider test, set through the hook
  // the slider ultimately writes (G.WHEELBASE, apex.js setPhysics). The wiring
  // half stays in the browser spec, where the DOM is.
  await startRace();
  const a = g.apex;
  const turnAt = (wheelbase) => {
    a.setPhysics({ wheelbase });
    a.jump(0.0, 40, 0);
    a.setInput({ steer: 1, throttle: false });
    const a0 = a.probe().angle;
    for (let i = 0; i < 10; i++) a.step(1 / 60, 1);
    const a1 = a.probe().angle;
    a.clearInput();
    return Math.abs(a1 - a0);
  };
  const lazy = turnAt(4.4);    // slider 2, long wheelbase
  const snappy = turnAt(2.6);  // slider 9, short wheelbase
  gt(snappy, lazy * 1.15, `snappy=${snappy} lazy=${lazy}`);
  // Same boot, not a seventh test(): this file's test count is the twin of
  // world-physics.spec.js. Call ceilings for one full-grid tick
  // (docs/notes/SIM-TICK-PROFILE-2026-10-29.md). Counts, not wall clock.
  await startRace();
  g.apex.headless(true);
  g.apex.setInput({ steer: 0.02, throttle: true });
  const bag = Object.create(null), saved = [];
  const hook = (obj, name) => {
    const fn = obj[name];
    bag[name] = 0;
    obj[name] = function () { bag[name]++; return fn.apply(this, arguments); };
    saved.push([obj, name, fn]);
  };
  const S = g.sandbox;
  hook(S.Tracks, "curvature"); hook(S.Tracks, "sample"); hook(S.Tracks, "wallAt"); hook(S.Tracks, "bankAngle");
  hook(S.AiDrive, "beginLook"); hook(S.AiDrive, "lookWindow"); hook(S.AiDrive, "brakeDecision");
  hook(S.Collide, "scanTraffic"); hook(S.Collide, "fillArcBuckets");
  try {
    for (let i = 0; i < 60; i++) g.apex.step(1 / 60, 1);
    for (const k of Object.keys(bag)) bag[k] = 0;
    const N = 40;
    for (let i = 0; i < N; i++) g.apex.step(1 / 60, 1);
    const per = (k) => bag[k] / N;
    const line = Object.keys(bag).map((k) => k + "=" + per(k)).join(" ");
    assert.equal(g.apex.cars().length, 22, line);
    assert.equal(per("lookWindow"), 21, line);
    assert.equal(per("beginLook"), 0, line);
    assert.equal(per("brakeDecision"), 21, line);
    assert.equal(per("scanTraffic"), 21, line);
    assert.equal(per("fillArcBuckets"), 1, line);
    assert.ok(per("curvature") >= 40 && per("curvature") <= 140, line);
    assert.ok(per("sample") >= 40 && per("sample") <= 60, line);
    assert.ok(per("wallAt") >= 40 && per("wallAt") <= 110, line);
    assert.ok(per("bankAngle") <= 80, line);
  } finally {
    for (const [obj, name, fn] of saved) obj[name] = fn;
    g.apex.clearInput();
    fresh();
  }
});
