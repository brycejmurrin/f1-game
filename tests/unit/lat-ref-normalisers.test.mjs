// @doc LAT_REF (#14295): with LAT_MAX retuned to 17.5 in a VM, every reader that uses the lateral scale as a normaliser gives the same number.
// LAT_MAX is cornering GRIP; LAT_REF is the fixed scale other systems divide by. Each case below runs the shipped
// source twice, at the shipped LAT_MAX and at RETUNE, and compares bit for bit. The grip readers are asserted to MOVE,
// so the retune is known to have reached the VM.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
const RETUNE = 17.5;
const read = (f) => readFileSync(join(ROOT, f), "utf8");

function load(latMax, files) {
  const ctx = vm.createContext({ console, performance: { now: () => 0 } });
  seedLog(ctx);
  ctx.window = ctx;
  ctx.GameStore = { store: { get: (_k, d) => d, set() {}, raw: () => null } };
  ctx.GameAudio = { driveBrakeTone() {}, cornerCall() {}, brakeCue() {} };
  const run = (f) => vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  run("js/core/mat4.js"); run("js/physics/consts.js");
  if (latMax != null) ctx.PhysicsConsts.LAT_MAX = latMax;
  files.forEach(run);
  return { ctx, get: (name) => vm.runInContext(name, ctx, { filename: absSrc("lat-ref:get") }), PC: ctx.PhysicsConsts };
}
/** fn's result at the shipped LAT_MAX and at RETUNE. */
const pair = (files, fn) => [null, RETUNE].map((lat) => fn(load(lat, files)));
const same = (files, fn, label) => { const [a, b] = pair(files, fn); assert.deepEqual(b, a, label); return a; };

test("LAT_REF is 22, and equals the shipped LAT_MAX until the grip retune (#14132)", () => {
  const { PC } = load(null, []);
  assert.equal(PC.LAT_REF, 22);
  assert.ok(PC.DF_BOUND > 2.35, "the cue's bound clears the #14132 DOWNFORCE");
});

test("roll-bar balance (SetupTune.axleGrip) ignores a LAT_MAX retune", () => {
  const out = same(["js/garage/setup-tune.js"], (v) => { const g = v.get("SetupTune").axleGrip(0.05, 12, 0.47); return [g.f, g.r]; }, "axleGrip");
  assert.notEqual(out[0], 1, "the probe is live");
});

test("body roll (BodyAttitude) ignores a LAT_MAX retune", () => {
  const out = same(["js/physics/body-attitude.js"], (v) => {
    const c = { human: true, speed: 30, yawRateCur: 0.3, axEstSm: 0, s: 0 };
    const BA = v.get("BodyAttitude");
    for (let i = 0; i < 30; i++) BA.update(c, 0, 1 / 60, 0, 0, 0);
    return c.baRoll;
  }, "baRoll");
  assert.ok(Math.abs(out) > 1e-4, `the body leans: ${out}`);
});

test("the Dive Test's front-load share ignores a LAT_MAX retune", () => {
  const out = same(["js/learn-drills/dive.js"], (v) => {
    v.ctx.__c = { axEstSm: -14 };
    // frontShare is private: evaluate the shipped function text itself.
    const body = read("js/learn-drills/dive.js").match(/function frontShare\(c\) \{[^]*?\n {2}\}/);
    assert.ok(body, "frontShare is present");
    return vm.runInContext(`(${body[0]})(__c)`, v.ctx, { filename: absSrc("js/learn-drills/dive.js") });
  }, "frontShare");
  assert.ok(out > 0.47);
});

/** The bare (condition-unaware) cue's urgency on a straight into a hairpin 60 m ahead. */
function cueWorld(v) {
  v.ctx.Tracks = { curvature: (_t, s) => (s >= 60 ? 1 / 60 : 0) };
  return { state: "race", paused: false, soundOn: false, store: { get: () => false }, track: { total: 5000 },
    vTop: () => 72, player: { speed: 55, s: 0, axEstSm: 0 } };
}
test("the aero-less brake cues (BrakeCue and DrivingCues, conditions off) ignore a LAT_MAX retune", () => {
  for (const [files, name] of [[["js/physics/brake-cue.js"], "BrakeCue"],
    [["js/physics/brake-cue.js", "js/audio/radio-voice.js", "js/audio/driving-cues.js"], "DrivingCues"]]) {
    const u = same(files, (v) => {
      const cue = v.get(name).create(cueWorld(v));
      cue.setConditionAware(false); cue.setLevel(6); cue.tick();
      return cue.debug().urgency;
    }, name);
    assert.ok(u > 0 && u < 1, `${name} urgency is live and unclamped: ${u}`);
  }
});

test("the condition-aware cue IS a grip reader: it follows LAT_MAX, and DOWNFORCE past 2", () => {
  const cap = (v) => v.get("BrakeCue").conditionCapacity({}, v.PC, {}, 0.1);
  const [a, b] = pair(["js/physics/brake-cue.js"], (v) => cap(v).lat);
  assert.equal(a, 22); assert.equal(b, RETUNE);
  const v = load(RETUNE, ["js/physics/brake-cue.js"]);
  v.PC.DOWNFORCE = 2.35;
  assert.equal(cap(v).df, 2.35, "not clipped at the old bound of 2");
});

test("the real game at LAT_MAX 17.5: weight transfer, AI yaw budget, tyre scale and driving line are unchanged", async () => {
  const run = async (latMax) => {
    const seen = { loadF: [], yawMax: [], line: [] };
    const g = await createGame({ track: "monza", carMeshes: false, onSandbox(S) {
      let real;   // drivingLineApi is closure-local: read it where render() hands it over (driving-line-pace.test.mjs)
      Object.defineProperty(S, "DrivingLine", { configurable: true, get: () => real,
        set: (v) => { real = { ...v, draw: (gfx, api, sp) => { seen.line.push(api.latMax); return v.draw(gfx, api, sp); } }; } });
    }, onEval(rel, ctx) {
      if (rel === "js/physics/consts.js" && latMax != null) ctx.PhysicsConsts.LAT_MAX = latMax;
      ctx.__seen = seen;
      const ev = (src) => vm.runInContext(src, ctx, { filename: "lat-ref:spy" });   // the modules are frozen: rebind the global
      if (rel === "js/physics/tyre-model.js") ev(`TyreModel = Object.assign({}, TyreModel, { __c: TyreModel.create,
        create(env) { __seen.env = env; return TyreModel.__c(env); } })`);
      if (rel === "js/physics/player-forces.js") ev(`PlayerForces = Object.assign({}, PlayerForces, { __c: PlayerForces.create,
        create(G) { const pf = PlayerForces.__c(G), step = pf.step;
          return Object.assign({}, pf, { step(c, x) { __seen.loadF.push(x.loadF); return step.apply(this, arguments); } }); } })`);
      if (rel === "js/physics/ai-drive.js") ev(`AiDrive = Object.assign({}, AiDrive, { __e: AiDrive.edgeHead,
        edgeHead() { __seen.yawMax.push(arguments[5]); return AiDrive.__e.apply(this, arguments); } })`);
    } });
    try {
      seen.loadF.length = 0; seen.yawMax.length = 0;
      const p = g.G.player;
      p.speed = 60; p.axEstSm = -8;   // a coast: under the 0.18 transfer clamp at both scales, or the pin could not fail
      const cars = g.G.cars.filter((c) => !c.human);
      for (const c of cars) c.speed = 60;
      g.step(1);
      for (let i = 0; i < 3; i++) g.pumpFrame();
      seen.gripMax = g.G.LAT_MAX;
      return seen;
    } finally { g.close(); }
  };
  const a = await run(null), b = await run(RETUNE);
  assert.deepEqual([a.gripMax, b.gripMax], [22, RETUNE], "the retune reached the game VM");
  assert.deepEqual([a.line.at(-1), b.line.at(-1)], [22, 22], "the driving line's flat corner budget");
  assert.ok(a.loadF.length && a.loadF[0] > 0.5 && a.loadF[0] < 0.47 + 0.18, `weight moved forward, unclamped: ${a.loadF[0]}`);
  assert.equal(b.loadF[0], a.loadF[0], "weight transfer");
  assert.ok(a.yawMax.length && a.yawMax[0] > 0 && a.yawMax[0] < 1.2, `the yaw budget is live, under its cap: ${a.yawMax[0]}`);
  assert.equal(b.yawMax[0], a.yawMax[0], "AI yaw budget");
  assert.equal(a.env.LAT_REF, 22); assert.equal(b.env.LAT_REF, 22, "the tyre model's scale");
});

test("tyre load reads env.LAT_REF: a set wears the same whatever LAT_MAX is", () => {
  const files = ["js/physics/tyre-model.js"];
  const wear = same(files, (v) => {
    const s = v.get("TyreModel").create({ lapsTarget: 5, track: { total: 5386, def: {} }, LAT_REF: v.PC.LAT_REF, LAT_MAX: v.PC.LAT_MAX,
      raceTyreWear: "real", aTop: () => 7, vTop: () => 60, trackWetness: () => 0, raceWeather: "dry", session: "race" });
    s.setLevel("real");
    const c = { human: true, speed: 40, yawRateCur: 0.4, s: 0, axFrac: 0 };
    for (let i = 0; i < 60; i++) { c.s += 40 / 60; s.update(c, 1 / 60); }
    return c._tyreLoad;
  }, "_tyreLoad");
  assert.ok(wear > 0, `the load is live: ${wear}`);
});

test("no normaliser file reads LAT_MAX in code", () => {
  const code = (f) => read(f).replace(/\/\*[^]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (const f of ["js/render/shared/driving-line.js", "js/physics/tyre-model.js", "js/physics/body-attitude.js", "js/learn-drills/dive.js",
    "js/garage/setup-tune.js", "js/audio/driving-cues.js", "js/audio/panel.js"]) assert.equal(code(f).split("LAT_MAX").length, 1, f);
});
