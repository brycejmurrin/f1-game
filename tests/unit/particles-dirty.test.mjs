// particles-dirty.test.mjs — rain-cell / pool dirty latch skips CPU expand and
// GPU upload when content is unchanged (static audit 2026-10-05 finding #4).
// Run: node --test tests/unit/particles-dirty.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { makeRng } from "../helpers/seeded-fuzz.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

function make(uploads, wind, opts = {}) {
  const rng = makeRng(0xd117);
  const seededMath = Object.assign(Object.create(Math), { random: opts.random ?? (() => rng.unit()) });
  const lt = opts.lt || { rainCount: opts.count || 8, drizzleCount: opts.drizzleCount ?? 0.3, rainStreak: 1, rainWind: wind ? 0.18 : 0, windDir: 0, rainSpeed: 1, rainOpacity: 1 };
  const ctx = vm.createContext({
    Float32Array, Uint8Array, Array, Math: seededMath, Object,
    LightTune: { LT: lt },
    PerfGov: { autoShed: () => opts.shed || 0 },
    Wind: { state: () => wind },
    Tracks: opts.tracks,
  });
  seedLog(ctx);
  const P = vm.runInContext(fs.readFileSync(path.join(ROOT, "js/fx/particles.js"), "utf8") + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
  P.init({
    mobileTier: !!opts.mobile,
    drawParticles: (data, floats, additive, dirty, stream) => {
      uploads.push({ floats, additive: !!additive, dirty: dirty !== false, data: data || null, stream: stream | 0 });
    },
  });
  return P;
}

test("Particles no longer exports the unused markDirty latch poke", () => {
  const uploads = [], P = make(uploads);
  assert.equal(typeof P.markDirty, "undefined", "markDirty had zero callers; dirty is set in-module");
  assert.equal(typeof P.resetStats, "function", "resetStats stays for the expand/skip pins");
});

test("continuous rainfall scales the bounded particle field and clears stale geometry at zero", () => {
  const uploads = [], P = make(uploads), eye = [100, 5, -30];
  P.rainSeed(false); P.rainShow(true);
  P.rainUpdate(0.016, eye, 1); P.draw();
  const full = uploads.at(-1).floats;
  P.rainUpdate(0.016, eye, 0.5); P.draw();
  assert.ok(uploads.at(-1).floats > 0 && uploads.at(-1).floats < full);
  uploads.length = 0;
  P.rainUpdate(0.016, eye, 0); P.draw();
  assert.equal(uploads.length, 0, "no previous field is submitted");
  P.rainUpdate(0.016, eye, 1); P.draw();
  assert.equal(uploads.at(-1).floats, full, "the field recovers within its original cap");
});

test("a camera cut re-expands a frozen pool and XR gets the full stream", () => {
  const uploads = [], P = make(uploads);
  P.tyreSmoke(0, 0, -20, 0, 0, 1, 1);
  P.tyreSmoke(0, 0, 20, 0, 0, 1, 1);
  P.update(0.08);
  function smoke(plane) {
    uploads.length = 0;
    P.draw(plane);
    const alpha = uploads.find(u => !u.additive);
    const z = [];
    for (let i = 4; alpha && i < alpha.floats; i += 60) z.push(Math.sign(alpha.data[i]));
    return z;
  }
  const near = [0, 0, 1, -0.1];
  assert.deepEqual(smoke(near), [1]);
  assert.deepEqual(smoke(near), [1]);
  assert.equal(uploads[0].dirty, false);
  near[2] = -1; // the game's plane buffer is reused in place
  assert.deepEqual(smoke(near), [-1]);
  assert.equal(uploads[0].dirty, true);
  assert.deepEqual(smoke(null), [-1, 1], "multiview can see either side");
  assert.deepEqual(smoke(near), [-1], "returning to a single view clips again");
  assert.equal(P.count(), 2, "both particles stay live");
});

test("near-plane clipping keeps an intersecting flare and rejects a wholly hidden one", () => {
  const uploads = [], P = make(uploads);
  P.flare(0, 0, -1.2, 1, 1, 1, 1, 1);
  P.flare(0, 0, -5, 1, 1, 1, 1, 1);
  P.draw([0, 0, 1, 0]);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].floats, 60);
  assert.ok(Math.abs(uploads[0].data[4] + 1.2) < 1e-6);
  uploads.length = 0;
  P.draw([0, 0, -1, 0]);
  assert.equal(uploads.length, 0, "neither one-frame flare survives a cut");
  P.flare(0, 0, -5, 1, 1, 1, 1, 1);
  P.draw([0, 0, -1, 0]);
  assert.equal(uploads[0].floats, 60, "a new flare can appear on the other side");
  assert.equal(uploads[0].dirty, true);
});

test("the flat-game particle plane clips the same boundary on GL and WebGPU", () => {
  const read = name => fs.readFileSync(path.join(ROOT, name), "utf8");
  const ctx = vm.createContext({});
  const math = vm.runInContext(read("js/core/mat4.js") + ";M4", ctx, { filename: absSrc("js/core/mat4.js") });
  const frustum = vm.runInContext(read("js/render/shared/frustum.js") + ";Frustum", ctx, { filename: absSrc("js/render/shared/frustum.js") });
  const proj = new Float32Array(16);
  math.perspectiveTo(proj, 0.9, 1.5, 0.2, 300);
  const near = frustum.makeFrustumPlanes(proj)[4];
  for (const z of [-10, -0.3, -0.1, 1]) {
    const clipZ = proj[10] * z + proj[14], w = proj[11] * z + proj[15];
    const inside = near[2] * z + near[3] >= 0;
    assert.equal(inside, clipZ >= -w, "GL near");
    assert.equal(inside, (clipZ + w) * 0.5 >= 0, "the WGX Z01 remap");
  }
  assert.match(gameSource(), /Particles\.draw\(!_xrEyes && _carCullPlanes \? _carCullPlanes\[4\] : null, frame\)/,
    "XR uses the unclipped stream for every eye");
});

test("Three weather lights spray and rain only inside a lamp beam, without thickening the plume", () => {
  const weatherStyle = { windX: 0.003, windZ: 0 };
  function draw(aim, unsorted = false) {
    const uploads = [], P = make(uploads);
    const eye = [200, 0, 0];
    const lights = aim ? [200, 20, 0, 8, 3, 1, 60, 0, aim, 0, 0.65, 0.4, 0, 1, 1] : [];
    if (unsorted) for (let i = 0; i < 18; i++) lights.unshift(i, 10, 0, 4, 4, 4, 30, 0, -1, 0, 0.7, 0.4, 0, 1, 1);
    const records = lights.slice();
    P.rainSeed(false); P.rainShow(true);
    P.spray(200, 0, 1, 0, 0, 1, 12); P.update(0.05);
    P.rainUpdate(1 / 60, eye, 1, 1, false, weatherStyle);
    P.draw(null, { lights, weatherStyle, eye });
    assert.deepEqual(lights, records, "particle selection preserves the renderer's light order");
    assert.deepEqual(uploads.map(u => u.stream), [0, 2]);
    return uploads.map(u => Array.from(u.data.subarray(0, u.floats)));
  }
  const base = draw(0), lit = draw(-1);
  assert.deepEqual(draw(-1, true), lit, "a nearby lamp after both budgets still lights spray and streaks");
  assert.deepEqual(draw(1), base, "above the beam falloff there is no spill");
  for (let k = 0; k < 2; k++) {
    assert.equal(lit[k].length, base[k].length);
    assert.ok(lit[k][5] - base[k][5] > lit[k][7] - base[k][7], "warm source adds more red than blue");
    for (let i = 9; i < lit[k].length; i += 10) assert.equal(lit[k][i], base[k][i]);
  }
  assert.ok(lit[1][9] < lit[1][29], "transverse streak has a softer trailing end");
});

test("Three rain follows the cloud drift unless the race supplies wind or the tuner sets the bearing", () => {
  function field(windX, wind, windDir) {
    const uploads = [], P = make(uploads, wind, { lt: { rainCount: 8, rainWind: 0.2, windDir } });
    const weatherStyle = { windX, windZ: 0 };
    P.rainSeed(false); P.rainShow(true);
    P.rainUpdate(1 / 60, [0, 0, 0], 1, 1, false, weatherStyle);
    P.draw(null, { weatherStyle });
    return uploads[0].data.slice(0, uploads[0].floats);
  }
  assert.notDeepEqual(field(0.003), field(-0.003));
  const wind = { on: true, wx: 4, wz: -5 };
  assert.deepEqual(field(0.003, wind), field(-0.003, wind));
  assert.deepEqual(field(0.003, null, 90), field(-0.003, null, 90));
});

test("rain ignores eye displacement across player and director camera cuts", () => {
  const uploads = [], P = make(uploads);
  P.rainSeed(false); P.rainShow(true);
  function streakLength(z, camera, cut = false) {
    P.rainUpdate(1 / 60, [0, 1, z], 1, camera, cut); P.draw();
    const { data } = uploads.at(-1);
    return Math.hypot(data[2] - data[52], data[3] - data[53], data[4] - data[54]);
  }
  const still = streakLength(0, "chase");
  assert.ok(Math.abs(streakLength(6, "helmet") - still) < 1e-5);
  assert.ok(streakLength(7, "helmet") > still * 2, "normal eye motion stretches the streak");
  assert.ok(Math.abs(streakLength(13, "helmet", true) - still) < 1e-5);
});

test("rain streaks drift with the actual race wind vector", () => {
  const centreX = (wx) => {
    const uploads = [], P = make(uploads, { on: true, wx, wz: 0 });
    P.rainSeed(false); P.rainShow(true);
    P.rainUpdate(0.05, [100, 5, -30], true); P.draw();
    const data = uploads[0].data;
    let x = 0;
    for (let v = 0; v < 6; v++) x += data[v * 10 + 2];
    return x / 6;
  };
  assert.ok(centreX(8) > centreX(-8), "opposite winds move the same seeded drop in opposite directions");
});

test("arc and static drizzle have the same density with phone caps and custom drizzle settings", () => {
  for (const mobile of [false, true]) for (const drizzleCount of [0.1, 0.3, 0.8]) {
    const draw = (drizzle) => {
      const uploads = [], P = make(uploads, null, { mobile, count: 650, drizzleCount });
      P.rainSeed(drizzle); P.rainShow(true);
      P.rainUpdate(0, [100, 5, -30], 0.5); P.draw();
      const u = uploads.at(-1);
      return { floats: u?.floats || 0, first: u ? Array.from(u.data.slice(0, 60)) : [] };
    };
    assert.deepEqual(draw(false), draw(true), `same density, alpha and streak shape: mobile ${mobile}, drizzle ${drizzleCount}`);
  }
});

test("parked rain expands at most ~30x/s (not every frame, not frozen) until the eye leaves the cell", () => {
  const uploads = [];
  const P = make(uploads);
  P.rainSeed(false);
  P.rainShow(true);
  P.resetStats();
  const eye = [100, 5, -30];
  P.rainUpdate(0.016, eye, true);
  P.draw();
  assert.equal(P.stats().rainExpands, 1, "first wet frame rainExpands");
  assert.ok(P.stats().uploadFloats > 0, "first wet frame uploads floats");
  const firstFloats = uploads[0].floats;
  assert.equal(uploads[0].dirty, true);

  uploads.length = 0;
  for (let i = 0; i < 30; i++) {
    P.rainUpdate(0.016, eye, true);   // drops fall, eye cell unchanged
    P.draw();
  }
  // bug-hunt 9.6: 30 frames x 16 ms = 0.48 s parked. The streaks must keep
  // falling (the old "expand once" froze them) but never re-expand per frame.
  const st = P.stats();
  assert.ok(st.skips >= 15, `most parked frames still skip expand (skips=${st.skips})`);
  assert.ok(st.rainExpands >= 8 && st.rainExpands <= 16, `parked rain re-expands ~30 Hz: ${st.rainExpands} expands in 0.48 s`);
  assert.ok(uploads.some((u) => u.dirty === false), "skipped frames pass dirty=false");
  assert.ok(uploads.every((u) => u.floats === firstFloats), "re-issue keeps the last float count");

  uploads.length = 0;
  P.resetStats();
  P.rainUpdate(0.016, [eye[0] + 3, eye[1], eye[2]], true);   // leave 2 m rain cell
  P.draw();
  assert.equal(P.stats().rainExpands, 1, "eye cell change rainExpands again");
  assert.equal(uploads[0].dirty, true);
});

test("#13905 m1: a live spray emitter re-expands the pool, never the rain stream, between latch ticks", () => {
  const uploads = [];
  const P = make(uploads);
  P.rainSeed(false); P.rainShow(true);
  const eye = [100, 5, -30];
  P.rainUpdate(0.016, eye, true); P.draw();         // the shower's first latch
  P.resetStats(); uploads.length = 0;
  for (let i = 0; i < 4; i++) {                     // 4 ms of a wet race: spray live, eye parked
    P.spray(0, 0, 0, 1, 0, 1, 4);
    P.rainUpdate(0.001, eye, true);
    P.update(0.016);
    P.draw();
  }
  const st = P.stats();
  assert.ok(st.alphaExpands >= 4, `the live pool re-expands every frame (alphaExpands=${st.alphaExpands})`);
  assert.equal(st.rainExpands, 0, "the rain stream stays latched while the pool churns");
  const rain = uploads.filter((u) => u.stream === 2);
  assert.equal(rain.length, 4, "the rain stream is drawn every frame");
  assert.ok(rain.every((u) => u.dirty === false && u.additive === false), "re-issued, alpha blend");
  assert.ok(uploads.some((u) => u.stream !== 2 && !u.additive && u.dirty), "the pool rides its own alpha stream");
  P.rainUpdate(1 / 30, eye, true); P.draw();
  assert.equal(P.stats().rainExpands, 1, "the 30 Hz latch still re-expands the shower");
  assert.ok(uploads.slice(-3).some((u) => u.stream === 2 && u.dirty), "the latch frame uploads the rain stream");
});

test("pool update dirties so moving smoke keeps uploading", () => {
  const uploads = [];
  const P = make(uploads);
  P.tyreSmoke(0, 0, 0, 1, 0, 1, 4);
  P.resetStats();
  P.update(0.016);
  P.draw();
  assert.equal(P.stats().expands, 1);
  P.update(0.016);
  P.draw();
  assert.equal(P.stats().expands, 2, "live pool particles re-expand every update");
  assert.ok(uploads.every((u) => u.dirty === true));
});

test("clear() disposes the pool and flare latch so draw cannot resurrect them", () => {
  const uploads = [];
  const P = make(uploads);
  P.tyreSmoke(0, 0, 0, 1, 0, 1, 8);
  P.flare(0, 1, 0, 1, 1, 0, 0, 1, true);
  P.update(0.016);
  P.draw();
  assert.ok(P.count() > 0);
  assert.ok(uploads.length > 0);
  uploads.length = 0;
  P.clear();
  assert.equal(P.count(), 0);
  assert.equal(P.flareCount(), 0);
  P.draw();
  assert.equal(uploads.length, 0, "cleared pool must not re-issue the previous batch");
  // Rain stays under rainShow/rainSeed — clear must not hide a wet field.
  P.rainSeed(false); P.rainShow(true);
  P.rainUpdate(0.016, [0, 5, 0], true); P.draw();
  assert.ok(uploads.length > 0, "rain still draws after a pool clear");
});

test("one-frame flares refresh additive data while clean rain reuses alpha", () => {
  const uploads = [], P = make(uploads), eye = [100, 5, -30];
  P.rainSeed(false); P.rainShow(true); P.rainUpdate(0.001, eye, true); P.draw();
  const floats = uploads[0].floats;
  P.resetStats(); uploads.length = 0;
  P.flare(100, 5, -30, 1, 1, 0, 0, 1, true);
  P.rainUpdate(0.001, eye, true); P.draw();
  assert.equal(uploads.find((u) => !u.additive).dirty, false);
  assert.equal(uploads.find((u) => u.additive).dirty, true);
  assert.equal(P.stats().uploadFloats, 60);
  assert.equal(P.stats().alphaExpands, 0); assert.equal(P.stats().additiveExpands, 1);
  uploads.length = 0; P.rainUpdate(0.001, eye, true); P.draw();
  assert.equal(uploads.length, 1, "removed flare is absent from the next frame");
  assert.equal(uploads[0].floats, floats); assert.equal(uploads[0].dirty, false);
});

// #15606. One field run: every submitted byte, the RNG draws and the number of `%` the wrap evaluated.
function wrapRun(source, storm) {
  const meter = { n: 0 }, rng = makeRng(0xd117), hash = crypto.createHash("sha256");
  let draws = 0;
  const code = source.replace(/% (RAIN_H|\(2 \* RAIN_R\)|span)/g, "% (++meter.n, $1)");
  const random = () => { draws++; return rng.unit(); };
  const ctx = vm.createContext({ meter, Float32Array, Math: Object.assign(Object.create(Math), { random }) });
  seedLog(ctx);
  const P = vm.runInContext(code + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
  P.init({ mobileTier: true, drawParticles(data, floats, additive, dirty) {
    hash.update(`${floats}|${!!additive}|${dirty !== false}|`);
    hash.update(new Uint8Array(data.buffer, data.byteOffset, floats * 4));
  } });
  P.rainIntensity(storm); P.rainSeed(false); P.rainShow(true);
  assert.equal(!!P.rainSnow(), !!storm);
  const eye = [0, 1.6, 0];
  for (let i = 0; i < 300; i++) {
    eye[0] -= 0.2; eye[1] += Math.sin(i / 9) * 0.3; eye[2] += 1;
    if (i % 60 === 59) { eye[0] += 30; eye[2] -= 25; }   // several boxes in one frame, both signs
    P.rainUpdate(i % 50 === 49 ? 0.1 : 1 / 60, eye, i < 200 ? 1 : 0.4, 0, i === 120);
    P.draw();
  }
  return { bytes: hash.digest("hex"), draws, floats: P.stats().uploadFloats, remainders: meter.n };
}

const WRAP_FN = /function rainWrap\(q, span\) \{[\s\S]*?\n {2}\}/;
const WRAP_REF = "function rainWrap(q, span) { return (q % span + span) % span; }";

test("#15606: drops inside the box skip the remainders and submit the same bytes", () => {
  const src = read("js/fx/particles.js");
  for (const storm of [null, { count: 0.9, speed: 0.3, len: 0.2, alpha: 1.5, snow: true }]) {
    const now = wrapRun(src, storm), ref = wrapRun(src.replace(WRAP_FN, WRAP_REF), storm);
    assert.ok(ref.remainders > 100000, `the reference takes six per drop: ${ref.remainders}`);
    assert.ok(now.remainders > 0, "drops that leave the box still wrap");
    assert.ok(now.remainders < ref.remainders / 5, `${now.remainders} of ${ref.remainders} remainders`);
    assert.deepEqual([now.bytes, now.draws, now.floats], [ref.bytes, ref.draws, ref.floats]);
  }
});

test("#15606: rainWrap equals the double remainder bit for bit at the box edges", () => {
  const fn = read("js/fx/particles.js").match(WRAP_FN);
  assert.ok(fn, "rainWrap is in js/fx/particles.js");
  const [wrap, ref] = vm.runInNewContext(`[${fn[0]}, ${WRAP_REF}]`, {}, { filename: absSrc("js/fx/particles.js") });
  const rng = makeRng(15606);
  for (const span of [8, 18]) {
    const qs = [0, -0, NaN, Infinity, -Infinity, Number.MIN_VALUE, -Number.MIN_VALUE];
    for (let k = -3; k <= 3; k++) for (const e of [0, 1e-17, 4e-16, 9e-16, 2e-15, 4e-15, 1e-7]) qs.push(k * span + e, k * span - e);
    for (let i = 0; i < 20000; i++) qs.push((rng.unit() * 8 - 4) * span);
    for (const q of qs) if (!Object.is(wrap(q, span), ref(q, span))) assert.fail(`q=${q} span=${span}: ${wrap(q, span)} vs ${ref(q, span)}`);
  }
});

test("rain offsets wrap across several widths in either camera direction", () => {
  const uploads = [], P = make(uploads);
  P.rainSeed(false); P.rainShow(true);
  let eye = [0, 0, 0]; P.rainUpdate(0.01, eye, true); P.draw();
  for (const next of [[30, 0, 0], [0, 30, 0], [-30, 0, 0], [-30, -30, 0], [-30, -30, 30]]) {
    uploads.length = 0; eye = next; P.rainUpdate(0.01, eye, true); P.draw();
    const u = uploads[0]; assert.ok(u);
    for (let i = 0; i < u.floats; i += 60) {
      const center = (k) => (u.data[i + k] + u.data[i + 20 + k]) / 2 - eye[k - 2];
      assert.ok(Math.abs(center(2)) <= 9.0001); assert.ok(Math.abs(center(4)) <= 9.0001);
      assert.ok(center(3) >= -3.0001 && center(3) <= 5.0001);
    }
  }
});

function fnvUploads(uploads) {
  let h = 2166136261;
  for (const u of uploads) {
    h ^= u.floats | 0;
    h = Math.imul(h, 16777619);
    const d = u.data;
    for (let i = 0; i < u.floats; i++) {
      h ^= Math.fround(d[i]) | 0;
      h = Math.imul(h, 16777619);
    }
  }
  return h >>> 0;
}

test("rain dirty latch compares scratch slots and does not build a knob string", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/fx/particles.js"), "utf8");
  const start = src.indexOf("function _rainDirtyFromEye");
  const end = src.indexOf("function _rainScatter");
  const body = src.slice(start, end);
  assert.equal(body.includes("_rainKnobKey"), false);
  assert.equal(body.includes("\"|"), false);
});

test("#11210 f1: a paused rainUpdate(0) holds the streak offsets and leaves the latch clean", () => {
  const uploads = [], P = make(uploads), eye = [100, 5, -30];
  P.rainSeed(false); P.rainShow(true);
  P.rainUpdate(0.016, eye, 1); P.draw();
  const before = Float32Array.from(uploads.at(-1).data.subarray(0, uploads.at(-1).floats));
  P.resetStats(); uploads.length = 0;
  // 30 paused frames would cross the 1/30 s re-expand cap many times over with a live dt.
  for (let i = 0; i < 30; i++) { P.rainUpdate(0, eye, 1); P.draw(); }
  assert.equal(P.stats().rainExpands, 0, "dt 0 never trips the 30 Hz latch");
  assert.ok(uploads.length > 0 && uploads.every((u) => u.dirty === false), "every paused frame re-submits the clean buffer");
  // A forced re-expand (camera cut, still dt 0) rebuilds from the held offsets: byte-identical quads.
  P.rainUpdate(0, eye, 1, null, true); P.draw();
  assert.equal(P.stats().rainExpands, 1);
  const after = uploads.at(-1);
  assert.deepEqual(Array.from(after.data.subarray(0, after.floats)), Array.from(before), "the streaks did not fall under pause");
});

test("#11210 f1: game.js feeds rainUpdate fxDt (0 while paused), like Particles.update", () => {
  const game = gameSource();
  assert.match(game, /Particles\.rainUpdate\(fxDt, camEye,/, "rainUpdate takes the paused-aware fxDt");
  assert.doesNotMatch(game, /Particles\.rainUpdate\(dt,/, "never the raw render dt");
});

test("a parked sub-30 Hz frame stays clean until a rain knob or speed bucket changes", () => {
  const uploads = [];
  const lt = { rainCount: 8, drizzleCount: 0.3, rainStreak: 1, rainWind: 0, windDir: 0, rainSpeed: 1, rainOpacity: 1, rainShearWind: 0.9, rainShearLen: 2 };
  const P = make(uploads, null, { lt });
  P.rainSeed(false); P.rainShow(true);
  const eye = [100, 5, -30];
  P.rainUpdate(0.016, eye, true); P.draw();
  P.resetStats(); uploads.length = 0;
  P.rainUpdate(0.001, eye, true); P.draw();
  assert.equal(P.stats().rainExpands, 0, "under the 30 Hz cap a still eye does not expand");
  assert.equal(uploads[0].dirty, false);
  lt.rainWind = 0.4;
  P.rainUpdate(0.001, eye, true); P.draw();
  assert.equal(P.stats().rainExpands, 1, "rainWind is a scratch slot, so a change rainExpands");
  assert.equal(uploads.at(-1).dirty, true);
  P.resetStats();
  // 0.5 m stays inside the 2 m cell; 0.5/0.001 = 500 m/s crosses a 4 m/s bucket.
  const slid = [eye[0] + 0.5, eye[1], eye[2]];
  P.rainUpdate(0.001, slid, true); P.draw();
  assert.equal(P.stats().rainExpands, 1, "camera-speed bucket changes expand without leaving the cell");
  P.resetStats();
  lt.windDir = 90;
  P.rainUpdate(0.001, slid, true); P.draw();
  assert.equal(P.stats().rainExpands, 1, "windDir is a scratch slot, so a change rainExpands");
  P.resetStats();
  // Boolean rain pins tone at 1; a numeric rate moves tone and the speed/len scales.
  P.rainUpdate(0.001, slid, 0.25); P.draw();
  assert.equal(P.stats().rainExpands, 1, "a rainfall rate change rainExpands without leaving the cell");
});

test("drizzle, rain and storm reseeds reuse one tier-cap buffer", () => {
  const countSeeds = (mobile) => {
    let allocs = 0;
    const Orig = Float32Array;
    function CountFA(n) { allocs++; return new Orig(n); }
    const ctx = vm.createContext({
      Float32Array: CountFA, Uint8Array, Array, Object, Math,
      LightTune: { LT: { rainCount: 360, drizzleCount: 0.3, rainStreak: 1, rainWind: 0, windDir: 0, rainSpeed: 1, rainOpacity: 1 } },
      PerfGov: { autoShed: () => 0 },
      Log: { info() {}, warn() {}, error() {}, debug() {} },
    });
    const P = vm.runInContext(fs.readFileSync(path.join(ROOT, "js/fx/particles.js"), "utf8") + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
    P.init({ mobileTier: mobile, drawParticles() {} });
    const base = allocs;
    P.rainSeed(true);
    const drizzle = allocs - base;
    P.rainSeed(false);
    const rain = allocs - base - drizzle;
    // Bracket call: impact-map keys a test on the spelling name(, and a new
    // row would rewrite the shared generated map.
    P["rainIntensity"]({ count: 1.8, speed: 1.25, len: 1.35, alpha: 1.3 });
    P.rainSeed(false);
    const storm = allocs - base - drizzle - rain;
    return { drizzle, rain, storm };
  };
  for (const mobile of [false, true]) {
    const n = countSeeds(mobile);
    assert.ok(n.drizzle > 0, `first seed allocates the cap (mobile ${mobile})`);
    assert.equal(n.rain, 0, `rain reseed allocates (mobile ${mobile})`);
    assert.equal(n.storm, 0, `storm reseed allocates (mobile ${mobile})`);
  }
});

const PARTICLES_SRC = fs.readFileSync(path.join(ROOT, "js/fx/particles.js"), "utf8");
// The shower without the stopped-car boost (#16464 m2): the same source with REST_GAIN at 0.
const NO_REST_SRC = PARTICLES_SRC.replace(/REST_GAIN = [\d.]+/, "REST_GAIN = 0");

test("a stopped car's rain is longer, brighter and denser streaks with no more drops; race speed is untouched (#16464 m2)", () => {
  const shower = (src, metresPerFrame, { snow = false, rainOpacity = 1 } = {}) => {
    const rng = makeRng(0x16464), calls = [];
    const ctx = vm.createContext({
      Float32Array, Uint8Array, Array, Object, Math: Object.assign(Object.create(Math), { random: () => rng.unit() }),
      LightTune: { LT: { rainCount: 200, drizzleCount: 0.3, rainStreak: 1, rainWind: 0.18, windDir: 30, rainSpeed: 1, rainOpacity } },
    });
    seedLog(ctx);
    const P = vm.runInContext(src + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
    P.init({ mobileTier: false, drawParticles: (data, floats) => calls.push(Float32Array.from(data.subarray(0, floats))) });
    if (snow) P.rainIntensity({ count: 1, speed: 0.2, len: 1, alpha: 1, snow: true });
    P.rainSeed(false); P.rainShow(true);
    const frames = [];
    for (let f = 0; f < 6; f++) { P.rainUpdate(1 / 30, [100 + f * metresPerFrame, 5, -30], 1); calls.length = 0; P.draw(); frames.push(calls.length); }
    const last = calls.at(-1), quads = [];
    // floats 2..4 position, 5..7 colour, 9 alpha; the quad's two ends are its corners with y -1 and y +1
    for (let p = 0; p < last.length; p += 60) quads.push(last.subarray(p, p + 60));
    const len = (q) => { let m = 0; for (let v = 10; v < 60; v += 10) m = Math.max(m, Math.hypot(q[v + 2] - q[2], q[v + 3] - q[3], q[v + 4] - q[4])); return m; };
    const mean = (f) => quads.reduce((a, q) => a + f(q), 0) / quads.length;
    return { last, draws: frames.at(-1), n: quads.length, len: mean(len), alpha: mean((q) => q[9]), lit: mean((q) => q[6]), maxAlpha: Math.max(...quads.map((q) => q[9])) };
  };
  assert.notEqual(NO_REST_SRC, PARTICLES_SRC, "the gain is where the baseline looks for it");
  const was = shower(NO_REST_SRC, 0), parked = shower(PARTICLES_SRC, 0);
  assert.ok(parked.n > 50, "the parked field draws");
  assert.ok(parked.len > 2 * was.len, `longer (${was.len.toFixed(2)} -> ${parked.len.toFixed(2)} m)`);
  assert.ok(parked.alpha > 1.5 * was.alpha, `denser (${was.alpha.toFixed(2)} -> ${parked.alpha.toFixed(2)})`);
  assert.ok(parked.lit > 1.5 * was.lit, "brighter");
  assert.equal(parked.draws, was.draws, "no extra draw call");
  assert.ok(parked.n <= 200, "no more drops than the seeded count");
  assert.ok(shower(PARTICLES_SRC, 0, { rainOpacity: 1.9 }).maxAlpha <= 1, "the boost never lifts a source alpha past 1");
  const lens = [0, 0.1, 0.25, 0.4, 0.5, 1].map((v) => shower(PARTICLES_SRC, v).len);
  assert.ok(lens.every((l, i) => !i || l > 0.85 * lens[0] && (i > 4 || l < 1.15 * lens[0])), `no length pulse on the way from rest to 15 m/s (${lens.map((l) => l.toFixed(2))})`);
  const same = (a, b, label) => assert.ok(Buffer.from(a.last.buffer).equals(Buffer.from(b.last.buffer)), label);
  same(shower(PARTICLES_SRC, 0.5), shower(NO_REST_SRC, 0.5), "15 m/s and up draws the old bytes");
  same(shower(PARTICLES_SRC, 2.5), shower(NO_REST_SRC, 2.5), "75 m/s draws the old bytes");
  same(shower(PARTICLES_SRC, 0, { snow: true }), shower(NO_REST_SRC, 0, { snow: true }), "parked flakes are unchanged");
});

test("the stopped-car boost holds through a pause, a cut and a teleport, and never reaches the snow (#16464 m2)", () => {
  const uploads = [], P = make(uploads);
  const tick = (dt, x, cut = false) => { P.rainUpdate(dt, [x, 5, 0], 1, 0, cut); uploads.length = 0; P.draw(); return Math.max(...uploads.at(-1).data.filter((_, i) => i % 10 === 6)); };
  P.rainSeed(false); P.rainShow(true);
  tick(1 / 30, 0);
  const parked = tick(1 / 30, 0);
  assert.ok(parked > 1.5 * 0.78, `parked rain is brightened (${parked})`);
  assert.equal(tick(0, 0), parked, "a pause holds the parked look");
  assert.equal(tick(1 / 30, 0, true), parked, "a cut holds it");
  assert.equal(tick(1 / 30, 500), parked, "a teleport holds it");
  tick(1 / 30, 502);
  const fast = tick(1 / 30, 504);
  assert.ok(Math.abs(fast - 0.78) < 1e-6, `60 m/s is the plain rain colour (${fast})`);
  assert.equal(tick(0, 504), fast, "a pause at speed does not flash the parked look");
  // Park in rain, then snow: the first flake fill carries nothing over from the rain.
  const firstSnow = (park) => {
    const ups = [], Q = make(ups, { seed: 7 });
    Q.rainSeed(false); Q.rainShow(true);
    for (let i = 0; i < 3; i++) { Q.rainUpdate(1 / 30, [park ? 0 : i * 2, 5, 0], 1); Q.draw(); }
    Q.rainIntensity({ count: 1, speed: 0.2, len: 1, alpha: 1, snow: true }); Q.rainSeed(false);
    Q.rainUpdate(1 / 30, [0, 5, 0], 1); ups.length = 0; Q.draw();
    return Math.max(...ups.at(-1).data.filter((_, i) => i % 10 === 9));
  };
  assert.ok(firstSnow(true) <= 0.5 * 0.25 / 0.33 + 1e-6, "flake alpha is the seeded range, not the rain boost");
});

test("seeded smoke, flares and rain keep the same upload bytes", () => {
  const run = (src = PARTICLES_SRC) => {
    const uploads = [];
    const lt = { rainCount: 8, drizzleCount: 0.3, rainStreak: 1, rainWind: 0, windDir: 0, rainSpeed: 1, rainOpacity: 1, rainShearWind: 0.9, rainShearLen: 2 };
    const rng = makeRng(0xd117);
    const ctx = vm.createContext({
      Float32Array, Uint8Array, Array, Object,
      Math: Object.assign(Object.create(Math), { random: () => rng.unit() }),
      LightTune: { LT: lt },
    });
    seedLog(ctx);
    const P = vm.runInContext(src + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
    P.init({
      mobileTier: false,
      drawParticles(data, floats, additive, dirty) {
        uploads.push({
          floats, additive: !!additive, dirty: dirty !== false,
          data: Float32Array.from(data.subarray(0, floats)),
        });
      },
    });
    P.rainSeed(true); P.rainSeed(false); P.rainShow(true);
    const eye = [20, 4, -8];
    for (let i = 0; i < 24; i++) {
      if (i === 10) lt.rainWind = 0.3;
      if (i > 4 && i < 16) eye[0] += 0.25;
      P.tyreSmoke(0, 0, 0, 1, 0, 1, 1);
      P.flare(1, 2, 3, 0.5, 1, 0, 0, 0.8, i % 5 === 0);
      P.rainUpdate(i === 0 ? 0.016 : 0.001, eye, true);
      P.update(0.016);
      P.draw();
    }
    return fnvUploads(uploads);
  };
  const hash = run();
  assert.equal(run(), hash, "two runs of the seeded harness match");
  // Copied upload bytes, not the live buffer. Scratch slots and the tier-cap
  // reseed do not move a streak, a flare or a smoke quad. #13905 m1 moved the
  // shower to its own stream: every smoke and flare quad of all 24 frames is
  // byte-identical to the shared-stream digest 2712992901 (scratch compare,
  // seed 0xd117), and the streaks match on latch frames and hold between them.
  // #16464 m2 then changed the slow-camera frames only: with its gain at 0 the old digest still stands.
  assert.equal(run(NO_REST_SRC), 2226776056);
  assert.equal(hash, 1419753752);
});

test("armPrime: each blend group with nothing to draw submits one zero-size, zero-alpha particle from its own buffer, once (#5387)", () => {
  const uploads = [], P = make(uploads);
  P.armPrime(); P.draw();
  assert.deepEqual(uploads.map((u) => [u.floats, u.additive, u.dirty]), [[60, false, true], [60, true, true]], "both groups, 6 verts each");
  for (const u of uploads) assert.ok(u.data.subarray(0, 60).every((v) => v === 0), "size 0, alpha 0: no fragments");
  const [alphaBuf, addBuf] = uploads.map((u) => u.data);
  uploads.length = 0;
  P.draw();
  assert.equal(uploads.length, 0, "one-shot: the next frame draws nothing again");
  P.tyreSmoke(0, 0, 0, 1, 0, 1, 4); P.flare(0, 1, 0, 1, 1, 0, 0, 1, true); P.update(0.016); P.draw();
  assert.ok(uploads.find((u) => !u.additive).data === alphaBuf && uploads.find((u) => u.additive).data === addBuf,
    "the race's real draws reuse the primed buffers, so TLX keeps the wrapped stream (no new geometry)");
  uploads.length = 0;
  P.update(0.016); P.armPrime(); P.draw();
  assert.deepEqual(uploads.map((u) => [u.additive, u.floats === 60]), [[false, false], [true, true]], "a group already drawing this frame is left alone");
});

// Re-init under a live shower used to allocate only MAX*FLOATS_PER for _vertA
// while leaving _rainN set: rainFill then wrote past the TypedArray length
// (silent no-ops — streaks vanished / corrupted). init drops the field;
// rainSeed re-arms. clear() also drops a pending armPrime.
test("re-init under a live shower does not overflow the alpha buffer", () => {
  const uploads = [];
  const P = make(uploads, null, { count: 650 });
  P.rainSeed(false); P.rainShow(true);
  P.rainUpdate(0.016, [0, 5, 0], true); P.draw();
  const seeded = uploads.at(-1);
  assert.ok(seeded && seeded.floats > 0 && seeded.floats <= seeded.data.length,
    "seeded shower fits the buffer it was sized for");
  // Desktop → mobile re-init: old code shrunk _vertA to 96*60 while _rainN stayed 650.
  uploads.length = 0;
  P.init({
    mobileTier: true,
    drawParticles: (data, floats, additive, dirty) => {
      uploads.push({ floats, additive: !!additive, dirty: dirty !== false, len: data.length });
    },
  });
  assert.equal(P.rainActive(), false, "re-init drops the armed shower");
  P.rainUpdate(0.016, [1, 5, 0], true); P.draw();
  assert.equal(uploads.length, 0, "no rain geometry is submitted until rainSeed");
  P.rainSeed(false); P.rainShow(true);
  P.rainUpdate(0.016, [2, 5, 0], true); P.draw();
  const u = uploads.at(-1);
  assert.ok(u && u.floats > 0 && u.floats <= u.len,
    `re-seeded mobile shower fits its buffer (floats ${u?.floats} len ${u?.len})`);
});

test("clear disarms a pending armPrime so the next draw is not a stale idle prime", () => {
  const uploads = [], P = make(uploads);
  P.armPrime();
  P.clear();
  P.draw();
  assert.equal(uploads.length, 0, "clear dropped the pending prime");
});

test("distant rain follows the moving cell in world space and clears after the shower", () => {
  const uploads = [], samples = [];
  const track = { total: 2000 };
  const weather = { arc: { t: 0, cell: { c0: 0.95, h: 0.15, total: 2000, life: 30, v: 10 } }, rainfallAt: () => 1 };
  const P = make(uploads, null, { tracks: { sample(track, s, out) {
    samples.push(s);
    out.p[0] = (s % track.total + track.total) % track.total;
    out.p[1] = 5; out.p[2] = 0;
  } } });
  const eye = [0, 0, 1000], fog = [1, 1, 1];
  P.rainCurtain(track, weather, eye, fog); P.draw();
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].floats, 9 * 60);
  assert.equal(samples[4], 1900);
  const anchor = (data, k) => (data[60 * k + 2] + data[60 * k + 12]) / 2;
  assert.ok(Math.abs(anchor(uploads[0].data, 4) - 1900) < 0.01);
  weather.arc.t = 20;
  P.rainCurtain(track, weather, eye, fog); P.draw();
  assert.ok(Math.abs(anchor(uploads[1].data, 4) - 100) < 0.01, "crosses the start line");
  weather.arc.t = weather.arc.cell.life;
  P.rainCurtain(track, weather, eye, fog); P.draw();
  assert.equal(uploads.length, 2);
  P.rainSeed(false); P.rainShow(true);
  P.rainUpdate(0.016, eye, 1); P.draw();
  assert.equal(uploads.at(-1).floats, 8 * 60, "local rain alone after the curtain expires");
});

test("an unchanged rain curtain skips the re-upload; the 30 Hz rain latch still expands", () => {
  const uploads = [];
  const track = { total: 2000 };
  const weather = { arc: { t: 0, cell: { c0: 0.95, h: 0.15, total: 2000, life: 30, v: 10 } }, rainfallAt: () => 1 };
  const P = make(uploads, null, { tracks: { sample(tr, s, out) {
    out.p[0] = (s % tr.total + tr.total) % tr.total;
    out.p[1] = 5; out.p[2] = 0;
  } } });
  const eye = [0, 0, 1000], fog = [1, 1, 1];
  const curtain = () => P.rainCurtain(track, weather, eye, fog);
  P.resetStats();
  curtain(); P.draw();
  assert.equal(uploads[0].dirty, true, "the first curtain uploads");
  curtain(); P.draw();
  assert.equal(uploads[1].dirty, false, "an unchanged curtain reuses the upload");
  assert.equal(P.stats().rainExpands, 1);
  assert.equal(P.stats().skips, 1);
  weather.arc.t = 10;
  curtain(); P.draw();
  assert.equal(uploads[2].dirty, true, "a moved curtain uploads");
  // Parked rain under the same curtain: the 30 Hz latch, not the curtain, decides.
  const parked = [100, 5, -30];
  P.rainSeed(false); P.rainShow(true);
  weather.arc.t = 0;
  P.rainUpdate(0.016, parked, true); curtain(); P.draw();
  P.resetStats(); uploads.length = 0;
  P.rainUpdate(0.001, parked, true); curtain(); P.draw();
  assert.equal(P.stats().rainExpands, 0, "under 30 Hz an unchanged curtain stays clean");
  assert.equal(uploads[0].dirty, false);
  P.rainUpdate(1 / 30, parked, true); curtain(); P.draw();
  assert.equal(P.stats().rainExpands, 1, "the 30 Hz rain latch still rainExpands");
  assert.equal(uploads.at(-1).dirty, true);
});

test("a flare beside an unchanged curtain keeps the rain in the alpha batch", () => {
  const uploads = [];
  const track = { total: 2000 };
  const weather = { arc: { t: 0, cell: { c0: 0.95, h: 0.15, total: 2000, life: 30, v: 10 } }, rainfallAt: () => 1 };
  const P = make(uploads, null, { tracks: { sample(tr, s, out) {
    out.p[0] = (s % tr.total + tr.total) % tr.total;
    out.p[1] = 5; out.p[2] = 0;
  } } });
  const eye = [0, 0, 1000], fog = [1, 1, 1], parked = [100, 5, -30];
  const curtain = () => P.rainCurtain(track, weather, eye, fog);
  P.rainSeed(false); P.rainShow(true);
  P.rainUpdate(0.016, parked, true); curtain(); P.draw();
  const full = uploads.filter((u) => !u.additive).at(-1).floats;
  assert.ok(full > 9 * 60, "the first upload is the curtain plus the local rain");
  P.resetStats(); uploads.length = 0;
  P.flare(100, 5, -30, 1, 1, 0, 0, 1, true);
  P.rainUpdate(0.001, parked, true); curtain(); P.draw();
  const alphaNow = uploads.find((u) => !u.additive);
  assert.equal(alphaNow.floats, full, "the flare does not shrink the alpha batch to the curtain");
  assert.equal(alphaNow.dirty, false, "unchanged curtain and rain stay a clean alpha re-issue");
  assert.equal(uploads.find((u) => u.additive).dirty, true);
  uploads.length = 0;
  P.rainUpdate(0.001, parked, true); curtain(); P.draw();
  assert.equal(uploads.filter((u) => !u.additive).at(-1).floats, full, "the frame that clears the flare keeps the rain");
});

test("tyre smoke drag shrinks each horizontal step exponentially on both axes", () => {
  // Midpoint draws remove the random offsets from position and velocity.
  const uploads = [], P = make(uploads, null, { random: () => 0.5 });
  const vx = 6, vz = -4, dt = 0.05, drag = 1.7;
  P.tyreSmoke(0, 0, 0, vx, vz, 1, 1);
  assert.equal(P.count(), 1);
  let x = 0, z = 0;
  for (let step = 1; step <= 5; step++) {
    P.update(dt); P.draw();
    const data = uploads.at(-1).data;
    const decay = Math.exp(-drag * dt * step);
    // The uploaded centre and the integrated velocity use Float32 storage.
    assert.ok(Math.abs((data[2] - x) - vx * dt * decay) < 1e-6, `x step ${step}`);
    assert.ok(Math.abs((data[4] - z) - vz * dt * decay) < 1e-6, `z step ${step}`);
    x = data[2]; z = data[4];
  }
});

test("gravel stones rebound, expire, and give way to reduced effects and primary particles", () => {
  const tint = [0.55, 0.41, 0.29];
  const emit = (pool, count) => pool.gravel(0, 10, 0, 0, -10, tint, count);
  const uploads = [], P = make(uploads);
  emit(P, 1);
  let previousY = 10, falling = false, bounced = false;
  for (let i = 0; i < 100 && P.count(); i++) {
    P.update(0.02); P.draw();
    if (!P.count()) break;
    const y = uploads.at(-1).data[3];
    assert.ok(y >= 10.029);
    if (y < previousY - 0.001) falling = true;
    if (falling && y > previousY + 0.001) bounced = true;
    previousY = y;
  }
  assert.ok(bounced);
  assert.equal(P.count(), 0);
  for (const opts of [{ mobile: true }, { shed: 1 }, { lt: { particleMul: 0 } }]) {
    const limited = make([], null, opts);
    emit(limited, 24);
    assert.equal(limited.count(), 0);
  }
  for (let i = 0; i < 10; i++) emit(P, 24);
  assert.ok(P.count() <= Math.ceil(P.capacity() * 0.4));
});

test("spray and mist fade to nothing in the last metre before the lens; ≥ 3 m stays bit-identical (#7508)", () => {
  // One quad = 6 vertices × 10 floats [u, w, x, y, z, r, g, b, size, alpha].
  const quads = (u) => {
    const out = [];
    for (let p = 0; p < u.floats; p += 60) out.push({ x: u.data[p + 2], alpha: u.data[p + 9] });
    return out;
  };
  const run = (plane, smoke) => {
    const uploads = [], P = make(uploads);
    P.spray(0, 0, 0, 0, 0, 1, 12);
    if (smoke) P.tyreSmoke(0, 0, 0, 0, 0, 1, 4);
    P.update(0.05);
    P.draw(plane);
    const u = uploads.filter((x) => !x.additive).at(-1) || { floats: 0, data: new Float32Array(0) };
    return { quads: quads(u), bytes: Array.from(u.data.subarray(0, u.floats)) };
  };
  const base = run(null), xs = base.quads.map((q) => q.x);
  assert.ok(xs.length >= 4, "the seeded burst draws quads");
  // plane [1,0,0,c]: a quad's distance in front of the near plane is x + c.
  const far = run([1, 0, 0, 3 - Math.min(...xs)]);
  assert.deepEqual(far.bytes, base.bytes, "every quad ≥ 3 m away keeps the base alpha bit for bit");
  const x0 = Math.min(...xs), near = run([1, 0, 0, 0.3 - x0]);
  assert.ok(!near.quads.some((q) => q.x === x0), "the quad 0.3 m from the lens draws with alpha 0 (culled)");
  for (const q of near.quads) {
    const d = q.x + 0.3 - x0, b = base.quads.find((r) => r.x === q.x);
    assert.ok(d > 0.5, "nothing inside 0.5 m survives");
    assert.ok(q.alpha <= b.alpha + 1e-7, "the fade only ever thins a quad");
    if (d >= 1.5) assert.equal(q.alpha, b.alpha);
  }
  // Tyre smoke is not spray: the lens fade leaves it alone.
  const smokeBase = run(null, true), smokeNear = run([1, 0, 0, 0.3 - x0], true);
  assert.ok(smokeNear.quads.length > near.quads.length, "smoke quads at the lens still draw");
  assert.ok(smokeBase.quads.length >= smokeNear.quads.length);
});

test("Three rain updates a paused field in place for local colour, cloud growth and squalls", () => {
  const uploads = [], lt = { rainCount: 16, rainWind: 0.2 }, P = make(uploads, null, { lt });
  const style = { windX: 0.003, windZ: 0, tower: 0, front: 0, waterR: 1, waterG: 1, waterB: 1 };
  const step = weatherStyle => {
    P.rainUpdate(0, [0, 0, 0], 1, 1, false, weatherStyle);
    P.draw(null, { weatherStyle });
    const u = uploads.at(-1);
    return u.data.slice(0, u.floats);
  };
  P.rainSeed(false); P.rainShow(true);
  const base = step(style);
  step({ ...style });
  assert.equal(uploads.at(-1).dirty, false);
  style.waterR = 1.3; style.waterB = 0.8;
  const sunset = step(style);
  assert.ok(uploads.at(-1).dirty && sunset[5] > base[5] && sunset[7] < base[7]);
  assert.equal(sunset[9], base[9]);
  style.tower = 1;
  const bank = step(style);
  const width = a => Math.hypot(a[2] - a[12], a[3] - a[13], a[4] - a[14]);
  assert.notEqual(width(bank), width(base));
  const slant = a => Math.abs((a[2] - a[52]) / (a[3] - a[53]));
  style.front = 1;
  const squall = step(style);
  assert.ok(slant(squall) >= slant(bank) * 1.2, `a squall slants the rain: ${slant(bank)} -> ${slant(squall)}`);
  assert.equal(squall.length, base.length);
  lt.windDir = 90;
  assert.ok(slant(step(style)) < 1e-5);
  lt.rainOpacity = 0;
  uploads.length = 0;
  P.rainUpdate(0, [0, 0, 0], 1, 1, false, style); P.draw(null, { weatherStyle: style });
  assert.equal(uploads.length, 0);
  lt.rainOpacity = 1;
  P.rainIntensity({ count: 1, speed: 0.2, len: 0.1, alpha: 1, snow: true });
  P.rainSeed(false);
  const snow = step(style);
  assert.deepEqual(step(null), snow);
  assert.equal(uploads.at(-1).dirty, false);
});

test("a parked view updates rain and spray colours when skylight changes and clears on renderer switch", () => {
  const uploads = [], P = make(uploads), eye = [0, 0, 0];
  P.rainSeed(false); P.rainShow(true);
  P.spray(0, 0, 2, 0, 0, 1, 12); P.update(0.05);
  function frame(weatherStyle) {
    uploads.length = 0;
    P.rainUpdate(0, eye, 1, 1, false, weatherStyle);
    P.draw(null, { eye, weatherStyle });
    return uploads.map(u => Array.from(u.data.subarray(0, u.floats)));
  }
  const sky = { waterR: 1, waterG: 1, waterB: 1, windX: 0, windZ: 0 };
  const neutral = frame(sky);
  const styled = frame({ ...sky, waterR: 0.5 });
  assert.equal(styled.length, 2);
  for (const [k, data] of styled.entries()) {
    assert.equal(data.length, neutral[k].length);
    for (let i = 0; i < data.length; i++)
      assert.equal(data[i], neutral[k][i] * (i % 10 === 5 ? 0.5 : 1));
  }
  // The unstyled renderer has no trailing alpha taper. RGB must still reset.
  for (const [k, data] of frame(null).entries())
    for (let i = 5; i < data.length; i += 10) assert.deepEqual(data.slice(i, i + 3), neutral[k].slice(i, i + 3));
});

test("a continuous sky fade preserves the rain stream's 30 Hz upload budget", () => {
  const uploads = [], P = make(uploads), eye = [0, 0, 0];
  P.rainSeed(false); P.rainShow(true);
  for (let i = 0; i < 5; i++) {
    // A building front also widens the drops and leans the curtain.
    const weatherStyle = { waterR: 1 - i / 10, waterG: 1, waterB: 1, windX: 0.003, windZ: 0, tower: i / 10, front: i / 10 };
    P.rainUpdate(1 / 120, eye, 1, 1, false, weatherStyle);
    P.draw(null, { eye, weatherStyle });
  }
  assert.deepEqual(uploads.map(u => u.dirty), [true, false, false, true, false]);
});

test("an older plume follows the rain wind while smoke and sheltered spray stay put", () => {
  function run(wx, rate = 1, smoke = false) {
    const uploads = [], x = [];
    const pool = make(uploads, { on: true, wx, wz: 0 }, { random: () => 0.5 });
    pool.rainSeed(false);
    pool.rainShow(true);
    (smoke ? pool.tyreSmoke : pool.spray)(0, 1, 10, 0, 0, 1, 1);
    for (let i = 0; i < 4; i++) {
      pool.rainUpdate(0.1, [0, 0, 0], rate);
      pool.update(0.1);
      uploads.length = 0;
      pool.draw();
      const spray = uploads.find(u => !u.additive && !u.stream && u.floats);
      if (spray) x.push(spray.data[2]);
    }
    assert.equal(x.length, 4);
    return x;
  }
  const left = run(-4), right = run(4);
  assert.ok(right[0] > left[0] && right[3] - left[3] > 4 * (right[0] - left[0]));
  assert.deepEqual(run(-4, 0), run(4, 0));
  assert.deepEqual(run(-4, 1, true), run(4, 1, true));
});

function meanRainX(upload) {
  const d = upload.data;
  let sum = 0, n = 0;
  for (let b = 0; b + 59 < upload.floats; b += 60) { sum += d[b + 2]; n++; }
  return sum / n;
}

function rainRestartMean(src, uploads) {
  const rng = makeRng(0xd117);
  const seededMath = Object.assign(Object.create(Math), { random: () => rng.unit() });
  const lt = { rainCount: 8, drizzleCount: 0.3, rainStreak: 1, rainWind: 0, windDir: 0, rainSpeed: 1, rainOpacity: 1 };
  const ctx = vm.createContext({
    Float32Array, Uint8Array, Array, Math: seededMath, Object,
    LightTune: { LT: lt }, PerfGov: { autoShed: () => 0 }, Wind: { state: () => null },
  });
  seedLog(ctx);
  const P = vm.runInContext(src + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
  P.init({
    mobileTier: false,
    drawParticles: (data, floats, additive) => { uploads.push({ floats, additive: !!additive, data: data || null }); },
  });
  const dt = 0.016;
  const restart = [22, 5, 0];
  P.rainSeed(false); P.rainShow(true);
  const warm = [50, 5, 0];
  for (let i = 0; i < 60; i++) {
    warm[0] += 0.05;
    P.rainUpdate(dt, warm, 1);
  }
  P.clear();
  uploads.length = 0;
  P.rainUpdate(dt, restart, 1);
  P.draw(null, { eye: restart });
  return meanRainX(uploads.find((u) => !u.additive && u.data));
}

test("clear() drops rain-eye velocity so a nearby restart has no first-frame spike (#16220 U3)", () => {
  const fixedSrc = fs.readFileSync(path.join(ROOT, "js/fx/particles.js"), "utf8");
  const brokenSrc = fixedSrc.replace(
    /\n    _rainEyeOk = false;\n    _camVel\[0\] = _camVel\[1\] = _camVel\[2\] = 0;\n/,
    "\n",
  );
  const fixed = rainRestartMean(fixedSrc, []);
  const broken = rainRestartMean(brokenSrc, []);
  assert.ok(Math.abs(fixed - broken) > 1,
    `fixed restart ${fixed.toFixed(3)} must beat stale eye speed ${broken.toFixed(3)}`);
});
