/* perf-governor.test.mjs — the adaptive-resolution governor must not chase a
 * number it cannot move, and must not throw away a step that is genuinely
 * working.
 *
 * WHY THIS EXISTS. The governor used to compare every frame's EMA against a
 * hardcoded 19 ms, which silently assumed "frame interval" is a proxy for
 * "frame cost" — true only while the display is what you are competing
 * with. Under an externally imposed cap (iOS Low Power Mode throttles
 * requestAnimationFrame to 30 fps; so does a 30 Hz panel, or a browser
 * background throttle) every frame lands at ~33.3 ms no matter how cheap it
 * is to draw, and the old governor downscaled to the render-resolution floor
 * and shed every optional feature within ~27 s of race start — for nothing,
 * since the clock was capped externally and had nothing to do with render
 * cost. See docs/research/PLATFORM-INPUT-NOTES.md §9c for the full
 * derivation and the simulated timeline this fixes.
 *
 * Two fixes, tested here against the real tick() logic (not a re-implementation):
 *   A. `_floorMs` — the budget is DERIVED from the observed floor of frame
 *      intervals instead of hardcoded, so a capped device is judged against
 *      its own achievable rate, not against 60 fps it can never reach.
 *   B. `_pendingVerify` — every downscale/tier-shed step is provisional: if
 *      the NEXT evaluation shows no meaningful improvement, the step is
 *      reverted rather than repeated, which is what turned one bad guess
 *      into "runs to the bottom of the ladder and stays there".
 *
 * Run: node --test tests/unit/perf-governor.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { seedStoreGlobal } from "../helpers/seed-store.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
seedLogGlobal();
seedStoreGlobal();   // perf.js persists the sentinel through GameStore.store's raw lane
const SRC = fs.readFileSync(path.join(ROOT, "js/perf/governor.js"), "utf8");

test("software raster query uses a renderer's fast path and retains the legacy flags", () => {
  const context = vm.createContext({
    Log: { info() {} },
    GameStore: { store: { raw: () => null } },
  });
  const governor = vm.runInContext(SRC + ";PerfGov", context, { filename: absSrc("js/perf/governor.js") });
  let diagnostics = 0;
  const renderer = {
    soft: true,
    isSoftwareRaster() { return this.soft; },
    backendState() { diagnostics++; return { softwareGL: true }; },
  };
  governor.init(renderer);
  diagnostics = 0;
  assert.equal(governor.softwareRaster(), true);
  renderer.soft = false;
  assert.equal(governor.softwareRaster(), false);
  assert.equal(diagnostics, 0, "the render hot path does not collect diagnostics");
  for (const flags of [{ softwareGL: true }, { softAdapter: true }, {}]) {
    governor.init({ backendState: () => flags });
    assert.equal(governor.softwareRaster(), !!(flags.softwareGL || flags.softAdapter));
  }
});

// #9200 row 10 pin: the software-raster answer callers read is a boolean that never throws, before any renderer
// is attached (_gfx absent), from the softAdapter flag, a throwing backend, or a non-boolean fast path.
test("software raster stubs: _gfx absent, softAdapter, throwing and truthy renderers (#9200)", () => {
  const context = vm.createContext({ Log: { info() {} }, GameStore: { store: { raw: () => null } } });
  const governor = vm.runInContext(SRC + ";PerfGov", context, { filename: absSrc("js/perf/governor.js") });
  assert.equal(governor.softwareRaster(), false, "_gfx absent");
  const cases = [
    [{ backendState: () => ({ softAdapter: true }) }, true],
    [{ backendState: () => ({ softwareGL: false, softAdapter: false }) }, false],
    [{ backendState: () => null }, false],
    [{ backendState() { throw new Error("lost"); } }, false],
    [{ isSoftwareRaster() { throw new Error("lost"); } }, false],
    [{ isSoftwareRaster: () => 1 }, true],
    [{ isSoftwareRaster: () => undefined, backendState: () => ({ softwareGL: true }) }, false],
    [{}, false],
  ];
  for (const [gfx, want] of cases) {
    governor.init(gfx);
    assert.strictEqual(governor.softwareRaster(), want, JSON.stringify(Object.keys(gfx)));
  }
});

test("software GL UI readback deferral preserves the Document receiver", async (t) => {
  function readbackDeferred(visible, softwareGL = true) {
    const document = {
      getElementById(id) {
        assert.equal(this, document, "native Document methods require their receiver");
        return { hidden: id !== visible };
      },
    };
    const context = vm.createContext({
      document,
      Log: { info() {} },
      GameStore: { store: { raw: () => null } },
    });
    const governor = vm.runInContext(SRC + ";PerfGov", context, { filename: absSrc("js/perf/governor.js") });
    governor.init({ backendState: () => ({ softwareGL }) });
    return governor.softwareGlUiReadbackDefer();
  }
  for (const cover of ["loading", "carsetup", "race-settings"]) {
    await t.test(cover + " defers readback on software GL", () => {
      assert.equal(readbackDeferred(cover), true);
    });
    await t.test(cover + " does not defer readback on hardware GL", () => {
      assert.equal(readbackDeferred(cover, false), false);
    });
  }
  await t.test("hidden covers do not defer readback", () => {
    assert.equal(readbackDeferred(null), false);
  });
});

test("software GL readback defer covers MenuTeardown quit (not garage mask leak)", () => {
  function defer(softwareGL, quitHold) {
    const document = {
      getElementById() {
        assert.equal(this, document, "native Document methods require their receiver");
        return { hidden: true };
      },
    };
    const context = vm.createContext({
      document,
      Log: { info() {} },
      GameStore: { store: { raw: () => null } },
      MenuTeardown: { quitReadbackDefer: () => quitHold },
    });
    const governor = vm.runInContext(SRC + ";PerfGov", context, { filename: absSrc("js/perf/governor.js") });
    governor.init({ backendState: () => ({ softwareGL }) });
    return governor.softwareGlUiReadbackDefer();
  }
  assert.equal(defer(true, true), true, "quit readback defer on software GL");
  assert.equal(defer(true, false), false, "quit off with hidden sheets does not defer");
  assert.equal(defer(false, true), false, "hardware keeps the readback");
});

test("software GL readback defer covers countdown and race-entry handoff", () => {
  function defer(softwareGL, cover) {
    const document = {
      getElementById(id) {
        assert.equal(this, document, "native Document methods require their receiver");
        return { hidden: true };
      },
    };
    const context = vm.createContext({
      document,
      Log: { info() {} },
      GameStore: { store: { raw: () => null } },
      RaceEntryProfile: { readbackCover: () => cover, stallHandoffCover: () => true },
    });
    const governor = vm.runInContext(SRC + ";PerfGov", context, { filename: absSrc("js/perf/governor.js") });
    governor.init({ backendState: () => ({ softwareGL }) });
    return governor.softwareGlUiReadbackDefer();
  }
  assert.equal(defer(true, true), true, "readbackCover defers pack readback on software GL");
  assert.equal(defer(true, false), false, "a closed handoff with hidden sheets does not defer, whatever the watchdog cover says");
  assert.equal(defer(false, true), false, "hardware keeps the readback");
});

function raceScaleGov({ softwareGL = true, shed = false, webdriver = false, scale0 = 1 } = {}) {
  const sets = [];
  let scale = scale0;
  const gfx = {
    backendState: () => ({ softwareGL, softAdapter: false }),
    getRenderScale: () => scale,
    setRenderScale: (s) => { sets.push(s); scale = s; return true; },
  };
  const context = vm.createContext({
    Log: { info() {} },
    GameStore: { store: { raw: () => null } },
    localStorage: { getItem: (k) => (k === "apex26.swRaceShed" ? (shed ? "1" : null) : null) },
    navigator: { webdriver, userAgent: webdriver ? "" : "player" },
    PostCommon: {
      softwareRaceShed: (gl, nav, knob) => {
        if (!gl) return false;
        if (knob === "1") return true;
        if (knob === "0") return false;
        if (nav && nav.webdriver) return false;
        return true;
      },
    },
  });
  const governor = vm.runInContext(SRC + ";PerfGov", context, { filename: absSrc("js/perf/governor.js") });
  return { governor, gfx, sets, scale: () => scale };
}

test("software race scale is chosen once and webdriver does not resize", () => {
  const { governor, gfx, sets } = raceScaleGov({ webdriver: true, shed: false });
  assert.equal(governor.chooseSoftwareRaceScale(gfx), 1);
  assert.deepEqual(sets, []);
  assert.equal(governor.chooseSoftwareRaceScale(gfx), 1);
  assert.deepEqual(sets, [], "the second choice keeps the scale");
  governor.init(gfx);
  governor.softwareGaragePreviewBegin(gfx);
  governor.softwareGaragePreviewEnd(gfx);
  assert.deepEqual(sets, [], "garage preview must not resize after the race scale is chosen");
});

test("a live software race picks 0.5 once before the canvas is resized again", () => {
  const { governor, gfx, sets, scale } = raceScaleGov({ shed: true, webdriver: true });
  assert.equal(governor.chooseSoftwareRaceScale(gfx), 0.5);
  assert.deepEqual(sets, [0.5]);
  assert.equal(scale(), 0.5);
  assert.equal(governor.chooseSoftwareRaceScale(gfx), 0.5);
  assert.deepEqual(sets, [0.5], "one setRenderScale for the race");
  governor.init(gfx);
  governor.softwareGaragePreviewBegin(gfx);
  governor.softwareGaragePreviewEnd(gfx);
  assert.deepEqual(sets, [0.5]);
});

test("hardware does not choose a software race scale", () => {
  const { governor, gfx, sets } = raceScaleGov({ softwareGL: false, shed: true });
  assert.equal(governor.chooseSoftwareRaceScale(gfx), null);
  assert.deepEqual(sets, []);
  assert.equal(governor.chooseSoftwareRaceScale(gfx), null, "hardware never latches a race scale");
  assert.deepEqual(sets, [], "nor resizes on a second call");
});

// A fake renderer mirroring GLX.setRenderScale (js/render/glx/glx.js) EXACTLY,
// dead zone and all.
// It used to test `s === scale`, which is NOT the shipped contract: the real
// setRenderScale rejects any change smaller than 0.02. That gap hid two live
// defects for as long as this file has existed, because the governor's float
// step chain lands on 0.5000000000000001 going down and 0.9800000000000004
// coming back up — both inside the real dead zone, neither inside `s === scale`.
// With the exact contract in place these tests fail on the old code, which is
// how they should have caught it. Do not simplify this back.
const SCALE_EPS = 0.02;
function makeGov() {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC.replace("strikes: () =>", `
    testPending: () => _pendingVerify,
    testSetPending: (pending) => { _pendingVerify = pending; },
    strikes: () =>`) + ";PerfGov");
  let scale = 1;
  const gfx = {
    isMobile: true,
    getRenderScale: () => scale,
    setRenderScale: (s) => {
      s = Math.max(0.5, Math.min(1, s));
      if (Math.abs(s - scale) < SCALE_EPS) return false;   // GLX.setRenderScale, verbatim
      scale = s; return true;
    },
  };
  PerfGov.init(gfx);
  return { PerfGov, scale: () => scale, setScale: (v) => { scale = v; } };
}

function feed(PerfGov, dtFn, n) {
  for (let i = 0; i < n; i++) PerfGov.tick(dtFn(i));
}

test("a device capped at 30 fps (Low Power Mode) settles at full quality, not the floor", () => {
  // Every frame lands at exactly 33.3 ms no matter what the governor tries —
  // the signature of an EXTERNAL cap, as opposed to real GPU load. Old
  // behaviour: downscale to 0.5, shed all 4 feature tiers, stay there for the
  // session (see the simulated timeline in the research doc). Fixed
  // behaviour: the derived budget rises to meet the cap.
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, () => 33.3, 1200);
  assert.equal(scale(), 1, "resolution must not be pinned down by a capped clock");
  assert.equal(PerfGov.tier(), 0, "no feature should be shed for a cost that was never real");
  // The derived budget converged on the cap, which is the mechanism, not
  // just the outcome — worth pinning directly.
  assert.ok(Math.abs(PerfGov.floorMs() - 33.3) < 0.5, `floorMs should converge near 33.3, got ${PerfGov.floorMs()}`);
});

test("ticks() counts every tick() — __apex.info().liveTicks, the live race frames", () => {
  const { PerfGov } = makeGov();
  assert.equal(PerfGov.ticks(), 0);
  feed(PerfGov, () => 16, 5);
  PerfGov.tick(0);   // a zero-length interval still was a live frame
  assert.equal(PerfGov.ticks(), 6);
});

test("a healthy 60 Hz device never enters the degrade branches", () => {
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, (i) => 15 + (i % 3), 1200);   // small jitter around vsync, never a real miss
  assert.equal(scale(), 1);
  assert.equal(PerfGov.tier(), 0);
});

test("genuine GPU-bound slowness (scale actually helps) settles at a lower scale and stays there", () => {
  // dt is COUPLED to render scale here — cutting resolution really does cut
  // frame time, the opposite of the capped-clock case above. A light frame
  // every 20th tick (scene-complexity variance) is what distinguishes real
  // overload from a hard cap: a cap shows that same dt on EVERY frame, an
  // overloaded-but-real device still has cheap moments.
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 30 * scale()), 1200);
  assert.ok(scale() < 1, "a genuinely GPU-bound device must still be able to downscale");
  assert.equal(PerfGov.tier(), 0, "resolution alone accounts for the whole deficit here");
});

test("a reverted downscale does not repeat forever (the causal check actually halts)", () => {
  // Same inputs as the capped-30fps case, sampled at the FIRST decision point
  // instead of after 1200 ticks: at least one downscale attempt is expected
  // (the derived budget has not caught up yet at frame ~45) and it must be
  // reverted rather than compounding into a second cut before the budget
  // catches up.
  const { PerfGov, scale } = makeGov();
  let minScale = 1;
  for (let i = 0; i < 200; i++) {
    PerfGov.tick(33.3);
    minScale = Math.min(minScale, scale());
  }
  assert.ok(minScale < 1, "the derived budget has not converged yet at frame 200 — a first attempt is expected");
  assert.equal(scale(), 1, "but it must have been reverted well before frame 200, not left down");
});

// Resolution is pinned at the floor (setRenderScale always reports "no
// change") so every degrade decision falls straight through to the
// feature-shedding branch — isolating tier verification from scale
// verification, which the tests above already cover.
function makeGovAtFloor() {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  // 0.5000000000000001, NOT 0.5 — the value the real down-chain actually reaches
  // (1 -0.1-> ... -> 0.5000000000000001). Pinning an exact 0.5 here made the
  // "scale floor" case unreachable in the very test written to cover it.
  const gfx = { isMobile: true, getRenderScale: () => 0.5000000000000001, setRenderScale: () => false };
  PerfGov.init(gfx);
  return PerfGov;
}

test("feature tiers are shed only when they actually help, same as resolution", () => {
  const helped = makeGovAtFloor();
  feed(helped, (i) => (i % 20 === 0 ? 12 : 30 - helped.tier() * 4), 2000);
  assert.equal(helped.tier(), 4, "each tier genuinely cut cost here, so shedding should run to the floor");

  const useless = makeGovAtFloor();
  feed(useless, () => 33.3, 2000);   // capped clock — no tier can touch an externally fixed frame time
  assert.equal(useless.tier(), 0, "shedding features cannot fix a capped clock either");
});

test("floorMs is exposed for live inspection (__apex.renderScale())", () => {
  const { PerfGov } = makeGov();
  assert.equal(typeof PerfGov.floorMs, "function");
  assert.equal(PerfGov.floorMs(), 16.7, "starts at the same 60 fps default fpsEMA does");
});

test("inactive early features do not prevent a later post reduction from helping", () => {
  for (const helpfulTier of [2, 3, 4]) {
    const gov = makeGovAtFloor();
    gov.setAutoRes(false);
    // No artificial fast frames to keep the floor gate open. Env/SSR/shadows
    // may already be off; only the named later rung changes this workload.
    feed(gov, (i) => (gov.autoTier() >= helpfulTier ? 18 : 26) + [0, 1, -1, 0][i % 4], 600);
    assert.equal(gov.autoTier(), helpfulTier);
    assert.equal(gov.autoShed(), helpfulTier);
    assert.equal(gov.tierFutile(), false);
    // #7885 member 1: the race's first shed is taken on ONE evaluation, so it is not verified yet.
    assert.equal(gov.phoneSlowLatch(), false, "a one-evaluation shed does not latch");
    // Headroom used to restore one rung; on phones the slow latch keeps the
    // verified shed (BrowserStack 2026-10-22: restore to autoTier 0 re-lit the
    // GPU-bound look-post stack). Since #7501 the race gets ONE probe through
    // the latch; on this workload the restored rung costs its frames again,
    // so the probe is refused and the shed holds.
    feed(gov, () => (gov.autoTier() >= helpfulTier ? 16.7 : 26), 1800);
    assert.equal(gov.autoTier(), helpfulTier, "phone slow latch blocks feature restore");
    assert.equal(gov.autoShed(), helpfulTier, "measured cuts stay while latched");
    assert.equal(gov.phoneSlowLatch(), true, "the refused probe latches the phone");
  }
});

test("an exhausted feature probe rolls back the entire trial on a capped clock", () => {
  const gov = makeGovAtFloor();
  gov.setAutoRes(false);
  const seen = new Set();
  feed(gov, () => { seen.add(gov.autoTier()); return 1000 / 30; }, 600);
  assert.deepEqual([...seen], [0, 1, 2, 3, 4]);
  assert.equal(gov.autoTier(), 0);
  assert.equal(gov.autoShed(), 0);
});

test("a futility verdict from the previous race does not carry into the next (sentinelArm)", () => {
  // A dry race on a capped clock latches _tierFutile; the next race may be WET, where tier 2 now
  // keeps the wet-road SSR march (game.js _ssrTier), so a carried latch would block that shed.
  // Only the 30 Hz BUDGET is kept (#15211, Bryce's pick A, §gov-44): a race slower than it still sheds.
  const gov = makeGovAtFloor();
  gov.setAutoRes(false);
  feed(gov, () => 1000 / 30, 600);
  assert.equal(gov.tierFutile(), true, "precondition: the capped clock latched the ladder");
  gov.sentinelArm(true);
  assert.equal(gov.tierFutile(), false, "race start clears the tier verdict");
  assert.equal(gov.scaleFutile(), false, "race start clears the scale verdict");
  feed(gov, () => (gov.autoTier() >= 2 ? 34 : 50), 600);
  assert.ok(gov.autoTier() >= 2, "a wet race slower than 30 fps still sheds");
  gov.sentinelArm(false);
});

// #15211: the per-race probe runs once per session on a display held at 30 Hz (§gov-44).
const CAP = 1000 / 30;
function race(g, dtFn, n = 1500) {
  const gov = g.PerfGov || g, tiers = new Set(), scales = new Set();
  gov.sentinelArm(true);
  for (let i = 0; i < n; i++) { gov.tick(dtFn(i)); tiers.add(gov.autoTier()); if (g.scale) scales.add(g.scale()); }
  gov.sentinelArm(false);
  return { tiers: [...tiers], scales: [...scales] };
}

test("30 Hz display: the probe runs in race 1 and race 2 changes no tier or scale (#15211)", () => {
  const jitter = (i) => CAP + [0, 0.7, -0.7, 0][i % 4];
  for (const dt of [() => 33.3, jitter]) {
    const auto = makeGov();
    assert.ok(race(auto, dt).scales.length > 1, "race 1 probes the resolution");
    for (let n = 2; n < 4; n++) assert.deepEqual(race(auto, dt), { tiers: [0], scales: [1] }, "race " + n);
    for (const user of [0, 2]) {
      const pinned = makeGovAtFloor();
      pinned.setAutoRes(false); pinned.setUserTier(user);
      assert.equal(Math.max(...race(pinned, dt).tiers), 4, "race 1 probes the features");
      assert.equal(race(pinned, dt).tiers.length, 1, "race 2 holds, user tier " + user);
    }
  }
});

test("a rise above 30 Hz re-arms the probe, in that race and the next (#15211)", () => {
  const g = makeGov();
  race(g, () => CAP);
  race(g, () => 16.7, 200);   // Low Power Mode off
  assert.ok(race(g, () => CAP).scales.length > 1, "the next capped race probes again");
  // Off, but the device only manages 25 ms: judged against 60 fps at once, not against 30.
  const slow = makeGovAtFloor();
  slow.setAutoRes(false);
  race(slow, () => CAP);
  assert.ok(race(slow, () => 25 - slow.autoTier()).tiers.length > 1, "a slow race after the cap sheds");
});

test("after the 30 Hz verdict a slower race sheds as deep as a first race (#15211)", () => {
  for (const ms of [36, 38, 45, 50]) {
    const depth = (capped, auto) => {
      const g = auto ? makeGov() : { PerfGov: makeGovAtFloor() };
      if (!auto) g.PerfGov.setAutoRes(false);
      if (capped) race(g, () => CAP);
      const r = race(g, () => ms - 2 * g.PerfGov.autoTier() - 10 * (1 - (g.scale ? g.scale() : 1)));
      return [Math.max(...r.tiers), +Math.min(...r.scales, 1).toFixed(2)];
    };
    for (const auto of [false, true]) {
      const [tier, scale] = depth(true, auto), [tier0, scale0] = depth(false, auto);
      assert.ok((tier0 > 0 || scale0 < 1) && tier >= tier0 && scale <= scale0, `${ms} ms auto ${auto}: tier ${tier} vs ${tier0}, scale ${scale} vs ${scale0}`);
    }
  }
});

test("Low Power Mode off in the menus re-arms the probe though the race still presents at 33.3 ms (#15211)", () => {
  const RR = fs.readFileSync(path.join(ROOT, "js/perf/render-rate.js"), "utf8");
  const vsync = (cost) => Math.ceil(cost / (1000 / 60) - 1e-9) * (1000 / 60);
  try {
    for (const cost of [18, 20, 24]) {
      for (const before of [0, 600]) {   // capped menu frames before race 1
        globalThis.localStorage = { getItem: () => null };
        const rr = globalThis.RenderRate = eval(RR + ";RenderRate");
        rr.init({ isMobile: true });
        const menu = (ms, n) => { for (let i = 0; i < n; i++) { rr.observe(ms); rr.gate(ms / 1000, ms, false, false); } };
        const g = makeGov();
        menu(1000 / 60, 60);
        menu(CAP, before);
        race(g, () => CAP);
        assert.deepEqual(race(g, () => CAP).scales, [1], "a restart with no menu frame keeps the verdict");
        menu(CAP, 300);
        assert.deepEqual(race(g, () => CAP).scales, [1], "capped menus keep the verdict");
        menu(1000 / 60, 120);
        let last = 0;
        race(g, () => (last = vsync(cost * (0.2 + 0.8 * g.scale() ** 2))));
        assert.ok(last < 17, `${cost} ms after the cap reaches 60 fps, got ${last}`);
      }
    }
  } finally { delete globalThis.RenderRate; }
});

test("Low Power Mode switched on mid-race costs one probe, not two (#15211)", () => {
  const g = makeGov();
  g.PerfGov.sentinelArm(true);
  let moves = 0, was = g.scale();
  for (let i = 0; i < 2500; i++) {
    g.PerfGov.tick(i < 200 ? 16.7 : CAP);
    if (g.scale() !== was) { moves++; was = g.scale(); }
  }
  assert.equal(moves, 3, "small cut, big cut, revert");
});

test("a few fast frames do not drop the 30 Hz verdict (#15211)", () => {
  const g = makeGov();
  race(g, () => CAP);
  assert.deepEqual(race(g, (i) => (i % 300 < 2 ? 16.7 : CAP)).scales, [1]);
  assert.deepEqual(race(g, () => CAP).scales, [1]);
});

test("a changed graphics setting forgets the 30 Hz verdict; an undone one keeps it (#15211)", () => {
  const probes = (change) => {
    const gov = makeGovAtFloor();
    gov.setAutoRes(false);
    race(gov, () => CAP);
    change(gov);
    return race(gov, () => CAP).tiers.length > 1;
  };
  assert.equal(probes(() => {}), false);
  assert.equal(probes((g) => g.setUserTier(2)), true, "GRAPHICS");
  assert.equal(probes((g) => g.setAutoRes(true)), true, "RESOLUTION");
  assert.equal(probes((g) => g.setDprBoostWant(3)), true, "RESOLUTION MAX");
  assert.equal(probes((g) => { g.setAutoRes(true); g.setAutoRes(false); }), false, "a photo-mode round trip");
});

test("a 30 fps race with cheap moments is load, not a 30 Hz display (#15211)", () => {
  const g = makeGov();
  const load = (i) => (i % 20 === 0 ? 12 : CAP);
  race(g, load);
  assert.ok(race(g, load).scales.length > 1, "race 2 still probes");
});

test("a genuinely slow device still sheds in every race (#15211)", () => {
  // Each race starts from the full stack: a GRAPHICS round trip clears the earlier sheds.
  const gov = makeGovAtFloor();
  gov.setAutoRes(false);
  race(gov, () => CAP);   // a capped race first: its verdict must not mute the load
  for (let n = 1; n < 4; n++) {
    gov.setUserTier(1); gov.setUserTier(0);
    assert.equal(gov.autoTier(), 0, "race " + n + " starts unshed");
    const { tiers } = race(gov, (i) => (i % 20 === 0 ? 12 : 33.3 - gov.autoTier() * 4));
    assert.equal(Math.max(...tiers), 4, "race " + n + " sheds, got " + tiers);
  }
});

test("the two futility latches are inspectable, and start clear", () => {
  // They can each park a lever for the rest of the session, and until
  // 2026-09-10 neither had an accessor — so answering "why did this device shed
  // nothing?" from a live diagnostic payload meant re-deriving governor state
  // from source by hand. __apex.renderScale() carries them now.
  const { PerfGov } = makeGov();
  assert.equal(typeof PerfGov.scaleFutile, "function");
  assert.equal(typeof PerfGov.tierFutile, "function");
  assert.equal(PerfGov.scaleFutile(), false);
  assert.equal(PerfGov.tierFutile(), false);
});

test("a sustained-slow device now sheds past the first rung (§2au discriminator)", () => {
  // docs/notes/PERF-FINDINGS.md §2au, from a live iPhone capture: Suzuka,
  // 32.2 fps, scale already at the 0.5 mobile floor, tier 0 — nothing optional
  // shed on a device missing half its frames.
  //
  // THIS TEST WAS DELIBERATELY REWRITTEN (2026-10-21, the §2au fix;
  // docs/notes/PERF-IPHONE-AUDIT-2026-10-21.md §3). It used to pin the defect
  // itself — "a sustained-slow device still stops after a successful first
  // rung", peak autoShed <= 1 — under a header that said IT PINS THE
  // BEHAVIOUR, IT DOES NOT BLESS IT, and named the discriminator to build:
  // an external cap is indifferent to render scale and a fill-bound frame is
  // not, which is exactly what _pendingVerify measures on every scale step.
  //
  // That discriminator is now implemented in js/perf/governor.js: a verified
  // step (a down-step the EMA felt, or an up-step it refused) latches
  // _computeBound, the derived floor rewinds to the race's observed minimum
  // and may then only creep at FLOOR_UP_A_BOUND, and a latched step must
  // clear the held threshold by DEGRADE_OVER twice — so the ladder keeps
  // shedding on a compute-bound device while a capped clock, which never
  // produces the evidence, is governed exactly as before (the Low Power Mode
  // pin at the top of this file). A frame below the race's best cadence (a
  // cheap moment) taints the episode and the latch cannot engage.
  //
  // What this pins now, over the same swept model as the old test: the SCALE
  // ladder completes (the pre-fix governor parked this device at scale 0.9,
  // EMA 100.6 ms — 10 fps — for the whole run: peak autoShed was 0, so the
  // old <= 1 assertion passed vacuously), the EMA reaches the captured
  // cadence, computeBound() is observed, and at least one tier rung is shed
  // at every rung worth — two at the small gains, where more rungs are
  // needed. Rungs 3-4 at the large gains land past this window's 4000 frames
  // (each tier step's verify + confirmation spans hundreds of 31 ms frames);
  // what is pinned is that the ladder is OPEN, not that it finishes here.
  const AT_HALF = 1000 / 32.2;   // 31.06 ms, the captured frame time
  for (const gain of [0.04, 0.08, 0.15, 0.25]) {
    const { PerfGov, scale } = makeGov();
    // Start where the phone starts — the 0.5 mobile scale — through the same
    // fake renderer, so the 0.02 dead zone and the 0.5 clamp both still apply.
    PerfGov.setUserTier(0);
    let peak = 0, minScale = 1, minEMA = Infinity, boundSeen = false;
    for (let i = 0; i < 4000; i++) {
      const cost = AT_HALF * Math.pow(scale() / 0.5, 2) * Math.pow(1 - gain, PerfGov.autoShed());
      PerfGov.tick(cost);
      peak = Math.max(peak, PerfGov.autoShed());
      minScale = Math.min(minScale, scale());
      minEMA = Math.min(minEMA, PerfGov.fpsEMA());
      boundSeen = boundSeen || PerfGov.computeBound();
    }
    assert.ok(boundSeen,
      `a rung worth ${(gain * 100).toFixed(0)}%: the scale-response evidence must latch computeBound`);
    assert.ok(minScale <= 0.5000000000000001,
      `a rung worth ${(gain * 100).toFixed(0)}%: the scale ladder must complete to the floor (pre-fix it parked at 0.9), got ${minScale}`);
    assert.ok(minEMA <= AT_HALF + 1,
      `a rung worth ${(gain * 100).toFixed(0)}%: the EMA must reach the captured cadence (pre-fix it sat at 100.6 ms), got ${minEMA}`);
    assert.ok(peak >= 1,
      `a rung worth ${(gain * 100).toFixed(0)}%: at least one tier rung must now be shed, got ${peak}`);
    if (gain <= 0.08) assert.ok(peak >= 2,
      `a rung worth ${(gain * 100).toFixed(0)}%: small rungs must buy a second ladder step, got ${peak}`);
  }
});

test("the adapted floor is what closes the ladder, not a latched-off lever", () => {
  // The distinction that the first diagnosis of §2au got wrong. _tierFutile does
  // latch on a shed that buys nothing, but it is CLEARED again by the restore
  // branch — so a latch is never the durable reason a device stops shedding.
  // The durable reason is floorMs having become the device's own frame time,
  // which makes degradeAt unreachable.
  const { PerfGov } = makeGov();
  const dt = 1000 / 32.2;
  // 1200, not 400: the floor holds still until the scale AND the tiers were refused (#15652).
  for (let i = 0; i < 1200; i++) PerfGov.tick(dt);
  assert.ok(Math.abs(PerfGov.floorMs() - dt) < 1,
    `floorMs should converge on the observed cost, got ${PerfGov.floorMs()}`);
  // floor + DEGRADE_OVER is now above the EMA, which is the whole finding.
  assert.ok(PerfGov.fpsEMA() < PerfGov.floorMs() + 2.3,
    "the EMA sits inside the degrade threshold, so the ladder can never step again");
});

// ── the restore path, which had no test and therefore had no floor under it ──

test("RESTORE IS REACHABLE AT ALL: the predicate is satisfiable for some input", () => {
  // This is the test whose absence let a dead branch ship. The old condition was
  // `_frameEMA < _floorMs - RESTORE_UNDER` with RESTORE_UNDER = 4.2, i.e. the
  // EMA had to get 4.2 ms BELOW the floor. But `_floorMs` chases dt down at
  // alpha 0.3 and up at 0.02 while `_frameEMA` moves at 0.1 both ways, so from
  // their shared 16.7 ms start `_floorMs <= _frameEMA` is an invariant — and the
  // branch could never be entered, on any device, for any frame sequence.
  // Simulated over 60 million frames before the fix: zero firings, closest
  // approach exactly 4.2000 ms.
  //
  // Asserted as a PROPERTY of the constants rather than by replaying frames, so
  // it keeps holding if the smoothing rates are retuned: restore must trigger
  // at or above the floor, because below it is unreachable by construction.
  const src = SRC;
  const degradeOver = Number(/DEGRADE_OVER\s*=\s*([\d.]+)/.exec(src)[1]);
  const restoreWithin = Number(/RESTORE_WITHIN\s*=\s*([\d.]+)/.exec(src)[1]);
  assert.ok(/const degradeAt = budgetMs \+ DEGRADE_OVER, restoreAt = budgetMs \+ RESTORE_WITHIN;/.test(src),
    "restore must be measured UPWARD from the floor — downward is unreachable");
  assert.ok(restoreWithin > 0, `RESTORE_WITHIN must be above the floor, got ${restoreWithin}`);
  assert.ok(restoreWithin < degradeOver,
    `restore (${restoreWithin}) must be tighter than degrade (${degradeOver}) or the two branches overlap and it will hunt`);
});

test("a device that degraded RECOVERS once the frames come good again", () => {
  // The behavioural half. A heavy stint drives the scale down; then perfect
  // 60 Hz frames must bring it back. Before the fix this ended at 0.9 forever:
  // one bad minute — a heavy circuit start, a rain squall, a thermal dip — cost
  // the player sharpness for the whole session, and the crash sentinel's
  // pre-drop could never climb back either.
  // dt is COUPLED to scale, exactly as in the GPU-bound test above — a cut has
  // to genuinely buy frame time or the causal check correctly reverts it and
  // there is nothing to restore FROM.
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 30 * scale()), 1200);
  const degraded = scale();
  assert.ok(degraded < 1, `the heavy stint must degrade something first, got ${degraded}`);

  // The load lifts: the device is now comfortably inside its budget at ANY
  // scale, so the coupling no longer bites and frames arrive at a clean 60 Hz.
  feed(PerfGov, () => 16.7, 9000);                  // 150 s of flawless frames
  assert.ok(scale() > degraded,
    `scale must climb back after sustained clean frames — degraded to ${degraded}, ended at ${scale()}`);
  assert.equal(scale(), 1, "sustained perfect frames should restore all the way to full resolution");
});

// #5227: a phone's RESOLUTION AUTO is capped at MED (js/ui/scale.js sets the ceiling and starts the scale
// on it). The resolution stage must work BELOW the ceiling exactly as it does below 1, and never above it.
test("a configured ceiling (phone AUTO = 0.75) lets the governor cut pixels and bounds the climb back", () => {
  const g = makeGov();
  assert.equal(g.PerfGov.setResCeil(2), 1, "an out-of-range ceiling falls back to none (1)");
  assert.equal(g.PerfGov.setResCeil(0.75), 0.75);
  g.setScale(0.75);                                               // scale.js lowers the scale onto the ceiling itself
  let peak = 0;
  const run = (dtFn, n) => { for (let i = 0; i < n; i++) { g.PerfGov.tick(dtFn(i)); peak = Math.max(peak, g.scale()); } };
  run((i) => (i % 20 === 0 ? 10 : 34 * g.scale()), 1500);        // GPU-bound at 0.75: 25.5 ms, over a 60 Hz refresh
  const degraded = g.scale();
  assert.ok(degraded < 0.75 - 1e-9, `the pixel lever must exist under the ceiling, scale stayed ${degraded}`);
  run(() => 16.7, 9000);                                          // the load lifts
  assert.equal(g.scale(), 0.75, "clean frames climb back to the ceiling, and stop there");
  assert.ok(peak <= 0.75 + 1e-9, `the scale never exceeded the ceiling (peak ${peak})`);
});

test("setResCeil refuses a value outside the resolution stage's range", () => {
  const { PerfGov } = makeGov();
  for (const bad of [0.2, 1.5, NaN, undefined, "x"]) assert.equal(PerfGov.setResCeil(bad), 1, String(bad));
  assert.equal(PerfGov.setResCeil(0.5), 0.5);
});

test("restore does NOT fire while frames are still missing", () => {
  // The other side of the same coin: a restore that triggers under load would
  // reintroduce the ~1 Hz oscillation the governor's header describes, from the
  // opposite direction. Frames stay bad, so the scale must never climb.
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 30 * scale()), 1200);
  const degraded = scale();
  feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 30 * scale()), 6000);   // still heavy
  assert.ok(scale() <= degraded,
    `scale must not climb while frames are still missing — was ${degraded}, ended at ${scale()}`);
});

// ── Pinning the resolution must not disable the whole governor ───────────────
// REGRESSION. `RESOLUTION: LOW/MED/HIGH` (js/game.js, applyResMode) calls
// setAutoRes(false) so the governor stops fighting the pinned scale. tick()
// opened with `if (!_autoRes) return;`, which took stage 2 — feature shedding —
// down with it: a player who pinned the resolution got no adaptation at all for
// the session, on a control shown to EVERYONE, desktop included. The whole
// suite above passed throughout, because every case here runs with _autoRes
// left at its default true. That is what made the bug invisible.

// A device that is genuinely overloaded no matter what the scale is: dt is NOT
// coupled to scale (the user pinned it, so the governor cannot move it anyway),
// but IS coupled to tier — shedding features genuinely helps. The cheap frame
// every 20th tick keeps this distinguishable from an external cap, the same way
// the GPU-bound case above does.
function makeGovPinned(scaleAt) {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = scaleAt;
  const gfx = {
    isMobile: true,
    getRenderScale: () => scale,
    setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (s === scale) return false; scale = s; return true; },
  };
  PerfGov.init(gfx);
  PerfGov.setAutoRes(false);          // what applyResMode() does for any pinned mode
  return { PerfGov, scale: () => scale };
}

// govHold(true) in js/agent/apex.js. A two-capture comparison spec needs the
// SAME tier at both captures; with the scale pinned the ladder is the only
// lever, so an overloaded runner sheds between them (Metal run 3469: 0 -> 2 -> 4
// inside one image-grade test). The hold must stop both directions and must
// not touch the scale lever or the accessors; releasing it hands the ladder
// straight back.
test("setTierHold(true) pins the ladder on an overloaded pinned box, and releases cleanly", () => {
  const { PerfGov } = makeGovPinned(1);
  PerfGov.setTierHold(true);
  assert.equal(PerfGov.tierHold(), true);
  feed(PerfGov, (i) => (i % 20 === 0 ? 12 : 30 - PerfGov.tier() * 4), 3000);
  assert.equal(PerfGov.tier(), 0, "held: an overloaded frame must not shed a rung");
  assert.equal(PerfGov.autoShed(), 0);
  PerfGov.setTierHold(false);
  feed(PerfGov, (i) => (i % 20 === 0 ? 12 : 30 - PerfGov.tier() * 4), 3000);
  assert.ok(PerfGov.tier() > 0, `released: the same load must shed again — tier ${PerfGov.tier()}`);
  // Held at a shed rung, headroom must not restore it either: the hold means
  // "whatever tier you are on, stay there", in both directions.
  const held = PerfGov.tier();
  PerfGov.setTierHold(true);
  feed(PerfGov, () => 12, 3000);
  assert.equal(PerfGov.tier(), held, "held: sustained headroom must not restore a rung");
});

test("a PINNED resolution still sheds features when the device is overloaded", () => {
  const { PerfGov } = makeGovPinned(1);
  feed(PerfGov, (i) => (i % 20 === 0 ? 12 : 30 - PerfGov.tier() * 4), 3000);
  assert.ok(PerfGov.tier() > 0,
    `stage 2 must keep working with the scale pinned — tier stayed at ${PerfGov.tier()}`);
});

test("a PINNED resolution never moves the scale the user chose", () => {
  // The other half of the contract: shedding is restored, but the governor must
  // still keep its hands off the pinned scale in BOTH directions — degrade and
  // restore. RESOLUTION: HIGH on a struggling device must stay at 1.0.
  const { PerfGov, scale } = makeGovPinned(1);
  feed(PerfGov, (i) => (i % 20 === 0 ? 12 : 30 - PerfGov.tier() * 4), 3000);
  assert.equal(scale(), 1, "a pinned scale must never be degraded by the governor");

  // ...and a pinned LOW scale must not be "restored" upward either.
  const low = makeGovPinned(0.5);
  feed(low.PerfGov, () => 16.7, 9000);              // 150 s of flawless frames
  assert.equal(low.scale(), 0.5, "a pinned scale must never be restored upward either");
});

test("pinning the resolution drops a pending SCALE verify, not a pending TIER one", () => {
  // setAutoRes() is called from a click handler, which can land one evaluation
  // after the governor took a provisional downscale. Without dropping that
  // pending {kind:"scale"} step, the next evaluation "reverts" it by calling
  // setRenderScale(prev) — writing over the scale the user just pinned.
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 30 * scale()), 400);   // provoke a real downscale
  assert.ok(scale() < 1, "precondition: the governor must have taken a scale step to leave pending");

  PerfGov.setAutoRes(false);
  const pinned = scale();
  feed(PerfGov, () => 16.7, 3000);
  assert.equal(scale(), pinned,
    `no revert may fire after the user pins — pinned at ${pinned}, ended at ${scale()}`);
});

test("the crash-sentinel floor still cannot be defeated by pinning the resolution", () => {
  // The floor is the one thing no user control may lift. Pinning must not
  // become a back door into it.
  globalThis.localStorage = {
    _s: { "apex26.crashStrikes": "2", "apex26.crashStrikesBuild": "1" },
    getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); },
    removeItem(k) { delete this._s[k]; },
  };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = 1;
  PerfGov.init({ isMobile: true, getRenderScale: () => scale, setRenderScale: (s) => { scale = s; return true; } });
  PerfGov.setAutoRes(false);
  assert.equal(PerfGov.tierFloor(), 4, "two strikes must pre-degrade to tier 4");
  feed(PerfGov, () => 16.7, 9000);            // flawless frames: maximum pressure to restore
  assert.equal(PerfGov.tier(), 4, "the sentinel floor must hold even with the resolution pinned");
});

// #14321: a tab return (platform-session.js visibilitychange) re-arms the crash sentinel with sentinelResume(). It is
// not a race start, so the frame averages the governor derived before the hide must survive; sentinelArm(true) resets them.
test("sentinelResume() re-arms the crash sentinel on a tab return without the race-start reset", () => {
  const ACTIVE = "apex26.raceActive";
  const hideAndReturn = (back) => {
    const { PerfGov, scale } = makeGov();   // a phone
    globalThis.localStorage = makeStorage();
    PerfGov.sentinelArm(true);
    assert.equal(localStorage.getItem(ACTIVE), "1", "precondition: the race armed it");
    feed(PerfGov, () => 33.3, 1200);        // Low Power Mode: the derived floor settles at the 30 fps cap
    const before = PerfGov.floorMs();
    assert.ok(Math.abs(before - 33.3) < 0.5 && scale() === 1, `precondition: settled at the cap, floor ${before}, scale ${scale()}`);
    PerfGov.sentinelArm(false);             // the tab hides
    assert.equal(localStorage.getItem(ACTIVE), null, "precondition: hiding disarmed it");
    back(PerfGov);
    const active = localStorage.getItem(ACTIVE), after = PerfGov.floorMs();
    let minScale = 1;
    for (let i = 0; i < 180; i++) { PerfGov.tick(33.3); minScale = Math.min(minScale, scale()); }
    return { active, before, after, minScale };
  };
  const resume = hideAndReturn((g) => g.sentinelResume());
  assert.equal(resume.active, "1", "a kill after the return must count as a crash");
  assert.equal(resume.after, resume.before, "the derived frame floor survives the return");
  assert.equal(resume.minScale, 1, "the same capped frames still cost no resolution");
  // The contrast: a race start resets the floor, and the same frames then read as an overload. Since #15211 it reopens
  // at the 30 Hz verdict (§gov-44) unless a graphics setting changed, so change one.
  const kept = hideAndReturn((g) => g.sentinelArm(true));
  assert.ok(Math.abs(kept.after - 33.3) < 0.1 && kept.minScale === 1, "the 30 Hz verdict survives a race start");
  const arm = hideAndReturn((g) => { g.setDprBoostWant(3); g.sentinelArm(true); });
  assert.equal(arm.active, "1");
  assert.equal(arm.after, 16.7, "sentinelArm(true) resets the floor");
  assert.ok(arm.minScale < 1, "and the governor cuts resolution on the capped clock");
});

test("sentinelResume() writes nothing on a desktop", () => {
  const PerfGov = eval(SRC + ";PerfGov");
  const writes = [];
  globalThis.window = { __APEX_BUILD: 1 };
  globalThis.localStorage = { getItem: () => null, setItem: (k) => writes.push("set " + k), removeItem: (k) => writes.push("remove " + k) };
  PerfGov.init({ isMobile: false, getRenderScale: () => 1, setRenderScale: () => false });
  writes.length = 0;
  PerfGov.sentinelResume();
  assert.deepEqual(writes, []);
});

test("two crash strikes cap the backend's DPR at 1 at init; one strike or a desktop leaves it alone (#1641)", () => {
  const boot = (strikes, isMobile, after) => {
    globalThis.localStorage = {
      _s: { "apex26.crashStrikes": String(strikes), "apex26.crashStrikesBuild": "1" },
      getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); },
      removeItem(k) { delete this._s[k]; },
    };
    globalThis.window = { __APEX_BUILD: 1 };
    const PerfGov = eval(SRC + ";PerfGov");
    const caps = [];
    PerfGov.init({ isMobile, getRenderScale: () => 1, setRenderScale: () => false, capDpr: (n) => { caps.push(n); return true; } });
    if (after) after(PerfGov);
    return caps;
  };
  assert.deepEqual(boot(2, true), [1], "two strikes on a phone cap DPR at 1");
  assert.deepEqual(boot(3, true), [1]);
  assert.deepEqual(boot(1, true), [], "one strike sheds features but keeps DPR");
  assert.deepEqual(boot(0, true), []);
  assert.deepEqual(boot(2, false), [], "a desktop never enters safe mode");
  // #7508: the ceiling lifts once the strikes clear, and not before.
  assert.deepEqual(boot(2, true, (g) => g.cleanRace()), [1], "one strike still pending keeps the cap");
  assert.deepEqual(boot(2, true, (g) => { g.cleanRace(); g.cleanRace(); }), [1, 0], "two clean races lift it (capDpr(0))");
  assert.deepEqual(boot(2, true, (g) => { g.cleanRace(); g.cleanRace(); g.cleanRace(); }), [1, 0], "lifted once, never re-sent");
  assert.deepEqual(boot(4, true, (g) => g.clearStrikes()), [1, 0], "clearStrikes lifts it too");
  assert.deepEqual(boot(1, true, (g) => g.cleanRace()), [], "never capped, never lifted");
});

test("TLX capDpr lowers the cap and re-sizes, capDpr(0) lifts it; RESOLUTION MAX's boost cannot lift it back (#1641, #5222)", () => {
  // create()'s cap state, reCapDpr and the facade's capDpr / setDprBoost / getDprBoost, lifted verbatim and run.
  const tlx = fs.readFileSync(path.join(ROOT, "js/render/three/tlx.js"), "utf8");
  const slice = (from, to) => { const a = tlx.indexOf(from); return tlx.slice(a, tlx.indexOf(to, a) + to.length); };
  const ctx = vm.createContext({ Math, Object, Number, String, URLSearchParams, WeakSet, WeakMap, location: { search: "" },
    mobileTier: true, _lite: null, resized: 0 });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/render/three/tlx-util.js"), "utf8"), ctx, { filename: absSrc("js/render/three/tlx-util.js") });
  vm.runInContext(tlx.replace(/^const TLX = /m, "var TLX = "), ctx, { filename: absSrc("js/render/three/tlx.js") });
  ctx.dprCapFor = ctx.TLX.dprCapFor;
  vm.runInContext("function resizeNow() { resized++; }\n" + slice("let _dprBoost = 0, _dprCeil = 0, _dprPreset = 0;", "\n") +
    slice("let DPR_CAP = ", "\n") + slice("function reCapDpr() {", "\n      }") +
    "\nvar f = {" + slice("capDpr(n) {", "getDprBoost() { return _dprBoost; },") + "};", ctx, { filename: absSrc("js/render/three/tlx.js") });
  const cap = () => vm.runInContext("DPR_CAP", ctx);
  const rows = [
    ["capDpr(2)", false, 1.5], ["capDpr(0.5)", false, 1.5],   // never raises, never below 1
    ["setDprBoost(3)", true, 3], ["setDprBoost(3)", false, 3], // MAX lifts the phone's 1.5 to 3; a repeat is a no-op
    ["capDpr(1)", true, 1], ["setDprBoost(0)", false, 1],      // the sentinel's ceiling wins, with or without MAX
    ["setDprBoost(3)", false, 1], ["getDprBoost()", 3, 1],
    ["capDpr(0)", true, 3], ["capDpr(0)", false, 3],           // #7508: strikes cleared, the tier's (MAX-boosted) cap returns
  ];
  assert.deepEqual(rows.map(([c]) => { const r = vm.runInContext("f." + c, ctx, { filename: "vm-page:evaluate" }); return [c, r, cap()]; }), rows);
  assert.equal(ctx.resized, 3, "one re-size per cap that moved (1.5 -> 3 -> 1 -> 3)");
});

// ── The GRAPHICS preset's user tier (js/perf/quality-preset.js) ────────────────
// tier() folds three terms with max(): the crash-sentinel floor, the user's
// preset floor, and the governor's own live tier. That single expression IS the
// interaction rule — a manual choice sets the FLOOR of degradation, never the
// ceiling — so these tests pin the rule, not the plumbing.

test("a fresh phone defaults to GRAPHICS MEDIUM; legacy HIGH is phone-capped to HIGH", () => {
  const qsrc = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
  const GfxQuality = eval(qsrc + ";GfxQuality");
  GameStore.store.rawSet("apex26.gfxHigh", null);
  assert.equal(GfxQuality.defaultId(true, { weak: false }), "medium",
    "a fresh capable phone must shed env probe + lamp shadow/SSR until the player opts up");
  assert.equal(GfxQuality.defaultId(true, { weak: true }), "low",
    "a weak phone (iPhone 13-class) defaults to LOW");
  GameStore.store.rawSet("apex26.gfxHigh", "1");
  assert.equal(GfxQuality.defaultId(true), "high",
    "the legacy high-memory opt-in is capped to HIGH on phones (ULTRA is unavailable)");
  GameStore.store.rawSet("apex26.gfxHigh", null);
  assert.equal(GfxQuality.defaultId(false), "high", "desktop default stays HIGH");
  assert.equal(GfxQuality.maxId(true), "high", "phone ceiling is HIGH");
  assert.equal(GfxQuality.capId("ultra", true), "high", "ULTRA clamps to HIGH on phones");
  assert.equal(GfxQuality.capId("ultra", false), "ultra", "desktop keeps ULTRA");
});

test("a user tier sheds at least that much, live, without touching the render path", () => {
  const { PerfGov } = makeGov();
  assert.equal(PerfGov.tier(), 0, "precondition: nothing shed on a fresh healthy device");
  PerfGov.setUserTier(2);
  assert.equal(PerfGov.tier(), 2, "GRAPHICS: MEDIUM must shed the env probe + lamp shadow/SSR immediately");
  PerfGov.setUserTier(0);
  assert.equal(PerfGov.tier(), 0, "and back, with no reload");
});

test("a user tier is a FLOOR, so the governor may still shed BELOW it but never above", () => {
  // The governor is free to go further than the user asked (the device is
  // struggling and that is measured evidence); it must never come back above
  // the user's floor just because it found headroom.
  const gov = makeGovAtFloor();
  gov.setUserTier(1);
  feed(gov, (i) => (i % 20 === 0 ? 12 : 30 - gov.tier() * 4), 2000);
  assert.ok(gov.tier() > 1, `the governor must be able to shed past the user's floor, got ${gov.tier()}`);

  const healthy = makeGovAtFloor();
  healthy.setUserTier(3);
  feed(healthy, () => 16.7, 9000);              // 150 s of flawless frames
  assert.equal(healthy.tier(), 3, "sustained headroom must NOT restore above the user's floor");
});

test("ULTRA cannot defeat the crash-sentinel floor", () => {
  // The one thing no user control may lift. A phone that died twice starts at
  // tier 4; asking for ULTRA (userTier 0) must change nothing.
  globalThis.localStorage = {
    _s: { "apex26.crashStrikes": "2", "apex26.crashStrikesBuild": "1" },
    getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); },
    removeItem(k) { delete this._s[k]; },
  };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = 1;
  PerfGov.init({ isMobile: true, getRenderScale: () => scale, setRenderScale: (s) => { scale = s; return true; } });
  assert.equal(PerfGov.tier(), 4, "precondition: two strikes pre-degrade to tier 4");
  PerfGov.setUserTier(0);
  assert.equal(PerfGov.tier(), 4, "a preset must not be a back door into the safe-mode floor");
  feed(PerfGov, () => 16.7, 9000);
  assert.equal(PerfGov.tier(), 4, "and it must still hold after sustained clean frames");
});

test("a bad preset cannot invent a tier above the ladder", () => {
  // Every gate in the render path is `tier() >= N`, so an unclamped value would
  // satisfy all of them at once and shed passes that have no tier.
  const { PerfGov } = makeGov();
  PerfGov.setUserTier(99);
  assert.equal(PerfGov.userTier(), 4, "clamped to the top of the ladder");
  PerfGov.setUserTier(-3);
  assert.equal(PerfGov.userTier(), 0, "clamped at the bottom");
});

test("autoTier ignores the GRAPHICS user floor; lookPostShed pins look post on LOW", () => {
  // GRAPHICS: LOW pins userTier at 4. That must still shed env/SSR/shadows via
  // tier(). autoTier() stays free of the user floor (wet-road SSR + tuner notes),
  // but lookPostShed() is true on LOW so bloom/SSAO/god-rays/contact/lampVol
  // actually go — otherwise a healthy LOW keeps the full post stack and loses
  // to MEDIUM on tile GPUs (iPhone WebGPU BrowserStack 2026-10-21).
  const { PerfGov } = makeGov();
  assert.equal(typeof PerfGov.autoTier, "function", "PerfGov.autoTier must exist");
  assert.equal(typeof PerfGov.lookPostShed, "function", "PerfGov.lookPostShed must exist");
  assert.equal(PerfGov.autoTier(), 0, "healthy device, no user floor: autoTier is 0");
  assert.equal(PerfGov.lookPostShed(), false, "healthy device: look post live");
  PerfGov.setUserTier(4);
  assert.equal(PerfGov.tier(), 4, "GRAPHICS: LOW still floors the cost ladder");
  assert.equal(PerfGov.autoTier(), 0, "GRAPHICS: LOW must not pin autoTier (wet SSR / tuner)");
  assert.equal(PerfGov.lookPostShed(), true, "GRAPHICS: LOW must shed look-defining post");
  PerfGov.setUserTier(2);
  assert.equal(PerfGov.tier(), 2);
  assert.equal(PerfGov.autoTier(), 0, "GRAPHICS: MEDIUM must not pin autoTier either");
  assert.equal(PerfGov.lookPostShed(), false, "GRAPHICS: MEDIUM leaves look post to the governor");
});

test("a phone that measured slow keeps its shed on GRAPHICS: MEDIUM (slow latch)", () => {
  // Pre-latch, restore walked autoShed back to 0 once EMA looked calm — and on
  // a fill-bound iPhone that re-lit the full look-post stack (BrowserStack
  // 2026-10-22). After a verified shed the phone slow latch must hold.
  // Raising GRAPHICS (setUserTier to a lower rung) clears the latch so the
  // player can opt back in; that path is covered below.
  const PerfGov = makeGovAtFloor();
  PerfGov.setUserTier(2);                    // GRAPHICS: MEDIUM
  assert.equal(PerfGov.autoShed(), 0, "a preset alone is not a measured shed");
  assert.equal(PerfGov.phoneSlowLatch(), false);

  feed(PerfGov, () => 34 - PerfGov.autoShed() * 6, 3000);
  assert.ok(PerfGov.autoShed() >= 1, "a device missing frames must still shed by evidence");
  assert.ok(PerfGov.autoTier() >= 3,
    `the ladder must still climb ABOVE the preset floor on a struggling device (got ${PerfGov.autoTier()})`);
  assert.equal(PerfGov.phoneSlowLatch(), true, "verified shed latches on a phone");
  // Settle the EMA under the restore gate before snapshotting — early headroom
  // ticks can still shed while the old EMA is high; the latch only blocks restore.
  feed(PerfGov, () => 8, 500);
  const latchedTier = PerfGov.autoTier();
  const latchedShed = PerfGov.autoShed();
  assert.ok(latchedShed >= 1, "shed still held after EMA settles");

  feed(PerfGov, () => 8, 12000);   // 96 s: inside the two-minute wait (#15624 G4)
  assert.equal(PerfGov.phoneSlowLatch(), true, "under two minutes of headroom does not clear the phone slow latch");
  assert.equal(PerfGov.autoShed(), latchedShed, "measured cuts are not restored while latched");
  assert.equal(PerfGov.autoTier(), latchedTier, "effects are not promoted back");
  assert.equal(PerfGov.tier(), Math.max(2, latchedTier), "MEDIUM floor still applies");

  // Player raises to HIGH: latch clears, device may prove itself again.
  PerfGov.setUserTier(1);
  assert.equal(PerfGov.phoneSlowLatch(), false, "raising GRAPHICS clears the phone slow latch");
});

test("GRAPHICS: LOW can still shed by evidence — the ladder is not short-circuited by its own floor", () => {
  // The degrade branch used to gate on `Math.max(_perfTier, _floorTier()) < 4`.
  // On LOW the preset sets _userTier = 4, so _floorTier() is 4 and that guard
  // was FALSE on the first evaluation: _perfTier and _autoShed could never
  // leave 0 for the whole session. autoTier() and autoShed() exclude the user
  // floor on purpose, so they returned 0 too — and bloom, SSAO, god-rays,
  // contact shadows and per-chunk lamps (their only consumers) became
  // unsheddable on the cheapest preset, however badly the device was missing
  // frames. The MEDIUM test above could not see it: at _userTier 2 the guard
  // is true and the ladder runs.
  const PerfGov = makeGovAtFloor();          // scale lever exhausted: the ladder is the only lever
  PerfGov.setUserTier(4);                    // GRAPHICS: LOW
  assert.equal(PerfGov.autoShed(), 0, "a preset alone is not a measured shed");
  assert.equal(PerfGov.autoTier(), 0, "…and LOW alone is not measured evidence either");

  // Genuinely too slow, and genuinely cheaper for each rung shed.
  feed(PerfGov, () => 34 - PerfGov.autoShed() * 6, 3000);
  assert.ok(PerfGov.autoShed() >= 1,
    `LOW must shed on evidence like every other preset (autoShed ${PerfGov.autoShed()})`);
  assert.equal(PerfGov.autoTier(), 4,
    `the step starts from the floor, so LOW reaches the tier-4 consumers in one felt move (got ${PerfGov.autoTier()})`);
  assert.ok(PerfGov.tier() <= 4, "the ladder never invents a rung above 4");
});

test("LOW keeps measured sheds under the phone slow latch (look post stays off)", () => {
  const gov = makeGovAtFloor();
  gov.setUserTier(4);
  feed(gov, () => 34 - gov.autoShed() * 6, 3000);
  assert.equal(gov.autoTier(), 4);
  assert.ok(gov.autoShed() > 0);
  assert.equal(gov.phoneSlowLatch(), true);
  feed(gov, () => 8, 12000);   // 96 s: inside the two-minute wait
  assert.equal(gov.tier(), 4, "LOW still disables its preset features");
  assert.ok(gov.autoShed() > 0, "phone slow latch blocks measured-shed recovery");
  assert.equal(gov.autoTier(), 4, "autoTier stays at the verified shed");
  assert.equal(gov.lookPostShed(), true, "look post stays shed on LOW");
  feed(gov, () => 8, 10000);   // past it: the measured cut is tried again, the preset's own is not (#15624 G4)
  assert.equal(gov.autoTier(), 0, "two calm minutes give the measured shed back");
  assert.equal(gov.tier(), 4, "LOW's own floor stays");
});

test("phone slow latch blocks LOW restore; raising GRAPHICS clears it", () => {
  const gov = makeGovAtFloor();
  gov.setUserTier(4);
  feed(gov, () => 34 - gov.autoShed() * 6, 3000);
  assert.equal(gov.phoneSlowLatch(), true);
  const shed = gov.autoShed();
  for (let i = 0; i < 2000; i++) gov.tick(8);
  assert.equal(gov.autoShed(), shed, "headroom never clears a latched phone shed");
  // Raise to HIGH: latch clears so the device can prove the higher preset.
  gov.setUserTier(1);
  assert.equal(gov.phoneSlowLatch(), false, "raising GRAPHICS clears the latch");
});

test("switching to LOW after several measured cuts keeps the phone slow latch", () => {
  const gov = makeGovAtFloor();
  feed(gov, i => i % 20 === 0 ? 12 : 30 - gov.tier() * 4, 2000);
  assert.equal(gov.autoTier(), 4);
  const shed = gov.autoShed();
  assert.ok(shed > 1, "several measured cuts preceded the preset switch");
  assert.equal(gov.phoneSlowLatch(), true);
  gov.setUserTier(4);   // same or lower quality: latch stays
  assert.equal(gov.phoneSlowLatch(), true, "dropping to LOW does not clear the latch");
  for (let i = 0; i < 2000; i++) gov.tick(8);
  assert.equal(gov.autoShed(), shed, "latched cuts are not released by headroom");
  assert.equal(gov.autoTier(), 4);
  assert.equal(gov.tier(), 4, "the user's LOW floor remains");
});

test("the opening window keeps the frames every EMA in this file forgets", () => {
  // "It lags for the first few seconds and then runs fine" is a report about
  // frames that are gone before anyone can read perf(): _frameEMA at alpha 0.1
  // has absorbed a 400 ms frame within a second, and _floorMs is designed to
  // chase the FLOOR, so neither can ever show a player what they just felt.
  const { PerfGov } = makeGov();
  PerfGov.sentinelArm(true);
  PerfGov.tick(420);                          // the stall being reported
  feed(PerfGov, () => 16.7, 400);             // and then it runs fine
  const w = PerfGov.openWindow();
  assert.equal(w.maxMs, 420, "the worst opening frame must survive, spike cap and all");
  assert.ok(w.slow >= 1, "and be counted as over budget");
  assert.ok(PerfGov.fpsEMA() < 20,
    "meanwhile the EMA has forgotten it entirely — which is the whole point");
  // A new race starts a new window; last race's stall is not this race's.
  PerfGov.sentinelArm(true);
  assert.deepEqual(PerfGov.openWindow(), { frames: 0, maxMs: 0, slow: 0 });
});

test("autoTier still honours the crash-sentinel floor and a measured shed", () => {
  globalThis.localStorage = {
    _s: { "apex26.crashStrikes": "2", "apex26.crashStrikesBuild": "1" },
    getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); },
    removeItem(k) { delete this._s[k]; },
  };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = 1;
  PerfGov.init({ isMobile: true, getRenderScale: () => scale, setRenderScale: (s) => { scale = s; return true; } });
  assert.equal(PerfGov.autoTier(), 4, "two crash strikes must still shed look post");
  assert.equal(PerfGov.lookPostShed(), true, "crash floor sheds via lookPostShed too");
  PerfGov.setUserTier(0);
  assert.equal(PerfGov.autoTier(), 4, "ULTRA must not defeat the crash floor via autoTier either");
  assert.equal(PerfGov.lookPostShed(), true, "ULTRA must not defeat the crash floor via lookPostShed either");
});

test("wet-road reflections survive every user tier while overload and dry shedding remain independent", () => {
  const common = eval(fs.readFileSync(path.join(ROOT, "js/render/shared/post-common.js"), "utf8") + ";PostCommon");
  const opts = { unrelated: 42 };
  for (const [tier, quality] of [[0, 0], [1, 0], [2, 1], [3, 2], [4, 2]]) {
    common.roadReflection(opts, 1, 1.4, tier, 0);
    assert.equal(opts.reflect, 1.4, `wet user tier ${tier} retains scene reflections`);
    assert.equal(opts.ssrQuality, quality);
    assert.equal(opts.unrelated, 42, "existing per-frame options are preserved");
  }
  common.roadReflection(opts, 1, 1.4, 4, 4);
  assert.equal(opts.reflect, 0, "measured overload or crash floor can use the material fallback");
  common.roadReflection(opts, 1, 0, 4, 0);
  assert.equal(opts.reflect, 0, "WET MIRROR zero remains a true off switch");
  for (const tier of [0, 1, 2, 3, 4]) {
    common.roadReflection(opts, 0, 0.08, tier, 0);
    assert.equal(opts.reflect, tier >= 2 ? 0 : 0.08, `dry user tier ${tier} keeps its prior shedding`);
  }
  common.roadReflection(opts, 0.01, 0.08, 4, 0);
  assert.equal(opts.reflect, 0, "the dry/wet boundary remains unchanged");
  common.roadReflection(opts, 0.011, 0.08, 4, 0);
  assert.equal(opts.reflect, 0.08, "a damp road receives the reduced budget");
});

test("LOW wet-road reflection switches off and back on when a real governor cut is rolled back", (t) => {
  const gov = makeGovAtFloor();
  gov.setUserTier(4);
  const common = eval(fs.readFileSync(path.join(ROOT, "js/render/shared/post-common.js"), "utf8") + ";PostCommon");
  const opts = {}, transitions = [];
  let elapsedMs = 0;
  const capture = (frame) => {
    common.roadReflection(opts, 0.9, 0.9, gov.tier(), gov.autoTier());
    if (!transitions.length || transitions.at(-1).autoTier !== gov.autoTier()) {
      transitions.push({ frame, elapsedMs: Math.round(elapsedMs), tier: gov.tier(),
        autoTier: gov.autoTier(), autoShed: gov.autoShed(), reflect: opts.reflect,
        ssrQuality: opts.ssrQuality });
    }
  };
  capture(0);
  // A capped 30 Hz clock cannot improve when effects are shed. The genuine
  // tick/EMA/verify path must try the LOW cut, see no gain, then roll it back.
  // No private state setter forces either transition; dt drives the fake clock.
  for (let frame = 1; frame <= 600 && transitions.length < 3; frame++) {
    elapsedMs += 33.3;
    gov.tick(33.3);
    capture(frame);
  }
  t.diagnostic("LOW wet-road governor transitions: " + JSON.stringify(transitions));
  assert.deepEqual(transitions.map(s => s.autoTier), [0, 4, 0],
    "a measured LOW cut must actually be attempted and causally rolled back");
  assert.deepEqual(transitions.map(s => s.autoShed), [0, 1, 0]);
  assert.deepEqual(transitions.map(s => s.tier), [4, 4, 4], "the user never changes graphics quality");
  assert.deepEqual(transitions.map(s => s.ssrQuality), [2, 2, 2], "the LOW march budget stays selected");
  assert.deepEqual(transitions.map(s => s.reflect), [0.9, 0, 0.9],
    "current policy abruptly removes and restores SSR at fixed wetness and quality");
  assert.ok(transitions[2].elapsedMs > transitions[1].elapsedMs, "rollback follows a real verification window");
});

test("tier 2 sheds car-paint SSR independently of the wet-road quality policy", () => {
  // po.reflect = 0 is ALSO a dry session, so pairing uCarReflect to it would
  // kill car-paint SSR on every dry lap. The governor must pass a separate
  // opts.carReflect = 0 at tier ≥ 2, and both present() paths must honour it.
  const game = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const post = fs.readFileSync(path.join(ROOT, "js/render/glx/post.js"), "utf8");
  const tlx = fs.readFileSync(path.join(ROOT, "js/render/three/tlx-post.js"), "utf8");
  const wgx = fs.readFileSync(path.join(ROOT, "js/render/webgpu/wgx.js"), "utf8");
  assert.match(game, /PostCommon\.roadReflection\(po, frame\.wetness \|\| 0, _ssrPo, PerfGov\.tier\(\), PerfGov\.autoTier\(\),\s*_roadReflectionTransition,/);
  assert.match(game, /po\.carReflect = PerfGov\.tier\(\) >= 2 \? 0 : undefined/);
  assert.match(post, /opts && opts\.carReflect != null \? opts\.carReflect/);
  assert.match(tlx, /o\.carReflect != null \? o\.carReflect/);
  assert.match(wgx, /o\.carReflect != null \? o\.carReflect/);
  assert.match(SRC, /SSR march off \(dry sheens \+ car-paint; wet-road SSR survives\)/);
});

test("shadow box and shader fade share the same unset shadowRange fallback", () => {
  const game = fs.readFileSync(path.join(ROOT, "js/render/shared/shadow-pass.js"), "utf8");   // the sun box is sized in the shadow-pass seam
  const glx = fs.readFileSync(path.join(ROOT, "js/render/glx/glx.js"), "utf8");
  assert.match(game, /LT\.shadowRange != null \? LT\.shadowRange : 80/);
  // GLX reads it through PostCommon.knob (#6499): TUNE_DEFS def 80, pinned in glx-tlx-knob-defaults.
  assert.match(glx, /PostCommon\.knob\(T, "shadowRange"\)/);
  assert.doesNotMatch(game, /LT\.shadowRange \|\| 64/,
    "|| 64 disagreed with the shader's 80 fallback and treated a 0 knob as unset");
});

test("sun-shadow fade origin is yaw-invariant (eye XZ, look-target Y)", () => {
  // docs/PERF-FINDINGS.md 2026-08-15: fading from the look-biased box anchor
  // swept a 58% strength swing at 70 m on a pinned-eye yaw. The box stays
  // forward-biased (texel allocation); the fade must not.
  const lit = fs.readFileSync(path.join(ROOT, "js/render/glx/shaders/glsl-lit.js"), "utf8");
  const tsl = fs.readFileSync(path.join(ROOT, "js/render/three/tsl-lit.js"), "utf8");
  const wgsl = fs.readFileSync(path.join(ROOT, "js/render/webgpu/wgsl-chunks.js"), "utf8");
  assert.match(lit, /distance\(wpos,\s*vec3\(uEye\.x,\s*uShadowCtr\.y,\s*uEye\.z\)\)/);
  assert.match(tsl, /cameraPosition\.x[\s\S]{0,80}shadowCtr\.y[\s\S]{0,80}cameraPosition\.z/);
  assert.match(wgsl, /F\.eye\.x[\s\S]{0,60}F\.shadowCtr\.y[\s\S]{0,60}F\.eye\.z/);
});

test("TLX zeros sunShaft when bloom is shed, matching GLX doBloom gate", () => {
  const glx = fs.readFileSync(path.join(ROOT, "js/render/glx/post.js"), "utf8");
  const tlx = fs.readFileSync(path.join(ROOT, "js/render/three/tlx-post.js"), "utf8");
  assert.match(glx, /doBloom \? sunShaft \*/);
  assert.match(tlx, /haveBloom \? sunShaft \*/);
});

test("TLX wet analytic mirror and chrome MIRROR id 27 match GLX", () => {
  const lit = fs.readFileSync(path.join(ROOT, "js/render/glx/shaders/glsl-lit.js"), "utf8");
  const tsl = fs.readFileSync(path.join(ROOT, "js/render/three/tsl-lit.js"), "utf8");
  assert.match(lit, /wetSheen \* 0\.55/);
  assert.match(tsl, /wetSheen\.mul\(0\.55\)/);
  // The classification RANGE and every finish id in it must agree across the
  // backends, or a finish silently does nothing on two of the three renderers
  // and no other test would notice. Range grew to 31 with matte/brushed/pearl
  // and the carbon finish, 32 with the visor, 33 with the satin tyre sidewall;
  // 41-44: expanded finishes (holographic/velvet/hammered/anodized); mirror stays 27.
  assert.match(lit, /surfaceId <= 90/);   // 34-40: garage finishes (flake/candy/tinted/chameleon/forged/gunmetal/goldplate); 60/63/85: finishes (surface-id-parity counts their branches)
  assert.match(lit, /mirrorSurface = surfaceId == 27/);
  assert.match(tsl, /lessThanEqual\(90\.0\)/);
  assert.match(tsl, /surfaceId\.equal\(27\.0\)/);
  for (const id of [28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]) {
    assert.match(lit, new RegExp("surfaceId == " + id), "GLX is missing surface " + id);
    assert.match(tsl, new RegExp("equal\\(" + id + "\\.0\\)"), "TLX is missing surface " + id);
  }
});

test("changing preset drops a pending TIER verify", () => {
  // Same class as the setAutoRes fix: _pendingVerify attributes the next EMA
  // delta to the governor's own last provisional step, so a user changing
  // quality one evaluation later would make it revert a step that was working.
  const gov = makeGovAtFloor();
  feed(gov, (i) => (i % 20 === 0 ? 12 : 30 - gov.tier() * 4), 200);   // provoke a tier step
  const before = gov.tier();
  gov.setUserTier(1);
  feed(gov, () => 16.7, 60);        // inside the cooldown: nothing may be reverted yet
  assert.ok(gov.tier() >= Math.max(before, 1),
    `no revert may fire across a user quality change — was ${before}, now ${gov.tier()}`);
});

test("a CPU-bound device sheds features instead of looping on a scale lever that cannot help", () => {
  // dt is genuinely slow and NOT coupled to render scale: the CPU-bound case,
  // where cutting resolution buys nothing. The cheap frame every 20th tick is
  // what separates this from the externally-capped case above (a cap shows the
  // SAME dt on every frame), so the governor is right to degrade here — the
  // question is WHICH lever it reaches for.
  //
  // Before the fix it reached for the only one that cannot help, forever: the
  // tier ladder lives in the `else` of "did setRenderScale move?", and
  // setRenderScale only refuses at the 0.5 clamp or its 0.02 dead zone, so
  // `stepped` was true on every attempt and the ladder was never evaluated —
  // while the causal check reverted each of those steps for buying nothing.
  // Net: a slow device that shed NOTHING. Measured on an iPhone at
  // Bahrain/night, build 1284: WebGL2 sat at scale 0.80 / tier 0 / 23 fps
  // while WebGPU and three.js, where the scale lever did bite, reached tier 2
  // and ran at 60 and 40 fps — the slowest backend shedding the least work.
  // dt responds to TIER but not to SCALE — the shape of a draw-call/CPU-bound
  // frame. Modelling a cost that responds to NEITHER would be the capped-clock
  // case above, where shedding nothing is the correct answer.
  // 1500 frames, not 1200: past 1200 the 10 ms sawtooth reads as ±1 ms at the
  // evaluation phase, and on the pre-floor-probe code a quantum probe kept on
  // that noise walked the scale 0.707 -> 0.607 -> 0.5 by frame 1329. The probe
  // must now buy back half the miss (A·W40), so the scale returns to 1.
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 43 - PerfGov.tier() * 7), 1500);
  assert.ok(PerfGov.tier() > 0,
    `the feature ladder must be reachable once the scale lever is proven useless, got tier ${PerfGov.tier()}`);
  // 1e-6: the 0.1-step chain ends at 0.5000000000000001, which `> 0.5` let pass.
  assert.ok(scale() > 0.5 + 1e-6,
    `and it must not have ground the resolution to the floor on the way there (${scale()})`);
});

test("raising the GRAPHICS preset releases a shed the preset itself caused", () => {
  // THE PHONE BUG. The degrade branch steps from _floorTier() so that every shed
  // is one the EMA can feel — a rung the floor already covers changes nothing.
  // But it used to STORE that result in _perfTier, which is exactly the
  // conflation setUserTier's own comment forbids: "shed because the device
  // struggled" became indistinguishable from "shed because the player asked".
  //
  // On a phone the default preset is MEDIUM (userTier 2), so the governor's
  // FIRST shed wrote _perfTier = max(0, 2) + 1 = 3. Raising to HIGH then set
  // userTier 0 and left _perfTier at 3, so tier() stayed 3 and SSR (WET MIRROR
  // + the dry sheens), PER-CHUNK LAMPS, lamp shadows and car shadows all stayed
  // off. Only a reload cleared it — and on mobile the one preset switch that
  // forces a reload is ULTRA, because it flips the mobileHigh bit. Hence the
  // report: "wet sheen and chunk lighting only work on ULTRA".
  const gov = makeGovAtFloor();
  gov.setUserTier(2);                       // GRAPHICS: MEDIUM, the mobile default
  assert.equal(gov.tier(), 2, "MEDIUM floors the ladder at 2");

  // Frames that genuinely get cheaper with each shed, so the causal check keeps
  // the steps rather than reverting them.
  feed(gov, (i) => (i % 20 === 0 ? 12 : 30 - gov.tier() * 4), 2000);
  assert.ok(gov.tier() > 2, "the governor should have shed at least one rung above the floor");
  const shedTier = gov.tier();

  gov.setUserTier(0);                       // the player raises to HIGH
  assert.ok(gov.tier() < shedTier,
    `raising the preset must release the part of the shed the preset caused (was ${shedTier}, now ${gov.tier()})`);
  assert.equal(gov.tier(), gov.autoTier(),
    "with no user floor left, tier() must equal the governor's own evidence");
  assert.ok(gov.tier() <= 2,
    `only the rungs the governor genuinely measured may survive, got ${gov.tier()}`);
});

test("clearStrikes / safeMode(false) releases a latched _perfTier", () => {
  // REGRESSION. clearStrikes used to zero the strike floor and leave `_perfTier`
  // where degrade had parked it — so __apex.safeMode(false) reported a lower
  // floor while tier() stayed high until reload. Mirror cleanRace()'s release.
  // Boot a phone with two crash strikes: init() seeds _perfTier AT the strike
  // floor (4), which is the latch. Clearing the strikes must drop tier() to 0
  // at once, not only report floor 0 while _perfTier holds 4 until reload.
  globalThis.localStorage = {
    _s: { "apex26.crashStrikes": "2", "apex26.crashStrikesBuild": "1" },
    getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); },
    removeItem(k) { delete this._s[k]; },
  };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = 1;
  PerfGov.init({ isMobile: true, getRenderScale: () => scale, setRenderScale: (s) => { scale = s; return true; } });
  assert.equal(PerfGov.tierFloor(), 4, "precondition: two strikes floor the ladder at 4");
  assert.equal(PerfGov.tier(), 4, "precondition: and tier() is latched there");
  PerfGov.clearStrikes();
  assert.equal(PerfGov.strikes(), 0, "strikes cleared");
  assert.equal(PerfGov.tierFloor(), 0, "strikes cleared → floor 0");
  assert.equal(PerfGov.autoTier(), 0, "the latched _perfTier is released to the new floor");
  assert.equal(PerfGov.tier(), 0, "tier() follows immediately, no reload");
  assert.equal(globalThis.localStorage._s["apex26.crashStrikes"], "0", "the cleared count is persisted");
});

test("a refused climb backs off: restore→verify-fail→revert must not cycle every cooldown", () => {
  // A device whose frame costs +2 ms ONLY at full scale (after a 5 s heavy
  // opening): the governor cuts once, the frames come good, it climbs back,
  // the climb fails verification and is reverted — and without a hold the
  // restore gate was true again one cooldown later, so the same refused climb
  // repeated every ~5 s for the whole race, each one a render-target
  // reallocation: 34 scale changes in 180 s on the old code, 10 with the
  // backoff (10 s, 20 s, 40 s, … 2 min between attempts).
  const { PerfGov, scale } = makeGov();
  let prev = scale(), changes = 0;
  for (let f = 0; f < 10800; f++) {
    PerfGov.tick(scale() >= 0.99 ? (f < 300 ? 22.7 : 18.7) : 16.7);
    if (scale() !== prev) changes++;
    prev = scale();
  }
  assert.ok(changes >= 2, `the harness must see at least one cut and one climb (${changes})`);
  assert.ok(changes <= 12, `refused climbs must back off, not repeat: ${changes} scale changes in 180 s`);
});

test("a device slow from frame 1 is degraded despite the cooldowns boot arms", () => {
  // 2026-09-02 bug hunt. setAutoRes/setUserTier each armed VERIFY_COOL (300
  // frames), and boot calls both before any race tick — ui-scale.js
  // applyResMode() on every load, gfx-quality.js applyLive() on every phone.
  // tick() only counts a cooldown down in a race, so the first 300 race frames
  // sat inside one. That is the ONLY window in which a fill-bound device that
  // is slow from lights-out is catchable: the EMA (alpha 0.1) outruns the
  // derived floor (0.02 upward) for roughly frames 10–95, then the floor
  // catches up and a steady 33 ms reads as an external cap for good. A phone
  // steady at 33 ms from frame 1 was therefore never degraded — not once, in
  // any race. Frame time is COUPLED to the scale here (a cut really helps),
  // so the first step is kept by the causal check, which is what separates
  // this from the capped-clock case at the top of the file.
  const { PerfGov, scale } = makeGov();
  PerfGov.setAutoRes(true);    // ui-scale.js applyResMode(), RESOLUTION: AUTO
  PerfGov.setUserTier(2);      // gfx-quality.js applyLive(), GRAPHICS: MEDIUM
  PerfGov.sentinelArm(true);   // race start (js/game.js startRace)
  feed(PerfGov, () => 33 * scale(), 180);
  assert.ok(scale() < 1, `must have shed within 3 s of lights-out, scale is ${scale()}`);
  feed(PerfGov, () => 33 * scale(), 1620);
  assert.ok(scale() < 1, `the cut must hold for the race (it bought real frame time), scale is ${scale()}`);
});

test("a GRAPHICS change made in the menu does not spend the next race's opening window", () => {
  // Same class as above, second door: between races `_live` is off, so a
  // menu-time preset change must not arm a cooldown that only the next race
  // can consume — and race start re-opens the window by resetting both
  // averages, so a race that begins slow after a healthy one is still caught.
  const { PerfGov, scale } = makeGov();
  PerfGov.sentinelArm(true);
  feed(PerfGov, () => 16.7, 900);            // a healthy first race
  PerfGov.sentinelArm(false);                // cleanRace / quitToMenu
  assert.equal(scale(), 1, "precondition: nothing shed in a healthy race");
  PerfGov.setUserTier(1);                    // the player changes GRAPHICS in the menu
  PerfGov.sentinelArm(true);                 // next race, slow from frame 1 on a heavier circuit
  feed(PerfGov, () => 33 * scale(), 180);
  assert.ok(scale() < 1, `the second race must shed within 3 s, scale is ${scale()}`);
});

test("a cooldown armed in the previous race cannot spend the next race's opening window", () => {
  // The menu-time case above starts clean. This is the other boundary: a
  // preset change while race one is live arms VERIFY_COOL, then the player
  // exits before tick() can count it down. sentinelArm(false) used to leave
  // that cooldown intact, so race two reset its averages but returned early
  // while the floor caught up with a slow-from-lights-out frame cost.
  const { PerfGov, scale } = makeGov();
  PerfGov.sentinelArm(true);
  feed(PerfGov, () => 16.7, 10);
  PerfGov.setUserTier(2);                    // live: arms the five-second cooldown
  PerfGov.sentinelArm(false);                // quit before it expires
  PerfGov.setUserTier(0);                    // next race asks for HIGH
  PerfGov.sentinelArm(true);
  feed(PerfGov, () => 16.7 + 10 * scale() * scale(), 180);
  assert.ok(scale() < 1,
    `race start must clear the old cooldown and degrade inside the opening window, scale is ${scale()}`);
});

test("a cooldown armed DURING a race still holds (only the pre-race arm is skipped)", () => {
  // The fix must not disarm the in-race meaning of the cooldown: a preset
  // change one evaluation into a race still buys the EMA time to settle
  // before stage 2 judges against it (the "changing preset drops a pending
  // TIER verify" contract above depends on that).
  const { PerfGov, scale } = makeGov();
  PerfGov.sentinelArm(true);
  feed(PerfGov, () => 16.7, 10);             // live: the first race tick has happened
  PerfGov.setUserTier(1);
  feed(PerfGov, () => 33 * scale(), 180);
  assert.equal(scale(), 1, "an in-race arm still cools the governor for VERIFY_COOL frames");
  // Once it has run out the steady-33 window is gone (the floor caught up — the
  // mechanism the first pin is about), so give the device the cheap moments a
  // genuinely overloaded one has and check the governor is merely late, not off.
  feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 33 * scale()), 600);
  assert.ok(scale() < 1, "and it degrades once the in-race cooldown has run out");
});

/* ── THE BLIND SPOT BELOW 10 fps ────────────────────────────────────────────
 * `tick()` used to gate the EMA on a bare `if (dtMs < 100)`, to keep a tab
 * resume or a GC pause from yanking the scale. That is right for ONE frame and
 * catastrophic as a permanent filter: a device rendering slower than 10 fps
 * produces nothing BUT over-cap frames, so no sample ever reached `_frameEMA`,
 * which sat at the 16.7 ms sentinelArm() left it. The governor then read
 * 59.9 fps on a device managing 5, `degradeAt` was never crossed, and the
 * entire ladder — the thing that exists to rescue exactly this device — stayed
 * parked at tier 0 and scale 1 for the whole session.
 *
 * Measured in a live browser on 2026-09-02 (chrome-devtools MCP, bahrain, GLX,
 * software raster): 2 rAF frames in 17.5 s — 0.11 fps — while `__apex.perf()`
 * in that same page returned `{fps: 59.9, floorMs: 16.7, tier: 0, scale: 1}`.
 *
 * The fix keeps the spike filter for an ISOLATED over-cap frame and feeds a
 * CLAMPED sample once SPIKE_RUN of them arrive in a row. Both halves are
 * pinned here: without the run counter the first test fails, and without the
 * clamp the second one does. */

test("a device below 10 fps is SEEN by the governor, not filtered out of existence", () => {
  const { PerfGov } = makeGov();
  feed(PerfGov, () => 200, 1200);            // a steady 5 fps — every frame over the cap
  assert.ok(PerfGov.fpsEMA() > 150,
    `the EMA must reflect a device this slow, got ${PerfGov.fpsEMA()} ms — ` +
    `16.7 means every sample was discarded and the governor is blind`);
  // No ladder assertion HERE on purpose: a perfectly uniform interval is the
  // signature of an external cap, and refusing to degrade for one is the
  // deliberate behaviour the Low Power Mode test above pins. What this fix
  // changes is that the governor now has the data to make that judgement at
  // all, instead of judging a 5 fps device against a fabricated 59.9.
});

test("a GPU-bound device below 10 fps now steps the ladder (it could not be seen before)", () => {
  // dt COUPLED to scale, as in the genuine-overload test above, but in the
  // range the old `dtMs < 100` filter threw away wholesale. Cutting resolution
  // really does cut frame time here, so the verify step keeps the cut instead
  // of reverting it — and that is only reachable because the samples now
  // arrive AND carry magnitude (clamped at SLOW_CAP, not flattened to 100).
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, (i) => (i % 20 === 0 ? 90 : 260 * scale()), 1500);
  assert.ok(scale() < 1 || PerfGov.tier() > 0,
    `a genuinely overloaded sub-10-fps device must shed something ` +
    `(scale ${scale()}, tier ${PerfGov.tier()}, ema ${PerfGov.fpsEMA().toFixed(1)})`);
});

test("one huge frame is still a spike, not evidence about the device", () => {
  // Tab resume / GC: a single 60 s gap surrounded by healthy frames. The EMA
  // must stay put, which is what the original cap was protecting and what a
  // naive Math.min(dtMs, cap) clamp would have broken.
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, () => 16.7, 300);
  const before = PerfGov.fpsEMA();
  PerfGov.tick(60000);
  feed(PerfGov, () => 16.7, 5);
  assert.ok(Math.abs(PerfGov.fpsEMA() - before) < 1.0,
    `an isolated spike must not move the EMA (${before} -> ${PerfGov.fpsEMA()})`);
  assert.equal(scale(), 1, "and must not cost the player any quality");
  assert.equal(PerfGov.tier(), 0);
});

test("a run of slow frames feeds CLAMPED, so a 60 s gap can never enter as 60 000 ms", () => {
  const { PerfGov } = makeGov();
  feed(PerfGov, () => 8000, 600);            // absurdly slow, sustained
  assert.ok(PerfGov.fpsEMA() <= 1000 + 1e-6,
    `the clamp caps what a slow run can contribute, got ${PerfGov.fpsEMA()}`);
  assert.ok(PerfGov.fpsEMA() > 900,
    "and it should actually converge on the cap rather than hovering near 16.7");
});

/* THE BOOT TIER AND THE PRESET MUST AGREE ACROSS A RELOAD.
 *
 * `apex26.gfxHigh` is read at BOOT, before GfxQuality.init() runs: glx.js does
 * `MOBILE_TIER = IS_MOBILE && !_gfxHigh`, and post.js (MSAA) and the audio
 * engine read it too. It was written ONLY by set() — the player picking a
 * preset — so any path that lands a `gfxPreset` without going through set()
 * left the two disagreeing, and a phone whose UI reads MEDIUM booted on the
 * DESKTOP tier: full-size shadow maps and atlases, the desktop lamp budget,
 * 4x MSAA. Nothing re-synced it, so the frames never came back on their own.
 * A settings-file import is the reachable way in (settings-export writes the
 * allowlisted keys straight to the store). */
test("init() reconciles the boot tier with the resolved preset", () => {
  const qsrc = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
  // init() reads the DEVICE CLASS off GLX.isMobile; without it _isMobile is
  // false and syncBootTier's first line returns, which is not the phone case
  // this test is about.
  globalThis.GLX = { isMobile: true };
  // The RAW lane is localStorage-backed and this harness has none, so without a
  // shim rawSet is a no-op and the reconciliation cannot be observed at all.
  const disk = new Map();
  globalThis.localStorage = makeStorage(disk);
  const GfxQuality = eval(qsrc + ";GfxQuality");

  // The divergent state: UI says MEDIUM, boot tier still says desktop.
  GameStore.store.set("gfxPreset", "medium");
  GameStore.store.rawSet("apex26.gfxHigh", "1");
  GfxQuality.init();
  assert.equal(GameStore.store.raw("apex26.gfxHigh"), "0",
    "a MEDIUM preset must not leave a phone booting on the desktop tier");

  // Phone ULTRA cap: a leftover gfxHigh=1 (legacy opt-in) with no stored
  // preset resolves to HIGH, which clears the boot bit rather than keeping
  // the desktop memory tier that ULTRA alone used to pin.
  GameStore.store.set("gfxPreset", null);
  GameStore.store.rawSet("apex26.gfxHigh", "1");
  GfxQuality.init();
  assert.equal(GfxQuality.current(), "high",
    "legacy gfxHigh on a phone lands on HIGH, not ULTRA");
  assert.equal(GameStore.store.raw("apex26.gfxHigh"), "0",
    "HIGH has mobileHigh false, so reconciliation clears the leftover boot bit");

  // A stored ULTRA preference is rewritten to HIGH on a phone.
  GameStore.store.set("gfxPreset", "ultra");
  GameStore.store.rawSet("apex26.gfxHigh", "1");
  GfxQuality.init();
  assert.equal(GfxQuality.current(), "high");
  assert.equal(GameStore.store.get("gfxPreset", null), "high",
    "the capped id must persist so ULTRA does not reappear next boot");
  assert.equal(GameStore.store.raw("apex26.gfxHigh"), "0");
  delete globalThis.GLX;
  delete globalThis.localStorage;
});

test("raw frame percentiles retain hitches and report discarded simulation time", () => {
  const { PerfGov: p } = makeGov();
  p.resetFrameStats();
  for (let i=0;i<100;i++) p.tick(i===99?180:16);
  p.recordSimulation(5,.12);
  const s=p.frameStats();
  assert.equal(s.frames,100);assert.equal(s.p50,16);assert.equal(s.p95,16);assert.equal(s.p99,180);
  assert.equal(s.physicsSteps,5);assert.equal(s.droppedSimS,.12);
  p.resetFrameStats();assert.equal(p.frameStats().frames,0);assert.equal(p.frameStats().droppedSimS,0);
});

test("skipped rAFs stay out of the frame percentiles (#10639 P2)", () => {
  const { PerfGov: p } = makeGov();
  p.resetFrameStats();
  for (let i = 0; i < 200; i++) { p.tick(8.33, false); p.tick(16.67, true); }
  const s = p.frameStats();
  assert.equal(s.frames, 200, "frames counts drawn intervals only");
  assert.equal(s.p50, 16.67, "a skipped rAF's vsync interval is not a frame cost");
  assert.equal(s.p95, 16.67);
});

test("frameStats is repeatable and reads a scratch copy (#10639 P3)", () => {
  const { PerfGov: p } = makeGov();
  p.resetFrameStats();
  for (let i = 0; i < 2100; i++) p.tick(10 + (i * 7) % 13);
  const a = p.frameStats(), b = p.frameStats();
  assert.deepEqual(b, a, "two successive calls return identical values");
  assert.equal(a.frames, 2048, "the window is bounded");
  p.tick(500);
  assert.equal(p.frameStats().maxMs, 500, "sorting the scratch did not reorder the ring");
});

test("the recovery hold is wall-clock: the same seconds at 60, 120 and 144 Hz", () => {
  // The holds, backoff and cooldowns were FRAME counts translated into seconds
  // at 60 fps: a 144 Hz display ran the 10 s recovery hold in ~4 s. A heavy
  // opening (frames cost 30 ms whatever the panel can show — a slow device is
  // slow) drives a cut; then clean frames at the panel's own rate must restore
  // full scale after the SAME wall time. (A 30 Hz panel is not in this list on
  // purpose: its clean 33 ms frames are indistinguishable from load, and the
  // externally-capped test above pins that it is never degraded in the first
  // place.)
  const restoreAfterS = (hz) => {
    const { PerfGov, scale } = makeGov();
    feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 30 * scale()), 700);   // ~20 s of load
    assert.ok(scale() < 1, `${hz} Hz: the opening must cut something`);
    const dt = 1000 / hz;
    let frames = 0;
    while (scale() < 1 && frames < 60 * hz) { PerfGov.tick(dt); frames++; }
    assert.equal(scale(), 1, `${hz} Hz: clean frames must restore full scale`);
    return frames * dt / 1000;
  };
  const t60 = restoreAfterS(60), t120 = restoreAfterS(120), t144 = restoreAfterS(144);
  for (const [hz, t] of [[60, t60], [120, t120], [144, t144]])
    assert.ok(t >= 10, `${hz} Hz restored after ${t.toFixed(1)} s — the 10 s hold must run its course`);
  // What remains of the spread is the frame-counted part on purpose: the
  // 45-frame evaluation cadence and the 30/90-frame verify windows are EMA
  // settling spans (0.75 s / 1.5 s at 60 Hz, 0.3 s / 0.6 s at 144 Hz). The
  // frame-counted holds this replaced put 144 Hz at ~0.4x of 60 Hz here.
  const spread = Math.max(t60, t120, t144) - Math.min(t60, t120, t144);
  assert.ok(t144 > 0.8 * t60, `144 Hz must not recover in frames: ${t144.toFixed(1)} s vs ${t60.toFixed(1)} s at 60 Hz`);
  assert.ok(spread < 5, `restore times must agree in wall time: 60 Hz ${t60.toFixed(1)} s, 120 Hz ${t120.toFixed(1)} s, 144 Hz ${t144.toFixed(1)} s`);
});

test("a lap with one heavy section must not cost a render-target realloc every few seconds", () => {
  // THE REPORT THIS EXISTS FOR: "it lags every few seconds". Every circuit has
  // a stretch that costs more than the rest of the lap — a long straight with
  // the whole city in frame, a stadium section, the pit wall. The governor saw
  // that stretch as a device missing its budget and cut the render scale; it
  // saw the rest of the lap as headroom and climbed back, in several +0.06
  // steps; and the next lap did it again. EVERY ONE of those moves reallocates
  // the whole HDR/bloom/SSAO/god-ray target set (setRenderScale -> resize ->
  // createTargets), which this file's header already calls "a visible hitch".
  //
  // Measured against the real tick() with the code as it was: 30 reallocations
  // in a 300 s race, a median 8.1 s apart, clustering at 4.7 s — and the scale
  // ended back at 1.0, so every one of them bought exactly nothing. That is the
  // player's "every few seconds", generated by the component whose whole job is
  // to keep frames smooth.
  //
  // Two things fixed it and both are asserted here by their EFFECT, not their
  // internals: a cut that undoes a climb still on probation costs the same
  // doubling patience a refused climb does, and a cut REMEMBERS the scale that
  // missed, so the ladder stops climbing back into it.
  const { PerfGov, scale } = makeGov();
  let t = 0, reallocs = 0;
  const at = [];
  const mark = () => { at.push(t / 1000); reallocs++; };
  // Wrap the fake renderer's accept so an accepted change — the reallocation —
  // is what gets counted, not a request the 0.02 dead zone rejected.
  let last = scale();
  const step = () => {
    // 8 s of a 35 s lap costs 26 ms at full scale; the rest costs 13 ms. Both
    // are coupled to the scale, because resolution really does buy frame time
    // here — otherwise the causal check would (correctly) revert every cut and
    // there would be no cycle to measure.
    const dt = Math.max(16.7, ((t / 1000) % 35 < 8 ? 26 : 13) * scale());
    PerfGov.tick(dt);
    t += dt;
    if (scale() !== last) { last = scale(); mark(); }
  };
  while (t < 300000) step();

  assert.ok(reallocs <= 6,
    `a 300 s race on an ordinary circuit took ${reallocs} render-target reallocations (was 30): ${at.map((x) => x.toFixed(1)).join(", ")}`);
  // The SPACING is the symptom, not the count: six reallocations spread over
  // five minutes is invisible, six inside ten seconds is the complaint. Ignore
  // the opening pair — settling on a scale at the start of a race is the
  // governor doing its job — and require the rest to be minutes apart.
  const gaps = at.slice(1).map((x, i) => x - at[i]);
  const late = gaps.slice(1);
  assert.ok(late.every((g) => g > 20),
    `after the opening settle, no two reallocations may land within 20 s: gaps ${late.map((g) => g.toFixed(1)).join(", ")}`);
});

test("a genuine recovery still gets ALL its resolution back, ceiling or not", () => {
  // The other side of the ceiling. It is a measurement, so it has to expire:
  // a device that was slower for one stretch — a rain squall, a full field on
  // lap one, a thermal excursion that passed — must climb back to full, or the
  // fix above would just be the one-way door the RESTORE_UNDER post-mortem in
  // js/perf/governor.js's header was written to close. UNBROKEN headroom is the
  // discriminator: the quiet part of a lap is shorter than CLIMB_SURVIVE_MS,
  // a device that actually recovered stays quiet indefinitely.
  const { PerfGov, scale } = makeGov();
  feed(PerfGov, (i) => (i % 20 === 0 ? 10 : 30 * scale()), 1200);
  assert.ok(scale() < 1, "the heavy stint must cut something first");
  feed(PerfGov, () => 16.7, 6000);   // 100 s of flawless frames
  assert.equal(scale(), 1, "a device that genuinely recovered must reach full resolution again");
});

test("a device slow ONLY at full resolution settles, instead of re-probing it every few seconds", () => {
  // THE SHAPE THE FIRST ATTEMPT MISSED, and the commonest one there is: the
  // frame holds the budget at 0.9 and misses it at 1.0. This file's header
  // already names it — "a phone on GRAPHICS: HIGH ... sits right at that edge".
  //
  // The first version of the ceiling stored "nothing refused yet" as 1 and
  // tested it with `>= 1`, so a cut FROM full scale — which is where a first
  // cut almost always comes from — wrote a cap that was indistinguishable from
  // no cap at all. The ladder climbed straight back into the resolution that
  // had just missed, got cut, and repeated: byte-identical reallocation
  // timestamps to the unfixed governor. The sentinel is Infinity now, which no
  // cut and no refused climb can produce.
  //
  // Asserted on SPACING first, because that is the symptom. The unfixed
  // governor puts 7 reallocations in the opening minute (1.0, 11.3, 16.0,
  // 21.1, 31.3, 36.4, 56.4 s); a governor that keeps the measurement puts 3
  // (1.0, 31.6, 36.6 s) and then backs off to 30 s, 41 s, 81 s between probes.
  const { PerfGov, scale } = makeGov();
  let t = 0, last = scale();
  const at = [];
  while (t < 300000) {
    // 0.9 holds; 1.0 misses by 6 ms. Nothing else about the device changes.
    const dt = Math.max(16.7, scale() >= 0.99 ? 22.7 : 16.7);
    PerfGov.tick(dt); t += dt;
    if (scale() !== last) { last = scale(); at.push(t / 1000); }
  }
  const opening = at.filter((x) => x <= 60).length;
  assert.ok(opening <= 4,
    `the opening minute took ${opening} render-target reallocations (unfixed: 7) at ${at.filter((x) => x <= 60).map((x) => x.toFixed(1)).join(", ")} s`);
  assert.ok(at.length <= 10,
    `a 300 s race took ${at.length} reallocations (unfixed: 12): ${at.map((x) => x.toFixed(1)).join(", ")}`);
  // And the ceiling must actually bite: the scale that missed is never
  // re-entered until the probe window has run, so the first cut has to hold.
  assert.ok(at.length >= 2 && at[1] - at[0] > 25,
    `the cut must hold for the probe window before anything climbs again: first two at ${at.slice(0, 2).map((x) => x.toFixed(1)).join(", ")} s`);
});

test("a load that STEPS does not buy a reallocation every few seconds", () => {
  // THE "LAG SPIKE EVERY FEW SECONDS" CASE, measured 2026-09-22. Every scale
  // change reallocates all HDR/bloom targets, and on TLX tlx-post.js disposes
  // each texture and the depth texture first, so the node renderer rebuilds the
  // post chain's bind groups too — a visible hitch either way.
  //
  // Steady load never degrades, and neither does a smooth swing: _floorMs is
  // DERIVED, so it rises to meet sustained cost (simulated over ten minutes the
  // EMA came within 1.1 ms of the threshold and never crossed it). What the old
  // code could not handle was load that STEPS faster than the floor estimator
  // adapts — a restart with the field bunched, rain arriving, a pile-up
  // spawning debris. That produced 35-83 scale changes per ten minutes with
  // gaps of 1-5 s.
  //
  // The fix is a confirmation: a REPEAT cut needs the condition on two
  // consecutive evaluations. The first cut of a race stays prompt, because the
  // "slow from lights-out" window above is only about two evaluations wide.
  const { PerfGov, scale } = makeGov();
  PerfGov.sentinelArm(true);
  let prev = scale(), changes = 0;
  // Five heavy seconds in every thirty, for three minutes. The step is 6 ms:
  // real, but nothing like an overloaded device — exactly the case where the
  // governor should settle instead of hunting.
  for (let f = 0; f < 36000; f++) {
    const heavy = (f % 1800) < 300;
    PerfGov.tick(10 + 6 * scale() * scale() + (heavy ? 6 : 0));
    if (scale() !== prev) changes++;
    prev = scale();
  }
  // MEASURED BOTH SIDES over this exact window: 49 scale changes on the code
  // immediately before the fix, 15 after. The bound sits between them with room
  // either way — a three-minute window was tried first and rejected because the
  // pre-fix run scored 14 against a <= 14 bound, i.e. the test passed on the
  // broken code. A regression test that its own bug would not have failed is
  // worse than none.
  assert.ok(changes <= 25,
    `a 6 ms transient must not buy a reallocation every few seconds: ${changes} in 600 s`);
});

test("one short or negative frame sample (pause -> resume stamps) must not collapse the frame floor into a spurious step-down", () => {
  // bug-hunt 2026-10-09 4.1. setPaused(false) stamps lastFrame = performance.now() inside a
  // handler, so the NEXT rAF stamp can be earlier and tickBody feeds a raw dt <= 0. tick()
  // guarded only the history write: the sample still entered the EMA and the derived floor,
  // the floor dropped by (dt - floor) * FLOOR_DOWN_A, every healthy frame then read as
  // "over budget", and the governor cut the render scale (and then reverted it, leaving the
  // lever disabled for the session). Repro: scratchpad/gov-sim.cjs (setRenderScale(0.9) at frame 134).
  for (const bad of [-8, -5, -3, 0, NaN]) {
    const { PerfGov, scale } = makeGov();
    PerfGov.sentinelArm(true);
    let lowest = 1;
    for (let f = 0; f < 400; f++) {
      PerfGov.tick(f === 100 ? bad : 16.7);
      lowest = Math.min(lowest, scale());
    }
    assert.equal(lowest, 1, `a ${bad} ms sample must not trigger a render-scale step-down`);
    assert.ok(Math.abs(PerfGov.floorMs() - 16.7) < 0.5, `the floor stays on the healthy cadence (${PerfGov.floorMs()}) after a ${bad} ms sample`);
  }
});


test("preset changes expire scale attribution while keeping provisional resolution and no-op semantics", () => {
  for (const [from, to] of [[0, 4], [4, 0]]) {
    for (const prev of [1, 0.8]) {
      const { PerfGov, scale } = makeGov();
      PerfGov.setUserTier(from);
      feed(PerfGov, () => 33.3, 45);
      const chosen = scale();
      const pending = { kind: "scale", prev, ema: 33.3 };
      PerfGov.testSetPending(pending);
      PerfGov.setUserTier(from);
      assert.strictEqual(PerfGov.testPending(), pending, "same preset keeps pending attribution");
      PerfGov.setUserTier(to);
      assert.equal(PerfGov.testPending(), null, "both scale directions lose the old regime baseline");
      assert.equal(scale(), chosen, "preset invalidation does not write resolution");
      feed(PerfGov, () => 33.3, 60);
      assert.equal(scale(), chosen, "existing cooldown protects the provisional scale while evidence settles");
    }
  }
});

// ---------------------------------------------------------------------------
// REPLAYS: the real governor.js AND the real render-rate.js, driven the way
// js/game.js tickBody() drives them — PerfGov.tick(rafMs, RenderRate.drew())
// at the top of the rAF, RenderRate.observe() + gate() further down. `rafFn`
// returns the next rAF interval from (frame, scale, previousRafDrew), so a
// drawn frame's cost can decide the interval after it, as on a device.
const RR_SRC = fs.readFileSync(path.join(ROOT, "js/perf/render-rate.js"), "utf8");
function replay(rate, rafFn, n, { legacy = false, mobile = true, desktopTarget = "display" } = {}) {
  const mem = { "apex26.renderRate": rate, "apex26.desktopFpsTarget": desktopTarget };
  globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  const RenderRate = eval(RR_SRC + ";RenderRate");
  RenderRate.init({ isMobile: mobile });
  let scale = 1, moves = 0, futileSeen = false, wall = 0, slowWall = 0;
  PerfGov.init({ isMobile: mobile, getRenderScale: () => scale,
    setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (Math.abs(s - scale) < SCALE_EPS) return false; scale = s; moves++; return true; } });
  PerfGov.sentinelArm(true);
  let drew = true;
  for (let i = 0; i < n; i++) {
    const ms = rafFn(i, scale, drew);
    wall += ms; if (wall > 10000 && ms > 25) slowWall += ms;
    if (legacy) PerfGov.tick(ms); else PerfGov.tick(ms, RenderRate.drew());
    RenderRate.observe(ms);
    drew = RenderRate.gate(ms / 1000, ms, false, true);
    futileSeen = futileSeen || PerfGov.scaleFutile();
  }
  return { scale, moves, tier: PerfGov.tier(), autoShed: PerfGov.autoShed(), floor: PerfGov.floorMs(), ema: PerfGov.fpsEMA(),
    futileSeen, slowShare: slowWall / Math.max(1, wall - 10000) };
}
// Vsync quantisation at 60 Hz: a frame costing c ms presents at the next 16.67 multiple.
const quantised = (cost) => (i, s) => Math.max(1, Math.ceil(cost(s) / 16.667 - 1e-9)) * 16.667;
const fill = (c) => (s) => c * (0.4 + 0.6 * s * s);   // 40 % fixed cost, 60 % scales with pixels

test("replay A: a 120 Hz phone drawing every second rAF is judged on drawn frames (was 4 moves, floor 8.9)", () => {
  // The interval after a DRAWN rAF overruns one 8.3 ms vsync (16.7), the one
  // after a skipped rAF is the bare 8.3. Judged together, the floor sank to the
  // fast cadence and a steady draw read as over budget.
  for (const raf of [(i) => (i & 1 ? 16.67 : 8.33), (i, s, drew) => (drew ? 16.67 : 8.33)]) {
    const r = replay("half", raf, 7200);
    assert.equal(r.moves, 0, `no reallocation for a steady draw cadence (${JSON.stringify(r)})`);
    assert.equal(r.scale, 1); assert.equal(r.tier, 0); assert.equal(r.autoShed, 0);
  }
  const old = replay("half", (i, s, drew) => (drew ? 16.67 : 8.33), 7200, { legacy: true });
  // The un-gated feed still sinks the floor to the fast cadence; since #7402 the half-cadence
  // draw budget (2 x vsync) keeps that sunk floor from cutting scale, so it no longer moves.
  assert.ok(old.floor < 10, `the un-gated feed still shows the defect (${JSON.stringify(old)})`);
  assert.equal(old.moves, 0, "the cadence budget absorbs it");
});

test("replay B: the opt-in \"30\" tier on a 60 Hz phone never sheds (was 10 moves, tier 4)", () => {
  // A drawn frame costing over 16.7 ms presents at 33.3; the credit pacing then
  // draws every rAF, so this is the Low Power Mode shape and gets exactly its
  // treatment: the race-start probe (one cut, one bigger cut, a revert), no shed.
  const r = replay("30", (i, s, drew) => (drew ? 33.33 : 16.67), 3600);
  assert.equal(r.scale, 1); assert.equal(r.tier, 0); assert.equal(r.autoShed, 0);
  assert.ok(r.moves <= 3, `bounded race-start probe only (${r.moves})`);
  assert.ok(Math.abs(r.floor - 33.3) < 0.5, `floor converges on the 30 fps cadence (${r.floor})`);
  // The cheap tiers at 60 and 120 Hz: credit pacing draws some rAFs back to
  // back, so a summed drawn-to-drawn interval would jitter by a vsync; judged
  // per drawn frame they read as healthy.
  for (const [rate, ms] of [["45", 16.67], ["30", 16.67], ["45", 8.33], ["30", 8.33]]) {
    const t = replay(rate, () => ms, 3600);
    assert.equal(t.moves, 0, `tier ${rate} at ${ms} ms: ${JSON.stringify(t)}`); assert.equal(t.autoShed, 0);
  }
});

test("no frame skipped: tick(ms) and tick(ms, true) take identical decisions", () => {
  const raf = (i, s) => (i < 600 ? 16.67 : Math.max(16.67, 22 * (0.4 + 0.6 * s * s)));   // replay D
  const a = replay("off", raf, 7200, { legacy: true }), b = replay("off", raf, 7200);
  assert.deepEqual(b, a);
  assert.equal(a.moves, 7); assert.ok(Math.abs(a.scale - 0.9) < 1e-9);   // today's D outcome, unchanged
  const c = replay("half", () => 8.33, 7200);                              // replay C: cheap half-rate
  assert.equal(c.moves, 0); assert.equal(c.scale, 1);
});

test("replay Eq/Eq2: a vsync-quantised fill-bound phone crosses to 60 fps (was scale 1, floor 33.3)", () => {
  // 22 / 20 ms at full res present at 33.3; a 0.1 cut still presents at 33.3,
  // so the small step read as futile. The one bigger probe crosses the quantum.
  for (const c of [22, 20]) {
    const r = replay("off", quantised(fill(c)), 7200);
    assert.ok(r.floor < 17.5 && r.ema < 18, `settles on the 16.7 ms quantum (c=${c}: ${JSON.stringify(r)})`);
    assert.ok(r.scale >= 0.6 && r.scale < 1, `at a scale that holds 60 (c=${c}: ${r.scale})`);
    assert.equal(r.tier, 0, "resolution alone accounts for it");
    // Bounded: settled within five moves, then the ceiling's designed
    // re-measure (30 s, then the doubling refused-climb patience). Was <= 10
    // while the probe stopped at half the pixels (9 moves); the probe now goes
    // to the 0.5 floor and the verified climb takes two more moves back up.
    assert.ok(r.moves <= 12, `bounded moves (c=${c}: ${r.moves})`);
    assert.ok(r.slowShare < 0.15, `after 10 s, under 15 % of wall time at 30 fps (c=${c}: ${r.slowShare.toFixed(3)})`);
  }
});

test("replay Eq4: a fill-bound phone that half the pixels cannot cross still reaches 60 fps (was scale 1, floor 33.3)", () => {
  // 40 % fixed cost: at c = 24-30 ms the half-pixel probe (0.707) still costs
  // over 16.7 ms and presents at 33.3, so the old probe declared the lever
  // futile and the phone sat at 30 fps where 0.5-0.7 holds 60. Each case must
  // settle at a scale within one climb step of the best one that holds 60.
  for (const c of [24, 26, 28, 30]) {
    const best = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5].find((s) => fill(c)(s) <= 16.667);
    const r = replay("off", quantised(fill(c)), 7200);
    assert.ok(r.floor < 17.5, `settles on the 16.7 ms quantum (c=${c}: ${JSON.stringify(r)})`);
    assert.ok(fill(c)(r.scale) <= 16.667 && r.scale >= best - 0.1, `holds 60 near the best scale ${best} (c=${c}: ${r.scale})`);
    assert.equal(r.tier, 0, "resolution alone accounts for it");
    assert.ok(r.moves <= 12, `bounded moves (c=${c}: ${r.moves})`);
    assert.ok(r.slowShare < 0.2, `after 10 s, under 20 % of wall time at 30 fps (c=${c}: ${r.slowShare.toFixed(3)})`);
  }
});

test("replay Eq3/LPM: when the bigger probe buys nothing too, the lever is futile and scale returns to 1", () => {
  for (const raf of [quantised(() => 18), () => 33.33]) {   // CPU-bound quantised; an external 30 fps cap
    const r = replay("off", raf, 7200);
    assert.ok(r.futileSeen, "the scale lever is declared futile");
    assert.equal(r.scale, 1, "sharpness is not traded for nothing");
    assert.equal(r.tier, 0); assert.equal(r.autoShed, 0);
    assert.ok(r.moves <= 3, `one cut, one bigger cut, one revert (${r.moves})`);
    assert.ok(Math.abs(r.floor - 33.3) < 0.5);
  }
});

// #15652: one race of a phone model whose frame time is a function of the tier and the scale; every step recorded.
const VERDICT = SRC.replace("strikes: () =>", "testCapped: () => _capKey !== null, strikes: () =>");
function phoneRace(ms, { n = 7200, auto = true, races = 1, preset = false, boost = 0, strikes = 0, mobile = true } = {}) {
  const mem = strikes ? { "apex26.crashStrikes": String(strikes), "apex26.crashStrikesBuild": "1" } : {};
  globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
  const g = eval(VERDICT + ";PerfGov");
  let scale = 1, dpr = 1.5;
  const steps = [];
  const gfx = { isMobile: mobile, getRenderScale: () => scale,
    setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (Math.abs(s - scale) < SCALE_EPS) return false; scale = s; steps.push("scale"); return true; } };
  if (preset) gfx.setDprPreset = (v) => { const d = v > 0 ? v : 1.5; if (d === dpr) return false; dpr = d; steps.push("dpr" + d); return true; };
  if (boost) { gfx.getDprBoost = () => boost; gfx.setDprBoost = (v) => { if (v === boost) return false; boost = v; steps.push("boost" + v); return true; }; }
  g.init(gfx); g.setAutoRes(auto);
  let maxFloor = 0, tiersBeforeVerdict = null;
  const seen = new Set(), at = [];
  const run = (fn, count) => {
    for (let i = 0; i < count; i++) {
      const was = g.autoTier();
      g.tick(fn({ i, tier: g.autoTier(), scale, dpr }));
      if (g.autoTier() !== was) steps.push("tier" + g.autoTier());
      seen.add(g.autoTier()); maxFloor = Math.max(maxFloor, g.floorMs());
      if (tiersBeforeVerdict === null && g.testCapped()) tiersBeforeVerdict = [...seen];
    }
  };
  for (let r = 0; r < races; r++) { at.push(steps.length); g.sentinelArm(true); run(ms, n); }
  return { g, run, steps, at, seen: () => [...seen], scale: () => scale, setScale: (v) => { scale = v; }, dpr: () => dpr, tier: () => g.autoTier(), capped: () => g.testCapped(), maxFloor: () => maxFloor, tiersBeforeVerdict };
}

test("#15652: AUTO at a steady 33.3 or 26 ms that only an effects tier helps ends with that tier turned down", () => {
  for (const slow of [CAP, 26]) for (const need of [1, 2, 3, 4]) {
    const r = phoneRace(({ tier }) => (tier >= need ? 1000 / 60 : slow));
    const tag = `${slow.toFixed(1)} ms, tier ${need}`;
    assert.equal(r.tier(), need, tag);
    assert.equal(r.scale(), 1, tag + ": the sharpness that bought nothing came back");
    assert.equal(r.capped(), false, tag + ": no 30 Hz verdict");
    assert.ok(r.g.floorMs() < 17.5, tag + ": the budget stays 60 fps");
  }
});

test("#15652: a clock really held at 30 Hz gets all its quality back, and the verdict waits for both ladders", () => {
  const r = phoneRace(() => CAP);
  assert.deepEqual([r.scale(), r.tier(), r.g.autoShed()], [1, 0, 0]);
  assert.equal(r.capped(), true);
  assert.deepEqual(r.tiersBeforeVerdict, [0, 1, 2, 3, 4], "every tier was tried before the verdict");
  const before = r.steps.length;
  r.g.sentinelArm(true); r.run(() => CAP, 3000);
  assert.equal(r.steps.length, before, "the next race changes nothing");
});

test("#15652: a tier hold means the effects were not tried, so no 30 Hz verdict", () => {
  const r = phoneRace(() => CAP, { n: 0 });
  r.g.setTierHold(true);
  r.run(() => CAP, 3000);
  assert.deepEqual([r.capped(), r.scale(), r.tier()], [false, 1, 0]);
});

test("#15652: a steady 50 ms is overload: what was turned down stays down and 50 is never the budget", () => {
  for (const auto of [true, false]) {
    const r = phoneRace(() => 50, { auto, races: 2 });
    assert.ok(r.maxFloor() <= CAP + 1e-9, `auto ${auto}: budget reached ${r.maxFloor()}`);
    assert.deepEqual([r.tier(), r.scale(), r.capped()], [4, auto ? 0.5 : 1, false]);
    // The load ends: quality that was held on no proof of helping comes back, on a 60 Hz and a 30 Hz clock.
    for (const calm of [1000 / 60, CAP]) {
      const e = phoneRace(() => 50, { auto, n: 3000 });
      e.run(() => calm, 14400);
      assert.deepEqual([e.tier(), e.scale()], [0, 1], `auto ${auto}, calm ${calm.toFixed(1)}`);
    }
  }
});

test("#15652: a phone whose crash floor already shed every effect drops to the smallest scale at 50 ms", () => {
  const r = phoneRace(() => 50, { strikes: 2 });
  assert.deepEqual([r.g.tierFloor(), r.scale()], [4, 0.5]);
});

test("#15652: a restart in the middle of the effects trial takes the trial back", () => {
  for (const auto of [true, false]) {
    const r = phoneRace(() => CAP, { auto, n: 0 });
    let i = 0;
    while (r.tier() < 3 && i++ < 3000) r.run(() => CAP, 1);
    assert.equal(r.tier(), 3, "precondition: mid-ladder");
    r.g.sentinelArm(true);
    assert.deepEqual([r.tier(), r.g.autoShed()], [0, 0]);
    r.run(() => CAP, 7200);
    assert.deepEqual([r.tier(), r.scale(), r.capped()], [0, 1, true]);
  }
});

test("#15652: once overload sheds came back, a later race on a pinned phone is held at its limit again", () => {
  const r = phoneRace(() => 50, { auto: false, n: 3000 });
  r.run(() => 1000 / 60, 14400);
  assert.equal(r.tier(), 0, "precondition: all back");
  r.g.sentinelArm(true);
  r.run(({ tier }) => (tier >= 1 ? 30 : 40), 9000);
  const held = r.tier();
  assert.ok(held >= 1);
  r.run(() => 30, 6000);
  assert.equal(r.tier(), held, "30 ms on a pinned phone is its limit, not headroom (#7500 row 2)");
});

test("#15652: a desktop on AUTO at a steady 26 ms tries its effects too, and reverts what did not help", () => {
  const helped = phoneRace(({ tier }) => (tier >= 2 ? 1000 / 60 : 26), { mobile: false, n: 1200 });
  assert.deepEqual([helped.tier(), helped.scale()], [2, 1]);
  const none = phoneRace(() => 26, { mobile: false });
  assert.deepEqual([none.tier(), none.scale(), none.capped()], [0, 1, false]);
  assert.ok(none.steps.length <= 8, "one pass over both ladders: " + none.steps);
});

// ---------------------------------------------------------------------------
// THERMAL DRIFT → RENDER RATE: the real governor.js + thermal-drift.js +
// render-rate.js, driven through tick(). ThermalDrift (opt-in via
// apex26.thermalDrift) only SAYS a step is due; the governor's response is
// what these pin: on a phone whose player never chose a render rate
// (mode "auto"), the first step caps the presented rate at 45 — a quarter
// less work per second, no quality traded — instead of a governor rung.
// An explicit player mode is never overridden, and without RenderRate the
// response is the governor rung exactly as before. Drift timing: 10 s
// windows of accumulated frame time, 1 warm + 6 baseline windows, then a
// windowed-p50 EMA that must clear baseline*1.12 (+1 ms) — so ~4300 ticks
// at 16.7 ms to baseline, then a sustained 20 ms until a step lands.
const TD_SRC = fs.readFileSync(path.join(ROOT, "js/perf/thermal-drift.js"), "utf8");
function makeThermalGov(rateMode, { withRate = true } = {}) {
  const mem = { "apex26.thermalDrift": "1" };
  if (rateMode) mem["apex26.renderRate"] = rateMode;
  globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  globalThis.window = { __APEX_BUILD: 1 };
  globalThis.ThermalDrift = eval(TD_SRC + ";ThermalDrift");
  // NOT a local named RenderRate: direct eval would hand the governor that
  // local (null on the withRate:false path) instead of the global binding a
  // classic script sees in production — the governor must resolve the real
  // globalThis.RenderRate, present or absent, exactly as shipped.
  let rr = null;
  if (withRate) {
    rr = eval(RR_SRC + ";RenderRate");
    globalThis.RenderRate = rr;
    rr.init({ isMobile: true });
  } else {
    delete globalThis.RenderRate;
  }
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = 1;
  PerfGov.init({ isMobile: true, getRenderScale: () => scale,
    setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (Math.abs(s - scale) < SCALE_EPS) return false; scale = s; return true; } });
  return { PerfGov, RenderRate: rr, scale: () => scale, mem };
}
function feedUntilDriftStep(PerfGov, slowMs, maxTicks) {
  feed(PerfGov, () => 16.7, 4300);   // warm window + baseline windows
  let i = 0;
  while (i < maxTicks && !(PerfGov.thermalDrift() && PerfGov.thermalDrift().steps > 0)) { PerfGov.tick(slowMs); i++; }
  return i;
}

test("thermal drift on an undecided phone caps the presented rate at 45 before touching quality", () => {
  const { PerfGov, RenderRate, scale, mem } = makeThermalGov(null);
  const used = feedUntilDriftStep(PerfGov, 20, 6000);
  assert.ok(PerfGov.thermalDrift().steps > 0, `a drift step must land (ticks used: ${used})`);
  assert.equal(RenderRate.state().mode, "45", "the first response is the render-rate cap, not a quality rung");
  assert.equal(scale(), 1, "no resolution was traded for a thermal step the rate cap answers");
  assert.equal(PerfGov.tier(), 0, "no feature tier was shed either");
  assert.equal(mem["apex26.renderRate"], undefined, "the engagement is session-only: the stored preference is untouched");
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
});

test("an explicit render-rate choice is never overridden by thermal drift", () => {
  const { PerfGov, RenderRate, scale } = makeThermalGov("30");
  const used = feedUntilDriftStep(PerfGov, 20, 6000);
  assert.ok(PerfGov.thermalDrift().steps > 0, `a drift step must land (ticks used: ${used})`);
  assert.equal(RenderRate.state().mode, "30", "the player's explicit 30 stays exactly as chosen");
  assert.ok(scale() < 1 || PerfGov.autoShed() > 0, "the governor rung answers instead, as it did before the wiring");
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
});

// The lift (#10535): a drift-set 45 returns to "auto" once the phone cools
// (the post-step EMA falls clearly under the hot post-step baseline) or at the
// next race start (resetFrameStats); a player's 45 is never lifted, and a
// re-heat after the lift steps down again no sooner than the cooldown minute.
const COOL_TICKS = Math.ceil(60000 / 16.7);
function heatAndCool(PerfGov, RenderRate) {
  feedUntilDriftStep(PerfGov, 20, 6000);
  assert.equal(RenderRate.state().mode, "45", "the drift step set 45");
  feed(PerfGov, () => 20, 3600);   // still hot: the post-step baseline locks on the hot frames
  assert.equal(RenderRate.state().mode, "45", "no lift while the phone is still hot");
  let i = 0;
  while (i < 12000 && RenderRate.state().mode === "45") { PerfGov.tick(16.7); i++; }
  return i;
}

test("thermal drift: a drift-set 45 lifts back to auto once the phone cools", () => {
  const { PerfGov, RenderRate } = makeThermalGov(null);
  const used = heatAndCool(PerfGov, RenderRate);
  assert.equal(RenderRate.state().mode, "auto", `cooled windows lift the cap (ticks: ${used})`);
  assert.equal(PerfGov.thermalDrift().steps, 1, "the lifted step still counts toward MAX_STEPS (bounded flapping)");
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
});

test("thermal drift: a race start lifts a drift-set 45", () => {
  const { PerfGov, RenderRate } = makeThermalGov(null);
  feedUntilDriftStep(PerfGov, 20, 6000);
  assert.equal(RenderRate.state().mode, "45");
  PerfGov.resetFrameStats();
  assert.equal(RenderRate.state().mode, "auto", "the next race starts uncapped");
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
});

test("thermal drift: a bench reset keeps ThermalDrift; the race-start reset clears it (#10639 P1)", () => {
  const { PerfGov, RenderRate } = makeThermalGov(null);
  feedUntilDriftStep(PerfGov, 20, 6000);
  assert.equal(RenderRate.state().mode, "45");
  const before = JSON.stringify(PerfGov.thermalDrift());
  PerfGov.resetFrameHistory();
  assert.equal(PerfGov.frameStats().frames, 0, "the bench reset clears the history");
  assert.equal(JSON.stringify(PerfGov.thermalDrift()), before, "the bench reset leaves ThermalDrift unchanged");
  assert.equal(RenderRate.state().mode, "45", "a bench window does not lift the drift cap");
  PerfGov.resetFrameStats();
  assert.equal(RenderRate.state().mode, "auto", "the race-start reset still clears it");
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
});

test("thermal drift: a player-set 45 is never lifted", () => {
  const stored = makeThermalGov("45");
  feedUntilDriftStep(stored.PerfGov, 20, 6000);
  feed(stored.PerfGov, () => 20, 3600); feed(stored.PerfGov, () => 16.7, 12000);
  assert.equal(stored.PerfGov.thermalDrift().recovered, true, "the phone did cool: a lift was on offer and refused");
  stored.PerfGov.resetFrameStats();
  assert.equal(stored.RenderRate.state().mode, "45", "the stored 45 is the player's word");
  // A player picking 45 at run time, even over a drift-set 45, owns it from then on.
  const { PerfGov, RenderRate } = makeThermalGov(null);
  feedUntilDriftStep(PerfGov, 20, 6000);
  assert.equal(RenderRate.state().drift, true);
  RenderRate.setMode("45");
  feed(PerfGov, () => 20, 3600); feed(PerfGov, () => 16.7, 12000);
  assert.equal(PerfGov.thermalDrift().recovered, true);
  PerfGov.resetFrameStats();
  assert.equal(RenderRate.state().mode, "45", "the run-time choice is the player's too");
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
});

test("thermal drift: a re-heat after the lift steps down again, no sooner than the cooldown", () => {
  const { PerfGov, RenderRate } = makeThermalGov(null);
  heatAndCool(PerfGov, RenderRate);
  assert.equal(RenderRate.state().mode, "auto");
  assert.equal(PerfGov.thermalDrift().cooling, true, "the lift starts the cooldown");
  // Hot again at once: nothing steps inside the cooldown minute.
  const quick = makeThermalGov(null);
  heatAndCool(quick.PerfGov, quick.RenderRate);
  for (let k = 0; k < COOL_TICKS; k++) {
    quick.PerfGov.tick(24);
    assert.equal(quick.RenderRate.state().mode, "auto", `no re-step inside the cooldown (tick ${k})`);
  }
  // A real re-heat after the cool re-baseline steps down again.
  let n = 0;
  while (n < 4300 && RenderRate.state().mode === "auto") { PerfGov.tick(16.7); n++; }   // re-baseline on the cool frames
  while (n < 12000 && RenderRate.state().mode === "auto") { PerfGov.tick(20); n++; }    // re-heat
  assert.equal(RenderRate.state().mode, "45", `the re-heat steps down again (ticks: ${n})`);
  assert.ok(n >= COOL_TICKS, `not sooner than the cooldown minute (ticks: ${n} >= ${COOL_TICKS})`);
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
});

test("without RenderRate the drift response is the governor rung, unchanged", () => {
  const { PerfGov, scale } = makeThermalGov(null, { withRate: false });
  const used = feedUntilDriftStep(PerfGov, 20, 6000);
  assert.ok(PerfGov.thermalDrift().steps > 0, `a drift step must land (ticks used: ${used})`);
  assert.ok(scale() < 1 || PerfGov.autoShed() > 0, "driftStep's rung moved, exactly the pre-wiring behaviour");
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
});

// RESOLUTION MAX (#5222): the DPR boost is a pinned choice (autoRes off) that the frame budget can still take back.
function makeGovMax({ thermal = false } = {}) {
  const mem = thermal ? { "apex26.thermalDrift": "1" } : {};
  globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  globalThis.window = { __APEX_BUILD: 1 };
  if (thermal) globalThis.ThermalDrift = eval(TD_SRC + ";ThermalDrift");
  delete globalThis.RenderRate;
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = 1, boost = 3;
  const calls = [];
  PerfGov.init({ isMobile: true, getRenderScale: () => scale,
    setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (s === scale) return false; scale = s; return true; },
    getDprBoost: () => boost, setDprBoost: (n) => { calls.push(n); if (n === boost) return false; boost = n; return true; } });
  PerfGov.setAutoRes(false);   // MAX pins the scale at 1.0, like HIGH
  return { PerfGov, scale: () => scale, boost: () => boost, calls };
}

test("RESOLUTION MAX: a phone that holds its budget keeps the DPR boost for the whole race", () => {
  const { PerfGov, boost, calls } = makeGovMax();
  feed(PerfGov, () => 16.7, 6000);
  assert.deepEqual([boost(), calls, PerfGov.tier()], [3, [], 0]);
});

test("RESOLUTION MAX: a missed budget sheds the DPR boost first, once, before any feature rung", () => {
  const { PerfGov, scale, boost, calls } = makeGovMax();
  feed(PerfGov, () => 16.7, 600);
  let i = 0;
  while (i < 3000 && boost() > 0) { PerfGov.tick(26); i++; }
  assert.deepEqual([boost(), calls, scale(), PerfGov.tier(), PerfGov.autoShed()], [0, [0], 1, 0, 0], `shed after ${i} slow frames`);
  feed(PerfGov, () => 16.7, 6000);
  assert.deepEqual([boost(), calls], [0, [0]], "never restored by the governor: the player re-picks MAX");
});

test("RESOLUTION MAX: a tier hold keeps the DPR boost over budget; released, the same load sheds it (#15642)", () => {
  const { PerfGov, boost, calls } = makeGovMax();
  PerfGov.setTierHold(true);
  feed(PerfGov, () => 16.7, 600);
  feed(PerfGov, () => 26, 3000);
  assert.deepEqual([boost(), calls], [3, []]);
  PerfGov.setTierHold(false);
  feed(PerfGov, () => 16.7, 600);
  feed(PerfGov, () => 26, 3000);
  assert.equal(boost(), 0);
});

test("RESOLUTION MAX: a thermal drift step takes the DPR boost back before resolution or features", () => {
  const { PerfGov, scale, boost, calls } = makeGovMax({ thermal: true });
  const used = feedUntilDriftStep(PerfGov, 20, 6000);
  assert.ok(PerfGov.thermalDrift().steps > 0, `a drift step must land (ticks used: ${used})`);
  assert.deepEqual([boost(), calls, scale(), PerfGov.tier()], [0, [0], 1, 0]);
  delete globalThis.ThermalDrift;
});

test("software garage preview sheds render scale on SwiftShader and restores", () => {
  // Drive the real begin/end pair (no race scale chosen yet, so the garage
  // intro bay is the one place that sheds) and watch the renderer's scale.
  const { governor, gfx, sets, scale } = raceScaleGov({ softwareGL: true, scale0: 1 });
  gfx.envProbeOptOut = true;
  governor.init(gfx);
  governor.softwareGaragePreviewBegin(gfx);
  assert.equal(scale(), 0.55, "SwiftShader garage preview sheds fill rate to 0.55");
  assert.equal(governor.softwareGaragePreviewActive, true, "the bay pauses probe capture");
  governor.softwareGaragePreviewBegin(gfx);
  assert.deepEqual(sets, [0.55], "a second begin does not overwrite the saved scale");
  governor.softwareGaragePreviewEnd(gfx);
  assert.equal(scale(), 1, "end restores the scale the player had before the preview");
  assert.equal(governor.softwareGaragePreviewActive, false, "the bay releases its pause");
  assert.equal(gfx.envProbeOptOut, true, "the backend retains its own opt-out");
  assert.deepEqual(sets, [0.55, 1]);
  for (const s of sets) assert.ok(s >= 0.55 && s <= 1, `every scale written stays in [0.55, 1], got ${s}`);
  governor.softwareGaragePreviewEnd(gfx);
  assert.deepEqual(sets, [0.55, 1], "a second end is a no-op");

  // A scale already at or below 0.55 is left alone, and so is hardware.
  const low = raceScaleGov({ softwareGL: true, scale0: 0.5 });
  low.governor.init(low.gfx);
  low.governor.softwareGaragePreviewBegin(low.gfx);
  low.governor.softwareGaragePreviewEnd(low.gfx);
  assert.deepEqual(low.sets, [], "never raises a scale that is already below the preview shed");
  const hw = raceScaleGov({ softwareGL: false });
  hw.governor.init(hw.gfx);
  hw.governor.softwareGaragePreviewBegin(hw.gfx);
  hw.governor.softwareGaragePreviewEnd(hw.gfx);
  assert.deepEqual(hw.sets, [], "hardware GL keeps its scale through the preview");
});

// ---- A MODELLED VSYNC-LOCKED PHONE (docs/notes/PHONE-PERF-HUNT-2026-11-09.md §3) -------------------------------
// The shipped tick() against a device model: a frame costs (base + fill x scale^2) x (1 - tierSave x tier) ms and is
// shown on the next refresh, so 17 ms of work reads as 33.3 ms, as on a 60 Hz phone. The ms are the model's; the
// decisions (where the scale and tier end, what the governor gives up on) are the governor's. These pin the note's
// table: a governor change that moves a row must update the note with it.
const PHONE_MODES = { low: { scale: 0.5, auto: false }, med: { scale: 0.75, auto: false }, high: { scale: 1, auto: false }, auto: { scale: 1, auto: true } };

// One race on the modelled device. Returns where the governor ended and every step it took.
function phoneReplay({ base, fill, mode = "med", seconds = 120, hz = 60, tierSave = 0.06, heavy = null }) {
  const m = PHONE_MODES[mode]; if (!m) throw new Error("mode wants low|med|high|auto, got " + mode);
  const kv = new Map(), quiet = { info() {}, warn() {}, debug() {}, error() {} };
  const ctx = vm.createContext({ document: { getElementById: () => null, hidden: false }, Log: quiet, performance, setTimeout, clearTimeout,
    GameStore: { store: { raw: (k) => (kv.has(k) ? kv.get(k) : null), rawSet: (k, v) => kv.set(k, v), rawDel: (k) => kv.delete(k), get: (k, d) => d, set() {} } } });
  const G = vm.runInContext(SRC + ";PerfGov", ctx, { filename: absSrc("js/perf/governor.js") });
  let scale = m.scale;
  // The backend contract (js/render/gfx.js): clamp 0.5..1, refuse a move inside the 0.02 dead zone.
  const gfx = { isMobile: true, backendState: () => ({ softwareGL: false }), getRenderScale: () => scale,
    setRenderScale(s) { s = Math.max(0.5, Math.min(1, s)); if (Math.abs(s - scale) < 0.02) return false; scale = s; return true; } };
  G.init(gfx); G.setAutoRes(m.auto); G.sentinelArm(true);
  const q = 1000 / hz, steps = [], iv = [];
  let t = 0, lastTier = G.tier(), lastScale = scale, seed = 1;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;   // fixed seed: the replay is deterministic
  while (t < seconds * 1000) {
    const load = heavy && (t % heavy.period) < heavy.len ? heavy.mult : 1;
    const cost = (base + fill * scale * scale * load) * Math.max(0.5, 1 - tierSave * G.tier()) + (rand() - 0.5) * 1.2;
    const dt = Math.max(1, Math.ceil(cost / q)) * q;
    G.tick(dt, true); t += dt; iv.push(dt);
    if (G.tier() !== lastTier || scale !== lastScale) { steps.push({ s: +(t / 1000).toFixed(1), scale: [+lastScale.toFixed(2), +scale.toFixed(2)], tier: [lastTier, G.tier()] }); lastTier = G.tier(); lastScale = scale; }
  }
  const tail = iv.slice(-600);
  return { mode, base, fill, endScale: +scale.toFixed(2), endTier: G.tier(), endFps: +(1000 * tail.length / tail.reduce((a, b) => a + b, 0)).toFixed(1),
    scaleMoves: steps.filter((x) => x.scale[0] !== x.scale[1]).length, tierMoves: steps.filter((x) => x.tier[0] !== x.tier[1]).length, steps };
}

test("a pinned RESOLUTION never moves the scale, whatever the device", () => {
  for (const mode of ["low", "med", "high"]) for (const [base, fill] of [[9, 12], [9, 16], [14, 16]]) {
    const r = phoneReplay({ base, fill, mode });
    assert.equal(r.scaleMoves, 0, `${mode} on ${base}+${fill}: scale moved`);
    assert.equal(r.endScale, PHONE_MODES[mode].scale);
  }
});

test("a device with headroom at MED is left alone: 60 fps, no tier shed", () => {
  const r = phoneReplay({ base: 9, fill: 12, mode: "med" });
  assert.equal(r.endFps, 60); assert.equal(r.endTier, 0); assert.equal(r.tierMoves, 0);
});

test("a marginal device at MED pays in features, not pixels", () => {
  const r = phoneReplay({ base: 9, fill: 16, mode: "med" });
  assert.equal(r.endFps, 60); assert.ok(r.endTier >= 1, "tiers shed: " + r.endTier);
});

test("AUTO finds 60 fps on the device a HIGH pin strands at 30", () => {
  assert.equal(phoneReplay({ base: 9, fill: 16, mode: "high" }).endFps, 30);
  const a = phoneReplay({ base: 9, fill: 16, mode: "auto" });
  assert.equal(a.endFps, 60); assert.ok(a.endScale < 1 && a.endScale >= 0.5); assert.equal(a.endTier, 0);
});

test("the replay is deterministic", () => {
  assert.deepEqual(phoneReplay({ base: 9, fill: 16, mode: "auto" }), phoneReplay({ base: 9, fill: 16, mode: "auto" }));
});

test("an unknown mode is refused", () => { assert.throws(() => phoneReplay({ base: 9, fill: 9, mode: "ultra" }), /mode wants/); });

// Clean-room fix 38: the phone slow latch used to hold for the whole SESSION, so
// one slow race (a hot phone, a heavy circuit, rain) kept the next, lighter race
// on reduced detail. It is race-local now, like every other verdict sentinelArm
// resets; a refused climb latches it again, so a still-hot phone is probed once.
test("the phone slow latch clears at the next race start, and a refused climb sets it again", () => {
  const race1 = (Gov) => feed(Gov, (i) => (i % 20 === 0 ? 12 : 34 - Gov.autoShed() * 6), 3000);
  const light = makeGovAtFloor();
  light.sentinelArm(true);
  race1(light);
  assert.equal(light.phoneSlowLatch(), true, "precondition: race 1 measured a helpful shed");
  assert.ok(light.tier() >= 2, "precondition: race 1 shed detail, got tier " + light.tier());
  light.cleanRace(); light.sentinelArm(true);
  assert.equal(light.phoneSlowLatch(), false, "a new race starts unlatched");
  feed(light, () => 12, 3000);
  assert.equal(light.tier(), 0, "a light race 2 climbs back to full detail");

  // Still hot in race 2: full detail costs 34 ms, each shed tier 6 ms less.
  const hot = makeGovAtFloor();
  const cost = () => Math.max(14, 34 - hot.tier() * 6);
  hot.sentinelArm(true);
  feed(hot, cost, 3000);
  const shedTier = hot.tier();
  assert.equal(hot.phoneSlowLatch(), true, "precondition: race 1 latched");
  hot.cleanRace(); hot.sentinelArm(true);
  let changes = 0, last = hot.tier();
  for (let i = 0; i < 6000; i++) { hot.tick(cost()); if (hot.tier() !== last) { changes++; last = hot.tier(); } }
  assert.equal(hot.phoneSlowLatch(), true, "the refused climb latched again");
  assert.equal(hot.tier(), shedTier, "and the shed tier holds");
  assert.ok(changes <= 2, "one probe up and back, not a cycle: " + changes + " tier changes");
});


test("a desktop with a 60 FPS target keeps scale during a 15 ms rendering workload", () => {
  // Start at 144 Hz. Once the scene is heavy, drawing takes 15 ms and a skipped callback stays cheap.
  const raf = (i, _scale, drew) => i < 900 || !drew ? 1000 / 144 : 15;
  const capped = replay("auto", raf, 1800, { mobile: false, desktopTarget: "60" });
  const uncapped = replay("auto", raf, 1800, { mobile: false });
  assert.equal(capped.moves, 0);
  assert.ok(uncapped.moves > 0);
});

// GRAPHICS HIGH lifts a phone's DPR cap to 2 (#5222, Bryce's decision 2026-11-24): PerfGov sends the preset floor
// from the effective tier floor (user preset + crash sentinel), at init and on every preset change; confirmed misses take it back once a race (#15770).
function makeGovPreset(strikes = 0) {
  const mem = strikes ? { "apex26.crashStrikes": String(strikes), "apex26.crashStrikesBuild": "1" } : {};
  globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  globalThis.window = { __APEX_BUILD: 1 };
  delete globalThis.RenderRate; delete globalThis.ThermalDrift;
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = 1;
  const calls = [];
  PerfGov.init({ isMobile: true, getRenderScale: () => scale,
    setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (s === scale) return false; scale = s; return true; },
    setDprPreset: (n) => { calls.push(n); return true; } });
  return { PerfGov, calls };
}

test("GRAPHICS presets: HIGH sends the phone's DPR floor 2, MEDIUM and LOW send 0 (the tier's 1.5)", () => {
  const { PerfGov, calls } = makeGovPreset();
  const rows = [["medium", 2, 0], ["low", 4, 0], ["high", 0, 2], ["low", 4, 0]];   // boot is HIGH (tier 0): change first
  const seen = rows.map(([id, tier]) => { calls.length = 0; PerfGov.setUserTier(tier); return [id, tier, calls.at(-1)]; });
  assert.deepEqual(seen, rows);
});

// #15770 (Bryce, `decision: 15624-G1 A` on #7148) replaces #5222's "never shed": one step down, after confirmed misses.
test("GRAPHICS HIGH: init sends 2 at boot, and confirmed misses take it back once, before any effect (#15770)", () => {
  const { PerfGov, calls } = makeGovPreset();
  assert.deepEqual(calls, [2], "user tier 0 (HIGH) at boot");
  PerfGov.setAutoRes(false);
  feed(PerfGov, () => 16.7, 600);
  let i = 0;
  while (i < 3000 && calls.length < 2) { PerfGov.tick(26); i++; }
  assert.deepEqual([calls, PerfGov.autoTier()], [[2, 0], 0], "sharpness goes before any effect");
  feed(PerfGov, () => 26, 3000);
  assert.deepEqual(calls, [2, 0], "one step, once");
});

test("#15770: HIGH pinned, 2x drops to 1.5x as the first act, and tiers follow only when that was not enough", () => {
  for (const slow of [CAP, 26]) {
    const enough = phoneRace(({ dpr }) => (dpr < 2 ? 1000 / 60 : slow), { auto: false, preset: true });
    assert.deepEqual(enough.steps, ["dpr2", "dpr1.5"], `${slow.toFixed(1)} ms: the drop alone holds 60`);
    const more = phoneRace(({ dpr, tier }) => (dpr < 2 && tier >= 2 ? 1000 / 60 : slow), { auto: false, preset: true, n: 3000 });
    assert.deepEqual([more.steps.slice(0, 4), more.tier(), more.capped()], [["dpr2", "dpr1.5", "tier1", "tier2"], 2, false]);
  }
});

test("#15770: a phone that holds its budget, or hitches once, never leaves 2x", () => {
  for (const ms of [() => 16.7, ({ i }) => (i === 700 ? 400 : 16.7), ({ i }) => (i >= 700 && i < 712 ? 60 : 16.7), ({ i }) => (i % 900 < 20 ? CAP : 16.7)]) {
    assert.deepEqual(phoneRace(ms, { auto: false, preset: true }).steps, ["dpr2"]);
  }
});

test("#15770: calm frames do not bring 2x back in the race; the next race and a settings change do", () => {
  const slow = ({ dpr }) => (dpr < 2 ? 16.7 : CAP);
  const r = phoneRace(slow, { auto: false, preset: true, n: 12000 });
  assert.deepEqual(r.steps, ["dpr2", "dpr1.5"]);
  r.g.sentinelArm(true);
  assert.equal(r.dpr(), 2, "a race start gives 2x back");
  r.run(slow, 600);
  assert.equal(r.dpr(), 1.5, "and the new race may drop once");
  r.g.setUserTier(2); r.g.setUserTier(0);
  assert.equal(r.dpr(), 2, "GRAPHICS re-picked");
  r.run(slow, 3000);
  assert.equal(r.dpr(), 2, "one drop per race, whatever is picked");
  const q = phoneRace(slow, { auto: false, preset: true, n: 600 });
  q.g.setAutoRes(false); q.run(slow, 200);
  assert.equal(q.dpr(), 1.5, "a photo-mode round trip is not a settings change");
  q.g.setAutoRes(true); q.run(() => 16.7, 600);
  assert.equal(q.dpr(), 2, "RESOLUTION changed");
});

test("#15770: a clock held at 30 Hz gets its effects back in race 1 and its 2x at race 2, which then stays", () => {
  const r = phoneRace(() => CAP, { auto: false, preset: true });
  assert.deepEqual([r.tier(), r.dpr(), r.capped()], [0, 1.5, true]);
  r.g.sentinelArm(true);
  const before = r.steps.length;
  r.run(() => CAP, 7200);
  assert.deepEqual([r.dpr(), r.tier(), r.steps.length], [2, 0, before]);
});

test("#15770: no drop on RESOLUTION AUTO, a RESOLUTION pinned below HIGH, or under a tier hold", () => {
  const auto = phoneRace(({ scale }) => (scale < 1 ? 16.7 : CAP), { preset: true });
  assert.ok(!auto.steps.includes("dpr1.5"), "AUTO has its own pixel lever");
  for (const set of [(g) => g.setTierHold(true), null]) {
    const r = phoneRace(() => 26, { auto: false, preset: true, n: 0 });
    if (set) set(r.g); else r.setScale(0.75);
    r.run(() => 26, 3000);
    assert.equal(r.dpr(), 2);
  }
});

test("#15770: RESOLUTION picked between the MAX shed and its verify does not take the 2x on old evidence", () => {
  const r = phoneRace(() => CAP, { auto: false, preset: true, boost: 3, n: 0 });
  let i = 0;
  while (!r.steps.includes("boost0") && i++ < 600) r.run(() => CAP, 1);
  assert.ok(r.steps.includes("boost0"));
  r.g.setAutoRes(false);
  r.run(() => 16.7, 600);
  assert.equal(r.dpr(), 2);
});

test("#15770: RESOLUTION MAX gives its boost first, then the 2x, then effects", () => {
  const r = phoneRace(() => CAP, { auto: false, preset: true, boost: 3, n: 3000 });
  assert.deepEqual(r.steps.slice(0, 4), ["dpr2", "boost0", "dpr1.5", "tier1"]);
});

test("GRAPHICS HIGH: a crash-sentinel floor keeps a struck phone at 1.5 until the floor pays down", () => {
  const { PerfGov, calls } = makeGovPreset(1);
  assert.deepEqual([PerfGov.strikes(), calls], [1, [0]], "one strike: HIGH boots at the tier's 1.5");
  PerfGov.setUserTier(2); PerfGov.setUserTier(0);
  assert.deepEqual(calls, [0, 0, 0], "the floor (tier 2) wins over the HIGH preset");
});

test("a halved or tiered 120 Hz phone is judged against its drawn cadence, not the 8.3 ms vsync (#7402)", () => {
  // 120 Hz vsync quantisation: a drawn rAF presents at the next 8.33 ms multiple of its cost,
  // a skipped one is the bare vsync. Cheap 7 ms frames for 20 s pull the floor to 8.3; the
  // scene then costs 11 ms (fill-scaled), which still holds the 60 fps half/tier cadence.
  const q120 = (c) => Math.max(1, Math.ceil(c / 8.333 - 1e-9)) * 8.333;
  const raf = (i, s, drew) => (!drew ? 8.333 : q120(i < 2400 ? 7 : 11 * (0.4 + 0.6 * s * s)));
  for (const rate of ["half", "45"]) {
    const r = replay(rate, raf, 36000);
    assert.equal(r.moves, 0, `${rate}: no scale move while the cadence holds (${JSON.stringify(r)})`);
    assert.equal(r.scale, 1); assert.equal(r.tier, 0); assert.equal(r.autoShed, 0);
  }
  for (const rate of ["half", "45"]) {   // a constant 11 ms scene never moved, and still does not
    assert.equal(replay(rate, (i, s, drew) => (!drew ? 8.333 : q120(11)), 36000).moves, 0, rate);
  }
  assert.equal(replay("auto", quantised(() => 11), 18000).moves, 0, "a 60 Hz panel never halves and never moves");
});

test("P5 (#10522): a refused drift step does not call RenderRate.state() every frame", () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  let calls = 0;
  globalThis.RenderRate = { state() { calls++; return { mobile: false, mode: "auto" }; }, setMode: () => false };
  // cap() reads rr.state() like the real drift(rr).cap() (#10535 moved the 45 cap there).
  const cap = (rr) => () => { const st = rr && rr.state(); return !!st && st.mobile && st.mode === "auto" && rr.setMode("45", "drift"); };
  globalThis.ThermalDrift = { WINDOW_MS: 10000, drift: (rr) => ({ feed: () => true, cap: cap(rr), stepped() {}, reset() {}, state: () => ({}) }) };
  try {
    const PerfGov = eval(SRC + ";PerfGov");
    PerfGov.init({ isMobile: false, getRenderScale: () => 0.5, setRenderScale: () => false });
    PerfGov.setAutoRes(false);
    PerfGov.setThermalDrift(true);
    for (let i = 0; i < 600; i++) PerfGov.tick(1000 / 60);   // 10 s: one window, `due` stuck true
    assert.ok(calls >= 1 && calls <= 2, `RenderRate.state() calls over 600 ticks: ${calls}`);
  } finally { delete globalThis.RenderRate; delete globalThis.ThermalDrift; }
});

test("computeBound is inspectable from __apex.perf() beside scaleFutile and tierFutile (#11348 M2)", () => {
  let bound = false;
  const PerfGov = { fpsEMA: () => 16.7, floorMs: () => 16.7, frameStats: () => ({}), computeBound: () => bound };
  for (const k of ["autoRes", "tier", "autoTier", "autoShed", "openWindow", "userTier", "tierFloor", "strikes", "scaleFutile", "tierFutile", "tierHold"]) PerfGov[k] = () => 0;
  const ctx = vm.createContext({ PerfGov, CamModes: { CAM_MODES: [{ id: "chase" }] }, LightTune: { TUNE_DEFS: [], LT: {} },
    AgentView: { create: () => ({}) }, Tracks: { building: () => false } });
  for (const f of ["apex-net.js", "apex-cam.js", "apex-track.js", "apex-lobby.js", "apex.js"]) {
    vm.runInContext(fs.readFileSync(absSrc("js/agent/" + f), "utf8"), ctx, { filename: absSrc("js/agent/" + f) });
  }
  const api = vm.runInContext("ApexApi", ctx).create({ player: {}, track: {}, cars: [], gfx: { getRenderScale: () => 1 } });
  assert.equal(api.perf().computeBound, false);
  bound = true;
  assert.equal(api.perf().computeBound, true, "__apex.perf() reports the governor's latch");
});

test("#13025 m1: the GPU-timer consumer checks its cheap flags before asking GfxQuality.hasShedExtras()", () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  let calls = 0;
  globalThis.GfxQuality = { hasShedExtras: () => { calls++; return true; }, SHED_ORDER: [], setShed: (n) => n, feature: () => false };
  try {
    const PerfGov = eval(SRC + ";PerfGov");
    const gfx = { isMobile: false, __tlx: {}, getRenderScale: () => 1, setRenderScale: () => false, gpuTimer: () => ({}), gpuMs: () => 0 };
    PerfGov.init(gfx);
    // Not live (before the first race tick, and after a race disarms): no query on any sync.
    for (let i = 0; i < 50; i++) { PerfGov.setTierHold(i % 2 === 0); PerfGov.sentinelArm(false); }
    assert.equal(calls, 0, "hasShedExtras() ran while _live was false");
    // Live but the ladder held: the per-tick sync short-circuits too.
    PerfGov.setTierHold(true);
    for (let i = 0; i < 200; i++) PerfGov.tick(16.7);
    assert.equal(calls, 0, "hasShedExtras() ran every tick under a tier hold");
    // Live and unheld: the query is the deciding term, so it runs.
    PerfGov.setTierHold(false);
    assert.ok(calls > 0, "the live, unheld consumer still asks");
  } finally { delete globalThis.GfxQuality; }
});

test("#16061: recovering from a feature shed on MEDIUM returns _perfTier to _perfTierFloor (0)", () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  const gfx = { isMobile: false, __tlx: {}, getRenderScale: () => 1, setRenderScale: () => false, gpuTimer: () => ({}), gpuMs: () => 0 };
  PerfGov.init(gfx);
  PerfGov.setUserTier(2); // GRAPHICS: MEDIUM
  PerfGov.sentinelArm(true);
  // Warm up with slow 25ms frames so the governor sheds 1 feature rung (tier 2 -> 3).
  for (let i = 0; i < 400 && PerfGov.autoTier() === 0; i++) PerfGov.tick(25);
  assert.ok(PerfGov.autoTier() >= 3, `expected shed to >= 3 on MEDIUM, got ${PerfGov.autoTier()}`);
  // Now feed fast 8ms frames until recovery completes.
  for (let i = 0; i < 2500 && PerfGov.autoTier() > 0; i++) PerfGov.tick(8);
  assert.equal(PerfGov.autoTier(), 0, "autoTier must return to _perfTierFloor (0) after recovery on MEDIUM");
});
