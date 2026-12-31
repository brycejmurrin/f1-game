/* #5462: the garage bay's per-frame garbage while a moment plays.
 *  - THE POSE STREAM: GarageArrival.create().step() fills one pose per sequence
 *    instead of building a ~30-field tree every frame. The stream it plays
 *    (every field of every frame, eye and aim included) is pinned by hash to the
 *    stream the allocating code played, so the animation is bit-identical; every
 *    frame also equals the pure pose(t) at the same t, and a consumer's writes
 *    onto the pooled pose (GarageExterior.fitPose / groundPose, the wheel
 *    distance) never reach the next frame.
 *  - THE SERVICE CREW: the parked SERVICE rig's draw stream (mesh, matrix) is
 *    pinned the same way (the Math.hypot port is V8's own algorithm, bit-exact).
 *  - ALLOCATIONS: the sampling heap profiler at an 8 B interval (the method of
 *    tools/perf/vm-alloc-census.mjs, PR #5465) counts garage-owned samples that
 *    are not a 16 B HeapNumber. The count is pinned at zero: an allocation-free
 *    loop yields no sample at any sampling luck. Boxed doubles are reported, not
 *    gated: JavaScriptCore (Bryce's iPhone) stores doubles inline and has none.
 *
 * A pinned hash changes only when an animation changes on purpose (Bryce's call):
 *   UPDATE_POSE_STREAM=1 node --test tests/unit/garage-frame-garbage.test.mjs   # prints the new hashes
 * Run: node --test tests/unit/garage-frame-garbage.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { Session } from "node:inspector";
import { GCProfiler } from "node:v8";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const CHILD = !!process.env.GARAGE_ALLOC_CHILD, it = CHILD ? () => {} : test;   // the census child registers no test
const FILES = ["js/core/mat4.js", "js/track/core/geom.js", "js/track/core/pit.js", "js/garage/scene-prims.js", "js/garage/crew-draw.js",
  "js/garage/crew-motion.js", "js/garage/crew-service.js", "js/garage/crew-choreo.js", "js/garage/scene-crew.js", "js/garage/arrival.js",
  "js/garage/garage-data.js", "js/data/garage-entrance-motion.js", "js/garage/entrance-motion.js"];
function load() {
  const ctx = vm.createContext({ Math, Object, Array, Number, Float32Array, Log: { info() {}, warn() {} } });
  for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return { Arrival: vm.runInContext("GarageArrival", ctx), Crew: vm.runInContext("GarageCrew", ctx), Choreo: vm.runInContext("GarageCrewChoreo", ctx) };
}
const el = () => ({ classList: { toggle() {} }, setAttribute() {}, focus() {}, hidden: false, inert: false, textContent: "" });
function harness() { const els = {}; return (id) => els[id] || (els[id] = el()); }
// JSON with -0 kept apart from 0 (JSON.stringify writes both as 0).
const enc = (s) => JSON.stringify(s, (k, v) => (Object.is(v, -0) ? "-0" : v));
const sha = (parts) => { const h = createHash("sha256"); for (const p of parts) h.update(p).update("\n"); return h.digest("hex").slice(0, 16); };

/* One playback of the WORK ON CAR player at 60 fps on a fixed clock. */
function playback(Arrival, saved, startOpts, each) {
  let clock = 1000;
  const arrival = Arrival.create(harness(), () => false, () => saved, () => clock);
  arrival.start(startOpts);
  let n = 0;
  while (arrival.state && arrival.state.active && n < 3000) { clock += 1 / 60; const s = arrival.step(1 / 60); each(s, n++); }
  each(arrival.step(1 / 60), n++);   // the finished, parked state
  return n;
}
// The crews and angles that reach every branch of poseIn: cut / director / a rig, move,
// zoom and sway, slow-mo, the procedural fallback, a choreo crew under a moving rig
// (clearOfCrew), AFTER THE RACE with the held title, and a sprint's caption.
const SCENARIOS = (Choreo) => {
  const clip = Choreo.IDS.in.find((id) => !Choreo.CLIPS[id].result);
  return {
    "in-current": [{ enterCrew: "current" }],
    "in-service": [{ enterCrew: "service" }],
    "in-director-push": [{ enterCrew: "current", angle: "director", move: "push", zoom: 6, sway: 2, height: 0.4 }],
    "in-drift-custom": [{ enterCrew: "welcome", angle: "custom", shots: ["door", "low", "high"], move: "drift" }],
    "in-crane-choreo": [{ enterCrew: clip, angle: "crane", fov: 60 }],
    "in-orbit-slowmo": [{ enterCrew: "guides", angle: "orbit", slowmo: 0.5 }],
    "in-procedural": [{ enterCrew: "current" }, { authored: false }],
    "home-win": [{}, { home: { result: "win", pos: 1, driver: "Norris", grid: 1, fastest: true } }],
    "home-sprint-podium": [{ homeCrew: "auto" }, { home: { result: "podium", pos: 3, driver: "Piastri", grid: 7, sprint: true, wet: true } }],
    "home-dnf": [{}, { home: { result: "dnf", pos: 14 } }],
  };
};
const POSE_STREAM = {
  "in-current": "8173be793f6e28ac",
  "in-service": "22c314b63d149564",
  "in-director-push": "48ffc6fe136bdc79",
  "in-drift-custom": "b3612fe19e8f647d",
  "in-crane-choreo": "8bdac4f9c3339023",
  "in-orbit-slowmo": "4159dc459c28ad85",
  "in-procedural": "4462eb11af1c3f65",
  "home-win": "d77986aa114bf485",
  "home-sprint-podium": "87b56667bb276f83",
  "home-dnf": "052896f9b2817224",
};
const UPDATE = !!process.env.UPDATE_POSE_STREAM;

it("WORK ON CAR / AFTER THE RACE: the stepped pose stream is the shipped one, bit for bit", () => {
  const { Arrival, Choreo } = load();
  const got = {};
  for (const [name, [saved, opts]] of Object.entries(SCENARIOS(Choreo))) {
    const parts = [];
    const n = playback(Arrival, saved, opts, (s) => parts.push(enc(s)));
    got[name] = sha(parts);
    assert.ok(n > 300, `${name}: a whole playback (${n} frames)`);
  }
  if (UPDATE) { console.log(JSON.stringify(got, null, 2)); return; }
  assert.deepEqual(got, POSE_STREAM);
});

// THE DRIVE-OUT (every RACE!): the pure poseOut stream, 60 fps past its end into the empty-lane hold.
const OUT_SCENARIOS = { "out-cut": {}, "out-service": { leaveCrew: "service" }, "out-director-push": { angle: "director", move: "push", zoom: 6, height: -0.3 },
  "out-crane": { angle: "crane", fov: 50 }, "out-slowmo-drift": { angle: "low", move: "drift", slowmo: 0.25, carSpeed: 1.4, hold: 0.5 } };
const OUT_STREAM = "7a51418ab1da139b";   // The service caption ends at the actual release.
it("THE DRIVE-OUT: the pure poseOut stream is the shipped one, bit for bit (eased and calm)", () => {
  const { Arrival } = load();
  const parts = [];
  for (const saved of Object.values(OUT_SCENARIOS)) {
    const cfg = Arrival.settings(saved), end = Arrival.duration(cfg, "out") + 3;
    for (const calm of [false, true]) for (let t = 0; t < end; t += 1 / 60) parts.push(enc(Arrival.poseOut(t, cfg, calm)));
  }
  assert.ok(parts.length > 3000, `${parts.length} poses`);
  if (UPDATE) { console.log("OUT_STREAM", sha(parts)); return; }
  assert.equal(sha(parts), OUT_STREAM);
});

it("a consumer's writes on the playing pose never reach the next frame; each frame equals pose(t) (in, home and the pooled poseOut)", () => {
  const { Arrival } = load();
  const scribble = (s) => {   // what setup-camera.js and GarageExterior write onto a playing pose
    s.distance = 4.2; s.exteriorUnsupported = true; s.groundY = 0.03; s.groundForward = 0.01; s.groundRight = -0.02;
    s.x = -s.x; s.yaw = -s.yaw; s.side = -s.side; s.eye[0] += 1; s.aim[1] += 1; s.eye = [9, 9, 9];
  };
  for (const [saved, opts, poseFn] of [[{ enterCrew: "service", angle: "director", move: "drift" }, undefined, "pose"],
    [{}, { home: { result: "podium", pos: 2, driver: "Leclerc" } }, "poseHome"]]) {
    let held = null, n = 0;
    playback(Arrival, saved, opts, (s) => {
      if (held) assert.equal(s, held, "one pose object for the whole sequence");
      held = s;
      const cfg = Arrival.settings(saved);   // a pure pose of the same settings at the same t (fresh pins: same crew, no MIX)
      if (opts && opts.home) Object.assign(cfg, { result: opts.home.result, pos: opts.home.pos, driver: opts.home.driver, fastest: false, race: "dry", grid: null, sprint: false });
      if (s.active) assert.equal(enc(s), enc(Arrival[poseFn](s.seconds, cfg, false, null)), `frame ${n}`);
      n++; scribble(s);
    });
  }
  const cfg = Arrival.settings({ leaveCrew: "service", angle: "high", move: "push" }), o = {};
  for (let t = 0; t < Arrival.duration(cfg, "out") + 2; t += 1 / 30) {
    const got = Arrival.poseOut(t, cfg, false, o);
    assert.equal(got, o);
    assert.equal(enc(got), enc(Arrival.poseOut(t, cfg)), `poseOut t ${t.toFixed(2)}`);
    scribble(got);
  }
});

/* The SERVICE crew's draws over a whole parked visit and the release (poseOut). */
function serviceDraws(Arrival, Crew) {
  const meshes = [], parts = [];
  const gfx = { createMesh: (d) => { meshes.push(d.pos.length); return meshes.length - 1; }, freeMesh() {}, draw: (mesh, m) => parts.push(mesh + ":" + Array.from(m).join(",")) };
  Crew.init(gfx);
  const liv = { c1: [1, 0.5, 0], c2: [0.1, 0.1, 0.1] };
  const cin = Arrival.settings({ enterCrew: "service" }), T = Arrival.timeline(cin, "in"), end = Arrival.duration(cin, "in");
  const cout = Arrival.settings({ leaveCrew: "service" }), endOut = Arrival.duration(cout, "out");
  const poses = [];
  for (let t = T.park - 0.5; t < end; t += 1 / 60) poses.push(Arrival.pose(t, cin));
  for (let t = 0; t < endOut; t += 1 / 60) poses.push(Arrival.poseOut(t, cout));
  poses.push(Arrival.pose(T.park + 2, cin, true));   // calm (reduced motion)
  return { gfx, liv, poses, parts };
}
/* A Blender crew clip (the default MIX deals these) over its whole arrival. */
function choreoDraws(Arrival, Crew, Choreo) {
  const meshes = [], parts = [];
  const gfx = { createMesh: (d) => { meshes.push(d.pos.length); return meshes.length - 1; }, freeMesh() {}, draw: (mesh, m) => parts.push(mesh + ":" + Array.from(m).join(",")) };
  Crew.init(gfx);
  const clip = Choreo.IDS.in.find((id) => !Choreo.CLIPS[id].result), cfg = Arrival.settings({ enterCrew: clip }), end = Arrival.duration(cfg, "in");
  const poses = [];
  for (let t = 0; t < end; t += 1 / 60) poses.push(Arrival.pose(t, cfg));
  return { gfx, liv: { c1: [0.2, 0.3, 0.9], c2: [0.9, 0.9, 0.9] }, poses, parts };
}
// Includes the airborne boot roll, braced gaze and blanket handlers’ counter-swing.
// The shared blanket roll shifts mesh handles. All 23,484 marshal transforms are unchanged.
const SERVICE_STREAM = "6dd98c6684d76d53", CHOREO_STREAM = "6048ef5f3db5967f";

it("the SERVICE crew's and a Blender crew's draw streams (mesh, matrix) are the shipped ones, bit for bit", () => {
  const got = {};
  for (const [name, make] of [["service", serviceDraws], ["choreo", choreoDraws]]) {
    const { Arrival, Crew, Choreo } = load();
    const { liv, poses, parts } = make(Arrival, Crew, Choreo);
    for (const p of poses) Crew.draw(liv, p.eye, p, null, "ferrari");
    assert.ok(parts.length > 10000, `${name}: ${parts.length} draws`);
    got[name] = sha(parts);
  }
  if (UPDATE) { console.log("STREAMS", JSON.stringify(got)); return; }
  assert.deepEqual(got, { service: SERVICE_STREAM, choreo: CHOREO_STREAM });
});

/* ALLOCATIONS. A sample is this lane's when its nearest JS frame is one of OWNED (a
 * builtin's sample, e.g. Math.hypot's argument array, goes to its caller). scene-crew.js's
 * own build / layout / noseTip garbage is PR #5464's (#5116) and is reported, not gated. */
const OWNED = ["js/garage/arrival.js", "js/garage/entrance-motion.js", "js/garage/crew-draw.js", "js/garage/crew-motion.js",
  "js/garage/crew-service.js", "js/garage/crew-choreo.js", "js/garage/garage-data.js"];
function sessionPost() {
  const session = new Session(); session.connect();
  return (m, p) => new Promise((res, rej) => session.post(m, p || {}, (e, v) => (e ? rej(e) : res(v))));
}
async function sampled(post, fn) {
  await post("HeapProfiler.startSampling", { samplingInterval: 8, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  fn();
  return (await post("HeapProfiler.stopSampling")).profile;
}
/* One census window (#16125). prepare() warms the code, then returns the frames to sample. A major GC clears V8's
 * megamorphic stub cache; the next frame refills it with one 32 B handler per (pose field, pose shape), about 100 in
 * crew-motion.js draw(), once and not once a frame. So a window that saw a major GC since its warm-up measured V8, not
 * the garage: it is thrown away, clean or not, and measured again. The same cache can also drop ONE entry with no GC (likely two
 * keys on one slot): 2 runs in 500 showed one 32 B sample, gone in each of the next three windows. So a window that
 * is not clean is measured again at once, and a site counts when it is in both. An object made every frame is in every
 * window, hundreds of times. The limit is zero. */
const WINDOW_TRIES = 8;
async function gcFreeCensus(post, box, prepare, mine) {
  let first = null;
  for (let i = 0; i < WINDOW_TRIES; i++) {
    const gc = new GCProfiler();
    let gcs = null;
    gc.start();
    const run = prepare();
    const c = census(await sampled(post, () => { run(); gcs = gc.stop().statistics; }), box, mine);   // stopSampling forces a GC of its own
    if (gcs.some((g) => g.gcType === "MarkSweepCompact")) continue;
    if (!c.owned) return c;
    if (first) return inBoth(first, c);
    first = c;
  }
  throw new Error(`a major GC landed in each of ${WINDOW_TRIES} census windows`);
}
/** The second window's census, holding only the sites the first one saw too. */
function inBoth(a, b) {
  const out = { ...b, owned: 0, ownedBytes: 0, sites: new Map() };
  for (const [k, n] of b.sites) {
    if (!a.sites.has(k)) continue;
    out.sites.set(k, n); out.owned += n; out.ownedBytes += n * Number(k.match(/\((\d+) B\)$/)[1]);
  }
  return out;
}
// The sample size of one HeapNumber: the modal size of a loop that only boxes doubles.
async function boxedSize(post) {
  const slots = new Array(1024).fill(null), h = new Map();
  for (const s of (await sampled(post, () => { for (let i = 0; i < 2e5; i++) slots[i & 1023] = i * 0.1 + 0.3; })).samples) h.set(s.size, (h.get(s.size) || 0) + 1);
  return [...h].sort((a, b) => b[1] - a[1])[0][0];
}
function census(profile, box, mine = (fn, url) => OWNED.some((f) => url.endsWith(f))) {
  const node = new Map(), parent = new Map();
  (function walk(n) { node.set(n.id, n); for (const c of n.children) { parent.set(c.id, n); walk(c); } })(profile.head);
  const out = { owned: 0, ownedBytes: 0, boxed: 0, other: 0, end: 0, sites: new Map() };
  for (const s of profile.samples) {
    if (s.size === box) { out.boxed += s.size; continue; }
    let n = node.get(s.nodeId);
    while (n && !n.callFrame.url) n = parent.get(n.id);
    const url = n ? n.callFrame.url : "";
    if (n && n.callFrame.functionName === "finish" && url.endsWith("js/garage/arrival.js")) out.end += s.size;   // once a playback: the end's focus options
    else if (n && mine(n.callFrame.functionName, url)) {
      out.owned++; out.ownedBytes += s.size;
      const k = `${n.callFrame.functionName} ${path.relative(ROOT, url.startsWith("file:") ? fileURLToPath(url) : url)}:${n.callFrame.lineNumber + 1} (${s.size} B)`;
      out.sites.set(k, (out.sites.get(k) || 0) + 1);
    } else if (url.includes("/js/")) out.other += s.size;
  }
  return out;
}
const report = (c) => [...c.sites].map(([k, n]) => `${n} x ${k}`).join("; ");

/* #15231: the room's lit-lamp list and its key stamp, both asked every garage frame. */
const ROOM_OWNED = ["litRig", "roomStamp", "rkColour", "rkPut"];
function loadScene() {
  const ctx = vm.createContext({ console, Math, Object, Array, Number, String, JSON, Float32Array, Uint16Array, Uint32Array, isFinite, parseFloat, parseInt, Date, Map, Set,
    Log: { info() {}, warn() {}, error() {}, debug() {}, enabled: () => false } });
  for (const f of ["js/core/mat4.js", "js/track/core/geom.js", "js/track/core/pit.js", "js/garage/scene-prims.js", "js/garage/scene-equipment.js", "js/garage/scene-live.js",
    "js/garage/scene-dress.js", "js/garage/experience.js", "js/garage/scene.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const Scene = vm.runInContext("GarageScene", ctx), id = () => ({});
  Scene.init({ createMesh: id, createTexMesh: id, freeMesh() {}, freeTexture() {}, createTexture: id, draw() {}, drawDecal() {}, drawGlow() {} });
  return { Scene, team: { id: "mclaren", name: "Team", short: "TMA", drivers: [{ name: "A", code: "AAA", num: 4 }, { name: "B", code: "BBB", num: 81 }] },
    liv: { c1: [0.95, 0.45, 0.05], c2: [0.05, 0.05, 0.06], accent: [0.1, 0.7, 0.9] },   // no logo colours: rkColour's empty branch
    ctx: { night: true, tod: "night", weather: "dry", ambient: true } };
}

/* The census runs in a child on the interpreter alone (--no-opt --no-maglev --no-sparkplug):
 * no optimiser can escape-analyse a temporary away (JavaScriptCore's baseline tiers would
 * allocate it), and no compile lands its metadata in a window; --no-lazy-feedback-allocation
 * gives every function its feedback vector at its first call, not mid-window. A clean loop
 * samples zero. Measured 2026-11-11 (Node 22): a per-frame 40 B object is caught ~99 % of
 * frames, so a regression shows as hundreds of samples, never as a lucky zero. */
async function childCensus() {
  const post = sessionPost(), box = await boxedSize(post), res = { box, arrival: {}, crew: {} };
  const { Arrival, Choreo } = load();
  for (const [name, [saved, opts]] of Object.entries(SCENARIOS(Choreo))) {
    let frames = 0;
    const c = await gcFreeCensus(post, box, () => {
      playback(Arrival, saved, opts, () => {});   // feedback vectors and the pins' WeakMap tables
      let clock = 1000;
      const arrival = Arrival.create(harness(), () => false, () => saved, () => clock);
      arrival.start(opts);
      for (let i = 0; i < 2; i++) { clock += 1 / 60; arrival.step(1 / 60); }   // the playback's first reads: its pins and its one pose
      frames = 0;
      return () => { while (arrival.state.active && frames < 3000) { clock += 1 / 60; arrival.step(1 / 60); frames++; } };
    });
    res.arrival[name] = { frames, owned: c.owned, ownedBytes: c.ownedBytes, boxedPerFrame: Math.round(c.boxed / frames), endBytes: c.end, sites: report(c) };
  }
  for (const make of [serviceDraws, choreoDraws]) {
    const { Arrival: A, Crew, Choreo: C } = load();
    const { liv } = make(A, Crew, C), poses = make(A, Crew, C).poses.filter((_, i) => i % 20 === 0);   // every 20th frame (~4,000 rig draws): the census stays ~6 s
    const frames = () => { for (const p of poses) Crew.draw(liv, p.eye, p, null, "ferrari"); };
    const c = await gcFreeCensus(post, box, () => { frames(); return frames; });
    res.crew[make.name] = { frames: poses.length, owned: c.owned, ownedBytes: c.ownedBytes, boxedPerFrame: Math.round(c.boxed / poses.length),
      sceneCrewPerFrame: Math.round(c.other / poses.length), sites: report(c) };
  }
  {
    const { Scene, team, liv, ctx } = loadScene(), spare = new Array(15).fill(1);
    Scene.draw(team, liv, [0, 1.6, 0], null, 0, ctx);
    let ready = 0;
    const frame = (i) => { const rig = Scene.live(liv, 1000 + i * 16, ctx); for (let k = 0; k < 15; k++) rig.push(spare[k]); if (Scene.prepared(team, liv, null, 0, ctx)) ready++; };
    const c = await gcFreeCensus(post, box, () => {
      for (let i = 0; i < 60; i++) frame(i);
      ready = 0;
      return () => { for (let i = 0; i < 600; i++) frame(i); };
    }, (fn, url) => url.endsWith("js/garage/scene.js") && ROOM_OWNED.includes(fn));
    res.room = { frames: 600, ready, owned: c.owned, ownedBytes: c.ownedBytes, sites: report(c) };
  }
  process.stdout.write(JSON.stringify(res) + "\n");
}
if (CHILD) await childCensus();
let censusResult = null;
function runCensus() {
  if (censusResult) return censusResult;
  const r = spawnSync(process.execPath, ["--no-opt", "--no-maglev", "--no-sparkplug", "--no-lazy-feedback-allocation", fileURLToPath(import.meta.url)],
    { env: Object.assign(cleanEnv(), { GARAGE_ALLOC_CHILD: "1" }), encoding: "utf8", timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  return (censusResult = JSON.parse(r.stdout.trim().split("\n").pop()));
}

it("a playing arrival allocates no object a frame (only V8's boxed doubles, which JSC does not have)", () => {
  const { arrival } = runCensus();
  for (const [name, c] of Object.entries(arrival)) {
    assert.ok(c.frames > 300, `${name}: ${c.frames} frames sampled`);
    assert.equal(c.owned, 0, `${name}: ${c.ownedBytes} B over ${c.frames} frames — ${c.sites}`);
  }
});

it("the parked SERVICE crew and a Blender crew allocate no object a frame in the crew rig", () => {
  const { crew } = runCensus();
  for (const [name, c] of Object.entries(crew)) assert.equal(c.owned, 0, `${name}: ${c.ownedBytes} B over ${c.frames} frames — ${c.sites}`);
});

it("a warm garage frame's lit-lamp list and room stamp allocate nothing (#15231)", () => {
  const { room } = runCensus();
  assert.equal(room.ready, room.frames, "every frame asked for the room's keys and matched them");
  assert.equal(room.owned, 0, `${room.ownedBytes} B over ${room.frames} frames — ${room.sites}`);
});
it("the reused lit-lamp list drops last frame's appended lamps, and a frame with fewer lamps is shorter (#15231)", () => {
  const { Scene, liv, ctx } = loadScene(), day = { ...ctx, night: false, tod: "day" };
  const fresh = (c, now) => [...loadScene().Scene.live(liv, now, c)];
  const night = fresh(ctx, 1000), noon = fresh(day, 1016);
  assert.ok(noon.length > 0 && noon.length < night.length && noon.length % 15 === 0, `${night.length} then ${noon.length}`);
  const rig = Scene.live(liv, 1000, ctx);
  assert.deepEqual([...rig], night);
  rig.push(...new Array(30).fill(7));   // exterior.appendLights
  assert.equal(Scene.live(liv, 1000, ctx), rig, "one list");
  assert.deepEqual([...rig], night);
  rig.push(...new Array(30).fill(7));
  assert.deepEqual([...Scene.live(liv, 1016, day)], noon);
  // Against the list pushed from empty, on rigs with every kind of dark record.
  const c = vm.createContext({});
  sliceRun("js/garage/scene.js", "const _lit = [];", "// ── lighting MOODS", c);
  const litRig = vm.runInContext("litRig", c);
  for (let r = 0; r < 40; r++) {
    const src = [], want = [];
    for (let i = 0; i < (r * 7) % 20; i++) {
      const rec = Array.from({ length: 15 }, (_, k) => Math.sin(r * 31 + i * 17 + k) + 1.5);
      if ((r + i) % 3 === 0) rec[3] = rec[4] = rec[5] = 0;
      if ((r + i) % 6 === 0) rec[14] = 0;
      src.push(...rec);
      if (rec[3] + rec[4] + rec[5] > 1e-4 || rec[14] > 1e-4) want.push(...rec);
    }
    assert.deepEqual([...litRig(src)], want, `rig ${r}`);
  }
});
it("the reused room stamp holds exactly this call's values, with a career context and then without (#15231)", () => {
  const c = vm.createContext({ rgb: (v, d) => (v && v.length === 3 ? v : d), seatDriverAt: (t, i) => t && t.drivers[i], logoGen: 3, GaragePrims: { lookKey: () => "flood" }, hourNight: (x) => !!x.night });
  sliceRun("js/garage/scene.js", "const _rkNow = []", "function roomKeys(", c);
  const stamp = vm.runInContext("roomStamp", c), info = {}, team = { id: "haas", name: "Haas", short: "HAA", drivers: [{ num: 4, code: "OCO" }, { num: 81, code: "BEA" }] };
  const liv = { c1: [0.1, 0.2, 0.3], c2: [0.4, 0.5, 0.6], accent: [0.7, 0.8, 0.9], logo: "#fff", logo2: null };
  const head = ["haas", "", info, 4, 81, 3, "Haas", "HAA", "OCO", "BEA", "flood", 0.1, 0.2, 0.3, 1, 0.7, 0.8, 0.9, 1, 0.4, 0.5, 0.6, 1, 0, 0, 0, 1, null, null, null, 0, null, null, null, 0, "-"];
  const ctx = { track: { id: "monza" }, weather: "wet", tod: "dusk", wins: 2, licenceTrophies: 1, night: true, career: {}, round: 5,
    last: { dnf: false, p: 3, pts: 15 }, sponsor: { label: "ACME" }, studio: false, achievements: { active: true, facility: 2, wins: 4, podiums: 6, titles: 1 } };
  const full = [...head, true, "monza", 0, "wet", "dusk", 2, 1, true, true, true, 5, true, false, 3, 15, "ACME", false, true, 2, 4, 6, 1];
  assert.deepEqual([...stamp(team, liv, info, ctx)], full);
  assert.deepEqual([...stamp(team, liv, info, null)], [...head, false], "no tail of the longer stamp");
  assert.deepEqual([...stamp(team, liv, info, ctx)], full);
});

/* #13028: the setup preview's pose, the home framing rig and the exterior's height queries. */
const sliceRun = (file, from, to, ctx) => {
  const src = fs.readFileSync(path.join(ROOT, file), "utf8"), a = src.indexOf(from), b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `${file}: slice ${from}`);
  vm.runInContext(src.slice(a, b), ctx, { filename: absSrc(file) });
};
it("m1: 60 stepPreview frames (PREVIEW IN and OUT) refill one pose, each equal to the pure pose at its t", async () => {
  const { Arrival } = load();
  const { loadDom } = await import("../helpers/dom-vm.mjs");
  for (const dir of ["in", "out"]) {
    const $ = harness();
    $("carsetup").hidden = true;
    const ctx = vm.createContext({ Math, Number, Object, String, $, G: { setupPreviewOn: false, store: { get: (k, d) => d } }, GarageArrival: Arrival, driveOut: null,
      endHome() {}, sequenceLook() {}, cutFallbackPose: (pose, t, cfg, m) => m, reducedMotion: () => false, Log: { info() {} }, requestAnimationFrame() {}, render() {},
      window: { addEventListener() {} } });
    loadDom(ctx);
    sliceRun("js/garage/setup-camera.js", "// THE ARRIVAL PREVIEW", "const arrivalCar", ctx);
    assert.equal(vm.runInContext("startArrivalPreview", ctx)(dir, { focus() {} }), true, dir + ": starts");
    const step = vm.runInContext("stepPreview", ctx), poses = new Set(), eyes = new Set();
    for (let i = 0; i < 60; i++) {
      const pose = step(1 / 60), p = vm.runInContext("preview", ctx);
      poses.add(pose); eyes.add(pose.eye); eyes.add(pose.aim);
      assert.deepEqual({ ...pose }, { ...Arrival.poseFor(p.dir)(Math.min(p.t, Arrival.duration(p.cfg, p.dir)), p.cfg, false) }, `${dir} frame ${i}`);
    }
    assert.equal(poses.size, 1, `${dir}: one pose object across 60 frames`);
    assert.equal(eyes.size, 2, `${dir}: one eye and one aim across 60 frames`);
  }
});
it("m2: 60 home frames hand fitHome one rig, refilled, and its memo still follows each change", () => {
  const E = vm.createContext({ Parts: {}, window: {} });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/garage/experience.js"), "utf8") + ";globalThis.X=GarageExperience", E, { filename: absSrc("js/garage/experience.js") });
  const ctx = vm.createContext({ gfx: { aspect: 1.6 }, SP_DIST_MIN: 4.6 });
  vm.runInContext("var setupPreviewAz = 0.6, setupPreviewEl = 0.2, setupPreviewTgt = [0, 0.45, 0];", ctx);
  sliceRun("js/garage/setup-camera.js", "// THE HOME FRAMING RIG", "function renderSetupPreview(", ctx);
  const homeRig = vm.runInContext("homeRig", ctx), hull = [-2, 0.45, -1, 2, 0.45, 1, 0, 0.8, 0], pane = { left: 0, right: 0.6, top: 0, bottom: 1 };
  const rigs = new Set();
  for (let i = 0; i < 60; i++) {
    ctx.setupPreviewAz = 0.6 + i * 0.01;
    ctx.gfx.aspect = 1.6 + (i % 3) * 0.1;
    const rig = homeRig(36, 11);
    rigs.add(rig);
    const literal = { az: 0.6 + i * 0.01, el: 0.2, center: [0, 0.45, 0], aspect: ctx.gfx.aspect, fov: 36, minDist: 4.6, maxDist: 11 };
    assert.deepEqual({ ...rig, center: [...rig.center] }, literal, `frame ${i}: the rig holds this frame's values`);
    assert.deepEqual(E.X.fitHome(hull, rig, pane), E.X.fitHome(hull, literal, pane), `frame ${i}: the same fit as a fresh literal`);
  }
  assert.equal(rigs.size, 1, "one rig object across 60 home frames");
});
it("m3: 1000 groundPose calls build 0 string cell keys and return the heights of the string-keyed sampler", () => {
  const Prims = { HALF_W: 3, Z_BACK: -6, Z_DOOR: 6.4 };
  const real = vm.createContext({ Math, Number, Float64Array, Map, GaragePrims: Prims });
  for (const f of ["js/garage/exterior-geometry.js", "js/garage/exterior.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8") + `;globalThis.${f.includes("geometry") ? "Geo=GarageExteriorGeometry" : "Ext=GarageExterior"}`, real, { filename: absSrc(f) });
  // A sloped 1 m triangle grid with a paint layer 15 mm above it on x >= 0, binned in 2 m cells.
  const tri = [], faces = [];
  const h = (x, z) => 0.02 * z + 0.01 * x;
  for (let x = -12; x < 12; x++) for (let z = 6; z < 30; z++) for (const lift of x >= 0 ? [0, 0.015] : [0]) {
    for (const t of [[[x, z], [x + 1, z], [x, z + 1]], [[x + 1, z], [x + 1, z + 1], [x, z + 1]]]) {
      const f = tri.length / 9;
      for (const [vx, vz] of t) tri.push(vx, h(vx, vz) + lift, vz);
      faces.push([f, Math.floor(Math.min(...t.map((v) => v[0])) / 2), Math.floor(Math.max(...t.map((v) => v[0])) / 2),
        Math.floor(Math.min(...t.map((v) => v[1])) / 2), Math.floor(Math.max(...t.map((v) => v[1])) / 2)]);
    }
  }
  let strings = 0, numbers = 0;
  class Cells extends real.Map { get(k) { if (typeof k === "string") strings++; else numbers++; return super.get(k); } }
  const cells = new Cells(), old = Object.create(null);
  for (const [f, x0, x1, z0, z1] of faces) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
    const k = real.Geo.cellKey(x, z);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(f); (old[x + "," + z] ||= []).push(f);
  }
  const bounds = [-55, 55, 6.4, 110], triangles = Float64Array.from(tri);
  const surface = { cell: 2, triangles, cells, bounds };
  // The sampler as it shipped before #13028: string keys, each face evaluated twice.
  const faceHeight = (p, f, x, z) => {
    const a = f * 9, b = a + 3, c = a + 6;
    const den = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
    if (Math.abs(den) < 1e-12) return NaN;
    const u = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (z - p[c + 2])) / den;
    const v = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (z - p[c + 2])) / den;
    if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) return NaN;
    return u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1];
  };
  const before = (s, x, z) => {
    if (!s || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    if (z < bounds[2]) return Math.abs(x) <= Prims.HALF_W && z >= Prims.Z_BACK ? 0 : null;
    if (x < bounds[0] || x > bounds[1] || z > bounds[3]) return null;
    const fs_ = old[Math.floor(x / 2) + "," + Math.floor(z / 2)];
    if (!fs_) return null;
    let height = -Infinity, base = -Infinity;
    for (const f of fs_) { const y = faceHeight(triangles, f, x, z); if (y === y) height = Math.max(height, y); }
    if (!Number.isFinite(height)) return null;
    for (const f of fs_) { const y = faceHeight(triangles, f, x, z); if (height - y >= .013 && height - y <= .017) base = Math.max(base, y); }
    return Number.isFinite(base) ? base : height;
  };
  const ref = vm.createContext({ Math, Number, GarageExteriorGeometry: { sampleHeight: before } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/garage/exterior.js"), "utf8") + ";globalThis.Ext=GarageExterior", ref, { filename: absSrc("js/garage/exterior.js") });
  let painted = 0;
  for (let i = 0; i < 1000; i++) {
    const pose = () => ({ x: -8 + (i * 7.31) % 16, z: 3 + (i * 3.17) % 24, yaw: Math.sin(i) * 0.6 });
    const a = real.Ext.groundPose(pose(), surface), b = ref.Ext.groundPose(pose(), surface);
    assert.deepEqual([a.groundY, a.groundForward, a.groundRight], [b.groundY, b.groundForward, b.groundRight], `pose ${i}`);
    if (pose().x > 2) painted++;
  }
  assert.equal(strings, 0, "no string cell key across 1000 groundPose calls");
  assert.ok(numbers > 2000 && painted > 100, `the queries reached the cells (${numbers}) and the paint layer (${painted})`);
});
