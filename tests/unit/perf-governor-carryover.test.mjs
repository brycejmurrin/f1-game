/* perf-governor-carryover.test.mjs — governor state that must not carry from one race into the next (#7501).
 *
 * Member 1: a tier shed whose verify passed only because a slow opening spell ended latched the phone for the race,
 *   and the tier carried into the next race, so a pinned phone ratcheted one rung per race (end tiers 1, 2, 3, 4).
 * Member 2: sentinelArm(true) left `_downHold` / `_upBackoff` from the previous race, so the first climb of a new
 *   race waited out the old race's backoff (57 s).
 * #7500 row 7: RESOLUTION MAX's DPR boost, once shed on a budget miss, never came back until the player re-picked
 *   RESOLUTION or reloaded.
 * The real governor.js, eval'd with a stub gfx, driven the way js/game.js drives it: sentinelArm(true), tick() per
 * frame, cleanRace() at the flag. Run: node --test tests/unit/perf-governor-carryover.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { seedStoreGlobal } from "../helpers/seed-store.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
seedLogGlobal();
seedStoreGlobal();
const SRC = fs.readFileSync(path.join(ROOT, "js/perf/governor.js"), "utf8");
const FRAME = 1000 / 60;

function makeGov({ autoRes = true, ceil = null, boost = 0, mobile = true, strikes = 0 } = {}) {
  const mem = strikes ? { "apex26.crashStrikes": String(strikes), "apex26.crashStrikesBuild": "1" } : {};
  globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  globalThis.window = { __APEX_BUILD: 1 };
  delete globalThis.RenderRate;
  const PerfGov = eval(SRC + ";PerfGov");
  let scale = ceil == null ? 1 : ceil, dpr = boost;
  const climbs = [];
  PerfGov.init({ isMobile: mobile, getRenderScale: () => scale,
    setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (Math.abs(s - scale) < 0.02) return false; if (s > scale) climbs.push(s); scale = s; return true; },
    getDprBoost: () => dpr, setDprBoost: (n) => { n = n > 0 ? Math.min(+n, 3) : 0; if (n === dpr) return false; dpr = n; return true; } });
  if (ceil != null) PerfGov.setResCeil(ceil);
  PerfGov.setAutoRes(autoRes);
  return { PerfGov, scale: () => scale, setScale: (v) => { scale = v; }, dpr: () => dpr, climbs };
}

// One race: `cost(t, tier)` gives the frame time at race second t.
function race(PerfGov, seconds, cost) {
  PerfGov.sentinelArm(true);
  let t = 0, tierTime = {};
  while (t < seconds * 1000) {
    const ms = cost(t / 1000, PerfGov.autoTier());
    PerfGov.tick(ms); t += ms;
    const k = PerfGov.autoTier(); tierTime[k] = (tierTime[k] || 0) + ms;
  }
  const end = { tier: PerfGov.autoTier(), latch: PerfGov.phoneSlowLatch(), tierTime };
  PerfGov.cleanRace();
  return end;
}

test("member 1: a slow race opening on a pinned phone does not ratchet the tier race after race", () => {
  const { PerfGov } = makeGov({ autoRes: false });
  const ends = [];
  for (let r = 0; r < 6; r++) ends.push(race(PerfGov, 120, (s) => (s < 1.5 ? 70 : FRAME)).tier);
  assert.deepEqual(ends, [0, 0, 0, 0, 0, 0], `every race ends at full quality (end tiers ${ends})`);
});

test("member 1: a phone that needs tier 2 still holds tier 2 with the latch set at every race end", () => {
  const { PerfGov } = makeGov({ autoRes: false });
  for (let r = 0; r < 4; r++) {
    const e = race(PerfGov, 180, (s, tier) => (tier >= 2 ? FRAME : 24));
    assert.equal(e.tier, 2, `race ${r + 1} ends at tier 2`);
    assert.equal(e.latch, true, `race ${r + 1} ends latched`);
  }
});

// #15357 R13: a latched phone may try one tier climb per race (_tierClimbTried); race start must hand each race its own.
// Every race is slow for its first 8 s (sheds that help and still miss, so they latch) and cool from then on.
test("#15357 R13: every slow race gets its own try at restoring detail, not only the session's first", () => {
  const { PerfGov } = makeGov({ autoRes: false });
  for (let r = 1; r <= 3; r++) {
    let latched = false, peak = 0;
    const e = race(PerfGov, 120, (s, tier) => {
      latched = latched || PerfGov.phoneSlowLatch(); peak = Math.max(peak, tier);
      return s > 8 ? FRAME : [30, 24][tier] ?? FRAME;
    });
    assert.ok(latched && peak >= 1, `race ${r} sheds and latches (peak ${peak}, latched ${latched})`);
    assert.equal(e.tier, 0, `race ${r} ends at full detail`);
  }
});

test("member 2: the first climb of a new race is not held by the previous race's backoff", () => {
  const { PerfGov, scale, climbs } = makeGov({ ceil: 0.75 });
  // A device that fits only at scale <= 0.62 for 400 s: every climb above it is refused, doubling the backoff.
  PerfGov.sentinelArm(true);
  let t = 0;
  while (t < 400000) { const ms = scale() <= 0.62 + 1e-9 ? FRAME : 26; PerfGov.tick(ms); t += ms; }
  assert.ok(scale() < 0.75, `the hard race left the scale below the ceiling (${scale()})`);
  PerfGov.sentinelArm(false);
  PerfGov.sentinelArm(true);
  climbs.length = 0;
  t = 0;
  while (t < 60000 && !climbs.length) { PerfGov.tick(FRAME); t += FRAME; }
  assert.ok(climbs.length && t <= 10000, `first climb within 10 s of the new race (got ${climbs.length ? (t / 1000).toFixed(1) + " s" : "none in 60 s"})`);
});

test("member 2: a refused climb inside one race still doubles the wait", () => {
  const { PerfGov, scale, climbs } = makeGov({ ceil: 0.75 });
  PerfGov.sentinelArm(true);
  const at = [];
  let t = 0, n = 0;
  while (t < 300000) {
    const ms = scale() <= 0.62 + 1e-9 ? FRAME : 26; PerfGov.tick(ms); t += ms;
    if (climbs.length > n) { n = climbs.length; at.push(t); }
  }
  assert.ok(at.length >= 3, `several refused climbs (${at.length})`);
  const gaps = at.slice(1).map((v, i) => v - at[i]);
  assert.ok(gaps[gaps.length - 1] > gaps[0] * 1.5, `the wait grows (${gaps.map((g) => (g / 1000).toFixed(1))})`);
});

test("#7500 row 7: RESOLUTION MAX's DPR boost comes back at the next race after a budget shed", () => {
  const { PerfGov, dpr } = makeGov({ autoRes: false, boost: 3 });
  PerfGov.setDprBoostWant(3);
  PerfGov.sentinelArm(true);
  for (let i = 0; i < 600; i++) PerfGov.tick(FRAME);
  for (let i = 0; i < 3000 && dpr() > 0; i++) PerfGov.tick(26);
  assert.equal(dpr(), 0, "the miss shed the boost");
  PerfGov.cleanRace();
  PerfGov.sentinelArm(true);
  assert.equal(dpr(), 3, "the player's MAX is given back for the new race");
});

test("#7500 row 7: a RESOLUTION the player picked after the shed is not overridden", () => {
  const { PerfGov, dpr } = makeGov({ autoRes: false, boost: 3 });
  PerfGov.setDprBoostWant(3);
  PerfGov.sentinelArm(true);
  for (let i = 0; i < 600; i++) PerfGov.tick(FRAME);
  for (let i = 0; i < 3000 && dpr() > 0; i++) PerfGov.tick(26);
  PerfGov.cleanRace();
  PerfGov.setDprBoostWant(0);   // UiScale: the player picked HIGH
  PerfGov.sentinelArm(true);
  assert.equal(dpr(), 0);
});

// #7685 (#7500 row 2, decision b): a pinned phone sheds two tiers that help, then heat outruns the ladder and every
// frame is 33 ms whatever the tier. Before the fix the derived floor adopted 33.3 ms, the EMA sat "within 0.6 ms" of it,
// and the restore climb handed tier 2 -> 1 -> 0 back at 30 fps (the 33 ms quantum hides the cost, so each climb
// verified). The same phone whose frames come back to the refresh still climbs.
function heatRun(PerfGov, seconds, late) {
  PerfGov.sentinelArm(true);
  let t = 0, minLate = 9;
  while (t < seconds * 1000) {
    const s = t / 1000, k = PerfGov.autoTier();
    const ms = s < 8 ? (k >= 2 ? FRAME : 24) : typeof late === "function" ? late(s) : late;
    PerfGov.tick(ms); t += ms;
    if (t > 20000) minLate = Math.min(minLate, PerfGov.autoTier());
  }
  return { tier: PerfGov.autoTier(), minLate, floor: PerfGov.floorMs() };
}

test("#7685: pinned phone, floor above refresh: shed tiers are held", () => {
  const { PerfGov } = makeGov({ autoRes: false });
  const e = heatRun(PerfGov, 180, 2 * FRAME);
  assert.ok(e.floor > 30, `the floor adopted the 30 fps cadence (${e.floor.toFixed(1)} ms)`);
  assert.ok(e.minLate >= 2, `the two verified shed tiers stay shed at 30 fps (min tier ${e.minLate}, end ${e.tier})`);
});

test("#7685: pinned phone, floor at refresh: shed tiers climb back", () => {
  const { PerfGov } = makeGov({ autoRes: false });
  const e = heatRun(PerfGov, 180, FRAME);
  assert.ok(e.floor < FRAME + 1, `the floor is at the refresh (${e.floor.toFixed(1)} ms)`);
  assert.equal(e.tier, 0, "the tiers climbed back to full quality");
});

test("#7685: the hold lifts mid-race once frames return to the refresh", () => {
  const { PerfGov } = makeGov({ autoRes: false });
  const e = heatRun(PerfGov, 240, (s) => (s < 90 ? 2 * FRAME : FRAME));
  assert.equal(e.tier, 0, `the tiers climbed back after the phone cooled (end ${e.tier}, floor ${e.floor.toFixed(1)} ms)`);
});

// RenderRate's racing budget is the refresh: a player-picked 30 fps cadence (33.3 ms) makes a 33 ms floor AT refresh,
// so the tiers climb; RenderRate auto "half" on a 120 Hz phone budgets 16.7 ms, so the 33 ms floor is still held.
for (const [budget, held] of [[1000 / 30, false], [FRAME, true]]) {
  test(`#7685: RenderRate budget ${budget.toFixed(1)} ms: a 33 ms floor is ${held ? "held" : "at refresh"}`, () => {
    const { PerfGov } = makeGov({ autoRes: false });
    globalThis.RenderRate = { targetBudgetMs: () => budget };
    try {
      const e = heatRun(PerfGov, 180, 2 * FRAME);
      if (held) assert.ok(e.minLate >= 2, `held (min tier ${e.minLate})`);
      else assert.equal(e.tier, 0, `climbed at the player's cadence (end ${e.tier})`);
    } finally { delete globalThis.RenderRate; }
  });
}

// #7885 member 1: after the race's one climb is spent, a shed taken on ONE evaluation used to latch whenever its verify
// passed because a short slow spell ended by itself, so two 1.5 s spells cost two tiers for the rest of every race.
test("#7885: short mid-race slow spells on a pinned phone do not latch a tier for the race", () => {
  const { PerfGov } = makeGov({ autoRes: false });
  const spell = (s) => (s > 30 && s < 31.5) || (s > 90 && s < 91.5);
  const ends = [];
  for (let r = 0; r < 4; r++) ends.push(race(PerfGov, 120, (s) => (spell(s) ? 70 : FRAME)));
  assert.deepEqual(ends.map((e) => e.tier), [0, 0, 0, 0], `every race ends at full quality (end tiers ${ends.map((e) => e.tier)})`);
  assert.ok(ends.every((e) => !e.latch), "no race ends latched");
});

test("#7885: a shed confirmed over two evaluations still latches before any climb", () => {
  // Scale at its floor: tier 1 verifies (30 -> 24 ms) but still misses, so the tier-2 shed follows a second over-budget
  // evaluation and latches on its own verify. No climb is refused first.
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  PerfGov.init({ isMobile: true, getRenderScale: () => 0.5000000000000001, setRenderScale: () => false });
  PerfGov.setAutoRes(false);
  const tiers = [];
  for (let i = 0; i < 600; i++) { PerfGov.tick([30, 24, 18, 18, 18][PerfGov.autoTier()] + [0, 1, -1, 0][i % 4]); tiers.push(PerfGov.autoTier()); }
  assert.equal(PerfGov.autoTier(), 2, "the second shed held");
  assert.ok(tiers.every((k, i) => !i || k >= tiers[i - 1]), "no climb was tried");
  assert.equal(PerfGov.phoneSlowLatch(), true, "the confirmed shed latched");
});

test("#7885: a one-evaluation shed whose verify is still over the line latches (pr-reviewer F1)", () => {
  // Tier 1 buys 30 -> 24 ms and still misses: the verify passes AND is over the line, so the slowdown is not a spell
  // that ended. The latch engages at that verify, the evaluation that also takes the next shed, with no climb tried.
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  PerfGov.init({ isMobile: true, getRenderScale: () => 0.5000000000000001, setRenderScale: () => false });
  PerfGov.setAutoRes(false);
  let i = 0;
  for (; i < 400 && PerfGov.autoTier() < 2; i++) PerfGov.tick([30, 24, 24, 24, 24][PerfGov.autoTier()] + [0, 1, -1, 0][i % 4]);
  assert.equal(PerfGov.autoTier(), 2, "the second shed was taken");
  assert.equal(PerfGov.phoneSlowLatch(), true, "the first shed's still-over verify latched");
});

test("P4 (#10522): a failed LOD-reach step does not skip the LOD rung in the next race", () => {
  const raw = { "apex26.gfxx.lodReach": "1" };
  const store = { raw: (k) => (k in raw ? raw[k] : null), rawSet() {}, rawDel() {}, get: (k, d) => d, set() {} };
  const ctx = vm.createContext({ Log: { info() {}, warn() {}, debug() {} }, GameStore: { store }, window: { __APEX_BUILD: 1 },
    GfxQuality: { detail: () => 1, shed: () => 0, feature: () => false, SHED_ORDER: [] } });
  const PerfGov = vm.runInContext(SRC + ";PerfGov", ctx, { filename: absSrc("js/perf/governor.js") });
  let scale = 1;
  PerfGov.init({ isMobile: false, getRenderScale: () => scale,
    setRenderScale: (v) => { v = Math.max(0.5, Math.min(1, v)); if (Math.abs(v - scale) < 0.02) return false; scale = v; return true; } });
  PerfGov.setAutoRes(true);
  // LOD reach buys nothing (cost tracks scale only): the verify fails and latches _lodFutile.
  function race() {
    scale = 1; PerfGov.sentinelArm(true);
    let sawReach = false;
    for (let i = 0; i < 3000; i++) { PerfGov.tick(i % 20 === 0 ? 10 : 32 * scale); if (PerfGov.lodReach() === 0.75) sawReach = true; }
    return sawReach;
  }
  assert.equal(race(), true, "race 1 trials the LOD reach");
  assert.equal(PerfGov.lodReach(), 1, "the unhelpful cut was restored");
  assert.equal(race(), true, "race 2 trials it again: sentinelArm(true) cleared _lodFutile");
});

test("#12609 G1: a race that ends on a short LOD reach starts the next race at full reach", () => {
  const raw = { "apex26.gfxx.lodReach": "1" };
  const store = { raw: (k) => (k in raw ? raw[k] : null), rawSet() {}, rawDel() {}, get: (k, d) => d, set() {} };
  const ctx = vm.createContext({ Log: { info() {}, warn() {}, debug() {} }, GameStore: { store }, window: { __APEX_BUILD: 1 },
    GfxQuality: { detail: () => 1, shed: () => 0, feature: () => false, SHED_ORDER: [] } });
  const PerfGov = vm.runInContext(SRC + ";PerfGov", ctx, { filename: absSrc("js/perf/governor.js") });
  PerfGov.init({ isMobile: false, getRenderScale: () => 1, setRenderScale: () => false });
  PerfGov.setAutoRes(false);
  // The short reach helps (it halves the over-budget cost), so its verify keeps it for the rest of the race.
  PerfGov.sentinelArm(true);
  for (let i = 0; i < 3000; i++) PerfGov.tick(i % 20 === 0 ? 10 : (PerfGov.lodReach() < 1 ? 22 : 34));
  assert.equal(PerfGov.lodReach(), 0.75, "race 1 ends on the short LOD reach");
  PerfGov.cleanRace();
  PerfGov.sentinelArm(false);
  PerfGov.sentinelArm(true);
  assert.equal(PerfGov.lodReach(), 1, "sentinelArm(true) restores full reach for race 2");
});

// #15620 G1 and G2: a phone on RESOLUTION AUTO, `cost(second, scale)` in ms per frame.
function autoRun(cost, seconds, opts) {
  const g = makeGov({ ceil: 0.75, ...opts });
  g.PerfGov.sentinelArm(true);
  const at = [];
  let t = 0, last = g.scale();
  while (t < seconds * 1000) {
    opts?.onTick?.(g.PerfGov, t / 1000);
    const ms = cost(t / 1000, g.scale()); g.PerfGov.tick(ms); t += ms;
    if (g.scale() !== last) { last = g.scale(); at.push(+(t / 1000).toFixed(1)); }
  }
  return { ...g, at };
}
// `n` frames of 33.3 ms every `period` seconds, the first after `from`.
function hitches(period, n, from) {
  let next = from + period, left = 0;
  return (s) => { if (s >= next) { left = n; next += period; } return left-- > 0 ? 100 / 3 : FRAME; };
}

test("#15620 G1: two to six 33 ms frames every 10 s never cost the race its resolution", () => {
  for (const n of [2, 3, 6]) for (let phase = 0; phase < 15; phase++) {
    const { at } = autoRun(hitches(10, n, 5 + phase / 20), 120);
    assert.deepEqual(at, [], `${n} frames, phase ${phase}: resized at ${at.join(", ")} s`);
  }
});

test("#15620 G1: an overload that starts mid-race still gets its first cut quickly", () => {
  for (const [ms, within] of [[50, 4], [100 / 3, 3]]) {
    const { at } = autoRun((s, k) => (s < 30 ? FRAME : Math.max(FRAME, ms * (0.35 + 0.65 * (k / 0.75) ** 2))), 60);
    assert.ok(at.length && at[0] > 30 && at[0] <= 30 + within, `${ms.toFixed(1)} ms from 30 s: first cut at ${at[0]} s`);
  }
});

test("#15620 G1: in the first 600 frames of a race the first cut does not wait for a second look", () => {
  const { at } = autoRun((s, k) => Math.max(FRAME, 50 * (0.35 + 0.65 * (k / 0.75) ** 2)), 10);
  assert.ok(at[0] <= 2.5, `first cut at ${at[0]} s`);   // one evaluation of 45 frames at 50 ms is 2.25 s
});

// A hot 20 s that fewer pixels cure, then one hitch every 10 s.
function hotThenHitches() {
  const h = hitches(10, 1, 20);
  return (s, k) => (s < 20 ? Math.max(FRAME, 28 * (0.2 + 0.8 * (k / 0.75) ** 2)) : h(s));
}

test("#15620 G2: after a real cut, a hitch every 10 s does not stop the resolution coming back", () => {
  const { scale, at } = autoRun(hotThenHitches(), 90);
  assert.ok(at.length >= 2, "the hot stretch cut first");
  assert.equal(scale(), 0.75, `back at the ceiling within 70 s (resizes at ${at.join(", ")} s)`);
});

test("#15620 G2: the same with whole-millisecond frame times and an 8 ms catch-up after each hitch", () => {
  const cost = hotThenHitches();
  let i = 0, owed = false;
  const { scale, at } = autoRun((s, k) => {
    if (owed) { owed = false; return 8; }
    const ms = cost(s, k);
    owed = s > 20 && ms > 30;
    return ms <= FRAME ? [17, 17, 16][i++ % 3] : Math.round(ms);
  }, 90);
  assert.equal(scale(), 0.75, `back at the ceiling within 70 s (resizes at ${at.join(", ")} s)`);
});

test("#15620: a desktop keeps its prompt first cut and its strict recovery clock", () => {
  const cut = autoRun(hitches(10, 6, 5), 60, { mobile: false });
  assert.ok(cut.at.length >= 1, "a six-frame hitch still cuts on the first look");
  const held = autoRun(hotThenHitches(), 90, { mobile: false });
  assert.ok(held.scale() < 0.75, `each hitch still restarts the clock (ends at ${held.scale()})`);
});

test("#15620 G2: a heavy section every lap is load, not a hitch, and the cut holds through it", () => {
  const { scale, at } = autoRun((s, k) => (s % 35 < 8 ? Math.max(FRAME, 26 * (0.35 + 0.65 * (k / 0.75) ** 2)) : FRAME), 350);
  assert.ok(at.length <= 2 && scale() < 0.6, `settles in two cuts (resizes at ${at.join(", ")} s, ends at ${scale()})`);
});

// #15624 G4: `tier` changes as [second, tier] of one race on a pinned phone.
function tierRun(cost, seconds, user = 0) {
  const { PerfGov } = makeGov({ autoRes: false });
  if (user) PerfGov.setUserTier(user);
  PerfGov.sentinelArm(true);
  const at = [];
  let t = 0, last = PerfGov.autoTier();
  while (t < seconds * 1000) {
    const ms = Math.max(FRAME, cost(t / 1000, PerfGov.autoTier())); PerfGov.tick(ms); t += ms;
    if (PerfGov.autoTier() !== last) { last = PerfGov.autoTier(); at.push([Math.round(t / 1000), last]); }
  }
  return { at, tier: last };
}

test("#15624 G4: hot for 120 s, then cool: a refused climb is tried again and the effects come back", () => {
  for (const user of [0, 4]) {
    const { at, tier } = tierRun((s, k) => (s < 120 ? 26 - k * (user ? 6 : 4) : 0), 900, user);
    assert.ok(at.some(([s]) => s < 60) && tier === 0, `GRAPHICS tier ${user}: ends at ${tier}, changes ${JSON.stringify(at)}`);
    const back = at.at(-1)[0];
    assert.ok(back > 120 && back < 300, `GRAPHICS tier ${user}: back at ${back} s`);
  }
});

test("#15624 G4: a phone that stays hot is probed at a doubling wait, not every cooldown", () => {
  const { at, tier } = tierRun((s, k) => 30 - k * 7, 900);
  const ups = at.filter(([, k], i) => i && k < at[i - 1][1]).map(([s]) => s);
  assert.equal(tier, 2);
  assert.ok(ups.length >= 2 && ups.length <= 4, `climbs at ${ups.join(", ")} s`);
  const gaps = ups.slice(1).map((s, i) => s - ups[i]);
  assert.ok(gaps[0] >= 120 && gaps.every((g, i) => !i || g >= 1.8 * gaps[i - 1]), `gaps ${gaps.join(", ")} s`);
});

test("#15624 G4: a heavy section every lap that a cut cures does not cycle the effects lap by lap", () => {
  const { at } = tierRun((s, k) => (s % 85 >= 30 && s % 85 < 42 ? 30 - k * 7 : 0), 850);
  const ups = at.filter(([s, k], i) => s > 60 && i && k < at[i - 1][1]);
  assert.ok(ups.length <= 4, `climbs after the first lap ${JSON.stringify(ups)} of ${JSON.stringify(at)}`);
});

// #15624 G5: a heavy section of `len` s in every lap that fewer pixels do not help.
const heavyLap = (lap, ms, len) => (s) => (s % lap < 30 || s % lap >= 30 + len ? FRAME : ms);

test("#15624 G5: a heavy section in every lap that fewer pixels do not help costs at most 10 resizes in 10 laps (was 24-48)", () => {
  for (const lap of [80, 85, 90]) for (const ms of [30, 36]) for (const len of [12, 20]) {
    const { at } = autoRun(heavyLap(lap, ms, len), lap * 10);
    assert.ok(at.length <= 10, `lap ${lap}, ${ms} ms for ${len} s: ${at.length} at ${at.join(", ")} s`);
  }
});

test("#15624 G5: after refused cuts locked the scale lever, a lasting overload that fewer pixels cure is still cut", () => {
  const lap = heavyLap(85, 30, 12);
  const { scale, at } = autoRun((s, k) => (s < 425 ? lap(s) : Math.max(FRAME, 30 * (0.2 + 0.8 * (k / 0.75) ** 2))), 600);
  const cut = at.find((s) => s > 425);
  assert.ok(cut && cut < 470 && scale() < 0.75, `resizes at ${at.join(", ")} s, ends at ${scale()}`);
});

test("#15624 G5: the lock is for a phone on AUTO; a desktop re-opens the lever on calm frames as before", () => {
  const cost = heavyLap(85, 30, 12);
  assert.ok(autoRun(cost, 850, { mobile: false }).at.length > autoRun(cost, 850).at.length);
});

// Two refused cuts lock the lever by 120 s; then `then(s, scale, i)` in ms.
function afterLock(then, seconds, act) {
  const lap = heavyLap(85, 30, 12);
  let i = 0, acted = false, g = null;
  const run = autoRun((s, k) => (s < 160 ? lap(s) : Math.max(FRAME, then(s, k, i++))), seconds, { onTick: (PerfGov, s) => { g = PerfGov; if (act && !acted && s > 150) { acted = true; act(PerfGov); } } });
  return { ...run, tier: g.autoTier(), later: run.at.filter((s) => s > 160) };
}
const cured = (ms, k) => ms * (0.2 + 0.8 * (k / 0.75) ** 2);

test("#15624 G5: the lock lets go for an overload that misses only one frame in three", () => {
  const { later, scale } = afterLock((s, k, i) => (i % 3 === 0 && k > 0.6 ? 100 / 3 : FRAME), 300);
  assert.ok(later.length && scale() < 0.75, `resizes at ${later.join(", ")} s`);
});

test("#15624 G5: a GRAPHICS change or RESOLUTION re-picked ends the lock", () => {
  for (const act of [(G) => G.setUserTier(2), (G) => { G.setAutoRes(false); G.setAutoRes(true); }]) {
    const { later } = afterLock((s, k) => (s > 180 && s < 200 ? cured(30, k) : FRAME), 205, act);
    assert.ok(later.length && later[0] < 190, `resizes at ${later.join(", ")} s`);
  }
});

// #16044 V5: photo mode pins the scale on the way in and hands AUTO back on the way out (js/camera/photo-cam.js, js/ui/scale.js).
const photoAt = (at, run) => { let done = false; return (s, k, i, G) => { if (!done && s > at) { done = true; G.setAutoRes(false); G.setAutoRes(true); } return run(s, k, i); }; };
function photoLock(then, seconds, at) {
  let G = null;
  const cost = at ? photoAt(at, then) : then;
  return afterLock((s, k, i) => cost(s, k, i, G), seconds, (PerfGov) => { G = PerfGov; });
}

test("#16044 V5: photo mode in a slow spell does not stop AUTO from cutting the resolution later", () => {
  for (const at of [0, 165, 175, 185]) {
    const { later, scale } = photoLock((s, k) => cured(30, k), 600, at);
    assert.ok(later.length && later[0] <= 200 && scale() < 0.75, `photo mode at ${at || "no"} s: resizes at ${later.join(", ")} s, ends at ${scale()}`);
  }
});

test("#16044 V5: photo mode does not cut a phone that keeps its frame rate, and a later slow spell is still cut", () => {
  const load = (s, k) => (s > 250 ? cured(30, k) : FRAME);
  const plain = photoLock(load, 320, 0), trip = photoLock(load, 320, 165);
  assert.ok(plain.later.length && plain.later[0] > 250, `without photo mode: resizes at ${plain.later.join(", ")} s`);
  assert.ok(trip.later[0] > 250 && Math.abs(trip.later[0] - plain.later[0]) < 2, `resizes at ${trip.later.join(", ")} s, without ${plain.later.join(", ")} s`);
  assert.ok(trip.scale() < 0.75 && trip.scale() === plain.scale(), `ends at ${trip.scale()}`);
});

test("#16044 V5: where fewer pixels do not help, photo mode costs no resize a drive without it does not", () => {
  const plain = photoLock(() => 30, 600, 0).later, trip = photoLock(() => 30, 600, 165).later;
  assert.ok(trip.length <= plain.length, `with photo mode ${trip.join(", ")} s, without ${plain.join(", ")} s`);
});

test("#15624 G5: a cut that helped clears the count, so refusals far apart never lock the lever", () => {
  const at = (s, k) => (s % 85 < 30 || s % 85 >= 50 ? FRAME : Math.floor(s / 85) % 2 ? cured(30, k) : 30);
  const run = autoRun((s, k) => Math.max(FRAME, at(s, k)), 850);
  assert.ok(run.at.some((s) => s > 85 * 9 + 30), `the last cured section is still cut (resizes at ${run.at.join(", ")} s)`);
});

test("#15624 G4: raising GRAPHICS starts the wait over", () => {
  const { PerfGov } = makeGov({ autoRes: false });
  PerfGov.setUserTier(2); PerfGov.sentinelArm(true);
  let t = 0;
  const go = (secs, cost) => { const end = t + secs * 1000; while (t < end) { const ms = Math.max(FRAME, cost(PerfGov.autoTier())); PerfGov.tick(ms); t += ms; } };
  go(400, (k) => 30 - k * 5);
  PerfGov.setUserTier(1);
  go(8, () => 0);   // the preset change's own 5 s cooldown
  go(20, (k) => 34 - k * 8);
  assert.ok(PerfGov.autoTier() > 1, "the new preset sheds");
  go(140, () => 0);
  assert.ok(PerfGov.autoTier() <= 1, `back within 140 calm seconds, at ${PerfGov.autoTier()}`);
});

// #16185 m1: a shed starts from the preset's tier, so the last restore step left autoTier() on the preset.
// #16345: LOW, one automatic cut, then MEDIUM — mirror-pass reads autoTier(); the old preset's cut
// must not ride on a higher floor than the crash floor.
test("#16345: raising GRAPHICS from LOW to MEDIUM after one cut ends at the crash floor", () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(SRC + ";PerfGov");
  PerfGov.init({ isMobile: true, getRenderScale: () => 0.5000000000000001, setRenderScale: () => false });
  PerfGov.setAutoRes(false);
  PerfGov.setUserTier(4);   // GRAPHICS: LOW
  PerfGov.sentinelArm(true);
  while (PerfGov.autoShed() === 0) PerfGov.tick(34 - PerfGov.autoShed() * 6);
  assert.ok(PerfGov.autoShed() >= 1, "one automatic cut");
  const floor = PerfGov.tierFloor();
  assert.ok(PerfGov.autoTier() > floor, `the cut left autoTier above the crash floor (${PerfGov.autoTier()} > ${floor})`);
  PerfGov.setUserTier(2);   // GRAPHICS: MEDIUM
  assert.equal(PerfGov.autoTier(), floor, "raising to MEDIUM ends at the crash floor, not the LOW cut");
  assert.equal(PerfGov.autoShed(), floor, "no measured shed from the old preset");
});

test("#16345: a crash floor above zero is still kept when raising GRAPHICS", () => {
  const { PerfGov } = makeGov({ autoRes: false, strikes: 1 });
  const floor = PerfGov.tierFloor();
  assert.ok(floor > 0, `one strike leaves a crash floor (${floor})`);
  PerfGov.setUserTier(4);
  PerfGov.sentinelArm(true);
  while (PerfGov.autoShed() === 0) PerfGov.tick(34 - PerfGov.autoShed() * 6);
  PerfGov.setUserTier(2);
  assert.equal(PerfGov.autoTier(), floor, "the crash floor holds after LOW → MEDIUM");
});

test("#16185: a preset's shed that is fully restored ends at the crash floor's tier, not the preset's", () => {
  for (const [user, strikes, end] of [[1, 0, 0], [2, 0, 0], [3, 0, 0], [3, 1, 2]]) {
    const { PerfGov } = makeGov({ autoRes: false, strikes });
    const label = `GRAPHICS tier ${user}, ${strikes} strikes`;
    PerfGov.setUserTier(user); PerfGov.sentinelArm(true);
    assert.equal(PerfGov.tierFloor(), end, `${label}: the crash floor`);
    let t = 0, top = 0;
    const go = (secs, cost) => { for (const to = t + secs * 1000; t < to;) { const ms = Math.max(FRAME, cost(PerfGov.autoTier())); PerfGov.tick(ms); t += ms; top = Math.max(top, PerfGov.autoTier()); } };
    go(40, (k) => (k > user ? FRAME : 30));
    assert.equal(top, user + 1, `${label}: sheds one rung past the preset`);
    // Photo mode holds the ladder: nothing moves however calm the frames are.
    PerfGov.setTierHold(true); const held = PerfGov.autoTier();
    go(300, () => 0);
    assert.equal(PerfGov.autoTier(), held, `${label}: a held tier stays`);
    PerfGov.setTierHold(false);
    go(300, () => 0);
    assert.equal(PerfGov.autoTier(), end, `${label}: back at the floor`);
    assert.equal(PerfGov.autoShed(), end, `${label}: no measured shed left`);
    assert.equal(PerfGov.tier(), user, `${label}: the player's own setting still applies`);
  }
});
