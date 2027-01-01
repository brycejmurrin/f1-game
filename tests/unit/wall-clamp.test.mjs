/* wall-clamp.test.mjs — js/physics/wall-clamp.js, the barrier / pit / gantry
 * hard clamp carve (carve-headroom Slice B, 2026-09-30).
 * Pins what characterization cannot see alone:
 *
 *   - MODULE SURFACE. apply(c, ctx) exists; missing the extract leaves game.js
 *     calling an undefined WallClamp (this test fails first).
 *   - RIGHT-WALL CLAMP. A car past wallR is pinned to wallR and wasOnWall set.
 *   - HUMAN WRITEBACK. When xPinned, px/pz are rebuilt from (s, x) via
 *     worldFromTrack — the sacred conditional inverse of trackFrom.
 *   - OFF-WALL DECAY. Inside the limits, human wallT decays by dt.
 *   - isPlayer FX GATE. Street shake/vibrate/rumble fire only for the local
 *     player; barrier SFX on every circuit with throttled grind re-arm.
 *     A VS FRIEND is c.human too (setCarRole) — gating on human alone shakes
 *     the wrong screen (ship fix ad915f8ea).
 *
 * Run: node --test tests/unit/wall-clamp.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
import { ROOT } from "../helpers/root.mjs";

const DT = 1 / 60;
const WALL_SFX_REARM = 0.35;

/** Mirrors game.js collideT decay after WallClamp.apply each tick. */
function decayCollideT(c, dt) {
  c.collideT = Math.max(0, c.collideT - dt);
}

/** Nose into +x wall (rel < 0 → noseIn at incidence > 0.12). */
function noseInCar(over = {}) {
  return {
    s: 10, x: 8, human: true, isPlayer: true, speed: 40,
    vLat: 0, head: -0.4, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0,
    px: 0, pz: 0,
    ...over,
  };
}

function load(hooks = {}) {
  const ctx = vm.createContext({ PhysicsConsts,
    Math, JSON, Object, Array, Number, isNaN, isFinite, console,
  });
  ctx.window = ctx;
  seedLog(ctx);
  ctx.DebrisWorld = {
    active: () => false,
    wallImpact: () => {},
    promoteBarrier: () => {},
  };
  ctx.TrackPit = { EXIT_WALL_W: 0.35 };
  ctx.GameAudio = {
    collision: hooks.onCollision || (() => {}),
    fieldContact: hooks.onFieldContact || (() => {}),
  };
  // Real team ids are strings (js/data/teams.js) — the wall SFX key must not
  // multiply them (#2170: "haas" * 4 = NaN → every AI car keyed 10000).
  ctx.Teams = { LIST: [{ id: "mercedes" }, { id: "ferrari" }, { id: "mclaren" }, { id: "haas" }] };
  ctx.Input = {
    vibrate: hooks.onVibrate || (() => {}),
    rumble: hooks.onRumble || (() => {}),
  };
  // Minimal Tracks: constant walls at ±5 m, sample fills a tangent/right frame.
  ctx.Tracks = {
    wallAt(_track, _s, side) { return 5; },
    sample(_track, _s, smp) {
      smp.t[0] = 0; smp.t[1] = 0; smp.t[2] = 1;
      smp.r[0] = 1; smp.r[1] = 0; smp.r[2] = 0;
    },
    postLimits() {},
  };
  for (const f of ["js/core/mat4.js", "js/physics/contact-geometry.js", "js/physics/wall-end-face.js", "js/physics/wall-clamp.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return {
    ctx,
    WallClamp: vm.runInContext("WallClamp", ctx),
  };
}

function baseCtx(over = {}) {
  const smp = { t: [0, 0, 1], r: [1, 0, 0] };
  const postLim = { r: 99, l: 99, minOut: 0, side: 0 };
  return {
    track: { total: 1000, n: 100, hw: new Float64Array(100).fill(5), pit: null, posts: null, street: false },
    dt: DT,
    steer: 0,
    postLim,
    smp,
    wrapS: (s) => ((s % 1000) + 1000) % 1000,
    worldFromTrack: (s, x) => ({ x: s * 0.01 + x, z: s }),
    soundOn: false,
    incidentSim: { notifyWall: () => {} },
    addShake: () => {},
    ...over,
  };
}

test("WallClamp.apply is the exported surface", () => {
  const { WallClamp } = load();
  assert.equal(typeof WallClamp, "object");
  assert.equal(typeof WallClamp.apply, "function");
  assert.ok(Object.isFrozen(WallClamp), "frozen");
});

test("car past wallR is pinned and wasOnWall set", () => {
  const { WallClamp } = load();
  const c = {
    s: 10, x: 7.5, human: false, isPlayer: false, speed: 40,
    vLat: 0, head: 0, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0,
  };
  WallClamp.apply(c, baseCtx());
  assert.equal(c.x, 5, "clamped to wallR");
  assert.equal(c.wasOnWall, true);
  assert.ok(c.speed < 40, "AI scrub bleeds speed");
});

// AI clamp-frame scrub is ONE constant on streets and permanents (WallClamp WALL_AI_SCRUB, audit4 F7;
// moved from ai-drive.js, #9279 m2): it bleeds the same speed on either circuit kind.
test("AI wall scrub: the same bleed on a street and a permanent circuit, no street flag read", () => {
  const { WallClamp } = load();
  const lost = {};
  for (const street of [false, true]) {
    const c = { s: 10, x: 7.5, human: false, isPlayer: false, speed: 40, vLat: 0, head: 0, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0 };
    WallClamp.apply(c, baseCtx({ track: { ...baseCtx().track, street } }));
    lost[street] = 40 - c.speed;
  }
  assert.ok(Math.abs(lost.false - 12 * DT) < 1e-9, "permanent: 12 m/s² for one step");
  assert.equal(lost.true, lost.false, "street: the same scrub");
  assert.equal(WallClamp.wallAiScrub.length, 0, "wallAiScrub takes no street flag");
});

test("human xPinned rebuilds px/pz via worldFromTrack", () => {
  const { WallClamp } = load();
  const c = {
    s: 100, x: 8, human: true, isPlayer: true, speed: 30,
    vLat: 1.2, head: 0.1, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0,
    px: 0, pz: 0,
  };
  WallClamp.apply(c, baseCtx());
  assert.equal(c.x, 5);
  assert.equal(c.vLat, 0, "slip killed against barrier");
  assert.equal(c.wasOnWall, true);
  // worldFromTrack(s, x) = { x: s*0.01 + x, z: s }
  assert.ok(Math.abs(c.px - (100 * 0.01 + 5)) < 1e-9, `px=${c.px}`);
  assert.equal(c.pz, 100);
});

test("inside limits: human wallT decays, wasOnWall clears", () => {
  const { WallClamp } = load();
  const c = {
    s: 10, x: 0, human: true, isPlayer: true, speed: 40,
    vLat: 0, head: 0, wasOnWall: true, wallT: 0.2, wallHits: 0, collideT: 0,
    px: 1, pz: 10,
  };
  const ctx = baseCtx();
  WallClamp.apply(c, ctx);
  assert.equal(c.wasOnWall, false);
  assert.ok(Math.abs(c.wallT - (0.2 - DT)) < 1e-9, `wallT=${c.wallT}`);
  // Not pinned: sample fills smp for yawVis; px/pz left alone.
  assert.equal(c.px, 1);
  assert.equal(c.pz, 10);
  assert.equal(ctx.smp.t[2], 1);
});

test("street wall FX gates on isPlayer (VS FRIEND is human, not local)", () => {
  // Ship fix ad915f8ea: a remote friend's scrape must not shake/vibrate THIS screen.
  const shakes = [];
  const vibes = [];
  const rumbles = [];
  let audioHits = 0;
  const { WallClamp } = load({
    onCollision: () => { audioHits++; },
    onVibrate: (n) => vibes.push(n),
    onRumble: (...args) => rumbles.push(args),
  });
  const street = {
    track: { total: 1000, n: 100, hw: new Float64Array(100).fill(5), pit: null, posts: null, street: true },
    soundOn: true,
    addShake: (d) => shakes.push(d),
  };
  // Nose into the +x wall: head negative relative to tangent (rel < 0 → noseIn).
  const friend = {
    s: 10, x: 8, human: true, isPlayer: false, speed: 40,
    vLat: 0, head: -0.4, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0,
    px: 0, pz: 0,
  };
  WallClamp.apply(friend, baseCtx(street));
  assert.equal(friend.wasOnWall, true);
  assert.equal(shakes.length, 0, "remote friend must not shake local camera");
  assert.equal(vibes.length, 0, "remote friend must not vibrate local device");
  assert.equal(rumbles.length, 0, "remote friend must not rumble local pad");
  assert.equal(audioHits, 0, "remote friend must not play local collision SFX");

  const local = {
    s: 10, x: 8, human: true, isPlayer: true, speed: 40,
    vLat: 0, head: -0.4, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0,
    px: 0, pz: 0,
  };
  WallClamp.apply(local, baseCtx(street));
  assert.equal(local.wasOnWall, true);
  assert.ok(shakes.length >= 1, "local player street scrape shakes");
  assert.ok(vibes.length >= 1, "local player street scrape vibrates");
  assert.ok(rumbles.length >= 1, "local player street scrape rumbles");
  assert.equal(rumbles[0][2], "handles", "pad-haptics v2 channels wall rumble to handles");
  assert.ok(audioHits >= 1, "local player street scrape plays collision");
});

test("permanent circuit: local player nose-in plays barrier SFX (not street-gated)", () => {
  let audioHits = 0;
  const { WallClamp } = load({ onCollision: () => { audioHits++; } });
  const c = noseInCar();
  WallClamp.apply(c, baseCtx({ soundOn: true }));
  assert.equal(c.wasOnWall, true);
  assert.ok(audioHits >= 1, "street:false must still call GameAudio.collision");
});

test("wall grind: throttled scrape re-arm while moving (not one per frame)", () => {
  const REARM = WALL_SFX_REARM;
  const frames = 60;
  const dt = DT;
  let audioHits = 0;
  const { WallClamp } = load({ onCollision: () => { audioHits++; } });
  const ctx = baseCtx({ soundOn: true });
  const c = noseInCar({ speed: 25 });
  for (let i = 0; i < frames; i++) {
    c.x = 8;
    WallClamp.apply(c, { ...ctx, dt });
    decayCollideT(c, dt);
  }
  const maxCalls = Math.ceil((frames * dt) / REARM) + 1;
  assert.ok(audioHits > 1, "grind must re-arm scrape, not one-shot");
  assert.ok(audioHits <= maxCalls, `throttled: ${audioHits} calls, cap ${maxCalls}`);
  assert.ok(audioHits < frames, "must not fire every frame");
});

test("wall grind: call count stable across frame rate (same wall time)", () => {
  const REARM = WALL_SFX_REARM;
  const duration = 1;
  function grindCount(frames, dt) {
    let hits = 0;
    const { WallClamp } = load({ onCollision: () => { hits++; } });
    const ctx = baseCtx({ soundOn: true, dt });
    const c = noseInCar({ speed: 30 });
    for (let i = 0; i < frames; i++) {
      c.x = 8;
      WallClamp.apply(c, { ...ctx, dt });
      decayCollideT(c, dt);
    }
    return hits;
  }
  const at60 = grindCount(60, 1 / 60);
  const at30 = grindCount(30, 1 / 30);
  assert.ok(at60 > 1 && at30 > 1);
  assert.ok(Math.abs(at60 - at30) <= 1, `60fps=${at60} vs 30fps=${at30} should match re-arm, not dt`);
  const maxCalls = Math.ceil(duration / REARM) + 1;
  assert.ok(at60 <= maxCalls && at30 <= maxCalls);
});

test("barrier SFX: non-player and low incidence stay silent", () => {
  let audioHits = 0;
  const { WallClamp } = load({ onCollision: () => { audioHits++; } });
  const onStreet = { soundOn: true, track: { ...baseCtx().track, street: true } };
  const ai = noseInCar({ isPlayer: false, human: true });
  WallClamp.apply(ai, baseCtx(onStreet));
  assert.equal(audioHits, 0, "non-player");
  const graze = noseInCar({ head: -0.02 });
  WallClamp.apply(graze, baseCtx({ soundOn: true }));
  assert.equal(audioHits, 0, "incidence <= 0.12");
  WallClamp.apply(noseInCar(), baseCtx(onStreet));
  assert.equal(audioHits, 1, "street player still one hit");
});

test("stationary pinned to wall: no scrape re-arm", () => {
  let audioHits = 0;
  const { WallClamp } = load({ onCollision: () => { audioHits++; } });
  const ctx = baseCtx({ soundOn: true });
  const c = noseInCar({ speed: 0.5 });
  WallClamp.apply(c, ctx);
  const afterFirst = audioHits;
  assert.ok(afterFirst >= 1, "first pin may still scrape");
  for (let i = 0; i < 59; i++) {
    c.x = 8;
    WallClamp.apply(c, ctx);
    decayCollideT(c, ctx.dt);
  }
  assert.equal(audioHits, afterFirst, "stopped car must not re-arm");
});

// #2170: the non-player wall-contact cooldown key was ((team.id * 4 + seat) | 0)
// + 10000 with a STRING team.id, so NaN | 0 put every car without a wire id on
// key 10000 — one shared 0.25 s cooldown. Behavioural: cars from different teams
// strike the wall, and the keys GameAudio.fieldContact receives must differ.
// VS FRIEND rivals are c.human + !isPlayer (heading incidence path). Offline AI
// is human:false and uses the else-branch incidence proxy (#2212) — same keying.
test("rival wall SFX: cars from different teams get distinct fieldContact keys (#2170)", () => {
  const keys = [];
  const { WallClamp } = load({ onFieldContact: (_k, _i, _x, _z, key) => { keys.push(key); } });
  const mk = (teamId, seat) => noseInCar({ isPlayer: false, human: true, team: { id: teamId }, seat });
  const cars = [mk("haas", 0), mk("ferrari", 1), mk("mclaren", 0), mk("haas", 1)];
  for (const c of cars) WallClamp.apply(c, baseCtx({ soundOn: true }));
  assert.equal(keys.length, cars.length, "every rival strike reaches fieldContact");
  for (const k of keys) assert.ok(Number.isInteger(k) && k >= 10000, `key ${k} is an integer in the wall range`);
  assert.equal(new Set(keys).size, keys.length, `distinct keys per car, got ${keys.join(",")}`);
  // A netplay wire id still wins, unchanged.
  keys.length = 0;
  WallClamp.apply({ ...mk("haas", 0), _wireId: 7 }, baseCtx({ soundOn: true }));
  assert.deepEqual(keys, [10007]);
});

/** Offline AI car (human:false) for #2212 fieldContact tests. */
function offlineAiCar(over = {}) {
  return {
    s: 10, x: 8, human: false, isPlayer: false, speed: 40,
    vLat: 0, head: 0, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0,
    px: 1, pz: 10, team: { id: "haas" }, seat: 0,
    ...over,
  };
}

// #2212: offline AI (human:false) must reach fieldContact via the else branch
// incidence proxy — not only VS FRIEND (human:true) rivals.
test("offline AI wall SFX: first strike calls fieldContact with sane incidence (#2212)", () => {
  const calls = [];
  const { WallClamp } = load({
    onFieldContact: (kind, inc, wx, wz, key) => { calls.push({ kind, inc, wx, wz, key }); },
  });
  // High |vLat|/speed → clear incidence without relying on the speed floor alone.
  const c = offlineAiCar({ vLat: 16, speed: 40 });
  WallClamp.apply(c, baseCtx({ soundOn: true }));
  assert.equal(c.wasOnWall, true);
  assert.equal(c.human, false);
  assert.equal(calls.length, 1, "offline AI first strike must reach fieldContact");
  const hit = calls[0];
  assert.ok(hit.inc > 0.12 && hit.inc <= 1, `incidence ${hit.inc} in (0.12, 1]`);
  assert.ok(hit.kind === "bump" || hit.kind === "scrape", `kind=${hit.kind}`);
  assert.ok(Number.isInteger(hit.key) && hit.key >= 10000, `key ${hit.key}`);
  // worldFromTrack fallback when px set: uses car world pos
  assert.equal(hit.wx, 1);
  assert.equal(hit.wz, 10);
});

test("offline AI wall SFX: below incidence threshold stays silent (#2212)", () => {
  let hits = 0;
  const { WallClamp } = load({ onFieldContact: () => { hits++; } });
  // Creeping pin: speed floor spd/80 < 0.12, no slip, no steer-into-wall.
  const quiet = offlineAiCar({ speed: 5, vLat: 0, wasOnWall: false });
  WallClamp.apply(quiet, baseCtx({ soundOn: true, steer: 0 }));
  assert.equal(hits, 0, "first pin below 0.12 must not fire");
  // Already grinding with no slip / no steer-in → grind gate (incidence > 0.08) fails.
  const grindQuiet = offlineAiCar({ speed: 40, vLat: 0, wasOnWall: true });
  WallClamp.apply(grindQuiet, baseCtx({ soundOn: true, steer: 0 }));
  assert.equal(hits, 0, "grind without slip or steer-in stays silent");
});

test("offline AI wall SFX: grind is rate-limited — no per-frame spam without incidence (#2212)", () => {
  const calls = [];
  const { WallClamp } = load({
    onFieldContact: (kind, inc, _x, _z, key) => { calls.push({ kind, inc, key }); },
  });
  const ctx = baseCtx({ soundOn: true, steer: 0 });
  // First strike at speed (spd/80 ≈ 0.5) — one call, then wasOnWall; further
  // frames with no slip/steer stay below grind incidence and must not re-fire.
  // (GameAudio's 0.25 s per-key cooldown + voice cap handle multi-car spam;
  // wall-clamp must not call every frame on a light AI pin.)
  const c = offlineAiCar({ speed: 40, vLat: 0 });
  for (let i = 0; i < 60; i++) {
    c.x = 8;
    WallClamp.apply(c, ctx);
  }
  assert.equal(calls.length, 1, `one first-strike only, got ${calls.length}`);
  assert.ok(calls[0].inc > 0.12 && calls[0].inc <= 0.55, `speed-floor incidence ${calls[0].inc}`);
  // Sustained steer-into-wall grind: wall-clamp may call every eligible frame
  // (cooldown lives in GameAudio); prove a stable per-car key so CD works.
  calls.length = 0;
  const g = offlineAiCar({ speed: 30, vLat: 0, wasOnWall: true, team: { id: "ferrari" }, seat: 1 });
  const gCtx = baseCtx({ soundOn: true, steer: 1 }); // into +x wall
  for (let i = 0; i < 30; i++) {
    g.x = 8;
    WallClamp.apply(g, gCtx);
  }
  assert.ok(calls.length >= 1, "steer-into-wall grind reaches fieldContact");
  assert.ok(calls.every((h) => h.key === calls[0].key), "stable key for GameAudio cooldown");
  assert.ok(calls.every((h) => h.inc >= 0.2), "grind fxInc floored at 0.2");
});

// verify-physics #16: game.js called WallClamp.apply(c, { …, addShake(d){…} })
// once per car per tick — an object and a closure each time (~1,300/s at 22
// cars). The ctx is pooled like _aiBr; apply() reads it into locals on entry
// and keeps nothing, so one object serves every car.
test("game.js hands WallClamp.apply a pooled ctx, not a per-call literal", () => {
  const game = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  assert.match(game, /WallClamp\.apply\(c, _wallCtx\);/);
  assert.doesNotMatch(game, /WallClamp\.apply\(c, \{/);
  assert.match(game, /const _wallCtx = \{[^\n]*addShake\(d\)/);
  assert.match(game, /const _wallCtx = \{[^\n]*\bvStd\b/, "#4947: _wallCtx carries vStd");
});

for (const side of [-1, 1]) {
  test(`driving keeps pit road/lane and exit boundaries (side ${side})`, () => {
    const { ctx, WallClamp } = load();
    ctx.Tracks.wallAt = () => 30;
    for (const exit of [false, true]) {
      for (const lane of [false, true]) {
        const lat = exit ? 11 : 12;
        const track = { total: 1000, n: 1, hw: [10], pit: {
          side, v: [exit ? 0.5 : 1], w: [1], bands: { verge: 2 },
          off: { fastIn: 3 }, sOut: 0, exitRoadM: 30,
        } };
        const c = noseInCar({ human: false, x: side * (lat + (lane ? 0.2 : -0.2)) });
        WallClamp.apply(c, baseCtx({ track }));
        const expected = lane ? (exit ? 12.3 : 14) : lat - (exit ? 1.15 : 1.1);
        assert.equal(c.x, side * expected);
      }
    }
  });
}

// Audit 2026-11-09 W2 #8: shake, vibrate and rumble sat INSIDE the soundOn gate,
// so with SOUND OFF a street-wall strike gave the player no feel at all. Mute
// silences the SFX only; the re-arm still paces the feel.
test("SOUND OFF: a street-wall strike still shakes, vibrates and rumbles, silently", () => {
  let audioHits = 0, vib = 0, rum = 0, shake = 0;
  const { WallClamp } = load({ onCollision: () => { audioHits++; }, onVibrate: () => { vib++; }, onRumble: () => { rum++; } });
  const c = noseInCar();
  WallClamp.apply(c, baseCtx({ soundOn: false, track: { ...baseCtx().track, street: true }, addShake: () => { shake++; } }));
  assert.equal(audioHits, 0, "no SFX with sound off");
  assert.deepEqual({ shake, vib, rum }, { shake: 1, vib: 1, rum: 1 }, "the feel fires once");
  assert.equal(c.collideT, WALL_SFX_REARM, "the re-arm paces the feel with sound off too");
});

// #4947: wall-strike severity and wall-align were raw m/s and a literal 60 Hz
// (xOver * 60 + |speed| * 0.15; |speed| / 8). PACE is a ground-speed scale, so
// the same hit read harder at OVERALL SPEED 1.338 and softer at 0.84, and a
// 120 Hz step halved it. Now std-scale through ctx.vStd with xOver / dt.
function sevAt(pace, dt, latStd = 6, vStdSpeed = 40) {
  const { ctx: vctx, WallClamp } = load();
  let sev = null, promoted = null;
  vctx.DebrisWorld = { active: () => true, wallImpact: () => {}, promoteBarrier: (_c, _side, s) => { promoted = s; } };
  const c = {
    s: 10, x: 5 + latStd * pace * dt, human: false, isPlayer: false, speed: vStdSpeed * pace,
    vLat: 0, head: 0, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0,
  };
  WallClamp.apply(c, baseCtx({ dt, vStd: (v) => v / pace, incidentSim: { notifyWall: (_c, _side, s) => { sev = s; } } }));
  assert.equal(promoted, sev, "barrier promotion and the incident sim read one severity");
  return sev;
}

test("wall severity: the same std-scale hit is the same severity at any PACE and step rate (#4947)", () => {
  const ref = sevAt(1, 1 / 60);
  assert.ok(Math.abs(ref - (6 * (1 / 60) * 60 + 40 * 0.15)) < 1e-9, `PACE 1 / 60 Hz keeps the tuned value: ${ref}`);
  for (const pace of [0.84, 1.338]) {
    for (const dt of [1 / 60, 1 / 120]) {
      const s = sevAt(pace, dt);
      assert.ok(Math.abs(s - ref) < 1e-9, `PACE ${pace} dt ${dt}: sev ${s} vs ${ref}`);
    }
  }
});

test("wall-align: the nose walks onto the tangent at the same rate for the same std speed at any PACE (#4947)", () => {
  const head = (pace) => {
    const { WallClamp } = load();
    const c = noseInCar({ speed: 4 * pace });   // 4 vStd m/s: inside the |v|/8 ramp
    WallClamp.apply(c, baseCtx({ vStd: (v) => v / pace }));
    return c.head;
  };
  const ref = head(1);
  assert.ok(ref !== -0.4, "the nose moved");
  for (const pace of [0.84, 1.338]) assert.ok(Math.abs(head(pace) - ref) < 1e-12, `PACE ${pace}: head ${head(pace)} vs ${ref}`);
});

// #6546 P6: the first-hit speed loss, wallHits++ and the first-strike sound key
// on the direction of TRAVEL, not the nose. Reversing tail-first into the +x
// wall (head +0.4 = nose away from it, speed < 0) got none of the three.
test("reverse tail-first into a wall: wallHits +1, speed loss, first-strike SFX", () => {
  let audioHits = 0;
  const { WallClamp } = load({ onCollision: () => { audioHits++; } });
  const c = noseInCar({ head: 0.4, speed: -5 });
  WallClamp.apply(c, baseCtx({ soundOn: true }));
  assert.equal(c.x, 5, "pinned to wallR");
  assert.equal(c.wallHits, 1, "tail-first strike counts as a wall hit");
  const loss = Math.abs(Math.sin(0.4)) * WallClamp.wallHitLoss(false);
  assert.ok(Math.abs(c.speed - -5 * (1 - loss)) < 1e-9, `reverse speed scrubbed by incidence (${c.speed})`);
  assert.ok(c.speed < 0, "still reversing — the hit scrubs, never flips direction");
  assert.equal(audioHits, 1, "first-strike collision SFX plays");
  // Moving forward with the nose out (peeling off) stays free: no hit, no loss.
  const off = noseInCar({ head: 0.4, speed: 20 });
  WallClamp.apply(off, baseCtx());
  assert.equal(off.wallHits, 0);
  assert.equal(off.speed, 20);
});

// #11366 R1: reversing with the nose INTO the wall moves the car AWAY from it —
// no first-contact strike: speed and wallHits stay as they were.
test("reverse nose-in (moving away from the wall): no strike, no speed loss", () => {
  let audioHits = 0;
  const { WallClamp } = load({ onCollision: () => { audioHits++; } });
  const c = noseInCar({ x: 5.05, speed: -5 });   // wallR 5; head -0.4 = nose into +x wall
  WallClamp.apply(c, baseCtx({ soundOn: true }));
  assert.equal(c.x, 5, "pinned to wallR");
  assert.equal(c.speed, -5, "no first-strike scrub when reversing away");
  assert.equal(c.wallHits, 0, "no wall hit when reversing away");
  assert.equal(audioHits, 0, "no first-strike SFX");
  // The tail-first case still strikes.
  const tail = noseInCar({ x: 5.05, head: 0.4, speed: -5 });
  WallClamp.apply(tail, baseCtx());
  assert.equal(tail.wallHits, 1);
  assert.ok(tail.speed > -5 && tail.speed < 0, `tail-first scrubbed (${tail.speed})`);
});

// PACE-scaled scrubs (#7147): the same wall hit at OVERALL SPEED notch 8 and notch 14 must bleed the same
// fraction of vStd. Ground speed scales by PACE, so the m/s^2 scrub does too; notch 14 (PACE 1) is unchanged.
test("wall scrubs bleed the same fraction of vStd at any PACE", () => {
  const { WallClamp } = load();
  const frac = (pace, human) => {
    const vStd = (v) => v / pace;   // vStd(v) = v*VMAX/vTop with VMAX 1
    const c = { s: 10, x: 7.5, human, isPlayer: human, speed: 40 * pace, vLat: 0, head: 0, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0, px: 0, pz: 0 };
    const v0 = vStd(c.speed);
    WallClamp.apply(c, baseCtx({ vStd, steer: human ? 1 : 0 }));
    return (v0 - vStd(c.speed)) / v0;
  };
  for (const human of [false, true]) {
    const f14 = frac(1, human), f8 = frac(0.6, human);
    assert.ok(f14 > 0, "scrub is non-zero");
    assert.ok(Math.abs(f8 - f14) < 1e-12, `human=${human}: notch 8 ${f8} vs notch 14 ${f14}`);
  }
});

// #8343 row 1: the debris hook gets the lateral speed into the wall (this step's overrun / dt),
// so a 30, 60 or 120 Hz step at the same lateral speed hands DebrisWorld the same number.
test("wall debris: shards fly on first contact only, not on every step of a scrape; leaving the wall re-arms it", () => {
  const { ctx, WallClamp } = load();
  const seen = { impact: 0, barrier: 0, notify: 0 };
  ctx.DebrisWorld = { active: () => true, wallImpact: () => { seen.impact++; }, promoteBarrier: () => { seen.barrier++; } };
  const cx = baseCtx({ incidentSim: { notifyWall: () => { seen.notify++; } } });
  const c = { s: 10, x: 5.1, human: false, isPlayer: false, speed: 40,
    vLat: 0, head: 0, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0 };
  for (let i = 0; i < 30; i++) {   // half a second pushed against the wall
    c.x = 5.1;
    WallClamp.apply(c, cx);
    assert.equal(c.x, 5, "still held by the wall");
  }
  assert.deepEqual(seen, { impact: 1, barrier: 1, notify: 1 }, "one contact, one burst");
  c.x = 0; WallClamp.apply(c, cx);
  c.x = 5.1; WallClamp.apply(c, cx);
  assert.deepEqual(seen, { impact: 2, barrier: 2, notify: 2 }, "a second, separate contact throws again");
});

test("#8343: wall debris gets the same lateral speed at 30, 60 and 120 Hz", () => {
  for (const lat of [3, 9]) {
    const got = [30, 60, 120].map((hz) => {
      const { ctx, WallClamp } = load();
      const seen = [];
      ctx.DebrisWorld.active = () => true;
      ctx.DebrisWorld.wallImpact = (_c, side, v) => seen.push([side, v]);
      const c = { s: 10, x: 5 + lat / hz, human: false, isPlayer: false, speed: 40,
        vLat: 0, head: 0, wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0 };
      WallClamp.apply(c, baseCtx({ dt: 1 / hz }));
      assert.equal(seen.length, 1, `one debris call at ${hz} Hz`);
      assert.equal(seen[0][0], 1, "right wall");
      return seen[0][1];
    });
    for (const v of got) assert.ok(Math.abs(v - lat) < 1e-9, `lateral ${lat} m/s at 30/60/120 Hz: ${got.join(" / ")} (fails before: the raw overrun, ${lat / 60} at 60 Hz)`);
  }
  const { ctx, WallClamp } = load();
  const seen = [];
  ctx.DebrisWorld.active = () => true;
  ctx.DebrisWorld.wallImpact = (_c, _side, v) => seen.push(v);
  WallClamp.apply({ s: 10, x: 5.1, human: false, isPlayer: false, speed: 40, vLat: 0, head: 0,
    wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0 }, baseCtx({ dt: 0 }));
  assert.deepEqual(seen, [0], "a zero step hands debris 0, never Infinity");
});

// #8466 (#8621 row 1): LAZY_DEBRIS moved wallImpact into js/physics/debris-pools.js. The moved
// body must keep #8343's vIn contract (the tip's debris-world.js at 624b7c06:
// sev = paceSev(vIn + |speed| * 0.15)); the pre-#8343 body (overrun * 60) read ~60x high on a vIn,
// and half / double at 120 / 30 Hz on an overrun. Real WallClamp → the real pools' WALL_SEV_MIN
// gate, at the speed where the tip's severity sits 1e-6 either side of the gate: that pins the
// pools' number to the tip's at 30, 60 and 120 Hz.
function poolsWallQueued(hz, lat, speed) {
  const pctx = vm.createContext({ PhysicsConsts, Math, Number, Object, Array, Map, Set, Log: { warn() {}, info() {} } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8") + "; this.M4 = M4;", pctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/debris-pools.js"), "utf8"), pctx, { filename: absSrc("js/physics/debris-pools.js") });
  const P = vm.runInContext("DebrisPools", pctx).create({ G: { cars: [] }, RAPIER: null });   // no PACE: paceSev is the identity
  const { ctx, WallClamp } = load();
  ctx.DebrisWorld = { active: () => true, wallImpact: (c, side, v) => P.wallImpact(c, side, v), promoteBarrier: () => 0 };
  WallClamp.apply({ s: 10, x: 5 + lat / hz, human: false, isPlayer: false, speed, vLat: 0, head: 0,
    wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0 }, baseCtx({ dt: 1 / hz }));
  return P.stats().queued;
}

test("#8466: debris-pools wall severity equals the tip's (vIn) at 30, 60 and 120 Hz", () => {
  const WALL_SEV_MIN = 3, EPS = 1e-6;
  for (const lat of [0.6, 1.5]) {
    const edge = (WALL_SEV_MIN - lat) / 0.15;   // tip: lat + speed * 0.15 === WALL_SEV_MIN
    for (const hz of [30, 60, 120]) {
      assert.equal(poolsWallQueued(hz, lat, edge + EPS / 0.15), 1, `${hz} Hz, ${lat} m/s: tip severity 3+1e-6 must queue`);
      assert.equal(poolsWallQueued(hz, lat, edge - EPS / 0.15), 0, `${hz} Hz, ${lat} m/s: tip severity 3-1e-6 must not queue`);
    }
  }
});

// #12417 M2: `while (rel > PI) rel -= 2PI` never ends on c.head = ±Infinity — a hard hang, not a bad frame.
// The call runs inside a vm script with a timeout: a synchronous loop blocks node:test's own timeout.
test("non-finite heading on the wall returns (no angle-wrap hang) and reads as a graze", () => {
  for (const head of [Infinity, -Infinity, NaN]) {
    const { ctx } = load();
    ctx.__c = noseInCar({ head });
    ctx.__ctx = baseCtx();
    vm.runInContext("WallClamp.apply(__c, __ctx)", ctx, { timeout: 2000 });
    const c = ctx.__c;
    assert.equal(c.x, 5, `head=${head}: pinned to wallR`);
    assert.equal(c.wasOnWall, true);
    assert.equal(c.speed, 40, `head=${head}: no strike scrub from a heading with no direction`);
    assert.ok(Number.isFinite(c.speed) && Number.isFinite(c.px) && Number.isFinite(c.pz), "pose stays finite");
  }
});

// #16332: a limit that steps in beside a slow car (the pit lane's flare) is not a 90 m/s impact.
test("wall severity never exceeds the speed the car is doing (#16332)", () => {
  const { WallClamp, ctx } = load();
  let sev = null, hit = null;
  ctx.DebrisWorld = { active: () => true, wallImpact: (_c, _side, v) => { hit = v; }, promoteBarrier: () => {} };
  const c = noseInCar({ speed: 10, x: 11.6, head: 0 });
  WallClamp.apply(c, baseCtx({ incidentSim: { notifyWall: (_c, _side, s) => { sev = s; } } }));
  assert.ok(hit <= 10 + 1e-9, `impact ${hit} m/s from a 10 m/s car`);
  assert.ok(sev < 34, `severity ${sev} stays under the airborne threshold`);
});
