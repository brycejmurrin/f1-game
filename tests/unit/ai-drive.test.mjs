/* AiDrive unit tests — pure decision helpers, no browser.
   Run: node --test tests/unit/ai-drive.test.mjs */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const { createGame, loadJs } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");


// `const AiDrive` lands in the context's global LEXICAL scope, not on the
// global object — read it back by evaluating its name (same as career-settle).
function load(extra = {}) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite, ...extra });
  seedLog(ctx);
  ctx.window = ctx;   // consts.js publishes window.PhysicsConsts; TyreModel reads it at eval
  // AiStrategy reads its tyre numbers from TyreModel at eval (#7896; manifest HARD_EDGES).
  // AiDrive.traits reads DriverRatings.toTraits at call time (#7506 phase 12; Hash32 at its eval).
  for (const f of ["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-start.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-start.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), ctx, { filename: absSrc("js/race/sporting-regs.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-band.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-band.js") });   // AiDrive binds AiBand at eval (#9279)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-drive.js"), "utf8"), ctx,
    { filename: absSrc("js/physics/ai-drive.js") });
  S = vm.runInContext("AiStart", ctx);
  AS = vm.runInContext("AiStrategy", ctx);
  AB = vm.runInContext("AiBand", ctx);
  return vm.runInContext("AiDrive", ctx);
}

let S, AS, AB;   // AB: AiBand, the trail push/yield's home since #9279
const A = load();

// #7247: the strategy forwarders and the STRAT getter are gone; callers use AiStrategy.* directly.
test("AiDrive no longer forwards AiStrategy (pitNow, STRAT and the rest are AiStrategy's alone)", () => {
  for (const k of ["pitNow", "STRAT", "tyreClass", "tyrePace", "degCost", "splitStints", "stintPlan", "compoundFor", "strategyTemper", "tasteRoll", "wornPays"]) {
    assert.equal(A[k], undefined, `AiDrive.${k} is gone`);
    assert.notEqual(AS[k], undefined, `AiStrategy.${k} is the one home`);
  }
  assert.equal(A.pitNow === undefined && A.STRAT === undefined, true);
});

// #11719: the public bag is the game's API. A name only the tests read lives under `_t`, so every public key
// has a reader somewhere in js/ outside ai-drive.js (comments stripped: a comment is not a reader).
test("every public AiDrive key has a js/ reader outside ai-drive.js; test-only names live under _t", () => {
  const files = [];
  (function walk(dir) {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (rel.endsWith(".js") && rel !== "js/physics/ai-drive.js") files.push(rel);
    }
  })("js");
  const code = files.map((f) => readFileSync(join(ROOT, f), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1")).join("\n");
  // A reader names the module: `AiDrive.k` / `AiDrive?.k`, or a destructure `{ k } = AiDrive`. A bare-word match
  // let an unrelated same-named local mask an orphan (#12618: steer-tuning.js's PACE_REF, brake-cue.js's brakeTarget).
  const esc = (k) => k.replace(/\$/g, "\\$");
  const read = (k, text) => new RegExp(`\\bAiDrive\\s*\\??\\.\\s*${esc(k)}\\b`).test(text)
    || new RegExp(`\\{[^}]*\\b${esc(k)}\\b[^}]*\\}\\s*=\\s*AiDrive\\b`).test(text);
  // A tool outside js/ that reads a key through the VM is a reader too; each exception names its reader and the
  // VM alias it reads through, and is re-checked, so it lapses with the tool.
  const TOOL_READ = {
    humanYieldGrace: ["tools/check/ai-human.mjs", "Ai"],
    brakeTarget: ["tools/check/brake-cue-calibrate.mjs", "AI"],
  };
  for (const [k, [f, alias]] of Object.entries(TOOL_READ)) {
    assert.ok(new RegExp(`\\b${alias}\\.${esc(k)}\\b`).test(readFileSync(join(ROOT, f), "utf8")), `${f} still reads ${k}`);
  }
  const orphans = Object.keys(A).filter((k) => k !== "_t" && !TOOL_READ[k] && !read(k, code));
  assert.deepEqual(orphans, [], "public AiDrive keys with no js/ reader: move them to _t (or drop them)");
  for (const k of ["PACE_GAIN", "PACE_REF", "passHunger", "coverConcede", "softPairEdgeN", "pullReachM", "lapperReach", "otSide", "passReach",
    "yawScale", "otFireRate", "PASS_EDGE", "digOutBudget", "queuePress"]) {
    assert.equal(A[k], undefined, `AiDrive.${k} is test-only`);
    assert.notEqual(A._t[k], undefined, `AiDrive._t.${k} resolves`);
  }
  assert.equal(A.pairEdgeN, undefined, "pairEdgeN had no reader anywhere: internal only");
});

const mid = { craft: 0.75, awareness: 0.75, experience: 0.75, skill: 0.97 };
const ace = { craft: 0.96, awareness: 0.92, experience: 1.0, skill: 0.99 };
const rook = { craft: 0.70, awareness: 0.66, experience: 0.12, skill: 0.95 };

test("traits defaults match the mid-grid fallback", () => {
  const t = A.traits({});
  assert.equal(t.craft, 0.75);
  assert.equal(t.awareness, 0.75);
  assert.equal(t.experience, 0.75);
  assert.equal(t.consistency, 0.75);
});

test("traits writes a reused scratch (read before the next call)", () => {
  const a = A.traits({ craft: 0.1, awareness: 0.2, experience: 0.3, skill: 0.4 });
  assert.equal(a.craft, 0.1);
  const b = A.traits({ craft: 0.9 });
  assert.equal(a, b);
  assert.equal(b.craft, 0.9);
  assert.equal(b.awareness, 0.75);
});

test("look sample pool reuses rows across beginLook", () => {
  A.beginLook();
  A.pushLook(10, 0.01, 0.1);
  A.pushLook(24, 0.02, 0.2);
  const first = A.endLook();
  assert.equal(first.length, 2);
  assert.equal(first[0].d, 10);
  const row0 = first[0];
  A.beginLook();
  A.pushLook(12, 0.03, 0);
  const second = A.endLook();
  assert.equal(second, first);
  assert.equal(second.length, 1);
  assert.equal(second[0], row0);
  assert.equal(second[0].d, 12);
  assert.equal(second[0].k, 0.03);
});

test("indexed look windows preserve every brake decision and repeated-addition distance", () => {
  let seed = 83;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let run = 0; run < 600; run++) {
    const n = run % 65, ks = new Float64Array(n), mus = new Float64Array(n), banks = new Float64Array(n);
    const firstD = rnd() * 4.3, step = 1.7 + rnd() * 6.1;
    const ctx = { traits: [mid, ace, rook][run % 3], latMax: 22, brake: 8 + rnd() * 20,
      grip: 0.4 + rnd(), pace: 0.4 + rnd(), vmax: 92, diffCorner: 0.5 + rnd() * 0.5,
      aeroLoad: rnd(), speed: rnd() * 95, blocker: run % 3 === 0,
      blockerGap: rnd() * 22, blockerSpeed: rnd() * 80, roomL: rnd() * 5, roomR: rnd() * 5 };
    A.beginLook();
    for (let i = 0, d = firstD; i < n; i++, d += step) {
      ks[i] = (rnd() - 0.5) * 0.06; banks[i] = (rnd() - 0.5) * 0.6; mus[i] = A.bankGrip(banks[i]);
      A.pushLook(d, ks[i], banks[i], mus[i]);
    }
    const pooled = { ...A.brakeDecision({ ...ctx, samples: A.endLook() }) };
    const indexed = A.lookWindow(ks, mus, n, firstD, step, banks);
    assert.deepEqual({ ...A.brakeDecision({ ...ctx, samples: indexed }) }, pooled, `window ${run}, ${n} nodes`);
    assert.equal(A.lookWindow(ks, mus, n, firstD, step, banks), indexed, "window storage is reused");
  }
});

// #11366 R3: brakeTarget's staging columns grow geometrically — a rising sample
// count regrows O(log n) times, never once per new high past 64. Counted through
// the Float64Array constructor of a private VM, so AiDrive exports nothing for it.
test("brakeTarget's staging columns regrow at most O(log n) times for a rising n", () => {
  let made = 0, counting = false;
  class F64 extends Float64Array { constructor(...a) { super(...a); if (counting) made++; } }
  const keep = [S, AS, AB];
  const D = load({ Float64Array: F64 });
  [S, AS, AB] = keep;
  const ctx = { traits: mid, latMax: 22, brake: 20, grip: 1, pace: 1, vmax: 92, diffCorner: 1, aeroLoad: 0.5, speed: 70 };
  const rows = [];
  counting = true;
  for (let n = 1; n <= 4000; n++) {
    rows.push({ d: n * 2, k: 0.001, bank: 0 });
    if (n % 7 === 0 || n === 4000) D.brakeTarget({ ...ctx, samples: rows });
  }
  counting = false;
  assert.ok(made > 0 && made % 4 === 0, `allocations come in column sets of 4 (${made})`);
  assert.ok(made / 4 <= Math.ceil(Math.log2(4000 / 64)) + 1, `regrows ${made / 4}`);
});

// #11602 (P4): brakeTarget reads pace with brakeDecision's guard — a null or NaN pace is pace 1, not a 0.05 floor or NaN.
test("brakeTarget: a non-finite pace falls back to 1, like brakeDecision", () => {
  const rows = [{ d: 40, k: 0.02, bank: 0 }, { d: 90, k: 0.006, bank: 0 }];
  const base = { traits: mid, latMax: 22, brake: 20, grip: 1, vmax: 92, diffCorner: 1, aeroLoad: 0.5, speed: 70, samples: rows };
  const unset = A.brakeTarget({ ...base });
  assert.ok(Number.isFinite(unset));
  assert.ok(Object.is(A.brakeTarget({ ...base, pace: null }), unset), "null pace equals unset pace");
  assert.ok(Object.is(A.brakeTarget({ ...base, pace: NaN }), unset), "NaN pace equals unset pace");
  assert.ok(Object.is(A.brakeTarget({ ...base, pace: 1 }), unset), "unset pace is pace 1");
});

test("brakeTarget: a cached bank grip and the distance-term skip change no result (PERF-HUNT-4 B-F4)", () => {
  // The pooled sample carries mu = bankGrip(bank) (game.js caches it per node in c._lk); a hand-built one may not.
  // The loop skips a sample whose distance term alone reaches the tightest budget so far — exact, and with
  // `continue` the minimum stays independent of sample order.
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  for (let n = 0; n < 400; n++) {
    const rows = [];
    for (let j = 0, m = 4 + ((rnd() * 36) | 0); j < m; j++) {
      rows.push({ d: j * 4 + rnd() * 4, k: (rnd() < 0.3 ? rnd() * 0.03 : rnd() * 0.001) * (rnd() < 0.5 ? -1 : 1), bank: rnd() < 0.3 ? rnd() * 0.15 : 0 });
    }
    const ctx = { traits: mid, latMax: 22, brake: 18 + rnd() * 8, grip: 0.9 + rnd() * 0.2, pace: 1, vmax: 92, diffCorner: 1, aeroLoad: 0.5, speed: 70 };
    A.beginLook(); for (const r of rows) A.pushLook(r.d, r.k, r.bank);
    const pooled = A.brakeTarget({ ...ctx, samples: A.endLook() });
    A.beginLook(); for (const r of rows) A.pushLook(r.d, r.k, r.bank, A.bankGrip(r.bank));
    assert.ok(Object.is(A.brakeTarget({ ...ctx, samples: A.endLook() }), pooled), "a cached mu must equal the computed one");
    assert.ok(Object.is(A.brakeTarget({ ...ctx, samples: rows }), pooled), "a hand-built sample without mu computes it");
    assert.ok(Object.is(A.brakeTarget({ ...ctx, samples: rows.slice().reverse() }), pooled), "order-independent");
    // The reference: every sample solved, no skip (the loop before B-F4).
    let ref = Infinity;
    for (const s of rows) {
      const vC = A.rivalCornerSpeed(Math.max(Math.abs(s.k), 1e-5), 22 * Math.cos(s.bank) * ctx.grip, 1, 92, 9 * Math.sin(s.bank)) * mid.skill;
      const e = vC * vC + 2 * ctx.brake * 0.85 * Math.max(s.d, 1);
      if (e >= 0 && e < ref) ref = e;
    }
    assert.ok(Math.abs(pooled - Math.sqrt(ref)) < 1e-9 * Math.sqrt(ref), `skip changed the tightest sample: ${pooled} vs ${Math.sqrt(ref)}`);
  }
  assert.equal(A.bankGrip(0), 1);
  assert.equal(A.bankGrip(undefined), 1);
  // Infinity / NaN bank must not poison latMax (sin(Infinity) is NaN).
  assert.equal(A.bankGrip(Infinity), 1);
  assert.equal(A.bankGrip(NaN), 1);
  assert.ok(Number.isFinite(A.cornerSpeed(0.05, NaN, 1, 72)));
  assert.equal(A.cornerSpeed(0.05, NaN, 1, 72), A.cornerSpeed(0.05, 0, 1, 72));
});

test("a bank contributes signed gravity to the corner speed limit", () => {
  const limit = bank => A.brakeTarget({ traits: mid, samples: [{ d: 1, k: 0.03, bank }], gravity: 9 });
  assert.ok(limit(0.12) > limit(0));
  assert.ok(limit(-0.12) < limit(0));
});

test("awareness shortens the stuck dig-out threshold", () => {
  assert.ok(A.stuckThreshold(ace) < A.stuckThreshold(rook));
  assert.ok(A.stuckThreshold(mid) > 0.4 && A.stuckThreshold(mid) < 1.2);
});

test("local wetness and fog widen open headway without stacking or costing a pass (#15548)", () => {
  const gap = (wet, fog, tight = 0, street = false, speed = 40) =>
    A.followGap(mid, street, speed, tight, null, 0, null, null, 0, wet, fog);
  const dry = A.followGap(mid, false, 40);
  assert.equal(gap(0, false), dry);
  const at40 = seconds => 6 + 40 * (A._t.followTime(mid) + seconds);
  assert.equal(gap(0.5, false), at40(0.05));
  assert.equal(gap(1, false), at40(0.10));
  assert.equal(gap(0, true), at40(0.10));
  assert.equal(gap(1, true), at40(0.10));
  assert.equal(gap(1, true, 1), gap(0, false, 1), "latched, armed or towing");
  assert.equal(gap(1, true, 0, true), gap(0, false, 0, true), "street metre gap");
  assert.equal(gap(1, true, 0, false, 70), 28);
});

test("the follow gap is a time headway: s0 + v·T, awareness widens T", () => {
  assert.equal(A._t.followBase(false), 6);
  assert.equal(A._t.followBase(true), 8);
  assert.ok(A._t.followTime(ace) > A._t.followTime(rook), "awareness leaves more time");
  const T = A._t.followTime(mid);
  assert.ok(T >= 0.15 && T <= 0.30, `T ${T} s outside the 0.15..0.30 s band`);
  // IN SECONDS AT SPEED: the gap grows with speed (it was a flat ~7.5 m, 0.1 s at 75 m/s)
  const g40 = A.followGap(mid, false, 40), g20 = A.followGap(mid, false, 20);
  assert.ok(Math.abs(g40 - (6 + 40 * T)) < 1e-9 && g40 > g20, `gap at 40 m/s ${g40}`);
  assert.ok((g40 - 6) / 40 > 0.15, "more than 0.15 s of headway at racing speed (the old pad was ~0.04 s)");
  // a latched/armed pass or a tow tightens it to 0.05 s; `extra` adds seconds
  assert.ok(Math.abs(A.followGap(mid, false, 40, 1) - (6 + 40 * 0.05)) < 1e-9);
  // STREETS keep the metre gap (8 m + the old awareness pad, halved), only the first-lap `extra` is time
  assert.ok(Math.abs(A.followGap(mid, true, 40, 1) - (8 + (-0.8 + 3 * 0.75) * 0.5)) < 1e-9, "street: the old gap, tight or not");
  assert.equal(A.followGap(mid, true, 40, 0), A.followGap(mid, true, 20, 1), "street: not a headway");
  assert.ok(Math.abs(A.followGap(mid, true, 40, 0, null, 0, null, null, 0.2) - A.followGap(mid, true, 40, 0) - 8) < 1e-9, "street: the first lap still adds time");
  assert.ok(A.followGap(ace, true, 30) > A.followGap(rook, true, 30), "street: awareness still widens it");
  assert.ok(Math.abs(A.followGap(mid, false, 40, 0, null, 0, null, null, 0.1) - (6 + 40 * (T + 0.1))) < 1e-9);
  // ...and it stays inside the tow's reach (TOW_RANGE 34 m) at any speed
  assert.ok(A.followGap(ace, false, 95) <= 28, `capped: ${A.followGap(ace, false, 95)}`);
  assert.equal(A.followGap(mid, false, 0), 6, "at a standstill it is s0");
});

test("aware drivers yield more on contact", () => {
  assert.ok(A.contactGive(true, ace) < A.contactGive(true, rook));
  assert.equal(A.contactGive(false, ace), 1);
  assert.ok(A.contactGive(true, mid, true) < A.contactGive(true, mid, false),
    "streets yield more so a player lean-on pass sticks");
});

test("experience smooths steer and softens panic unstuck", () => {
  assert.ok(A.steerDamp(ace) > A.steerDamp(rook));
  assert.ok(A.unstuckPull(ace) < A.unstuckPull(rook));
  assert.ok(A.unstuckPull(rook, true) < A.unstuckPull(rook, false),
    "street unstuck must not yank a car into the Armco");
});

test("OT fire rate rises with craft and a clean window", () => {
  const clean = {
    traits: ace, blockerGap: 4, gapAhead: 4, roomL: 4, roomR: 1.5,
    speed: 60, aheadSpeed: 55, kAhead: 0.001, street: false,
  };
  const dirty = {
    traits: rook, blockerGap: 8, gapAhead: 8, roomL: 0.8, roomR: 0.8,
    speed: 55, aheadSpeed: 56, kAhead: 0.02, street: true,
  };
  assert.ok(A._t.otFireRate(clean) > A._t.otFireRate(dirty));
  // Mid-grid open window should sit near the historical λ≈0.7 ballpark.
  const midOpen = {
    traits: mid, blockerGap: 5, gapAhead: 5, roomL: 3, roomR: 2,
    speed: 58, aheadSpeed: 54, kAhead: 0.002, street: false,
  };
  const r = A._t.otFireRate(midOpen);
  assert.ok(r > 0.25 && r < 1.8, `mid-open rate ${r} out of band`);
});

// #14976 R10: one trait at a time in ONE window, so each multiplier must do its own work (the ace/rookie pair above
// differs in the window too, which alone separates them).
test("OT fire rate: craft, awareness and experience each move it on their own", () => {
  const rate = (t) => A._t.otFireRate({
    traits: { ...mid, ...t }, blockerGap: 5, gapAhead: 5, roomL: 3, roomR: 2,
    speed: 58, aheadSpeed: 54, kAhead: 0.002, street: false,
  });
  assert.ok(rate({ craft: 1 }) > rate({ craft: 0 }) * 2, "a crafty driver fires far more often");
  assert.ok(rate({ awareness: 0 }) > rate({ awareness: 1 }) * 1.3, "a careful driver is slower to pull the trigger");
  assert.ok(rate({ experience: 1 }) > rate({ experience: 0 }) * 1.3, "a rookie hesitates");
});

test("otShouldFire respects the roll and dt (deterministic)", () => {
  const ctx = {
    traits: mid, blockerGap: 5, gapAhead: 5, roomL: 3, roomR: 2,
    speed: 58, aheadSpeed: 54, kAhead: 0.002, street: false,
  };
  const rate = A._t.otFireRate(ctx);
  const p = 1 - Math.exp(-rate * (1 / 60));
  assert.equal(A.otShouldFire(0, 1 / 60, ctx), true);          // roll 0 always fires
  assert.equal(A.otShouldFire(0.999, 1 / 60, ctx), p > 0.999); // near-1 almost never
  assert.equal(A.otShouldFire(p - 1e-9, 1 / 60, ctx), true);
  assert.equal(A.otShouldFire(p + 1e-9, 1 / 60, ctx), false);
});

test("wantBoost catches and defends; banks when aware and rich-not-needed", () => {
  // Catching on a straight with mid charge
  assert.equal(A.wantBoost({
    traits: mid, energy: 0.3, kAhead60: 0.001, otActive: false,
    towCar: true, towGap: 12, towSpeed: 55, speed: 57,
  }), true);
  // Aware driver with lowish charge and nobody around → bank
  assert.equal(A.wantBoost({
    traits: ace, energy: 0.3, kAhead60: 0.001, otActive: false,
    towCar: false, chaser: false,
  }), false);
  // Rich clear straight → deploy
  assert.equal(A.wantBoost({
    traits: mid, energy: 0.7, kAhead60: 0.001, otActive: false,
  }), true);
  // Corner ahead → no
  assert.equal(A.wantBoost({
    traits: mid, energy: 0.9, kAhead60: 0.02, otActive: false,
  }), false);
  // OT window always deploys
  assert.equal(A.wantBoost({
    traits: mid, energy: 0.05, kAhead60: 0.02, otActive: true,
  }), true);
});

// #14976 R11: the bank clause only shows where "rich" would otherwise deploy: an attacking team (rich above 0.47) with a
// driver who likes to spend (ersBias 1: above 0.41; overcharge deploy map: above 0.36). Neutral hold banks below 0.40,
// and the harvest map moves that line to 0.44.
test("wantBoost: an aware driver alone on the straight banks charge a rich map would spend, and harvest banks more", () => {
  const attack = { speed: 110, accel: 110, cornering: 85, braking: 85 };
  const alone = (o) => A.wantBoost({
    traits: { ...mid, awareness: 0.92, ersBias: 1 }, stats: attack, kAhead60: 0.001, otActive: false, ...o,
  });
  const low = { energy: 0.38, ersDeploy: 1 };
  assert.equal(alone({ ...low, traits: { ...mid, awareness: 0.75, ersBias: 1 } }), true, "control: a less aware driver spends it");
  assert.equal(alone(low), false, "the aware driver banks it");
  assert.equal(alone({ ...low, towCar: true, towGap: 12, towSpeed: 55, speed: 57 }), true, "but not while catching");
  assert.equal(alone({ energy: 0.42 }), true, "midpoint harvest map: above its 0.40 bank line");
  assert.equal(alone({ energy: 0.42, ersRegen: 1 }), false, "full harvest map: still banking up to 0.44");
  assert.equal(alone({ energy: 0.38, ersDeploy: 1, ersRegen: 0 }), true, "no-harvest map: its bank line drops to 0.36");
});

test("wantBoost keeps a reserve when defending: no defence at or below 0.12 charge (#6546 P1)", () => {
  const defend = { traits: mid, kAhead60: 0.001, otActive: false, chaser: true, chaserGap: 8, chaserSpeed: 56, speed: 55 };
  assert.equal(A.wantBoost({ ...defend, energy: 0.05 }), false, "a train defence must not drain the battery flat");
  assert.equal(A.wantBoost({ ...defend, energy: 0.12 }), false);
  assert.equal(A.wantBoost({ ...defend, energy: 0.15 }), true, "above the reserve it still defends (0.25 held trains longer)");
});

test("diffCorner: a level with corner <= 1 is the pre-#6565 formula exactly; HARD caps at its own corner", () => {
  const old = (corner, skill, band, trim) => Math.min(1 / skill, Math.min(1, corner * (1 + band)) * trim);
  for (const [corner, band] of [[0.93, 0.18], [0.97, 0.08], [1, 0.02]]) {
    for (const skill of [0.86, 0.93, 1, 1.04]) for (const trim of [0.95, 1, 1.03]) {
      assert.equal(A.diffCorner(corner, skill, band, trim), old(corner, skill, band, trim), `corner ${corner} skill ${skill} trim ${trim}`);
    }
  }
  for (const skill of [0.9, 1, 1.05]) for (const trim of [0.97, 1, 1.05]) {
    assert.ok(skill * A.diffCorner(1.072, skill, 0.02, trim) <= 1.072 + 1e-12, "HARD never past sqrt(PLAYER_GRIP)");
  }
});

// Physics hunt 2026-10-10 (item 6): the catching / defending / attacking closing
// rates were raw m/s (towSpeed - 1, speed - 2, blockerSpeed - 1), so the same
// situation on the standard scale flipped with OVERALL SPEED. They ride vTop now.
test("wantBoost and the attack late-brake read the same at every PACE (closing rates ride vTop)", () => {
  for (const pace of [0.5, 1.3]) {
    const vTop = 72 * pace, v = (x) => x * pace;
    // Catching: 0.8 std m/s slower than the car ahead (inside the 1 m/s band).
    assert.equal(A.wantBoost({
      traits: mid, energy: 0.3, kAhead60: 0.001, otActive: false, vTop,
      towCar: true, towGap: 12, towSpeed: v(55.8), speed: v(55),
    }), true, `catching at pace ${pace}`);
    // Defending: a chaser 1.6 std m/s slower (inside the 2 m/s band).
    assert.equal(A.wantBoost({
      traits: mid, energy: 0.3, kAhead60: 0.001, otActive: false, vTop,
      chaser: true, chaserGap: 8, chaserSpeed: v(53.4), speed: v(55),
    }), true, `defending at pace ${pace}`);
    // Attacking a blocker 0.8 std m/s quicker: the craft late-brake still applies.
    const samples = [{ d: 50, k: 0.018, bank: 0 }];
    const base = { samples, latMax: 22, brake: 22, grip: 1, pace, vmax: 72 };
    const plain = A.brakeTarget({ ...base, traits: ace });
    const attack = A.brakeTarget({ ...base, traits: ace, blocker: true, blockerGap: 8,
      blockerSpeed: v(50.8), speed: v(50), roomL: 3, roomR: 1 });
    assert.ok(attack > plain, `attacking at pace ${pace}: ${attack} vs ${plain}`);
  }
});

// verify-physics #3 (2026-10-04): the pedal is FEED-FORWARD + a P trim. The
// planner budgets 0.85·brake of deceleration over each sample's distance, so a
// car riding its own envelope needs pedal 0.85 there — a pure P band (0.2 at
// 1 m/s over, 1.0 at 7) reached that only at ~6 m/s of standing overspeed and
// the AI arrived 12-41 % above its planned corner speed (VM, monza).
test("brakeDecision: no pedal under the envelope, the planner's 0.85 budget on it, full pedal far over it", () => {
  const samples = [
    { d: 40, k: 0.02, bank: 0 },
    { d: 80, k: 0.01, bank: 0 },
  ];
  const base = { traits: mid, samples, latMax: 22, brake: 22, grip: 1 };
  const lim = A.brakeTarget(base);
  // brakeDecision returns a reused scratch (pairContact/_ct contract) — copy
  // fields before the next call.
  const on = Object.assign({}, A.brakeDecision({ ...base, speed: lim + 1.05 }));
  const hard = Object.assign({}, A.brakeDecision({ ...base, speed: lim + 10 }));
  const ok = Object.assign({}, A.brakeDecision({ ...base, speed: lim - 1 }));
  assert.equal(ok.braking, false);
  assert.equal(ok.ff, 0);
  assert.equal(on.braking, true);
  assert.ok(on.ff > 0.85 && on.ff < 0.95, `on the envelope the feed-forward is the planner's budget (ff ${on.ff})`);
  assert.ok(on.brakeLvl >= on.ff && on.brakeLvl < 0.96, `and the P trim only trims (pedal ${on.brakeLvl})`);
  assert.ok(on.brakeLvl <= hard.brakeLvl);
  assert.equal(hard.brakeLvl, 1);
});

test("brakeDecision's P trim compares the overspeed on the standard (pace) scale", () => {
  const samples = [{ d: 160, k: 0.004, bank: 0 }];
  const decisions = [1, 0.84, 0.5].map((pace) => {
    const base = { traits: mid, samples, latMax: 22, brake: 22, grip: 1, pace, vmax: 72 };
    const lim = A.brakeTarget(base);
    return Object.assign({}, A.brakeDecision({ ...base, speed: lim + 1.3 * pace }));
  });
  for (const d of decisions) {
    assert.equal(d.braking, true);
    assert.ok(d.brakeLvl < 1, `anti-vacuity: unclamped (${d.brakeLvl})`);
    assert.ok(Math.abs((d.brakeLvl - d.ff) - (decisions[0].brakeLvl - decisions[0].ff)) < 1e-12,
      `same trim at every pace (${d.brakeLvl - d.ff} vs ${decisions[0].brakeLvl - decisions[0].ff})`);
  }
});

test("closed loop: braking into one corner arrives within 1 m/s of the planned corner speed", () => {
  // The executor game.js runs: v -= brake·brakeLvl·dt while braking. One
  // corner 300 m ahead (k 0.02, vC ~33 m/s) approached at 70 m/s.
  const k = 0.02, dt = 1 / 60, brake = 22;
  let v = 70, s = 0, vAtCorner = null;
  const vC = A.rivalCornerSpeed(k, 22, 1, 72);
  for (let i = 0; i < 60 * 20 && vAtCorner === null; i++) {
    const d = 300 - s;
    if (d <= 1) { vAtCorner = v; break; }
    const samples = [];
    for (let x = 4; x <= Math.min(d, 160); x += 4) samples.push({ d: x, k: x >= d - 2 ? k : 0.0001, bank: 0 });
    if (d < 160) samples.push({ d, k, bank: 0 });
    const br = A.brakeDecision({ traits: mid, samples, latMax: 22, brake, grip: 1, speed: v, pace: 1, vmax: 72 });
    if (br.braking) v = Math.max(0, v - brake * br.brakeLvl * dt);
    s += v * dt;
  }
  assert.ok(vAtCorner !== null, "reached the corner");
  assert.ok(vAtCorner - vC < 1.0, `arrived at ${vAtCorner.toFixed(2)} m/s for a planned ${vC.toFixed(2)} (old P band: +5.9 m/s)`);
  assert.ok(vAtCorner > vC - 2, `and did not stop short (${vAtCorner.toFixed(2)})`);
});

test("craft late-brake raises the limit when attacking with room", () => {
  const samples = [{ d: 50, k: 0.018, bank: 0 }];
  const plain = A.brakeTarget({
    traits: mid, samples, latMax: 22, brake: 22, grip: 1,
  });
  const attack = A.brakeTarget({
    traits: ace, samples, latMax: 22, brake: 22, grip: 1,
    blocker: true, blockerGap: 8, blockerSpeed: 50, speed: 55,
    roomL: 3, roomR: 1,
  });
  assert.ok(attack > plain);
});

test("aggression closes the follow gap and yields less on contact (spacing half)", () => {
  const hot = { ...mid, aggression: 1 };
  const cold = { ...mid, aggression: -1 };
  const neut = { ...mid, aggression: 0 };
  const gap = (t, tight) => A.followGap(t, false, 40, tight || 0);
  // Open following is historical (pace ladder); spacing bites when a pass is tight.
  assert.equal(gap(hot), gap(neut), "open follow ignores aggression");
  assert.equal(gap(neut), A.followGap(mid, false, 40), "aggression 0 is the historical headway");
  assert.ok(gap(hot, 1) < gap(neut, 1) && gap(neut, 1) < gap(cold, 1),
    `tight pass headway shrinks with aggression (${gap(hot, 1)} < ${gap(neut, 1)} < ${gap(cold, 1)})`);
  assert.ok(gap(hot, 0.6) < gap(neut, 0.6), "armed/tow partial tight still bites");
  assert.equal(A.followGap(hot, true, 40), A.followGap(cold, true, 40), "streets keep the metre gap");
  assert.ok(A.contactGive(true, hot) < A.contactGive(true, neut)
    && A.contactGive(true, neut) < A.contactGive(true, cold), "less give as aggression rises");
  assert.equal(A.contactGive(true, neut), A.contactGive(true, mid));
  assert.ok(A.contactGive(true, hot, true) < A.contactGive(true, neut, true), "street contact still monotone");
  assert.ok(A.contactGive(true, hot, true) < A.contactGive(true, hot, false), "streets still yield more than permanents");
  assert.equal(A.contactGive(false, hot), 1);
});

test("aggression raises otFireRate and shortens queue patience (fire half)", () => {
  const base = {
    traits: { ...mid, aggression: 0 }, blockerGap: 5, gapAhead: 5, roomL: 3, roomR: 2,
    speed: 58, aheadSpeed: 54, kAhead: 0.002, street: false,
  };
  const hot = { ...base, traits: { ...mid, aggression: 1 } };
  const cold = { ...base, traits: { ...mid, aggression: -1 } };
  assert.ok(A._t.otFireRate(hot) > A._t.otFireRate(base));
  assert.ok(A._t.otFireRate(base) > A._t.otFireRate(cold));
  assert.ok(A._t.queuePatience(hot.traits) < A._t.queuePatience(base.traits));
  assert.ok(A.passHold(hot.traits) > A.passHold(base.traits));
});

test("optimism raises brakeTarget entry speed when attacking, and only then (#5330)", () => {
  const samples = [{ d: 50, k: 0.018, bank: 0 }];
  // Attacking (a closing blocker inside 16 m) with no room, so the craft late-brake stays out of it.
  const atk = { samples, latMax: 22, brake: 22, grip: 1, blocker: true, blockerGap: 8, speed: 40, blockerSpeed: 40, roomL: 0, roomR: 0 };
  const neut = A.brakeTarget({ ...atk, traits: { ...mid, optimism: 0 } });
  const opt = A.brakeTarget({ ...atk, traits: { ...mid, optimism: 1 } });
  const shy = A.brakeTarget({ ...atk, traits: { ...mid, optimism: -1 } });
  assert.equal(opt / neut, 1.012);
  assert.equal(shy / neut, 0.988);
  // Solo, optimism is not a pace term: team-mates on identical cars lap alike.
  const solo = { samples, latMax: 22, brake: 22, grip: 1 };
  const soloNeut = A.brakeTarget({ ...solo, traits: { ...mid, optimism: 0 } });
  assert.equal(A.brakeTarget({ ...solo, traits: { ...mid, optimism: 1 } }), soloNeut);
  assert.equal(A.brakeTarget({ ...solo, traits: { ...mid, optimism: -1 } }), soloNeut);
});

test("traits defaults style axes to neutral", () => {
  const t = A.traits({});
  assert.equal(t.aggression, 0);
  assert.equal(t.optimism, 0);
});

test("compound-corner brake limits exactly match the tightest individual sample", () => {
  let seed = 8556;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let run = 0; run < 200; run++) {
    const samples = Array.from({ length: 40 }, () => ({
      d: 12 + rnd() * 148, k: (rnd() - 0.5) * 0.16, bank: rnd() * 0.45,
    }));
    const ctx = { traits: { ...mid, skill: 0.8 + rnd() * 0.2 }, samples,
      aeroLoad: rnd(), latMax: 22, brake: 22, grip: 0.4 + rnd(),
      pace: [0.05, 0.5, 1, 2, undefined][run % 5], vmax: [1, 72, 120, undefined][run % 4],
      blocker: run % 2 === 0, blockerGap: 8, blockerSpeed: 50, speed: 55,
      roomL: 3, roomR: 1, errMul: run % 3 === 0 ? 1.05 : 1 };
    const expected = Math.min(...samples.map(s => A.brakeTarget({ ...ctx, samples: [s] })));
    assert.equal(A.brakeTarget(ctx), expected);
    assert.equal(A.brakeTarget({ ...ctx, samples: samples.slice().reverse() }), expected);
  }
  assert.equal(A.brakeTarget({ traits: mid, samples: [] }), 1e6);
});

test("brake planner carries the public corner envelope across consecutive pace settings", () => {
  for (const pace of [undefined, 0.05, 0.5, 1, 2, 0.5]) {
    for (const vmax of [undefined, 1, 72, 120]) {
      const sample = { d: 4, k: 0.03, bank: 0.2 };
      const corner = A.rivalCornerSpeed(sample.k, 22 * Math.cos(sample.bank), pace, vmax, 9 * Math.sin(sample.bank)) * mid.skill;
      const expected = Math.sqrt(corner * corner + 2 * 22 * 0.85 * sample.d);
      assert.equal(A.brakeTarget({ traits: mid, samples: [sample], latMax: 22, brake: 22, pace, vmax }), expected);
    }
  }
});

test("adaptLane nudges toward the freer side under density", () => {
  const a = A.adaptLane(0, {
    traits: mid, nearby: 3, roomL: 0.5, roomR: 3.5, baseLane: 0,
  }, 0.5);
  const b = A.adaptLane(0, {
    traits: mid, nearby: 3, roomL: 3.5, roomR: 0.5, baseLane: 0,
  }, 0.5);
  assert.ok(a > 0, `expected rightward nudge, got ${a}`);
  assert.ok(b < 0, `expected leftward nudge, got ${b}`);
  // Sparse traffic: no move on permanents
  assert.equal(A.adaptLane(0.2, { traits: mid, nearby: 1, roomL: 0.5, roomR: 4, baseLane: 0.2 }, 0.5), 0.2);
  // Streets: held in a train behind ONE car still fans once queue pressure builds.
  const pressed = A.adaptLane(0, {
    traits: mid, nearby: 1, queueT: 60, street: true, roomL: 0.5, roomR: 3.5, baseLane: 0,
  }, 0.5);
  assert.ok(pressed > 0,
    `street queue pressure must fan a one-car train toward the freer side, got ${pressed}`);
  assert.equal(A.adaptLane(0.2, {
    traits: mid, nearby: 1, queueT: 60, street: false, roomL: 0.5, roomR: 4, baseLane: 0.2,
  }, 0.5), 0.2, "permanents keep the dens≥2 gate");
  // Dense traffic must not accumulate forever — damp toward home±step, not lane+step.
  let lane = 0;
  for (let i = 0; i < 120; i++) {
    lane = A.adaptLane(lane, {
      traits: mid, nearby: 4, roomL: 0.4, roomR: 3.5, baseLane: 0,
    }, 1 / 60);
  }
  assert.ok(Math.abs(lane) < 0.5, `lane crept too far: ${lane}`);
});

test("#7671 defendPull does not cover a chaser a lap or more down", () => {
  // #7495 row 2: the chaser scan wraps progress, so a backmarker close behind
  // spent the one defendOnce cover; ctx.lapped (game.js) now skips it.
  const cover = { traits: ace, speed: 50, chaser: true, chaserGap: 6, chaserSpeed: 54, kA: 0.01, roomL: 3.0, roomR: 1.0, street: false };
  assert.ok(A.defendPull(cover) < 0, "precondition: a lead-lap chaser is covered");
  assert.equal(A.defendPull({ ...cover, lapped: true }), 0);
});

test("isBoxed: a street follow-train is not a wedge", () => {
  // Permanent: in-lane car within 6 m still counts as boxed (old rule).
  assert.equal(A.isBoxed({
    contactT: 0, roomL: 4, roomR: 4, blocker: true, blockerGap: 5, street: false,
  }), true);
  // Street: same train with open sides is just following, not stuck.
  assert.equal(A.isBoxed({
    contactT: 0, roomL: 4, roomR: 4, blocker: true, blockerGap: 5, street: true,
  }), false);
  // Street: train PLUS tight sides is a real wedge.
  assert.equal(A.isBoxed({
    contactT: 0, roomL: 1.2, roomR: 1.1, blocker: true, blockerGap: 4, street: true,
  }), true);
  // A sandwich boxes anywhere.
  assert.equal(A.isBoxed({ contactT: 0, roomL: 1.0, roomR: 1.0, street: false }), true);
});

test("isBoxed: contact needs the room to be gone too", () => {
  // THE DEFECT: `contactT > 0` was the first line of isBoxed, so any rub — even
  // side by side on a 15 m permanent — read as wedged. Boxed feeds stuckT feeds
  // unstuckActive, which cancels braking and yanks the car sideways, so leaning
  // on an AI switched it into dig-out mode with a whole lane still free.
  assert.equal(A.isBoxed({ contactT: 0.22, roomL: 5, roomR: 5, street: false }), false);
  assert.equal(A.isBoxed({ contactT: 0.22, roomL: 5, roomR: 5, street: true }), false);
  // Contact with the room actually gone is still a wedge, on both surfaces.
  assert.equal(A.isBoxed({ contactT: 0.22, roomL: 1.4, roomR: 1.5, street: false }), true);
  assert.equal(A.isBoxed({ contactT: 0.22, roomL: 1.4, roomR: 1.5, street: true }), true);
  // …and the contact clause is the ONLY thing separating those two rows: with
  // it cleared, the same tight-but-not-sandwiched room is not boxed.
  assert.equal(A.isBoxed({ contactT: 0, roomL: 1.4, roomR: 1.5, street: false }), false);
});

test("aiRescueDelay: contact is patience, never a veto", () => {
  const free = A.aiRescueDelay(false), held = A.aiRescueDelay(true);
  assert.ok(Number.isFinite(held), "a contacting car must still be rescuable");
  assert.ok(held > free, `contact should wait longer, got ${held} vs ${free}`);
  assert.equal(free, 4, "the no-contact delay is the one that shipped");
  // Escalated dig-out: short arm — contact patience already ran while digging.
  assert.ok(A.aiRescueDelay(false, true) < free);
  assert.ok(A.aiRescueDelay(true, true) < held);
});

test("dig-out has a budget — past it, rescue must be allowed to arm", () => {
  // THE DEFECT: unstuckActive permanently vetoed aiStuck (`!unstuckActive`), so
  // a car boxed at 0 m/s on monaco climbed stuckT to 7.6 s with rescueT = 0
  // forever. Dig-out is the first recovery; when it fails, rescue is the second.
  const budget = A._t.digOutBudget(mid);
  assert.ok(budget > 1.5 && budget < 5,
    `dig-out budget must be a few seconds, got ${budget}`);
  assert.ok(A._t.digOutBudget(ace) < A._t.digOutBudget(rook),
    "aware drivers escalate to rescue sooner");
  assert.ok(A._t.digOutBudget(mid, true) < A._t.digOutBudget(mid, false),
    "streets escalate sooner — walls leave less room for dig-out");
  const thresh = A.stuckThreshold(mid);
  assert.equal(A.digOutEscalated(thresh, mid), false, "just armed: still digging");
  assert.equal(A.digOutEscalated(thresh + budget - 0.05, mid), false);
  assert.equal(A.digOutEscalated(thresh + budget + 0.05, mid), true,
    "past dig-out budget: escalate to rescue");
});

test("dig-out escalation holds until dig-out ends — a partial yank cannot re-veto rescue", () => {
  // THE DEFECT (monaco, stalled pole car, 2026-10-07): dig-out's sideways yank
  // dipped stuckT just under thresh + budget while the car still crawled, so
  // digEsc flickered false, `!unstuckActive` vetoed rescue again and rescueT
  // bled from 1.23 to 0 — a 5.3 s crawl against a 5 s cap.
  assert.equal(A.digOutHeld(false, false, true), false, "digging, never escalated: dig-out keeps its budget");
  assert.equal(A.digOutHeld(false, true, true), true, "escalates past the budget");
  assert.equal(A.digOutHeld(true, false, true), true, "stuckT dipped under the line mid-dig: still escalated");
  assert.equal(A.digOutHeld(true, false, false), false, "dig-out ended (free or rescued): latch clears");
  assert.equal(A.digOutHeld(true, true, false), true, "escalatedNow always wins");
});

test("otSide: a tie does not send the whole queue one way", () => {
  const flat = { roomL: 4, roomR: 4, kAhead: 0, lane: 0 };
  // Clearly freer side always wins, whatever the corner or the lane says.
  assert.equal(A._t.otSide({ ...flat, roomR: 6, kAhead: 0.01, lane: -0.5 }), 1);
  assert.equal(A._t.otSide({ ...flat, roomL: 6, kAhead: -0.01, lane: 0.5 }), -1);
  // Even room: the inside of the next corner. +k is a LEFT-hander (measured,
  // AGENTS.md), so the inside is -x — the same -sign(k) the racing line uses.
  assert.equal(A._t.otSide({ ...flat, kAhead: 0.01 }), -1);
  assert.equal(A._t.otSide({ ...flat, kAhead: -0.01 }), 1);
  // Even room on a straight: the car's own lane sign, so a pack fans out both
  // ways instead of every car picking the same side (the old `>=` default).
  assert.equal(A._t.otSide({ ...flat, lane: 0.4 }), 1);
  assert.equal(A._t.otSide({ ...flat, lane: -0.4 }), -1);
});

test("otPull: a queue-limited car pulls out even though it is slower", () => {
  const base = {
    street: false, traits: { craft: 0.8, awareness: 0.7, experience: 0.8 },
    blockerSpeed: 40, blockerGap: 8, roomL: 4, roomR: 4, kAhead: 0, lane: 0,
    team: null, seat: null, stats: null, other: null,
  };
  // THE DEFECT: the trigger was "I am ALREADY faster than the car ahead", which
  // a queued car can never be — the queue cap holds it ~6 m/s BELOW the
  // blocker's pace by construction, so the one car that most needed to pull out
  // never did and the train never broke up.
  assert.equal(A.otPull({ ...base, speed: 34, freeSpeed: 0 }), 0, "the old trigger, unchanged");
  assert.notEqual(A.otPull({ ...base, speed: 34, freeSpeed: 55 }), 0,
    "a car whose free pace clears the blocker must commit even while capped");
  // …and a car that is genuinely no quicker still stays put, capped or not.
  assert.equal(A.otPull({ ...base, speed: 34, freeSpeed: 41 }), 0);
  // The already-closing path is untouched.
  assert.notEqual(A.otPull({ ...base, speed: 46, freeSpeed: 0 }), 0);
});

// #14976 R8: craft alone, same gap and road. Attack: 0.75..1.3 of the pull; defence: 0.2..1.1 m of cover.
test("craft widens the attacking pull and strengthens the cover", () => {
  const at = (craft) => ({ ...mid, craft });
  const ot = (craft, street) => Math.abs(A.otPull({
    traits: at(craft), street, speed: 58, blockerSpeed: 52, blockerGap: 8, roomL: 1.2, roomR: 3.4,
  }));
  assert.ok(ot(0, false) > 0, "precondition: the weakest attacker still pulls out");
  assert.ok(ot(1, false) > ot(0.5, false) * 1.1 && ot(0.5, false) > ot(0, false) * 1.1,
    `permanent pull rises with craft: ${ot(0, false)} / ${ot(0.5, false)} / ${ot(1, false)}`);
  const cover = (craft, kA) => Math.abs(A.defendPull({
    traits: at(craft), speed: 50, chaser: true, chaserGap: 6, chaserSpeed: 54, kA, x: 0, other: { x: 1.5 }, roomL: 3, roomR: 3, street: false,
  }));
  for (const [where, kA] of [["corner", 0.01], ["straight", 0]]) {
    assert.ok(cover(0, kA) > 0, `precondition: the weakest defender still covers (${where})`);
    assert.ok(cover(1, kA) > cover(0.5, kA) * 1.3 && cover(0.5, kA) > cover(0, kA) * 1.3,
      `${where} cover rises with craft: ${cover(0, kA)} / ${cover(0.5, kA)} / ${cover(1, kA)}`);
  }
});

test("letPass: awareness commits earlier, yield fits a permanent lane", () => {
  const shy = { craft: 0.5, awareness: 0.2, experience: 0.2 };
  const alert = { craft: 0.5, awareness: 0.95, experience: 0.9 };
  assert.ok(A.letPassDelay(alert) < A.letPassDelay(shy), "awareness yields sooner");
  assert.ok(A.letPassDelay(shy) < 6, "a patience window, not a race-long one");
  // The pull must fit inside the room the caller gates on (freeRoom > 1.6).
  for (const t of [shy, alert]) {
    assert.ok(A.letPassPull(t, false) > 0 && A.letPassPull(t, false) < 1.6);
    assert.ok(A.letPassPull(t, true) < A.letPassPull(t, false), "streets yield less");
  }
  for (const street of [false, true]) {   // #14976 R17
    assert.ok(A.letPassPull(alert, street) > A.letPassPull(shy, street) * 1.2, `the experienced driver moves further over (street ${street})`);
  }
  // The ease is a nudge off the throttle, not a lift.
  for (const t of [shy, alert]) {
    const e = A.letPassEase(t);
    assert.ok(e > 0.9 && e < 1, `letPassEase out of band: ${e}`);
  }
});

test("minLatGap and lineFollow keep street home seats", () => {
  assert.equal(A.minLatGap(8, false), 2.8);
  const monaco = A.minLatGap(5, true);
  assert.ok(monaco >= 2.12 && monaco <= 2.3, `monaco gap ${monaco}`);
  assert.ok(monaco < 2.8, "street gap must be tighter than the permanent 2.8");
  assert.equal(A.lineFollow(false), 0.92);
  assert.ok(A.lineFollow(true) < 0.92, "streets must hold the grid seat more");
});

test("street OT scale still uses a clean gap after the seating fix", () => {
  assert.ok(A._t.streetOtScale(rook) >= 0.72);
  assert.ok(A._t.streetOtScale(ace) > A._t.streetOtScale(rook));
});

test("street tow is half-size and queue brake eases in", () => {
  assert.equal(A.towGain(false), 0.045);
  assert.ok(A.towGain(true) > 0 && A.towGain(true) < A.towGain(false));
  // Permanents GRADE now, like streets always did. Full brakes at +3.1 m/s
  // (22 m/s², and it takes the throttle branch away) killed every run at the
  // car ahead: the pursuer arrived at the follow distance with no differential.
  const hard = A.queueBrake(60, 56.9, false);
  assert.ok(hard > 0 && hard < 1, `permanent +3.1 eases in, not full brake: ${hard}`);
  assert.equal(A.queueBrake(60, 57.5, false), 0, "permanent still waits for +3");
  assert.equal(A.queueBrake(60, 57.5, true), 0, "street +2.5 is still a follow close");
  const soft = A.queueBrake(60, 54.5, true);
  assert.ok(soft > 0 && soft < 1, `street ease-in ${soft}`);
  assert.equal(A.queueBrake(60, 50, true), 1);
  assert.equal(A.queueBrake(60, 50, false), 1, "a real closing rate still gets full brake");
  // TIME-TO-CONTACT GATE: closing at +4 from 15 m back with a 6 m follow
  // distance is a car being CAUGHT, not hit — no brake until the gap can no
  // longer absorb the closing rate.
  assert.equal(A.queueBrake(44, 40, false, 15, 6), 0, "15 m back at +4: still absorbable");
  assert.ok(A.queueBrake(44, 40, false, 8, 6) > 0, "8 m back at +4: brake");
});

test("otWant compares PACE with pace, scaled to the top speed", () => {
  const base = { street: false, speed: 40, blockerSpeed: 40, vTop: 72 };
  // A blocker slow THIS INSTANT (a corner) but with the same pace: no incentive.
  assert.equal(A.otWant({ ...base, speed: 30, freeSpeed: 70, blockerSpeed: 30, blockerVmax: 70 }), false);
  // A blocker with genuinely less pace: incentive, even while both are slow.
  assert.equal(A.otWant({ ...base, speed: 30, freeSpeed: 70, blockerSpeed: 30, blockerVmax: 60 }), true);
  // Margin rides the top speed: 7 % of 72 is ~5; at half pace it is ~2.5.
  assert.equal(A.otWant({ ...base, vTop: 36, freeSpeed: 35, blockerVmax: 32 }), true);
  assert.equal(A.otWant({ ...base, vTop: 72, freeSpeed: 35, blockerVmax: 32 }), false);
  // Already closing fast still counts.
  assert.equal(A.otWant({ ...base, speed: 46, freeSpeed: 0, blockerVmax: 0 }), true);
});

test("otWant treats a crawling car as an obstacle whatever its pace", () => {
  // Measured: an AI on the 3 m/s queue floor behind a PARKED player (whose
  // model top speed read as pace 60) failed both the closing and the held test
  // and crept into its back. Under 12 % of the top speed the blocker is passed.
  const base = { street: false, speed: 3, freeSpeed: 55, vTop: 60, blockerVmax: 60 };
  assert.equal(A.otWant({ ...base, blockerSpeed: 0 }), true);
  assert.equal(A.otWant({ ...base, blockerSpeed: 7 }), true);
  assert.equal(A.otWant({ ...base, blockerSpeed: 7.3 }), false, "12 % of 60 is 7.2");
  // A human blocker has no ceiling: the caller passes 0 and their SPEED is the pace.
  assert.equal(A.otWant({ street: false, speed: 40, freeSpeed: 55, vTop: 60, blockerVmax: 0, blockerSpeed: 40 }), true);
  assert.equal(A.otWant({ street: false, speed: 40, freeSpeed: 43, vTop: 60, blockerVmax: 0, blockerSpeed: 40 }), false);
});

test("passTarget is a position beside the passed car, inside the road", () => {
  assert.equal(A.passTarget(0, 1, 2.8, 7), 2.8);
  assert.equal(A.passTarget(-1.5, -1, 2.8, 7), -4.3);
  // Clamped to the drivable width, never past the edge.
  assert.equal(A.passTarget(5.5, 1, 2.8, 7), 6.4);
  // Independent of where WE are — that is the anti-mirror property. This line
  // used to compare passTarget(1,1,2.8,7) WITH ITSELF, which is 3.8 === 3.8 and
  // cannot fail: proven 2026-09-22 by scaling the body's offset, after which
  // the call returned 6.4 and this assertion still passed. The named property
  // was never asserted, and could not be — the signature carries no "our x".
  // What it can assert is that the target is built from the OPPONENT's line
  // plus a fixed side offset, identically at two different opponent positions.
  assert.equal(A.passTarget(1, 1, 2.8, 7), 3.8);
  // -1 + 2.8 is 1.7999999999999998 in binary floating point, so this one needs
  // a tolerance where its exact-valued neighbours above do not.
  assert.ok(Math.abs(A.passTarget(-1, 1, 2.8, 7) - 1.8) < 1e-9,
    "same side, same clearance — the offset must not vary with where the opponent sits");
});

test("pass patience and cooldown are per-car and bounded", () => {
  const shy = { craft: 0.2, awareness: 0.5, experience: 0.2 }, sharp = { craft: 0.95, awareness: 0.5, experience: 0.95 };
  assert.ok(A.passHold(sharp) > A.passHold(shy), "craft commits longer");
  assert.ok(A.passHold(shy) >= 2 && A.passHold(sharp) <= 5, "a few seconds, not a lap");
  assert.ok(A.passCooldown(sharp) < A.passCooldown(shy), "experience retries sooner");
  assert.ok(A.passCooldown(sharp) > 1 && A.passCooldown(shy) < 5);
});

test("sideYieldsA: the car less than half alongside yields; level, the outer car does", () => {
  assert.equal(A.sideYieldsA(-3, 0, 0), true, "A behind -> A yields");
  assert.equal(A.sideYieldsA(3, 0, 0), false, "A ahead -> B yields");
  assert.equal(A.sideYieldsA(0.2, 3.0, 1.0), true, "level: A is outer");
  assert.equal(A.sideYieldsA(0.2, 1.0, 3.0), false, "level: B is outer");
  // Half a car (2.4 m of 4.8) is the line — the FIA's "significant portion
  // alongside". A bumper ahead is NOT ahead: measured, a player 0.6 m back was
  // "behind" and paid the whole rub.
  assert.equal(A.sideYieldsA(0.63, -1.9, 0.0), true, "A 0.63 m ahead but outer: A yields");
  assert.equal(A.sideYieldsA(2.0, 1.0, 3.0), false, "2 m ahead, B outer: B yields");
  assert.equal(A.sideYieldsA(2.0, 3.0, 1.0), true, "2 m ahead, A outer: A yields");
  assert.equal(A.sideYieldsA(2.6, 3.0, 1.0), false, "past half a car: A is simply ahead");
  // Deterministic and exhaustive: exactly one of the pair yields, always.
  for (const dp of [-3, -0.6, 0, 0.6, 3]) for (const [xa, xb] of [[1, 2], [2, 1], [-3, 0.5]])
    assert.equal(A.sideYieldsA(dp, xa, xb), !A.sideYieldsA(-dp, xb, xa), `symmetric ${dp} ${xa} ${xb}`);
});


test("street sep/mass keep the player from bouncing into Armco", () => {
  assert.ok(A.sepClamp(true) < A.sepClamp(false));
  assert.ok(A.humanInvMass(true) < A.humanInvMass(false));
  assert.equal(A.humanInvMass(false), 0.5);
  // The wall-scrub trio moved to WallClamp (#9279 m2): tests/unit/wall-scrub-pin.test.mjs.
});

test("otPull and defendPull: streets use an open gap, not an Armco dive", () => {
  const open = {
    traits: ace, speed: 58, blockerSpeed: 52, blockerGap: 8,
    roomL: 1.2, roomR: 3.4,
  };
  const perm = A.otPull({ ...open, street: false });
  const street = A.otPull({ ...open, street: true });
  assert.ok(perm > 0 && street > 0);
  assert.ok(street < perm, "street OT must stay gentler than a permanent dive");
  assert.equal(A.otPull({ ...open, street: true, blockerGap: 15 }), 0);
  const cover = {
    traits: ace, speed: 50, chaser: true, chaserGap: 6, chaserSpeed: 54,
    kA: 0.01, roomL: 3.0, roomR: 1.0,
  };
  const dPerm = A.defendPull({ ...cover, street: false });
  const dStreet = A.defendPull({ ...cover, street: true });
  assert.ok(dPerm < 0, `permanent cover inside (k>0 → -x), got ${dPerm}`);
  assert.ok(Math.abs(dStreet) < Math.abs(dPerm));
  assert.equal(A.defendPull({ ...cover, street: true, roomL: 1.5 }), 0);
});

test("houseStyle: Mercedes attacks more than Cadillac; missing stats are neutral", () => {
  const mer = { stats: { speed: 96, accel: 91, cornering: 93, braking: 90 } };
  const cad = { stats: { speed: 73, accel: 73, cornering: 73, braking: 72 } };
  const mcl = { stats: { speed: 93, accel: 94, cornering: 96, braking: 91 } };
  assert.equal(A.houseStyle({}).attack, 0);
  assert.equal(A.houseStyle({}).hold, 0);
  const merH = Object.assign({}, A.houseStyle(mer));
  const cadH = Object.assign({}, A.houseStyle(cad));
  const mclH = Object.assign({}, A.houseStyle(mcl));
  assert.ok(merH.attack > cadH.attack, `mercedes attack ${merH.attack} vs cadillac ${cadH.attack}`);
  assert.ok(mclH.hold > cadH.hold, "McLaren cornering/braking should hold more");
  const midOpen = {
    traits: mid, blockerGap: 5, gapAhead: 5, roomL: 3, roomR: 2,
    speed: 58, aheadSpeed: 54, kAhead: 0.002, street: false,
  };
  const rMer = A._t.otFireRate({ ...midOpen, team: mer });
  const rCad = A._t.otFireRate({ ...midOpen, team: cad });
  const rNone = A._t.otFireRate(midOpen);
  assert.ok(rMer > rNone && rNone > rCad, `OT mer ${rMer} none ${rNone} cad ${rCad}`);
  const openOt = {
    traits: ace, speed: 58, blockerSpeed: 52, blockerGap: 8,
    roomL: 1.2, roomR: 3.4, street: false,
  };
  assert.ok(A.otPull({ ...openOt, team: mer }) > A.otPull(openOt));
  assert.ok(A._t.followTime(ace, mcl) > A._t.followTime(ace),
    "hold-car teams leave a wider follow gap");
});

test("seat 0 attacks more than seat 1; omitted seat stays the factory card", () => {
  const mer = { stats: { speed: 96, accel: 91, cornering: 93, braking: 90 } };
  const base = Object.assign({}, A.houseStyle(mer));
  const lead = Object.assign({}, A.houseStyle(mer, 0));
  const second = Object.assign({}, A.houseStyle(mer, 1));
  assert.equal(A.houseStyle(mer).attack, base.attack);
  assert.ok(lead.attack > base.attack, "lead seat should attack more");
  assert.ok(second.attack < base.attack, "second seat should hold more");
  assert.ok(second.hold > lead.hold);
});

test("career tdev stats shift houseStyle without a new team card", () => {
  const stock = { stats: { speed: 80, accel: 80, cornering: 80, braking: 80 } };
  const developed = { speed: 90, accel: 90, cornering: 90, braking: 90 };
  const a = Object.assign({}, A.houseStyle(stock));
  const b = Object.assign({}, A.houseStyle(stock, undefined, developed));
  assert.ok(b.attack > a.attack);
  assert.ok(b.hold > a.hold);
});

test("team orders: #2 holds vs #1; #1 may pass #2", () => {
  const team = { id: "mercedes", stats: { speed: 96, accel: 91, cornering: 93, braking: 90 } };
  const lead = { team, seat: 0 };
  const second = { team, seat: 1 };
  const rival = { team: { id: "ferrari" }, seat: 0 };
  assert.equal(A._t.isMate(team, lead), true);
  assert.equal(A._t.isMate(team, rival), false);
  assert.equal(A._t.ordersMul(team, 1, lead, "ot"), 0.22);
  assert.equal(A._t.ordersMul(team, 0, second, "ot"), 1.18);
  assert.equal(A._t.ordersMul(team, 1, rival, "ot"), 1);
  const midOpen = {
    traits: mid, blockerGap: 5, gapAhead: 5, roomL: 3, roomR: 2,
    speed: 58, aheadSpeed: 54, kAhead: 0.002, street: false, team,
  };
  const vsLead = A._t.otFireRate({ ...midOpen, seat: 1, other: lead });
  const vsSecond = A._t.otFireRate({ ...midOpen, seat: 0, other: second });
  const vsRival = A._t.otFireRate({ ...midOpen, seat: 1, other: rival });
  assert.ok(vsLead < vsRival, `#2 vs #1 ${vsLead} should be colder than vs rival ${vsRival}`);
  assert.ok(vsSecond > vsRival, `#1 vs #2 ${vsSecond} should be hotter than vs rival ${vsRival}`);
  assert.ok(A._t.followTime(mid, team, 1, lead) > A._t.followTime(mid, team, 0, second),
    "#2 leaves #1 more space than #1 leaves #2");
  const cover = {
    traits: ace, chaser: true, chaserGap: 6, chaserSpeed: 58, speed: 54,
    kA: 0.01, roomL: 3, roomR: 3, street: false, team, seat: 1, other: lead,
  };
  assert.ok(Math.abs(A.defendPull(cover)) < Math.abs(A.defendPull({ ...cover, other: rival })),
    "#2 should not cover against #1");
});

test("consistency widens the brake band without moving the mid default", () => {
  const samples = [{ d: 40, k: 0.02, bank: 0 }];
  const base = { traits: mid, samples, latMax: 22, brake: 22, grip: 1 };
  const lim = A.brakeTarget(base);
  // With the feed-forward (verify-physics #3) the pedal sits near the planner's
  // 0.85 budget the moment braking starts, so consistency acts where the band
  // still decides: the ONSET (soft) and the size of the trim.
  const at = lim + 1.2;
  const midDec = Object.assign({}, A.brakeDecision({ ...base, speed: at }));
  const rookDec = Object.assign({}, A.brakeDecision({
    ...base, traits: { ...mid, consistency: 0.2 }, speed: at,
  }));
  const aceDec = Object.assign({}, A.brakeDecision({
    ...base, traits: { ...mid, consistency: 1 }, speed: at,
  }));
  assert.equal(midDec.braking, true);
  assert.ok(midDec.brakeLvl < 1, `anti-vacuity: mid is unclamped (${midDec.brakeLvl})`);
  assert.equal(rookDec.braking, false, "rookie eases in later");
  assert.ok(aceDec.brakeLvl > midDec.brakeLvl, "ace commits sooner");
});

test("factory wing and hold change the AI corner limit; midpoint stays put", () => {
  const samples = [{ d: 40, k: 0.02, bank: 0 }];
  const base = { traits: mid, samples, latMax: 22, brake: 22, grip: 1 };
  const midLim = A.brakeTarget(base);
  assert.equal(A.brakeTarget({ ...base, aeroLoad: 0.5 }), midLim);
  assert.ok(A.brakeTarget({ ...base, aeroLoad: 1 }) > midLim, "ground-effect carries more");
  assert.ok(A.brakeTarget({ ...base, aeroLoad: 0 }) < midLim, "low-drag brakes earlier");
  // #5330: house-style hold no longer costs corner speed (it grew with the top teams' stats).
  const holdTeam = { stats: { speed: 80, accel: 80, cornering: 96, braking: 94 } };
  assert.equal(A.brakeTarget({ ...base, team: holdTeam }), midLim);
});

test("AI pace calibration terms (#5330): the scripted trim, bounded ERS, the clear-road line", () => {
  assert.equal(A.aeroDragMul, undefined, "#5791 neutralised the AI wing trade; no drag term on top");
  assert.equal(A._t.AERO_GRIP_K, 0.08);
  assert.equal(A.lateralScale(0, 1, 1, 1, 72), 1.04);
  assert.equal(A.lateralScale(0, 0, 1, 1, 72), 0.96);
  // Scripted trim: 1 at the mid-field reference, PACE_GAIN x the relative scripted pace either side.
  assert.equal(A._t.PACE_GAIN, 2.5);
  assert.equal(A._t.PACE_REF, 0.9332);
  assert.equal(A.paceTrim(A._t.PACE_REF), 1);
  assert.equal(A.paceTrim(A._t.PACE_REF * 1.01), 1 + 2.5 * (A._t.PACE_REF * 1.01 / A._t.PACE_REF - 1));
  assert.equal(A.paceTrim(0), 1);
  assert.equal(A.paceTrim(NaN), 1);
  // ERS: a factory axis pulled to within AI_ERS_SPAN of the midpoint.
  assert.equal(A._t.AI_ERS_SPAN, 0.3);
  assert.equal(A.aiErs(0), 0.35);
  assert.equal(A.aiErs(1), 0.65);
  assert.equal(A.aiErs(0.5), 0.5);
  assert.equal(A.aiErs(undefined), 0.5);
  // Clear road: the weight rises slowly toward 1 and falls fast back to 0, from either end.
  const up = A.laneClear(0, true, 1), down = A.laneClear(1, false, 1);
  assert.equal(up, 1 - Math.exp(-0.5));
  assert.equal(down, 1 - (1 - Math.exp(-2.5)));
  assert.equal(A.laneClear(undefined, false, 1), 0);
  assert.equal(A.laneClear(1, true, 1), 1);
  // A crawling running car (spun, stalled, a braked car reversing) holds every clear-road line off.
  assert.equal(A._t.SLOW_V_FRAC, 0.25);
  assert.equal(A.slowHazard({ speed: -5 }, 72), true, "reversing at 5 m/s is a crawl");
  assert.equal(A.slowHazard({ speed: 17.9 }, 72), true);
  assert.equal(A.slowHazard({ speed: 18 }, 72), false, "a quarter of top speed is racing");
  assert.equal(A.slowHazard({ speed: 0, retired: true }, 72), false, "a retirement is the parked list's");
  assert.equal(A.slowHazard({ speed: 9.07, finished: true }, 72), true, "#5979 coasting finisher is a slow hazard");
  assert.equal(A.slowHazard({ speed: 0, inPitLane: true }, 72), false);
  assert.equal(A.slowHazard(null, 72), false);
});

test("ERS map and wantX: harvest banks, attack opens X", () => {
  const bankish = {
    traits: ace, energy: 0.3, kAhead60: 0.001, otActive: false, towCar: false, chaser: false,
  };
  const fringe = { ...bankish, energy: 0.51 };
  assert.equal(A.wantBoost(bankish), false);
  assert.equal(A.wantBoost(fringe), false, "midpoint still banks at 0.51");
  assert.equal(A.wantBoost({ ...fringe, ersDeploy: 1 }), true, "overcharge spends at 0.51");
  assert.equal(A.wantBoost({ ...bankish, ersRegen: 1 }), false, "harvest still banks");
  assert.equal(A.wantX({}), true);
  assert.equal(A.wantX({ armed: false }), false);
  assert.equal(A.wantX({ energy: 0.12 }), false);
  assert.equal(A.wantX({ energy: 0.12, catching: true }), true);
  const att = { stats: { speed: 96, accel: 96, cornering: 80, braking: 80 } };
  assert.equal(A.wantX({ energy: 0.18, team: att }), true);
});

test("hold cars follow less racing line; omitted hold keeps the street/permanent defaults", () => {
  assert.equal(A.lineFollow(false), 0.92);
  assert.equal(A.lineFollow(true), 0.86);
  assert.ok(A.lineFollow(false, 0.6) < 0.92);
  assert.ok(A.lineFollow(true, 0.6) < 0.86);
});

test("adaptLane on streets will not crawl toward a tight wall", () => {
  const tight = A.adaptLane(0, {
    traits: mid, nearby: 4, roomL: 0.4, roomR: 1.5, baseLane: 0, street: true,
  }, 0.5);
  assert.equal(tight, 0);
  const open = A.adaptLane(0, {
    traits: mid, nearby: 4, roomL: 0.4, roomR: 3.5, baseLane: 0, street: true,
  }, 0.5);
  assert.ok(open > 0 && open < 0.2, `street fan-out ${open}`);
});

test("updateCar does not allocate AiDrive ctx literals", () => {
  // Source contract for the PERF-FINDINGS leftover: the eight helpers used
  // to take a fresh `{ ... }` every physics step. They now read reused
  // scratches (_aiBoost etc.). A new literal at those call sites is the
  // defect coming back — catch it here without a browser.
  const src = readFileSync(join(ROOT, "js/game.js"), "utf8");
  // updateCar AND its parts (PERF-HUNT-2 S1 moved its statements into updateCar* helpers placed after it).
  const fn = src.match(/function updateCar\([\s\S]*?\nfunction rescuePlayer/);
  console.log("[ai-drive] updateCar body found:", !!fn);
  assert.ok(fn, "updateCar body present");
  const hits = fn[0].match(
    /AiDrive\.(wantBoost|otShouldFire|brakeDecision|wantX|adaptLane|otPull|defendPull|isBoxed)\s*\((?:[^()]*?,)?\s*\{/,
  );
  console.log("[ai-drive] inline literal at call sites:", hits ? hits[0] : "none (good)");
  assert.equal(hits, null, `updateCar still passes an object literal: ${hits && hits[0]}`);
  const scratches = ["_aiBoost", "_aiOtFire", "_aiBr", "_aiLane", "_aiWantX", "_aiOtPull", "_aiDefend", "_aiBoxed"];
  // A pooled literal, optionally wrapped in CarFields.warmDoubles (PERF-HUNT-5: its integer fields born Double).
  const decl = (s) => new RegExp(`const ${s} = (?:CarFields\\.warmDoubles\\()?\\{`);
  for (const s of scratches) {
    const found = decl(s).test(src);
    console.log(`[ai-drive] scratch ${s} declared:`, found);
    assert.ok(found, s + " is a pooled literal");
  }
});

test("the launch and start-calm policy has one home, AiStart: AiDrive no longer re-exports it (#6920 U4.2, #7897)", () => {
  for (const n of ["launchPlan", "launchMul", "launchDone", "startCalm", "startCalmS", "startGapT"]) {
    assert.equal(typeof S[n], "function", n + " is AiStart's own function");
    assert.equal(A[n], undefined, n + " is not re-exported by AiDrive");
  }
});

test("pacePhase is a zero-mean drift whose amplitude falls with consistency", () => {
  const sample = (cons, roll) => {
    let mn = Infinity, mx = -Infinity, sum = 0, n = 0;
    for (let t = 0; t < 600; t += 0.25) { const v = A.pacePhase(t, cons, roll); mn = Math.min(mn, v); mx = Math.max(mx, v); sum += v; n++; }
    return { mn, mx, mean: sum / n };
  };
  const rookie = sample(0.3, 0.4), metronome = sample(1.0, 0.4);
  assert.ok(rookie.mx - rookie.mn > metronome.mx - metronome.mn, "a consistent driver drifts less");
  assert.ok(rookie.mx <= 1.0165 && rookie.mn >= 0.9835, `rookie amplitude past 1.6 %: ${rookie.mn}..${rookie.mx}`);
  assert.ok(metronome.mx <= 1.0055 && metronome.mn >= 0.9945, `metronome amplitude past 0.5 %: ${metronome.mn}..${metronome.mx}`);
  assert.ok(Math.abs(rookie.mean - 1) < 0.001, `not zero-mean over ten minutes: ${rookie.mean}`);
  // Two cars with different rolls are out of phase — that is the whole point.
  let same = 0; for (let t = 0; t < 120; t += 1) if (Math.sign(A.pacePhase(t, 0.5, 0.1) - 1) === Math.sign(A.pacePhase(t, 0.5, 0.7) - 1)) same++;
  assert.ok(same < 100, `two rolls moved together ${same}/120 s`);
  assert.equal(A.pacePhase(0, undefined, undefined), 1, "no consistency, no roll: phase zero at t=0");
});

test("the trail push/yield lives in AiBand; AiDrive re-exports the game's entry points (#9279)", () => {
  for (const k of ["trailStep", "trailYieldStep", "trailYieldCorner", "scriptPaceOf"]) assert.equal(A[k], AB[k], `AiDrive.${k} is AiBand.${k}`);
  for (const k of ["trailCase", "trailTime", "trailPush", "trailYield"]) assert.equal(A._t[k], undefined, `AiDrive._t.${k} moved to AiBand._t`);
  const t = { experience: 0.4 };
  for (const tt of [0, 4, 8, 11, 14, 25, 40]) assert.ok(Object.is(A.trailYieldEase(tt, t), AB.trailYieldEase(tt, A.letPassEase(t))), `trailYieldEase(${tt}) composes letPassEase`);
});

test("trailPush: a quicker car held behind the same slower car pushes past the pace phase (#2356)", () => {
  // the case: scripted-slower AI directly ahead, inside 1.2 s, on a permanent
  assert.equal(AB._t.trailCase(false, 1.004, 1.0, 40, 50, false), true, "+0.4 % at 0.8 s is a trail");
  assert.equal(AB._t.trailCase(false, 1.002, 1.0, 40, 50, false), false, "under the 0.25 % edge floor");
  assert.equal(AB._t.trailCase(false, 1.01, 1.0, 70, 50, false), false, "1.4 s back is not held");
  assert.equal(AB._t.trailCase(true, 1.01, 1.0, 20, 50, false), false, "streets keep their gates");
  assert.equal(AB._t.trailCase(false, 1.01, 1.0, 20, 50, true), false, "a human ahead never triggers it");
  assert.equal(AB._t.trailCase(false, 1.01, 0, 20, 50, false), false, "no scripted pace ahead (a human) is no case");
  // the timer: builds while held, bleeds (not resets) on a flicker
  let t = 0; for (let i = 0; i < 600; i++) t = AB._t.trailTime(t, true, 1 / 60);
  assert.ok(Math.abs(t - 10) < 1e-6, "10 s held");
  assert.ok(Math.abs(AB._t.trailTime(t, false, 0.5) - 8.5) < 1e-9, "a 0.5 s break bleeds 1.5 s");
  assert.equal(AB._t.trailTime(0.5, false, 1), 0, "never negative");
  // the push: none before the patience runs out, then a ramp that beats the
  // metronome's phase swing (±0.5 %) and matches a rookie's (±1.6 %)
  assert.equal(AB._t.trailPush(5, false), 1, "no push in the first seconds of a trail");
  assert.ok(AB._t.trailPush(13, false) > 1 && AB._t.trailPush(13, false) < AB._t.trailPush(20, false), "ramps");
  assert.ok(AB._t.trailPush(60, false) >= 1.016, "full push at least a rookie's phase amplitude");
  assert.ok(AB._t.trailPush(60, false) <= 1.025, "bounded: a push, not a second car");
  assert.equal(AB._t.trailPush(60, true), 1, "streets: no push");
});

test("trailYield: past its patience the slower car lifts and lets the trailing car by (#2356)", () => {
  assert.equal(AB._t.trailYield(5, false), false, "a short trail is racing, not a yield");
  assert.equal(AB._t.trailYield(20, false), true, "past the patience: let it by");
  assert.equal(AB._t.trailYield(60, true), false, "streets never yield on a trail");
  // the lift starts at the blue-flag ease and deepens; the corner eases a third as deep
  const t = { experience: 1 };
  assert.ok(Math.abs(A.trailYieldEase(8, t) - A.letPassEase(t)) < 1e-9, "starts at the blue-flag ease");
  assert.ok(A.trailYieldEase(16, t) <= 0.91, "deepens enough to finish the move on one straight");
  assert.ok(A.trailYieldEase(16, t) >= 0.88, "a lift, not a stop");
  assert.equal(A.trailYieldCorner(8), 1, "no corner ease at the start");
  assert.ok(A.trailYieldCorner(16) < 1 && A.trailYieldCorner(16) > 0.95, "corner ease is mild");
  assert.ok(1 - A.trailYieldCorner(16) < (1 - A.trailYieldEase(16, t)) / 2, "corner ease is shallower than the straight lift");
  // a trail that outlives both ramps deepens further, then holds
  assert.ok(A.trailYieldEase(32, t) < A.trailYieldEase(16, t) - 0.04, "a long trail lifts deeper");
  assert.ok(A.trailYieldEase(60, t) >= 0.84, "still a lift at its deepest");
  assert.equal(A.trailYieldEase(60, t), A.trailYieldEase(32, t), "the deep stage saturates");
  assert.ok(A.trailYieldCorner(60) > 0.92 && A.trailYieldCorner(60) < A.trailYieldCorner(16), "the corner deepens too, still mild");
});

test("trailYieldStep: the yield scales with how close the trailer is, and is gone past 1.2 s (#2356)", () => {
  const mk = (gap) => { const c = { prog: 1000, x: 0 }; const b = { prog: 1000 - gap, x: 0, speed: 50, trailT: 20, _trOf: c, passOf: null }; return [c, b]; };
  let [c, b] = mk(25);   // 0.5 s back: full
  assert.equal(A.trailYieldStep(c, b, false), true);
  assert.equal(c._trYT, 20, "within 0.6 s the whole trail time drives the lift");
  [c, b] = mk(45);       // 0.9 s back: half
  assert.equal(A.trailYieldStep(c, b, false), true);
  assert.ok(Math.abs(c._trYT - 10) < 1e-9, "half way to 1.2 s: half the trail time");
  [c, b] = mk(62);       // 1.24 s back: no yield
  assert.equal(A.trailYieldStep(c, b, false), false);
  assert.equal(c._trYT, 0);
  [c, b] = mk(20);
  assert.equal(A.trailYieldStep(c, b, true), false, "streets never yield");
  // a finished or human car keeps a frozen _trOf / trailT latch: never yield to it (#7496)
  [c, b] = mk(25); b.finished = true;
  assert.equal(A.trailYieldStep(c, b, false), false, "a finished trailer's stale latch");
  assert.equal(c._trYT, 0);
  [c, b] = mk(25); b.human = true;
  assert.equal(A.trailYieldStep(c, b, false), false, "a human trailer's stale latch");
  [c, b] = mk(25);
  assert.equal(A.trailYieldStep(c, b, false), true, "the AI trailer still gets the yield");
  // a far trailer costs only part of the blue-flag ease
  const t = { experience: 1 };
  assert.equal(A.trailYieldEase(0, t), 1, "no proximity, no lift");
  assert.ok(A.trailYieldEase(4, t) < 1 && A.trailYieldEase(4, t) > A.letPassEase(t), "part of the blue-flag ease");
});

test("trailStep: a closed gate or a pitting car ahead ends the trail at once, no bleed (#2356)", () => {
  const mk = () => { const ahead = { prog: 1030, speed: 50, tierV: 1, skill: 0.99, pitState: "none" }; const c = { prog: 1000, speed: 50, tierV: 1, skill: 1, trailT: 32, _trOf: ahead }; return [c, ahead]; };
  let [c, ahead] = mk();
  assert.ok(A.trailStep(c, ahead, true, false, 1 / 60) > 1.019, "an open gate: a 32 s trail pushes");
  [c, ahead] = mk();
  assert.equal(A.trailStep(c, ahead, false, false, 1 / 60), 1, "a caution closes the gate: no push");
  assert.equal(c.trailT, 0); assert.equal(c._trOf, null);
  assert.equal(A.trailYieldStep(ahead, c, false), false, "and the car ahead stops yielding the same frame");
  [c, ahead] = mk(); ahead.pitState = "entry";
  assert.equal(A.trailStep(c, ahead, true, false, 1 / 60), 1, "the car ahead pits: no push");
  assert.equal(c.trailT, 0);
  [c, ahead] = mk(); ahead.prog = 1000 + 70;   // 1.4 s: a gap break still bleeds
  A.trailStep(c, ahead, true, false, 0.5);
  assert.ok(Math.abs(c.trailT - 30.5) < 1e-9 && c._trOf === ahead, "a gap break bleeds, keeping the pair");
});

test("trail steps read the tick-start snapshot, not a neighbour already moved this tick (audit4 F3)", () => {
  // The car ahead was updated first this tick: its live prog moved past the 60 m window (1.2 s x 50 m/s), its snapshot did not.
  const mk = (live, snap) => ({ prog: 1000 + live, _snapProg: 1000 + snap, speed: 50, tierV: 1, skill: 0.99, pitState: "none" });
  const a1 = mk(61, 59), c1 = { prog: 1000, _snapProg: 1000, speed: 50, tierV: 1, skill: 1, trailT: 10, _trOf: a1 };
  A.trailStep(c1, a1, true, false, 1 / 60);
  assert.ok(c1.trailT > 10, "inside the 60 m window by snapshot: the trail grows even though the live prog says 61 m");
  // trailYieldStep: the trailer's snapshot gap and speed decide, and its snapshot x picks the side
  const lead = { prog: 1000, _snapProg: 1000, x: 0, _snapX: 0 };
  const tr = { prog: 975 + 1.2, _snapProg: 975, x: 3, _snapX: -1, speed: 60, _snapSpeed: 50, trailT: 20, _trOf: lead, passOf: null };
  assert.equal(A.trailYieldStep(lead, tr, false), true);
  assert.equal(lead._trYT, 20, "0.5 s back by snapshot (25 m at 50 m/s): the full trail time");
  assert.equal(lead._trYS, 1, "steps away from the trailer's snapshot side (x -1), not its live x 3");
});

// #15550: the snapshot fields start as NaN (CarFields.predeclare), and a JSON save writes that NaN as null.
test("a car with no snapshot yet (NaN, null or absent) falls back to its live prog, x and speed", () => {
  for (const none of [NaN, null, undefined]) {
    const bare = { _snapProg: none, _snapX: none, _snapSpeed: none };
    const a1 = { prog: 1059, speed: 50, tierV: 1, skill: 0.99, pitState: "none", ...bare };
    const c1 = { prog: 1000, speed: 50, tierV: 1, skill: 1, trailT: 10, _trOf: a1, ...bare };
    A.trailStep(c1, a1, true, false, 1 / 60);
    assert.ok(c1.trailT > 10, `${none}: 59 m behind by live prog, inside the 60 m window`);
    for (const [leadX, trX, side] of [[0, 3, -1], [0, -3, 1], [4, 3, 1]]) {
      const lead = { prog: 1000, x: leadX, ...bare };
      const tr = { prog: 955, x: trX, speed: 50, trailT: 20, _trOf: lead, passOf: null, ...bare };
      assert.equal(A.trailYieldStep(lead, tr, false), true, `${none}: 0.9 s back by live prog and speed`);
      assert.ok(Math.abs(lead._trYT - 10) < 1e-9, `${none}: half the trail time (${lead._trYT})`);
      assert.equal(lead._trYS, side, `${none}: live x ${leadX} against ${trX}`);
    }
    const L = 5000, me = { prog: 3 * L + 1000, x: 0 };
    const lapper = (x) => ({ prog: me.prog + L - 30, x, ...bare });
    const near = lapper(0);
    assert.equal(A.lapperBehind(me, [near, me], L, 72, false).o, near, `${none}: found in our lane by live x`);
    assert.equal(A.lapperBehind(me, [lapper(8), me], L, 72, false).o, null, `${none}: live x 8 m off is another lane`);
  }
});

test("side-by-side decisions reuse the human flag without retaining the other car", () => {
  const traits = { craft: 1, awareness: 1, experience: 1 };
  const args = (other) => A.sbsArgs(false, traits, 70, other, 60, 1, 64, 1.03);
  const player = { human: true }, rival = { human: false };
  const bag = args(player), flag = bag.other;
  assert.notEqual(flag, player);
  assert.equal(A.sbsLimits(bag).commitT, 2, "never concede to the human");
  for (const other of [rival, player, null]) {
    const next = args(other);
    assert.equal(next.other, flag, "reuse the nested scratch object");
    assert.equal(A.sbsLimits(next).commitT, other === player ? 2 : A.SBS_COMMIT_MIN);
  }
});

test("pooled hunger / side-by-side bags give the literal-ctx answers and allocate nothing per call (audit4 F2)", () => {
  const tr = { craft: 0.9, awareness: 0.6, experience: 0.5 };
  for (const [street, ourV, blkV, ourP, blkP, qT] of [[false, 62, 60, 1.01, 1, 6], [false, 60, 60, 1, 1, 0], [true, 64, 60, 1.02, 1, 9]]) {
    const lit = A._t.passHunger({ street, traits: tr, vTop: 70, queueT: qT, blockerVmax: blkV, ourVmax: ourV, blockerPace: blkP, ourPace: ourP });
    assert.equal(A.hungerOf(street, tr, 70, qT, blkV, ourV, blkP, ourP), lit);
    const other = { human: false };
    const sLit = { street, traits: tr, vTop: 70, other, ourVmax: blkV, ourPace: blkP, otherVmax: ourV, otherPace: ourP };
    const sb = A.sbsArgs(street, tr, 70, other, blkV, blkP, ourV, ourP);
    const fromBag = { ...A.sbsLimits(sb) };   // pooled out: copy before the next call
    assert.deepEqual(fromBag, { ...A.sbsLimits({ ...sLit }) });
    assert.ok(fromBag.commitT >= A.SBS_COMMIT_MIN, "SBS_COMMIT_MIN is the floor game.js gates on");
  }
  assert.equal(A.sbsArgs(false, tr, 70, null, 1, 1, 1, 1), A.sbsArgs(true, null, 60, null, 2, 2, 2, 2), "one pooled bag");
  assert.equal(A.sbsLimits(A.sbsArgs(false, { craft: 1, awareness: 1, experience: 1 }, 70, { human: false }, 60, 1, 64, 1.03)).commitT, A.SBS_COMMIT_MIN, "a clearly faster other: the floor");
});

test("otWant: a blocker that is slow but PULLING AWAY is a launching car, not an obstacle", () => {
  const base = { street: false, speed: 3, freeSpeed: 55, vTop: 60, blockerVmax: 60, blockerSpeed: 4 };
  assert.equal(A.otWant({ ...base, blockerAccel: 0 }), true, "parked: pass it");
  assert.equal(A.otWant({ ...base, blockerAccel: 0.5 }), true, "creeping: still an obstacle");
  assert.equal(A.otWant({ ...base, blockerAccel: 5 }), false, "launching at 5 m/s^2: leave it");
  // Scaled to the top speed like the rest: at half pace both thresholds halve
  // (crawl speed 3.6 m/s, acceleration 0.48 m/s^2).
  assert.equal(A.otWant({ ...base, vTop: 30, blockerSpeed: 2, blockerAccel: 0.6 }), false);
  assert.equal(A.otWant({ ...base, vTop: 30, blockerSpeed: 2, blockerAccel: 0.4 }), true);
  assert.equal(A.otWant({ ...base, vTop: 30, blockerSpeed: 4, blockerAccel: 0 }), false, "4 m/s is not a crawl at half pace");
});

test("squeezeEase drops a pinned yielder under the other car's speed, more so on a street", () => {
  assert.ok(A.squeezeEase(false) < 1 && A.squeezeEase(false) >= 0.85);
  assert.ok(A.squeezeEase(true) < A.squeezeEase(false));
  // A dab, not a stop: a quarter of BRAKE ends a rub in under a second without
  // parking the car in the pack behind.
  assert.ok(A.squeezeBrake() > 0.1 && A.squeezeBrake() <= 0.4);
});

test("queueBrake: the time-to-collision gate catches a slow creep the closing-rate gate misses", () => {
  // 2.5 m/s closing, half a metre past the follow distance: 6.25 m/s^2 needed, catch in 0.2 s.
  const creep = A.queueBrake(42.5, 40, false, 6.5, 6, 22);
  assert.ok(creep > 0, "a creep that needs 6 m/s^2 must brake");
  assert.ok(creep < 0.5, `in proportion to the need, not a stamp: ${creep}`);
  // The same closing rate with room to lift: nothing.
  assert.equal(A.queueBrake(42.5, 40, false, 20, 6, 22), 0);
  // Under 5 m/s^2 required, or over 3 s away: nothing (the lift band).
  assert.equal(A.queueBrake(42, 40, false, 8, 6, 22), 0, "4 m/s^2 is a lift");
  assert.equal(A.queueBrake(41, 40, false, 10, 6, 22), 0, "4 s away");
  // The original gate is unchanged where it fired before.
  assert.equal(A.queueBrake(60, 50, true, undefined, undefined, 22), 1);
  assert.ok(A.queueBrake(44, 40, false, 8, 6, 22) >= 0.2);
  // Monotone in the need: closer is harder.
  assert.ok(A.queueBrake(43, 40, false, 6.6, 6, 22) > A.queueBrake(43, 40, false, 7.5, 6, 22));
});

test("holdLineGap is a second behind, floored at eight metres", () => {
  assert.equal(A.holdLineGap(60), 60);
  assert.equal(A.holdLineGap(5), 8);
  assert.equal(A.holdLineGap(undefined), 8);
});

test("defendOnce: the first pull fixes the side, the other way is refused, no pull keeps the side", () => {
  // Field-wise: the module lives in a VM realm, so its objects fail strict deep equality on prototype.
  const eq = (got, defend, side, why) => { assert.equal(got.defend, defend, why); assert.equal(got.side, side, why); };
  let st = A.defendOnce(0.6, 0);
  eq(st, 0.6, 1, "a fresh straight: the first pull fixes the side");
  st = A.defendOnce(0.4, st.side);
  eq(st, 0.4, 1, "same side: allowed");
  st = A.defendOnce(-0.7, st.side);
  eq(st, 0, 1, "the second change of direction is refused");
  st = A.defendOnce(0, st.side);
  eq(st, 0, 1, "no pull leaves the side latched until the braking zone");
  eq(A.defendOnce(-0.7, 0), -0.7, -1, "a fresh straight may go either way once");
});

test("attackOK: a straight is always a place to pass; a corner entry only at its zone's quality", () => {
  const t = { craft: 0.75 };
  const base = { traits: t, speed: 46, blockerSpeed: 40, roll: 0.5, kAhead: 0, toTurnIn: 1e9, attackQ: 0 };
  assert.equal(A.attackOK(base), true, "a straight with a 6 m/s closing rate");
  assert.equal(A.attackOK({ ...base, speed: 41 }), false, "barely closing on a straight: shadow it");
  assert.equal(A.attackOK({ ...base, kAhead: 0.02 }), false, "mid-corner, no zone: not on");
  // A car with real pace deficit is passed wherever, and a crawling one anywhere.
  assert.equal(A.attackOK({ ...base, kAhead: 0.02, vTop: 72, freeSpeed: 70, blockerVmax: 58 }), true, "17 % of pace in hand: on, even mid-corner");
  assert.equal(A.attackOK({ ...base, kAhead: 0.02, vTop: 72, freeSpeed: 70, blockerVmax: 66.5 }), false, "5 % — the tier spread — is not a licence to pass mid-corner");
  assert.equal(A.attackOK({ ...base, kAhead: 0.02, speed: 5, blockerSpeed: 3, vTop: 72, freeSpeed: 70, blockerVmax: 70 }), true, "a crawling car is passed anywhere");
  // Inside a zone the baked quality decides.
  assert.equal(A.attackOK({ ...base, toTurnIn: 80, attackQ: 0.9 }), true, "a prime braking zone");
  assert.equal(A.attackOK({ ...base, toTurnIn: 80, attackQ: 0.15 }), false, "a poor one (short straight or narrow road)");
  // Craft and the roll widen or narrow the window.
  assert.equal(A.attackOK({ ...base, toTurnIn: 80, attackQ: 0.35, traits: { craft: 0.2 } }), false, "a rookie does not see the marginal move");
  assert.equal(A.attackOK({ ...base, toTurnIn: 80, attackQ: 0.35, traits: { craft: 1.0 }, roll: 1 }), true, "a great one, on a good day, does");
  assert.equal(A.sideLevel(), 2.4);
});

// THE FIRST LAP (2026-10-01): a launching car, and for 20 s from the green,
// leaves more headway and attacks at half the quality; nothing after.
test("startCalm: full while launching, fades out by calmUntil, never for a car that did not launch", () => {
  assert.equal(S.startCalm(true, undefined, 1), 1);
  assert.equal(S.startCalm(false, 24, 5), 1, "well inside the window");
  const fade = S.startCalm(false, 24, 20);
  assert.ok(fade > 0 && fade < 1, `fading: ${fade}`);
  assert.equal(S.startCalm(false, 24, 24), 0, "and gone at calmUntil");
  assert.equal(S.startCalm(false, undefined, 3), 0, "placed at speed, no launch: no calm");
  assert.equal(S.startCalmS(), 24);
  assert.ok(S.startGapT(1) > 0.4 && S.startGapT(0) === 0);
  assert.equal(S.startGapT(1), 0.42, "lap-1 headway bump is pinned");
  assert.equal(A.startQWinBonus, undefined, "qWin does not widen on calm — headway only (the always-0 helper is gone)");
  assert.equal(S.startCalm(false, 32, 30), 0.2, "calm fades over 10 s, not a step");
  const t = { craft: 0.75 };
  const zone = { traits: t, speed: 46, blockerSpeed: 40, roll: 0.5, kAhead: 0, toTurnIn: 80, attackQ: 0.55 };
  assert.equal(A.attackOK(zone), true, "a good zone on lap 20");
  assert.equal(A.attackOK({ ...zone, calm: 1 }), false, "the same zone into turn 1");
  assert.equal(A.attackOK({ ...zone, attackQ: 1, calm: 1 }), true, "a prime one is still on");
});

test("mistakeChance: composure only matters under pressure (AI-only, signed)", () => {
  const cool = { consistency: 0.75, composure: 1 }, rattled = { consistency: 0.75, composure: -1 }, mid = { consistency: 0.75 };
  assert.equal(A.mistakeChance(cool, 0), A.mistakeChance(rattled, 0), "unpressured: no effect");
  assert.ok(A.mistakeChance(cool, 1) < A.mistakeChance(mid, 1));
  assert.ok(A.mistakeChance(mid, 1) < A.mistakeChance(rattled, 1));
});

test("mistakeChance: rarer with consistency, commoner under pressure", () => {
  const top = { consistency: 1.0 }, rookie = { consistency: 0.5 };
  // W26 row 2: NORMAL (errMul 1.8) keeps the rate it had before the factor
  // was applied once — 0.004 x (1 + 7 x 0.8/1.2) x 1.8 x (1.3 - cons) x (1 + 2p).
  assert.ok(Math.abs(A.mistakeChance(top, 0, 1.8) - 0.01224) < 1e-6, "a metronome unpressured at normal: 1.2 % a zone");
  assert.ok(Math.abs(A.mistakeChance(rookie, 1, 1.8) - 0.09792) < 1e-6, "a rookie under sustained pressure at normal");
  assert.ok(A.mistakeChance(rookie, 0) > A.mistakeChance(top, 0));
  assert.ok(A.mistakeChance(top, 1) > A.mistakeChance(top, 0));
  assert.ok(A.mistakeChance(top, 1) === A.mistakeChance(top, 2), "pressure saturates at 1");
  assert.ok(A.mistakeChance(undefined, 0) > 0, "no traits: the default driver still errs");
  // Phases: late/wide first, then gathering, then nothing.
  const T = A.mistakeTotal();
  assert.equal(A.mistakePhase(T), 1); assert.equal(A.mistakePhase(1.0), 2); assert.equal(A.mistakePhase(0), 0); assert.equal(A.mistakePhase(undefined), 0);
  assert.ok(A.mistakeBrakeMul() > 1 && A.mistakeBrakeMul() < 1.1, "late by a few per cent, not a crash");
  assert.ok(A.mistakeGatherMul() < 1 && A.mistakeGatherMul() > 0.7);
});

test("mistakeChance: errMul is the difficulty-ladder rate scale, applied ONCE (W26 row 2)", () => {
  const top = { consistency: 1.0 };
  const base = A.mistakeChance(top, 0);
  assert.equal(A.mistakeChance(top, 0, 1), base, "errMul 1 is the base");
  // Linear in em: hard:normal:easy is DIFF.err's 1 : 1.8 : 3.5, not ~em².
  for (const em of [1.8, 2, 3.5]) assert.ok(Math.abs(A.mistakeChance(top, 0, em) / base - em) < 1e-9, "rate x" + em);
  assert.equal(A.mistakeChance(top, 0, undefined), base, "errMul undefined falls back to 1");
  assert.equal(A.mistakeChance(top, 0, 0), base, "errMul 0 falls back to 1 (never zeroes the rate)");
});

test("mistakeChance: optimism raises rate under pressure only (Slice 4)", () => {
  const mid = { consistency: 0.75, optimism: 0 };
  const hot = { consistency: 0.75, optimism: 1 };
  const shy = { consistency: 0.75, optimism: -1 };
  assert.equal(A.mistakeChance(hot, 0), A.mistakeChance(mid, 0), "unpressured: optimism is inert");
  assert.ok(A.mistakeChance(hot, 1) > A.mistakeChance(mid, 1));
  assert.ok(A.mistakeChance(shy, 1) < A.mistakeChance(mid, 1));
});

test("PhysicsConsts.DIFF.err is a monotonic ladder: easy >= normal >= hard = 1", () => {
  const src = readFileSync(join(ROOT, "js/physics/consts.js"), "utf8");
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(src, ctx, { filename: absSrc("js/physics/consts.js") });
  const DIFF = ctx.window.PhysicsConsts.DIFF;
  assert.ok(DIFF.easy.err >= DIFF.normal.err, "easy errs at least as often as normal");
  assert.ok(DIFF.normal.err >= DIFF.hard.err, "normal errs at least as often as hard");
  assert.equal(DIFF.hard.err, 1, "hard stays the unscaled baseline rate");
});

test("tyres: sprints start on softs, long races mix; a soft is up and fades, a hard is down and lasts", () => {
  assert.equal(AS.tyreClass(0.5, 3), "soft"); assert.equal(AS.tyreClass(0.9, 3), "medium");
  assert.equal(AS.tyreClass(0.9, 25), "hard"); assert.equal(AS.tyreClass(0.1, 25), "soft");
  assert.ok(AS.tyrePace("soft", 0) > AS.tyrePace("medium", 0) && AS.tyrePace("medium", 0) > AS.tyrePace("hard", 0));
  assert.ok(AS.tyrePace("soft", 12) < AS.tyrePace("hard", 12), "by lap 12 the hard-starter is ahead on pace: a crossover");
  assert.ok(AS.tyrePace("soft", 8) > AS.tyrePace("hard", 8), "and at lap 8 the soft still is");
  assert.ok(AS.tyrePace("soft", 60) >= 1.004 - 0.025 - 1e-9, "deg is capped");
  assert.equal(AS.tyrePace("nonsense", 0), 1, "an unknown class is a medium");
  // The three fresh offsets are zero-mean over a mixed field.
  assert.ok(Math.abs(AS.tyrePace("soft", 0) + AS.tyrePace("hard", 0) - 2 * AS.tyrePace("medium", 0)) < 1e-9);
});

// verify-physics #14: tyrePace takes laps DONE, and c.lap counts line
// crossings (1 on the opening lap — TyreModel's lapsDone fixed the same
// off-by-one). Fed c.lap, the wear-off AI carried one lap of deg from the start.
test("AiPace.post (moved from game.js, #7258) feeds tyrePace laps done (c.lap - 1), not the crossing count", () => {
  const game = readFileSync(join(ROOT, "js/physics/ai-pace.js"), "utf8");
  assert.match(game, /AiStrategy\.tyrePace\(c\.tyreClass, Math\.max\(0, c\.lap - 1\)\)/);
  assert.doesNotMatch(game, /AiStrategy\.tyrePace\(c\.tyreClass, c\.lap\)/);
});

/* ── a straight is defendable ──────────────────────────────────────────────
 *
 * defendPull used to `return 0` whenever |kA| <= 0.004. kA is a lookahead
 * (game.js samples it 0.7 s / 18-70 m ahead), so that is "no corner soon" —
 * i.e. a straight, which is precisely where a slipstream pass gets set up. The
 * guard was there because the cover side came from -Math.sign(kA), and on a
 * straight that is not a direction. The fix supplies the other direction a
 * straight has: the side the attacker is lining up on.
 *
 * The tell that this was a defect rather than a choice is in game.js beside
 * the call — "One defensive move per straight (AiDrive.defendOnce); the side
 * resets in the braking zone" — a limiter that could never limit anything,
 * because no move could ever be made on a straight.
 */
const onStraight = {
  traits: ace, speed: 62, chaser: true, chaserGap: 6, chaserSpeed: 66,
  kA: 0, roomL: 3.0, roomR: 3.0, street: false, x: 0,
};

test("on a straight the AI covers the side the attacker is lining up on", () => {
  const fromRight = A.defendPull({ ...onStraight, other: { x: 1.4 } });
  const fromLeft  = A.defendPull({ ...onStraight, other: { x: -1.4 } });
  assert.ok(fromRight > 0, `attacker on the right (+x) is covered right, got ${fromRight}`);
  assert.ok(fromLeft < 0, `attacker on the left is covered left, got ${fromLeft}`);
  assert.ok(Math.abs(fromRight - -fromLeft) < 1e-9, "and symmetrically");
});

// Physics hunt 2026-10-10 (item 7): the chaser's live .x depends on update order
// (it may already have moved this tick); the tick-start snapshot is what every
// car sees, as AiCorridor reads it since #1289.
test("defendPull reads the chaser's tick snapshot, not its live x", () => {
  assert.ok(A.defendPull({ ...onStraight, other: { x: 0, _snapX: 1.4 } }) > 0, "snapshot on the right wins");
  assert.equal(A.defendPull({ ...onStraight, other: { x: 1.4, _snapX: 0 } }), 0, "snapshot dead behind wins");
  assert.ok(A.defendPull({ ...onStraight, other: { x: -1.4 } }) < 0, "no snapshot: live x");
});

test("dead behind is not a move to cover — hold the line", () => {
  assert.equal(A.defendPull({ ...onStraight, other: { x: 0 } }), 0);
  assert.equal(A.defendPull({ ...onStraight, other: { x: 0.2 } }), 0,
    "still within the same tyre tracks");
  assert.ok(A.defendPull({ ...onStraight, other: { x: 0.5 } }) > 0,
    "committed to a side => cover it");
});

test("a straight cover is a lane move, not a corner chop", () => {
  const straightPull = Math.abs(A.defendPull({ ...onStraight, other: { x: 1.4 } }));
  const cornerPull = Math.abs(A.defendPull({
    ...onStraight, kA: 0.01, other: { x: 1.4 },
  }));
  assert.ok(straightPull > 0 && cornerPull > 0);
  assert.ok(straightPull < cornerPull,
    `straight cover ${straightPull} must stay under the corner cover ${cornerPull}`);
});

test("the straight branch respects the gates the corner branch already had", () => {
  // too far back — in TIME: past the cover window (0.7 s at the most aware), not a flat 12 m
  assert.equal(A.defendPull({ ...onStraight, chaserGap: 0.72 * 62, other: { x: 1.4 } }), 0);
  // not actually closing
  assert.equal(A.defendPull({ ...onStraight, chaserSpeed: 55, other: { x: 1.4 } }), 0);
  // a blocker ahead means this car is not the one defending
  assert.equal(A.defendPull({ ...onStraight, blocker: {}, other: { x: 1.4 } }), 0);
  // no room that side on a street
  assert.equal(A.defendPull({ ...onStraight, street: true, roomR: 1.5, other: { x: 1.4 } }), 0);
});

// ── DEFENDING (2026-10-01) ───────────────────────────────────────────────────
test("mid-train: a car defends when the attack behind is nearer than the car ahead", () => {
  const near = { ...onStraight, chaserGap: 6, other: { x: 1.4 } };
  assert.ok(A.defendPull({ ...near, blocker: {}, blockerGap: 20 }) > 0, "attacker 6 m back, car ahead 20 m: cover");
  assert.equal(A.defendPull({ ...near, blocker: {}, blockerGap: 5 }), 0, "the car ahead is the nearer business");
});

test("dead behind, the cover goes to the inside of the next corner it will attack into", () => {
  const behind = { ...onStraight, other: { x: 0 } };
  assert.equal(A.defendPull({ ...behind, kTurn: 0.01, toTurnIn: 400 }), 0, "the corner is far: hold the line");
  assert.ok(A.defendPull({ ...behind, kTurn: 0.01, toTurnIn: 90 }) < 0, "left-hander near: cover the inside (-x)");
  assert.ok(A.defendPull({ ...behind, kTurn: -0.01, toTurnIn: 90 }) > 0, "right-hander near: cover +x");
});

test("the cover leaves a car's width at the road edge", () => {
  const p = A.defendPull({ ...onStraight, kA: 0.01, other: { x: 1.4 }, roadL: 2.9 });
  assert.ok(p < 0 && -p <= 0.4 + 1e-9, `cover ${p} must stop 2.5 m from the edge`);
  assert.equal(A.defendPull({ ...onStraight, kA: 0.01, other: { x: 1.4 }, roadL: 2.0 }), -0, "no room for a car: no move");
});

/* THE HUMAN-YIELD GRACE.
 *
 * sideYieldsA elects exactly ONE car of an alongside pair to concede, and only
 * the elected car backs off (the rubClamp in js/game.js). Between two AI cars
 * that resolves, because both run the rule. A human runs no yield logic at all
 * — and must not, since the arc may not reach the driver — so when the rule
 * elects the player the pair has NO yielder: the AI keeps aiming at the racing
 * line through a car that was never going to move.
 *
 * Measured before the fix (monza, 240 s, scripted player holding the line at
 * racing pace): of 276 frames alongside inside the clear gap, the rule elected
 * the HUMAN 276 times and the AI zero, while AI-AI pairs resolved at
 * +0.169 m/s over 22,524 frames.
 *
 * js/physics/collide.js already encodes this principle at the CONTACT layer
 * ("with a HUMAN in the pair there is no planner to mirror"); the steering
 * layer had no equivalent. The grace is what keeps it from becoming a blanket
 * exemption, so these assertions are about its SHAPE, not just its existence.
 */
test("the human-yield grace is a real reaction window, not zero and not a lap", () => {
  const A = load();
  const g = A.humanYieldGrace();
  assert.equal(typeof g, "number");
  assert.ok(Number.isFinite(g) && g > 0,
    "a zero or non-finite grace makes the AI an instant pushover against a player");
  // Long enough to be a genuine side-by-side rather than an instant concession,
  // short enough that a lean cannot persist. A driver's reaction is ~0.25 s.
  assert.ok(g >= 0.15 && g <= 0.8, `grace ${g}s is outside the reaction-time band`);
});

test("the grace does not disturb who the rule elects between two AI cars", () => {
  const A = load();
  // The election rule itself is untouched — the grace acts only in game.js, and
  // only when the elected car is a human. Pin the three branches so a future
  // edit to sideYieldsA cannot quietly change AI-vs-AI racing.
  assert.equal(A.sideYieldsA(-5, 0, 0), true, "behind on arc yields");
  assert.equal(A.sideYieldsA(5, 0, 0), false, "ahead on arc does not");
  assert.equal(A.sideYieldsA(0, 3, 1), true, "level: the outer car concedes");
  assert.equal(A.sideYieldsA(0, 1, 3), false, "level: the inner car holds");
});

test("the grace arms only when it is OUR aim intruding, and only inside the band", () => {
  const A = load();
  const dt = 1 / 60, G = A.humanYieldGrace();
  // Not alongside at all -> nothing to concede, and the timer is cleared.
  assert.equal(A.humanYieldT(5, false, false, true, true, dt), 0);
  // Alongside another AI -> the normal election already covers it.
  assert.equal(A.humanYieldT(5, true, false, false, true, dt), 0);
  // The rule already elected US -> we are yielding on the normal path.
  assert.equal(A.humanYieldT(5, true, true, true, true, dt), 0);
  // THE REGRESSION collision-contact-vm caught. A player leaning on an AI that
  // is holding its own line is a RUB, not a free lane: with `intruding` false
  // the timer holds where it is and never reaches the grace on its own.
  assert.equal(A.humanYieldT(0, true, false, true, false, dt), 0,
    "a car that is not steering into anyone must not arm the takeover");
  // ...and the case the fix is for: alongside a human, not elected, our aim is
  // going through them. This is the only combination that accumulates.
  assert.ok(A.humanYieldT(0, true, false, true, true, dt) > 0);
  // It takes the whole grace, not one frame.
  let t = 0;
  for (let i = 0; i < Math.round(G / dt) - 2; i++) t = A.humanYieldT(t, true, false, true, true, dt);
  assert.equal(A.humanYieldTakes(t), false, `took the role after ${t}s, before the ${G}s grace`);
  for (let i = 0; i < 4; i++) t = A.humanYieldT(t, true, false, true, true, dt);
  assert.equal(A.humanYieldTakes(t), true, "never took the role at all");
});

test("the intrusion band leaves a settled pair settled", () => {
  const A = load();
  // The band is why a pair sitting AT the clean gap is not perpetually
  // re-arming: traced on the start straight, an AI that had already conceded
  // (x 1.19 -> 0.58, gap exactly on CLEAR) drifted 0.08 m back toward its line
  // and that read as a fresh intrusion. The band must be a real distance and
  // must stay under the gap it is measured inside.
  const band = A.humanYieldBand();
  assert.ok(band > 0.05 && band < A.minLatGap(5, false),
    `band ${band} must be a real margin inside the clear gap`);
});

// HOLDING IS NOT YIELDING (2026-10-01): a held line inside the band arms the
// timer too — at a quarter rate, so a player's lean is a contest (1.2 s) and
// not a free lane, but the pair is never left with nobody yielding.
test("a held line inside the band arms the human-yield timer at a quarter rate", () => {
  const A = load();
  const dt = 1 / 60, G = A.humanYieldGrace();
  // at the gap (not inside the band) and not intruding: settled, holds
  assert.equal(A.humanYieldT(0.1, true, false, true, false, dt, false), 0.1);
  // inside the band, holding: arms, slower than an intrusion
  const hold = A.humanYieldT(0, true, false, true, false, dt, true);
  const lean = A.humanYieldT(0, true, false, true, true, dt, true);
  assert.ok(hold > 0 && hold < lean, `hold ${hold} must arm, slower than an intrusion ${lean}`);
  let t = 0, n = 0;
  while (!A.humanYieldTakes(t) && n < 600) { t = A.humanYieldT(t, true, false, true, false, dt, true); n++; }
  assert.ok(n * dt > 3 * G && n * dt < 2, `a held lean concedes after ${(n * dt).toFixed(2)} s`);
});

// A HUMAN'S PACE (AiDrive.paceSample): AI cars in free air teach speed/vmax per
// node; a human is judged by its own speed/vmax against that — not by the
// live speed a corner gives it.
test("paceSample: the field teaches the profile, a human is judged against it", () => {
  const A = load();
  const ref = new Float32Array(4), dt = 1 / 60;
  const ai = { speed: 40, human: false };
  A.paceSample(ref, 1, ai, 80, true, dt);
  assert.ok(Math.abs(ref[1] - 0.5) < 1e-6, "the first sample seeds the node");
  A.paceSample(ref, 1, { speed: 60, human: false }, 80, false, dt);
  assert.ok(Math.abs(ref[1] - 0.5) < 1e-6, "a car in traffic does not teach");
  // a human as quick as the field at this metre: paceF stays 1; 10 % slower: falls toward 0.9
  const same = { speed: 40, human: true }, slow = { speed: 36, human: true };
  for (let i = 0; i < 60 * 30; i++) { A.paceSample(ref, 1, same, 80, true, dt); A.paceSample(ref, 1, slow, 80, true, dt); }
  assert.ok(Math.abs(same.paceF - 1) < 0.01, `same pace read as ${same.paceF}`);
  assert.ok(Math.abs(slow.paceF - 0.9) < 0.01, `10 % slow read as ${slow.paceF}`);
  // an unlearned node never moves a human's estimate
  const fresh = { speed: 10, human: true };
  A.paceSample(ref, 3, fresh, 80, true, dt);
  assert.equal(fresh.paceF, undefined);
});

// ── TACTICAL PASSING (2026-10-01) ────────────────────────────────────────────
test("repassLock: twice the cooldown for an equal car, shorter with a pace edge, never under 30 %", () => {
  const base = A.repassLock(mid, 0);
  assert.ok(Math.abs(base - 2 * A.passCooldown(mid)) < 1e-9);
  assert.ok(A.repassLock(mid, 0.03) < base && A.repassLock(mid, 0.03) > A.repassLock(mid, 0.06));
  assert.ok(Math.abs(A.repassLock(mid, 0.5) - 0.3 * base) < 1e-9, "floored");
  assert.equal(A.repassLock(mid, -0.05), base, "a slower car gets the full lockout");
});

test("attemptRoll: deterministic, uniform-ish, and a fresh roll per zone and lap", () => {
  assert.equal(A.attemptRoll(12345, 2, 800), A.attemptRoll(12345, 2, 800));
  assert.notEqual(A.attemptRoll(12345, 2, 800), A.attemptRoll(12345, 2, 1600));
  assert.notEqual(A.attemptRoll(12345, 2, 800), A.attemptRoll(12345, 3, 800));
  let sum = 0, lo = 0, n = 2000;
  for (let i = 0; i < n; i++) { const r = A.attemptRoll(987654321, i % 7, i * 37); assert.ok(r >= 0 && r < 1); sum += r; if (r < 0.25) lo++; }
  assert.ok(Math.abs(sum / n - 0.5) < 0.03, `mean ${sum / n}`);
  assert.ok(Math.abs(lo / n - 0.25) < 0.04, `lower quartile share ${lo / n}`);
  // a car is no longer timid in EVERY attempt: some zones roll high, some low
  const rolls = Array.from({ length: 20 }, (_, z) => A.attemptRoll(42, 1, z * 300));
  assert.ok(Math.min(...rolls) < 0.3 && Math.max(...rolls) > 0.7);
});

test("get a run: hang back through the corner onto a passing straight, pull out late", () => {
  assert.ok(A.runExtra(0.02, 0.6, true) > 0, "in the corner before a good zone, wanting the move");
  assert.equal(A.runExtra(0.02, 0.6, false), 0, "not wanting the move");
  assert.equal(A.runExtra(0.001, 0.6, true), 0, "already on the straight");
  assert.equal(A.runExtra(0.02, 0.2, true), 0, "a poor zone is not worth a run");
  assert.equal(A.runExtra(0.02, 0.6, true, true), 0, "never on a street");
  assert.equal(A.latchLate({ traits: mid, toTurnIn: 400, kAhead: 0, vTop: 72, speed: 70, blockerSpeed: 70, blockerGap: 20, street: true }), true, "a street latches as before");
  const st = { traits: mid, toTurnIn: 400, kAhead: 0, vTop: 72, speed: 70, blockerSpeed: 70, blockerGap: 20, queueT: 0 };
  assert.equal(A.latchLate(st), false, "far down a straight with no closing rate: wait");
  assert.equal(A.latchLate({ ...st, speed: 72 }), true, "closing in the tow: go");
  assert.equal(A.latchLate({ ...st, blockerGap: 10 }), true, "on the gearbox (the tight gap): go");
  assert.equal(A.latchLate({ ...st, toTurnIn: 120 }), true, "the braking zone is near: as before");
  assert.equal(A.latchLate({ ...st, kAhead: 0.01 }), true, "not a straight: as before");
  assert.equal(A.latchLate({ ...st, queueT: 60 }), true, "held for its whole patience: go");
  assert.equal(A.latchLate({ ...st, blockerGap: 6 + 0.08 * 70 - 0.1 }), true, "the tight gap in the tow");
  assert.equal(A.cornerK(0.0003, 0.012, 0.009), 0.012, "the corner, not its entry spiral");
  assert.equal(A.cornerK(-0.001, 0.0005, -0.02), -0.02);
});

test("sideYieldsA: level, the car on the OUTSIDE of the next corner concedes (kTurn)", () => {
  // +k = LEFT turn: inside is -x, outside +x
  assert.equal(A.sideYieldsA(0, 1, -1, 0.01), true, "right of the other car into a left-hander: outside");
  assert.equal(A.sideYieldsA(0, -1, 1, 0.01), false);
  assert.equal(A.sideYieldsA(0, 1, -1, -0.01), false, "into a right-hander the right car is inside");
  // behind / ahead are untouched by the corner, and no kTurn is the old rule
  assert.equal(A.sideYieldsA(-5, -1, 1, 0.01), true);
  assert.equal(A.sideYieldsA(5, 1, -1, 0.01), false);
  assert.equal(A.sideYieldsA(0, 3, 1), true);
  assert.equal(A.sideYieldsA(0, 3, 1, 0.001), true, "a straight is no corner");
});

test("commit or yield is a couple of seconds and a small lift", () => {
  const { commitT, ease } = A.sbsLimits();
  assert.ok(commitT >= 1.5 && commitT <= 3);
  assert.ok(ease > 0.9 && ease < 1);
});

test("otSide breaks a tie toward the inside of the corner the pass is for", () => {
  const tie = { roomL: 3, roomR: 3, kAhead: 0, lane: 0.3 };
  assert.equal(A._t.otSide({ ...tie, kTurn: 0.01 }), -1);
  assert.equal(A._t.otSide({ ...tie, kTurn: -0.01 }), 1);
  assert.equal(A._t.otSide({ ...tie, kTurn: 0 }), 1, "no corner: the car's own lane, as before");
});

// --- difficulty's second dimension -----------------------------------------
// Until 2026-09-15 difficulty was ONE number: every level braked, defended,
// deployed and erred identically and differed only in top speed. `corner`
// scales the corner-speed target, so an easier field drives further from the
// limit rather than merely slower down the straight.
test("a lower difficulty corner factor lowers the brake target, and 1 is the default", () => {
  const samples = [{ d: 50, k: 0.018, bank: 0 }];
  const base = { traits: mid, samples, latMax: 22, brake: 22, grip: 1 };
  const full = A.brakeTarget(base);
  assert.equal(A.brakeTarget({ ...base, diffCorner: 1 }), full, "1 is a no-op");
  const easy = A.brakeTarget({ ...base, diffCorner: 0.93 });
  assert.ok(easy < full, `easy ${easy} corners below hard ${full}`);
  // The corner term must scale the CORNER speed, not the whole entry budget:
  // the entry limit is sqrt(vC² + 2·brake·0.85·d), so a 7% cut in vC moves the
  // limit by less than 7%.
  assert.ok(full - easy < full * 0.07, "the braking budget is not scaled with it");
});

test("queueBrake: a small closing rate INSIDE the follow distance gets a light brake", () => {
  // +1.5 m/s at 8 m with a 6 m follow: outside the follow distance, absorbable.
  assert.equal(A.queueBrake(41.5, 40, false, 8, 6, 22), 0);
  // the same excess at 5 m — inside it, closing on the tail — is braked for,
  // lightly, and harder the deeper inside we are.
  const at5 = A.queueBrake(41.5, 40, false, 5, 6, 22), at3 = A.queueBrake(41.5, 40, false, 3, 6, 22);
  assert.ok(at5 > 0 && at5 <= 0.6, `light brake at 5 m: ${at5}`);
  assert.ok(at3 > at5, `deeper inside brakes harder: ${at3} vs ${at5}`);
  // not closing: no brake, however close
  assert.equal(A.queueBrake(40, 40, false, 3, 6, 22), 0);
  // a real closing rate still gets the full brake the creep gate gives
  assert.equal(A.queueBrake(50, 40, false, 5, 6, 22), 1);
});

// --- the aim, not the contact ----------------------------------------------
// aimIntrudes(desiredX, x, otherX, clear): true only when the AIM is inside the
// other car's clear gap AND on the other car's side of where we are — steering
// into them, as opposed to holding our line while they come to us.
test("aimIntrudes: an aim into the other car's gap, on their side of us, intrudes", () => {
  const CLEAR = 2.8;
  // other car a lane to our LEFT (x −1), we sit at +1.5
  assert.equal(A.aimIntrudes(0.5, 1.5, -1, CLEAR), true, "aiming left, into the gap");
  assert.equal(A.aimIntrudes(1.5, 1.5, -1, CLEAR), false, "holding our line is their move, not ours");
  assert.equal(A.aimIntrudes(2.5, 1.5, -1, CLEAR), false, "aiming away never intrudes");
  assert.equal(A.aimIntrudes(-3.9, 1.5, -1, CLEAR), false, "an aim clear on the far side is not inside the gap");
  assert.equal(A.aimIntrudes(0.5, 1.5, -5, CLEAR), false, "a car two lanes over: the aim is clear of it");
  // mirror: other car to our RIGHT
  assert.equal(A.aimIntrudes(-0.5, -1.5, 1, CLEAR), true);
  assert.equal(A.aimIntrudes(-2.5, -1.5, 1, CLEAR), false);
  // already inside the gap: still only an aim TOWARD them intrudes
  assert.equal(A.aimIntrudes(0.2, 0.5, -1, CLEAR), true, "inside the gap and still closing");
  assert.equal(A.aimIntrudes(0.9, 0.5, -1, CLEAR), false, "inside the gap but opening it");
});

test("queue pressure: time held behind one car lowers the pass bar, craft spends patience faster", () => {
  // queueTime counts up while held, decays at twice the rate when free, never below 0.
  assert.equal(A.queueTime(0, true, 0.5), 0.5);
  assert.equal(A.queueTime(1, false, 0.25), 0.5);
  assert.equal(A.queueTime(0.1, false, 1), 0);
  assert.ok(A._t.queuePatience({ craft: 1 }) < A._t.queuePatience({ craft: 0.2 }), "a racer tries sooner than a rookie");
  assert.equal(A._t.queuePress({ traits: mid, queueT: 0 }), 0);
  assert.equal(A._t.queuePress({ traits: mid, queueT: 60 }), 1);
  // THE TRAIN: two equal cars, the follower in the tow (+4.5 %). Fresh, the 7 %
  // margin refuses it; after the patience window, it wants the pass.
  const tow = { street: false, speed: 60, blockerSpeed: 60, vTop: 72, freeSpeed: 66 * 1.045, blockerVmax: 66, traits: mid };
  assert.equal(A.otWant({ ...tow, queueT: 0 }), false, "not the moment a car arrives behind another");
  assert.equal(A.otWant({ ...tow, queueT: A._t.queuePatience(mid) }), true, "held long enough: the tow is enough");
  // Equal pace alone still refuses (the 30 % margin floor) — but with a CLEAR
  // side open, full pressure takes the move so packs can split without tow.
  assert.equal(A.otWant({ ...tow, freeSpeed: 66, queueT: 60, roomL: 1, roomR: 1 }), false,
    "equal pace, no room: still no pass");
  assert.equal(A.otWant({ ...tow, freeSpeed: 66, queueT: 60, roomL: 1, roomR: 4 }), true,
    "full pressure + clear side: equal pace splits the train");
  assert.equal(A.otWant({ ...tow, freeSpeed: 65, speed: 55, queueT: 60, roomL: 1, roomR: 4 }), false,
    "slower free pace with no closing still refuses");
  // attackOK: a queued car shows no closing rate; pressure stands in for it on a straight.
  const st = { traits: mid, speed: 40, blockerSpeed: 40, roll: 0.5, kAhead: 0, toTurnIn: 1e9, attackQ: 0 };
  assert.equal(A.attackOK({ ...st, queueT: 0 }), false);
  assert.equal(A.attackOK({ ...st, queueT: 60 }), true);
  assert.equal(A.attackOK({ ...st, queueT: 60, kAhead: 0.02 }), false, "never mid-corner on pressure alone");
});

test("a rival plans its corners on its own share of the car's speed: less in a hairpin, more in a quick corner (#16439)", () => {
  const { LAT_MAX: L, RIVAL_SHARE: [RIVAL_SLOW, RIVAL_FAST] } = PhysicsConsts, V = 72;
  const share = (R, grip = 1) => A.rivalCornerSpeed(1 / R, L * grip, 1, V) / A.cornerSpeed(1 / R, L * grip, 1, V);
  for (const R of [10, 15, 25]) assert.ok(Math.abs(share(R) - RIVAL_SLOW) < 1e-12 && RIVAL_SLOW < 0.95, `R ${R} m: ${share(R)}`);
  for (const R of [70, 90, 140]) assert.ok(Math.abs(share(R) - RIVAL_FAST) < 1e-12, `R ${R} m: ${share(R)}`);
  // Monotone in the radius: a wider line is never slower.
  for (let R = 10, last = 0; R < 200; R++) { const v = A.rivalCornerSpeed(1 / R, L, 1, V); assert.ok(v >= last, `R ${R} m`); last = v; }
  const planned = A.brakeTarget({ traits: mid, samples: [{ d: 1, k: 1 / 20, bank: 0 }], latMax: L, brake: 22, vmax: V });
  const car = Math.sqrt((A.cornerSpeed(1 / 20, L, 1, V) * mid.skill) ** 2 + 2 * 22 * 0.85);
  assert.ok(planned < car - 2, `the brake planner reads the share: ${planned.toFixed(1)} vs ${car.toFixed(1)} m/s`);
});

test("the AI's lateral envelope carries the car's downforce, and the yaw budget does not", () => {
  // Rising with speed like the player's aeroGrip (1 + DOWNFORCE (v/vTop)^2): one number for both (#7922).
  assert.equal(A.lateralScale(0, 0.5, 1, 1, 72), 1);
  assert.ok(Math.abs(A.lateralScale(72, 0.5, 1, 1, 72) - (1 + PhysicsConsts.DOWNFORCE)) < 1e-9);
  assert.ok(A.lateralScale(50, 0.5, 1, 1, 72) > A.lateralScale(30, 0.5, 1, 1, 72));
  // Yaw keeps the old calm taper: falling with speed, 0.72 at the top.
  assert.ok(Math.abs(A._t.yawScale(72, 0.5, 1, 1, 72) - 0.72) < 1e-9);
  assert.ok(A._t.yawScale(50, 0.5, 1, 1, 72) < A._t.yawScale(30, 0.5, 1, 1, 72));
  // A fast corner the old flat envelope took well under the top speed is now
  // flat out; a hairpin barely moves.
  assert.ok(A.cornerSpeed(0.004, 22, 1, 72) > 72 * 0.99);
  // A hairpin's gain is the closed form 1/sqrt(1 - L*D/(k*V^2)) of the flat solve (#7922: +6.0 % at
  // r = 20 m with DOWNFORCE 1.3, where 0.65 gave +2.9 %), a fraction of a 250 m corner's. The 18.25 / 1.88 pair
  // reads +7.36 %; the limit went 7 -> 7.5 % on Bryce's pick 1a (PR #14294, 2026-12-22).
  const D = PhysicsConsts.DOWNFORCE, L = PhysicsConsts.LAT_MAX, gain = (k) => A.cornerSpeed(k, L, 1, 72) / Math.sqrt(L / k);
  assert.ok(Math.abs(gain(0.05) - 1 / Math.sqrt(1 - L * D / (0.05 * 72 * 72))) < 1e-12);
  assert.ok(gain(0.05) < 1.075 && gain(0.004) > 1.25, "slow corners barely move, fast ones carry the wings");
});

test("passSideClosed: the lane closes only when the car can no longer REACH it", () => {
  // Still 2.4 m to go and only 1.5 m left: closed.
  assert.equal(A.passSideClosed(1.5, 2.4, 2), true);
  // Arrived in the pass lane beside the outside edge (0.1 m of road left): hold it.
  assert.equal(A.passSideClosed(0.1, 0, 2), false);
  assert.equal(A.passSideClosed(0.8, 0.5, 2), false);
  // A car that has moved INTO our path (room gone negative) closes it.
  assert.equal(A.passSideClosed(-0.3, 0, 2), true);
  // Never asks for more than a car width.
  assert.equal(A.passSideClosed(1.95, 5, 2), false);
});

test("passReach: no move that cannot be half alongside by the turn-in", () => {
  const b = { vTop: 72, speed: 60, blockerSpeed: 58, blockerGap: 8.4, freeSpeed: 61, blockerVmax: 60 };
  // 6 m to gain at 2 m/s closing = 3 s = 180 m at 60 m/s.
  assert.equal(A._t.passReach({ ...b, toTurnIn: 200 }), true);
  assert.equal(A._t.passReach({ ...b, toTurnIn: 60 }), false, "a lunge");
  assert.equal(A._t.passReach({ ...b, toTurnIn: 1e9 }), true, "no corner ahead");
  assert.equal(A._t.passReach({ ...b, blockerGap: 2, toTurnIn: 5 }), true, "already alongside");
  assert.equal(A._t.passReach({ ...b, blockerSpeed: 3, toTurnIn: 5 }), true, "a crawling car is an obstacle");
  // attackOK carries it: a prime zone is still no place for a hopeless lunge.
  const z = { traits: { craft: 0.75 }, speed: 46, blockerSpeed: 40, roll: 0.5, kAhead: 0, attackQ: 0.9, vTop: 72 };
  assert.equal(A.attackOK({ ...z, toTurnIn: 80, blockerGap: 8 }), true);
  assert.equal(A.attackOK({ ...z, toTurnIn: 20, blockerGap: 14 }), false);
});

// THE OVERTAKE "CAR AHEAD" SCAN (game.js updateCar) skips the modulo wrap for a
// pair farther apart than OT_GAP·speed + 1 m — the traffic scan's cheap reject.
// A car past that window can never arm OVERTAKE, and `ahead` is read only once
// armed, so the pre-reject must leave every armed outcome — armed or not, WHICH
// car, and the exact gap — identical to the unfiltered scan. Randomised fields
// with wrap-around, lapped (2L) cars, finished cars, NaN progress and speeds
// from reversing to 95 m/s; the scan is lifted out of game.js, not copied.
test("the overtake car-ahead pre-reject is result-identical to the full wrap scan", () => {
  const ctx = vm.createContext({
    Math, Number, Object, WeakMap, console, PhysicsConsts,
    Log: { info() {}, enabled() { return false; } },
    IncidentSim: { owns: () => false, notifyCar() {} },
    DebrisWorld: { active: () => false },
    Tracks: { wallAt: () => 100 },
  });
  for (const path of ["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"]) {
    vm.runInContext(readFileSync(join(ROOT, path), "utf8"), ctx, { filename: absSrc(path) });
  }
  const Collide = vm.runInContext("Collide", ctx);
  const pits = { inLane: (o) => !!o.inLane };
  const skip = (o) => pits.inLane(o);
  const ref = (c, ranked, track) => {
    let ahead = null, gapAhead = Infinity;
    for (const o of ranked) {
      if (o === c || o.finished || o.retired || pits.inLane(o)) continue;
      const d = ((o.prog - c.prog + track.total / 2) % track.total + track.total) % track.total - track.total / 2;
      if (d > 0.5 && d < gapAhead) { ahead = o; gapAhead = d; }
    }
    gapAhead = ahead && c.speed > 1 ? gapAhead / c.speed : Infinity;
    return { ahead, gapAhead };
  };
  let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const OT_GAP = 1.0;
  let armed = 0, rejected = 0;
  for (let trial = 0; trial < 4000; trial++) {
    const track = { total: 3000 + rnd() * 4000 };
    const L = track.total, n = 2 + Math.floor(rnd() * 21);
    const cluster = rnd() * L;
    const cars = Array.from({ length: n }, () => {
      const r = rnd();
      const prog = r < 0.02 ? NaN
        : (r < 0.5 ? cluster + (rnd() - 0.5) * 300 : rnd() * L) + Math.floor(rnd() * 3) * L;
      return { prog, _snapProg: prog, finished: rnd() < 0.05, retired: rnd() < 0.03, inLane: rnd() < 0.05, speed: [-3, 0, 1, 1.5][Math.floor(rnd() * 8)] ?? rnd() * 95 };
    });
    Collide.fillArcBuckets(cars, L, 34, (car) => car._snapProg);
    for (const c of cars) {
      const want = ref(c, cars, track);
      const otW = OT_GAP * Math.max(0, c.speed) + 1;
      const raw = Collide.scanOtAhead(c, L, otW, skip);
      const got = { ahead: raw.ahead, gapAhead: raw.ahead && c.speed > 1 ? raw.gapAhead / c.speed : Infinity };
      const wantArmed = want.gapAhead < OT_GAP, gotArmed = got.gapAhead < OT_GAP;
      assert.equal(gotArmed, wantArmed, `trial ${trial}: armed differs`);
      if (wantArmed) {
        armed++;
        assert.equal(got.ahead, want.ahead, `trial ${trial}: a different car ahead`);
        assert.equal(Object.is(got.gapAhead, want.gapAhead), true, `trial ${trial}: gap ${got.gapAhead} vs ${want.gapAhead}`);
      } else if (want.ahead && !got.ahead) rejected++;
    }
  }
  assert.ok(armed > 500 && rejected > 500, `the field exercised both sides (armed ${armed}, rejected ${rejected})`);
});

/* MIRRORS. The traffic scan used to stop at a flat 13 m behind, which at 60 m/s is
 * 0.2 s: the attacker was on the gearbox before the defender knew it was there, and
 * the two rules written in TIME (holdLineGap, a second behind; the pressure timer,
 * 0.6 s) could never see past it. The reach and the cover window are times now, and
 * awareness is how far back a driver looks. */
test("mirrorReach is a time behind scaled by awareness, floored at the old 13 m and capped", () => {
  const dull = { ...mid, awareness: 0 }, sharp = { ...mid, awareness: 1 };
  assert.ok(Math.abs(A.mirrorReach(sharp, 60) - 60 * 1.05) < 1e-9, "a sharp driver watches a second back");
  assert.ok(Math.abs(A.mirrorReach(dull, 60) - 60 * 0.6) < 1e-9, "a dull one about 0.6 s");
  assert.ok(A.mirrorReach(ace, 60) > A.mirrorReach(mid, 60), "awareness is the reach");
  assert.equal(A.mirrorReach(mid, 5), 13, "never shorter than the old flat window, even crawling");
  assert.ok(Math.abs(A.mirrorReach(sharp, 200) - 72 * 1.05) < 1e-9, "and capped: a long scan is paid per car per frame");
  assert.ok(A.mirrorReach(mid, 60) >= A.holdLineGap(60) * 0.8, "the scan now reaches most of holdLineGap's second");
});

// #10300 A3: the cap was raw VMAX metres, so at PACE 1.34 the sharpest reach at top speed was 0.75 s, not 1.05 s.
test("mirrorReach at vTop(): the sharpest driver still watches 1.05 s back at PACE 1.0 and 1.34", () => {
  const sharp = { ...mid, awareness: 1 }, VMAX = PhysicsConsts.VMAX;
  for (const pace of [1.0, 1.34]) {
    const vTop = VMAX * pace;
    const r = A.mirrorReach(sharp, vTop, vTop);
    assert.ok(Math.abs(r / vTop - 1.05) < 1e-9, `PACE ${pace}: reach ${(r / vTop).toFixed(3)} s at vTop, want 1.05 s`);
    assert.ok(A.mirrorReach(sharp, vTop * 3, vTop) <= 1.05 * vTop + 1e-9, `PACE ${pace}: still capped at 1.05 s of vTop`);
  }
});


test("the cover starts a time behind, grows as the attacker closes, and awareness widens it", () => {
  const at = (gap, traits = ace) => Math.abs(A.defendPull({ ...onStraight, traits, chaserGap: gap, other: { x: 1.4 } }));
  const v = onStraight.speed;
  // 0.4 s back at 62 m/s = 25 m: covered now (the flat 12 m gate said nothing until 0.19 s)
  assert.ok(at(0.4 * v) > 0, "0.4 s back is inside an aware driver's window");
  assert.ok(at(0.1 * v) > at(0.4 * v), "the cover grows as the attacker closes");
  assert.equal(at(0.5 * v, { ...ace, awareness: 0 }), 0, "a dull driver's window is shorter");
  assert.ok(at(0.5 * v, { ...ace, awareness: 1 }) > 0, "a sharp one's reaches it");
  assert.ok(Math.abs(A._t.defendWindowT({ awareness: 0 }) - 0.35) < 1e-9 && Math.abs(A._t.defendWindowT({ awareness: 1 }) - 0.7) < 1e-9);
});

/* LET PASS IS A BLUE FLAG. The move-aside used to wave ANY quicker car through after a
 * few seconds on the gearbox, so a same-lap rival (the player included) was handed the
 * place instead of having to take it. Only a car LAPPING us is waved through now. */
test("letPassCase: a lapping car within 1.2 s on the gearbox is waved through; a same-lap rival never is", () => {
  const on = (o = {}) => A.letPassCase(o.racing ?? true, o.blocker ?? null, "chaser" in o ? o.chaser : {}, o.gap ?? 6,
    o.vC ?? 60, o.lapping ?? true);
  assert.equal(on(), true, "lapping, 6 m back: blue flag");
  // #5775 R6: a lapper in the TOW at 10-20 m, at our speed, met "< 9 m AND > 2.5 m/s quicker" never
  // at one instant, so a lapped AI held it up for 50-90 s. The gate is a time gap now.
  assert.equal(on({ gap: 15 }), true, "15 m at 60 m/s (0.25 s), not closing: blue flag");
  assert.equal(on({ gap: 70 }), true, "70 m at 60 m/s is 1.17 s: inside the window");
  assert.equal(on({ gap: 75 }), false, "75 m at 60 m/s is 1.25 s: not yet");
  assert.equal(on({ gap: 15, vC: 12 }), false, "15 m at 12 m/s is 1.25 s: the window is seconds, so it holds at any pace");
  assert.equal(on({ lapping: false }), false, "the same car on the SAME lap is raced, not waved through");
  assert.equal(on({ lapping: false, gap: 3 }), false, "...however close");
  assert.equal(on({ blocker: {} }), false, "a car ahead of US is holding it up anyway");
  assert.equal(on({ racing: false }), false, "only in the race");
  assert.equal(on({ chaser: null }), false);
  assert.equal(on({ gap: NaN }), false, "no gap, no flag");
});

// #10300 A2: game.js asks letPassCase about AiDrive.lapperBehind — LAPPING = a half lap+ ahead in progress, on
// the road behind in a lane, out to the 1.2 s window at vTop (past a dull driver's 0.6 s mirrors).
test("lapperBehind: the nearest lapping car behind, never a same-lap car, out to the 1.2 s window", () => {
  const L = 5000, vTop = 72, me = { prog: 3 * L + 1000, x: 0 };
  const car = (lapsUp, back, x = 0, o = {}) => ({ prog: me.prog + lapsUp * L - back, _snapProg: me.prog + lapsUp * L - back, x, _snapX: x, ...o });
  const run = (...cars) => { const r = A.lapperBehind(me, [...cars, me].sort((a, b) => b.prog - a.prog), L, vTop, false); return { o: r.o, gap: r.gap }; };
  const lapper = car(1, 1.1 * vTop);
  assert.equal(run(lapper).o, lapper, "a lapper 1.1 s back at vTop is found");
  assert.ok(Math.abs(run(lapper).gap - 1.1 * vTop) < 1e-9, "at its road gap");
  assert.ok(A.letPassCase(true, null, lapper, run(lapper).gap, vTop, true), "and IS a let-pass case");
  assert.ok(A.mirrorReach({ ...mid, awareness: 0 }, vTop, vTop) < run(lapper).gap, "which the dull mirrors miss");
  assert.equal(run(car(0, 20)).o, null, "a same-lap car 20 m back is raced, not a lapper");
  assert.equal(run(car(1, 1.4 * vTop)).o, null, "past the window: not yet");
  assert.equal(run(car(1, 20, 8)).o, null, "not in our lane");
  assert.equal(run(car(1, 20, 0, { retired: true })).o, null, "a retired car laps nobody");
  const near = car(2, 30);
  assert.equal(run(lapper, near).o, near, "the NEAREST lapper behind wins");
  for (const pace of [0.44, 1.0, 1.34]) assert.ok(A._t.lapperReach(72 * pace) >= 1.2 * 72 * pace, `PACE ${pace}: the window is in reach`);
});

// The optimized controller shares grip only AFTER longitudinal speed and wake
// settle. Exercise the actual game block against the original steering equations,
// with exact comparisons and dependency counts: a source-shaped cache assertion
// alone would miss a changed heading, or stale grip on the fallback paths.
test("AI heading reuses current grip without changing normal or recovery steering", () => {
  const game = readFileSync(join(ROOT, "js/game.js"), "utf8");
  const decl = game.match(/\/\/ --- lateral ---\s*(let steer[^;]*;)/);
  const start = game.indexOf("    const err = desiredX - c.x;");
  const end = game.indexOf("  // Riding a kerb loses a little grip", start);
  assert.ok(decl && start > 0 && end > start, "the production controller is present");
  const constants = { window: {} };
  vm.runInNewContext(readFileSync(join(ROOT, "js/physics/consts.js"), "utf8"), constants, { filename: absSrc("js/physics/consts.js") });
  const K = { ...constants.window.PhysicsConsts };
  for (const name of ["AI_HEAD_VMIN", "AI_XTRACK_GAIN", "AI_HEAD_MAX", "AI_YAW_LAT", "AI_YAW_MAX"]) {
    const m = game.match(new RegExp("const " + name + " = ([^;]+);"));
    assert.ok(m, name); K[name] = Number(m[1]);
  }
  const clamp = (x, lo, hi) => x < lo ? lo : x > hi ? hi : x;
  const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
  const control = new Function("v", "deps", `
    const { c, desiredX, tanT, unstuckActive, rubClamp, dt, PACE, inputSteer, hw, hz, hzClear } = v;
    const { AiDrive, gripMult, tyres, dirtyAirMul, aeroDfMult, clamp, damp, K, aiT } = deps;
    const { VMAX, LAT_REF, STEER_VMAX, AI_HEAD_VMIN, AI_XTRACK_GAIN, AI_HEAD_MAX, AI_YAW_LAT, AI_YAW_MAX } = K;
    const vStd = speed => speed * VMAX / (VMAX * Math.max(PACE, 0.05));
    const driveTune = { PACE };
    // updateCar snapshots weather and tread grip after tyre/pit updates; the
    // lateral block still samples air at its current speed and wake.
    const S = { gmC: gripMult(c), tyreGrip: tyres.gripMul(c) };
    ${decl[1]}
    if (c.human) steer = inputSteer; else {
    ${game.slice(start, end)}
    return { steer, gripScale, latFac, aiHead: c.aiHead, steerSm: c.steerSm };
  `);
  let seed = 9271;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const modes = ["normal", "contact", "unstuck", "rub", "crawl", "stopped", "human"];
  for (let i = 0; i < 280; i++) {
    const mode = modes[i % modes.length], PACE = [0.05, 0.5, 1, 2][i % 4];
    const speed = (mode === "stopped" ? 0 : mode === "crawl" ? 3 : 12 + 90 * rnd()) * PACE * (i % 9 ? 1 : -1);
    const c = { human: mode === "human", x: rnd() * 8 - 4, speed, aeroLoad: rnd(),
      wake: i % 3 ? rnd() : 0, aiHead: rnd() * 0.6 - 0.3, steerSm: i % 4 ? rnd() - 0.5 : undefined,
      contactT: mode === "contact" ? 0.3 : 0, aeroX: i % 5 ? 0 : rnd() };
    const original = { ...c };
    const weatherGrip = [1, 0.72, 0.45][i % 3], tyreGrip = 0.4 + rnd() * 0.6;
    const air = (wake, velocity) => 1 - 0.2 * wake * Math.min(1, Math.abs(velocity) / (K.VMAX * Math.max(PACE, 0.05))) ** 2;
    const v = { c, PACE, hw: 6 + (i % 3), dt: [1 / 120, 1 / 60, 1 / 30][i % 3], desiredX: rnd() * 10 - 5,
      tanT: rnd() * 0.2 - 0.1, unstuckActive: mode === "unstuck", rubClamp: mode === "rub", inputSteer: 0.23 };
    const calls = { weather: 0, tyre: 0, air: 0, lateral: 0, yaw: 0 };
    const deps = { K, clamp, damp, aiT: mid,
      AiDrive: { ...A,
        lateralScales(...args) { calls.yaw++; calls.lateral++; return A.lateralScales(...args); },   // normal controller: yaw + lateral from one call
        lateralScale(...args) { calls.lateral++; return A.lateralScale(...args); } },   // recovery modes
      gripMult() { calls.weather++; return weatherGrip; },
      tyres: { gripMul() { calls.tyre++; return tyreGrip; } },
      // X-mode's downforce cost reaches the AI's lateral envelope (verify-physics #11), never the yaw budget.
      aeroDfMult(car) { return 1 - 0.3 * (car.aeroX || 0); },
      dirtyAirMul(wake, velocity) { calls.air++; return air(wake, velocity); } };
    const got = control(v, deps);
    // The wake comes off the wings in the lateral envelope (#12433); the wingless yaw budget keeps the whole-grip product.
    const dirty = air(original.wake, original.speed), grip = weatherGrip * tyreGrip * dirty;
    const lateral = A.lateralScale(speed, original.aeroLoad, weatherGrip * tyreGrip, PACE, K.VMAX, 1 - 0.3 * (original.aeroX || 0), dirty);
    const vStd = speed * K.VMAX / (K.VMAX * Math.max(PACE, 0.05));
    const latFac = clamp(Math.abs(vStd) / 18, 0, 1), err = v.desiredX - original.x, vAbs = Math.abs(speed);
    let head = original.aiHead, sm = original.steerSm, steer = v.inputSteer;
    const recovery = mode !== "normal" && mode !== "human";
    if (!c.human && recovery) {
      const e = Math.abs(err) < 0.3 ? err * (Math.abs(err) / 0.3) : err;
      const want = clamp(e * 0.9, -1, 1);
      steer = sm = damp(sm === undefined ? want : sm, want, A.steerDamp(mid), v.dt);
      const vl = steer * K.STEER_VMAX * latFac;
      head = vAbs > 1 ? clamp(Math.asin(clamp(vl / vAbs, -1, 1)), -K.AI_HEAD_MAX, K.AI_HEAD_MAX) : 0;
    } else if (!c.human) {
      const max = Math.min(K.AI_YAW_MAX, K.AI_YAW_LAT * K.LAT_REF * A._t.yawScale(speed, original.aeroLoad, grip, PACE, K.VMAX) / vAbs);
      const want = A.edgeHead(clamp(Math.atan(v.tanT) + Math.atan(K.AI_XTRACK_GAIN * err / Math.max(vAbs, 1)), -K.AI_HEAD_MAX, K.AI_HEAD_MAX), original.x, v.hw, v.desiredX, vAbs, max);
      head = (head || 0) + clamp(want - (head || 0), -max * v.dt, max * v.dt);
      steer = sm = clamp(vAbs * Math.sin(head) / Math.max(K.STEER_VMAX * latFac * lateral, 1), -1, 1);
    }
    assert.deepEqual(got, { steer, gripScale: c.human ? 1 : lateral, latFac, aiHead: head, steerSm: sm }, mode + " case " + i);
    assert.deepEqual(calls, { weather: 1, tyre: 1, air: c.human ? 0 : 1, lateral: c.human ? 0 : 1, yaw: mode === "normal" ? 1 : 0 },
      mode + ": one current grip calculation (none for the human: gripScale is read only by the AI step); yaw only for the normal AI controller");
  }
});

// ── PACE-SCALED CLOSING MARGINS (round-3 4-F5, BUGS M34) ─────────────────────
// PACE is a ground-speed scale, so a closing tolerance written as a bare m/s is
// a different fraction of the envelope at every OVERALL SPEED setting: at pace
// 0.469 (vTop 33.8 m/s) a 2 m/s "still closing" band is 6 % of top speed, at
// pace 1 it is 3 %. Each band is written on the pace-5 scale and rides
// vScale = vTop()/VMAX, the convention queueBrake uses. At the
// reference pace 1.0 (notch 14) vScale is exactly 1 and the AI is bit-identical;
// the shipped default notch 11 (0.840) is one of the settings this corrects.
for (const p of [1, 0.469]) {
  const vTop = 72 * p, v = 62 * p;
  test(`wantBoost: catching/defending tolerances ride the pace scale (pace ${p})`, () => {
    // ace + 0.3 charge on a straight banks unless catching or defending, so the
    // answer IS the gate.
    const base = { traits: ace, energy: 0.3, kAhead60: 0.001, otActive: false, speed: v, vTop };
    assert.equal(A.wantBoost({ ...base, chaser: true, chaserGap: 8, chaserSpeed: v - 1.5 * p }), true,
      "a chaser 1.5 m/s (pace-5) slower is still a threat: defend");
    assert.equal(A.wantBoost({ ...base, chaser: true, chaserGap: 8, chaserSpeed: v - 2.5 * p }), false,
      "a chaser 2.5 m/s (pace-5) slower is falling back: bank");
    assert.equal(A.wantBoost({ ...base, towCar: true, towGap: 12, towSpeed: v + 0.5 * p }), true,
      "0.5 m/s (pace-5) slower than the tow car is still catching: deploy");
    assert.equal(A.wantBoost({ ...base, towCar: true, towGap: 12, towSpeed: v + 1.5 * p }), false,
      "1.5 m/s (pace-5) slower than the tow car is not catching: bank");
  });
  test(`defendPull: the not-closing gate rides the pace scale (pace ${p})`, () => {
    const c = { ...onStraight, speed: v, vTop, other: { x: 1.4 } };
    assert.ok(A.defendPull({ ...c, chaserSpeed: v - 2 * p }) > 0, "2 m/s (pace-5) slower, inside the window: cover");
    assert.equal(A.defendPull({ ...c, chaserSpeed: v - 4 * p }), 0, "4 m/s (pace-5) slower: not an attack");
  });
  test(`brakeTarget: the attacking late-brake gate rides the pace scale (pace ${p})`, () => {
    const ctx = { traits: ace, samples: [{ d: 50, k: 0.018, bank: 0 }], latMax: 22, brake: 22 * p, grip: 1,
      pace: p, vmax: 72, blocker: true, blockerGap: 8, speed: v, roomL: 3, roomR: 1 };
    const plain = A.brakeTarget({ ...ctx, blocker: false });
    assert.ok(A.brakeTarget({ ...ctx, blockerSpeed: v + 0.5 * p }) > plain, "0.5 m/s (pace-5) slower: attacking");
    assert.equal(A.brakeTarget({ ...ctx, blockerSpeed: v + 1.5 * p }), plain, "1.5 m/s (pace-5) slower: not attacking");
  });
}

// #14037 (#13128 R3), #14976 R14, R15: the envelope game.js hands wantBoost, defendPull, mirrorReach and brakeDecision,
// read off the live calls in a VM race at two PACE values (was a source regex per feed). Dropping or mis-wiring one fails it.
test("game.js hands wantBoost, defendPull, mirrorReach and brakeDecision the pace envelope, VM race at two PACE", async () => {
  const h = await createGame({ track: "monza" });
  try {
    const VMAX = h.sandbox.PhysicsConsts.VMAX;
    for (const pace of [0.7, 1.2]) {
      h.apex.setPhysics({ pace });
      await h.race("monza");
      const A = h.sandbox.AiDrive, wb = A.wantBoost, dp = A.defendPull, boost = [], defend = [];
      const mr = A.mirrorReach, bd = A.brakeDecision, mirror = [], brake = [];
      A.mirrorReach = (t, speed, vTop) => { mirror.push(vTop); return mr(t, speed, vTop); };
      A.brakeDecision = (b) => { brake.push([b.pace, b.vmax]); return bd(b); };
      A.wantBoost = (b) => { boost.push(b.vTop); return wb(b); };
      A.defendPull = (b) => { defend.push(b.vTop); return dp(b); };
      try { h.step(1200, 1 / 60); } finally { A.wantBoost = wb; A.defendPull = dp; A.mirrorReach = mr; A.brakeDecision = bd; }
      assert.ok(boost.length > 0 && defend.length > 0, `pace ${pace}: wantBoost ${boost.length}, defendPull ${defend.length} calls`);
      for (const v of boost) assert.ok(Math.abs(v - pace * VMAX) < 1e-9, `pace ${pace}: wantBoost vTop ${v}, want ${pace * VMAX}`);
      for (const v of defend) assert.ok(Math.abs(v - pace * VMAX) < 1e-9, `pace ${pace}: defendPull vTop ${v}, want ${pace * VMAX}`);
      assert.ok(mirror.length > 0 && brake.length > 0, `pace ${pace}: mirrorReach ${mirror.length}, brakeDecision ${brake.length} calls`);
      const badMirror = mirror.find((v) => !(Math.abs(v - pace * VMAX) < 1e-9));
      assert.equal(mirror.every((v) => Math.abs(v - pace * VMAX) < 1e-9), true, `pace ${pace}: mirrorReach vTop ${badMirror}, want ${pace * VMAX}`);
      const badBrake = brake.find(([p, v]) => p !== pace || v !== VMAX);
      assert.equal(badBrake, undefined, `pace ${pace}: brakeTarget [pace, vmax] ${badBrake}, want ${[pace, VMAX]}`);
    }
  } finally { h.close(); }
});

test("RaceControl.holdCap finds the car by its rank slot, with a scan fallback (audit4 P6)", () => {
  const ctx = vm.createContext({ Math, JSON, Object, Array, String, Number, isNaN, isFinite, console, DebrisWorld: { active: () => false } });
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8"), ctx, { filename: absSrc("js/race/race-control.js") });
  const R = vm.runInContext("RaceControl", ctx);
  const lead = { prog: 110, _snapProg: 110, _snapSpeed: 50, rank: 1 };
  const me = { prog: 100, _snapProg: 100, speed: 50, rank: 2 };
  let scans = 0;
  const ranked = [lead, me];
  ranked.indexOf = function (x) { scans++; return Array.prototype.indexOf.call(this, x); };
  assert.equal(R.holdCap(me, ranked, null), 50, "rank slot: the car ahead within HOLD_M holds us");
  assert.equal(scans, 0, "a running car is found by c.rank - 1, no O(n) scan per AI per tick");
  me.rank = 1;   // a finisher's permuted slot: ranked[0] is not me, so the scan finds index 1
  assert.equal(R.holdCap(me, ranked, null), 50, "a stale rank falls back to the scan, same verdict");
  assert.equal(scans, 1);
  me.rank = undefined;
  assert.equal(R.holdCap(me, ranked, null), 50);
  assert.equal(R.holdCap(lead, ranked, null), Infinity, "the leader holds behind nobody");
});

// Independent of brakeTarget's loop: every sample solved through rivalCornerSpeed,
// the same envelope the planner uses. Identity modifiers only, so the return
// is exactly sqrt(min entrySq). Pins the window path to that solve.
function brakeTargetOracle(samples, ctx) {
  const skill = ctx.traits.skill, diffC = ctx.diffCorner || 1, brake = ctx.brake || 22, grip = ctx.grip || 1;
  const load = ctx.aeroLoad != null ? ctx.aeroLoad : 0.5;
  const latMax = (ctx.latMax || 22) * A.aeroGrip(load);
  const scrub = 2 * brake * 0.85;
  const pace = ctx.pace === undefined ? 1 : ctx.pace, vmax = ctx.vmax === undefined ? 72 : ctx.vmax;
  let vLimSq = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i], d = Math.max(s.d || 0, 1), k = Math.max(Math.abs(s.k || 0), 1e-5);
    const Lnode = Math.max(0, latMax * (s.mu !== undefined ? s.mu : A.bankGrip(s.bank)) * grip);
    const vC = A.rivalCornerSpeed(k, Lnode, pace, vmax) * skill * diffC;
    const entrySq = vC * vC + scrub * d;
    if (entrySq >= 0 && entrySq < vLimSq) vLimSq = entrySq;
  }
  const vLim = Math.sqrt(vLimSq);
  return Number.isFinite(vLim) ? vLim : 1e6;
}

test("brakeTarget matches a full per-node solve on random look windows", () => {
  let seed = 20261029;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let run = 0; run < 40; run++) {
    const n = 1 + ((rnd() * 48) | 0), rows = [], ks = new Float64Array(n), mus = new Float64Array(n);
    let d = rnd() * 3; const step = 2 + rnd() * 4;
    for (let i = 0; i < n; i++, d += step) {
      const k = (rnd() < 0.25 ? 0.004 + rnd() * 0.02 : rnd() * 0.0008) * (rnd() < 0.5 ? -1 : 1);
      const mu = A.bankGrip(rnd() < 0.2 ? rnd() * 0.2 : 0);
      rows.push({ d, k, mu }); ks[i] = k; mus[i] = mu;
    }
    const ctx = { traits: [mid, ace, rook][run % 3], latMax: 18 + rnd() * 8, brake: 12 + rnd() * 14,
      grip: 0.55 + rnd() * 0.5, pace: 0.45 + rnd() * 0.7, vmax: 70 + rnd() * 20, diffCorner: 0.7 + rnd() * 0.3, aeroLoad: rnd() };
    const oracle = brakeTargetOracle(rows, ctx);
    assert.ok(Object.is(A.brakeTarget({ ...ctx, samples: rows }), oracle), "array " + run);
    assert.ok(Object.is(A.brakeTarget({ ...ctx, samples: A.lookWindow(ks, mus, n, rows[0].d, step) }), oracle), "window " + run);
  }
});

test("a level AI-AI side rub takes ONE k for the pair, so bucket order cannot pick the yielder (audit4 F10)", () => {
  const src = readFileSync(join(ROOT, "js/physics/collide.js"), "utf8");
  assert.equal(/kTurn \?\? \w\.kTurn/.test(src), false, "`a.kTurn ?? b.kTurn` picks whichever car the walk names a");
  // cornerK is symmetric, so either naming of the pair sees the same k and exactly one car yields.
  const ka = 0, kb = 0.01;
  assert.equal(A.cornerK(ka, kb), A.cornerK(kb, ka));
  const yA = A.sideYieldsA(0, 2, -2, A.cornerK(ka, kb)), yB = A.sideYieldsA(0, -2, 2, A.cornerK(kb, ka));
  assert.notEqual(yA, yB, "exactly one of the pair yields");
});

// ── W26 (audit 2026-11-09): edge heading cap (row 1), stopped-car hazard and parked-player stall (row 5) ──
// Integrate the controller's lateral kinematics: heading slews toward the
// wanted heading at yawMax, x moves at v·sin(h). The feed-forward is the
// racing line's own slope (game.js tanT): the line crosses the road at h0
// and flattens at 6.5 m, the Spa shape (edge to edge in ~100 m at 50 m/s).
// Returns the widest |x|.
function w26Run(capped, { v = 50, yawMax = 0.45, hw = 8, x0 = 2, h0 = 0.25, target = 7.5 } = {}) {
  let x = x0, h = h0, widest = Math.abs(x);
  const dt = 1 / 60;
  for (let i = 0; i < 600; i++) {
    const err = target - x;
    const tanT = x < 6.5 ? Math.tan(h0) : 0;
    let want = Math.max(-0.45, Math.min(0.45, Math.atan(tanT) + Math.atan(2.5 * err / v)));
    if (capped) want = A.edgeHead(want, x, hw, target, v, yawMax);
    h += Math.max(-yawMax * dt, Math.min(yawMax * dt, want - h));
    x += v * Math.sin(h) * dt;
    widest = Math.max(widest, Math.abs(x));
  }
  return widest;
}

test("row 1: a car carrying heading toward the edge leaves the road without the cap, stays on with it", () => {
  // The Spa shape: 50 m/s, 0.25 rad toward the edge, target clamped at hw - 0.5.
  assert.ok(w26Run(false) > 8.0, "uncapped: past the white line (" + w26Run(false).toFixed(2) + " m)");
  assert.ok(w26Run(true) <= 8.0, "capped: on the road (" + w26Run(true).toFixed(2) + " m)");
  // Every start INSIDE the stopping envelope stays on the road (a start already
  // past it — 0.45 rad at 80 m/s, 36 m/s sideways — cannot be saved by anyone).
  for (const v of [20, 35, 50, 65, 80]) for (const want of [0.1, 0.2, 0.3, 0.45]) {
    const h0 = Math.min(want, A.edgeHead(want, 0, 8, 7.5, v, 0.45));
    assert.ok(w26Run(true, { v, h0, x0: 0 }) <= 8.0, `on the road at v=${v} h0=${h0.toFixed(2)}`);
  }
});

test("row 1: edgeHead leaves a heading AWAY from the edge alone, and does not cap a pit-lane target", () => {
  assert.equal(A.edgeHead(-0.3, 7, 8, 7.5, 50, 0.45), -0.3, "turning back in is never capped");
  assert.equal(A.edgeHead(0.05, 0, 8, 3, 50, 0.45), 0.05, "mid-road, small heading: untouched");
  const cap = A.edgeHead(0.4, 7.4, 8, 7.5, 50, 0.45);
  assert.ok(cap >= 0 && cap < 0.05, "near the keep line the outward heading is nearly zero");
  assert.ok(A.edgeHead(0.4, 7.4, 8, 12, 50, 0.45) > 0.2, "a target beyond the road (pit lane) moves the keep line out");
  assert.equal(A.edgeHead(0.4, 7.4, 8, 7.5, 0.5, 0.45), 0.4, "no cap at a crawl (the position controller drives there)");
  // Symmetric on the left.
  assert.ok(Math.abs(A.edgeHead(-0.4, -7.4, 8, -7.5, 50, 0.45) + cap) < 1e-12);
});

test("row 5: a stopped car is a hazard, a moving or retired or pitting one is not", () => {
  const vT = 72;
  assert.equal(A.stoppedHazard({ speed: 0 }, vT), true);
  assert.equal(A.stoppedHazard({ speed: 3 }, vT), true, "under 6 % of the top speed");
  assert.equal(A.stoppedHazard({ speed: 20 }, vT), false);
  assert.equal(A.stoppedHazard({ speed: 0, retired: true }, vT), false, "a retired car is Collide.parkedAhead's");
  assert.equal(A.stoppedHazard({ speed: 0, pitState: "box" }, vT), false, "the box is not the road");
  assert.equal(A.stoppedHazard({ speed: 0, finished: true }, vT), true, "#5979 stopped finisher is a hazard");
  assert.equal(A.stoppedHazard(null, vT), false);
  assert.ok(A.hazardReach(50) > 30 + 1.5 * 50, "reacts from further back than the parked-car reach");
  // #14976 R16: the reach itself. The floor above is 80 m short of it.
  assert.equal(A.hazardReach(0), 60, "60 m of look-ahead at rest");
  assert.equal(A.hazardReach(50), 185, "plus 2.5 s of road at speed");
  assert.equal(A.hazardReach(-50), 185, "reversing reads the same");
});

// #5979: a coasting/crawling finisher after the flag is still on track — AI must treat it as a
// slow/stopped hazard (retired and in-pit stay excluded; a finished car at racing speed is not).
test("#5979: a finished car still on track and slow/stopped counts as a hazard", () => {
  const vT = 72;
  const crawl = 9.07; // GRASS_V × 0.6 × PACE at the issue's repro pace
  assert.equal(A.slowHazard({ speed: crawl, finished: true }, vT), true, "coasting finisher");
  assert.equal(A.stoppedHazard({ speed: 0, finished: true }, vT), true, "stopped finisher");
  assert.equal(A.slowHazard({ speed: crawl, finished: true, retired: true }, vT), false, "retired wins");
  assert.equal(A.stoppedHazard({ speed: 0, finished: true, pitState: "box" }, vT), false, "box wins");
  assert.equal(A.slowHazard({ speed: crawl, finished: true, inPitLane: true }, vT), false, "pit lane wins");
  assert.equal(A.slowHazard({ speed: 40, finished: true }, vT), false, "finished at racing speed is not slow");
  assert.equal(A.stoppedHazard({ speed: 20, finished: true }, vT), false, "finished and moving past the stop floor");
});

test("#5539: a static hazard gets a full lane, and the heading stops at its clear line", () => {
  // The gap: a street's 2.2 m beside a moving neighbour is 0.2 m off a 2.0 m body that cannot give.
  const street = A.minLatGap(5, true);
  assert.ok(street < 2.3, "the street gap this widens: " + street);
  assert.equal(A.hazardClear(street), 2.8);
  assert.equal(A.hazardClear(A.minLatGap(8, false)), 2.8, "a permanent circuit already keeps it");
  assert.equal(A.hazardClear(3.1), 3.1, "never narrower than the caller's gap");
  // The heading: hazard on the LEFT at x -4.5, clear line at -1.75 (exact in binary), the aim clamped onto it.
  const hz = { x: -4.5 }, clear = 2.75, v = 60, yaw = 0.2;
  assert.equal(A.hazardHead(-0.13, 3, null, clear, -1.75, v, yaw), -0.13, "no hazard, no cap");
  assert.equal(A.hazardHead(-0.13, -1.75, hz, clear, -1.75, v, yaw), 0, "on the line: no heading toward the hazard");
  assert.equal(A.hazardHead(-0.13, -2.4, hz, clear, -1.75, v, yaw), 0, "inside the gap: none either");
  assert.equal(A.hazardHead(0.1, -2.4, hz, clear, -1.75, v, yaw), 0.1, "steering AWAY is never capped");
  const cap = A.hazardHead(-0.13, -1.25, hz, clear, -1.75, v, yaw);
  // Unwinding heading h at yaw Y takes v*h^2/(2Y) of road: the capped heading fits in the 0.5 m left.
  assert.ok(cap < 0 && cap > -0.13, "half a metre out the heading is cut: " + cap);
  assert.ok(v * cap * cap / (2 * yaw) <= 0.5, "and unwinds inside the room left");
  assert.equal(A.hazardHead(-0.02, 3, hz, clear, -1.75, v, yaw), -0.02, "far from the line a small heading passes");
  assert.equal(A.hazardHead(-0.13, -1.25, hz, clear, -6, v, yaw), -0.13, "an aim beyond the line (pit lane) is left alone");
  assert.equal(A.hazardHead(-0.13, -1.25, hz, clear, -1.75, 0.5, yaw), -0.13, "no cap at a crawl");
  // Mirrored for a hazard on the right.
  assert.equal(A.hazardHead(0.13, 1.25, { x: 4.5 }, clear, 1.75, v, yaw), -cap);
  assert.equal(A.hazardHead(-0.1, 2.4, { x: 4.5 }, clear, 1.75, v, yaw), -0.1);
});

test("row 5: stallSweep counts only a LOCAL, running car on the road while live, and retires it once at 60 s", () => {
  const mk = (o) => Object.assign({ local: true, speed: 0, retired: false, finished: false, inPit: false, inPitLane: false }, o);
  const cars = [mk({}), mk({ local: false }), mk({ pitState: "box" }), mk({ inPitLane: true }), mk({ finished: true }), mk({ retired: true })];
  const out = [];
  for (let i = 0; i < 61 * 60; i++) A.stallSweep(cars, 1 / 60, true, (c) => { out.push(cars.indexOf(c)); c.retired = true; });
  assert.deepEqual(out, [0], "only the parked local car on the road is retired, once");
  for (const c of cars.slice(1)) assert.ok(!(c.stallT > 0), "a remote, pitting, pit-lane, finished or retired car counts nothing");
  const live = mk({});
  for (let i = 0; i < 120 * 60; i++) A.stallSweep([live], 1 / 60, false, () => assert.fail("not live: never retired"));
  assert.equal(live.stallT, 0, "a non-live race (pause, red flag, grid, quali, time trial) counts nothing");
  const lane = mk({ stallT: 59 });
  A.stallSweep([lane], 1 / 60, true, () => {}); lane.inPitLane = true; A.stallSweep([lane], 1 / 60, true, () => {});
  assert.equal(lane.stallT, 0, "entering the pit lane resets the count");
  assert.doesNotThrow(() => A.stallSweep([mk({})], undefined, true, () => {}), "a missing dt is 0");
});

test("row 5: stallStep counts stationary live seconds and resets on motion or a non-live race", () => {
  let t = 0;
  for (let i = 0; i < 60 * 61; i++) t = A._t.stallStep(t, 0, 1 / 60, true);
  assert.ok(t >= A._t.STALL_RETIRE_S, "61 s parked under green crosses the 60 s retirement");
  assert.equal(A._t.STALL_RETIRE_S, 60);
  assert.equal(A._t.stallStep(t, 15, 1 / 60, true), 0, "moving resets it");
  assert.equal(A._t.stallStep(30, 0, 1 / 60, false), 0, "a red flag, the pits or a finished race resets it");
});

test("lateralScales / sbsLimits are bit-identical to the single-purpose functions (#4668)", () => {
  const A = load();
  const out = { yaw: 0, lat: 0 };
  for (const speed of [0, 3, 40, 71.9, 90, -20]) for (const load of [0, 0.5, 0.9]) for (const grip of [0, 0.4, 1.1])
    for (const aero of [0, 0.6, 1]) {
      A.lateralScales(speed, load, grip, 0.98, 72, aero, out);
      assert.ok(Object.is(out.yaw, A._t.yawScale(speed, load, grip, 0.98, 72)));
      assert.ok(Object.is(out.lat, A.lateralScale(speed, load, grip, 0.98, 72, aero)));
    }
  for (const dirty of [0.4, 0.83, 0.999]) for (const speed of [0, 40, 71.9]) for (const grip of [0, 0.4, 1.1]) {
    A.lateralScales(speed, 0.6, grip, 0.98, 72, 0.5, out, dirty);
    assert.ok(Object.is(out.yaw, A._t.yawScale(speed, 0.6, grip * dirty, 0.98, 72)), "the yaw budget keeps the whole-grip wake (#12433)");
    assert.ok(Object.is(out.lat, A.lateralScale(speed, 0.6, grip, 0.98, 72, 0.5, dirty)));
  }
  const lim = { commitT: 0, ease: 0 };
  for (const ctx of [null, { street: true }]) {
    assert.equal(A.sbsLimits(ctx, lim), lim, "writes the caller's out");
    assert.deepEqual(lim, { commitT: 2, ease: 0.97 });
  }
});

test("wantBoost: ERS deploy bias (#1566) moves only the 'rich' threshold, symmetric and AI-only", () => {
  const ctx = (ersBias, energy) => ({ traits: { craft: 0.75, awareness: 0.7, experience: 0.75, consistency: 0.75, ersBias }, energy, kAhead60: 0.001, otActive: false, towCar: false, chaser: false, speed: 60 });
  assert.equal(A.wantBoost(ctx(0, 0.52)), false, "neutral: 0.52 is not rich");
  assert.equal(A.wantBoost(ctx(1, 0.52)), true, "an eager deployer calls 0.52 rich");
  assert.equal(A.wantBoost(ctx(0, 0.58)), true, "neutral: 0.58 is rich");
  assert.equal(A.wantBoost(ctx(-1, 0.58)), false, "a hoarder keeps 0.58");
  assert.equal(A.wantBoost(ctx(0, 0.56)), A.wantBoost({ ...ctx(0, 0.56), traits: { ...ctx(0, 0.56).traits, ersBias: undefined } }), "absent = neutral");
  assert.equal(A.traits({}).ersBias, 0);
});

// #12433: the AI's dirty-air wake comes off its wings exactly as the player's does (PlayerForces.wakeAeroGrip). The AI's
// wake grip is lateralScale with the wake over lateralScale in clear air's mechanical part: neutral wing (aeroGrip 1),
// grip 1, pace 1, so lateralScale IS the player's aeroGrip term 1 + DOWNFORCE·q²·aeroDf, wake taken off the wings only.
test("AI and player wake grip are one formula: dirtyMul [0,1] x aeroDf [0.22,1], X-mode and Z-mode (#12433)", () => {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite, isNaN, JSON });
  seedLog(ctx);
  ctx.window = ctx;
  ctx.SetupTune = { BB_REF: 0.56, bbScales: () => ({ f: 1, r: 1 }), axleGrip: () => ({ f: 1, r: 1 }) };
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/physics/vehicle.js", "js/physics/player-forces.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  const PF = vm.runInContext("PlayerForces", ctx), DF = vm.runInContext("PhysicsConsts.DOWNFORCE", ctx);
  // Both copies: the game's (player-forces.js loaded first, AiDrive binds it) and the unit-VM fallback (A, loaded alone).
  const withPF = load({ PlayerForces: PF });
  const V = 72;
  let xMode = 0, zMode = 0;
  for (const AI of [withPF, A]) {
    for (let v = 0; v <= V * 1.1; v += V / 20) {
      const aeroZ = DF * Math.min(1, (v / V) ** 2);
      for (let mi = 0; mi <= 50; mi++) {
        const dirtyMul = mi / 50;
        for (let ai = 0; ai <= 39; ai++) {
          const aeroDf = 0.22 + (1 - 0.22) * ai / 39;   // 0.22 … exactly 1 (Z-mode)
          const player = PF.wakeAeroGrip(aeroZ, aeroDf, dirtyMul);
          const aiG = AI.lateralScale(v, 0.5, 1, 1, V, aeroDf, dirtyMul);
          const ais = AI.lateralScales(v, 0.5, 1, 1, V, aeroDf, {}, dirtyMul).lat;
          assert.ok(Math.abs(aiG - player) < 1e-12, `lateralScale ${aiG} vs player ${player} at v=${v} dirtyMul=${dirtyMul} aeroDf=${aeroDf}`);
          assert.ok(Object.is(ais, aiG), "lateralScales.lat is lateralScale");
          if (aeroDf < 1) xMode++; else zMode++;
        }
      }
    }
  }
  assert.ok(xMode > 1000 && zMode > 100, `both modes swept: X ${xMode}, Z ${zMode}`);
  // Fail-before: whole-grip (the old call, grip·dirtyMul) left an X-mode AI ~0.80 in a full CFD wake at the top speed.
  const cfd = vm.runInContext("PhysicsConsts.DirtyAir", ctx).mul(1, V, "cfd", DF, V);
  assert.ok(A.lateralScale(V, 0.5, cfd, 1, V, 0.22) < 1, "the old whole-grip form");
  assert.ok(A.lateralScale(V, 0.5, 1, 1, V, 0.22, cfd) >= 1, "the wake never takes mechanical grip");
});

// #5791 decision B: the wing's share of AI cornering grip is one number, owned by PhysicsConsts.
test("AI wing grip: AiDrive.aeroGrip spans PhysicsConsts.AI_WING_GRIP about the neutral wing", () => {
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(join(ROOT, "js/physics/consts.js"), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
  const K = ctx.window.PhysicsConsts.AI_WING_GRIP;
  assert.equal(A.aeroGrip(0.5), 1, "the neutral wing is the identity");
  assert.equal(A.aeroGrip(undefined), 1, "no wing on the car reads the neutral wing");
  assert.equal(A.aeroGrip(1), 1 + 0.5 * K, "wing 1 gains half the share: ai-drive.js's AERO_GRIP_K is consts.js's AI_WING_GRIP");
  assert.equal(A.aeroGrip(0), 1 - 0.5 * K, "wing 0 loses the other half");
  assert.equal(A.lateralScale(0, 1, 1, 1, 72, 1), A.aeroGrip(1), "lateralScale reads it");
  assert.equal(A.lateralScales(0, 0, 1, 1, 72, 1, {}).lat, A.aeroGrip(0), "lateralScales reads it");
});

// #15215: the same wing's price in top speed, one rule for the race and qualifying.
test("AI wing drag: AiDrive.wingDrag falls as the wing grows, neutral at 0.5", () => {
  assert.equal(A.wingDrag(0.5), 1, "the neutral wing is the identity");
  assert.equal(A.wingDrag(undefined), 1, "no wing on the car reads the neutral wing");
  assert.ok(A.wingDrag(1) < 1 && A.wingDrag(0) > 1, "wing costs top speed, a low-drag car gains it");
  assert.ok(Math.abs(A.wingDrag(0) - 1 - (1 - A.wingDrag(1))) < 1e-12, "even about neutral");
});

// #7125: bit-equality pins for vTopRef / pullReachM before any const consolidation drifts.
test("#7125 vTop ref and pullReachM match PhysicsConsts.VMAX", () => {
  const vmax = PhysicsConsts.VMAX;
  assert.equal(A._t.pullReachM(0), A._t.pullReachM(vmax));
  assert.equal(A._t.pullReachM(vmax), 34);
  assert.equal(A._t.pullReachM(vmax * 0.44), 16);
  assert.ok(A._t.pullReachM(vmax * 0.7) > 16 && A._t.pullReachM(vmax * 0.7) < 34);
});

test("#7125 in-pits answers match SportingRegs.inPit", () => {
  const ctx2 = vm.createContext({ console });
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), ctx2, { filename: absSrc("js/race/sporting-regs.js") });
  const regInPit = vm.runInContext("SportingRegs.inPit", ctx2);
  for (const c of [{}, { pitState: "none" }, { pitState: "box" }, { pitState: "entry" }])
    assert.equal(regInPit(c), !!(c.pitState && c.pitState !== "none"), JSON.stringify(c));
});

test("clean-room 40: hazardSide commits to the side the car is on, else the roomier side; hazardHead follows it", () => {
  assert.equal(A.hazardSide(-3, 0.5), -1, "already 3.5 m to its -x side: pass there");
  assert.equal(A.hazardSide(4, 0.5), 1, "already on its +x side: pass there");
  assert.equal(A.hazardSide(0.6, 2), -1, "level with a car right of centre: the -x side has more road");
  assert.equal(A.hazardSide(-1.5, -2), 1, "level with a car left of centre: the +x side");
  // The committed side overrides the hazard-position default: a car committed to +x is
  // never steered toward -x of a hazard sitting at x = +1 (the old default chose -x).
  const v = 40, yaw = 0.3, clear = 2.8, hz = { x: 1 };
  // Committed to +x, 4.5 m out, aiming just outside the gap (3.9 m) and turning hard toward it:
  // the heading is capped so the car stops at the gap's +x edge (3.8 m).
  const capped = A.hazardHead(-0.3, 4.5, hz, clear, 3.9, v, yaw, 1);
  assert.ok(capped > -0.3 && capped < 0, `committed +x: the turn toward the hazard is capped (${capped})`);
  assert.equal(A.hazardHead(-0.3, 4.5, hz, clear, 3.9, v, yaw), -0.3, "no side: the old hz.x > 0 rule reads it as a -x pass and caps nothing");
  assert.equal(A.hazardHead(-0.3, 4.5, hz, clear, 3.9, v, yaw, -1), -0.3, "side -1 is that old rule");
});

test("#14113: hazardSide leaves a side with no room for the gap when the other side has it", () => {
  const clear = 2.8, hw = 7;   // the aim is clamped at 6.5, so a side fits while side * hzX <= 3.7
  // Own side has no room: flip, mirrored.
  assert.equal(A.hazardSide(6.05, 5, clear, hw), -1, "outside a car at +5: the aim 7.8 is off the road, pass at 2.2");
  assert.equal(A.hazardSide(-6.05, -5, clear, hw), 1, "the mirror image");
  // The boundary: a gap that fits exactly is kept, one just short flips.
  assert.equal(A.hazardSide(5, 3.69, clear, hw), 1, "the +x gap just fits");
  assert.equal(A.hazardSide(5, 3.71, clear, hw), -1, "the +x gap is just short");
  // Neither side fits (a narrow road): today's side stands, committed or roomier.
  for (const [x, hzX] of [[2, 0.5], [-2, -0.5], [-2, 0.5], [2, -0.5], [0.4, 0.5], [-0.4, -0.5]])
    assert.equal(A.hazardSide(x, hzX, clear, 2.5), A.hazardSide(x, hzX), `neither fits: x ${x}, hazard ${hzX}`);
  // Both fit: nothing changes.
  for (const [x, hzX] of [[4, 0.5], [-3, 0.5], [0.6, 2], [-1.5, -2], [4.5, 3], [-4.5, -3]])
    assert.equal(A.hazardSide(x, hzX, clear, hw), A.hazardSide(x, hzX), `both fit: x ${x}, hazard ${hzX}`);
});

test("#14341: hazardSide keeps a tight side a car still fits when the gap is too short to cross in", () => {
  const clear = 2.8, hw = 8;   // the full gap fits while side * hzX <= 4.7, a squeezed car while <= 5.3
  for (const m of [1, -1]) {
    assert.equal(A.hazardSide(6.05 * m, 5 * m, clear, hw, 16, 12), m, "16 m at 12 m/s: no room to cross, squeeze by");
    assert.equal(A.hazardSide(6.05 * m, 5 * m, clear, hw, 24, 12), -m, "24 m at 12 m/s: cross");
    assert.equal(A.hazardSide(6.05 * m, 5 * m, clear, hw, 35, 55), m, "35 m at 55 m/s is still too short");
    assert.equal(A.hazardSide(6.05 * m, 5 * m, clear, hw, 45, 55), -m, "45 m at 55 m/s: cross");
    assert.equal(A.hazardSide(6.05 * m, 5 * m, clear, 7, 16, 12), -m, "no car fits the tight side: cross even from close");
  }
});

test("#14341: hazardStep makes a stopped or reversing car a hazard at once; the grid waits 1.5 s", () => {
  const vT = 60, step = (t, speed, o, live = true) => A.hazardStep(t, { speed, ...o }, vT, 0.5, live);
  assert.equal(step(undefined, 10), 0, "a slow car that never stopped (a hairpin) is not one");
  assert.equal(step(0, 3), 0.5, "under 6 % of the top speed: at once");
  assert.equal(step(0.5, 0), 1, "standing still, it counts");
  assert.equal(step(0.5, -5), 0.5, "reversing at 5 m/s: held, not counted");
  assert.equal(step(0, -5), 0.5, "reversing, and never seen standing: still one");
  assert.equal(step(4, 5), 0, "driving off forwards: released");
  assert.equal(step(4, 0, { retired: true }), 0, "a retired car is parkedAhead's");
  assert.equal(step(4, 0, { pitState: "box" }), 0, "the box is not the road");
  assert.equal(step(4, 0, {}, false), 0, "no live race");
  const fresh = { stillT: 0.5 }, stood = { stillT: 1.5 };
  assert.equal(A.hazardFor(fresh, false), fresh, "running: heeded at once");
  assert.equal(A.hazardFor(fresh, true), null, "launching: the grid is full of stopped cars");
  assert.equal(A.hazardFor(stood, true), stood, "launching: a car that stalled on the grid");
  assert.equal(A.hazardFor(null, false), null);
});

// ── #10300: AI racecraft around lappers and local yellows, in the game VM ──
// A2: a LAPPED AI with awareness 0 saw only 0.6 s back while letPassCase yields at 1.2 s,
// so a lapper 1.05-1.2 s back was never seen (game.js now asks AiDrive.lapperBehind).
// A5: the AI stint push, Overtake fire and attack gates read only `level < VSC`, so a
// local yellow (level 1) stopped no pass (game.js aiYellowHold).
let g = null;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

async function vmSetup() {
  const A = g.apex;
  await g.race("monza");
  A.jump(0.1, 40, 0);
  A.headless(true);
  A.reset(0.3, 0, 0);
  return A;
}

// ── A2: a lapper 1.1 s back ────────────────────────────────────────────────
test("a lapped AI with awareness 0 sees a lapper 1.1 s back and starts to let it by", async () => {
  const A = await vmSetup();
  const sp = 60;
  A.rivals([{ dProg: -400, dx: 0, speed: sp }, { dProg: -400 - 1.1 * sp, dx: 0, speed: sp }]);   // matched speed: the gap HOLDS at 1.1 s
  const [L, C] = g.G.cars.filter((c) => !c.isPlayer);
  C.prog += g.G.track.total;   // a lap ahead in progress: the blue-flag case
  L.awareness = 0;             // the dullest mirrors: 0.6 s
  L.letPassT = 0;
  let maxT = 0;
  for (let i = 0; i < 30; i++) {
    A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
    maxT = Math.max(maxT, L.letPassT || 0);
    L.speed = sp; C.speed = sp;
  }
  A.headless(false);
  const gapS = (L.prog - (C.prog - g.G.track.total)) / sp;
  assert.ok(gapS > 1.05 && gapS < 1.2, `gap ${gapS.toFixed(3)} s: the lapper left the 1.05-1.2 s band the bug lives in`);
  assert.ok(maxT > 0, "letPassT never rose: the lapped car's mirrors missed the lapper");
});

// ── A5: no pass under a local yellow in the car's sector ──────────────────
function vmSectorOf(s) {
  const T = g.G.track, f = (((s % T.total) + T.total) % T.total) / T.total, sec = T.def && T.def.sectors;
  if (sec && sec.length === 2) return f < sec[0] ? 0 : f < sec[1] ? 1 : 2;
  return f < 1 / 3 ? 0 : f < 2 / 3 ? 1 : 2;
}

// yellow: "own" = a local yellow following the passer's sector, "other" = a different sector, null = green.
async function passRun(yellow) {
  const A = await vmSetup();
  A.caution(true);
  A.rivals([{ dProg: -400, dx: 0, speed: 60 }, { dProg: -380, dx: 0, speed: 50 }]);   // S 20 m behind a slower B
  const [S] = g.G.cars.filter((c) => !c.isPlayer);
  let latched = 0, attack = 0, ot = 0, maxPassT = 0;
  for (let i = 0; i < 240; i++) {
    const own = vmSectorOf(S.s);
    if (yellow) g.G.applyCaution({ level: 1, sector: yellow === "own" ? own : (own + 1) % 3 });
    A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
    if (S.passOf) latched++;
    if (S.atkOn) attack++;
    if (S.otT > 0) ot++;
    maxPassT = Math.max(maxPassT, S.passT || 0);
  }
  A.headless(false);
  return { latched, attack, ot, maxPassT };
}

test("a local yellow in the AI's sector: no pass latch, no attack, no Overtake", async () => {
  const r = await passRun("own");
  assert.equal(r.latched, 0, `a pass latched for ${r.latched} frames under the yellow`);
  assert.equal(r.maxPassT, 0, "passT rose: a pass attempt started under the yellow");
  assert.equal(r.attack, 0, `atkOn for ${r.attack} frames under the yellow`);
  assert.equal(r.ot, 0, "Overtake fired under the yellow");
});

test("control: the same setup passes with the flag cleared, and with the yellow in another sector", async () => {
  const green = await passRun(null);
  assert.ok(green.latched > 0 && green.maxPassT > 0, "no pass on green: the scenario does not exercise the pass gate");
  const other = await passRun("other");
  assert.ok(other.latched > 0, "a yellow in ANOTHER sector stopped the pass: the gate is not per sector");
});

// #13059 A3/A2: a traits bag missing a field (or no bag) reads the mid-grid default, never NaN.
test("trait reads default per field: {} traits equal null traits, all finite (#13059 A3/A2)", () => {
  const T = A._t;
  for (const [name, f] of [["queuePatience", T.queuePatience], ["defendWindowT", T.defendWindowT],
    ["mirrorReach", (t) => A.mirrorReach(t, 60, 72)], ["contactGive", (t) => A.contactGive(true, t)],
    ["contactGive street", (t) => A.contactGive(true, t, true)]]) {
    const a = f({}), b = f(null);
    assert.ok(Number.isFinite(a) && Number.isFinite(b), `${name}: ${a} / ${b} not finite`);
    assert.equal(a, b, `${name}: {} traits ${a} != null traits ${b}`);
  }
  const mid = { craft: 0.75, awareness: 0.75 };
  assert.equal(A.contactGive(true, null), A.contactGive(true, mid), "null traits give the mid-grid contactGive");
  assert.equal(T.queuePress({ queueT: 3, traits: {} }), T.queuePress({ queueT: 3, traits: null }));
  // defendPull's craft and otPull's pull-reach craft (A2 :1447, :793): {} reads the same as the explicit default.
  const cover = { speed: 50, chaser: true, chaserGap: 6, chaserSpeed: 54, kA: 0.01, roomL: 3.0, roomR: 1.0, street: false };
  const dEmpty = A.defendPull({ ...cover, traits: {} }), dMid = A.defendPull({ ...cover, traits: mid });
  assert.ok(Number.isFinite(dEmpty) && dEmpty !== 0, `defendPull {} traits: ${dEmpty}`);
  assert.equal(dEmpty, dMid, "defendPull: {} traits read the default craft");
  const ot = { street: false, blockerSpeed: 40, blockerGap: 8, roomL: 4, roomR: 4, kAhead: 0, lane: 0,
    team: null, seat: null, stats: null, other: null, speed: 46, freeSpeed: 0 };
  const oEmpty = A.otPull({ ...ot, traits: {} }), oMid = A.otPull({ ...ot, traits: mid });
  assert.ok(Number.isFinite(oEmpty) && oEmpty !== 0, `otPull {} traits: ${oEmpty}`);
  assert.equal(oEmpty, oMid, "otPull: {} traits read the default craft");
});

// #13059 A1: paceEdgeN lost its dead `floor` arm of `hi`; the soft and hard edges are bit-identical to the old formula.
test("pace edges match the pre-#13059 paceEdgeN on a grid (dead floor arm removed)", () => {
  const T = A._t, PASS_EDGE = T.PASS_EDGE, PASS_EDGE_FULL = 0.012;
  const old = (fv, sv, vTop, full, floor) => {
    const edge = ((fv || 0) - (sv || 0)) / (vTop > 0 ? vTop : 72);
    const lo = floor != null ? floor : PASS_EDGE;
    if (edge < lo) return 0;
    const hi = full > lo ? full : (floor != null ? lo + (PASS_EDGE_FULL - PASS_EDGE) : PASS_EDGE_FULL);
    const span = hi - lo;
    return span > 0 ? Math.min(1, Math.max(0, (edge - lo) / span)) : 1;
  };
  for (let d = 0; d <= 1.2; d += 0.05) {
    const fv = 70 + d, sv = 70;
    assert.equal(T.softPairEdgeN(fv, sv, 0, 0, 72), old(fv, sv, 72, 0.007, T.PULL_EDGE), `soft d=${d}`);
    const c = T.coverConcede({ chaserVmax: fv, ourVmax: sv, vTop: 72, traits: null });
    assert.ok(Math.abs(c - old(fv, sv, 72, 0.008) * 0.8875 * 0.8875) < 1e-12, `concede d=${d}`);
    const h = A.hungerOf(false, null, 72, 6, sv, fv, 0, 0);
    const e = old(fv, sv, 72);
    assert.equal(h, e ? 1 + e * 0.5 * 1.15 * (0.75 + (1.15 - 0.75) * 0.75) : 1, `hunger d=${d}`);
  }
});


// ---- #13592 RivalHeat: the contract rival's heat and its bounded AI modifier (js/career/rival-heat.js) ----
// Heat updates (finish order, contact, a new rival, winter), the modifier's bounds, that it reaches ONE AI
// car and only against the player, and determinism. Block-scoped: its own VM loader with a Career stub.
{

  function load(career, inCareer = true) {
    const ctx = vm.createContext({ Math, console, Object, Array, Number, String, isFinite, JSON, Set });
    seedLog(ctx);
    ctx.window = ctx;
    ctx.Career = { inCareer: () => inCareer, data: () => career };
    for (const f of ["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js",
      "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/race/sporting-regs.js",
      "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/career/rival-heat.js"]) loadJs(ctx, f);
    return { RH: vm.runInContext("RivalHeat", ctx), A: vm.runInContext("AiDrive", ctx) };
  }

  const careerWith = (heat, rival = "ferrari:1") => ({
    rivalHeat: heat, mateRel: 0, rivalHeatId: rival,
    deal: { goal: { type: "beatRival", value: rival } },
  });
  const ferrari = { id: "ferrari" };
  const mclaren = { id: "mclaren" };
  const player = { human: true, team: { id: "haas" }, seat: 0 };
  const aiCar = { human: false, team: mclaren, seat: 0 };

  test("settle: rival ahead heats, you ahead cools, contact heats, clamped to ±50", () => {
    const { RH } = load(null);
    const c = careerWith(0);
    assert.equal(RH.settle(c, { pos: 5, rivalPos: 3, contact: false }), RH.AHEAD);
    assert.equal(RH.settle(c, { pos: 2, rivalPos: 3, contact: false }), RH.BEHIND);
    assert.equal(RH.settle(c, { pos: 0, rivalPos: 3, contact: true }), RH.CONTACT, "DNF: no order term, contact still counts");
    assert.equal(c.rivalHeat, RH.AHEAD + RH.BEHIND + RH.CONTACT);
    for (let i = 0; i < 20; i++) RH.settle(c, { pos: 9, rivalPos: 1, contact: true });
    assert.equal(c.rivalHeat, RH.MAX);
    const cold = careerWith(-49);
    RH.settle(cold, { pos: 1, rivalPos: 2 });
    assert.equal(cold.rivalHeat, RH.MIN);
  });

  test("settle: a new contract rival starts at BRIEF; no beatRival goal is a no-op", () => {
    const { RH } = load(null);
    const c = careerWith(0, "redbull:0");
    c.rivalHeatId = "ferrari:1";
    RH.settle(c, { pos: 0, rivalPos: 0 });
    assert.equal(c.rivalHeatId, "redbull:0");
    assert.equal(c.rivalHeat, RH.BRIEF);
    const none = { rivalHeat: 7, deal: { goal: { type: "points", value: 10 } } };
    assert.equal(RH.settle(none, { pos: 9, rivalPos: 1, contact: true }), 0);
    assert.equal(none.rivalHeat, 7);
  });

  test("settle: a swapped rival drops the old grudge; the first rival keeps pre-race media heat (#15361)", () => {
    const { RH } = load(null);
    const c = careerWith(48);
    RH.rollover(c);
    c.deal.goal.value = "redbull:0";
    RH.settle(c, { pos: 1, rivalPos: 2 });
    assert.equal(c.rivalHeat, RH.BRIEF + RH.BEHIND);
    const first = careerWith(20, null);
    first.deal.goal.value = "ferrari:1";
    RH.settle(first, { pos: 0, rivalPos: 0 });
    assert.equal(first.rivalHeat, 20);
    assert.equal(first.rivalHeatId, "ferrari:1");
  });

  test("factsFrom finds the rival car by team:seat and reads session contacts", () => {
    const { RH } = load(null);
    const c = careerWith(0);
    const rival = { team: ferrari, seat: 1 };
    const order = [aiCar, rival, player];
    assert.deepEqual({ ...RH.factsFrom(c, order, player, new Set(["ferrari:1"])) }, { pos: 3, rivalPos: 2, contact: true });
    assert.deepEqual({ ...RH.factsFrom(c, [player, aiCar], player, new Set()) }, { pos: 1, rivalPos: 0, contact: false });
    const out = { ...player, retired: true };
    assert.deepEqual({ ...RH.factsFrom(c, [rival, out], out, new Set()) }, { pos: 0, rivalPos: 1, contact: false },
      "your DNF is no finishing position: the order term is skipped");
    assert.deepEqual({ ...RH.factsFrom(c, [player, { ...rival, dsq: true }], player, new Set()) }, { pos: 1, rivalPos: 0, contact: false },
      "a DSQ rival is no finishing position either");
  });

  test("rollover halves the heat toward zero", () => {
    const { RH } = load(null);
    const c = careerWith(31);
    RH.rollover(c);
    assert.equal(c.rivalHeat, 15);
    const n = careerWith(-31);
    RH.rollover(n);
    assert.equal(n.rivalHeat, -15);
  });

  test("mul: bounded, the rival seat only, neutral outside a career or with cool heat", () => {
    const c = careerWith(50);
    const { RH } = load(c);
    assert.equal(RH.mul(ferrari, 1, "defend"), 1 + RH.DEFEND_MAX);
    assert.equal(RH.mul(ferrari, 1, "attack"), 1 - RH.ATTACK_MAX);
    assert.ok(RH.DEFEND_MAX <= 0.25 && RH.ATTACK_MAX <= 0.2, "inside the personality axes' own spread");
    assert.equal(RH.mul(ferrari, 0, "defend"), 1, "team-mate seat untouched");
    assert.equal(RH.mul(mclaren, 1, "defend"), 1, "other team untouched");
    c.rivalHeatId = "redbull:0";
    assert.equal(RH.mul(ferrari, 1, "defend"), 1 + RH.DEFEND_MAX * RH.BRIEF / RH.MAX, "a newly signed rival races at BRIEF, not the old grudge");
    c.rivalHeatId = "ferrari:1";
    c.rivalHeat = 25;
    assert.equal(RH.mul(ferrari, 1, "defend"), 1 + RH.DEFEND_MAX / 2);
    c.rivalHeat = -40;
    assert.equal(RH.mul(ferrari, 1, "defend"), 1, "negative heat never softens the rival below neutral");
    for (let h = -50; h <= 50; h += 5) {
      c.rivalHeat = h;
      const d = RH.mul(ferrari, 1, "defend"), a = RH.mul(ferrari, 1, "attack");
      assert.ok(d >= 1 && d <= 1 + RH.DEFEND_MAX && a <= 1 && a >= 1 - RH.ATTACK_MAX, `bounds at heat ${h}`);
    }
    assert.equal(load(careerWith(50), false).RH.mul(ferrari, 1, "defend"), 1, "not in a career: neutral");
  });

  const traits = { craft: 0.7, awareness: 0.7, experience: 0.7, skill: 0.7, consistency: 0.7, aggression: 0, optimism: 0, composure: 0, ersBias: 0 };
  const cover = (other) => ({ traits, speed: 50, chaser: true, chaserGap: 6, chaserSpeed: 54, kA: 0.01, roomL: 3, roomR: 3,
    street: false, team: ferrari, seat: 1, other });

  test("AiDrive.defendPull: the hot rival covers the PLAYER harder, never another AI car", () => {
    const { A: hot } = load(careerWith(50));
    const { A: cold } = load(careerWith(0));
    const base = cold.defendPull(cover(player));
    assert.ok(base !== 0, "precondition: the cover fires");
    const vsPlayer = hot.defendPull(cover(player));
    assert.ok(Math.abs(vsPlayer) > Math.abs(base), `rival defends harder: ${vsPlayer} vs ${base}`);
    assert.ok(Math.abs(vsPlayer) <= Math.abs(base) * 1.25 + 1e-9, "bounded at ×1.25");
    assert.equal(hot.defendPull(cover(aiCar)), cold.defendPull(cover(aiCar)), "an AI chaser sees no heat");
    assert.equal(hot.defendPull({ ...cover(player), team: mclaren }), base, "only the rival car");
  });

  test("AiDrive.otWant: the hot rival commits on a smaller edge against the player only", () => {
    const ctx = (other) => ({ traits, street: false, vTop: 100, speed: 56.2, blockerSpeed: 50, blockerGap: 20,
      freeSpeed: 0, queueT: 0, roomL: 3, roomR: 3, team: ferrari, seat: 1, other });
    const { A: hot } = load(careerWith(50));
    const { A: cold } = load(careerWith(0));
    assert.equal(cold.otWant(ctx(player)), false, "precondition: a 6.2 m/s edge is short of the neutral margin");
    assert.equal(hot.otWant(ctx(player)), true, "the hot rival goes for it");
    assert.equal(hot.otWant(ctx(aiCar)), false, "not against an AI car");
  });

  test("determinism: the same save gives the same modifier every call (no draw)", () => {
    const c = careerWith(37);
    const { A } = load(c);
    const a = A.defendPull(cover(player));
    for (let i = 0; i < 5; i++) assert.equal(A.defendPull(cover(player)), a);
    const s1 = careerWith(0), s2 = careerWith(0);
    const { RH } = load(null);
    for (const f of [{ pos: 4, rivalPos: 2 }, { pos: 1, rivalPos: 6, contact: true }, { pos: 3, rivalPos: 5 }]) {
      RH.settle(s1, f); RH.settle(s2, f);
    }
    assert.equal(s1.rivalHeat, s2.rivalHeat);
  });
}
