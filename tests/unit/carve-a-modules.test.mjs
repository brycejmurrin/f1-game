// carve-a-modules.test.mjs — the hunt-2 bags moved out of game.js keep their old values.
// Run: node --test tests/unit/carve-a-modules.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function load(file, name, extra) {
  const context = vm.createContext(Object.assign({ performance: { now: () => 1000 } }, extra));
  vm.runInContext(fs.readFileSync(new URL(file, import.meta.url), "utf8"), context);
  return vm.runInContext(name, context);
}

test("DriveTune.create() hands out independent tune bags; ROAD_FOLLOW ships off", () => {
  // The defaults themselves are pinned by the physics gates that measure them
  // (physics-characterization); copying the literals here guarded nothing.
  const DriveTune = load("../../js/physics/drive-tune.js", "DriveTune");
  const t = DriveTune.create(), u = DriveTune.create();
  assert.notEqual(t, u);
  for (const [k, v] of Object.entries(t)) if (typeof v === "number") assert.ok(Number.isFinite(v), k + " is finite");
  t.PACE = 0.5;
  assert.notEqual(u.PACE, 0.5, "a tuned bag must not leak into the next create()");
  // AGENTS.md §Physics: the arc must not reach the driver — road-follow is off unless assisted.
  assert.equal(u.ROAD_FOLLOW, 0);
});

test("LapRecord.create() starts a fresh time-trial and three open sectors", () => {
  const LapRecord = load("../../js/race/lap-record.js", "LapRecord");
  const r = LapRecord.create();
  assert.equal(r.ttRecord, Infinity);
  assert.equal(r.ttLaps.length, 0);
  assert.equal(r.sectorIdx, 0);
  assert.equal(r.sectorValid, true);
  assert.equal(JSON.stringify(r.sectorBests), JSON.stringify([Infinity, Infinity, Infinity]));
  assert.equal(JSON.stringify(r.sectorLast), JSON.stringify([null, null, null]));
  const r2 = LapRecord.create();
  r.ttLaps.push(1); r.sectorBests[0] = 30;
  assert.equal(r2.ttLaps.length, 0, "a fresh record shares no arrays with the last");
  assert.equal(r2.sectorBests[0], Infinity);
});

test("StormFlash decays a flash that is still up after the rain stops", () => {
  const StormFlash = load("../../js/race/storm-flash.js", "StormFlash");
  const s = StormFlash.create();
  s._ltFlash = 1;
  s._ltBase = { ambientSky: [0.1, 0.1, 0.1], ambientGround: [0.1, 0.1, 0.1], exposure: 1 };
  const frame = { ambientSky: [1, 1, 1], ambientGround: [1, 1, 1], exposure: 2 };
  s.step(0.5, { raining: false, LT: { lightningDecay: 8 }, frame });
  assert.ok(s._ltFlash < 0.05, "half a second at decay 8 drops the flash near zero, got " + s._ltFlash);
  s.step(0.5, { raining: false, LT: { lightningDecay: 8 }, frame });
  assert.equal(s._ltFlash, 0);
  assert.equal(frame.exposure, 1);
  assert.equal(frame.ambientSky[0], 0.1);
});

test("StormFlash in the rain: a strike sets exposure FROM the base, thunder follows its drawn delay, and the scene restores", () => {
  let strikes = [{ delay: 1.2, near: .96 }];   // Storm.strikeAt's near for a 1.2 s delay
  const StormFlash = load("../../js/race/storm-flash.js", "StormFlash", {
    Storm: { strikeIn: () => strikes.shift() || null, flashOk: () => true },
  });
  const s = StormFlash.create();
  const base = { ambientSky: [0.1, 0.1, 0.1], ambientGround: [0.05, 0.05, 0.05], exposure: 1 };
  s._ltBase = base;
  const frame = { ambientSky: [0, 0, 0], ambientGround: [0, 0, 0], exposure: 0 };
  const thunder = [];
  const env = (t) => ({ raining: true, state: "race", raceT: t, skyT: t, seed: 1, weather: {}, reduced: false, frame,
    LT: { lightning: 1, lightningDecay: 8, lightningFlash: 1 }, audio: { thunder: (v) => thunder.push(v) },
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) });
  const dt = 1 / 60;
  s.step(dt, env(dt));
  const f = s._ltFlash;
  assert.ok(f > 0.8 && f < 1, "the strike lit the flash and this frame decayed it: " + f);
  assert.ok(Math.abs(frame.exposure - (base.exposure + 0.22 * f)) < 1e-12, "exposure is base + 0.22·flash, " + frame.exposure);
  assert.ok(Math.abs(frame.ambientSky[0] - (0.1 + 0.55 * f)) < 1e-12);
  // Every frame of the flash SETS from the base (the old `+=` washed a storm to white).
  let maxExp = frame.exposure;
  for (let i = 2; i < 240; i++) { s.step(dt, env(i * dt)); maxExp = Math.max(maxExp, frame.exposure); }
  assert.ok(maxExp <= base.exposure + 0.22 + 1e-12, "exposure never climbs past one flash: " + maxExp);
  assert.equal(s._ltFlash, 0);
  assert.equal(frame.exposure, base.exposure, "the scene is back to its base after the strike");
  assert.equal(frame.ambientGround[0], base.ambientGround[0]);
  assert.equal(thunder.length, 1, "one strike, one thunder");
  assert.ok(Math.abs(thunder[0] - .96) < 1e-12, "thunder volume from the strike's near: " + thunder[0]);
});

test("GradeTint wet paint is never less lacquered than dry (#4751 row 14, decision A): every clearcoat base, scaled by LT", () => {
  const GradeTint = load("../../js/fx/grade-tint.js", "GradeTint", {
    M4: { clamp: (v, a, b) => Math.min(b, Math.max(a, v)) },
  });
  const bases = ["PAINT_WET_NIGHT", "PAINT_WET_DAY", "PAINT_DRY_NIGHT", "PAINT_DRY_DAY"];
  assert.deepEqual(bases.map((k) => GradeTint[k].clearcoat), [1.0, 1.0, 1.0, 0.9]);
  const LT = { carGloss: 1, carMetal: 1, carSpecular: 1, carClearcoat: 0.86, carGlow: 1 };   // a shipped preset's carClearcoat
  assert.deepEqual(bases.map((k) => GradeTint.carPaint(GradeTint[k], LT).clearcoat), [0.86, 0.86, 0.86, 0.9 * 0.86]);
});

test("GradeTint divides roughness by gloss and scales the other paint channels independently", () => {
  const GradeTint = load("../../js/fx/grade-tint.js", "GradeTint", {
    M4: { clamp: (v, a, b) => Math.min(b, Math.max(a, v)) },
  });
  const paint = GradeTint.carPaint(GradeTint.PAINT_WET_NIGHT, {
    carGloss: 2, carMetal: 3, carSpecular: 0.5, carClearcoat: 0.75, carGlow: 0.25,
  });
  assert.equal(paint.roughness, 0.08);
  assert.equal(paint.metalness, 0.36);
  assert.equal(paint.specular, 0.425);
  assert.equal(paint.clearcoat, 0.75);
  assert.equal(paint.emissive, 0.05);
});

test("GradeTint keeps a neutral tint neutral and LightTuneEdit clears the chunk latch on a rising edge", () => {
  const GradeTint = load("../../js/fx/grade-tint.js", "GradeTint", {
    M4: { clamp: (v, a, b) => Math.min(b, Math.max(a, v)) },
  });
  const neutral = GradeTint.hue([1, 1, 1], 40);
  assert.ok(neutral.every((c) => Math.abs(c - 1) < 1e-9), JSON.stringify(neutral));
  // CSS hue-rotate can go out of gamut; the grade path must not hand the post a negative channel.
  const spun = GradeTint.hue([1, 0, 0], 90);
  assert.ok(spun.every((c) => c >= 0), "hue clamps out-of-gamut channels: " + JSON.stringify(spun));
  assert.ok(spun[1] > spun[0] && spun[1] > spun[2], "90° on red leans toward green");
  const sat = GradeTint.sat([1, 0, 0], 0);
  assert.ok(sat[0] > 0 && sat[1] > 0 && sat[2] > 0);
  // Paint presets are frozen shared bases; carPaint copies into one scratch per call.
  for (const k of ["PAINT_WET_NIGHT", "PAINT_WET_DAY", "PAINT_DRY_NIGHT", "PAINT_DRY_DAY"]) {
    assert.ok(Object.isFrozen(GradeTint[k]), `${k} must be frozen (a mutation would stick for every car)`);
  }
  const LT = { carGloss: 1, carMetal: 1, carSpecular: 1, carClearcoat: 1, carGlow: 1 };
  const day = GradeTint.carPaint(GradeTint.PAINT_DRY_DAY, LT);
  assert.equal(day.roughness, 0.22);
  assert.equal(day.emissive, 0, "day paint has no emissive");
  assert.equal(day.carFinish, true);
  assert.equal(day.doubleSided, true);
  const night = GradeTint.carPaint(GradeTint.PAINT_WET_NIGHT, LT);
  assert.equal(day, night, "one scratch object across cars in a frame");
  assert.equal(night.emissive, 0.20, "night wet writes over the previous day scratch");
  assert.equal(night.roughness, 0.16);
  assert.equal(GradeTint.PAINT_DRY_DAY.roughness, 0.22, "preset untouched after carPaint");
  const removed = [];
  // The module reads the GLOBAL localStorage (setting ctx.localStorage did nothing): record its removeItem.
  // The latch keys have one owner, LoopHealth.gfxLatch (#9288 m2): load the real one over the same storage.
  const storage = { removeItem: (k) => removed.push(k) };
  const LoopHealth = load("../../js/perf/loop-health.js", "LoopHealth", { localStorage: storage });
  const LightTuneEdit = load("../../js/race/light-tune-edit.js", "LightTuneEdit", { localStorage: storage, LoopHealth });
  // LTe (not LT): GradeTint.carPaint scratch above already binds LT.
  const LTe = { perChunkLights: 0, roadChunkLamps: 0, carEnvCube: 0 };
  let stored = null;
  const ctx = {
    LT: LTe, ltStore: { set(id, v) { stored = [id, v]; return true; } }, gfx: { invalidateSoftPresent() {} },
    get perChunkOff() { return this._off; }, set perChunkOff(v) { this._off = v; }, _off: true,
    get envProbeOff() { return this._env; }, set envProbeOff(v) { this._env = v; }, _env: true,
  };
  LightTuneEdit.set("perChunkLights", 1, ctx);
  assert.equal(ctx.perChunkOff, false);
  assert.deepEqual(removed, ["apex26.perChunkOff"], "the persisted latch is cleared too");
  assert.deepEqual(stored, ["perChunkLights", 1]);
  // PER-CHUNK ROAD: the tuner note covers BOTH knobs; rising edge must clear the same latch.
  ctx.perChunkOff = true; removed.length = 0; LTe.roadChunkLamps = 0;
  LightTuneEdit.set("roadChunkLamps", 1, ctx);
  assert.equal(ctx.perChunkOff, false, "roadChunkLamps 0→>0 clears the chunk latch");
  assert.deepEqual(removed, ["apex26.perChunkOff"]);
  // ENV REFLECTION: same gesture for the env-probe latch.
  removed.length = 0; LTe.carEnvCube = 0;
  LightTuneEdit.set("carEnvCube", 1, ctx);
  assert.equal(ctx.envProbeOff, false, "carEnvCube 0→>0 clears apex26.envProbeOff");
  assert.deepEqual(removed, ["apex26.envProbeOff"]);
  assert.deepEqual(stored, ["carEnvCube", 1]);
});

test("JumpStartPenalty fines throttle at green and a fast launch; auto-throttle is exempt; unset penalty cannot NaN", () => {
  const SportingRegs = load("../../js/race/sporting-regs.js", "SportingRegs");
  const announced = [], pens = [];
  const JumpStartPenalty = load("../../js/race/jump-start-penalty.js", "JumpStartPenalty", {
    SportingRegs, Log: { info() {}, debug() {} },
    Input: { throttleLevel: () => 0 },
    GameAudio: { penalty: () => pens.push(1) },
  });
  const G = {
    session: "race", track: { id: "monza" }, raceT: 0, resultT: 1,
    vTop: () => 80, announce: (m) => announced.push(m),
  };
  const js = JumpStartPenalty.create(G, {
    autoThrottle: () => false,
    inputOf: (c) => c._inp,
    launchT0: () => 0,
    soundOn: () => true,
    isQuali: () => false,
    isTimeTrial: () => false,
  });
  const player = { human: true, isPlayer: true, code: "TST", retired: false, finished: false, speed: 0 };
  // Unset penalty: the belt must seed 0, not NaN.
  player._inp = { throttle: true, throttleLevel: 1 };
  js.tickAtGreen(player);
  assert.equal(player.jumpStartFined, true);
  assert.equal(player.penalty, SportingRegs.JUMP_START_PEN_S);
  assert.ok(Number.isFinite(player.penalty));
  assert.equal(announced[0], "+5s FALSE START");
  assert.equal(pens.length, 1);
  // Second call is a no-op (already fined).
  js.tickAtGreen(player);
  assert.equal(player.penalty, SportingRegs.JUMP_START_PEN_S);
  // Auto-throttle exempt through the reaction window.
  const auto = { human: true, isPlayer: true, code: "AUT", retired: false, finished: false, speed: 10, penalty: 0 };
  const jsAuto = JumpStartPenalty.create(G, {
    autoThrottle: () => true, inputOf: () => null, launchT0: () => 0,
    soundOn: () => false, isQuali: () => false, isTimeTrial: () => false,
  });
  G.raceT = 0.05;
  jsAuto.tickReaction(auto);
  assert.equal(auto.jumpStartFined, undefined);
  assert.equal(auto.penalty, 0);
});

test("AnnounceBanner holds the floor: a higher card queues instead of replacing the one on screen", () => {
  const said = [];
  const els = {
    announceText: { textContent: "" }, announceWho: { textContent: "" }, announceNum: { textContent: "" },
    announce: { className: "", dataset: {}, hidden: true }, announceLive: { textContent: "" },
  };
  const AnnounceBanner = load("../../js/race/announce-banner.js", "AnnounceBanner", {
    RadioVoice: { SPEAKERS: { info: "radio", warning: "control" } },
    GameAudio: { radioLeadS: () => 0, radioSting() {} },
    LiveRegion: { say(t) { said.push(t); } },
  });
  const banner = AnnounceBanner.create({
    els: () => els, player: () => ({ name: "A B", num: 1 }), state: () => "race",
    hudProfile: () => "full", camMode: () => 0, camModes: () => [{ id: "chase" }],
    radioVoice: () => ({ say() {} }), history: () => null,
  });
  assert.equal(banner.announce("WEAR", 2, "info"), true);
  assert.equal(els.announceText.textContent, "WEAR");
  assert.equal(banner.announce("FLAG", 2, "warning"), true);
  assert.equal(els.announceText.textContent, "WEAR", "the floor keeps the first card up");
  banner.tick(3);
  assert.equal(els.announceText.textContent, "FLAG");
});


test("StormFlash transition tails honor pause, explicit OFF, current atmosphere and reduced motion", () => {
  const StormFlash = load("../../js/race/storm-flash.js", "StormFlash", {
    Storm: { strikeIn: () => null, flashOk: reduced => !reduced },
  });
  const s = StormFlash.create(), heard = [];
  const frame = { ambientSky: [1, 1, 1], ambientGround: [1, 1, 1], exposure: 2 };
  const env = { raining: false, state: "race", raceT: 10, reduced: false, frame,
    LT: { lightning: 1, lightningDecay: 8 }, audio: { thunder: v => heard.push(v) },
    clamp: (v, a, b) => Math.max(a, Math.min(b, v)) };
  s._ltBase = { ambientSky: [.1, .2, .3], ambientGround: [.05, .06, .07], exposure: 1 };
  s._ltFlash = 1; s._thunderT = s._thunderDelay = 2; s._thunderNear = .8;
  s.step(0, env);
  assert.equal(s._thunderT, 2); assert.equal(s._ltFlash, 1);
  s.step(.25, env);
  assert.equal(s._thunderT, 1.75);
  assert.equal(frame.exposure, 1 + .22 * Math.exp(-2), "world flash follows the decaying sky after rain ends");
  // A weather blend owns the base; following frames use its latest values.
  s._ltBase.exposure = .6; s._ltBase.ambientSky[0] = .02;
  s.step(.25, env);
  assert.equal(frame.exposure, .6 + .22 * s._ltFlash);
  assert.equal(frame.ambientSky[0], .02 + .55 * s._ltFlash);
  s.step(2, env);
  assert.equal(heard.length, 1, "thunder arrives even though the shower ended");
  assert.equal(heard[0], .8, "loudness retains the original two-second distance");
  s.step(60, env); env.raining = true; s.step(.1, env);
  assert.equal(heard.length, 1, "a new shower cannot revive old thunder");
  s._ltFlash = 1; s._thunderT = 2; env.LT.lightning = 0;
  s.step(.25, env);
  assert.equal(s._thunderT, -1, "explicit lightning OFF cancels queued thunder");
  assert.equal(frame.exposure, .6 + .22 * Math.exp(-2), "OFF still fades world and sky together");
  env.reduced = true;
  s.step(0, env);
  assert.equal(s._ltFlash, 0, "reduced motion clears a running flash even paused");
  assert.equal(frame.exposure, .6);
  assert.deepEqual(frame.ambientSky, [.02, .2, .3]);
  frame.exposure = .9; env.raining = false; s.step(.1, env);
  assert.equal(frame.exposure, .9, "dry idle does not overwrite atmosphere-owned lighting");
});


test("StormFlash retires queued thunder when quit releases the race atmosphere", () => {
  const StormFlash = load("../../js/race/storm-flash.js", "StormFlash", {
    Storm: { strikeIn: () => null },
  });
  const s = StormFlash.create(), heard = [];
  s._thunderT = s._thunderDelay = .2;
  // quitToMenu clears these two values before the menu's rendered frames.
  s._ltBase = null; s._ltFlash = 0;
  const frame = { ambientSky: [.2, .2, .2], ambientGround: [.1, .1, .1], exposure: .7 };
  const env = { raining: true, state: "menu", skyT: 20, frame, LT: { lightning: 1 },
    audio: { thunder: v => heard.push(v) }, clamp: (v, a, b) => Math.max(a, Math.min(b, v)) };
  s.step(0, env);
  assert.equal(s._thunderT, -1, "session teardown retires the queue even on a paused frame");
  s.step(1, env);
  assert.equal(heard.length, 0, "menu frames never play a previous race's thunder");
  assert.equal(frame.exposure, .7, "menu atmosphere remains owned by the menu");
  s._ltBase = { ambientSky: [.1, .1, .1], ambientGround: [.05, .05, .05], exposure: 1 };
  env.state = "race"; env.raceT = 0; s.step(1, env);
  assert.equal(heard.length, 0, "restoring a race base does not revive retired thunder");
});
