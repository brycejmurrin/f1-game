/* drill-grip.test.mjs — LEARN's friction-circle drill (js/learn-drills/grip.js, #7040 / #6559 step 4): the pure dot,
 * the medal rule and the registry's variant plumbing. The VM runs (deterministic score and medal, the tiers' refs):
 * tests/unit/drill-grip-vm.test.mjs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const abs = (rel) => fileURLToPath(new URL("../../" + rel, import.meta.url));
const src = (rel) => readFileSync(abs(rel), "utf8");
function load() {
  const ctx = vm.createContext({ console, Math, Object, Array, Number, String, Map, Set, Error, Float32Array });
  for (const rel of ["js/learn-drills/registry.js", "js/learn-drills/grip.js"]) vm.runInContext(src(rel), ctx, { filename: abs(rel) });
  return ctx;
}

test("the dot: y is the brake's share, x the lateral use of what it left; the rim is radius 1", () => {
  const GripDrill = vm.runInContext("GripDrill", load());
  assert.deepEqual({ ...GripDrill.circle({ axFrac: 1, frontUtil: 1, rearUtil: 0 }) }, { x: 0, y: 1, r: 1 });
  const half = GripDrill.circle({ axFrac: 0.6, frontUtil: 0.2, rearUtil: 1 });
  assert.ok(Math.abs(half.x - 0.8) < 1e-9 && Math.abs(half.r - 1) < 1e-9, "full lateral use of the left budget is on the rim");
  const mid = GripDrill.circle({ axFrac: 0, frontUtil: 0.5, rearUtil: 0.4 });
  assert.equal(mid.r, 0.5);
  assert.equal(GripDrill.circle({ axFrac: 2, frontUtil: 3 }).r, 1, "capped at 1");
});

test("medals: bronze is a clean run, then the silver and gold rim-use tiers, gold within 0.15 s of the best TRAIL gate", () => {
  const GripDrill = vm.runInContext("GripDrill", load());
  const { silver, gold } = GripDrill.MEDALS;
  assert.ok(silver < gold);
  const run = (value, variant, gateS, clean = true) => ({ value, variant, gateS, clean });
  assert.equal(GripDrill.medals(run(95, "trail", 8, false), []), null);
  assert.equal(GripDrill.medals(run(silver - 1, "vline", 8), []), "bronze");
  assert.equal(GripDrill.medals(run(silver, "vline", 8), []), "silver");
  assert.equal(GripDrill.medals(run(gold + 1, "vline", 8), []), "silver", "no TRAIL run yet: no gate to be within");
  assert.equal(GripDrill.medals(run(gold, "trail", 8), []), "gold");
  assert.equal(GripDrill.medals(run(gold + 1, "trail", 8.2), [run(gold - 2, "trail", 8)]), "silver", "0.2 s off the best TRAIL gate");
  assert.equal(GripDrill.medals(run(gold + 1, "free", 8.1), [run(gold - 2, "trail", 8)]), "gold");
});

test("the drill registers on the braking lesson with three variants and the grip goal", () => {
  const ctx = load();
  const d = vm.runInContext("DrillRegistry.get('grip')", ctx);
  assert.equal(d.lesson, "braking");
  assert.equal(d.goal, "grip");
  assert.deepEqual(Array.from(d.variants, v => v.id), ["vline", "trail", "free"]);
  assert.equal(d.setup.session, "tt", "solo: a Time Trial grid is the player alone");
  assert.equal(vm.runInContext("GripDrill.define() === DrillRegistry.get('grip')", ctx), true, "define is idempotent");
});

/** DOM stub for GripDrill.guide: logs each 3×3 tail dot (paint's fillRect). */
function gripGuideWorld() {
  const tailDots = [];
  const el = (tag) => ({
    tag, hidden: false, children: [], dataset: {}, width: tag === "canvas" ? 148 : 0, height: 148, textContent: "",
    setAttribute() {}, getAttribute: () => null, append(...c) { this.children.push(...c); }, remove() {},
    addEventListener() {}, id: "",
    getContext() {
      return {
        clearRect() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {},
        strokeStyle: "", lineWidth: 0, fillStyle: "",
        fillRect(x, y, w, h) { if (w === 3 && h === 3) tailDots.push({ x, y }); },
      };
    },
  });
  const task = el("strong"), readout = el("span"), retry = el("button"), copy = el("div"), scope = el("canvas");
  copy.append(task, readout, retry);
  const root = el("div"); root.append(scope, copy);
  let clock = 0, raceT = 0, variantId = "vline";
  const ctx = vm.createContext({
    console, Math, Object, Array, Number, String, Map, Set, Error, Float32Array,
    document: { createElement: el, body: { appendChild() {} } },
    Dom: { paintPressed() {} },
    performance: { now: () => (clock += 100) },
    DrillCard: { liveCard: () => ({ root, scope, ctx: scope.getContext(), task, readout, retry, copy }) },
    G: { state: "race", get raceT() { return raceT; }, set raceT(v) { raceT = v; } },
    port: {
      physState: () => ({ axEstSm: -8, yawRate: 1, wheelLock: 0, brakeStab: 1, frontUtil: 0.6, rearUtil: 0.5, axFrac: 0.4 }),
      variant: () => variantId,
      rerun(id) { variantId = id; },
    },
  });
  for (const rel of ["js/learn-drills/registry.js", "js/learn-drills/grip.js"]) vm.runInContext(src(rel), ctx, { filename: abs(rel) });
  const guide = vm.runInContext("DrillRegistry.get('grip').guide(G, port)", ctx);
  return {
    guide,
    tailDots,
    setRaceT(v) { raceT = v; },
    setVariant(id) { variantId = id; },
  };
}

test("RETRY and a variant switch clear the grip guide trail (#16220 U4)", () => {
  const { guide, tailDots, setVariant, setRaceT } = gripGuideWorld();
  for (let i = 0; i < 8; i++) { setRaceT(0.1 * (i + 1)); guide.draw(); }
  assert.ok(tailDots.length >= 8, "the trail drew tail dots before the restart");
  tailDots.length = 0;
  setRaceT(0);
  guide.draw();
  assert.equal(tailDots.length, 1, "one tail dot after a RETRY rewind, not the whole prior ring");
  for (let i = 0; i < 6; i++) { setRaceT(1 + 0.1 * i); guide.draw(); }
  tailDots.length = 0;
  setVariant("trail");
  guide.draw();
  assert.equal(tailDots.length, 1, "one tail dot on the first draw of a new variant");
});

test("score() on an empty accumulator (a run the sampler never saw) is defined and finite, never a throw (#7342)", () => {
  const ctx = load();
  ctx.AppearanceOpts = { speed: (k) => Math.round(k), units: () => "kmh" };
  ctx.PhysicsConsts = { LONG_GRIP: 50 };
  const r = vm.runInContext("GripDrill", ctx).score({}, { clean: true, seconds: 8.4 }, {}, "vline");
  assert.equal(r.value, 0);
  assert.equal(r.gateS, 8.4);
  assert.ok(r.metrics.every(([, v]) => !/NaN|undefined|Infinity/.test(String(v))), JSON.stringify(r.metrics));
  assert.match(r.verdict, /No firm brake/);
});
