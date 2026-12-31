/* THE BLENDER CREW CLIPS (js/garage/crew-choreo.js) and the in-race pit crew
 * (js/garage/pit-crew.js).
 *  - the runtime key tables are the current Blender source's export;
 *  - at least three new ENTER and three new LEAVE crews, chosen per visit by
 *    MIX (the same playback always reads the same crew, the next one moves on);
 *  - no crew member ever stands in the car's swept path, in or out, either way
 *    round the lane;
 *  - the pit clip is a pure function of PitLane.stopAnim's u: its steps sit on
 *    stopAnim's own boundaries, the tyre men's hands ride the wheel slide, and
 *    drawing it touches neither the car nor the stop's clock.
 *
 * Run: node --test tests/unit/garage-crew-choreo.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const FILES = ["js/core/mat4.js", "js/track/core/geom.js", "js/track/core/pit.js", "js/garage/scene-prims.js", "js/garage/crew-draw.js",
  "js/garage/crew-motion.js", "js/garage/crew-service.js", "js/garage/garage-data.js", "js/garage/crew-choreo.js", "js/garage/scene-crew.js", "js/garage/pit-crew.js", "js/garage/arrival.js"];
function load(extra = {}, files = FILES) {
  const draws = [], meshes = [];
  const gfx = { createMesh: (d) => { const mesh = { n: d.pos.length }; meshes.push(mesh); return mesh; }, freeMesh() {}, draw: (mesh, m) => draws.push({ mesh, m: Array.from(m) }) };
  const ctx = vm.createContext({ Math, Object, Array, Number, Float32Array, WeakMap, Map, String, Log: { info() {}, warn() {} }, ...extra });
  for (const f of files) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const get = (n) => vm.runInContext(n, ctx, { filename: "garage-crew-choreo:get" });
  get("GarageCrew").init(gfx);
  // CLIPS: the lazy key tables (js/garage/garage-data.js) when loaded, the eager index's entries otherwise.
  const Data = get("typeof GarageData !== 'undefined' ? GarageData : null");
  return { Motion: get("GarageCrewMotion"), Body: get("GarageCrewDraw.body"), Choreo: get("GarageCrewChoreo"), Data, CLIPS: Data ? Data.CLIPS : {}, Crew: get("GarageCrew"), Arrival: get("GarageArrival"), Pit: get("PitCrewAnim"), Prims: get("GaragePrims"), gfx, draws, meshes };
}

test("runtime key tables match the current Blender authoring source", () => {
  const digest = createHash("sha256").update(read("tools/gen/blender/crew-choreo.py")).update(read("tools/gen/blender/crew-actions.json")).digest("hex");
  assert.ok(read("js/garage/garage-data.js").includes("Source SHA256: " + digest),
    "regenerate: blender -b --python tools/gen/blender/crew-choreo.py -- --output-dir artifacts/crew-choreo --write-runtime");
});

test("three or more new crews each way, a pit clip, and well-formed key tables", () => {
  const { Choreo, CLIPS } = load();
  assert.ok(Choreo.IDS.in.length >= 3, "enter variants: " + Choreo.IDS.in);
  assert.ok(Choreo.IDS.out.length >= 3, "leave variants: " + Choreo.IDS.out);
  assert.deepEqual(Array.from(Choreo.IDS.pit), ["pit"]);
  for (const [id, clip] of Object.entries(CLIPS)) {
    assert.ok(clip.actors.length > 0 && clip.len > 0 && clip.label, id);
    for (const a of clip.actors) for (const [k, keys] of Object.entries(a.ch)) {
      assert.ok(keys.length >= 2 && keys.length % 2 === 0, `${id}.${k}`);
      for (let i = 0; i < keys.length; i++) assert.ok(Number.isFinite(keys[i]), `${id}.${k}[${i}]`);
      for (let i = 2; i < keys.length; i += 2) assert.ok(keys[i] > keys[i - 2], `${id}.${k} keys ascend`);
    }
  }
});

test("value() is Blender's SINE ease-in-out between keys, linear when baked, held outside", () => {
  const { Choreo } = load(), k = [1, 0, 3, 2];
  assert.equal(Choreo.value(k, 0, 0), 0); assert.equal(Choreo.value(k, 9, 0), 2);
  assert.ok(Math.abs(Choreo.value(k, 2, 0) - 1) < 1e-12, "midpoint");
  assert.ok(Math.abs(Choreo.value(k, 1.5, 0) - 2 * (1 - Math.cos(Math.PI * 0.25)) / 2) < 1e-12, "eased quarter");
  assert.ok(Math.abs(Choreo.value(k, 1.5, 1) - 0.5) < 1e-12, "linear quarter");
});

test("MIX rotates every crew each way and never repeats a crew on consecutive visits", () => {
  const { Choreo } = load();
  for (const dir of ["in", "out"]) {
    const list = Choreo.MIX[dir], seen = new Set();
    for (let n = 0; n < list.length * 2; n++) {
      const id = Choreo.pick(dir, n); seen.add(id);
      assert.notEqual(id, Choreo.pick(dir, n + 1), `${dir} visit ${n}`);
    }
    assert.equal(seen.size, list.length, dir);
    for (const id of Choreo.IDS[dir]) assert.equal(new Set(list).has(id), Choreo.CLIPS[id].mix !== false, `${id} in the ${dir} rotation unless mix is false`);
    assert.equal(Choreo.pick(dir, -1), list[list.length - 1], "a negative count wraps");
  }
});

test("MIX keeps the shipped rotation; AFTER THE RACE crews are never dealt", () => {
  const { Choreo } = load();
  assert.deepEqual(Array.from(Choreo.MIX.in), ["current", "marshal", "inspect", "debrief", "service"]);
  assert.deepEqual(Array.from(Choreo.MIX.out), ["current", "sendoff", "pushout", "check", "service"]);
  for (let n = 0; n < 40; n++) assert.ok(!Choreo.CLIPS[Choreo.pick("in", n)]?.result, `visit ${n} deals an ordinary crew`);
});

test("one playback reads one crew; the next playback takes the next one", () => {
  const store = new Map();
  const localStorage = makeStorage(store);
  const { Arrival, Choreo } = load({ localStorage });
  const a = Arrival.settings({}), b = Arrival.settings({});
  assert.equal(a.enterCrew, "mix", "MIX is the default");
  const first = Arrival.crewFor(a, "in");
  for (let i = 0; i < 5; i++) assert.equal(Arrival.pose(i, a, true).crew, first, "pose");
  assert.equal(Arrival.duration(a, "in"), Arrival.DURATION + Choreo.extra(first), "duration sees the same crew");
  assert.notEqual(Arrival.crewFor(b, "in"), first, "a fresh playback moves on");
  assert.equal(store.get("apex26.crewVisit"), "2", "the visit count persists");
  // A reload carries on from the saved count.
  const again = load({ localStorage }).Arrival;
  assert.equal(again.crewFor(again.settings({}), "out"), Choreo.pick("out", 2));
});

test("settings accept each direction's own variants only", () => {
  const { Arrival, Choreo } = load();
  // A result clip (CLIPS[id].result) is timed on the AFTER THE RACE drive: never a pit-stop crew.
  for (const id of Choreo.IDS.in) assert.equal(Arrival.settings({ enterCrew: id }).enterCrew, Choreo.CLIPS[id].result ? "mix" : id);
  for (const id of Choreo.IDS.in) assert.equal(Arrival.settings({ homeCrew: id }).homeCrew, id, "AFTER-RACE CREW offers every arrival crew");
  for (const id of Choreo.IDS.out) assert.equal(Arrival.settings({ leaveCrew: id }).leaveCrew, id);
  assert.equal(Arrival.settings({ enterCrew: Choreo.IDS.out[0] }).enterCrew, "mix", "a leave crew cannot meet the car");
  assert.equal(Arrival.settings({ leaveCrew: "pit" }).leaveCrew, "mix");
  for (const id of Choreo.IDS.out) assert.equal(Arrival.duration(Arrival.settings({ leaveCrew: id }), "out"), Arrival.OUT_DURATION + Choreo.extra(id));
});

test("every crew picker option, static or filled from the clips, is a crew the settings accept", () => {
  const { Arrival, Choreo } = load({ document: { createElement: () => ({}) } }), html = read("index.html");
  // A select with the DOM's add(option, before) and its options list.
  const select = (inner) => {
    const options = [...inner.matchAll(/value="([^"]+)"/g)].map((x) => ({ value: x[1] }));
    return { value: "", options, onchange: null,
      add: (o, before) => options.splice(typeof before === "number" ? before : before ? options.indexOf(before) : options.length, 0, o) };
  };
  const els = {};
  for (const id of ["ga-crew-in", "ga-crew-out"]) els[id] = select(html.match(new RegExp(`<select id="${id}">(.*?)</select>`))[1]);
  const $ = (id) => els[id] || (els[id] = { value: "", checked: true, onchange: null, onclick: null, hidden: true });
  Arrival.bindSettings($, { get: () => null, set() {} });
  Arrival.bindSettings($, { get: () => null, set() {} });   // a second bind adds nothing twice
  for (const [id, key, dir] of [["ga-crew-in", "enterCrew", "in"], ["ga-crew-out", "leaveCrew", "out"]]) {
    const v = els[id].options.map((o) => o.value);
    assert.equal(v[0], "mix", `${id} leads with MIX`); assert.equal(v[v.length - 1], "none", `${id} ends with NO CREW`);
    for (const c of Choreo.IDS[dir]) assert.equal(v.filter((x) => x === c).length, Choreo.CLIPS[c].result ? 0 : 1, `${id} offers ${c} once (a result clip never)`);
    for (const x of v) assert.equal(Arrival.settings({ [key]: x })[key], x, `${id} ${x}`);
  }
});

// The car's footprint (centre, yaw; forward = (sin, cos)) against a body of radius r.
function inCar(px, pz, car, r = 0.25) {
  const c = Math.cos(car.yaw), s = Math.sin(car.yaw), dx = px - car.x, dz = pz - car.z;
  const along = dx * s + dz * c, across = dx * c - dz * s;
  return Math.abs(along) < 2.95 + r && Math.abs(across) < 1.0 + r;
}
test("no garage crew member stands in the car's path, either way round the lane", () => {
  const { Arrival, Choreo } = load(), out = Choreo.actors(12);
  for (const dir of ["in", "out"]) for (const id of Choreo.IDS[dir].filter((x) => !Choreo.CLIPS[x].result)) for (const angle of ["left", "right", "cut"]) {
    const cfg = Arrival.settings({ angle, [dir === "in" ? "enterCrew" : "leaveCrew"]: id }), end = Arrival.duration(cfg, dir);
    for (let t = 0; t <= end; t += 0.05) {
      const pose = (dir === "in" ? Arrival.pose : Arrival.poseOut)(t, cfg, true);
      assert.equal(pose.crew, id);
      const n = Choreo.sample(id, t, pose.side, out, t, true);
      for (let i = 0; i < n; i++) {
        const a = out[i];
        assert.ok(!inCar(a.x, a.z, pose), `${id} member ${i} inside the car at t=${t.toFixed(2)} (${angle}): ${a.x.toFixed(2)},${a.z.toFixed(2)} car ${pose.x.toFixed(2)},${pose.z.toFixed(2)}`);
        assert.ok(Math.abs(a.x) < 5.1 && a.z > -6.1 && a.z < 12, `${id} member ${i} inside the bay or apron at t=${t.toFixed(2)}`);
      }
    }
  }
});

// AFTER THE RACE result crews, played on the home sequence of their result.
const RESULT_CREWS = { celebrate: "win", applause: "podium", recover: "dnf", console: "finish" };
// Horizontal metres from an eye to a body standing at (x, z), the body a 0-1.8 m upright segment.
const eyeGap = (e, x, z) => Math.hypot(e[0] - x, e[2] - z, Math.max(0, e[1] - 1.8));
test("AFTER THE RACE crews: in-direction, result-timed, inside the bay, off the car and clear of every eye", () => {
  const { Arrival, Choreo, CLIPS } = load(), out = Choreo.actors(12);
  for (const [id, result] of Object.entries(RESULT_CREWS)) {
    const clip = CLIPS[id];
    assert.ok(clip && clip.dir === "in" && clip.result === result && clip.mix === false && clip.label, id);
    assert.ok(Choreo.IDS.in.includes(id), `${id} reads through the "in" path`);
    for (const angle of ["left", "right", "cut"]) {
      const cfg = Arrival.settings({ angle, homeCrew: id, result }), T = Arrival.timeline(cfg, "home"), end = Arrival.duration(cfg, "home");
      assert.ok(Math.abs(end - (T.base + clip.extra)) < 1e-9 && Math.abs(clip.len - end) < 2e-3, `${id}: the clip spans the home sequence (${clip.len} vs ${end})`);
      for (let t = 0; t <= end; t += 0.05) {
        const pose = Arrival.poseHome(t, cfg, true);
        assert.equal(pose.crew, id);
        const n = Choreo.sample(id, t, pose.side, out, t, true);
        for (let i = 0; i < n; i++) {
          const a = out[i], at = `${id} member ${i} t=${t.toFixed(2)} (${angle}) at ${a.x.toFixed(2)},${a.z.toFixed(2)}`;
          assert.ok(!inCar(a.x, a.z, pose), `${at}: inside the car ${pose.x.toFixed(2)},${pose.z.toFixed(2)}`);
          for (const [cam, e] of Object.entries(Arrival.CAMS)) assert.ok(eyeGap(e, a.x, a.z) >= 0.8, `${at}: ${eyeGap(e, a.x, a.z).toFixed(2)} m from the ${cam} eye`);
          // A pusher rides beside the car up the lane; everyone else, and a pusher once it is parked, stays in the bay.
          if (clip.actors[i].lin && t < T.park) assert.ok(Math.hypot(a.x - pose.x, a.z - pose.z) < 2.2, `${at}: a pusher stays on the car`);
          else assert.ok(Math.abs(a.x) < 5.1 && a.z > -6.1 && a.z < 6.3, `${at}: inside the bay`);
        }
      }
    }
  }
});

test("pit steps sit on PitLane.stopAnim's boundaries", () => {
  const { Pit } = load();
  assert.equal(Pit.phase(null).step, "none"); assert.equal(Pit.phase({ u: -1 }).step, "none");
  const at = (u) => Pit.phase({ u }).step;
  assert.deepEqual([0, 0.14, 0.15, 0.26, 0.27, 0.5, 0.67, 0.68, 0.79, 0.80, 0.87, 0.88, 1].map(at),
    ["jack", "jack", "off", "off", "swap", "swap", "swap", "on", "on", "check", "check", "drop", "drop"]);
  assert.equal(Pit.phase({ u: 0.5 }).t, 1.1); assert.equal(Pit.phase({ u: 2 }).t, 2.2, "clamped to the clip");
  // stopAnim's own boundaries, read from its source, so a retime there fails here.
  const src = read("js/race/pit-lane.js"), anim = src.slice(src.indexOf("function stopAnim"), src.indexOf("function reset(c)"));
  for (const n of ["0.15", "0.80", "0.12"]) assert.ok(anim.includes(n), `stopAnim still keys on ${n}`);
});

// The car-draw slide is the REAL PitLane.stopAnim(c).off (js/race/pit-lane.js), run
// at a stop's u: a retime or a new travel there must move the crew's hands too.
const slide = (() => {
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, isFinite, Float32Array, window: null });
  ctx.window = ctx;
  seedLog(ctx);
  ctx.Tracks = { sample: (_t, _s, out) => { out.hw = 7; return out; } };
  for (const f of ["js/core/mat4.js", "js/physics/ai-pitwall.js", "js/race/pit-geom.js", "js/race/pit-strategy.js", "js/race/pit-lane.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const pits = vm.runInContext("PitLane", ctx).create({ track: { total: 5386, n: 1346, def: {} }, vTop: () => 60, cars: [], ranked: [], tyres: { on: () => true } });
  const boxS = pits.zoneOf().boxS;
  assert.ok(boxS > 0, "the stub lane has a box time");
  return (u) => pits.stopAnim({ pitState: "box", pitT: boxS * (1 - u), pitWorked: 0 }).off;
})();
test("slide is stopAnim's wheel travel: off at the jack, fully out mid-hold, back on before the drop", () => {
  assert.equal(slide(0.1), 0); assert.equal(slide(0.85), 0);
  assert.ok(slide(0.5) > 0.5, `fully out mid-hold: ${slide(0.5)}`);
});
test("the tyre men's hands ride the wheel slide; gunners hold their guns; jacks pump while the car is up", () => {
  const { Choreo } = load(), out = Choreo.actors(12), len = Choreo.CLIPS.pit.len;
  for (let u = 0; u <= 0.84; u += 0.01) {
    Choreo.sample("pit", u * len, 1, out, u * len, true);
    for (let i = 2; i < 10; i++) {
      const a = out[i];
      if (a.prop === "gun") assert.ok(a.hold > 0.5, `gunner ${i} holds the gun at u=${u.toFixed(2)}`);
      else assert.ok(Math.abs(Math.abs(a.x) - (1.25 + slide(u))) < 0.08, `tyre man ${i} with the wheel at u=${u.toFixed(2)}: ${a.x.toFixed(3)} vs ${(1.25 + slide(u)).toFixed(3)}`);
    }
  }
  Choreo.sample("pit", 0.5 * len, 1, out, 0, true);
  for (const i of [0, 1]) assert.ok(out[i].handY < 0.7 && out[i].prop === "jack", `jack man ${i} holds the handle down`);
});

test("pit crew stays clear of the car and its sliding wheels", () => {
  const { Choreo } = load(), out = Choreo.actors(12), len = Choreo.CLIPS.pit.len;
  for (let u = 0; u <= 1; u += 0.01) {
    const n = Choreo.sample("pit", u * len, 1, out, 0, true);
    for (let i = 0; i < n; i++) {
      const a = out[i];
      if (i < 2) { assert.ok(Math.abs(a.z) > 3.6, `jack man ${i} ahead of / behind the car`); continue; }
      assert.ok(Math.abs(a.x) > 1.0 + slide(u) * 0.2 + 0.2, `member ${i} outside the wheel at u=${u.toFixed(2)}`);
    }
  }
});

function raceCtx(Pit, u, isPlayer = true) {
  const calls = { stopAnim: 0 };
  const c = { isPlayer, pitState: "box", pitT: 1.234, team: { color: [0.8, 0.1, 0.1], color2: [1, 1, 1] } };
  const G = { camEye: [0, 2, 10], pits: { stopAnim: () => { calls.stopAnim++; return { u, lift: u > 0.12 && u < 0.88 ? 0.22 : 0, off: 0 }; } } };
  return { c, G, calls };
}
test("#14451: every draw of a boxed stop, props included, carries one `coalesce` bag on a backend that merges runs", () => {
  const stop = (coalesce) => {
    const { Pit, gfx } = load(), bag = { roughness: 0.55, emissive: 0, doubleSided: true }, seen = [];
    Object.assign(gfx, { coalesce, draw: (mesh, m, o) => seen.push({ m: Array.from(m), o }) });
    const { c, G } = raceCtx(Pit, 0.5); G.gfx = gfx;
    assert.equal(Pit.draw(G, c, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 4, 1]), bag), true);
    return { seen, bag };
  };
  const plain = stop(undefined), run = stop(true);
  assert.equal(run.seen.length, 130, "ten members of twelve parts, four guns, two jacks of three parts");
  assert.ok(plain.seen.every((d) => d.o === plain.bag), "GLX / WGX: the caller's own bag");
  assert.deepEqual(run.seen.map((d) => d.m), plain.seen.map((d) => d.m), "the same matrices in the same order");
  assert.equal(new Set(run.seen.map((d) => d.o)).size, 1, "bodies and props share one bag");
  assert.deepEqual({ ...run.seen[0].o }, { ...run.bag, coalesce: true });
  assert.equal("coalesce" in run.bag, false);
});
test("PitCrewAnim draws the player's stop, deterministically, and leaves AI cars to the static mesh", () => {
  const { Pit, gfx, draws, meshes } = load();
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 4, 1]);
  const { c, G } = raceCtx(Pit, 0.5); G.gfx = gfx;
  const before = JSON.stringify(c);
  assert.equal(Pit.draw(G, c, base, {}), true);
  const first = draws.splice(0), built = meshes.length;
  assert.ok(first.length >= 100 && first.length <= 160, `draw calls for the stop: ${first.length}`);
  assert.equal(Pit.draw(G, c, base, {}), true);
  assert.deepEqual(draws.splice(0), first, "the same u draws the same crew");
  assert.equal(meshes.length, built, "no mesh is built after the first frame");
  assert.equal(JSON.stringify(c), before, "the car is not touched");
  // Placed in the car's basis: every part is translated by base's (3, 0, 4).
  const xs = first.map((d) => d.m[12]), zs = first.map((d) => d.m[14]);
  assert.ok(Math.min(...xs) > 3 - 3 && Math.max(...xs) < 3 + 3 && Math.min(...zs) > 4 - 5 && Math.max(...zs) < 4 + 5);
  assert.equal(Pit.draw(G, { ...c, isPlayer: false }, base, {}), false, "an AI car keeps the static crew");
  assert.equal(Pit.draw(G, { ...c, pitState: "out" }, base, {}), false, "nothing once released");
  assert.equal(Pit.draw({ ...G, camEye: [0, 0, 200] }, c, base, {}), false, "far: static mesh");
  assert.equal(Pit.draw({ ...G, pits: { stopAnim: () => ({ u: -1, lift: 0, off: 0 }) } }, c, base, {}), false);
});

/** The stop driven through u = 0..1 with REDUCE MOTION on or off: what draw hands the choreography, and what it draws. */
function stopRun(mode) {
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 4, 1]), matchMedia = () => ({ matches: true });
  // The OS asks for reduced motion throughout: an explicit OFF beats it, and AUTO follows it. Only mode() resolves both.
  const TitleFx = { mode: () => mode, choice: () => (mode === "reduce" ? "auto" : "off") };
  const { Pit, gfx, draws } = load({ TitleFx, matchMedia }), sent = [];
  const spy = vm.createContext({ Math, Object, Number, Map, WeakMap, TitleFx, matchMedia, GarageCrew: { helmet: {} }, GaragePrims: { run: (_n, f) => f() }, GarageCrewMotion: { create: () => ({}), free() {} },
    GarageCrewChoreo: { CLIPS: { pit: { len: 2.2 } }, has: () => true, createProps: () => ({}), freeProps() {}, draw: (...a) => sent.push(a) } });
  vm.runInContext(read("js/garage/pit-crew.js"), spy, { filename: absSrc("js/garage/pit-crew.js") });
  const Spied = vm.runInContext("PitCrewAnim", spy);
  return Array.from({ length: 101 }, (_, k) => {
    const u = k / 100, { c, G, calls } = raceCtx(Pit, u), before = JSON.stringify(c);
    G.gfx = gfx; draws.length = 0;
    assert.equal(Pit.draw(G, c, base, {}), true);
    assert.equal(Spied.draw(G, c, base, {}), true);
    assert.equal(calls.stopAnim, 2, "one read of the stop a draw");
    assert.equal(JSON.stringify(c), before, "the car is not touched");
    const a = sent.pop();
    assert.equal(a[10], u > 0.12 && u < 0.88 ? 0.22 : 0, "the saddles get stopAnim's own lift");
    return { u, ...Pit.phase({ u }), lift: a[10], clip: a[4], seconds: a[6], calm: a[7], crew: draws.map((d) => d.m.join()) };
  });
}
test("#16258: REDUCE MOTION passes the calm flag and holds one crew pose a step; the stop's phases and times are unchanged", () => {
  const full = stopRun("on"), calm = stopRun("reduce");
  assert.ok(calm.every((f) => f.calm === true), "REDUCE MOTION on: draw passes the calm flag");
  assert.ok(full.every((f) => f.calm === false && f.clip === f.t && f.seconds === f.t), "off: the clip plays on the stop's clock");
  const times = (r) => r.map(({ u, step, t, lift }) => ({ u, step, t, lift }));
  assert.deepEqual(times(calm), times(full), "the same steps at the same times, with the same lift");
  // The jack saddles ride the car's lift, so compare neighbours that share one.
  const moves = (r) => r.slice(1).filter((f, k) => f.step === r[k].step && f.lift === r[k].lift && f.crew.some((m, i) => m !== r[k].crew[i])).length;
  assert.ok(moves(full) > 50, `full motion moves the crew inside a step: ${moves(full)}`);
  assert.equal(moves(calm), 0, "reduced: nothing moves inside a step");
});
test("#16258: the held poses fit the car: jacks manned whenever it is up, no tyre man inside a sliding wheel", () => {
  const { Choreo } = load(), out = Choreo.actors(12);
  for (const { u, step, clip } of stopRun("reduce")) {
    Choreo.sample("pit", clip, 1, out, clip, true);
    for (const i of [0, 1]) {
      assert.ok(out[i].prop === "jack" && out[i].hold > 0.5 && Math.abs(out[i].x) < 0.01, `jack man ${i} at the jack at u=${u}`);
      if (step !== "drop") assert.ok(out[i].handY < 0.7, `jack man ${i} on the loaded handle at u=${u}`);
    }
    // Each step shows its own work: guns on the nuts, tyre men back at the wheel, then hands up as the car drops.
    if (step === "jack" || step === "check") for (const i of [2, 4, 6, 8]) assert.ok(out[i].reach > 0.45, `gunner ${i} on the nut at u=${u}`);
    if (step === "check") for (const i of [3, 5, 7, 9]) assert.ok(Math.abs(out[i].x) < 1.3, `tyre man ${i} at the fitted wheel at u=${u}`);
    if (step === "drop") {
      for (const i of [0, 1]) assert.ok(out[i].handY > 0.85, `jack man ${i} releases at u=${u}`);
      for (const i of [2, 4, 6, 8]) assert.ok(out[i].open > 0.9, `gunner ${i} signals at u=${u}`);
    }
    for (const i of [3, 5, 7, 9]) assert.ok(Math.abs(out[i].x) >= 1.25 + slide(u) - 0.01, `tyre man ${i} clear of the wheel at u=${u}`);
  }
});

test("#16258: the setting is read live, so a change mid-stop takes effect on the next draw and leaves nothing behind", () => {
  let mode = "on";
  const { Pit, gfx, draws } = load({ TitleFx: { mode: () => mode } });
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 4, 1]), { c, G } = raceCtx(Pit, 0.4);
  G.gfx = gfx;
  const at = (m) => { mode = m; draws.length = 0; Pit.draw(G, c, base, {}); return draws.map((d) => d.m); };
  const full = at("on");
  assert.notDeepEqual(at("reduce"), full);
  assert.deepEqual(at("on"), full);
});

test("PitCrewAnim's boxed draw builds no key string, reads no clock, and exports no dead stats (#12461 H8, H9)", () => {
  let clock = 0;
  const { Pit, gfx, draws } = load({ performance: { now: () => { clock++; return 0; } } });
  assert.deepEqual(Object.keys(Pit).sort(), ["STEPS", "draw", "free", "phase", "setEnabled", "warm"]);
  assert.ok(Object.isFrozen(Pit));
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 4, 1]);
  const { c, G } = raceCtx(Pit, 0.5); G.gfx = gfx;
  assert.equal(Pit.draw(G, c, base, {}), true);   // the first frame builds the rig and its key
  const first = draws.splice(0);
  // The team's colour arrays come from this realm, so this realm's join is the one rigFor would call.
  const real = Array.prototype.join;
  let joins = 0;
  Array.prototype.join = function (...a) { joins++; return real.apply(this, a); };
  try {
    assert.equal(Pit.draw(G, c, base, {}), true);
    assert.equal(Pit.draw(G, { ...c }, base, {}), true);
  } finally { Array.prototype.join = real; }
  assert.equal(joins, 0, "two consecutive boxed draws for the same car join no colour arrays");
  const again = draws.splice(0);
  assert.deepEqual(again.slice(0, first.length), first, "the drawn step and t are unchanged");
  assert.deepEqual(again.slice(first.length), first);
  assert.equal(clock, 0, "draw makes no performance.now call");
  const p = Pit.phase({ u: 0.5 });
  assert.equal(p.step, "swap");
  assert.notEqual(Pit.phase({ u: 0.5 }), p, "the exported phase() still returns a fresh object");
  assert.deepEqual({ ...Pit.phase({ u: -1 }) }, { step: "none", t: -1 });
});

test("PitCrewAnim.warm builds the player's rig ahead of the stop: the box frame builds no mesh (#5051)", () => {
  const { Pit, gfx, meshes } = load();
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 4, 1]);
  const { c, G } = raceCtx(Pit, 0.5); G.gfx = gfx;
  const idle = meshes.length;
  assert.equal(Pit.warm(G, { ...c, isPlayer: false }), false, "an AI car has no animated crew to warm");
  assert.equal(meshes.length, idle);
  // Under the lights the car is on the grid, not in its box: warm must not wait for pitState.
  assert.equal(Pit.warm(G, { ...c, pitState: "none" }), true);
  const rig = meshes.length - idle;
  assert.ok(rig >= 8, `the rig is the stop's whole mesh build: ${rig}`);
  assert.equal(Pit.warm(G, c), true);
  assert.equal(meshes.length, idle + rig, "a second warm (a restart's countdown) is a cache hit");
  assert.equal(Pit.draw(G, c, base, {}), true);
  assert.equal(meshes.length, idle + rig, "BUDGET 0: the first box frame creates no mesh after a warm");
  assert.equal(Pit.setEnabled(false), false);
  assert.equal(Pit.warm(G, c), false, "the A/B switch off builds nothing");
  Pit.setEnabled(true);
});

test("car-draw.js queues the crew warm behind the grid's own pieces and drains it through PitCrewAnim.warm", () => {
  const src = read("js/car/car-draw.js");
  assert.equal(src.split("_deferredCarWarm.push({ c: p, crew: true })").length - 1, 2, "both warm paths (sync and stepped) queue it");
  assert.ok(/else if \(it\.crew && typeof PitCrewAnim !== "undefined"\) PitCrewAnim\.warm\(G, it\.c\);/.test(src), "drainDeferredCarWarm builds it");
  const stepped = src.slice(src.indexOf("_deferredCarWarm.length = 0;"));
  assert.ok(stepped.indexOf("crew: true") > 0, "queued after the stepped path resets the queue, or the reset would drop it");
});

test("PitCrewAnim frees the evicted rigs' meshes when a third team colour arrives (perf hunt 9)", () => {
  const { Pit, gfx } = load();
  let made = 0, freed = 0;
  const create = gfx.createMesh;
  gfx.createMesh = (d) => { made++; return create(d); };
  gfx.freeMesh = () => { freed++; };
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 4, 1]);
  const { c, G } = raceCtx(Pit, 0.5); G.gfx = gfx;
  const colour = (col) => ({ ...c, team: { color: col, color2: [1, 1, 1] } });
  assert.equal(Pit.draw(G, colour([0.8, 0.1, 0.1]), base, {}), true);
  const perRig = made;
  assert.ok(perRig > 0, "a rig builds meshes");
  Pit.draw(G, colour([0.1, 0.8, 0.1]), base, {});
  assert.equal(freed, 0, "two colours fit the cache");
  Pit.draw(G, colour([0.1, 0.1, 0.8]), base, {});
  assert.equal(made, perRig * 3, "three rigs built");
  assert.equal(freed, perRig * 2, "the third colour frees both evicted rigs' meshes");
});

test("PitCrewAnim frees the low-detail rig when hi-prims land, and free() empties the cache (#7720)", () => {
  const { Pit, Prims, gfx, meshes } = load();
  const freed = [];
  gfx.freeMesh = (m) => { freed.push(m); };
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 4, 1]);
  const { c, G } = raceCtx(Pit, 0.5); G.gfx = gfx;
  assert.equal(Pit.warm(G, c), true);
  const lo = meshes.slice();
  assert.ok(lo.length > 0, "the warm built the low-detail rig");
  Prims.crewHi = true;   // GarageHiPrims landed
  assert.equal(Pit.draw(G, c, base, {}), true);
  for (const m of lo) assert.ok(freed.includes(m), "every mesh of the low-detail rig is freed, not orphaned");
  const hi = meshes.slice(lo.length);
  assert.ok(hi.length > 0, "the hi rig was built");
  assert.equal(Pit.free(gfx), 1, "free() drops the one live rig");
  for (const m of hi) assert.ok(freed.includes(m), "…and frees its meshes");
  assert.equal(Pit.free(gfx), 0, "a second free frees nothing");
  Prims.crewHi = false;
});

test("PitCrewAnim.free on another backend forgets the rigs without freeing them through it (#7720)", () => {
  const { Pit, gfx } = load();
  const freed = [];
  gfx.freeMesh = (m) => { freed.push(m); };
  const { c, G } = raceCtx(Pit, 0.5); G.gfx = gfx;
  assert.equal(Pit.warm(G, c), true);
  assert.equal(Pit.free({ freeMesh() { throw new Error("wrong backend"); } }), 1);
  assert.deepEqual(freed, [], "the old backend's meshes are not freed through a new one");
  assert.equal(Pit.free(gfx), 0, "the cache is empty");
});

test("without the garage modules the stop falls back to the static crew", () => {
  const ctx = vm.createContext({ Math, Object, Array, Number, Float32Array, Map });
  vm.runInContext(read("js/garage/pit-crew.js"), ctx, { filename: absSrc("js/garage/pit-crew.js") });
  const Pit = vm.runInContext("PitCrewAnim", ctx), { c, G } = raceCtx(Pit, 0.5);
  G.gfx = { createMesh() { throw new Error("no build"); }, draw() { throw new Error("no draw"); } };
  assert.equal(Pit.draw(G, c, new Float32Array(16), {}), false);
});

test("the garage draws a Blender crew without rebuilding meshes mid-playback", () => {
  const { Crew, Arrival, Choreo, CLIPS, draws, meshes } = load();
  for (const d of ["in", "out"]) for (const id of Choreo.IDS[d]) {
    const r = Choreo.CLIPS[id].result, dir = r ? "home" : d;   // a result clip plays after the race
    const cfg = Arrival.settings(r ? { homeCrew: id, result: r } : { [d === "in" ? "enterCrew" : "leaveCrew"]: id }), end = Arrival.duration(cfg, dir);
    const pose = (t) => Arrival.poseFor(dir)(t, cfg, false);
    draws.length = 0; Crew.draw({ c1: [1, 0, 0], c2: [1, 1, 1] }, [-3, 2, -4], pose(0.5), {});
    assert.ok(draws.length > 12 * CLIPS[id].actors.length, `${id}: every member drawn`);
    const n = meshes.length;
    for (let t = 0; t < end; t += 0.5) Crew.draw({ c1: [1, 0, 0], c2: [1, 1, 1] }, [-3, 2, -4], pose(t), {});
    assert.equal(meshes.length, n, `${id}: no mesh built during playback`);
  }
});

test("pit-lane.js and car-draw.js: the hook is a read-only delegate", () => {
  // drawPitCrew moved with the planted wheels into CarWheels.createRaceWheels (#9284 m3).
  const draw = read("js/car/car-wheels.js"), fn = draw.slice(draw.indexOf("function drawPitCrew"), draw.indexOf("function pitCrewDrawn"));
  assert.ok(/PitCrewAnim\.draw\(G, c, base,/.test(fn), "drawPitCrew asks PitCrewAnim first");
  assert.ok(fn.indexOf("PitCrewAnim") < fn.indexOf("getCrewMesh"), "...before the static mesh");
  const src = read("js/garage/pit-crew.js").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert.ok(!/\bc\.\w+\s*=[^=]|pitT\s*=[^=]|G\.\w+\s*=[^=]/.test(src), "PitCrewAnim writes nothing on the car or G");
});

test("AFTER-RACE CREW BY RESULT deals the Blender result clips; their extra seconds stretch the sequence", () => {
  const { Arrival, Choreo } = load();
  const home = (result) => Arrival.crewFor(Arrival.settings({ result }), "home");
  assert.deepEqual(["win", "podium", "points", "finish", "dnf"].map(home), ["celebrate", "applause", "current", "console", "recover"]);
  for (const id of ["celebrate", "applause", "console", "recover"]) assert.equal(Choreo.CLIPS[id].result !== undefined, true, id + " is a result clip");
  const bare = Arrival.settings({ result: "win", homeCrew: "none" });
  assert.ok(Math.abs(Arrival.duration(Arrival.settings({ result: "win" }), "home") - (Arrival.duration(bare, "home") + Choreo.extra("celebrate"))) < 1e-9);
});

test("Blender camera rigs keep clear of every result crew without snapping (crew-aware eye)", () => {
  const { Arrival, Choreo } = load(), out = Choreo.actors(12);
  for (const rig of Arrival.RIG_IDS) for (const [id, result] of Object.entries(RESULT_CREWS)) {
    const cfg = Arrival.settings({ angle: rig, homeCrew: id, result, sway: 0 }), end = Arrival.duration(cfg, "home");
    let prev = null;
    for (let t = 0; t <= end; t += 0.05) {
      const p = Arrival.poseHome(t, cfg, true), n = Choreo.sample(id, t, p.side, out, t, true);
      for (let i = 0; i < n; i++) assert.ok(eyeGap(p.eye, out[i].x, out[i].z) >= 0.8, `${rig} × ${id} t=${t.toFixed(2)}: ${eyeGap(p.eye, out[i].x, out[i].z).toFixed(2)} m from member ${i}`);
      // No teleport: a CELEBRATION member sprints ~6 m/s through the DOLLY's eye, and the
      // eye rises 1.3 m over them in ~0.4 s (0.43 m per 50 ms, measured); a sideways push
      // and a square-root lift both snapped 1.1-1.5 m in one step before this bound held.
      if (prev) assert.ok(Math.hypot(p.eye[0] - prev[0], p.eye[1] - prev[1], p.eye[2] - prev[2]) < 0.5, `${rig} × ${id} t=${t.toFixed(2)}: no snap`);
      prev = p.eye.slice();
    }
  }
});

// LAZY: the key tables ride js/garage/garage-data.js (LAZY_RACE); the index stays in crew-choreo.js.
test("lazy key tables: the index lists every clip at boot, and until the tables land the shipped crews play", () => {
  const { Choreo, Arrival, Pit } = load({}, FILES.filter((f) => f !== "js/garage/garage-data.js"));
  assert.deepEqual([...Choreo.IDS.in, ...Choreo.IDS.out, ...Choreo.IDS.pit].sort(), Object.keys(Choreo.CLIPS).sort(), "every clip is pickable");
  assert.equal(Choreo.label("marshal"), "MARSHAL CREW");
  assert.equal(Choreo.has("marshal"), false); assert.equal(Choreo.extra("marshal"), 0); assert.equal(Choreo.sample("marshal", 1), 0);
  for (const dir of ["in", "out"]) {
    const key = dir === "out" ? "leaveCrew" : "enterCrew";
    for (const id of Choreo.IDS[dir].filter((x) => !Choreo.CLIPS[x].result)) {   // result crews are AFTER THE RACE's
      const c = Arrival.settings({ [key]: id });
      assert.equal(c[key], id, "a saved Blender crew survives boot");
      assert.equal(Arrival.poseFor(dir)(1, c, false).crew, "current", id + " plays the shipped crew until the tables land");
      assert.equal(Arrival.duration(c, dir), Arrival.duration(Arrival.settings({ [key]: "current" }), dir), id + " keeps the shipped timing");
    }
  }
  assert.notEqual(Arrival.poseFor("home")(1, Arrival.settings({ result: "win" }), false).crew, "celebrate", "a result crew waits for its tables");
  const G = { gfx: {}, pits: { stopAnim: () => ({ u: 0.5 }) } };
  assert.equal(Pit.draw(G, { isPlayer: true, pitState: "box" }, new Float32Array(16)), false, "the in-race stop keeps the static crew mesh");
  const index = JSON.parse(JSON.stringify(Choreo.CLIPS));
  const data = load().Choreo, full = JSON.parse(read("js/garage/garage-data.js").split("// @blender-choreo:start")[1].split("const CLIPS = ")[1].split(";\n")[0]);
  assert.deepEqual(index, Object.fromEntries(Object.entries(full).map(([id, c]) => { const { actors, ...rest } = c; return [id, rest]; })), "rerun crew-choreo.py --write-runtime");
  assert.ok(data.has("marshal"));
});

// The lazy tables can land mid-sequence: a held t on the SAME config keeps its camera family and crew;
// the next playback's fresh config adopts what has landed (PR #4310 review, 2026-10-31).
test("a late GarageData load never swaps a playing sequence's camera or crew; the next playback adopts it", () => {
  // V8 shares compiled code across vm contexts by source text, and code compiled where GarageData was
  // already a script const keeps reading that slot; a browser has one realm. A unique source suffix gives
  // this fixture its own compile, the same as a page where garage-data.js lands after arrival.js.
  const ctx = vm.createContext({ Math, Object, Array, Number, Float32Array, WeakMap, Map, String, Log: { info() {}, warn() {} } });
  for (const f of FILES.filter((x) => x !== "js/garage/garage-data.js"))
    vm.runInContext(read(f) + (f === "js/garage/arrival.js" ? "\n// late-load fixture\n" : ""), ctx, { filename: absSrc(f) });
  const Arrival = vm.runInContext("GarageArrival", ctx, { filename: "garage-crew-choreo:get" });
  const cases = [["in", { angle: "crane", enterCrew: "marshal" }, 6], ["out", { angle: "crane", leaveCrew: "sendoff" }, 4],
    ["home", { angle: "crane", result: "dnf" }, 6]];
  const held = cases.map(([dir, v, t]) => { const c = Arrival.settings(v); return [dir, c, t, Arrival.poseFor(dir)(t, c, true)]; });
  vm.runInContext(read("js/garage/garage-data.js"), ctx, { filename: absSrc("js/garage/garage-data.js") });
  for (const [dir, c, t, before] of held) {
    const after = Arrival.poseFor(dir)(t, c, true);
    assert.deepEqual([after.camera, after.crew, after.eye, after.x, after.yaw], [before.camera, before.crew, before.eye, before.x, before.yaw], dir + ": the held frame is unchanged");
    assert.notEqual(before.camera, "crane", dir + ": before the tables, the shipped cameras");
    const fc = Arrival.settings(cases.find((k) => k[0] === dir)[1]);
    const fresh = Arrival.poseFor(dir)(t, fc, true);
    assert.equal(fresh.camera, "crane", dir + ": the next playback plays the rig");
  }
});

// carryPlayback: a preview refresh (FOV / speed edit) builds a fresh config; it keeps the playback's
// camera family, crew deal, path and timing, while an angle or crew edit may choose again.
test("carryPlayback keeps a refreshed preview's family, MIX deal and timing; angle and crew edits re-choose", () => {
  const { Arrival } = load();
  const a = Arrival.settings({ angle: "crane", leaveCrew: "mix" });
  const crew = Arrival.crewFor(a, "out"), len = Arrival.duration(a, "out"), held = Arrival.poseFor("out")(4, a, true);
  const b = Arrival.carryPlayback(a, Arrival.settings({ angle: "crane", leaveCrew: "mix", fov: 70, speed: 2 }));
  assert.equal(Arrival.crewFor(b, "out"), crew, "the MIX deal is not re-rolled");
  assert.equal(Arrival.duration(b, "out"), len, "nor the timing");
  const now = Arrival.poseFor("out")(4, b, true);
  assert.deepEqual([now.camera, now.crew, now.x, now.z, now.yaw], [held.camera, held.crew, held.x, held.z, held.yaw], "same family, crew and path");
  assert.equal(now.fov !== held.fov, true, "the lens edit itself applies");
  const c = Arrival.carryPlayback(a, Arrival.settings({ angle: "orbit", leaveCrew: "mix" }));
  assert.equal(Arrival.poseFor("out")(4, c, true).camera, "orbit", "an angle edit picks its own family");
  const d = Arrival.carryPlayback(a, Arrival.settings({ angle: "crane", leaveCrew: "pushout" }));
  assert.equal(Arrival.crewFor(d, "out"), "pushout", "an explicit crew edit re-chooses");
  assert.equal(Arrival.carryPlayback(a, null), null);
});

const sharedCrew = ["mix", "current", "guides", "service", "welcome", "none"];
const crewChoices = (C, dir) => sharedCrew.concat(C.IDS[dir].filter(id => !C.CLIPS[id].result));
const releaseAt = (A, cfg) => {
  const T = A.timeline(cfg, "out");
  return T.door + T.hold + (A.duration(cfg, "out") - T.base);
};

test("each entry/exit pairing keeps its crew across every camera and style, normal and reduced motion", () => {
  const { Arrival: A, Choreo: C } = load();
  const modes = A.ANGLES.map(angle => A.settings({ angle })).concat(Object.keys(A.STYLES).map(id => A.applyStyle({}, id)));
  const pose = {};
  for (const enterCrew of crewChoices(C, "in")) for (const leaveCrew of crewChoices(C, "out")) {
    for (const mode of modes) for (const calm of [false, true]) {
      const cfg = A.settings({ ...mode, enterCrew, leaveCrew });
      const entry = A.crewFor(cfg, "in"), exit = A.crewFor(cfg, "out");
      assert.ok(enterCrew === "mix" ? C.MIX.in.includes(entry) : entry === enterCrew);
      assert.ok(leaveCrew === "mix" ? C.MIX.out.includes(exit) : exit === leaveCrew);
      for (const dir of ["in", "out"]) {
        const at = dir === "in" ? A.timeline(cfg, dir).park : releaseAt(A, cfg);
        const sample = A.poseFor(dir);
        for (const t of [0, at - .01, at, at + .1, A.duration(cfg, dir), at]) {
          sample(t, cfg, calm, pose);
          assert.equal(pose.crew, dir === "in" ? entry : exit);
          assert.equal(pose.sequence, dir);
          assert.ok([pose.x, pose.z, pose.yaw, pose.fov, ...pose.eye, ...pose.aim].every(Number.isFinite));
        }
      }
    }
  }
});

test("MIX visits every ordered pair across 25 alternating round trips", () => {
  const { Arrival: A, Choreo: C } = load();
  const visits = new Set();
  for (let i = 0; i < C.MIX.in.length * C.MIX.out.length; i++) {
    const cfg = A.settings({});
    visits.add(A.crewFor(cfg, "in") + "/" + A.crewFor(cfg, "out"));
  }
  for (const a of C.MIX.in) for (const b of C.MIX.out) assert.ok(visits.has(a + "/" + b));
});

test("crew actions follow parking and release with short and long tuning, either side", () => {
  const { Arrival: A, Choreo: C, CLIPS } = load();
  const actors = C.actors(12);
  for (const timing of [{ door: .6, hold: 0, carSpeed: 2 }, { door: 4, hold: 3, carSpeed: .5 }]) {
    for (const angle of ["left", "right"]) for (const calm of [true, false]) {
      for (const id of C.IDS.in) {
        const clip = CLIPS[id];
        for (const result of [null, ...Object.keys(A.RESULTS)]) {
          if (!result && clip.result) continue;
          const dir = result ? "home" : "in";
          const cfg = A.settings({ ...timing, angle, result, enterCrew: id, homeCrew: id });
          const T = A.timeline(cfg, dir), park = clip.len - clip.extra - .3 - (A.RESULTS[clip.result]?.end || 0);
          const pose = A.poseFor(dir)(T.park, cfg, calm);
          assert.equal(pose.crew, id);
          assert.ok(Math.abs((pose.crewTime ?? pose.seconds) - park) < 1e-6, id + " park");
          if (id !== "recover") continue;
          for (let k = 0; k <= 100; k++) {
            const t = T.park * k / 100, p = A.poseHome(t, cfg, calm);
            C.sample(id, p.crewTime ?? t, p.side, actors, t, calm);
            for (let i = 0; i < 2; i++)
              assert.ok(Math.hypot(actors[i].x - p.x, actors[i].z - p.z) < 2.2, result + " recovery at " + t);
          }
        }
      }
      for (const id of [...C.IDS.out, "service"]) {
        const cfg = A.settings({ ...timing, angle, leaveCrew: id }), go = releaseAt(A, cfg);
        const launch = A.poseOut(go, cfg, calm);
        assert.notEqual(launch.label, "CREW CLEARING CAR");
        if (id === "service") {
          assert.ok(launch.serviceTime >= 4.8);
          continue;
        }
        assert.ok(Math.abs((launch.crewTime ?? go) - 2.9 - CLIPS[id].extra) < 1e-6);
        if (id !== "pushout") continue;
        for (let k = 0; k <= 48; k++) {
          const t = go + k / (60 * timing.carSpeed), p = A.poseOut(t, cfg, calm);
          C.sample(id, p.crewTime ?? t, p.side, actors, t, calm);
          for (let i = 0; i < 2; i++)
            assert.ok(Math.abs(p.z - actors[i].z - 3.35) < .01, "pusher contact at " + t);
        }
      }
    }
  }
});

test("a recovery crew on a drive with no hold beat turns, never snaps, before the back-in", () => {
  const { Arrival: A, Choreo: C } = load(), now = C.actors(12), was = C.actors(12);
  for (const carSpeed of [.5, 1, 2]) for (const angle of ["left", "right"]) {
    const cfg = A.settings({ hold: 0, result: "finish", homeCrew: "recover", carSpeed, angle });
    const T = A.timeline(cfg, "home"), end = T.door + T.lane, step = 1 / 240;
    assert.equal(T.pause, 0);
    const back = T.back;
    for (let t = end - .5; t < end + Math.min(.5, back); t += step) {
      for (const [at, out] of [[t, was], [t + step, now]]) {
        const p = A.poseHome(at, cfg, false);
        C.sample("recover", p.crewTime ?? at, p.side, out, at, false);
      }
      for (let i = 0; i < 4; i++) {
        const turn = Math.abs(Math.atan2(Math.sin(now[i].yaw - was[i].yaw), Math.cos(now[i].yaw - was[i].yaw)));
        assert.ok(turn < .12, `x${carSpeed} ${angle} actor ${i} turns ${turn.toFixed(3)} rad in one step at ${t.toFixed(3)}`);
      }
    }
  }
});

test("tablet carriers keep the case and clear the coordinator, including in reduced motion", () => {
  const { Choreo: C } = load(), actors = C.actors(12);
  for (const side of [-1, 1]) for (const calm of [true, false]) {
    for (const id of ["inspect", "debrief"]) for (let k = 0; k <= 240; k++) {
      const t = k / 20, n = C.sample(id, t, side, actors, t, calm);
      const carrier = actors.slice(0, n).find(a => a.prop === "tablet");
      assert.equal(carrier.hold, 1);
      if (id === "debrief") assert.ok(Math.hypot(carrier.x - actors[3].x, carrier.z - actors[3].z) > .65);
    }
    C.sample("sendoff", 4, side, actors, 4, calm);
    assert.ok(actors[5].handY < 1);
  }
});

test("a held arrival keeps its motion source and reused exit poses clear entry channels", () => {
  let ready = false;
  const motion = { available: () => ready, pose: () => ({ x: 0, z: 0, yaw: 0, pitch: .1, heave: .2, wheelDistance: 5, steer: .3 }) };
  const { Arrival: A } = load({ GarageEntranceMotion: motion });
  const cfg = A.settings({ enterCrew: "inspect" }), pose = {};
  A.pose(3, cfg, true, pose);
  ready = true;
  const next = A.carryPlayback(cfg, A.settings({ ...cfg, leaveCrew: "check" }));
  assert.equal(A.pose(3, next, true).articulated, undefined);
  A.pose(3, A.settings(cfg), true, pose);
  assert.equal(pose.articulated, true);
  A.poseOut(1, next, true, pose);
  for (const key of ["articulated", "wheelDistance", "steer", "bodyPitch", "bodyHeave"]) assert.equal(pose[key], undefined);
  A.poseHome(1, cfg, true, pose);
  A.poseOut(1, next, true, pose);
  assert.equal(pose.result, undefined);
});

test("pit-crew warm releases partial body and prop uploads before a successful retry", () => {
  for (const failAt of [4, 10]) {
    const { Pit, gfx } = load();
    const create = gfx.createMesh, live = new Set(), car = { isPlayer: true, team: { color: [1, 0, 0] } };
    let calls = 0;
    gfx.createMesh = (data) => {
      if (++calls === failAt) throw Error("partial crew");
      const handle = create(data); live.add(handle); return handle;
    };
    gfx.freeMesh = handle => { assert.ok(live.delete(handle), "free exactly once"); };
    assert.throws(() => Pit.warm({ gfx }, car), /partial crew/);
    assert.equal(live.size, 0);
    assert.equal(Pit.warm({ gfx }, car), true);
    assert.equal(live.size, 12);
    assert.equal(Pit.warm({ gfx }, car), true);
    assert.equal(live.size, 12, "successful retry is cached");
  }
});

test("pushers and tyre handlers keep a clear knee gap under load and a supporting boot", () => {
  const ctx = vm.createContext({});
  for (const f of FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const [motion, body, clips, service] = vm.runInContext(
    "[GarageCrewMotion, GarageCrewDraw.body, GarageCrewChoreo, GarageCrewService]", ctx);
  const draws = [], gfx = { createMesh: d => d, draw: (d, m) => draws.push([d.pos, Array.from(m)]) };
  const rig = motion.create(gfx, [.8, .1, .1], [.1, .1, .1], body.helmet, "choreo");
  const actors = clips.actors(12), crew = service.layout({});
  for (const role of ["pushout", "in", "out"]) for (const calm of [true, false]) {
    const push = role === "pushout";
    for (const side of push ? [-1, 1] : [1]) {
      const loaded = new Array(push ? 2 : 4).fill(0);
      for (let frame = 0; frame <= 120; frame++) {
        const t = frame / 20;
        if (push) clips.sample(role, t, side, actors, t, calm);
        else service.layout({ serviceTime: t, seconds: t, direction: role, calm }, crew);
        for (let i = 0; i < loaded.length; i++) {
          const p = (push ? actors : crew)[i];
          if (p.crouch < (push ? .09 : .14)) continue;
          loaded[i]++;
          draws.length = 0;
          motion.draw(rig, gfx, p.x, p.z, p.yaw, p, i, {});
          // Project the last 7 cm of each thigh and the top of each shin
          // onto the actor's lateral axis. Joint centres alone miss bulky pads.
          const edges = [Infinity, Infinity];
          let floor = Infinity;
          for (const leg of [0, 1]) for (const part of [2, 3, 4]) {
            const [v, m] = draws[part + leg * 5];
            if (part !== 4) assert.ok(Math.abs(Math.hypot(m[4], m[5], m[6]) - 1) < .001);
            for (let j = 0; j < v.length; j += 3) {
              const x = v[j], y = v[j + 1], z = v[j + 2];
              if (part === 4) {
                floor = Math.min(floor, m[13] + m[1] * x + m[5] * y + m[9] * z);
                continue;
              }
              if (part === 2 ? y < .36 : y > .08) continue;
              const dx = m[12] - p.x + m[0] * x + m[4] * y + m[8] * z;
              const dz = m[14] - p.z + m[2] * x + m[6] * y + m[10] * z;
              edges[leg] = Math.min(edges[leg], (leg ? -1 : 1) * (dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw)));
            }
          }
          const gap = edges[0] + edges[1];
          assert.ok(Number.isFinite(gap) && gap > (push ? .23 : .29), role + " knee gap " + gap);
          assert.ok(Math.abs(floor) < .001, role + " supporting sole " + floor);
        }
      }
      assert.ok(loaded.every(n => n > 0), role + " exercises each actor under load");
    }
  }
});

test("pushers keep their contact marks then acknowledge release at different times", () => {
  const { Choreo: C } = load();
  const actors = C.actors(12);
  for (const side of [-1, 1]) {
    const sample = t => C.sample("pushout", t, side, actors, t, false);
    sample(3.69);
    for (const actor of actors.slice(0, 2)) {
      assert.equal(actor.reach, .5);
      assert.equal(actor.handY, .92);
    }
    sample(4.35);
    assert.ok(actors[0].handY > 1 && actors[1].handY === .85);
    sample(6.7);
    assert.ok(actors[0].handY > .9 && actors[1].handY === .85);
    let last = .85;
    for (let frame = 252; frame <= 408; frame++) {
      sample(frame / 60);
      const y = actors[1].handY;
      assert.ok(y >= .85 && y < 1.17 && Math.abs(y - last) < .03);
      last = y;
    }
  }
});

test("service shoulders follow torso sway and tyre handlers brake into pickup", () => {
  const ctx = vm.createContext({});
  for (const f of FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const [motion, body, service] = vm.runInContext("[GarageCrewMotion, GarageCrewDraw.body, GarageCrewService]", ctx);
  const draws = [], gfx = { createMesh: d => d, draw: (d, m) => draws.push(Array.from(m)) };
  const rig = motion.create(gfx, [.8, .1, .1], [.1, .1, .1], body.helmet, "service");
  const crew = service.layout({}), last = [];
  for (let f = 0; f <= 180; f++) {
    const t = f / 60;
    service.layout({ serviceTime: t, seconds: t, direction: "out", calm: false }, crew);
    for (let i = 0; i < 7; i++) {
      const p = crew[i];
      draws.length = 0;
      motion.draw(rig, gfx, p.x, p.z, p.yaw, p, i, {});
      for (const axis of [0, 2]) {
        const mid = (draws[5][12 + axis] + draws[10][12 + axis]) / 2;
        const shoulder = draws[0][12 + axis] + 1.38 * draws[0][4 + axis];
        assert.ok(Math.abs(mid - shoulder) < .001, "shoulder drift at " + t);
      }
      if (i >= 4 || f > 66) continue;
      if (f) assert.ok(Math.abs(p.x - last[i]) * 60 < 1.6, "approach speed");
      last[i] = p.x;
      if (f === 66) assert.ok(Math.abs(Math.abs(p.x) - 1.45) < 1e-6 && p.coverAttached);
    }
  }
});

test("arm frames stay continuous through horizontal reaches and radio gestures", () => {
  const ctx = vm.createContext({});
  for (const f of FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const [motion, body, clips] = vm.runInContext("[GarageCrewMotion, GarageCrewDraw.body, GarageCrewChoreo]", ctx);
  const draws = [], gfx = { createMesh: d => d, draw: (d, m) => draws.push(Array.from(m)) };
  const rig = motion.create(gfx, [.8, .1, .1], [.1, .1, .1], body.helmet, "choreo");
  for (const clip of ["sendoff", "pushout"]) {
    const actors = clips.actors(12), last = [];
    for (let f = 0; f <= 360; f++) {
      const n = clips.sample(clip, f / 60, 1, actors, f / 60, false);
      assert.ok(n > 0);
      for (let i = 0; i < n; i++) {
        const p = actors[i];
        draws.length = 0;
        motion.draw(rig, gfx, p.x, p.z, p.yaw, p, i, {});
        for (const j of [5, 6, 10, 11]) {
          const m = draws[j], key = 12 * i + j, prev = last[key];
          if (prev) assert.ok(m[0] * prev[0] + m[1] * prev[1] + m[2] * prev[2] > 0,
            clip + " arm flip at " + f + " actor " + i + " part " + j);
          last[key] = m;
        }
      }
    }
  }
});

test("a delayed service script replaces the temporary guides on the next draw", () => {
  const ctx = vm.createContext({});
  const file = "js/garage/crew-service.js";
  for (const f of FILES) if (f !== file) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const [crew, arrival] = vm.runInContext("[GarageCrew, GarageArrival]", ctx);
  const liv = { c1: [.8, .1, .1], c2: [.1, .1, .1] };
  const pose = arrival.poseOut(1.2, arrival.settings({ leaveCrew: "service" }), true);
  let count = 0;
  crew.init({ createMesh: d => d, freeMesh() {}, draw() { count++; } });
  const frame = () => { count = 0; crew.draw(liv, [-3, 2, -4], pose); return count; };
  const guides = frame();
  assert.ok(guides >= 24);
  vm.runInContext(read(file), ctx, { filename: absSrc(file) });
  assert.equal(pose.crew, "service");
  assert.equal(guides, 26);
  assert.equal(frame(), 121, "builds all service actors and tools after a retry");
});

test("trolley axles roll with the chassis on both aisles and release their shared mesh once", () => {
  const { Choreo, Motion, Body, gfx, draws } = load();
  const c1 = [.7, .1, .2], c2 = [.1, .2, .3], props = Choreo.createProps(gfx, c2, c1);
  const body = Motion.create(gfx, c1, c2, Body.helmet, "choreo");
  for (const side of [-1, 1]) {
    let last;
    for (let frame = 0; frame <= 144; frame++) {
      draws.length = 0;
      Choreo.draw(body, props, gfx, "pushout", frame / 60, side, frame / 60, false, {});
      const axles = draws.filter(d => d.mesh === props.axle);
      assert.equal(axles.length, 2);
      const [a, b] = axles.map(d => d.m);
      assert.ok(Math.abs(a[13] - .068) < 1e-6 && Math.abs(b[13] - .068) < 1e-6);
      assert.ok(Math.abs(Math.abs(a[12] - b[12]) - .585) < 1e-6);
      if (last) {
        const angle = Math.atan2(a[4] * last[5] - a[5] * last[4], a[5] * last[5] + a[4] * last[4]);
        assert.ok(Math.abs(a[12] - last[12] - .068 * angle) < 1e-6, "no sliding at the floor");
      }
      last = a;
    }
  }
  const freed = [];
  gfx.freeMesh = m => freed.push(m);
  assert.equal(Choreo.freeProps(props, gfx), 10);
  assert.equal(new Set(freed).size, 10);
  assert.equal(freed.filter(m => m === props.blanket).length, 1);
  assert.equal(freed.filter(m => m === props.axle).length, 1);
});

test("the trolley and blower crew keep off the car, their crewmates and every camera lens", () => {
  const { Arrival, Choreo, Motion, Body, gfx } = load(), out = Choreo.actors(12);
  const c1 = [.7, .1, .2], c2 = [.1, .2, .3], props = Choreo.createProps(gfx, c2, c1);
  const body = Motion.create(gfx, c1, c2, Body.helmet, "choreo");
  for (const id of ["inspect", "check", "pushout", "sendoff"]) for (const angle of ["left", "right", "cut", ...Arrival.RIG_IDS]) {
    const dir = Choreo.CLIPS[id].dir, cfg = Arrival.settings({ angle, sway: 0, [dir === "in" ? "enterCrew" : "leaveCrew"]: id });
    for (let t = 0, end = Arrival.duration(cfg, dir); t <= end; t += .05) {
      const pose = (dir === "in" ? Arrival.pose : Arrival.poseOut)(t, cfg, true);
      Choreo.draw(body, props, gfx, id, t, pose.side, t, true, {});
      const n = Choreo.sample(id, t, pose.side, out, t, true);
      props.staff.forEach((a, k) => {
        const at = `${id} ${k ? "blower" : "trolley"} (${angle}) t=${t.toFixed(2)} at ${a.x.toFixed(2)},${a.z.toFixed(2)}`;
        assert.ok(!inCar(a.x, a.z, pose), `${at}: inside the car`);
        assert.ok(eyeGap(pose.eye, a.x, a.z) >= 0.8, `${at}: ${eyeGap(pose.eye, a.x, a.z).toFixed(2)} m from the lens`);
        for (let i = 0; i < n; i++) assert.ok(Math.hypot(a.x - out[i].x, a.z - out[i].z) >= 0.95, `${at}: in member ${i}`);
      });
    }
  }
});

test("reduce motion stills the pushers' walking sway", () => {
  const { Choreo } = load(), calm = Choreo.actors(12), live = Choreo.actors(12);
  let swayed = false;
  for (let t = .1; t < 1.3; t += .05) {
    Choreo.sample("pushout", t, 1, calm, t, true); Choreo.sample("pushout", t, 1, live, t, false);
    for (let i = 0; i < 2; i++) {
      assert.ok(Math.abs(calm[i].transfer) <= .0191, `t=${t.toFixed(2)}: ${calm[i].transfer}`);
      swayed ||= Math.abs(live[i].transfer) > .0191;
    }
  }
  assert.ok(swayed, "full motion still sways");
});

test("the race pit crew never carries the bare-faced radio heads", () => {
  const { Motion, Body, gfx } = load();
  const rig = Motion.create(gfx, [.7, .1, .2], [.1, .2, .3], Body.helmet);
  assert.ok(!rig.engineer && !rig.chief);
});

test("pit release: free hands signal independently while each gun stays in its lower hand", () => {
  const { Motion, Body, Choreo, gfx, draws, meshes } = load();
  const rig = Motion.create(gfx, [.8, .1, .1], [.2, .2, .2], Body.helmet);
  const props = Choreo.createProps(gfx, [1, 0, 0]), built = meshes.length;
  const wrist = m => [0, 1, 2].map(k => m[12+k] + .30*m[4+k]);
  for (const side of [1, -1]) {
    let last;
    for (let f = 0; f <= 44; f++) {
      const t = 2.2 - (44-f)/120;
      draws.length = 0;
      assert.equal(Choreo.draw(rig, props, gfx, "pit", t, side, t, false, {}), 10);
      assert.equal(draws.length, 130);
      const signals = [];
      for (let j = 0; j < draws.length; j++) {
        if (draws[j].mesh !== props.gun) continue;
        const gun = draws[j].m;
        const right = gun[12] > 0;
        const low = wrist(draws[j-(right ? 1 : 6)].m);
        const high = wrist(draws[j-(right ? 6 : 1)].m);
        assert.ok(Math.abs(low[1]-gun[13]) < .0001);
        assert.ok(Math.hypot(low[0]-gun[12], low[2]-gun[14]) < .095);
        assert.ok(gun[13] < .88);
        if (t <= 1.848) assert.ok(Math.abs(high[1]-low[1]) < .0001);
        if (f === 44) assert.ok(high[1] > 1.6 && Math.abs(low[2]-gun[14]) < .001);
        for (const k of [j-1, j-6]) {
          const m = draws[k].m;
          assert.ok(Math.abs(Math.hypot(...m.slice(4,7))-1) < .0001, "forearm stays rigid");
          if (last) assert.ok(Math.hypot(...[12,13,14].map(n => m[n]-last[k].m[n])) < .05, "smooth elbow");
        }
        signals.push(high[1]);
      }
      assert.equal(signals.length, 4);
      if (f === 18) assert.equal(new Set(signals.map(y => y.toFixed(2))).size, 4);
      last = draws.slice();
    }
  }
  assert.equal(meshes.length, built);
});

test("pit release: fastening stays on the authored clock and re-sampling clears gestures", () => {
  const { Choreo, CLIPS } = load(), out = Choreo.actors();
  Choreo.sample("pit", 2.2, 1, out);
  for (const i of [2,4,6,8]) assert.ok(out[i].turn * out[i].x > 0);
  for (const t of [0, .3, 1.56, 1.848]) {
    Choreo.sample("pit", t, 1, out);
    for (const i of [2,4,6,8]) {
      const c = CLIPS.pit.actors[i].ch;
      assert.ok(!out[i].offset && !out[i].swing);
      assert.equal(out[i].crouch, Choreo.value(c.crouch, t, false));
      assert.equal(out[i].lean, Choreo.value(c.lean, t, false));
    }
  }
  Choreo.sample("pit", 1.98, 1, out, 1.98, true);
  for (const i of [2,4,6,8]) {
    assert.equal(out[i].turn, 0);
    assert.equal(out[i].nod, 0);
    assert.equal(out[i].handY, out[2].handY);
  }
});
