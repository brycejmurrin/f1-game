/* EnergyPlan (js/race/energy-plan.js, #1580): the manual per-sector ERS
 * policy. Pure policy rows, then the game VM: a neutral plan leaves a race
 * byte-identical, DEPLOY switches BOOST on as the car enters its sector, SAVE
 * switches it off, and time trial ignores the plan. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/race/energy-plan.js"), "utf8");
function load() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(SRC + "; this.EnergyPlan = EnergyPlan;", ctx, { filename: absSrc("js/race/energy-plan.js") });
  return ctx.EnergyPlan;
}

test("the shipped plan is MANUAL ×3, and a bad plan is refused without changing it", () => {
  const P = load();
  assert.deepEqual([...P.plan()], ["manual", "manual", "manual"]);
  assert.equal(P.isNeutral(), true);
  for (const bad of [null, "deploy", ["deploy"], ["deploy", "save", "boost"], ["manual", "manual", "manual", "manual"]])
    assert.equal(P.setPlan(bad), false, JSON.stringify(bad));
  assert.deepEqual([...P.plan()], ["manual", "manual", "manual"]);
  assert.equal(P.setPlan(["deploy", "manual", "save"]), true);
  assert.deepEqual([...P.plan()], ["deploy", "manual", "save"]);
  assert.deepEqual([...P.fromStore({ get: () => "junk" })], ["manual", "manual", "manual"], "a corrupt stored plan falls back to neutral");
  assert.deepEqual([...P.fromStore({ get: (k) => (k === P.KEY ? ["save", "save", "deploy"] : null) })], ["save", "save", "deploy"]);
});

test("policy per sector: DEPLOY wants BOOST on (with charge), SAVE wants it off, MANUAL never acts", () => {
  const P = load();
  assert.equal(P._test.wantsFlip("deploy", false, 0.5), true);
  assert.equal(P._test.wantsFlip("deploy", true, 0.5), false, "already on");
  assert.equal(P._test.wantsFlip("deploy", false, 0), false, "a flat battery cannot deploy");
  assert.equal(P._test.wantsFlip("save", true, 0.5), true);
  assert.equal(P._test.wantsFlip("save", false, 0.5), false);
  for (const on of [true, false]) assert.equal(P._test.wantsFlip("manual", on, 0.5), false);
});

test("toggleFor acts once per sector entry, per car, and never in time trial", () => {
  const P = load();
  P.setPlan(["deploy", "manual", "save"]);
  const c = { _secIdx: 0, boostOn: false, energy: 0.8 };
  assert.equal(P.toggleFor(c, false), true, "entering S1 with DEPLOY flips BOOST on");
  c.boostOn = true;
  c.boostOn = false;   // the player pressed BOOST off mid-sector…
  assert.equal(P.toggleFor(c, false), false, "…and the plan does not fight it until the next entry");
  c._secIdx = 1; assert.equal(P.toggleFor(c, false), false, "MANUAL sector");
  c.boostOn = true; c._secIdx = 2; assert.equal(P.toggleFor(c, false), true, "SAVE flips it off");
  const tt = { _secIdx: 0, boostOn: false, energy: 1 };
  assert.equal(P.toggleFor(tt, true), false, "time trial ignores the plan");
  assert.equal(P.toggleFor({ _secIdx: null, boostOn: false, energy: 1 }, false), false, "no sector yet");
});

test("the frozen surface is what js/ reads, plus _test (#11699 R7)", () => {
  const P = load();
  assert.deepEqual(Object.keys(P).sort(), ["KEY", "NEUTRAL", "POLICIES", "_test", "forecast", "fromStore", "isNeutral", "plan",
    "report", "rewound", "sectorExit", "setPlan", "toggleFor"]);
  assert.deepEqual(Object.keys(P._test).sort(), ["clean", "learn", "learned", "reset", "setOverride", "wantsFlip"]);
  assert.ok(Object.isFrozen(P), "the IIFE returns it frozen");
});

test("VM: the settings file's ersPlan row and race-settings' writer share EnergyPlan.KEY (#11699 R6)", async () => {
  // settings-export.js builds SPEC at eval, before energy-plan.js loads, so its k is a literal; this pins it to KEY.
  // The writer side (race-settings' ERS SECTOR rows) round-trips in race-settings-vm.test.mjs.
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const KEY = vm.runInContext("EnergyPlan.KEY", g.ctx);
    const rows = vm.runInContext("SettingsExport.SPEC", g.ctx).filter((r) => /EnergyPlan/.test(r.src || ""));
    assert.equal(rows.length, 1, "one settings-file row feeds EnergyPlan");
    assert.equal(rows[0].k, KEY);
  } finally { g.close(); }
});

test("VM: a neutral plan is byte-identical; DEPLOY in every sector turns BOOST on in the race", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const run = async (plan) => {
    const g = await createGame({ track: "monza" });
    await g.race("monza", "day", "dry");
    if (plan) assert.equal(g.apex.ersPlan(plan).ok, true);
    g.apex.setInput({ throttle: true });
    let boosted = 0;
    for (let i = 0; i < 30; i++) { g.step(20); if (g.G.player.boostOn) boosted++; }
    const ps = g.apex.physState();
    return { boosted, speed: ps.speed, s: g.G.player.s, energy: g.G.player.energy };
  };
  const base = await run(null);
  const neutral = await run(["manual", "manual", "manual"]);
  assert.deepEqual(neutral, base, "MANUAL ×3 changes nothing");
  assert.equal(base.boosted, 0, "nobody pressed BOOST");
  const deploy = await run(["deploy", "deploy", "deploy"]);
  assert.ok(deploy.boosted > 0, "DEPLOY switched BOOST on at a sector entry");
  assert.ok(deploy.energy < base.energy, `and it spent charge (${deploy.energy} < ${base.energy})`);
});

test("VM: the manual rev limiter bills neither BOOST nor earned OVERTAKE until there is acceleration headroom", async (t) => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false, storage: { manual: true, wind: "off", tyreWear: "off" } });
  const { apex, G, sandbox } = g;
  const key = (type, code, key) => sandbox.dispatchEvent({
    type, code, key, target: sandbox.document.body, preventDefault() {}, stopImmediatePropagation() {},
  });
  const tap = (code, value) => { key("keydown", code, value); key("keyup", code, value); };
  const run = async ({ power, roadFollow, gap = 0 }) => {
    apex.seed(81);
    await g.race("monza", "day", "dry");
    apex.headless(true);
    apex.setPhysics({ roadFollow });
    const c = G.player;
    assert.equal(G.recordControls().gearsManual, true);
    const cap = 0.36 * G.vTop() + 1.5;   // fourth gear
    apex.jump(0.495, cap, 0);
    c.gear = 4;
    // Stage an earned detection. The real timing-line logic grants the allowance
    // on the first tick, when the leader's second lap enables OVERTAKE.
    c.lap = 2;
    c.prog = G.track.total + c.s;
    c._otLap = 1;
    c._otS = c.s;
    c.otEarned = true;
    const read = () => ({
      speed: c.speed, s: c.s, energy: c.energy, allowance: c.otE,
      deploying: c.deploying, rearDemand: c.axFracR, boost: c.boostOn, overtake: c.otOn, remaining: c.otT, offroad: c.offroad,
    });
    key("keydown", "KeyW", "w");
    try {
      g.step(3);
      assert.equal(c.otArmed, true, "the live game granted and armed OVERTAKE");
      assert.equal(c.otE, 0.125);
      if (gap) apex.jump(0.495, cap - gap, 0);
      if (power === "boost") tap("Space", " ");
      if (power === "overtake") tap("KeyX", "x");
      g.step(gap ? 1 : 60);
      const limited = read();
      if (gap) return limited;
      tap("KeyE", "e");
      g.step(15);
      assert.equal(c.gear, 5);
      const shifted = read();
      key("keyup", "KeyW", "w");
      g.step(1);
      return { limited, shifted, lifted: read() };
    } finally {
      key("keyup", "KeyW", "w");
    }
  };

  try {
    for (const roadFollow of [0, 0.25]) {
      for (const power of ["boost", "overtake"]) {
        await t.test(`${power}, Driving Help ${roadFollow}`, async () => {
          const control = await run({ roadFollow });
          const { limited, shifted, lifted } = await run({ power, roadFollow });
          assert.equal(limited.offroad, false);
          for (const field of ["speed", "s", "rearDemand"]) {
            assert.ok(Math.abs(limited[field] - control.limited[field]) < 1e-7, `no extra ${field} while capped`);
          }
          assert.equal(limited.energy, 1);
          assert.equal(limited.allowance, 0.125);
          assert.equal(limited.remaining, 0);
          assert.equal(limited.deploying, false);
          assert.equal(limited[power], true, "the request remains active");
          assert.equal(shifted.deploying, true);
          assert.ok(shifted.speed > control.shifted.speed + 0.1, "upshift restores additional thrust");
          const meter = power === "boost" ? "energy" : "allowance";
          assert.ok(shifted[meter] < limited[meter], "the usable thrust after upshift is billed");
          assert.equal(lifted.deploying, false);
          assert.equal(lifted.remaining, 0);
          assert.equal(lifted.allowance, shifted.allowance);
        });
      }
    }
    for (const [power, meter, initial] of [["boost", "energy", 1], ["overtake", "allowance", 0.125]]) {
      await t.test(`partially clipped ${power} bills only the thrust that fits`, async () => {
        const full = await run({ power, roadFollow: 0, gap: 0.1 });
        const clipped = await run({ power, roadFollow: 0, gap: 0.02 });
        assert.equal(full.deploying && clipped.deploying, true);
        assert.ok(initial - clipped[meter] < (initial - full[meter]) * 0.75, "the clipped thrust buys only part of the tick");
        assert.ok(clipped[meter] < initial, "the usable part was billed");
      });
    }
  } finally {
    g.close();
  }
});

test("W26 6b: a DEPLOY wish a flat battery blocks at entry is retried in that sector, and fires once", () => {
  const P = load();
  P.setPlan(["deploy", "save", "manual"]);
  const c = { _secIdx: 0, boostOn: false, energy: 0 };
  assert.equal(P.toggleFor(c, false), false, "entry with a flat battery cannot deploy");
  c.energy = 0.3;   // harvested back mid-sector
  assert.equal(P.toggleFor(c, false), true, "the unsatisfied wish acts once there is charge");
  c.boostOn = true; c.boostOn = false;   // then the player overrides
  assert.equal(P.toggleFor(c, false), false, "having acted, the plan does not fight the player");
  // A wish already satisfied at entry is stamped: a later player press is not undone.
  c._secIdx = 1; c.boostOn = false;
  assert.equal(P.toggleFor(c, false), false, "SAVE with BOOST already off: satisfied");
  c.boostOn = true;
  assert.equal(P.toggleFor(c, false), false, "the player's mid-sector BOOST stands");
});

test("forecast (#1629): learns per-sector cost from a recorded lap, confidence grows, override wins", () => {
  const P = load();
  assert.equal(P.forecast(1, 0, false).conf, 0, "nothing learned → zero confidence, flat forecast");
  assert.equal(P.forecast(0.8, 0, false).end, 0.8);
  // A recorded lap, unboosted: S1 -0.10, S2 +0.05, S3 -0.20; S1 boosted costs -0.30.
  const lap = [[0, -0.10, false], [1, 0.05, false], [2, -0.20, false], [0, -0.30, true]];
  for (const [s, d, b] of lap) assert.equal(P._test.learn(s, d, b), true);
  assert.equal(P._test.learn(5, 0.1, false), false);
  assert.equal(P._test.learn(0, NaN, false), false);
  let f = P.forecast(1, 0, false);
  assert.deepEqual([...f.rows.map((r) => r.sec)], [0, 1, 2]);
  assert.ok(Math.abs(f.rows[0].end - 0.9) < 1e-9 && Math.abs(f.end - 0.75) < 1e-9, JSON.stringify(f));
  const c1 = f.conf;
  for (let i = 0; i < 3; i++) for (const [s, d, b] of lap) P._test.learn(s, d, b);
  assert.ok(P.forecast(1, 0, false).conf > c1, "more identical laps → higher confidence");
  P.setPlan(["deploy", "manual", "save"]);
  f = P.forecast(1, 0, false);
  assert.equal(f.rows[0].boosted, true, "DEPLOY forecasts the boosted cost");
  assert.ok(Math.abs(f.rows[0].end - 0.7) < 1e-9);
  assert.equal(f.rows[2].boosted, false, "SAVE forecasts unboosted");
  f = P.forecast(0.5, 2, true);   // starts mid-lap in S3, wraps to S1, S2
  assert.deepEqual([...f.rows.map((r) => r.sec)], [2, 0, 1]);
  P._test.setOverride(2, -0.5);
  f = P.forecast(1, 2, false);
  assert.equal(f.rows[0].end, 0.5);
  assert.equal(f.rows[0].conf, 1);
  assert.equal(P._test.setOverride(2, null), true);
  assert.equal(P._test.setOverride(9, 0.1), false);
  P._test.reset();
  assert.equal(P.forecast(1, 0, false).conf, 0);
});

// Mutation hunt 2026-11-20: conf (1-exp(-n/2)) → (1-exp(-n/20)) survived "confidence grows".
// With identical samples sd→0, so conf = 1 - exp(-n/2). Four samples → 1 - e^-2.
test("forecast confidence uses n/2 sample scale", () => {
  const P = load();
  for (let i = 0; i < 4; i++) assert.equal(P._test.learn(0, -0.10, false), true);
  const conf = P.forecast(1, 0, false).rows[0].conf;
  const want = 1 - Math.exp(-4 / 2);
  assert.ok(Math.abs(conf - want) < 1e-12, `conf ${conf} vs n/2 scale ${want}`);
});

// #11033 G475: setPlan never cleared the per-car stamp, so a mid-sector change waited a sector.
test("G475: setPlan mid-sector takes effect in that sector", () => {
  const P = load();
  const c = { _secIdx: 1, boostOn: false, energy: 0.8 };
  assert.equal(P.toggleFor(c, false), false, "MANUAL ×3: stamped, no flip");
  assert.equal(P.setPlan(["manual", "deploy", "manual"]), true);
  assert.equal(P.toggleFor(c, false), true, "the new DEPLOY acts in the sector it was set in");
  c.boostOn = true;
  assert.equal(P.toggleFor(c, false), false, "and only once");
  c.boostOn = false;   // the player overrides…
  assert.equal(P.setPlan(["manual", "deploy", "manual"]), true, "…and re-applying the same plan");
  assert.equal(P.toggleFor(c, false), false, "does not fight the player (the plan did not change)");
});

test("G475: a sector whose store ran flat under BOOST learns as boosted, not off", () => {
  const P = load();
  const c = { _secIdx: 0, boostOn: true, energy: 0.2 };
  P.toggleFor(c, false); P.sectorExit(c, true, false);   // sector start: e0 = 0.2
  P.toggleFor(c, false);
  c.energy = 0; c.boostOn = false;                         // game.js: the empty tick releases the toggle
  P.toggleFor(c, false);                                    // next step sees the release
  P.sectorExit(c, true, false);
  const s0 = P._test.learned()[0];
  assert.equal(s0.on.n, 1, "the drain is billed to deploy");
  assert.equal(s0.off.n, 0, "and not to off");
  assert.ok(Math.abs(s0.on.mean + 0.2) < 1e-12, `dE ${s0.on.mean}`);
  // A player who switches BOOST off with charge left is an ordinary "off" sector.
  c._secIdx = 1; c.energy = 0.5; c.boostOn = true; P.toggleFor(c, false); P.sectorExit(c, true, false);
  c.boostOn = false; P.toggleFor(c, false); c.energy = 0.55;
  c._secIdx = 1; P.sectorExit(c, true, false);
  assert.equal(P._test.learned()[1].off.n, 1, "a manual release with charge left stays off");
});

test("G475: a store that runs flat on the sector-crossing tick bills that sector as boosted", () => {
  // game.js per tick: toggleFor (5140), then the drain that releases BOOST, then sectorExit (6401).
  const P = load();
  const c = { _secIdx: 0, boostOn: true, energy: 0.05 };
  P.toggleFor(c, false); P.sectorExit(c, true, false);   // S1 starts boosted
  P.toggleFor(c, false);                                  // the crossing tick, before its drain
  c.energy = 0; c.boostOn = false;                        // the drain empties it on the same tick
  P.sectorExit(c, true, false);                           // S1 ends
  c._secIdx = 1; P.toggleFor(c, false);                   // first S2 step
  P.sectorExit(c, true, false);                           // S2 ends with no BOOST at all
  assert.equal(P._test.learned()[0].on.n, 1, "S1 learns as boosted");
  assert.equal(P._test.learned()[1].on.n, 0, "S2 does not inherit S1's drain");
  assert.equal(P._test.learned()[1].off.n, 1);
});

test("#11261 C4: after a rewind the plan re-fires in a sector the discarded run already entered", () => {
  // SimState keeps car objects across a restore, so the per-car stamps outlive the world they were made in.
  const run = (rewind) => {
    const P = load();
    P.setPlan(["deploy", "deploy", "manual"]);
    const c = { _secIdx: 1, boostOn: false, energy: 1 };
    assert.equal(P.toggleFor(c, false), true, "the discarded run enters S2: DEPLOY acts (stamps S2)");
    P.sectorExit(c, true, false);   // the discarded run's sector start battery
    // The rewind lands in S1 on a flat battery: its DEPLOY waits unstamped, so S2's stamp survives.
    Object.assign(c, { _secIdx: 0, boostOn: false, energy: 0 });
    if (rewind) P.rewound(c);
    assert.equal(P.toggleFor(c, false), false, "S1 on a flat battery cannot deploy");
    c._secIdx = 1; c.energy = 0.6;
    const fired = P.toggleFor(c, false);
    c.energy = 0.4; P.sectorExit(c, true, false);
    return { fired, learnedS2: P._test.learned()[1].on.n + P._test.learned()[1].off.n };
  };
  assert.deepEqual(run(false), { fired: false, learnedS2: 1 }, "baseline: the stale stamp suppresses the re-entry, and S2 learns a cross-world dE");
  assert.deepEqual(run(true), { fired: true, learnedS2: 0 }, "rewound(): DEPLOY fires on re-entry, and no dE spans the rewind");
  assert.doesNotThrow(() => load().rewound(null));
});

test("#13094 m2: a new race's player car starts the forecast empty; a rewind keeps it", () => {
  // makeCars builds new car objects per race: what track A's car learned must not feed track B's forecast.
  const P = load();
  const a = { _secIdx: 0, boostOn: false, energy: 0.8 };
  P.toggleFor(a, false); P.sectorExit(a, true, false);
  a.energy = 0.7; P.sectorExit(a, true, false);   // S1 learned off, -0.1
  assert.equal(P._test.learned()[0].off.n, 1, "track A learns");
  P.rewound(a);
  P.toggleFor(a, false);
  assert.equal(P._test.learned()[0].off.n, 1, "a rewind or retry keeps the same car and what it learned");
  const b = { _secIdx: 0, boostOn: false, energy: 0.8 };   // track B: a fresh grid
  P.toggleFor(b, false);
  assert.equal(P._test.learned()[0].off.n, 0, "track B's first step drops track A's sector stats");
  assert.equal(P.forecast(1, 0, false).conf, 0);
  P._test.setOverride(1, -0.2);
  assert.equal(P.report(b).learned[1].override, -0.2, "the same car's override stands");
  assert.equal(P.report({ _secIdx: 0, energy: 1 }).learned[1].override, null, "…and a new race drops it too");
});
