// @ts-check
// Hot-path contract for the leftover PERF-FINDINGS allocation:
// updateCar used to pass a fresh object literal to each of the eight
// AiDrive decision helpers every physics step (~8 × 20 cars × 60 Hz).
// Those call sites now fill reused scratches. This spec wraps the helpers
// and asserts the ctx object identity is stable across steps — the same
// proof pairContact/_ct already has as a source comment.
//
// AiDrive is a script-level `const` (not window.AiDrive). A later classic
// <script> can still bind it; page.evaluate cannot. The wrap is injected
// that way so we do not grow game.js with a test-only hook.
import { test, expect } from "../helpers/fixtures.js";

test("AiDrive ctx scratches stay reused across physics steps", async ({ loadTrack, page }) => {
  // DECLARE THE BUDGET, and declare it honestly. loadTrack boots a full race
  // (22 cars, a built circuit) before the 180 steps run: 33 s on an idle dev box
  // (llvmpipe), 126-132 s on the same box under load, 132-177 s on a CI runner
  // (Pages #2048, both attempts). The old 120_000 sat UNDER the change-aware
  // gate's 180 s per-test rate, so tools/ci/select-specs.mjs kept selecting this
  // spec into a gate where its own budget killed it: the deploy failed twice at
  // "Test timeout of 120000ms exceeded". Above the gate it is excluded by name
  // and runs in the `driving` group, which is where a race-fixture spec belongs.
  test.setTimeout(300_000);
  // ...and SPEND less of it: headless BEFORE the build, via the fixture. The
  // render loop was already off for the 180 steps below, but the build wait
  // and the countdown ran under a full-scale SwiftShader race, which is where
  // the 126-177 s above went. Measured alone on this box: 86 s -> 23 s.
  await loadTrack("monza", "day", "dry", { headless: true });
  await page.addScriptTag({
    content: "window.__AiDrive = AiDrive;",
  });

  const r = await page.evaluate(() => {
    const A = window.__AiDrive;
    if (!A) return { ok: false, reason: "AiDrive not bindable from classic script" };
    const names = [
      "wantBoost", "otShouldFire", "brakeDecision", "wantX",
      "adaptLane", "otPull", "defendPull", "isBoxed",
    ];
    const first = Object.create(null);
    const mismatch = Object.create(null);
    const calls = Object.create(null);
    const orig = Object.create(null);
    const wrapped = Object.create(null);
    for (const n of names) {
      orig[n] = A[n];
      A[n] = wrapped[n] = function () {
        const ctx = n === "otShouldFire" ? arguments[2]
          : n === "adaptLane" ? arguments[1]
          : arguments[0];
        calls[n] = (calls[n] || 0) + 1;
        if (ctx && typeof ctx === "object") {
          if (!first[n]) first[n] = ctx;
          else if (first[n] !== ctx) mismatch[n] = true;
        }
        return orig[n].apply(this, arguments);
      };
    }
    // SAME-RUN REFERENCE: 180 UNWRAPPED steps first, timed on this machine,
    // this load, this build. The wrapped block is then judged as a RATIO of
    // it rather than against a wall-clock literal — the old `< 15_000 ms`
    // measured SwiftShader and the runner's load as much as the code, and a
    // literal that must survive a loaded CI box is too loose to catch a real
    // per-step regression on an idle one.
    for (const n of names) A[n] = orig[n];
    const r0 = performance.now();
    for (let i = 0; i < 180; i++) window.__apex.step(1 / 60, 1);
    const refMs = performance.now() - r0;
    for (const n of names) A[n] = wrapped[n];
    const t0 = performance.now();
    for (let i = 0; i < 180; i++) window.__apex.step(1 / 60, 1);
    const ms = performance.now() - t0;
    for (const n of names) A[n] = orig[n];

    let nCars = 0, finite = true;
    for (let i = 0; i < 24; i++) {
      const c = window.__apex.carAt(i);
      if (!c) break;
      nCars++;
      if (![c.s, c.x, c.speed].every((v) => typeof v === "number" && Number.isFinite(v))) {
        finite = false;
      }
    }
    const always = ["isBoxed", "brakeDecision", "adaptLane"];
    const reused = always.filter((n) => (calls[n] || 0) >= 2 && !mismatch[n]);
    return {
      ok: true, calls, mismatch, ms, refMs, nCars, finite, reused,
      alwaysFired: always.every((n) => (calls[n] || 0) >= 2),
    };
  });

  console.log("[physics-hotpath] result:", JSON.stringify(r));
  console.log("[physics-hotpath] 180-step wall time:", r.ms?.toFixed(1), "ms  (unwrapped reference:", r.refMs?.toFixed(1), "ms)");
  console.log("[physics-hotpath] nCars:", r.nCars, "  allFinite:", r.finite);
  console.log("[physics-hotpath] calls:", JSON.stringify(r.calls));
  console.log("[physics-hotpath] mismatch:", JSON.stringify(r.mismatch));
  console.log("[physics-hotpath] reused:", JSON.stringify(r.reused));

  expect(r.ok, r.reason || "wrap failed").toBe(true);
  expect(r.finite).toBe(true);
  expect(r.nCars).toBeGreaterThan(8);
  expect(r.alwaysFired).toBe(true);
  expect(r.reused).toEqual(["isBoxed", "brakeDecision", "adaptLane"]);
  expect(r.mismatch).toEqual({});
  // 180 headless steps of the field — a hang is the failure, not SwiftShader ms.
  // Judged against the unwrapped 180 steps timed in the SAME evaluate: eight
  // wrapper frames per helper call is a small constant factor over the physics
  // itself, so 4x is generous headroom for the wrap and still an order of
  // magnitude under any real stall. The 250 ms term is timer noise, not a
  // machine budget: when the reference block is a few milliseconds a ratio
  // alone would fail on scheduling jitter.
  expect(r.refMs).toBeGreaterThan(0);
  expect(r.ms).toBeLessThan(4 * r.refMs + 250);
  // Situational helpers must not allocate if they fired more than once.
  for (const n of ["wantBoost", "otShouldFire", "wantX", "otPull", "defendPull"]) {
    if ((r.calls[n] || 0) >= 2) expect(r.mismatch[n], n).toBeUndefined();
  }
});

test("arc-bucket traffic scan matches full-field on a seeded 22-car pack", async ({ loadTrack, page }) => {
  test.setTimeout(300_000);
  await loadTrack("monza", "day", "dry", { headless: true });
  // Collide and PhysicsConsts are script-level `const`s: page.evaluate cannot read
  // them off window. Bind through a classic <script>.
  await page.addScriptTag({
    content: "window.__Collide = Collide; window.__PC = PhysicsConsts;",
  });
  // Drives the REAL Collide.scanTraffic (its _onTrafO callback over the arc
  // buckets) and compares it with a brute-force walk of every car in the field
  // (#13158 m1: the old test compared two in-test copies and never ran collide.js).
  const r = await page.evaluate(() => {
    const C = window.__Collide, P = window.__PC;
    if (!C || typeof C.scanTraffic !== "function" || typeof C.fillArcBuckets !== "function" || !P) {
      return { ok: false, reason: "Collide.scanTraffic/fillArcBuckets or PhysicsConsts missing" };
    }
    const L = 6200, BACK = 72, MIN_GAP = 2.8, W = 34, ROOM = 12, SPEED = 55;
    const REJ = Math.max(34.1, BACK + 0.1);
    const BW = P.BLOCKER_HALF_W, TW = P.TOW_HALF_W;
    function mulberry32(a) {
      return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
      };
    }
    const rnd = mulberry32(20261006);
    const ranked = [];
    // Every car runs the same speed, so no car past 34 m is a closing-speed blocker.
    for (let i = 0; i < 22; i++) {
      const prog = rnd() * L, x = (rnd() - 0.5) * 14;
      ranked.push({ id: i, prog, _snapProg: prog, x, _snapX: x, speed: SPEED, _snapSpeed: SPEED, finished: false, retired: false, passFailOf: null, passFailT: 0 });
    }
    function put(i, prog, x) { ranked[i].prog = ranked[i]._snapProg = prog; ranked[i].x = ranked[i]._snapX = x; }
    put(0, 2, 0); put(1, L - 3, 0.4); put(2, 2 + L, -1.1); put(3, 2 - 70, 0.15);
    ranked[4].finished = true;
    for (let i = 5; i < 22; i++) put(i, 400 + i * 200, (i % 3) - 1);
    // Car 5 has two in-lane cars ahead: 7 at +10 m (nearest) and 6 at +20 m.
    put(6, ranked[5].prog + 20, ranked[5].x - 0.5);
    put(7, ranked[5].prog + 10, ranked[5].x + 0.5);
    // The finisher sits in car 9's lane: it still blocks but gives no tow.
    put(4, ranked[9].prog + 15, ranked[9].x + 0.3);
    // Brute force: every other car, wrapped gap, the documented windows.
    function brute(c) {
      let roomL = ROOM + c.x, roomR = ROOM - c.x, nearbyN = 0, sep = 0;
      let blocker = null, bg = Infinity, towCar = null, tg = Infinity, chaser = null, cg = Infinity, alongO = null, aAdx = Infinity;
      for (const o of ranked) {
        if (o === c) continue;
        const d = ((o._snapProg - c.prog + L / 2) % L + L) % L - L / 2;
        if (d < -BACK || d > 34) continue;
        const dx = o._snapX - c.x, adp = Math.abs(d), adx = Math.abs(dx);
        if (adp < 5.5) {
          if (dx >= 0) roomR = Math.min(roomR, adx - 1); else roomL = Math.min(roomL, adx - 1);
          if (adx < aAdx) { alongO = o; aAdx = adx; }
        }
        if (adp < 6.5) {
          nearbyN++;
          if (MIN_GAP - adx > 0) sep += (dx <= 0 ? 1 : -1) * (MIN_GAP - adx) * (1 - adp / 6.5);
        }
        if (d > 0.5 && d < bg && adx < BW) { blocker = o; bg = d; }
        if (o.finished) continue;
        if (d > 0.5 && d < tg && adx < TW) { towCar = o; tg = d; }
        const chW = -d < 0.5 * Math.max(c.speed, 10) ? 5.5 : 3;
        if (d < -0.5 && -d < cg && adx < chW) { chaser = o; cg = -d; }
      }
      return { roomL: Math.max(0, roomL), roomR: Math.max(0, roomR), nearbyN, sep, blocker, towCar, chaser, alongO };
    }
    C.fillArcBuckets(ranked, L, W, function (c) { return c._snapProg; });
    const id = (o) => (o ? o.id : null);
    const mismatches = [], blockers = {};
    for (const c of ranked) {
      if (c.finished) continue;
      const s = C.scanTraffic(c, L, BACK, REJ, MIN_GAP, false, ROOM + c.x, ROOM - c.x);
      const real = { roomL: s.roomL, roomR: s.roomR, nearbyN: s.nearbyN, sep: s.sep, blocker: id(s.blocker), towCar: id(s.towCar), chaser: id(s.chaser), alongO: id(s.alongO) };
      const b = brute(c);
      const ref = { roomL: b.roomL, roomR: b.roomR, nearbyN: b.nearbyN, sep: b.sep, blocker: id(b.blocker), towCar: id(b.towCar), chaser: id(b.chaser), alongO: id(b.alongO) };
      for (const k of Object.keys(ref)) {
        const eq = typeof ref[k] === "number" && typeof real[k] === "number" ? Math.abs(ref[k] - real[k]) < 1e-9 : ref[k] === real[k];
        if (!eq) mismatches.push(c.id + "." + k + " real=" + real[k] + " ref=" + ref[k]);
      }
      if (ref.blocker != null) blockers[c.id] = ref.blocker;
    }
    const ego = C.scanTraffic(ranked[0], L, BACK, REJ, MIN_GAP, false, ROOM, ROOM);
    const wrap = { nearbyN: ego.nearbyN, chaser: id(ego.chaser) };
    const fin = C.scanTraffic(ranked[9], L, BACK, REJ, MIN_GAP, false, ROOM, ROOM);
    const finCase = { blocker: id(fin.blocker), towCar: id(fin.towCar) };
    return { ok: true, mismatches, nCars: ranked.length, blockers, wrap, finCase };
  });
  expect(r.ok, r.reason || "eval failed").toBe(true);
  expect(r.mismatches).toEqual([]);
  expect(r.nCars).toBe(22);
  // Non-vacuous: the nearest of two in-lane cars is the blocker, and the
  // brute force found blockers for several cars.
  expect(r.blockers[5]).toBe(7);
  expect(Object.keys(r.blockers).length).toBeGreaterThanOrEqual(3);
  // Lap wrap: car 0 at 2 m sees 1 (L-3) and 2 (L+2) alongside and 1 as chaser.
  expect(r.wrap.nearbyN).toBeGreaterThanOrEqual(2);
  expect(r.wrap.chaser).toBe(1);
  // A finisher still blocks but gives no tow.
  expect(r.finCase.blocker).toBe(4);
  expect(r.finCase.towCar).not.toBe(4);
});
