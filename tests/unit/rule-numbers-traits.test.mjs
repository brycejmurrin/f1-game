/**
 * #7930 member 7 (#7506 phases 11, 12): one home for the shared rule numbers and one ratings → traits mapping.
 *
 * 1. SportingRegs.compoundRuleMet is the ONE B6.3.6 predicate: the planner's filter (AiStrategy.stintPlan) and the
 *    verdict at the flag (compoundShort) both call it, with the outputs each had before (old copies inlined below).
 * 2. The forecast.js / weather-arc.js tread fallbacks (a VM with no tyre model) equal TyreModel's exported
 *    WET_ROAD / RAIN.
 * 3. DriverRatings.toTraits is the one car → traits mapping: AiDrive.traits and AiStrategy.strategyTemper read it,
 *    identical to the pre-#7930 literals for the whole roster.
 * 4. Every row of docs/PHYSICS.md §Deliberate AI / player differences names a symbol declared in its file.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function load(files, globals) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Set, Map });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of files) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const out = { setRegs: (r) => { ctx.SportingRegs = r; } };
  for (const g of globals) out[g] = vm.runInContext(`typeof ${g} === "undefined" ? undefined : ${g}`, ctx, { filename: "vm-page:evaluate" });
  return out;
}

const AI = load(["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js",
  "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js",
  "js/race/sporting-regs.js"], ["DriverRatings", "TyreModel", "AiStrategy", "AiDrive", "SportingRegs"]);

// ── 1. compoundRuleMet ─────────────────────────────────────────────────────
// The verdict before #7930 m7 (sporting-regs.js compoundsRun / compoundShort), verbatim.
function oldShort(log) {
  const seen = new Set();
  let wet = false;
  for (const e of Array.isArray(log) ? log : []) {
    const code = e && e.code;
    if (["S", "M", "H"].indexOf(code) >= 0) seen.add(code);
    else if (["I", "W"].indexOf(code) >= 0) wet = true;
  }
  return !wet && seen.size < 2;
}
function* seqs(alpha, maxLen) {
  for (let n = 0; n <= maxLen; n++) {
    const idx = new Array(n).fill(0);
    for (;;) {
      yield idx.map((i) => alpha[i]);
      let k = n - 1;
      while (k >= 0 && ++idx[k] === alpha.length) idx[k--] = 0;
      if (k < 0) break;
    }
  }
}

test("compoundRuleMet: the verdict (compoundShort) is unchanged on every stint log up to five sets", () => {
  const { SportingRegs: R } = AI;
  let n = 0;
  for (const codes of seqs(["S", "M", "H", "I", "W", "X"], 5)) {
    const log = codes.map((code) => ({ code }));
    assert.equal(R.compoundShort(log), oldShort(log), codes.join(""));
    assert.equal(R.compoundRuleMet(log), !oldShort(log), codes.join(""));
    n++;
  }
  assert.ok(n > 9000);
  assert.equal(R.compoundShort(null), true);
  assert.equal(R.compoundShort([null, {}]), true);
});

test("compoundRuleMet: the planner's filter (dry classes) is the pre-#7930 Set rule, and a class names the same spec as its code", () => {
  const { SportingRegs: R } = AI;
  for (const s of seqs(["soft", "medium", "hard"], 5)) assert.equal(R.compoundRuleMet(s), new Set(s).size >= 2, s.join(","));
  assert.equal(R.compoundRuleMet(["soft", "S"]), false, "soft IS S");
  assert.equal(R.compoundRuleMet(["hard", "M"]), true);
  assert.equal(R.compoundRuleMet(["inter"]), true, "a wet-weather set lifts the obligation");
  assert.equal(R.compoundRuleMet(["toString", "constructor"]), false, "no prototype keys");
});

test("compoundRuleMet: AiStrategy.stintPlan reads it — every two-compound plan meets the verdict's rule", () => {
  const { AiStrategy: A, SportingRegs: R } = AI;
  const LIFE = { soft: 8, medium: 13, hard: 19 }, life = (cls) => LIFE[cls] || 13;
  for (const laps of [8, 15, 25, 40]) for (let i = 0; i < 10; i++) {
    const p = A.stintPlan({ laps, lifeLaps: life, pitLossLaps: 0.2, roll: (i + 0.5) / 10, twoCompound: true });
    assert.ok(p && R.compoundRuleMet(p.seq), `laps ${laps} roll ${i}: ${p && p.seq}`);
  }
  // The planner asks THE predicate: a stub SportingRegs that never meets the rule makes every
  // two-compound search fall back to the unconstrained plan, and the stub saw the sequences.
  const seen = [];
  const stub = load(["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js",
    "js/physics/tyre-model.js", "js/physics/ai-strategy.js"], ["AiStrategy"]);
  stub.setRegs({ compoundRuleMet: (used) => { seen.push(used.slice()); return false; } });
  const p = stub.AiStrategy.stintPlan({ laps: 25, lifeLaps: life, pitLossLaps: 0.2, roll: 0.5, twoCompound: true, used: ["medium"] });
  assert.ok(p, "a plan still comes back");
  assert.ok(seen.length > 0 && seen.every((u) => u[0] === "medium"), "the planner passed `used` then the sequence to compoundRuleMet");
});

// ── 2. tread fallbacks ─────────────────────────────────────────────────────
test("forecast.js and weather-arc.js tread fallbacks equal TyreModel.treadFor (WET_ROAD / RAIN) on both sides of each line", () => {
  const { TyreModel: T } = AI;
  assert.equal(typeof T._t.WET_ROAD, "number");
  assert.equal(typeof T.RAIN, "number");
  const noTm = load(["js/core/mat4.js", "js/race/forecast.js", "js/race/weather-arc.js"], ["Forecast", "WeatherArc", "TyreModel"]);
  assert.equal(noTm.TyreModel, undefined, "the fallback VM has no tyre model");
  const ws = [0, T._t.WET_ROAD - 1e-9, T._t.WET_ROAD, (T._t.WET_ROAD + T.RAIN) / 2, T.RAIN - 1e-9, T.RAIN, 1];
  for (const [name, mod] of [["Forecast", noTm.Forecast], ["WeatherArc", noTm.WeatherArc]]) {
    assert.equal(typeof mod.treadFallback, "function", `${name}.treadFallback exported`);
    for (const w of ws) assert.equal(mod.treadFallback(w), T.treadFor(null, w), `${name} at wetness ${w}`);
  }
});

// ── 3. toTraits ────────────────────────────────────────────────────────────
// AiDrive.traits before #7930 m7, verbatim (the AiStrategy unbound fallback was the same defaults).
function oldTraits(c) {
  return {
    craft: c.craft != null ? c.craft : 0.75, awareness: c.awareness != null ? c.awareness : 0.75,
    experience: c.experience != null ? c.experience : 0.75, skill: c.skill != null ? c.skill : 0.97,
    consistency: c.consistency != null ? c.consistency : 0.75, aggression: c.aggression != null ? c.aggression : 0,
    optimism: c.optimism != null ? c.optimism : 0, composure: c.composure != null ? c.composure : 0,
    ersBias: c.ersBias != null ? c.ersBias : 0,
  };
}
// game.js driverSkill's car fields (the roll fixed at 0.5).
function carFor(DR, code, tier) {
  const r = DR.get(code, tier);
  return {
    skill: DR.skill(r, 0.5),
    craft: (r.craft || 75) / 100, awareness: (r.awareness || 75) / 100,
    experience: (r.experience || 75) / 100, consistency: (r.consistency || 75) / 100,
    aggression: DR.style01(r.aggression), optimism: DR.style01(r.optimism), composure: DR.style01(r.composure),
    tyreCare: DR.style01(r.tyreCare), ersBias: DR.style01(r.ersBias),
  };
}

test("toTraits: AiDrive.traits and strategyTemper read one mapping, identical for the whole roster", () => {
  const { DriverRatings: DR, AiDrive: D, AiStrategy: A } = AI;
  const codes = [...Object.keys(DR.BASE), ...Object.keys(DR.HIRES)];
  assert.ok(codes.length >= 20);
  const cars = codes.map((code) => carFor(DR, code, 2));
  cars.push({}, { craft: 0, aggression: -1 }, { skill: null, ersBias: 1 });
  for (const c of cars) {
    const want = oldTraits(c);
    assert.deepEqual({ ...DR.toTraits(c) }, want);
    assert.deepEqual({ ...D.traits(c) }, want);
    const t = A.strategyTemper(c);
    assert.deepEqual({ ...t }, { react: 0.6 * want.experience + 0.4 * want.awareness, attack: want.craft, gamble: 1 - want.experience });
  }
  assert.deepEqual({ ...DR.toTraits(null) }, { ...DR.TRAIT_DEFAULTS });
  assert.ok(Object.isFrozen(DR.TRAIT_DEFAULTS));
});

test("toTraits reads each configured axis once and resets every scratch field on reuse", () => {
  const { DriverRatings: DR } = AI;
  const keys = Object.keys(DR.TRAIT_DEFAULTS), reads = {}, out = {}, car = {};
  for (const [i, key] of keys.entries()) {
    Object.defineProperty(car, key, { get() { reads[key] = (reads[key] || 0) + 1; return i; } });
  }
  assert.equal(DR.toTraits(car, out), out);
  assert.deepEqual(Object.keys(out), keys);
  for (const [i, key] of keys.entries()) {
    assert.equal(reads[key], 1, key);
    assert.equal(out[key], i, key);
  }
  DR.toTraits({}, out);
  assert.deepEqual(out, { ...DR.TRAIT_DEFAULTS });
});

test("toTraits: AiDrive.traits keeps its reused scratch (no allocation per call)", () => {
  const { AiDrive: D } = AI;
  const a = D.traits({ craft: 0.5 }), b = D.traits({ craft: 0.9 });
  assert.equal(a, b);
  assert.equal(b.craft, 0.9);
});

test("toTraits: the unbound AiStrategy fallback reads the same mapping", () => {
  const solo = load(["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js",
    "js/physics/tyre-model.js", "js/physics/ai-strategy.js"], ["AiStrategy"]);
  const c = { experience: 0.4, awareness: 0.9, craft: 0.6 };
  assert.deepEqual({ ...solo.AiStrategy.strategyTemper(c) }, { react: 0.6 * 0.4 + 0.4 * 0.9, attack: 0.6, gamble: 1 - 0.4 });
  assert.deepEqual({ ...solo.AiStrategy.strategyTemper({}) }, { react: 0.75, attack: 0.75, gamble: 0.25 });
});

// ── 4. the differences table ───────────────────────────────────────────────
test("docs/PHYSICS.md §Deliberate AI / player differences: every row's home exports its symbol", () => {
  const md = readFileSync(join(ROOT, "docs/PHYSICS.md"), "utf8");
  const at = md.indexOf("### Deliberate AI / player differences");
  assert.ok(at >= 0, "section present");
  const body = md.slice(at, md.indexOf("\n### ", at + 10));
  const rows = body.split("\n").filter((l) => /^\| /.test(l) && !/^\| Difference/.test(l));
  assert.ok(rows.length >= 8, `rows: ${rows.length}`);
  const homes = rows.map((row) => /`([\w./-]+\.js)` `([A-Z]\w*)\.([A-Za-z_$][\w$]*)`/.exec(row));
  for (let i = 0; i < rows.length; i++) assert.ok(homes[i], `row names \`file\` \`Module.member\`: ${rows[i]}`);
  // Load every named file (after the base the AI modules need) and resolve each symbol on its module.
  const base = ["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js",
    "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js"];
  const files = [...new Set([...base, ...homes.map((m) => m[1])])];
  for (const f of files) assert.ok(existsSync(join(ROOT, f)), `${f} exists`);
  const mods = load(files, [...new Set(homes.map((m) => m[2]))]);
  for (const [, file, mod, sym] of homes) {
    assert.ok(mods[mod], `${file} defines ${mod}`);
    assert.notEqual(mods[mod][sym], undefined, `${mod}.${sym} is exported`);
  }
});
