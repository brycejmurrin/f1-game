/* car-presentation-vm.test.mjs — field cars share the player's pose path,
 * asked of the REAL CarDraw / MirrorPass / ShadowPass in one Node VM
 * (tests/helpers/car-draw-vm.mjs).
 *
 * Two leftover presentation bugs made the pack feel delayed and "a different
 * car": (1) an xVis low-pass plus a shadow pass that damped again, so meshes
 * lagged the road frame on corner entry; (2) AI drew the factory FULL mesh
 * (baked wheels) on the chassis attitude matrix, so tyres leaned with the body
 * while the player's wheels stayed planted on _groundMat.
 *
 * This file locks what a draw BUILDS and KEYS — the team caches, the second
 * camera (the HUD mirror / PiP share the field's body + wheel meshes), the
 * warm paths and what the bounded caches must hold. The game.js wiring a VM
 * cannot load stays in car-presentation-canary.test.mjs, now source
 * invariants only (test review 2026-10-19, C1-02).
 *
 * Run: node --test tests/unit/car-presentation-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fnSource } from "../helpers/fn-source.mjs";
import { gameSource, symbolSource } from "../helpers/game-source.mjs";
import vm from "node:vm";
import { carDrawVm, WORKS } from "../helpers/car-draw-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { createRequire } from "node:module";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

test("the far body and its wheels change detail together through distance and zoom", () => {
  const v = carDrawVm();
  v.field((_car, i) => i * 8);
  const c = v.G.cars.find(car => !car.isPlayer);
  const m = Float32Array.of(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1);
  const lod = v.ctx.FieldLod;
  function wheels(distance, degrees, bare = false, subject = c) {
    const fov = degrees * Math.PI / 180;
    m[14] = distance;
    const tier = lod.tier(distance * distance, fov, subject);
    if (tier >= 2) lod.farBody(distance * distance, fov, subject);
    v.rec.draws.length = 0;
    v.carDraw.drawPlayerWheels(subject, m, 0, { doubleSided: true }, false, 0, 1, bare);
    const rims = v.rec.draws.filter(mesh => mesh.kind === "wheel");
    assert.equal(rims.length, 4);
    for (const rim of rims) if (!rim.far) assert.equal(!!rim._field, !subject.isPlayer, "player and field use their own fitted wheels");
    return rims.filter(mesh => mesh.far).length;
  }
  assert.equal(wheels(80, 60), 0);
  assert.equal(wheels(400, 60), 4);
  assert.equal(wheels(245, 60), 4, "hysteresis holds on approach");
  assert.equal(wheels(400, 60, true), 0, "mirror uses its own camera");
  assert.equal(wheels(400, 60, false, v.G.player), 0);
  assert.equal(wheels(400, 18), 0, "zoom restores detailed wheels");
  assert.equal(wheels(400, 60), 4);
  lod.setEnabled(false);
  assert.equal(wheels(400, 60), 0);
});

// #10724: spin blur and the compound stripe used raw camD2, so a tier-0 rival
// under a narrow TV lens (past 120 m / 60 m raw, still full detail on screen)
// kept sharp spokes. The gates now use FieldLod.lensK2, same as the tier.
test("a narrow lens draws spin blur on a tier-0 rival at 150 m; a wide lens does not", () => {
  const v = carDrawVm();
  v.field(() => 0);
  const c = v.G.cars.find((car) => !car.isPlayer);
  c.speed = 70;
  c.wheelLock = 0;
  c.tyre = { colour: [0.85, 0.15, 0.1] };
  // camEye is [0, 1, 0]; sit the car on that height so the raw distance is 150 m.
  const base = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 150, 1);
  const camD2 = 150 * 150;
  const seen = [];
  const draw = v.G.gfx.draw;
  v.G.gfx.draw = (mesh, mat, opt) => {
    seen.push({ name: mesh && mesh.carMesh, z: mat ? mat[14] : 0, alpha: opt && opt.alpha });
    draw(mesh, mat, opt);
  };
  const shoot = (fovY) => {
    delete c._lodTier;
    v.G.lens = { fovY };
    const tier = v.ctx.FieldLod.tier(camD2, fovY, c);
    seen.length = 0;
    // 70 m/s over 1/30 s is ~7 rad at the tyre: past the 1.8 rad alias point.
    v.carDraw.drawPlayerWheels(c, base, 1 / 30, { doubleSided: true });
    const discs = seen.filter((d) => d.name === "getSpinDisc");
    return {
      tier,
      front: discs.filter((d) => d.z > 150),
      rear: discs.filter((d) => d.z < 150),
      stripes: seen.filter((d) => d.name === "getCompoundRing").length,
    };
  };
  const narrow = shoot(0.31);
  assert.equal(narrow.tier, 0, "150 m raw at fovY 0.31 stays tier 0");
  assert.equal(narrow.front.length, 2, "both front wheels draw spin blur");
  assert.equal(narrow.rear.length, 2, "both rear wheels draw spin blur");
  for (const d of narrow.front.concat(narrow.rear)) assert.ok(d.alpha > 0, "the spin disc is a non-zero blur");
  assert.equal(narrow.stripes, 4, "the compound stripe uses the same lens-scaled distance");
  const wide = shoot(Math.PI / 2);
  assert.ok(wide.tier > 0, "150 m under a 90° lens is not tier 0");
  assert.equal(wide.front.length + wide.rear.length, 0, "a wide lens at 150 m draws no spin blur");
  assert.equal(wide.stripes, 0, "a wide lens at 150 m draws no compound stripe");
});

test("partial far-wheel uploads draw fitted wheels until both axles are ready", () => {
  const v = carDrawVm();
  v.field((_car, i) => i * 8);
  const c = v.G.cars.find(car => !car.isPlayer);
  v.ctx.FieldLod.tier(400 ** 2, undefined, c);
  v.ctx.FieldLod.farBody(400 ** 2, undefined, c);
  v.ctx.Car3D.buildFarWheel = width => ({ kind: "wheel", far: true, width });
  const farUploads = [], farFrees = [];
  v.G.gfx.createMesh = mesh => {
    if (mesh.far) {
      farUploads.push(mesh);
      if (farUploads.length === 2) throw new Error("lost rear upload");
      if (farUploads.length === 3) return null;
    }
    return mesh;
  };
  v.G.gfx.freeMesh = mesh => { if (mesh.far) farFrees.push(mesh); };
  const base = Float32Array.of(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,400,1);
  function draw() {
    v.rec.draws.length = 0;
    v.carDraw.drawPlayerWheels(c, base, 0, { doubleSided: true });
    assert.equal(v.rec.draws.length, 4);
    return v.rec.draws.filter(mesh => mesh.far).length;
  }
  assert.equal(draw(), 0);
  assert.equal(draw(), 0);
  assert.equal(draw(), 4);
  assert.equal(draw(), 4);
  assert.deepEqual(farUploads.map(m => m.width), [0.32, 0.38, 0.38, 0.38]);
  v.carDraw.invalidateFactoryMeshCaches();
  assert.deepEqual(farFrees, [farUploads[0], farUploads[3]]);
});

test("factory invalidation frees both shared rival LODs and rebuilds the far body", async () => {
  const v = carDrawVm();
  let decimates = 0;
  v.ctx.CarGeometry = { decimate: (geom) => ({ ...geom, far: ++decimates }) };
  const firstShared = v.carDraw.sharedRivalBodyMesh(true);
  await Promise.resolve();
  assert.equal(v.carDraw.farRivalBodyReady(), true);
  const firstFar = v.carDraw.sharedRivalBodyMesh(true);
  assert.notEqual(firstFar, firstShared);

  v.carDraw.invalidateFactoryMeshCaches();
  assert.equal(v.rec.freed, 2, "both GPU handles are released");
  assert.equal(v.carDraw.farRivalBodyReady(), false, "the old far handle is not reused");

  const nextShared = v.carDraw.sharedRivalBodyMesh(true);
  assert.notEqual(nextShared, firstShared);
  await Promise.resolve();
  const nextFar = v.carDraw.sharedRivalBodyMesh(true);
  assert.notEqual(nextFar, firstFar);
  assert.equal(nextFar.far, 2, "far geometry was decimated from the new body");
});

// #13099 m1: both wipe paths empty the four bounded caches through BoundedCache.clear, which drops each order
// array's LRU stamp map (a hand-rolled `order.length = 0` left the freed keys stamped). The VM shares the host
// WeakMap, so its prototype shows which order arrays got a stamp map and which lost it.
test("factory invalidation and a GLB swap drop every bounded cache's LRU stamps", async () => {
  const { set, delete: del } = WeakMap.prototype, stamped = new Set();
  WeakMap.prototype.set = function (k, val) { if (Array.isArray(k) && val instanceof Map) stamped.add(k); return set.call(this, k, val); };
  WeakMap.prototype.delete = function (k) { stamped.delete(k); return del.call(this, k); };
  try {
    const v = carDrawVm();
    v.field(() => 1000);
    v.ctx.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
    v.ctx.GLTF = { toMesh: () => ({}) };
    const fill = () => {
      const team = v.teams[1], [a] = v.G.cars.filter((c) => c.team === team);
      v.carDraw.teamMesh(team, a); v.carDraw.teamBodyMesh(team, a);
      v.carDraw.playerBodyMesh(v.G.player.team, v.G.player); v.carDraw.cockpitBodyMesh(v.G.player.team, v.G.player);
    };
    for (const wipe of [() => v.carDraw.invalidateFactoryMeshCaches(), () => v.carDraw.loadCarModel("car.glb")]) {
      stamped.clear(); fill();
      assert.ok(stamped.size >= 4, `the four caches stamped their keys (${stamped.size})`);
      await wipe();
      assert.equal(stamped.size, 0, "no order array keeps a stamp map");
    }
  } finally { WeakMap.prototype.set = set; WeakMap.prototype.delete = del; }
});

test("factory invalidation cancels a queued far rival decimation", async () => {
  const v = carDrawVm();
  let decimates = 0;
  v.ctx.CarGeometry = { decimate: (geom) => { decimates++; return { ...geom, far: true }; } };
  v.carDraw.sharedRivalBodyMesh(true);
  v.carDraw.invalidateFactoryMeshCaches();
  await Promise.resolve();
  assert.equal(decimates, 0, "the retired geometry is never decimated");
  assert.equal(v.carDraw.farRivalBodyReady(), false);
  assert.equal(v.rec.freed, 1, "only the live shared handle needed freeing");

  v.carDraw.sharedRivalBodyMesh(true);
  await Promise.resolve();
  assert.equal(decimates, 1, "a new body can still schedule its far LOD");
  assert.equal(v.carDraw.farRivalBodyReady(), true);
});

test("adopting a GLB releases the shared and far procedural rival bodies", async () => {
  const v = carDrawVm();
  v.ctx.CarGeometry = { decimate: (geom) => ({ ...geom, far: true }) };
  v.carDraw.sharedRivalBodyMesh(true);
  await Promise.resolve();
  assert.equal(v.carDraw.farRivalBodyReady(), true);
  v.ctx.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) });
  v.ctx.GLTF = { toMesh: () => ({}) };
  assert.equal(await v.carDraw.loadCarModel("car.glb"), true);
  assert.equal(v.rec.freed, 2);
  assert.equal(v.carDraw.farRivalBodyReady(), false);
  assert.equal(v.carDraw.sharedRivalBodyMesh(true), null, "the model replaces the procedural rival");
});

test("a failed synchronous far rival warm can retry on the next warm", () => {
  const v = carDrawVm();
  let decimates = 0;
  v.ctx.CarGeometry = { decimate: (geom) => {
    if (++decimates === 1) throw new Error("transient far body failure");
    return { ...geom, far: true };
  } };
  v.field((_car, i) => 500 + i * 5);
  v.carDraw.warmCarAssets();
  assert.equal(v.carDraw.farRivalBodyReady(), false);
  v.carDraw.warmCarAssets();
  assert.equal(v.carDraw.farRivalBodyReady(), true);
  assert.equal(decimates, 2);
});

test("a failed idle far rival build can retry on the next far draw", async () => {
  const v = carDrawVm();
  let decimates = 0;
  v.ctx.CarGeometry = { decimate: (geom) => {
    if (++decimates === 1) throw new Error("transient far body failure");
    return { ...geom, far: true };
  } };
  v.carDraw.sharedRivalBodyMesh(true);
  await Promise.resolve();
  assert.equal(v.carDraw.farRivalBodyReady(), false);
  v.carDraw.sharedRivalBodyMesh(true);
  await Promise.resolve();
  assert.equal(v.carDraw.farRivalBodyReady(), true);
  assert.equal(decimates, 2);
});

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

// THE COCKPIT LENS (car-draw.js drawMirrorLens, 2026-10-03): the HUD mirror's
// LIVE image while that pass draws (gfx.drawMirrorGlass), else the sky-tint
// fallback — exactly one of the two on every frame. Neither left the housings
// as flat black slabs (2026-10-02); both would lay the fallback over the live
// view. The real function runs against stubs of the six names it reads.
test("the cockpit lens draws the live mirror glass XOR the sky-tint fallback", () => {
  const src = read("js/car/car-draw.js");
  const fn = fnSource(src, "function drawMirrorLens(");
  const QUADS = [[[-0.5, 0.75, 0.9], [-0.7, 0.75, 0.9], [-0.7, 0.8, 0.9], [-0.5, 0.8, 0.9]]];
  const GLASS = { glass: true }, FB = { fallback: true };
  const run = ({ mp = "drawing", member = true, accepts = true, texMesh = true, nite = false }) => {
    const calls = [];
    const gfx = { draw: (m, b, o) => calls.push(["fallback", m, o.emissive]) };
    if (member) gfx.drawMirrorGlass = (m, b) => { calls.push(["glass", m, b]); return accepts; };
    const MirrorPass = { instance: () => (mp === null ? null : { drawing: () => mp === "drawing" }) };
    const make = new Function("G", "MirrorPass", "Car3D", "teamDecalState", "getMirrorGlass", "getMirrorFallback",
      `const V = G;   // car-draw's read-only render view (#9284 m3)
       const _mirrorFbOpts = { doubleSided: true, emissive: 0.55 }, _glassBase = new Float32Array(16);
       let _glassQuads = null, _glassLive = 0, _glassFb = 0;
       ${fn}
       return { draw: drawMirrorLens, counts: () => [_glassLive, _glassFb], quads: () => _glassQuads };`);
    const lens = make({ gfx }, MirrorPass, { cockpitMirrorGlass: () => QUADS },
      () => ({ parts: { _visual: { cockpit: { mirror: 1 } } } }),
      (q) => (q === QUADS && texMesh ? GLASS : null), (q) => (q === QUADS ? FB : null));
    const base = new Float32Array(16).fill(2);
    const live = lens.draw({ team: {} }, base, nite);
    return { calls, live, base, counts: lens.counts(), quads: lens.quads() };
  };
  // Live: one glass draw, on the cached glass mesh and the body's own matrix.
  let r = run({});
  assert.equal(r.live, true);
  assert.deepEqual(r.calls.map((c) => c[0]), ["glass"]);
  assert.equal(r.calls[0][1], GLASS);
  assert.equal(r.calls[0][2], r.base, "the lens rides the cockpit body's matrix");
  assert.deepEqual(r.counts, [1, 0]);
  assert.equal(r.quads, QUADS, "glassState() projects the lens it drew");
  // The backend refuses (no image yet, dead, the PiP, an open pass): the fallback, once.
  r = run({ accepts: false });
  assert.equal(r.live, false);
  assert.deepEqual(r.calls.map((c) => c[0]), ["glass", "fallback"], "a refused glass drew nothing — the fallback covers it");
  assert.deepEqual(r.counts, [0, 1]);
  // The pass not drawing, no pass at all, a backend without the member, no
  // textured mesh: the fallback only, and the backend is never asked.
  for (const o of [{ mp: "off" }, { mp: null }, { member: false }, { texMesh: false }]) {
    r = run(o);
    assert.deepEqual(r.calls.map((c) => c[0]), ["fallback"], JSON.stringify(o));
    assert.equal(r.calls[0][1], FB);
    assert.deepEqual(r.counts, [0, 1], JSON.stringify(o));
  }
  // The fallback's look: day emissive 0.55; night shows the dim night-env mesh
  // at emissive ~0.85 (was 0.08 × day-sky bands + glossy specular → 7–10× too bright).
  assert.equal(run({ mp: "off" }).calls[0][2], 0.55);
  assert.equal(run({ mp: "off", nite: true }).calls[0][2], 0.85);
  // drawCockpitRig reaches it for every procedural cockpit, and it is the ONLY fallback draw.
  assert.match(fnSource(src, "function drawCockpitRig("), /if \(!carModelBuf\) drawMirrorLens\(c, base, nite\);/);
  assert.equal(src.split("getMirrorFallback(").length - 1, 1, "getMirrorFallback is drawn from drawMirrorLens only");
  // Matte fallback — no day-env / lamp-specular blowout on the sky-tint card.
  assert.match(src, /roughness:\s*0\.92/);
  assert.match(fn, /getMirrorFallback\(quads,\s*!!nite\)/);
});

// THE MIRROR AND THE PiP DRAW EVERY CAR'S FLAP SET. The moveable wing elements
// are not in the body mesh and drawMirrorCar never drew them, so every wing in
// the mirror and on the PiP was its main plane only. Now one `still` call per
// car (game.js drawAeroFlaps -> ONE static CarMesh set; field-lod.test.mjs
// proves that draw), driven here through the REAL CarDraw and MirrorPass.
test("the mirror and the PiP draw every car's flap set, still, one call per body", () => {
  const v = carDrawVm();
  v.G.teamIdx = 0; v.G.driverIdx = 0;
  v.field((c, i) => (c.isPlayer ? 1000 : 1000 - 9 * i));
  v.G.cars.forEach((c, i) => { c.aeroX = i % 2 ? 1 : 0.25; });
  v.carDraw.warmCarAssets();
  const mp = v.mirror();
  const check = (why) => {
    const bodies = v.rec.draws.filter((m) => m.kind === "body");
    assert.ok(bodies.length >= 1, why + ": cars drawn");
    // The main pass's selection: body-only + BARE planted wheels; a whole-car
    // (baked-wheel) mesh or a caster never reaches the second camera.
    assert.deepEqual(v.rec.draws.filter((m) => m.kind === "whole" || m.kind === "sh"), [], why + ": no whole-car mesh, no caster");
    assert.equal(v.rec.draws.filter((m) => m.kind === "wheel").length, 4 * bodies.length, why + ": four rotating wheels per body");
    assert.deepEqual(v.rec.draws.filter((m) => m.kind === "wheelFixed"), [], why + ": BARE wheels (no fixed layer)");
    assert.deepEqual(v.rec.flaps.map((f) => f.team), bodies.map((b) => b.team), why + ": a flap set per body, in order");
    assert.ok(v.rec.flaps.every((f) => f.still && f.only === null), why + ": the static set, both wings");
    const byZ = new Map(v.G.cars.map((c) => [String(c.s), c]));
    for (const f of v.rec.flaps) {
      const c = byZ.get(f.m.split(",")[1]);
      assert.ok(c && c.team.id === f.team && c.aeroX === f.blend, why + ": on that car's own matrix, at its own aeroX");
    }
    v.rec.draws.length = 0; v.rec.flaps.length = 0;
  };
  v.rec.draws.length = 0; v.rec.flaps.length = 0;
  v.draw(mp);
  assert.equal(mp.state().cars, 6);
  check("mirror");
  v.classes.add("bc-on");
  for (const sub of [v.G.cars[7], v.G.player]) {
    mp.setSubject(sub, "tcam");
    v.draw(mp);
    assert.equal(mp.state().pip.shown, true);
    check("PiP " + sub.code);
  }
});

// carVisual on the real CarDraw: a build that RESOLVES to the factory parts is
// the factory car (no stamp, no setup — the factory key), whatever object holds it.
test("carVisual: a career shelf equal to the works build keys the factory; an upgrade keys its own build", () => {
  const up = Object.assign({}, WORKS, { aero: "outwash_max" });
  const v = carDrawVm({ career: {} });
  const team = v.teams[0], other = v.teams[1];
  v.careerOn({ [team.id]: Object.assign({}, WORKS), [other.id]: up });
  const cv = (t, own) => ({ ...v.ctx.CarDraw.carVisual(t, 7, own, v.G.getTeamParts) });
  assert.deepEqual(cv(team, false), { visualSetup: null, visStamp: "", visPaint: "", visSh: "" }, "R&D seeded with the works shelf: the factory car");
  const stamp = Object.values(up).join(",");
  assert.deepEqual(cv(other, false), { visualSetup: up, visStamp: stamp, visPaint: stamp + ":7", visSh: stamp + ":sh" }, "a real upgrade: its own key");
  assert.deepEqual(cv(v.teams[2], false), { visualSetup: null, visStamp: "", visPaint: "", visSh: "" }, "no bag yet: factory");
  assert.equal(cv(team, true).visStamp, ["hi-df", "", "", "", "", "", "", "soft", "", "", "", ""].join(","), "own: the saved build, stamped as before");
  v.careerOn(null);
  assert.equal(cv(other, false).visStamp, "", "outside career every rival is the factory car");
});

// THE CAREER RACE ENTRY. Once a career's R&D has started, CareerAiDev.ensureSeed
// gives a team a fitted shelf — a copy of the works build until a step lands —
// and makeCars stamped every such rival with its own key, while the menu prep
// keyed the factory: ~21 bodies and ~11 casters (~32 ms each) rebuilt behind the
// race-entry card, and the prep's 21 + the race's 21 bodies past the 40-entry LRU.
// MY TEAM's hire races the saved build and was prepped as a factory car too.
test("a career field and MY TEAM's hire: after the menu prep, race entry builds no body and no caster", async () => {
  const cap = Number(read("js/car/car-draw.js").match(/TEAM_MESH_CACHE_MAX\s*=\s*(\d+)/)[1]);
  const shelf = (v, upgraded) => Object.fromEntries(v.teams.filter((t) => v.ctx.Teams.isReal(t)).map((t, i) =>
    [t.id, upgraded.includes(i) ? Object.assign({}, WORKS, { aero: "up" + i }) : Object.assign({}, WORKS)]));
  const count = (v, k, from = 0) => v.rec.builds.slice(from).filter((b) => b.kind === k).length;
  const raceEntry = (v, menu, label) => {
    v.field((c, i) => 3000 - 9 * i);
    v.carDraw.warmCarAssets();
    assert.deepEqual(v.rec.builds.slice(menu), [], label + ": every body and caster a cache hit at race entry");
    const mp = v.mirror();
    v.draw(mp);
    v.classes.add("bc-on");
    for (const c of v.G.cars) { mp.setSubject(c, "tcam"); v.draw(mp); }
    assert.deepEqual(v.rec.builds.slice(menu), [], label + ": the mirror and the PiP over every car: no build");
    assert.equal(v.rec.freed, 0, label + ": no live mesh evicted");
  };
  // (1) R&D under way: every rival seeded, two teams upgraded — prepped with the career known.
  {
    const v = carDrawVm({ casters: true, career: {} });
    v.careerOn(shelf(v, [1, 6]));
    v.G.teamIdx = 3; v.G.driverIdx = 0;
    await v.carDraw.prepareMenuCarAssets(() => true);
    const bodies = count(v, "body") - 1, casters = count(v, "sh");
    assert.deepEqual([count(v, "whole"), bodies, casters], [0, 11, 13],
      "21 rival seats on 11 body builds, a teammate derived from its team's (#4219; 2 upgraded teams on their own keys); a :sh per team (an upgrade's own) + the player's build + shared LOD silhouette (D·DP3)");
    assert.ok(bodies <= cap && casters <= cap);
    raceEntry(v, v.rec.builds.length, "career");
  }
  // (2) The prep ran BEFORE the career's shelves existed (factory keys), and the
  // race runs on works-copy shelves: still the factory car, still all hits.
  {
    const v = carDrawVm({ casters: true });
    v.G.teamIdx = 3; v.G.driverIdx = 0;
    await v.carDraw.prepareMenuCarAssets(() => true);
    const menu = v.rec.builds.length;
    v.careerOn(shelf(v, []));
    raceEntry(v, menu, "works-copy shelves");
  }
  // (3) MY TEAM: you and the hire, both on the saved build.
  {
    const v = carDrawVm({ casters: true, career: {} });
    const T = v.ctx.Teams;
    v.teams.push(Object.assign({}, T.DEFAULT_CUSTOM, { drivers: [{ name: "You", code: "YOU", num: 99 }, { name: "Hire", code: "HIR", num: 98 }] }));
    v.careerOn(shelf(v, [2]));
    v.G.teamIdx = v.teams.length - 1; v.G.driverIdx = 0;
    await v.carDraw.prepareMenuCarAssets(() => true);
    const hire = v.rec.builds.filter((b) => b.kind === "body" && b.num === 98);
    assert.equal(hire.length, 1, "the hire's body is prepped once, on the saved build's key");
    raceEntry(v, v.rec.builds.length, "MY TEAM");
    assert.ok(v.G.cars.find((c) => c.num === 98).visStamp, "the hire races the saved build (its own stamp)");
  }
});

// THE STEPPED RACE WARM (perf hunt 4 F3.3, apex26.carWarmSlice). warmCarAssets was
// one main-thread task per race entry: 0.91 s GLX, 1.05-1.10 s three.js, 3.17 s WGX
// on the macOS census (471, spa dusk). warmCarAssetsAsync runs the SAME four phases
// per car (body, atlas, caster, FieldLod set) and yields once a slice has spent 8 ms,
// so a task holds one heavy piece. A fake clock charges each heavy piece (a Car3D
// build, an atlas paint, a flap solve) 20-40 ms; the recording renderer says what
// was built. Knob 0: the single sync task, and the menu prep without the lod steps.
function warmRig(opts = {}) {
  const v = carDrawVm(Object.assign({ casters: true }, opts));
  const ctx = v.ctx, got = { atlases: [], uploads: 0, solves: 0, yields: 0, slice: 0, maxSlice: 0 };
  let clock = 0;
  const heavy = (ms) => { clock += ms; got.slice++; got.maxSlice = Math.max(got.maxSlice, got.slice); };
  ctx.performance = { now: () => clock };
  const build = ctx.Car3D.build;
  ctx.Car3D.build = (c1, c2, o) => { heavy(30); return build(c1, c2, o); };
  ctx.Car3D.aeroFlaps = () => { heavy(40); got.solves++; return []; };
  ctx.LiveryTex = { buildAtlas: (id, _liv, num) => { heavy(20); got.atlases.push(id + ":" + num); return { width: 8, height: 8 }; } };
  v.G.gfx.createTexture = (cv) => ({ cv });
  v.G.gfx.uploadTexture = () => { got.uploads++; };
  ctx.setTimeout = (fn) => { got.yields++; got.slice = 0; Promise.resolve().then(fn); return 0; };
  const warns = () => JSON.stringify(ctx.Log.records({ ns: "gfx" }).filter((r) => /warm-up failed|preparation failed/.test(r.msg || "")).map((r) => r.msg));
  return { v, got, warns };
}
test("warmCarAssetsAsync builds exactly warmCarAssets' set, one heavy piece per task", async () => {
  const a = warmRig(), b = warmRig();
  a.v.field((c, i) => 3000 - 9 * i); b.v.field((c, i) => 3000 - 9 * i);
  a.v.carDraw.warmCarAssets();
  assert.equal(a.got.yields, 0, "the sync warm never yields");
  assert.ok(a.got.maxSlice > 40, "…so the whole field is one task (" + a.got.maxSlice + " heavy pieces)");
  assert.equal(await b.v.carDraw.warmCarAssetsAsync(() => true), true, "ran to the end");
  assert.deepEqual(b.v.rec.builds, a.v.rec.builds, "the same bodies and casters, in the same order");
  assert.deepEqual(b.got.atlases, a.got.atlases, "the same livery atlases");
  assert.equal(b.v.rec.wheels, a.v.rec.wheels, "the same planted field wheels");
  assert.equal(b.got.solves, a.got.solves, "the same flap solves");
  // 21 rivals (lodWarm) + the player (warmLazyRaceMeshes, D·DP3 flap-mesh mint).
  assert.equal(b.got.solves, 22, "one per rival plus the player (Car3D memoises per recipe; the warm asks once a car)");
  assert.equal(b.got.uploads, 22, "every atlas pushed to the GPU now (TLX's deferred upload), as the menu prep does");
  assert.equal(a.got.uploads, 22, "the sync warm too, with the knob on");
  assert.equal(b.got.maxSlice, 1, "no task holds more than one heavy piece");
  assert.ok(b.got.yields >= 22 * 2, "it yielded between the pieces (" + b.got.yields + ")");
  assert.deepEqual([a.warns(), b.warns()], ["[]", "[]"], "no phase threw");
  const ready = b.v.ctx.Log.records({ ns: "gfx" }).filter((r) => /^race car assets ready/.test(r.msg || ""));
  assert.equal(ready.length, 1, "the end-of-build line quali.spec.js waits on, once");
});
// opts.deferRear (game.js race entry): a car more than one slot behind the player hands its atlas upload and
// caster to drainDeferredCarWarm, which the countdown frames drain in grid order. The eager set is the player
// and the cars it sees first; the drained total equals the eager warm's set (same atlases, casters and uploads).
test("warmCarAssetsAsync deferRear: the rear grid's uploads and casters wait for the countdown drain", async () => {
  const eager = warmRig(), rear = warmRig();
  for (const r of [eager, rear]) { r.v.field((c, i) => 3000 - 9 * i); r.v.G.cars.forEach((c, i) => { c.gridPos = i + 1; }); }
  const playerPos = rear.v.G.cars.find((c) => c.isPlayer).gridPos;
  assert.equal(await eager.v.carDraw.warmCarAssetsAsync(() => true), true);
  assert.equal(await rear.v.carDraw.warmCarAssetsAsync(() => true, 8, { deferRear: true }), true, "ran to the end");
  const front = rear.v.G.cars.filter((c) => c.isPlayer || c.gridPos <= playerPos + 1).length;
  assert.equal(rear.got.uploads, front, "uploads now: the player and the cars up to one slot behind it (" + front + " of 22)");
  assert.equal(rear.got.atlases.length, front, "and only those atlases are painted under the cover (GLX/WGX/mobile TLX upload inside createTexture)");
  const casters = (r) => r.v.rec.builds.filter((b) => b.kind === "sh").length;
  assert.ok(casters(rear) < casters(eager), "fewer casters before the lights (" + casters(rear) + " < " + casters(eager) + ")");
  assert.equal(rear.v.ctx.Log.records({ ns: "gfx" }).filter((r) => /^race car assets ready/.test(r.msg || "")).length, 1, "the ready line, once");
  // The countdown drains one piece a frame (a 4 ms budget with the fake clock charging 20-40 ms a piece).
  const lights = true;   // game.js under state "count": each frame's first piece runs
  let left = rear.v.carDraw.drainDeferredCarWarm(4, lights), frames = 1;
  const first = left;
  while (left > 0 && frames < 100) { left = rear.v.carDraw.drainDeferredCarWarm(4, lights); frames++; }
  assert.equal(left, 0, "drained");
  // The fake clock moves only on a heavy piece (a caster build), so a frame drains the uploads before it and one caster.
  assert.ok(frames > 1 && frames <= first, "the queue drains across frames, a budget each (" + frames + " frames for " + first + " pieces)");
  assert.equal(rear.got.uploads, 22, "every atlas uploaded once the drain is done");
  assert.deepEqual(rear.got.atlases.slice().sort(), eager.got.atlases.slice().sort(), "and every atlas painted, the same set");
  const sig = (r) => r.v.rec.builds.map((b) => b.kind + ":" + b.team + ":" + b.num).sort();
  assert.deepEqual(sig(rear), sig(eager), "the same bodies and casters in the end (order aside)");
  assert.equal(rear.v.carDraw.drainDeferredCarWarm(4), 0, "idempotent when empty");
  assert.deepEqual([eager.warns(), rear.warns()], ["[]", "[]"], "no phase threw");
});
// perf hunt 2026-11-24 #4: the budget was checked only after each piece, so a 27-39 ms caster ran whole on a
// 4 ms frame after a green that skips the lights (go, goRolling). A piece whose kind last cost more than the
// budget left now waits; under the lights (first = true) the first piece of a frame still runs.
test("drainDeferredCarWarm skips a piece whose last measured cost exceeds the budget left; the crew rig is never stranded", async () => {
  const r = warmRig();
  r.v.field((c, i) => 3000 - 9 * i); r.v.G.cars.forEach((c, i) => { c.gridPos = i + 1; });
  assert.equal(await r.v.carDraw.warmCarAssetsAsync(() => true, 8, { deferRear: true }), true);
  const casters = () => r.v.rec.builds.filter((b) => b.kind === "sh").length;
  // Drain up to the first caster, which measures its kind at 30 ms (one fake Car3D build).
  let left = r.v.carDraw.drainDeferredCarWarm(4, true), guard = 0;
  const c0 = casters();
  while (casters() === c0 && left > 0 && guard++ < 50) left = r.v.carDraw.drainDeferredCarWarm(4, true);
  assert.ok(casters() > c0, "a caster ran and was measured");
  assert.ok(left > 0, "pieces still queued");
  // The crew rig (#5051) sits at the tail, behind atlases and casters known to cost 20-30 ms.
  let crewWarms = 0;
  r.v.ctx.PitCrewAnim = { warm: () => { crewWarms++; } };
  const crew = 1;
  const c1 = casters(), u1 = r.got.uploads;
  assert.equal(r.v.carDraw.drainDeferredCarWarm(4), left - crew, "a race frame skips every piece whose kind is known to cost 20-30 ms > 4 ms, and still warms the crew rig behind them");
  assert.deepEqual([casters(), r.got.uploads, crewWarms], [c1, u1, 1], "no caster built, no atlas uploaded; the rig warmed");
  assert.equal(r.v.carDraw.drainDeferredCarWarm(4), left - crew, "nothing left that fits: 0 pieces, no starving loop");
  assert.equal(r.v.carDraw.drainDeferredCarWarm(4, true), left - crew - 1, "under the lights the first piece of a frame still runs, so the countdown drains");
  assert.equal(r.warns(), "[]");
});
// #8210: a skip must not strand a piece. After a green that skips the lights every call is a race frame (first
// unset); with both kinds measured over the 4 ms budget (the fake clock charges 20-30 ms a piece) the old rule took
// nothing ever again, and each piece built on its first draw mid-race. A quiet window (8 empty race frames) takes ONE
// piece alone in its frame, so the queue drains in a bounded number of frames and no frame runs two heavy pieces.
test("drainDeferredCarWarm drains an over-budget kind in quiet windows after a lights-skipping green (#8210)", async () => {
  const r = warmRig();
  r.v.field((c, i) => 3000 - 9 * i); r.v.G.cars.forEach((c, i) => { c.gridPos = i + 1; });
  assert.equal(await r.v.carDraw.warmCarAssetsAsync(() => true, 8, { deferRear: true }), true);
  const casters = () => r.v.rec.builds.filter((b) => b.kind === "sh").length;
  const now = () => r.v.ctx.performance.now();
  // The probe drain (#8205's shape): measure both kinds heavy, an atlas (20 ms) and a caster (30 ms).
  let left = r.v.carDraw.drainDeferredCarWarm(4, true), guard = 0;
  while ((casters() === 0 || r.got.uploads === 0) && left > 0 && guard++ < 50) left = r.v.carDraw.drainDeferredCarWarm(4, true);
  assert.ok(casters() > 0 && r.got.uploads > 0 && left > 1, "both kinds measured over budget, pieces still queued (" + left + ")");
  r.v.ctx.PitCrewAnim = { warm: () => {} };
  const QUIET = 8;
  // A restart (red flag, RACE AGAIN) re-queues: a count left from the last race opens no early window.
  // Starve to a full window's count (a cached piece costs 0 and lets its kind through, so wait for 8 still frames).
  for (let still = 0, g = 0; still < QUIET && g++ < 200;) { const n = r.v.carDraw.drainDeferredCarWarm(4); still = n === left ? still + 1 : 0; left = n; }
  assert.equal(await r.v.carDraw.warmCarAssetsAsync(() => true, 8, { deferRear: true }), true, "restart's warm");
  const tr = now();
  left = r.v.carDraw.drainDeferredCarWarm(4);
  assert.equal(now(), tr, "the restart's first race frame runs nothing heavy: no stale window");
  assert.ok(left > 1, "pieces queued for the restart (" + left + ")");
  const start = left;
  let frames = 0, taken = 0, maxFrameMs = 0, emptyRun = 0, maxEmptyRun = 0;
  while (left > 0 && frames < 1000) {
    const t = now(), n = r.v.carDraw.drainDeferredCarWarm(4);
    frames++; maxFrameMs = Math.max(maxFrameMs, now() - t);
    if (n < left) { taken++; emptyRun = 0; }
    else { assert.equal(now(), t, "a frame outside a window spends nothing"); maxEmptyRun = Math.max(maxEmptyRun, ++emptyRun); }
    left = n;
  }
  assert.equal(left, 0, "the race frames drained every over-budget piece");
  assert.ok(frames <= start * (QUIET + 1), "bounded: " + frames + " frames for " + start + " pieces (≤ " + (QUIET + 1) + " a piece)");
  assert.ok(maxFrameMs <= 30, "no frame ran more than one heavy piece, cheap cache hits may ride along (" + maxFrameMs + " ms on the fake clock)");
  assert.equal(maxEmptyRun, QUIET, "each window opens after exactly " + QUIET + " empty race frames");
  assert.ok(taken > 1, "drained over several windows (" + taken + " frames took a piece)");
  assert.equal(r.warns(), "[]");
});
// #15620 S3: a start that skips the lights (a flying lap, a mid-race JUMP IN) has no countdown frame to drain the rig in,
// so it built whole in a race frame. opts.noLights builds it as a yielded step under the cover; #5051 still holds (built
// before the box). Clip data not landed (warm() false): the queue keeps it, as with lights.
test("warmCarAssetsAsync noLights: the crew rig is its own step under the cover, never a race frame's (#15620 S3)", async () => {
  const go = async (opts, ready = true) => {
    const r = warmRig(), crew = [];
    r.v.field((c, i) => 3000 - 9 * i); r.v.G.cars.forEach((c, i) => { c.gridPos = i + 1; });
    // PitCrewAnim.warm's contract: nothing until the clip data is in, one build, then cache hits.
    r.v.ctx.PitCrewAnim = { warm: (G, c) => { if (ready && !crew.length) crew.push({ me: c.isPlayer, slice: r.got.slice }); return ready; } };
    assert.equal(await r.v.carDraw.warmCarAssetsAsync(() => true, 8, { deferRear: true, ...opts }), true);
    const covered = crew.length; ready = true;   // late clip data lands once the race runs
    let left = r.v.carDraw.deferredCarWarm(), n = 0;
    while (left > 0 && n++ < 1000) left = r.v.carDraw.drainDeferredCarWarm(4);   // race frames: no lights
    assert.equal(left, 0, "the rest of the queue drains");
    assert.equal(r.warns(), "[]");
    return { crew, covered, race: crew.length - covered };
  };
  const roll = await go({ noLights: true });
  assert.deepEqual([roll.covered, roll.race], [1, 0], "built once under the cover, not in a race frame");
  assert.deepEqual(roll.crew[0], { me: true, slice: 0 }, "the player's rig, alone in its slice");
  const lights = await go({});
  assert.deepEqual([lights.covered, lights.race], [0, 1], "a start with lights queues it, as before");
  const late = await go({ noLights: true }, false);
  assert.deepEqual([late.covered, late.race], [0, 1], "clip data late: the queue still builds it");
});
// status(), not intro(): intro() is null once armed (a pause-menu RESTART of a JUMP IN), and a WATCH runs its countdown.
test("game.js calls a flying lap and a driven mid-race JUMP IN starts without lights", () => {
  const expr = /noLights: (.+) \}\)\)\);/.exec(gameSource())?.[1];
  assert.ok(expr, "startRaceBody passes noLights");
  const rule = vm.runInNewContext("(isTimeTrial, isQuali, realRace) => " + expr, {}, { filename: "vm-slice:startRaceBody" });
  const noLights = (o, status = { active: false }) => rule(() => !!o.tt, () => !!o.quali, { status: () => status });
  assert.deepEqual([noLights({ tt: 1 }), noLights({ quali: 1 }), noLights({})], [true, true, false]);
  const jump = { active: true, armed: true, startLap: 12, watch: false };
  assert.equal(noLights({}, jump), true, "a JUMP IN, restarted or not");
  assert.equal(noLights({}, { ...jump, startLap: 1 }), false, "from lap 1 it has its lights");
  assert.equal(noLights({}, { ...jump, watch: true }), false, "a WATCH runs its countdown");
});
test("warmCarAssetsAsync stops when current() goes false; carWarmSlice=0 is today's single task", async () => {
  {
    const r = warmRig();
    r.v.field((c, i) => 3000 - 9 * i);
    let live = true;
    const p = r.v.carDraw.warmCarAssetsAsync(() => live);
    live = false;
    assert.equal(await p, false, "abandoned at the first yield");
    assert.ok(r.v.rec.builds.length <= 1, "one heavy piece, then nothing (" + r.v.rec.builds.length + " builds)");
  }
  {
    const r = warmRig(), s = warmRig();
    r.v.G.store.set("carWarmSlice", 0); s.v.G.store.set("carWarmSlice", 0);
    r.v.field((c, i) => 3000 - 9 * i); s.v.field((c, i) => 3000 - 9 * i);
    assert.equal(await r.v.carDraw.warmCarAssetsAsync(() => true), true);
    s.v.carDraw.warmCarAssets();
    assert.equal(r.got.yields, 0, "knob 0: no yield — the one sync task");
    assert.deepEqual(r.v.rec.builds, s.v.rec.builds, "…building the same set");
    assert.deepEqual([r.got.uploads, s.got.uploads], [0, 0], "…with no upload of its own (today's race warm)");
  }
});
test("the menu prep solves the rivals' flaps and builds their planted wheels (carWarmSlice); race entry's lod phase hits", async () => {
  {
    const r = warmRig();
    r.v.G.teamIdx = 3; r.v.G.driverIdx = 0;
    await r.v.carDraw.prepareMenuCarAssets(() => true);
    assert.equal(r.got.solves, 22, "a flap solve per rival plus the player, in the menu (D·DP3)");
    const wheels = r.v.rec.wheels;
    assert.ok(wheels > 0, "the field wheel pair, in the menu");
    assert.ok(r.got.maxSlice <= 2, "a prep step is at most body + atlas, as before (" + r.got.maxSlice + ")");
    assert.equal(r.warns(), "[]", "no prep step threw");
    const menu = r.v.rec.builds.length;
    r.v.field((c, i) => 3000 - 9 * i);
    r.v.carDraw.warmCarAssets();
    assert.deepEqual(r.v.rec.builds.slice(menu), [], "race entry: bodies and casters all hits");
    assert.equal(r.v.rec.wheels, wheels, "race entry: the field wheels a hit");
  }
  {
    const r = warmRig();
    r.v.G.store.set("carWarmSlice", 0);
    r.v.G.teamIdx = 3; r.v.G.driverIdx = 0;
    await r.v.carDraw.prepareMenuCarAssets(() => true);
    assert.deepEqual([r.got.solves, r.v.rec.wheels], [0, 0], "knob 0: the menu prep as before (no lod steps)");
  }
});

// TEAM_MESH_CACHE_MAX bounds teamMeshes AND teamBodies (two LRUs of 40). What
// the menu prep now holds, measured on the REAL CarDraw: the real 11-team grid,
// the casters on, the race warm and the mirror/PiP over every car afterwards —
// nothing built after the menu (race entry is all hits) and nothing evicted.
test("the bounded team caches hold the menu prep, the race warm and the mirror with nothing evicted", async () => {
  const cap = Number(read("js/car/car-draw.js").match(/TEAM_MESH_CACHE_MAX\s*=\s*(\d+)/)[1]);
  for (const pick of ["real", "legends"]) {
    const v = carDrawVm({ casters: true, legends: pick === "legends" });
    v.G.teamIdx = pick === "legends" ? v.teams.length - 1 : 3;
    v.G.driverIdx = 1;
    await v.carDraw.prepareMenuCarAssets(() => true);
    {
      const count = (k) => v.rec.builds.filter(b => b.kind === k).length;
      // Bodies: playerBodyMesh (its own cache) + teamBodyMesh per rival seat the
      // menu lists: 21 real; LEGENDS preps ONLY the picked legend, as the race
      // grids one seat (game.js seatsFor): 21 + the picked legend's key = 22.
      // A teammate's body is derived from its team's one build (#4219): 11 builds.
      const teamBodies = count("body") - 1, casters = count("sh");
      assert.deepEqual([pick, count("whole"), teamBodies, casters],
        [pick, 0, 11, 13],
        "menu: no whole car; the rivals' bodies; a :sh per team (+ the picked team's) + the player's own build");
      assert.ok(teamBodies <= cap && casters <= cap, `teamBodies ${teamBodies} / teamMeshes ${casters} within ${cap}`);
      const menu = v.rec.builds.length;
      v.field((c, i) => 3000 - 9 * i);
      v.carDraw.warmCarAssets();
      assert.deepEqual(v.rec.builds.slice(menu), [], "race entry's warm span: every body and caster a cache hit");
      const mp = v.mirror();
      v.draw(mp);
      v.classes.add("bc-on");
      for (const c of v.G.cars) { mp.setSubject(c, "tcam"); v.draw(mp); }
      assert.deepEqual(v.rec.builds.slice(menu), [], "the mirror and the PiP over every car: no build");
      assert.equal(v.rec.freed, 0, "no live mesh evicted, menu -> race -> mirror");
    }
  }
});

// putBoundedMesh promotes a hit by STAMP (one Map write) instead of indexOf +
// splice + push. The contract the counts above rely on is unchanged: a hit
// promotes, the least recently used is evicted, each victim freed once. Checked
// against the old array implementation over a long random sequence.
test("putBoundedMesh's stamp LRU evicts exactly what the old reorder-on-hit LRU did", () => {
  const freedNew = [];
  // The real LRU (js/car/bounded-cache.js, #7516), with car-draw's default disposer.
  const BoundedCache = new Function(read("js/car/bounded-cache.js") + "\nreturn BoundedCache;")();
  const put = (cache, order, key, create, max) => BoundedCache.put(cache, order, key, create, max, (m) => freedNew.push(m));
  function oldPut(cache, order, key, create, max, free) {
    if (cache[key]) {
      if (order[order.length - 1] !== key) { const i = order.indexOf(key); if (i >= 0) order.splice(i, 1); order.push(key); }
      return cache[key];
    }
    const mesh = create(); cache[key] = mesh; order.push(key);
    while (order.length > max) { const old = order.shift(); const v = cache[old]; delete cache[old]; free(v); }
    return mesh;
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const cNew = {}, oNew = [], cOld = {}, oOld = [], freedOld = [];
  for (let i = 0; i < 4000; i++) {
    const key = "k" + Math.floor(rnd() * 12);
    const a = put(cNew, oNew, key, () => ({ key, i }), 5);
    const b = oldPut(cOld, oOld, key, () => ({ key, i }), 5, (m) => freedOld.push(m));
    assert.deepEqual(a, b, `step ${i}: the same mesh for ${key}`);
    assert.deepEqual(Object.keys(cNew).sort(), Object.keys(cOld).sort(), `step ${i}: the same resident keys`);
  }
  assert.deepEqual(freedNew, freedOld, "the same victims, in the same order");
  assert.ok(freedNew.length > 100, "the sequence exercised eviction");
});

// THE PLAYER'S CASTER IN A FIRST-PERSON VIEW (2026-10-04). Cockpit, helmet and
// visor draw cockpitBodyMesh (no driver, the player's own halo) at the
// camera-anchored cockpit matrix; the car and lamp maps cast the EXTERIOR
// silhouette at the grounded matrix. Its helmet crown (~0.83 m) sits ~0.3 m
// over the sidepod tops, past the 0.32 m bias, so with the factory halo it
// stamped dark blobs on the cockpit sides that nothing visible cast. The real
// CarDraw, the real ShadowPass and the real vantage.js in one VM: in first
// person the player casts cockpitShadowMesh (the whole car, no driver, its own
// halo; 2026-10-05, next test) at the drawn matrix, outside it the silhouette
// at livePlayerMat, in both the car map and the lamp map.
test("first-person views cast the first-person caster at the cockpit matrix; exterior views the silhouette at the ground matrix", () => {
  const v = carDrawVm({ casters: true });
  const { ctx, G, carDraw } = v;
  ctx.CamModes.CAM_MODES.push({ id: "helmet" });
  ctx.CockpitOpts.layout = () => ({ eyeF: -0.10, eyeU: 0.75 });      // a custom seat
  for (const f of ["js/camera/vantage-ride.js", "js/camera/vantage.js", "js/render/shared/shadow-pass.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  v.field((c, i) => 1000 + 9 * i);
  const player = G.player;
  let pass = null;
  const casts = [];
  Object.assign(G.gfx, {
    shadowBegin() {}, shadowEnd() {}, castShadowChunked() {},
    carShadowBegin: () => { pass = "car"; }, carShadowEnd: () => { pass = null; }, carShadowKeep() {},
    lampShadowBegin: () => { pass = "lamp"; }, lampShadowEnd: () => { pass = null; }, lampShadowKeep() {},
    castShadow: (mesh, m) => { if (pass) casts.push({ pass, mesh, m: Array.from(m) }); },
  });
  G.track = { total: 5000, propTop: 20, meshes: { terrain: {}, road: {}, props: {} } };
  G.camEye = [0.31, 1.07, 1000.4]; G.camTgt = [0.2, 1, 1030];
  const sp = ctx.ShadowPass.create(G, { teamMesh: carDraw.teamMesh, vStd: (x) => x, cockpitCaster: carDraw.cockpitCaster });
  // The grounded transform currentCarGroundMat in game.js writes (banked: its
  // right/up are rolled, which the camera-anchored cockpit basis is not).
  const ground = [0.995, 0.0998, 0, 0, -0.0998, 0.995, 0, 0, 0, 0, 1, 0, 0.3, 0.05, 1000.2, 1];
  const len = Math.hypot(0, 0.04, 1);
  const smp = { p: [0, 0, 1000], t: [0, 0.04 / len, 1 / len], r: [-1, 0, 0], hw: 7 };   // the player's road sample (_smpPlayer)
  const yv = 0.08;
  const frame = { sunDir: [0.36, 0.8, 0.48], sunColor: [1, 1, 1], moonGate: 0 };
  const night = { sunDir: [0, 0.97, 0.24], sunColor: [0.12, 0.14, 0.22], moonGate: 0, tailCount: 0,
    lights: [0, 18, 1005, 3, 2.8, 2.4, 40, 0, -1, 0, 0, 0.5, 0, 0, 1] };
  const cast = (camMode, f, which, state = "race") => {
    G.camMode = camMode; G.state = state; casts.length = 0;
    sp.reset();   // drop the lamp map's content key: every call here rebuilds
    sp.livePlayerMat.set(ground);
    sp.resolvePlayer(smp, yv, 0.1);
    if (which === "car") sp.sunPass(f, 0, true); else sp.lampPass(f, 0, true);
    const mine = casts.filter((k) => k.pass === which);
    assert.equal(mine.length, 1, `${which} map: one caster, the player (no rivals pooled)`);
    return mine[0];
  };
  const close = (a, b, msg, eps = 2e-3) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${msg}: [${i}] ${x} vs ${b[i]}`));
  // What the cockpit branch in game.js draws the body at: the same call over the same inputs.
  const drawnMat = () => {
    const R = [0, 0, 0], U = [0, 1, 0], F = [0, 0, 0], P = [0, 0, 0];
    ctx.GameCams.cockpitViewmodelAxes(smp.r, smp.t, yv, G.camEye, R, U, F, P, ctx.GameCams.seatFwd(), ctx.GameCams.seatUp(), 0.1);
    // Stored as game.js stores _cockMat (a Float32Array): the cast must match it bit for bit.
    return Array.from(Float32Array.from([R[0], R[1], R[2], 0, U[0], U[1], U[2], 0, F[0], F[1], F[2], 0, P[0], P[1], P[2], 1]));
  };
  const eyeAt = (m, eyeU, eyeF) => [0, 1, 2].map((i) => m[4 + i] * eyeU + m[8 + i] * eyeF + m[12 + i]);
  for (const which of ["car", "lamp"]) {
    const f = which === "car" ? frame : night;
    for (const mode of [1, 2]) {
      const k = cast(mode, f, which);
      const id = ctx.CamModes.CAM_MODES[mode].id;
      assert.equal(k.mesh, carDraw.cockpitShadowMesh(player.team, player), `${id}/${which}: the first-person caster casts`);
      assert.notEqual(k.mesh, carDraw.cockpitBodyMesh(player.team, player), `${id}/${which}: not the cockpit build (no wheels, no rear assembly)`);
      assert.notEqual(k.mesh, carDraw.teamMesh(player.team, player, true), `${id}/${which}: not the exterior silhouette (helmet, factory halo)`);
      assert.deepEqual(k.m, drawnMat(), `${id}/${which}: cast at the matrix the cockpit body is drawn with`);
      close(eyeAt(k.m, 0.75, -0.10), G.camEye, `${id}/${which}: the cockpit seat's eye sits at the camera`);
    }
    // The countdown is first person too (the car loop's race|count test).
    assert.equal(cast(1, f, which, "count").mesh, carDraw.cockpitShadowMesh(player.team, player), `count/${which}: the first-person caster`);
    // A Photo Studio POV seat under the free camera (#6397) is first person whatever camMode is, menu included.
    for (const [onboard, state] of [["helmet", "race"], ["cockpit", "race"], ["helmet", "count"]]) {
      G.dbgCam = { eye: G.camEye, target: G.camTgt, fov: 60, onboard };
      const k = cast(0, f, which, state);
      assert.equal(k.mesh, carDraw.cockpitShadowMesh(player.team, player), `POV ${onboard}/${state}/${which}: the first-person caster`);
      assert.deepEqual(k.m, drawnMat(), `POV ${onboard}/${state}/${which}: at the cockpit body's matrix`);
    }
    // Exterior: chase, and the cockpit mode under a debug camera (no rig drawn).
    for (const [mode, dbg, label] of [[0, null, "chase"], [1, { eye: [0, 50, 0] }, "debug cam"], [1, { eye: [0, 50, 0], onboard: "hood" }, "debug cam, no seat"]]) {
      G.dbgCam = dbg;
      const k = cast(mode, f, which);
      assert.equal(k.mesh, carDraw.teamMesh(player.team, player, true), `${label}/${which}: the exterior silhouette casts`);
      assert.deepEqual(k.m, Array.from(Float32Array.from(ground)), `${label}/${which}: …at the grounded livePlayerMat`);
    }
    G.dbgCam = null;
  }
  G.state = "menu";
  assert.equal(carDraw.cockpitCaster(player, smp, yv, new Float32Array(16)), null, "no first-person rig outside race/count");
  // The title's circuit shoot is state "menu": its POV seat is first person (the shadow pass skips menu players itself).
  G.dbgCam = { eye: G.camEye, target: G.camTgt, fov: 60, onboard: "helmet" };
  assert.equal(carDraw.cockpitCaster(player, smp, yv, new Float32Array(16)), carDraw.cockpitShadowMesh(player.team, player), "a POV seat on the title circuit");
  G.dbgCam = null;
  G.state = "race";
});

// THE FIRST-PERSON CASTER IS THE WHOLE CAR (2026-10-05). #840 cast the drawn
// cockpit build, and `cockpit` + noWheels drop the engine cover/airbox, the
// shark fin, the rear assembly and all four wheels: the shadow on the road was
// a hollow half-car with no wheels. The caster now keeps all of that and drops
// only what stamped #840's blobs — the driver/helmet and the factory halo with
// its head-surround attachments — carrying the player's OWN cockpit halo. The
// options car-draw.js really passes (recorded off the real CarDraw) are fed to
// the REAL Car3D, so a car3d.js gate that drifts fails here.
test("the first-person caster is the whole car minus the driver, with the player's own halo", () => {
  const v = carDrawVm({ casters: true, cam: "cockpit" });
  const { ctx, carDraw } = v;
  v.field((c, i) => 1000 + 9 * i);
  const seen = [], stub = ctx.Car3D.build;
  ctx.Car3D.build = (c1, c2, o) => { seen.push(o); return stub(c1, c2, o); };
  const halos = [0, 2, 4];
  const opts = {};
  for (const h of halos) {
    ctx.CockpitOpts.haloSize = () => h;
    seen.length = 0;
    const m = carDraw.cockpitShadowMesh(v.G.player.team, v.G.player);
    assert.equal(seen.length, 1, `halo ${h}: one caster build`);
    assert.notEqual(m, carDraw.cockpitBodyMesh(v.G.player.team, v.G.player), `halo ${h}: its own cache key, not the cockpit body`);
    opts[h] = seen[0];
    const o = seen[0];
    assert.equal(o.silhouette, true, "a depth silhouette");
    assert.equal(o.noDriver, true, "no driver: the helmet crown stamped the cockpit sides");
    assert.equal(o.ownHalo, true, "the player's halo, not the factory hoop");
    assert.equal(o.halo, h, "the player's COCKPIT halo choice");
    assert.ok(!o.noWheels && !o.cockpit, "wheels and the rear assembly stay: not the cockpit build");
  }
  // The real Car3D over those options.
  const cx = { console, Math, Object, Array, Float32Array, Uint16Array, Uint32Array, JSON, Number, String, Boolean, isFinite, isNaN, Map, Set, WeakMap };
  cx.globalThis = cx; vm.createContext(cx);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/parts.js", "js/car/liveries.js", "js/car/helmets.js",
    "js/car/car-geometry.js", "js/car/car-wheels.js", "js/car/car-material-shade.js", "js/car/car-materials.js", "js/car/car-shade.js", "js/car/car-body-geom.js", "js/car/car3d.js"]) vm.runInContext(read(f), cx, { filename: absSrc(f) });
  const Car3D = vm.runInContext("Car3D", cx);
  const C1 = [0.9, 0.1, 0.1], C2 = [0.1, 0.1, 0.9];
  for (const teamId of ["ferrari", "mclaren", "redbull"]) {
    const parts = (o) => Object.fromEntries(Car3D.build(C1, C2, Object.assign({}, o, { teamId, parts: undefined, livery: undefined, measure: true }))
      .parts.map((p) => [p.name, p]));
    const ext = parts({ silhouette: true }), ck = (h) => parts({ noWheels: true, noDriver: true, cockpit: true, halo: h });
    for (const h of halos) {
      const sh = parts(opts[h]);
      for (const name of ["wheels", "rearAssembly", "engineCover", "sidepods", "frontWing", "suspension"]) {
        assert.ok(sh[name] && sh[name].vertices > 0, `${teamId}/halo ${h}: the caster has ${name}`);
        assert.equal(sh[name].vertices, ext[name].vertices, `${teamId}/halo ${h}: ${name} is the exterior silhouette's`);
      }
      if (ext.sharkFin) assert.equal(sh.sharkFin && sh.sharkFin.vertices, ext.sharkFin.vertices, `${teamId}: the fin stays`);
      assert.ok(ext.helmet && ext.halo, `${teamId}: the exterior silhouette carries a helmet and the factory halo`);
      // part("helmet") also holds the airbox intake mouth (bodywork, top y 0.805):
      // with no driver that box is all it has, and nothing reaches the crown.
      const lid = parts({ silhouette: true, noDriver: true }).helmet;
      assert.ok(!sh.driver, `${teamId}/halo ${h}: no driver`);
      assert.equal(sh.helmet && sh.helmet.vertices, lid.vertices, `${teamId}/halo ${h}: no helmet, only the intake box`);
      assert.ok(sh.helmet.vertices < ext.helmet.vertices, `${teamId}/halo ${h}: the lid is gone`);
      assert.ok(sh.helmet.centreM[1] + sh.helmet.sizeM[1] / 2 <= 0.81, `${teamId}/halo ${h}: nothing at the 0.83 m crown`);
      assert.ok(!sh.halo, `${teamId}/halo ${h}: no factory hoop`);
      // The player's halo: the same geometry the drawn cockpit build adds for it.
      const nv = (p) => (p.cockpit ? p.cockpit.vertices : 0);   // the cockpit build with no halo emits no cockpit section
      const ownH = nv(sh) - nv(parts(opts[0])), ckH = nv(ck(h)) - nv(ck(0));
      assert.equal(ownH, ckH, `${teamId}/halo ${h}: the cockpit halo the player sees (${ckH} vertices)`);
      if (h) assert.ok(ownH > 0, `${teamId}/halo ${h}: a halo is cast`);
    }
  }
});

// ── A-H3 (perf hunt 4): the aero flaps take R1's coalescing seam, exactly as the wheel layers do ────
// game.js drawAeroFlaps hands its opaque bag through CarDraw.coOpt: on TLX (gfx.coalesce === true) the
// sibling carries `coalesce` and every flap mesh of the field draws as one instanced run per pass;
// GLX / WGX (no gfx.coalesce) and an alpha < 1 bag get the bag itself, so their draws are unchanged.
// VM census (tools/lib/game-vm.cjs, montreal, helmet, 10 s): 22 flap records over 13 meshes -> 13.
test("A-H3: drawAeroFlaps draws through CarDraw.coOpt — coalesced on TLX, the bag itself elsewhere", () => {
  const src = symbolSource("function drawAeroFlaps(");
  assert.equal(src.split("gfx.draw(").length - 1, 2, "no other draw in drawAeroFlaps bypasses the seam");
  const v = carDrawVm();
  const draws = [];
  const gfx = { draw: (mesh, m, o) => draws.push({ mesh, o }) };
  const CarMesh = { getAeroFlapSet: () => ({ set: true }), getAeroFlap: () => ({ flap: true }) };
  const Car3D = { aeroFlaps: () => [{ wing: "front", zAngle: 0, xAngle: 0.3, y: 0.2, z: 1 }, { wing: "rear", zAngle: 0, xAngle: 0.4, y: 0.8, z: -1.5 }] };
  const CarMaterials = vm.runInNewContext(read("js/car/car-materials.js") + "\nCarMaterials");
  const run = (CarDraw) => new Function("wingColorOfLivery", "clamp", "resolveLivery", "Car3D", "CarMesh", "gfx", "_flapWorld", "CarDraw", "CarMaterials",
    src + "\nreturn drawAeroFlaps;")(() => [1, 0, 0], (x, a, b) => Math.min(b, Math.max(a, x)), () => ({}), Car3D, CarMesh, gfx, new Float32Array(16), CarDraw, CarMaterials);
  const paint = { roughness: 0.3, metalness: 0.1, specular: 0.5, clearcoat: 0.4, emissive: 0, carPaint: 1, sparkle: 1, doubleSided: true };
  const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // GLX / WGX: no gfx.coalesce — the bag itself, on both branches.
  v.G.gfx.coalesce = undefined;
  run(v.ctx.CarDraw)({ id: "t" }, 2, 0, I, paint, null);
  run(v.ctx.CarDraw)({ id: "t" }, 2, 0.5, I, paint, null);
  assert.equal(draws.length, 3);
  assert.ok(draws.every((d) => d.o === paint), "GLX/WGX: every flap draw carries the caller's bag");
  // TLX: the sibling, carrying coalesce and the bag's own values; alpha < 1 stays the bag.
  draws.length = 0;
  v.G.gfx.coalesce = true;
  run(v.ctx.CarDraw)({ id: "t" }, 2, 1, I, paint, null);
  run(v.ctx.CarDraw)({ id: "t" }, 2, 0.5, I, paint, null);
  assert.equal(draws.length, 3);
  for (const d of draws) {
    assert.notEqual(d.o, paint, "TLX: a sibling, never the caller's bag");
    assert.equal(d.o.coalesce, true);
    for (const k in paint) assert.equal(d.o[k], paint[k], "TLX: the sibling copies " + k);
  }
  assert.equal(draws[0].o, draws[1].o, "one sibling per bag (refreshed per call), so the backend's run keys hold");
  draws.length = 0;
  const ghost = Object.assign({ alpha: 0.5 }, paint);
  run(v.ctx.CarDraw)({ id: "t" }, 2, 0, I, ghost, null);
  assert.equal(draws[0].o, ghost, "alpha < 1 (blended) never coalesces");
  // Before create() (no instance) the module-level seam is the identity.
  assert.equal(v.ctx.CarDraw.coOpt(paint), v.carDraw.coOpt(paint), "CarDraw.coOpt delegates to the live instance");
  assert.match(read("js/car/car-draw.js"), /coOpt: \(o\) => \(_instance \? _instance\.coOpt\(o\) : o\)/, "…and is the identity before one exists");
});


test("custom decal recipes retain 32 recent states per team and re-resolve legality changes", () => {
  const v = carDrawVm();
  let resolutions = 0, legality = "2026";
  v.ctx.Parts.legalityKey = () => legality;
  v.ctx.Parts.getVisualTiers = (setup) => ({ recipe: setup.aero, legality, serial: ++resolutions });
  v.ctx.Car3D.aeroLevelOf = (parts) => Number(parts.recipe.replace("upgrade", "")) % 5;
  v.ctx.Car3D.aeroStyleOf = (parts) => ({ recipe: parts.recipe });
  const team = v.teams[0], other = v.teams[1];
  const resolve = (i, t = team) => v.carDraw.teamDecalState(t, false, { ...WORKS, aero: "upgrade" + i }, "stamp" + i);
  const states = Array.from({ length: 32 }, (_, i) => resolve(i));
  const otherState = resolve(1, other);
  assert.strictEqual(resolve(0), states[0], "drawing an old but active recipe promotes it");
  resolve(32);
  assert.strictEqual(resolve(0), states[0], "the promoted active recipe survives the bound");
  const evicted = resolve(1);
  assert.notStrictEqual(evicted, states[1], "the least recently used recipe is recomputed");
  assert.equal(evicted.parts.recipe, states[1].parts.recipe);
  assert.equal(evicted.val, states[1].val);
  assert.equal(evicted.aero.recipe, states[1].aero.recipe);
  assert.strictEqual(resolve(1, other), otherState, "another team's working recipe stays warm");
  for (let i = 33; i < 96; i++) { resolve(i); resolve(0); }
  assert.strictEqual(resolve(0), states[0], "an active recipe survives years of upgrades");
  const before = resolutions;
  for (let i = 64; i < 96; i++) resolve(i);
  assert.ok(resolutions > before, "history beyond the 32-state working set was discarded");
  legality = "2027";
  const nextRules = resolve(95);
  assert.equal(nextRules.parts.legality, "2027", "same stamp is resolved against the new rules");
  assert.strictEqual(resolve(95), nextRules, "new-rule results remain memoized");
});

// THE TEAM CACHES' KEYS, ASKED OF THE REAL CarDraw (they were ~25 regexes over
// car-draw.js). Painted meshes are KEYED PER SEAT: the helmet js/car/helmets.js
// paints into the body is opts.num's design, and keyed on the team alone both
// of a team's cars drew drivers[0] — 22 cars, 11 helmets. Shadow casters are
// ONE ":sh" per team: depth cannot see helmet paint, and seat-keyed casters were
// bit-identical copies that doubled VRAM. A second call is a cache hit.
test("team meshes: painted and body-only key per seat, the caster per team, and a repeat is a hit", () => {
  const v = carDrawVm();
  v.field(() => 1000);
  const team = v.teams[1];
  const [a, b] = v.G.cars.filter((c) => c.team === team);
  assert.ok(a && b && a.num !== b.num, "a two-seat team");
  const seen = () => v.rec.builds.map((x) => x.kind + ":" + x.num);
  v.rec.builds.length = 0;
  const pa = v.carDraw.teamMesh(team, a), pb = v.carDraw.teamMesh(team, b);
  assert.deepEqual(seen(), ["whole:" + a.num, "whole:" + b.num], "painted: one build per seat, each with its own number");
  assert.notEqual(pa, pb, "two seats, two painted meshes");
  assert.equal(v.carDraw.teamMesh(team, a), pa, "a repeat is a hit");
  v.rec.builds.length = 0;
  const sa = v.carDraw.teamMesh(team, a, true), sb = v.carDraw.teamMesh(team, b, true);
  assert.equal(sa, sb, "both seats cast the same silhouette");
  assert.equal(v.carDraw.teamMesh(team, null), sa, "teamMesh(team) with no car is the caster");
  assert.equal(seen().filter((k) => k.startsWith("sh:")).length, 1, "one caster build per team: " + seen());
  assert.notEqual(v.carDraw.teamMesh(team, a, false), sa, "silhouette:false is the painted mesh");
  v.rec.builds.length = 0;
  const ba = v.carDraw.teamBodyMesh(team, a), bb = v.carDraw.teamBodyMesh(team, b);
  assert.deepEqual(seen(), ["body:" + a.num], "body-only: one build per team, the teammate's body derived from it (#4219)");
  assert.notEqual(ba, bb, "…into its own mesh");
  assert.deepEqual([ba.num, bb.num, bb.seated], [a.num, b.num, a.num], "each mesh carries its own seat's number");
  assert.equal(v.carDraw.teamBodyMesh(team, b), bb, "a repeat is a hit");
  v.rec.builds.length = 0;
  const qa = v.carDraw.playerBodyMesh(team, a), qb = v.carDraw.playerBodyMesh(team, b);
  assert.notEqual(qa, qb, "the player's own body is keyed on the seat too");
  assert.equal(v.rec.builds.length, 2);
});

// A car with its OWN fitted shelf (a career R&D upgrade) must not share the
// factory mesh — its stamp joins the suffix, the caster's ":sh" included.
// R19/R20 (#5777): Car3D's `_releaseCpuMirror` marks EVERY silhouette build, the shared rival body included, and
// that one draws LIT (game.js). `_casterOnly` is what TLX builds position + index for, so it may sit on the two
// depth-only builds and nowhere else. The VM's createMesh hands the build data back, so the mesh IS the data.
test("_casterOnly marks the team caster and the first-person caster, never a lit mesh or the shared rival body", () => {
  const v = carDrawVm({ casters: true, cam: "cockpit" });
  v.field((c, i) => 1000 + 9 * i);
  const cd = v.carDraw, team = v.teams[1], idle = [];
  const [a] = v.G.cars.filter((c) => c.team === team);
  v.ctx.requestIdleCallback = (fn) => { idle.push(fn); return idle.length; };
  v.ctx.CarGeometry = { decimate: (geo) => ({ ...geo, far: true }) };   // a decimator that keeps every own property
  assert.ok(cd.teamMesh(team, a, true)._casterOnly === true, "the team silhouette caster");
  assert.ok(cd.teamMesh(team, null)._casterOnly === true, "teamMesh(team) with no car is that caster");
  assert.ok(cd.cockpitShadowMesh(v.G.player.team, v.G.player)._casterOnly === true, "the first-person caster");
  const lit = { painted: cd.teamMesh(team, a), body: cd.teamBodyMesh(team, a), cockpit: cd.cockpitBodyMesh(v.G.player.team, v.G.player),
    rival: cd.sharedRivalBodyMesh(true) };
  assert.equal(idle.length, 1, "the far decimation queued");
  idle.shift()();
  lit.far = cd.sharedRivalBodyMesh(true);
  assert.ok(lit.far.far === true && lit.far !== lit.rival, "the decimated far body");
  for (const k in lit) assert.ok(lit[k] && !("_casterOnly" in lit[k]), k + " draws lit: no caster flag");
});

test("a car on its own shelf builds its own body and its own caster; the factory car shares the team's", () => {
  const up = Object.assign({}, WORKS, { aero: "outwash_max" });
  const v = carDrawVm({ career: {} });
  const team = v.teams[2];
  v.careerOn({ [team.id]: up });
  v.field(() => 1000);
  const [a, b] = v.G.cars.filter((c) => c.team === team);
  assert.ok(a.visStamp && b.visStamp, "both seats race the upgrade");
  v.careerOn(null);
  const plain = v.G.cars.filter((c) => c.team === team).map((c) => ({ ...c, ...v.ctx.CarDraw.carVisual(team, c.num, false, v.G.getTeamParts) }));
  v.rec.builds.length = 0;
  const shUp = v.carDraw.teamMesh(team, a, true), shPlain = v.carDraw.teamMesh(team, plain[0], true);
  assert.notEqual(shUp, shPlain, "the upgrade casts its own silhouette");
  assert.equal(v.carDraw.teamMesh(team, b, true), shUp, "…shared by both upgraded seats");
  assert.notEqual(v.carDraw.teamBodyMesh(team, a), v.carDraw.teamBodyMesh(team, plain[0]), "and draws its own body");
  assert.equal(v.rec.builds.filter((x) => x.kind === "sh").length, 2);
});

// warmCarAssets builds the casters ONLY where a shadow pass will fetch them:
// a device that casts (gfx.carShadowBegin / lampShadowBegin), never a headless
// agent race, and not past the passes' PerfGov tiers.
test("warmCarAssets builds casters only where a shadow pass will fetch them", () => {
  const casters = (opts, setup) => {
    const v = carDrawVm(opts);
    if (setup) setup(v);
    v.field((c, i) => 3000 - 9 * i);
    v.carDraw.warmCarAssets();
    // Team-less ":sh" is the shared FieldLod silhouette (D·DP3), not a shadow caster.
    return v.rec.builds.filter((x) => x.kind === "sh" && x.team != null).length;
  };
  // One ":sh" per team, plus the player's. Shared LOD silhouette (D·DP3) is also
  // kind "sh" but team-less — exclude it so this pin stays about shadow casters.
  const teams = carDrawVm().teams.length + 1;
  assert.equal(casters({ casters: true }), teams, "a casting device: one caster per team + the player's build");
  assert.equal(casters({ casters: false }), 0, "no shadow pass on this backend: no caster");
  assert.equal(casters({ casters: true }, (v) => { v.G.headlessMode = true; }), 0, "an agent's headless race renders no shadow");
  assert.equal(casters({ casters: true }, (v) => { v.ctx.PerfGov.tier = () => 3; }), 0, "tier 3 drops both passes");
  assert.equal(casters({ casters: true }, (v) => { v.ctx.PerfGov.tier = () => 2; delete v.G.gfx.carShadowBegin; }), 0,
    "tier 2 drops the lamp pass, and with no car pass nothing casts");
  assert.equal(casters({ casters: true }, (v) => { v.ctx.PerfGov.tier = () => 2; }), teams, "tier 2 keeps the car pass");
  // The backend's map getters, as shadow-pass.js reads them: a Begin hook with no map behind it is a no-op.
  const phone = (v) => { Object.defineProperty(v.G.gfx, "carShadowEnabled", { get: () => false });
    Object.defineProperty(v.G.gfx, "lampShadowEnabled", { get: () => false }); };
  assert.equal(casters({ casters: true }, phone), 0, "no car map and no lamp map (a phone): no caster");
  assert.equal(casters({ casters: true }, (v) => { Object.defineProperty(v.G.gfx, "carShadowEnabled", { get: () => false }); }), teams,
    "no car map but a lamp map: the lamp pass still casts");
  assert.equal(casters({ casters: true }, (v) => { v.ctx.LightTune.LT.shadowStr = 0; Object.defineProperty(v.G.gfx, "lampShadowEnabled", { get: () => false }); }), 0,
    "shadows at 0 strength and no lamp map: the car pass declines, nothing casts");
});

test("with no car or lamp map, resolvePlayer builds no first-person caster", () => {
  const v = carDrawVm({ casters: true, cam: "helmet" });
  const { ctx, G, carDraw, rec } = v;
  ctx.CamModes.CAM_MODES.push({ id: "helmet" });
  ctx.CockpitOpts.layout = () => ({ eyeF: -0.10, eyeU: 0.75 });
  vm.runInContext(read("js/camera/vantage-ride.js"), ctx, { filename: absSrc("js/camera/vantage-ride.js") });
  vm.runInContext(read("js/camera/vantage.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/camera/vantage.js") });
  vm.runInContext(read("js/render/shared/shadow-pass.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/shared/shadow-pass.js") });
  v.field((c, i) => 1000 + 9 * i);
  G.camMode = ctx.CamModes.CAM_MODES.length - 1; G.state = "race";
  G.camEye = [0.31, 1.07, 1000.4]; G.camTgt = [0.2, 1, 1030];
  const sp = ctx.ShadowPass.create(G, { teamMesh: carDraw.teamMesh, vStd: (x) => x, cockpitCaster: carDraw.cockpitCaster });
  const len = Math.hypot(0, 0.04, 1);
  const smp = { p: [0, 0, 1000], t: [0, 0.04 / len, 1 / len], r: [-1, 0, 0], hw: 7 };
  Object.defineProperty(G.gfx, "carShadowEnabled", { get: () => false, configurable: true });
  Object.defineProperty(G.gfx, "lampShadowEnabled", { get: () => false, configurable: true });
  const before = rec.builds.filter((x) => x.kind === "sh").length;
  sp.resolvePlayer(smp, 0.08);
  assert.equal(rec.builds.filter((x) => x.kind === "sh").length, before, "phone: the first-person caster is not built");
  Object.defineProperty(G.gfx, "lampShadowEnabled", { get: () => true, configurable: true });
  sp.resolvePlayer(smp, 0.08);
  assert.equal(rec.builds.filter((x) => x.kind === "sh").length, before + 1, "a lamp map: the first-person caster is built");
});

function sharedRivalLifecycleRig() {
  const v = carDrawVm(), idle = [], made = [], freed = [], decimated = [];
  let revision = 1;
  const build = v.ctx.Car3D.build;
  v.ctx.Car3D.build = (...args) => Object.assign(build(...args), { revision });
  v.ctx.requestIdleCallback = fn => { idle.push(fn); return idle.length; };
  v.ctx.CarGeometry = { decimate(geo) {
    decimated.push(geo);
    if (!geo) throw new Error("missing source geometry");
    return { ...geo, far: true };
  } };
  v.G.gfx.createMesh = geo => { const mesh = { geo }; made.push(mesh); return mesh; };
  v.G.gfx.freeMesh = mesh => { assert.equal(freed.indexOf(mesh), -1, "mesh freed once"); freed.push(mesh); };
  v.ctx.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  v.ctx.GLTF = { toMesh() { return {}; } };
  return { ...v, idle, made, freed, decimated, nextRevision() { revision++; } };
}

test("distant rival liveries share a silhouette, preserve both inks across LODs, and release palette uploads", () => {
  const r = sharedRivalLifecycleRig();
  vm.runInContext(read("js/car/car-hero.js"), r.ctx);
  r.ctx.GfxQuality = { feature: key => key === "rivalLiveryLod" };
  const pos = [0, 0, 0, 1, 1, 1, 0, 1, 0];
  let builds = 0;
  r.ctx.Car3D.build = (primary, secondary) => {
    builds++;
    return { pos, col: [...primary, ...secondary, 0.25, 0.25, 0.25] };
  };
  const car = { team: r.ctx.Teams.LIST[0] };
  const other = { team: car.team, netPaint: { tag: "peer", livery: { c1: [0, 1, 0], c2: [1, 0, 0] } } };
  const mesh = r.carDraw.sharedRivalBodyMesh(true, car);
  const inputs = [1, 0, 0, 0, 0, 1, 0.25, 0.25, 0.25];
  assert.deepEqual(Array.from(mesh.geo.col), inputs);
  assert.equal(r.carDraw.sharedRivalBodyMesh(true, { ...car }), mesh, "same palette reuses the upload");
  const peer = r.carDraw.sharedRivalBodyMesh(false, other);
  assert.equal(peer.geo.pos, mesh.geo.pos);
  assert.deepEqual(Array.from(peer.geo.col), [0, 1, 0, 1, 0, 0, 0.25, 0.25, 0.25]);
  r.idle.shift()();
  const far = r.carDraw.sharedRivalBodyMesh(true, car);
  assert.equal(far.geo.far, true);
  assert.deepEqual(Array.from(far.geo.col), inputs);
  assert.equal(builds, 1);
  assert.equal(r.decimated.length, 1);
  r.carDraw.invalidateFactoryMeshCaches();
  assert.equal(r.freed.length, r.made.length);
  for (const handle of [mesh, peer, far]) assert.ok(r.freed.includes(handle));
});

test("shared rival cache: invalidation releases both LODs and rebuilds the far body", () => {
  const r = sharedRivalLifecycleRig(), cd = r.carDraw;
  const near = cd.sharedRivalBodyMesh(true); r.idle.shift()();
  const far = cd.sharedRivalBodyMesh(true);
  cd.invalidateFactoryMeshCaches();
  assert.notEqual(r.freed.indexOf(near), -1); assert.notEqual(r.freed.indexOf(far), -1);
  assert.equal(cd.farRivalBodyReady(), false);
  cd.invalidateFactoryMeshCaches(); // no double free
  r.nextRevision(); const nextNear = cd.sharedRivalBodyMesh(true); r.idle.shift()();
  const nextFar = cd.sharedRivalBodyMesh(true);
  assert.notEqual(nextNear, near); assert.notEqual(nextFar, far);
  assert.equal(nextFar.geo.revision, 2);
});

test("shared rival cache: a stale idle callback cannot consume the next generation", () => {
  const r = sharedRivalLifecycleRig(), cd = r.carDraw;
  cd.sharedRivalBodyMesh(true); const stale = r.idle.shift();
  cd.invalidateFactoryMeshCaches(); r.nextRevision();
  const near = cd.sharedRivalBodyMesh(true);
  stale();
  assert.equal(r.decimated.length, 0, "invalidated job performs no decimation");
  assert.equal(cd.farRivalBodyReady(), false);
  assert.equal(r.idle.length, 1, "new generation schedules its own work");
  r.idle.shift()();
  assert.equal(cd.sharedRivalBodyMesh(true).geo.revision, near.geo.revision);
});

test("shared rival cache: synchronous warm supersedes idle work without a second build", () => {
  const r = sharedRivalLifecycleRig(), cd = r.carDraw;
  cd.sharedRivalBodyMesh(true); const idle = r.idle.shift();
  cd.warmCarAssets();
  const far = cd.sharedRivalBodyMesh(true), builds = r.decimated.length;
  assert.equal(builds, 1);
  idle();
  assert.equal(r.decimated.length, builds, "completed warm leaves the queued job inert");
  assert.equal(cd.sharedRivalBodyMesh(true), far);
});

test("shared rival cache: GLB adoption releases both LODs and cancels pending work; failed loads preserve them", async () => {
  for (const ready of [false, true]) {
    const r = sharedRivalLifecycleRig(), cd = r.carDraw;
    const near = cd.sharedRivalBodyMesh(true), idle = r.idle.shift();
    if (ready) idle();
    const far = ready ? cd.sharedRivalBodyMesh(true) : null;
    r.ctx.GLTF.toMesh = () => { throw new Error("invalid GLB"); };
    assert.equal(await cd.loadCarModel("invalid.glb"), false);
    assert.equal(cd.sharedRivalBodyMesh(false), near); assert.equal(r.freed.length, 0);
    r.ctx.GLTF.toMesh = () => ({});
    assert.equal(await cd.loadCarModel("valid.glb"), true);
    assert.notEqual(r.freed.indexOf(near), -1); if (far) assert.notEqual(r.freed.indexOf(far), -1);
    const count = r.decimated.length; if (!ready) idle();
    assert.equal(r.decimated.length, count);
    assert.equal(cd.sharedRivalBodyMesh(true), null); assert.equal(cd.farRivalBodyReady(), false);
  }
});

test("shared rival cache: invalidation during mesh creation discards the unadopted far mesh", () => {
  const r = sharedRivalLifecycleRig(), cd = r.carDraw;
  cd.sharedRivalBodyMesh(true);
  const create = r.G.gfx.createMesh;
  let discarded;
  r.G.gfx.createMesh = geo => {
    const mesh = create(geo);
    if (geo.far) { discarded = mesh; cd.invalidateFactoryMeshCaches(); }
    return mesh;
  };
  r.idle.shift()();
  assert.equal(cd.farRivalBodyReady(), false);
  assert.notEqual(r.freed.indexOf(discarded), -1, "allocated stale result is released, never adopted");
});

test("shared rival cache: a failed far upload keeps its source and retries on the next far draw", () => {
  const r = sharedRivalLifecycleRig(), cd = r.carDraw;
  cd.sharedRivalBodyMesh(true);
  const create = r.G.gfx.createMesh;
  let fail = true;
  r.G.gfx.createMesh = geo => { if (geo.far && fail) { fail = false; throw new Error("upload failed"); } return create(geo); };
  r.idle.shift()();
  assert.equal(cd.farRivalBodyReady(), false);
  cd.sharedRivalBodyMesh(true);
  assert.equal(r.idle.length, 1, "the next far draw schedules a retry");
  r.idle.shift()();
  assert.equal(cd.farRivalBodyReady(), true);
});

// TEAMMATES SHARE ONE BODY BUILD (#4219). The race-entry / menu warm built the
// field body once per SEAT (22 Car3D builds, ~58 ms each in Node) where the two
// seats differ only in the lid's colours. Car3D.build({ seats }) derives each
// teammate from the one build. (1) The REAL Car3D (Node VM): every team's
// derived second seat is deepStrictEqual to that seat's own full build, the
// first seat unchanged, with CarShade smoothing off (the shipped default) and on
// ("*"); an "auto" T-cam (seat-coloured housing) is refused, never approximated.
function realCar3d(smooth) {
  const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
  const ctx = vm.createContext({ console: quiet, Math, Object, Array, Float32Array, Float64Array, Int32Array, Uint16Array, Uint32Array,
    JSON, Number, String, Boolean, isFinite, isNaN, Map, Set, WeakMap });
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/parts.js", "js/car/livery-design.js", "js/car/livery-graphics.js",
    "js/car/crest-draw.js", "js/car/liverytex.js", "js/car/helmets.js", "js/car/car-geometry.js", "js/car/car-wheels.js", "js/car/car-material-shade.js",
    "js/car/car-materials.js", "js/car/car-shade.js", "js/car/car-body-geom.js", "js/car/car3d.js", "js/car/liveries.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const all = vm.runInContext("({ CarShade, Car3D, Teams, Parts, Liveries })", ctx);
  all.CarShade.set(smooth);
  return { Car3D: all.Car3D, Teams: all.Teams, Parts: all.Parts, Liveries: all.Liveries };
}
test("a teammate's derived field body is byte-identical to its own full build, every team, smoothing off and on", () => {
  for (const smooth of ["", "*"]) {
    const { Car3D, Teams, Parts, Liveries } = realCar3d(smooth);
    // car-draw.js buildCarData's opts for a body-only (field) mesh.
    const opts = (team, liv, num) => ({ livery: liv, teamId: team.id, num, parts: Parts.getVisualTiers(Parts.getFactorySetup(team), team), noWheels: true, field: true });
    const teams = Teams.LIST.filter((t) => Teams.isReal(t));
    assert.equal(teams.length, 11);
    for (const team of teams) {
      const liv = Liveries.forTeam(team)[0], [a, b] = team.drivers, seats = new Map([[b.num, null]]);
      const first = Car3D.build(liv.c1, liv.c2, Object.assign(opts(team, liv, a.num), { seats }));
      const derived = seats.get(b.num), label = `${team.id} smooth=${smooth || "off"}`;
      assert.ok(derived, label + ": the second seat is derived");
      const own = Car3D.build(liv.c1, liv.c2, opts(team, liv, b.num));
      assert.deepStrictEqual(derived, own, label + ": derived seat == its own build (pos, nrm, col, mat, idx, flapInfo)");
      assert.deepStrictEqual(first, Car3D.build(liv.c1, liv.c2, opts(team, liv, a.num)), label + ": the first seat is unchanged");
      assert.notDeepStrictEqual(derived.col, first.col, label + ": the lids differ");
      assert.notEqual(derived.pos, first.pos, label + ": own arrays, not shared ones");
      if (team === teams[0] && !smooth) {
        const auto = Object.assign({}, liv, { tcam: "auto" }), refused = new Map([[b.num, null]]);
        Car3D.build(auto.c1, auto.c2, Object.assign(opts(team, auto, a.num), { seats: refused }));
        assert.equal(refused.get(b.num), null, "an \"auto\" T-cam differs per seat: no derivation, the caller builds it");
      }
    }
  }
});

// #15701: on TLX those two seats are one draw. The real Car3D says which streams differ; CarDraw pairs on exactly that.
test("#15701: every team's two seats differ in colour alone, so all 11 can share one draw", () => {
  const { Car3D, Teams, Parts, Liveries } = realCar3d("");
  for (const team of Teams.LIST.filter((t) => Teams.isReal(t))) {
    const liv = Liveries.forTeam(team)[0], [a, b] = team.drivers, seats = new Map([[b.num, null]]);
    const first = Car3D.build(liv.c1, liv.c2, { livery: liv, teamId: team.id, num: a.num, parts: Parts.getVisualTiers(Parts.getFactorySetup(team), team), noWheels: true, field: true, seats });
    for (const k of ["pos", "nrm", "mat", "idx"]) assert.deepStrictEqual(seats.get(b.num)[k], first[k], team.id + " " + k);
  }
});
// CarDraw over a build whose streams a test can bend; `bend(seat)` edits the derived seat's data, or returns null to refuse it.
function pairField({ coalesce = true, bend = (s) => s } = {}) {
  const v = carDrawVm(), build = v.ctx.Car3D.build;
  const data = (o) => Object.assign(o, { pos: [0, 0, 0], nrm: [0, 1, 0], mat: [20], idx: [0, 0, 0], col: [o.num, 0, 0] });
  v.ctx.Car3D.build = (c1, c2, o) => {
    const out = data(build(c1, c2, o));
    if (o.seats) for (const [n, s] of o.seats) o.seats.set(n, s && bend(data(s)));
    return out;
  };
  v.G.gfx.coalesce = coalesce;
  v.G.teamIdx = 3; v.G.driverIdx = 0;
  const cars = v.field((c, i) => 3000 - 9 * i), paint = { roughness: 0.3, carFinish: true };
  v.carDraw.warmCarAssets();
  const shoot = () => cars.filter((c) => !c.isPlayer).map((c) => { const m = v.carDraw.teamBodyMesh(c.team, c); return { c, m, o: v.carDraw.bodyOpt(m, paint) }; });
  return { v, cars, paint, shoot, draws: (r) => new Set(r.map((x) => x.o.pairBase || x.m)).size };
}
test("#15701: 21 rivals' near bodies are 11 draws, each bag naming its own team's two meshes and today's paint", () => {
  const { paint, shoot, draws } = pairField(), rows = shoot();
  assert.equal(rows.length, 21);
  assert.equal(draws(rows), 11, "ten pairs and the player's teammate");
  for (const { c, m, o } of rows) {
    if (o === paint) continue;
    assert.ok(m === o.pairBase || m === o.pairAlt); assert.equal(o.pairBase.team, c.team.id); assert.equal(o.pairAlt.team, c.team.id);
    assert.equal(o.coalesce, true); assert.equal(o.roughness, 0.3);
  }
  assert.equal(rows.filter((r) => r.o === paint).length, 1);
  paint.roughness = 0.6;
  const again = shoot();
  assert.deepEqual(again.map((r) => r.o === rows.find((q) => q.c === r.c).o), again.map(() => true), "no bag is minted per frame");
  assert.equal(again[0].o.roughness, 0.6, "and the weather's paint still reaches it");
  assert.deepEqual(paint, { roughness: 0.6, carFinish: true }, "the frame's paint is never written");
});
test("#15701: another shape, another surface map, a refused seat, a freed mesh or another backend: the plain body draw", () => {
  const plain = (opts, why) => { const f = pairField(opts), r = f.shoot(); assert.equal(f.draws(r), 21, why); assert.ok(r.every((x) => x.o === f.paint), why); };
  plain({ coalesce: false }, "GLX / WGX: the caller's own bag");
  plain({ bend: () => null }, "an \"auto\" T-cam: no derived seat");
  for (const k of ["pos", "nrm", "mat", "idx"]) plain({ bend: (s) => { s[k] = s[k].map((x) => x + 1); return s; } }, "another " + k);
  plain({ bend: (s) => { s.idx = s.idx.concat(0, 0, 0); return s; } }, "more triangles");
  const f = pairField(), rows = f.shoot(), hit = rows.find((r) => r.o !== f.paint), { pairBase, pairAlt } = hit.o;
  f.v.carDraw.invalidateFactoryMeshCaches();
  assert.equal(f.v.carDraw.bodyOpt(pairBase, f.paint), f.paint, "a freed pair never comes back"); assert.equal(f.v.carDraw.bodyOpt(pairAlt, f.paint), f.paint);
});
test("#15701: a car with its own build or paint never pairs with a teammate who differs", () => {
  const f = pairField(), r = f.shoot().find((x) => x.o !== f.paint), mate = f.cars.find((c) => c !== r.c && c.team === r.c.team);
  mate.visualSetup = Object.assign({}, WORKS, { aero: "other" }); mate.visStamp = "other"; mate.visPaint = "other:" + mate.num;
  const m = f.v.carDraw.teamBodyMesh(mate.team, mate);
  assert.ok(m !== r.o.pairBase && m !== r.o.pairAlt); assert.equal(f.v.carDraw.bodyOpt(m, f.paint), f.paint);
});

// #15701 member 2: cars that BRAKE at speed (the census parks its field, so it never drew one).
test("#15701: a field under braking is one run of spin discs, then one of rings, each wheel's glow as GLX draws it", () => {
  const shoot = (coalesce) => {
    const v = carDrawVm(); v.G.gfx.coalesce = coalesce;
    const cars = v.field(() => 0).slice(0, 4), out = [];
    v.G.gfx.draw = (mesh, m, o) => { if (mesh && /SpinDisc|BrakeRing/.test(mesh.carMesh)) out.push({ k: mesh.carMesh, m: Array.from(m).join(), em: o.emissive, al: o.alpha, fade: !!o.fade }); };
    v.carDraw.beginDecals();
    cars.forEach((c, i) => {
      c.speed = 70; c.wheelLock = 0; c.wheelPhase = 0; c.brakeHeat = 0.2 + 0.2 * i; delete c._lodTier;
      v.ctx.FieldLod.tier(100, undefined, c);
      v.carDraw.drawPlayerWheels(c, Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3 * i, 1, 10, 1), 1 / 30, {});
    });
    const early = out.length;
    v.carDraw.flushRings();
    const first = out.slice(); v.carDraw.flushRings();
    assert.equal(out.length, first.length, "a second flush replays nothing");
    return { early, first };
  };
  const glx = shoot(undefined), tlx = shoot(true);
  assert.equal(glx.early, glx.first.length, "GLX / WGX: per car, as before");
  assert.equal(tlx.early, 0); assert.ok(glx.first.every((d) => !d.fade) && tlx.first.every((d) => d.fade));
  assert.equal(tlx.first.filter((d) => d.k === "getBrakeRing").length, 16); assert.equal(new Set(tlx.first.filter((d) => d.k === "getBrakeRing").map((d) => d.al)).size, 4);
  assert.equal(tlx.first.filter((d, i, a) => !i || a[i - 1].k !== d.k).length, 2, "two meshes in two unbroken runs, discs first");
  assert.equal(tlx.first[0].k, "getSpinDisc");
  const key = (d) => [d.k, d.m, d.em, d.al].join("|");
  assert.deepEqual(tlx.first.map(key).sort(), glx.first.map(key).sort(), "the same wheels, matrices, glow and alpha");
});
test("#15701: a frame that threw before its flush leaves no ring for the next one (#11605)", () => {
  const v = carDrawVm(); v.G.gfx.coalesce = true;
  const c = v.field(() => 0).find((x) => !x.isPlayer); c.brakeHeat = 1; v.ctx.FieldLod.tier(100, undefined, c);
  v.carDraw.drawPlayerWheels(c, Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 10, 1), 1 / 60, {});
  v.carDraw.beginDecals(); v.rec.draws.length = 0; v.carDraw.flushRings();
  assert.equal(v.rec.draws.length, 0);
});

// (2) THE WARM: a 22-car race entry builds the field's bodies once per TEAM
// (+ the player's own), and every rival still draws its own mesh and number.
test("race entry's warm builds one field body per team, each seat its own mesh", () => {
  const v = carDrawVm();
  v.G.teamIdx = 3; v.G.driverIdx = 0;
  const cars = v.field((c, i) => 3000 - 9 * i);
  assert.equal(cars.length, 22);
  v.carDraw.warmCarAssets();
  const bodies = v.rec.builds.filter((b) => b.kind === "body");
  assert.ok(bodies.length <= 11 + 1, `${bodies.length} body builds for 22 cars (one per team + the player's)`);
  const rivals = cars.filter((c) => !c.isPlayer), meshes = rivals.map((c) => v.carDraw.teamBodyMesh(c.team, c));
  assert.equal(new Set(meshes).size, rivals.length, "21 rivals, 21 distinct meshes");
  assert.deepEqual(meshes.map((m) => m.num), rivals.map((c) => c.num), "each mesh is its own seat's");
  assert.equal(v.rec.builds.filter((b) => b.kind === "body").length, bodies.length, "and the draws are all hits");
});

test("cockpitKey: a hit builds no key string; the cockpit style and the livery's chassis still key apart (#5057)", () => {
  // Node VM census 2026-11-11: 112 B -> 0 a cockpit body + caster pair with a livery body style.
  const livery = { c1: [1, 0, 0], c2: [0, 0, 1], bodyStyle: "b1" };
  const v = carDrawVm({ cam: "cockpit", livery });
  v.field((c, i) => 1000 + 9 * i);
  const t = v.G.player.team, pl = v.G.player, built = () => v.rec.builds.length;
  const m1 = v.carDraw.cockpitBodyMesh(t, pl), n1 = built();
  assert.equal(v.carDraw.cockpitBodyMesh(t, pl), m1, "a repeat is a hit");
  assert.equal(built(), n1, "and builds nothing");
  livery.bodyStyle = "b2";
  const m2 = v.carDraw.cockpitBodyMesh(t, pl);
  assert.notEqual(m2, m1, "another chassis keys its own cockpit body");
  v.ctx.CockpitOpts.body = () => "low";
  assert.notEqual(v.carDraw.cockpitBodyMesh(t, pl), m2, "another cockpit style keys its own body");
  v.ctx.CockpitOpts.body = () => "standard"; livery.bodyStyle = "b1";
  const n2 = built();
  assert.equal(v.carDraw.cockpitBodyMesh(t, pl), m1, "back to the first inputs: the cached body");
  assert.equal(built(), n2);
  const src = fs.readFileSync(new URL("../../js/car/car-draw.js", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("    function cockpitKey("), src.indexOf("    function cockpitBodyMesh("));
  const hit = fn.slice(0, fn.indexOf("if (team.id !== _cbId"));
  assert.ok(hit.length > 0 && !/\+\s*"/.test(hit) && !/"\s*\+/.test(hit), "no string is joined before the change test");
});

// #6397: ONE predicate decides the first-person rig for game.js's car loop and the caster above.
test("GameCams.rigMode: race cockpit/helmet in race|count, or a Photo Studio POV seat under the free camera", () => {
  const { ctx } = carDrawVm();
  for (const f of ["js/camera/vantage-ride.js", "js/camera/vantage.js"]) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const rig = ctx.GameCams.rigMode;
  assert.equal(rig(null, "race", "cockpit"), "cockpit");
  assert.equal(rig(null, "count", "helmet"), "helmet");
  for (const [state, cam] of [["race", "chase"], ["race", "hood"], ["menu", "cockpit"], ["results", "helmet"]]) assert.equal(rig(null, state, cam), "", state + "/" + cam);
  assert.equal(rig({ eye: [0, 0, 0] }, "race", "cockpit"), "", "a plain free camera never draws the rig (unchanged)");
  assert.equal(rig({ onboard: "hood" }, "race", "chase"), "", "only the two driver's-eye seats");
  for (const state of ["race", "menu"]) for (const seat of ["helmet", "cockpit"]) assert.equal(rig({ onboard: seat }, state, "chase"), seat, state + "/" + seat);
});

// #11789 A2: a PERSISTENT far-body failure (each try a ~130 ms decimate) stops after FAR_BODY_TRIES, on the idle
// path and the synchronous warm alike, instead of re-queueing an idle build on every far draw for the race.
test("a persistently failing far rival build stops retrying after a few tries", async () => {
  const v = carDrawVm();
  let decimates = 0, idle = 0;
  v.ctx.CarGeometry = { decimate: () => { decimates++; throw new Error("persistent far body failure"); } };
  const st = v.ctx.setTimeout;
  v.ctx.setTimeout = (fn) => { idle++; return st(fn); };
  for (let i = 0; i < 40; i++) { v.carDraw.sharedRivalBodyMesh(true, null); await Promise.resolve(); }
  assert.equal(v.carDraw.farRivalBodyReady(), false);
  assert.equal(decimates, 3, "three tries, then the near shared body stands in");
  assert.equal(idle, 3, "the queued idle builds stay bounded");
  v.field((_car, i) => 500 + i * 5);
  v.carDraw.warmCarAssets();
  assert.equal(decimates, 3, "the race warm does not retry a capped failure");
  v.carDraw.invalidateFactoryMeshCaches();
  v.ctx.CarGeometry = { decimate: (geom) => ({ ...geom, far: true }) };
  v.carDraw.sharedRivalBodyMesh(true, null);
  await Promise.resolve();
  assert.equal(v.carDraw.farRivalBodyReady(), true, "a new cache generation gets fresh tries");
});

// #16097 C3: an F2 / F3 / GT race drew the class model in the main view and an F1 car in the mirror.
test("a car with a class model is that model in the mirror and the PiP, never an F1 body", () => {
  const calls = [];
  const model = { id: "GT", draw: (...a) => { calls.push(a); } };
  const run = (pick) => {
    const v = carDrawVm({ deps: pick ? { raceModel: pick, classGrid: () => ({ model: pick, get: () => null }) } : {} });
    v.field((c, i) => (c.isPlayer ? 1000 : 1000 - 9 * i));
    v.carDraw.warmCarAssets();
    v.rec.draws.length = 0; v.rec.flaps.length = 0; v.rec.mats.length = 0;
    return v;
  };
  const v = run(() => model), mp = v.mirror();
  v.draw(mp);
  assert.equal(calls.length, mp.state().cars, "one class model per mirrored car");
  assert.ok(calls.length > 1);
  assert.deepEqual(v.rec.draws.map((m) => m.kind), [], "no F1 body, wheel or whole car");
  assert.deepEqual(v.rec.flaps, [], "no F1 flap set");
  for (const [, c, base, , dt, , inside, livery] of calls) {
    assert.ok(!c.isPlayer);
    assert.equal(base.length, 16);
    assert.equal(dt, 0, "the main view turns the wheels, not the second camera");
    assert.equal(inside, false);
    assert.equal(livery.c1, c.team.color, "a rival wears its factory paint");
  }
  calls.length = 0;
  v.classes.add("bc-on"); mp.setSubject(v.G.player, "tcam"); v.draw(mp);
  const mine = calls.find((a) => a[1] === v.G.player);
  assert.ok(mine, "the PiP draws the player's own class car");
  assert.deepEqual(Array.from(mine[7].c1), [1, 0, 0], "the player's own car wears the fitted livery");
  // An F1 race: a class grid that answers null draws exactly what no grid does.
  const f1 = run(() => null), base = run(null);
  f1.draw(f1.mirror()); base.draw(base.mirror());
  assert.ok(base.rec.draws.length > 0);
  assert.deepEqual(f1.rec.draws, base.rec.draws);
  assert.deepEqual(f1.rec.mats, base.rec.mats);
  assert.deepEqual(f1.rec.flaps, base.rec.flaps);
});

test("a rival of the player's class casts that class's shadow; another class and an F1 race cast the F1 one", () => {
  const caster = { kind: "gt-shadow" };
  let race = { id: "GT", shadow: () => caster };
  const v = carDrawVm({ deps: { raceModel: () => race, classGrid: () => ({ get: (c) => c.cls && { id: c.cls } }) } });
  v.field((_c, i) => i * 10);
  const [a, b] = v.G.cars.filter((c) => !c.isPlayer);
  a.cls = "GT"; b.cls = "F3";
  assert.equal(v.carDraw.teamMesh(a.team, a, true), caster);
  assert.equal(v.carDraw.teamMesh(v.G.player.team, v.G.player, true), caster);
  assert.equal(v.carDraw.teamMesh(b.team, b, true).kind, "sh");
  race = null;
  assert.equal(v.carDraw.teamMesh(a.team, a, true).kind, "sh");
});

// #16450 m1: the tests above hand CarDraw their own class grid. This one boots js/game.js, which must hand over its own.
test("the real game draws every rival of a class race with its class model", async () => {
  const game = await createGame({ track: "monza", carMeshes: false });
  const G = game.G, cam = G.setupCam, prev = cam.raceModel;
  const drawn = new Set(), none = () => null;
  const model = { id: "F2", draw: (_gfx, c) => { drawn.add(c); }, shadow: none, occupy: none };
  const grid = { release() {}, get: () => null, model: () => model, finish() {}, report() {}, lap() {}, hud() {} };
  let grids = 0;
  try {
    const { handling } = await import("../../car-studio/handling.mjs");
    cam.raceModel = () => ({ ...model, drive: handling.F2, series: { start: () => (grids++, grid), key: () => "f2" } });
    await game.race("monza");
    assert.equal(grids, 1, "the race built one class grid");
    // The field on the road ahead, in the camera's view: a car out of frame is never drawn.
    const p = G.player, rivals = G.cars.filter((c) => !c.isPlayer);
    rivals.forEach((c, i) => { c.s = (p.s + 12 + i * 6) % G.track.total; c.prog = p.prog + 12 + i * 6; c.x = i % 2 ? 2 : -2; });
    game.step(1);
    game.pumpFrame(); game.pumpFrame();   // the second frame culls by the settled camera
    assert.equal(rivals.length, 21);
    assert.equal(rivals.filter((c) => !drawn.has(c)).map((c) => c.code).join(" "), "", "rivals not drawn with the class model");
  } finally { cam.raceModel = prev; game.close(); }
});
