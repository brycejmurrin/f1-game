// snow-fx — the snow VISUALS (#15114): js/fx/snow.js owns the two amounts (fall,
// cover), their lag and the __apex.snowFx override; js/render/shared/snow-cover.js
// is the ONE reference of the ground-cover mask that GLX glsl-lit.js and TLX
// tsl-lit.js hand-port (the puddles.test.mjs pattern). Pins: 0 in every other
// weather, the cover lag, the override, each shader literal against K, and that
// snow replaces falling water (no rain streaks, no lens droplets).
// Run: node --test tests/unit/snow-fx.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import path from "node:path";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";
import { GAME_PATH, symbolSource } from "../helpers/game-source.mjs";
import { makeRng } from "../helpers/seeded-fuzz.mjs";

function load(file, name, ctx = {}) {
  vm.createContext(ctx);
  return vm.runInContext(read(file) + ";" + name, ctx, { filename: absSrc(file) });
}
const newSnow = (ctx) => load("js/fx/snow.js", "Snow", ctx);
const M4ctx = () => { const c = {}; load("js/core/mat4.js", "M4", c); return c; };
const C = load("js/render/shared/snow-cover.js", "SnowCover", M4ctx());
const K = C.K;
const WEATHERS = ["clear", "overcast", "fog", "wet", "rain", "storm", "changeable", undefined, null];

test("fall and cover are 0 in every other weather and with snowFx(null)", () => {
  for (const w of WEATHERS) {
    const S = newSnow();
    for (let i = 0; i < 600; i++) S.tick(1 / 60, w);
    assert.deepEqual({ ...S.state() }, { fall: 0, cover: 0, forced: null }, String(w));
    assert.equal(S.rain(0.7), 0.7, "frame.rain passes through untouched: " + w);
    S.force(1); S.tick(1 / 60, w);
    const off = S.force(null);
    assert.deepEqual({ ...off }, { fall: 0, cover: 0, forced: null }, "snowFx(null) returns to the weather at once: " + w);
    S.tick(1 / 60, w);
    assert.equal(S.fall(), 0); assert.equal(S.cover(), 0);
  }
});

test("cover eases toward its target and never jumps more than the lag allows in one tick", () => {
  const S = newSnow();
  S.tick(1 / 60, "clear");                       // the session has seen a dry frame: snow now builds, it does not settle
  let prev = 0;
  for (const dt of [1 / 60, 1 / 30, 0.1, 5, 1 / 120, 0, -1, NaN]) {
    const s = S.tick(dt, "snow");
    const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, S.K.DT_MAX) : 0;
    assert.ok(s.cover >= prev, "monotonic toward 1");
    assert.ok(s.cover - prev <= (1 - prev) * d / S.K.COVER_TAU + 1e-12, `dt ${dt}: step ${s.cover - prev}`);
    assert.ok(s.cover - prev <= S.K.DT_MAX / S.K.COVER_TAU + 1e-12, "the worst tick moves DT_MAX / COVER_TAU");
    prev = s.cover;
  }
  for (let i = 0; i < 60 * 60 * 4; i++) S.tick(1 / 60, "snow");
  assert.ok(S.cover() > 0.99 && S.fall() > 0.99, "it arrives");
  // Melting runs the same lag backwards and lands on exact 0.
  let c = S.cover();
  for (let i = 0; i < 60 * 60 * 6; i++) {
    const s = S.tick(1 / 60, "clear");
    assert.ok(s.cover <= c && c - s.cover <= c / 60 / S.K.COVER_TAU + 1e-3 + 1e-12);
    c = s.cover;
  }
  assert.equal(S.cover(), 0); assert.equal(S.fall(), 0);
  // A session whose FIRST frame is already snow starts covered (it has been snowing).
  const T = newSnow();
  assert.deepEqual({ ...T.tick(1 / 60, "snow") }, { fall: 1, cover: 1, forced: null });
});

test("snowFx(k) forces both amounts, clamped, in any weather; a non-number is null", () => {
  const S = newSnow();
  for (const [k, want] of [[0.4, 0.4], [1, 1], [7, 1], [-2, 0], ["0.25", 0.25]]) {
    assert.deepEqual({ ...S.force(k) }, { fall: want, cover: want, forced: want });
    for (const w of ["clear", "storm", "snow"]) assert.deepEqual({ ...S.tick(1 / 60, w) }, { fall: want, cover: want, forced: want });
  }
  for (const k of [null, undefined, NaN, "x"]) { S.force(1); assert.equal(S.force(k).forced, null); }
});

test("the reference mask: exact 0 without cover, white off line at full cover, a darker driven band, walls bare", () => {
  let roadMid = 0, roadEdge = 0, grass = 0, n = 0;
  for (let x = -200; x <= 200; x += 13.7) for (let z = -200; z <= 200; z += 11.3) {
    assert.equal(C.mask(x, z, { cover: 0 }), 0);
    assert.equal(C.mask(x, z, { cover: 1, ny: 0.2 }), 0, "a wall holds none");
    const g = C.mask(x, z, { cover: 1 });
    assert.ok(g > 0.999, "full cover whitens all flat ground off the road");
    const lo = C.mask(x, z, { cover: 0.3 }), hi = C.mask(x, z, { cover: 0.6 });
    assert.ok(lo >= 0 && hi >= lo && hi <= 1, "cover only grows");
    roadMid += C.mask(x, z, { cover: 1, lat: 0 }); roadEdge += C.mask(x, z, { cover: 1, lat: 0.95 }); grass += g; n++;
  }
  assert.ok(Math.abs(roadMid / n - K.LINE) < 1e-6, "the driven band keeps LINE of the cover");
  assert.ok(roadEdge / n > 0.99 && grass / n > 0.99);
  assert.equal(C.keep(null), 1); assert.equal(C.keep(-1), 1); assert.equal(C.keep(0.1), K.LINE);
  // Thin cover is patchy: some ground white, some bare.
  let some = 0, none = 0;
  for (let x = 0; x < 300; x += 3.1) { const m = C.mask(x, x * 0.37, { cover: 0.35 }); if (m > 0.5) some++; if (m < 0.05) none++; }
  assert.ok(some > 3 && none > 3, `patchy at 0.35 (${some} white, ${none} bare)`);
});

// The shaders' snow blocks, EXECUTED: the GLSL as scalar JS, the TSL against numeric nodes. Both must return the
// reference's mask (and its albedo / roughness mix) at every sample, so a constant that drifts on one backend fails here.
function block(file, start) {
  const src = read(file), a = src.indexOf("SNOW GROUND COVER (2026-12-25)"), b = src.indexOf("END SNOW GROUND COVER", a);
  assert.ok(a > 0 && b > a, `${file}: the snow block sits between its two markers`);
  return src.slice(src.indexOf(start, a), src.lastIndexOf("\n", b)).replace(/\/\/[^\n]*/g, "");
}
const mixN = (x, y, t) => x + (y - x) * t;
const clampN = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const sstep = (e0, e1, x) => { const t = clampN((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
function glxSnow(i) {
  const js = block("js/render/glx/shaders/glsl-lit.js", "if (uSnowCover")
    .replace(/\bfloat (\w+) =/g, "var $1 =").replace(/vWorldPos\.xz \* ([\d.]+) \+ ([\d.]+)/g, "[X * $1 + $2, Z * $1 + $2]");
  const ctx = { X: i.x, Z: i.z, N: { y: i.ny }, vTrk: { y: i.lat == null ? 0 : i.lat * 6, z: i.lat == null ? 0 : 6 }, uSnowCover: i.cover, classifiedCar: !!i.car,
    albedo: i.albedo, rough: i.rough, a: 0, snow: 0, abs: Math.abs, clamp: clampN, smoothstep: sstep, vnoise: (p) => C.vnoise(p[0], p[1]), vec3: (...v) => v,
    mix: (x, y, t) => (Array.isArray(x) ? x.map((v, k) => mixN(v, y[k], t)) : mixN(x, y, t)) };
  vm.runInNewContext(js, ctx, { filename: absSrc("js/render/glx/shaders/glsl-lit.js") });
  return ctx;
}
function tlxSnow(i) {
  class V {
    constructor(v) { this.v = v; }
    get y() { return new V([this.v[1]]); } get z() { return new V([this.v[2]]); } get xz() { return new V([this.v[0], this.v[2]]); }
    op(o, fn) { const w = o instanceof V ? o.v : [o]; return new V(this.v.map((x, k) => fn(x, w.length > 1 ? w[k] : w[0]))); }
    mul(o) { return this.op(o, (x, y) => x * y); } add(o) { return this.op(o, (x, y) => x + y); }
    sub(o) { return this.op(o, (x, y) => x - y); } div(o) { return this.op(o, (x, y) => x / y); }
    greaterThan(o) { return this.v[0] > (o instanceof V ? o.v[0] : o); }
    toVar() { return this; } assign(o) { this.v = (o instanceof V ? o.v : [o]).slice(); }
  }
  const n = (x) => (x instanceof V ? x.v[0] : x), node = (x) => new V([x]);
  const cond = (b) => ({ b, and: (o) => cond(b && o.b), not: () => cond(!b) });
  const gt = V.prototype.greaterThan; V.prototype.greaterThan = function (o) { return cond(gt.call(this, o)); };
  const ctx = { wp: new V([i.x, 0, i.z]), N: new V([0, i.ny, 0]), trkA: i.lat == null ? new V([0, 0, 0]) : new V([0, i.lat * 6, 6]),
    U: { snowCover: node(i.cover) }, classifiedCar: cond(!!i.car), albedo: new V(i.albedo.slice()), rough: node(i.rough), a: node(0), out: {},
    float: node, vec3: (...v) => new V(v), abs: (x) => node(Math.abs(n(x))), clamp: (x, lo, hi) => node(clampN(n(x), lo, hi)),
    smoothstep: (e0, e1, x) => node(sstep(n(e0), n(e1), n(x))), vnoise: (p) => node(C.vnoise(p.v[0], p.v[1])),
    mix: (x, y, t) => new V(x.v.map((v, k) => mixN(v, y instanceof V ? y.v[k] : y, n(t)))), If: (c, fn) => { if (c.b) fn(); } };
  ctx.offCar = (c) => c.and(ctx.classifiedCar.not());   // tsl-lit.js offCar on the car variants (CAR true); a chunked draw is never a car (#15678)
  vm.runInNewContext(block("js/render/three/tsl-lit.js", "If(offCar(U.snowCover").replace("const snow =", "const snow = out.snow ="), ctx, { filename: absSrc("js/render/three/tsl-lit.js") });
  return { albedo: ctx.albedo.v, rough: ctx.rough.v[0], a: ctx.a.v[0], snow: ctx.out.snow ? ctx.out.snow.v[0] : 0 };
}
test("GLX and TLX lit shaders mirror the one cover reference: the executed blocks return its mask at every sample", () => {
  const rng = makeRng(0xc0fe);
  let lit = 0;
  for (let k = 0; k < 400; k++) {
    const i = { x: (rng.unit() - 0.5) * 900, z: (rng.unit() - 0.5) * 900, cover: k % 7 === 0 ? 0 : k % 5 === 0 ? 1 : rng.unit(),
      lat: k % 3 === 0 ? null : rng.unit() * 2 - 1, ny: k % 4 === 0 ? rng.unit() : 1, car: k % 11 === 0,
      albedo: [0.2, 0.25, 0.1], rough: 0.4 };
    const want = i.car ? 0 : C.mask(i.x, i.z, i);
    if (want > 0.01) lit++;
    const wantAlb = i.albedo.map((v, c) => mixN(v, K.ALB[c], want)), wantRough = mixN(i.rough, K.ROUGH, want);
    for (const [name, got] of [["GLX", glxSnow(i)], ["TLX", tlxSnow(i)]]) {
      const tag = `${name} sample ${k} ${JSON.stringify(i)}`;
      assert.ok(Math.abs(got.snow - (i.cover > 0.001 ? want : 0)) < 1e-9 || (i.cover <= 0.001 && want < 0.004), tag + ` mask ${got.snow} vs ${want}`);
      got.albedo.forEach((v, c) => assert.ok(Math.abs(v - wantAlb[c]) < 4e-3, tag + " albedo"));
      assert.ok(Math.abs(got.rough - wantRough) < 4e-3, tag + " rough");
      if (got.snow > 0) assert.ok(Math.abs(got.a - got.rough * got.rough) < 1e-12, tag + " alpha follows roughness");
    }
  }
  assert.ok(lit > 150, `the samples exercise the cover (${lit} lit)`);
});

// The flake field is the rain field in snow mode (apex-tier.test.mjs's rig).
function field(snow) {
  const rng = makeRng(0x15114);
  const ctx = vm.createContext({
    Float32Array, Uint8Array, Array, Object, Math: Object.assign(Object.create(Math), { random: () => rng.unit() }),
    LightTune: { LT: { rainCount: 200, drizzleCount: 0.3, rainStreak: 1, rainWind: 0.18, windDir: 30, rainSpeed: 1, rainOpacity: 1 } },
    PerfGov: { autoShed: () => 0 }, Log: { info() {}, warn() {}, error() {}, debug() {} },
    Storm: { rainK: () => null }, Tracks: { sample(track, s, out) { out.p[0] = (s % track.total + track.total) % track.total; out.p[1] = 5; out.p[2] = 0; } },
  });
  const P = vm.runInContext(read("js/fx/particles.js") + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
  const S = vm.runInContext(read("js/fx/snow.js") + ";Snow", ctx, { filename: absSrc("js/fx/snow.js") });
  const frames = [];
  P.init({ mobileTier: false, drawParticles: (data, floats, additive) => { if (!additive) frames.push(Float32Array.from(data.subarray(0, floats))); } });
  if (!snow) { P.rainSeed(false); P.rainShow(true); }
  const step = (v, n = 6) => {
    for (let i = 0; i < n; i++) {
      const s = S.frame(1 / 60, snow ? "snow" : "rain", !snow);
      P.rainUpdate(1 / 60, [100 + i * v / 60, 5, -30], s.fall || 1); P.draw();
    }
    return frames.at(-1);
  };
  return { P, S, step, frames };
}
const quads = (a) => { const q = []; for (let p = 0; p + 60 <= a.length; p += 60) q.push(a.subarray(p, p + 60)); return q; };
const near = (a, b) => Math.abs(a - b) < 1e-6;
const isRain = (q) => q[5] > 0.68 && near(q[6] / q[5], 0.78 / 0.69) && near(q[7] / q[5], 0.91 / 0.69);   // the rain hue; a stopped car's streak is brighter (#16464)
const lenOf = (q) => { let m = 0; for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) m = Math.max(m, Math.hypot(q[i * 10 + 2] - q[j * 10 + 2], q[i * 10 + 3] - q[j * 10 + 3], q[i * 10 + 4] - q[j * 10 + 4])); return m; };   // the quad's diagonal

test("while fall > 0 the field emits flakes, never a rain streak; a parked flake is round, at speed it streaks", () => {
  const rain = field(false);
  const rq = quads(rain.step(0));
  assert.ok(rq.length > 50 && rq.every(isRain), "the rig's rain is rain-blue streaks");
  const snow = field(true);
  const sq = quads(snow.step(0));
  assert.ok(snow.S.fall() > 0 && sq.length > 50, `flakes fall (${sq.length})`);
  assert.ok(!sq.some(isRain), "no rain-coloured quad while it snows");
  assert.ok(sq.every((q) => q[5] > 0.9 && q[6] > 0.9 && q[7] > 0.9), "flakes are white");
  const mean = (qs) => qs.reduce((s, q) => s + lenOf(q), 0) / qs.length;
  assert.ok(mean(sq) < mean(rq) && mean(sq) < 0.15, `a parked flake is a small dot, shorter than a parked rain streak (${mean(sq).toFixed(3)} vs ${mean(rq).toFixed(3)} m)`);
  const fast = quads(snow.step(80));
  assert.ok(mean(fast) > 3 * mean(sq), "at 80 m/s the flakes streak past");
  // Someone else reseeds or hides the field mid-snow (a race start, a live weather change): the next frame re-arms the flakes.
  snow.P.rainShow(false); snow.P.rainIntensity(null); snow.P.rainSeed(true); snow.P.rainShow(true);
  const again = quads(snow.step(0));
  assert.ok(again.length > 50 && !again.some(isRain) && again.every((q) => q[5] > 0.9), "flakes again, no rain streak");
  // Leaving snow hands the field back: dry → hidden, nothing drawn.
  for (let i = 0; i < 60 * 30; i++) snow.S.frame(1 / 60, "clear", false);
  assert.equal(snow.S.fall(), 0);
  snow.P.rainUpdate(1 / 60, [0, 5, 0], 0); snow.frames.length = 0; snow.P.draw();
  assert.equal(snow.frames.length, 0, "no stream once the snow has stopped on a dry road");
});

// F2: startRaceBody raises frame.snowNew; the frame feed hands `frame` to Snow.frame, which starts over on it.
test("a snowFx force and the cover level do not carry into the next race: Snow.reset runs at race start", () => {
  // The two real game.js statements, executed: the race-start flag and the frame feed.
  const flag = /frame\.snowNew = 1;/.exec(symbolSource("async function startRaceBody()"))?.[0];
  const feed = /if \(typeof Snow < "u"\) Snow\.frame\([^;]*;/.exec(symbolSource("function renderLightingPrep("))?.[0];
  assert.equal(typeof flag, "string", "startRaceBody raises the flag");
  assert.equal(typeof feed, "string", "renderLightingPrep feeds Snow.frame");
  const snow = field(true), fr = { rain: 0 };
  const g = vm.createContext({ Snow: snow.S, frame: fr, dt: 1 / 60, raceWeather: "clear", wet: false, isWetRoad: () => g.wet });
  const at = { filename: path.resolve(GAME_PATH) }, flagJs = new vm.Script(flag, at), feedJs = new vm.Script(feed, at);
  const start = () => { flagJs.runInContext(g); };
  const tickGame = (weather, wet) => { fr.rain = wet ? 1 : 0; g.raceWeather = weather; g.wet = wet; feedJs.runInContext(g); return { snow: fr.snow, cover: fr.snowCover, rain: fr.rain }; };
  snow.S.force(1);
  assert.deepEqual(tickGame("clear", false), { snow: 1, cover: 1, rain: 0 }, "the last race: pinned snow, no falling water");
  assert.ok(snow.P.rainSnow(), "the last race ended in flakes");
  start();
  assert.deepEqual(tickGame("rain", true), { snow: 0, cover: 0, rain: 1 }, "a wet next race has no snow and its rain back");
  assert.deepEqual({ ...snow.S.state() }, { fall: 0, cover: 0, forced: null });
  assert.equal(fr.snowNew, 0, "the flag is consumed");
  assert.ok(!snow.P.rainSnow(), "the flake field is handed back");
  snow.P.rainUpdate(1 / 60, [0, 5, 0], 1); snow.frames.length = 0; snow.P.draw();
  const rq = quads(snow.frames.at(-1));
  assert.ok(rq.length > 50 && rq.every(isRain), "rain streaks, not flakes");
  // Cover that built up by weather (no pin) does not carry either; a race that starts in snow starts covered, every race.
  for (let i = 0; i < 600; i++) tickGame("snow", false);
  assert.ok(fr.snowCover > 0.3);
  start();
  assert.deepEqual(tickGame("clear", false), { snow: 0, cover: 0, rain: 0 }, "a dry next race starts bare");
  start();
  assert.equal(tickGame("snow", false).cover, 1);
  // snowFx(1) right after race(), before any frame ran: that pin is the new race's and survives the start.
  start(); snow.S.force(0.5);
  assert.deepEqual(tickGame("clear", false), { snow: 0.5, cover: 0.5, rain: 0 });
  start();
  assert.deepEqual(tickGame("clear", false), { snow: 0, cover: 0, rain: 0 }, "and is gone at the race after");
  // The real order: the settings pass (Snow.sky) sees the flag before the game seeds its rain, so a stale pin
  // never paints the new race's sky and a drizzle seed is not overwritten by the hand-back.
  snow.S.force(1); tickGame("clear", false);
  assert.ok(snow.P.rainSnow());
  // Executed in game.js's own order: the flag statement is immediately followed by the settings pass.
  const ordered = /frame\.snowNew = 1; applyRaceSettings\(\);/.exec(symbolSource("async function startRaceBody()"))?.[0];
  assert.equal(typeof ordered, "string", "startRaceBody raises the flag right before its settings pass");
  const G = { frame: fr, frameSky: {}, raceWeather: "wet", raceTimeOfDay: "day" };
  let skyAtStart = null;
  g.applyRaceSettings = () => { skyAtStart = snow.S.sky(G, false); };
  new vm.Script(ordered, at).runInContext(g);
  assert.equal(skyAtStart, false, "no snow sky from the last race's pin");
  assert.deepEqual({ ...snow.S.state() }, { fall: 0, cover: 0, forced: null });
  assert.ok(!snow.P.rainSnow() && fr.snowNew === 0);
  snow.P.rainSeed(true); snow.P.rainShow(true);   // the game's own drizzle seed
  const drawn = () => { snow.P.rainUpdate(1 / 60, [0, 5, 0], 1); snow.frames.length = 0; snow.P.draw(); return quads(snow.frames.at(-1)); };
  const drizzle = drawn().length;
  tickGame("wet", true);
  const after = drawn();
  assert.ok(drizzle > 0 && drizzle < rq.length / 2, `the rig's drizzle is sparse (${drizzle} vs ${rq.length})`);
  assert.ok(Math.abs(after.length - drizzle) <= drizzle * 0.2 && after.every(isRain), `drizzle survives the first frame (${after.length} vs ${drizzle})`);
  // Mid-race: snow comes and goes on a drizzle road; the hand-back asks the game's weather arc, so drizzle returns, not full rain.
  G.wxArc = { seedDrizzle: () => snow.P.rainSeed(true) };
  snow.S.sky(G, false);
  snow.S.force(1); tickGame("wet", true);
  assert.ok(snow.P.rainSnow(), "flakes over the drizzle");
  snow.S.force(null); tickGame("wet", true);
  const back = drawn();
  assert.ok(!snow.P.rainSnow() && Math.abs(back.length - drizzle) <= drizzle * 0.2 && back.every(isRain), `drizzle returns after the snow (${back.length} vs ${drizzle})`);
});

// F3: the distant shower curtain is falling WATER.
test("Particles.rainCurtain draws nothing while it snows", () => {
  const track = { total: 2000 }, eye = [0, 0, 1000], fog = [1, 1, 1];
  const weather = { arc: { t: 0, cell: { c0: 0.95, h: 0.15, total: 2000, life: 30, v: 10 } }, rainfallAt: () => 1 };
  const rain = field(false); rain.step(0);
  const snow = field(true); snow.step(0);
  assert.ok(rain.P.rainActive() && !rain.P.rainSnow() && snow.P.rainSnow());
  rain.frames.length = 0; rain.P.rainCurtain(track, weather, eye, fog); rain.P.draw();
  const rainFloats = rain.frames.reduce((n, a) => n + a.length, 0);
  snow.frames.length = 0; snow.P.draw(); const base = snow.frames.reduce((n, a) => n + a.length, 0);
  snow.frames.length = 0; snow.P.rainCurtain(track, weather, eye, fog); snow.P.draw();
  const snowFloats = snow.frames.reduce((n, a) => n + a.length, 0);
  rain.frames.length = 0; rain.P.draw(); const rainBase = rain.frames.reduce((n, a) => n + a.length, 0);
  assert.ok(rainFloats > rainBase, `in rain the curtain adds quads (${rainFloats} > ${rainBase})`);
  assert.equal(snowFloats, base, "in snow the curtain adds nothing");
  // The water spray plume behind a car: emitted in rain, not in snow.
  const r0 = rain.P.count(), s0 = snow.P.count();
  rain.P.spray(0, 0.3, 990, 0, 40, 1, 8); snow.P.spray(0, 0.3, 990, 0, 40, 1, 8);
  assert.ok(rain.P.count() > r0, "in rain the spray spawns particles");
  assert.equal(snow.P.count(), s0, "in snow the spray spawns nothing");
});

test("no lens droplets while it snows: frame.rain is 0, so Droplets.rate is 0 and the shaders' rain rings are off", () => {
  const S = newSnow();
  S.tick(1 / 60, "snow");
  assert.equal(S.rain(1), 0);
  const el = { style: {}, getContext: () => null, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {} };
  const ctx = { document: { getElementById: () => el, createElement: () => el, documentElement: el, body: el }, window: {}, Log: { info() {}, warn() {}, error() {}, debug() {} } };
  ctx.globalThis = ctx;
  const D = load("js/fx/droplets.js", "Droplets", ctx);
  assert.ok(D.rate(1, false, false) > 0 && D.rate(1, true, false) > 0, "rain and storm spawn drops");
  assert.equal(D.rate(S.rain(1), false, false), 0);
  assert.equal(D.rate(S.rain(1), true, false), 0);
});

test("the snow sky: pale flat deck with fog at day, dimmer at dusk, dark at night; untouched without snow", () => {
  const mk = (w, tod) => ({ raceWeather: w, raceTimeOfDay: tod, _cloudBase: 0.2,
    frame: { sunColor: [1, 0.9, 0.8], ambientSky: [0.5, 0.5, 0.6], ambientGround: [0.3, 0.3, 0.3], fogColor: [0.4, 0.5, 0.7], fogDensity: 0.0012, lampFog: 0.6 },
    frameSky: { zenith: [0.1, 0.3, 0.8], horizon: [0.5, 0.6, 0.9], sunColor: [1, 1, 1], cloud: 0.2 } });
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const S = newSnow();
  const dry = mk("clear", "day"), before = JSON.stringify(dry);
  assert.equal(S.sky(dry, false), false); assert.equal(JSON.stringify(dry), before);
  const day = mk("snow", "day"), dusk = mk("snow", "dusk"), night = mk("snow", "night");
  assert.ok(S.sky(day, false) && S.sky(dusk, false) && S.sky(night, true));
  assert.ok(lum(day.frameSky.horizon) > 0.8 && lum(day.frameSky.zenith) > 0.65, "pale");
  assert.ok(Math.max(...day.frameSky.zenith) - Math.min(...day.frameSky.zenith) < 0.08, "flat grey, not blue");
  assert.ok(lum(dusk.frameSky.horizon) < 0.5 * lum(day.frameSky.horizon) && lum(night.frameSky.horizon) < 0.1, "dusk and night stay dark");
  for (const g of [day, dusk, night]) {
    assert.ok(g.frameSky.cloud > 0.9 && g.frame.fogDensity > 2 * 0.0012 && g.frame.fogDensity <= S.K.SKY.FOG_MAX, "overcast, reduced visibility");
    assert.equal(g.frame.lampFog, 0.6, "lamp pools are not the sky's to change");
    assert.equal(g.frame.skyHorizon, g.frameSky.horizon);
  }
  assert.deepEqual(night.frame.ambientSky, [0.5, 0.5, 0.6], "night ambient is not lifted");
  // The override paints it in any weather.
  const forced = mk("clear", "day"); S.force(1);
  assert.equal(S.sky(forced, false), true);
});
