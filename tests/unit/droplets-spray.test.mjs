// droplets-spray.test.mjs — onboard lens/visor rain (js/fx/droplets.js) and the
// wet-race spray (js/fx/particles.js sprayStr / sprayRate / sprayAdmit / spray
// layers), driven in a VM with DOM/canvas stubs. Visual-only modules: these pin
// the GATES and SCALING (rain rate, onboard-only, caps, reduced motion, LOW off,
// nearest-N, storm/wetness/speed), not pixels — a browser shot is the sign-off.
// Run: node --test tests/unit/droplets-spray.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { makeRng } from "../helpers/seeded-fuzz.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function ctx2d(calls) {
  const grad = { addColorStop(at,color) { if (calls.atlasStops) calls.atlasStops.push([at,color]); } };
  return {
    globalAlpha: 1, fillStyle: "",
    clearRect: () => { calls.clear++; if (calls.frameDraws) calls.frameDraws.length = 0; },
    drawImage(...args) {
      calls.draw++;
      if (calls.frameDraws) calls.frameDraws.push({ dest: args.slice(-4), alpha: this.globalAlpha });
    },
    save() { calls.saves = (calls.saves || 0) + 1; }, restore() {}, resetTransform() {}, translate() {}, scale() {}, rotate(angle) { calls.rotate++; calls.angles?.push(angle); },
    setTransform(...m) { (calls.xforms || (calls.xforms = [])).push(m); },
    beginPath() {}, arc() {}, fill() {}, moveTo() {}, bezierCurveTo() {}, closePath() {}, stroke() { if (calls.highlightStrokes) calls.highlightStrokes.push({ color: this.strokeStyle, alpha: this.globalAlpha }); },
    createRadialGradient: () => grad, createLinearGradient: () => grad,
  };
}

function makeDroplets({ mobile = false, preset = "high", staticEl = true, helmet = false, rainAmount = "normal", runoff = "normal", dropSize = 1, recordDraws = false, recordAtlas = false, viewport = null, seed = 0xd809, refraction = "off", quality = "auto", light = null, budget = 0, backend = "three", lensHi = false, apexTier = false } = {}) {
  const calls = { clear: 0, draw: 0, rotate: 0, highlightStrokes: [], ...(recordDraws ? { frameDraws: [] } : {}), ...(recordAtlas ? { atlasStops: [], atlasBuilds: 0 } : {}) };
  const el = { id: "fx-droplets", hidden: true, width: 0, height: 0, getContext: () => ctx2d(calls), setAttribute() {} };
  const game = { parentNode: { insertBefore: (n) => { calls.inserted = n; } } };
  const document = {
    documentElement: viewport?.root,
    body: { hasAttribute: name => name === "data-helmet-cam" ? helmet : name === "data-visor-shed" ? budget >= 3 : false, getAttribute: name => name === "data-visor-budget" ? String(budget) : null },
    getElementById: (id) => (id === "fx-droplets" ? (staticEl ? el : null) : id === "game" ? game : null),
    createElement: () => {
      if (recordAtlas) { calls.atlasBuilds++; calls.atlasStops.length = 0; }
      return { width: 0, height: 0, hidden: false, setAttribute() {}, getContext: () => ctx2d(calls) };
    },
  };
  const rng = makeRng(seed);
  const ctx = vm.createContext({
    Math: Object.assign(Object.create(Math), { random: () => rng.unit() }), Float32Array, Object,
    document, window: viewport?.win || { innerWidth: 844, innerHeight: 390, devicePixelRatio: 3 },
    CockpitOpts: { visor: () => "clear", visorRain: () => rainAmount, visorRunoff: () => runoff, visorDropSize: () => dropSize, visorRefraction: () => refraction, visorQuality: () => quality, visorReflections: () => "light" },
    VisorOptics: { tick() {}, clear() {}, lightField: () => light }, RendererPicker: { liveBackend: () => backend },
    GLX: { isMobile: mobile, apexTier }, GfxQuality: { current: () => preset, feature: (name) => { if (lensHi === "throw") throw new Error("no store"); return lensHi === true && name === "lensWaterHi"; } },
  });
  seedLog(ctx);
  vm.runInContext(read("js/render/shared/canvas-css-size.js"), ctx, { filename: absSrc("js/render/shared/canvas-css-size.js") });
  const D = vm.runInContext(read("js/fx/droplets.js") + ";Droplets", ctx, { filename: absSrc("js/fx/droplets.js") });
  return { D, el, calls, math: ctx.Math, setHelmet: v => { helmet = v; }, setDropSize: v => { dropSize = v; }, setRefraction: v => { refraction = v; }, setQuality: v => { quality = v; }, setLight: v => { light = v; }, setBudget: v => { budget = v; } };
}

// 5 s of 60 Hz frames.
function run(D, s, on, rain, storm, vs, reduced) {
  for (let i = 0; i < s * 60; i++) D.tick(1 / 60, on, rain, storm, vs, reduced);
}

test("wet lens caches the layout viewport and follows late rotation and DPR changes", () => {
  let width = 852, height = 393, reads = 0;
  const listeners = {};
  const root = {
    get clientWidth() { reads++; return width; },
    get clientHeight() { reads++; return height; },
  };
  // Stale portrait inner* at launch, while the layout viewport is landscape.
  const win = { innerWidth: 393, innerHeight: 852, devicePixelRatio: 1,
    addEventListener(type, fn) { listeners[type] = fn; } };
  const { D, el } = makeDroplets({ viewport: { root, win } });
  const tick = () => D.tick(1 / 60, true, 1, false, 55, false);
  run(D, 10, true, 1, false, 55, false);
  assert.deepEqual([el.width, el.height, reads], [852, 393, 2]);

  win.innerWidth = 852; win.innerHeight = 393;
  listeners.resize();
  tick();
  width = 393; height = 852; // box updates one frame after the viewport signal
  tick();
  assert.deepEqual([el.width, el.height], [393, 852]);
  run(D, 1, true, 1, false, 55, false);
  const settled = reads;
  win.devicePixelRatio = 1.5;
  tick();
  assert.deepEqual([el.width, el.height, reads], [590, 1278, settled]);

  width = 410;
  listeners.resize(); // layout-only change; window.innerWidth remains stale
  tick();
  assert.equal(el.width, 615);
});

test("droplets: spawn rate follows rain — none below falling rain, storm heavier", () => {
  const { D } = makeDroplets();
  assert.equal(D.rate(0, false, false), 0, "dry");
  assert.equal(D.rate(0.35, false, false), 0, "drizzle tier wets the road, not the lens");
  const half = D.rate(0.75, false, false), full = D.rate(1, false, false), storm = D.rate(1, true, false);
  assert.ok(half > 0 && full > half, `rate rises with rain (${half} < ${full})`);
  assert.ok(storm > full * 1.5, `storm is the heavier tier (${storm} vs ${full})`);
  assert.ok(D.rate(1, false, true) < full, "reduced motion spawns fewer");
});

test("droplets: drizzle does not open an empty lens overlay; public surface has no dead _reset/RAIN_MIN", () => {
  const { D, el } = makeDroplets();
  D.tick(1 / 60, true, 0.35, false, 10, false);
  assert.equal(el.hidden, true, "drizzle (0.35) must not unhide an empty overlay");
  assert.equal(D.stats().n, 0);
  assert.equal(D._reset, undefined, "Droplets._reset was never called — dropped from the export");
  assert.equal(D.RAIN_MIN, undefined, "RAIN_MIN stays module-private; rate() is the gate pin");
});

test("droplets: onboard-only — any other camera hides the overlay and drops every drop", () => {
  const { D, el } = makeDroplets();
  run(D, 2, true, 1, false, 10, false);
  assert.ok(D.stats().n > 0, "onboard in rain gathers drops");
  assert.equal(el.hidden, false, "overlay shown onboard");
  D.tick(1 / 60, false, 1, false, 10, false);   // chase cam / photo mode
  assert.equal(D.stats().n, 0, "off-board clears the glass");
  assert.equal(el.hidden, true, "overlay hidden off-board");
  D.tick(1 / 60, true, 0, false, 10, false);     // onboard but dry
  assert.equal(el.hidden, true, "dry onboard stays hidden");
});

test("water drains on its own lens and never transfers across onboard camera cuts", () => {
  const { D, setHelmet } = makeDroplets({ helmet: true });
  for (let i = 0; i < 120; i++) D.tick(1 / 60, true, 1, true, 0, false, "helmet");
  D.tick(1 / 60, true, 0, false, 0, false, "helmet");
  assert.ok(D.stats().n > 0, "the same visor retains water under cover");
  setHelmet(false);
  D.tick(1 / 60, true, 0, false, 0, false, "tcam");
  assert.equal(D.stats().n, 0, "the T-cam lens is separate from the visor");
  for (let i = 0; i < 120; i++) D.tick(1 / 60, true, 1, true, 0, false, "tcam");
  assert.ok(D.stats().n > 0);
  D.tick(1 / 60, true, 0, false, 0, false, "hood");
  assert.equal(D.stats().n, 0, "two non-helmet camera mounts have separate lenses too");
});

test("droplets: capped — ≤ 40 on phones, ≤ 90 desktop, half under reduced motion", () => {
  for (const [mobile, capN] of [[true, 40], [false, 90]]) {
    const { D } = makeDroplets({ mobile });
    let peak = 0;
    for (let i = 0; i < 20 * 60; i++) { D.tick(1 / 60, true, 1, true, 0, false); peak = Math.max(peak, D.stats().n); }
    assert.ok(peak <= capN, `peak ${peak} ≤ ${capN} (mobile=${mobile})`);
    assert.ok(peak >= capN * 0.6, `a parked storm fills the glass toward the cap (${peak})`);
    assert.equal(D.cap(mobile, true), capN >> 1);
  }
});

test("droplets: blown off at speed — fewer live drops at 80 m/s than parked", () => {
  const a = makeDroplets(), b = makeDroplets();
  run(a.D, 6, true, 1, false, 0, false);
  run(b.D, 6, true, 1, false, 80, false);
  assert.ok(b.D.stats().n < a.D.stats().n, `fast ${b.D.stats().n} < parked ${a.D.stats().n}`);
  assert.ok(b.calls.rotate > 0, "moving drops are drawn as rotated streaks");
});

test("helmet rain: reducing motion trims collected water and repaints once, even paused", () => {
  for (const mobile of [false, true]) for (const dt of [0, 1 / 60]) {
    const { D, calls } = makeDroplets({ mobile, helmet: true, rainAmount: "heavy", runoff: "slow", recordDraws: true });
    run(D, 3, true, 1, true, 0, false);
    const full = mobile ? 40 : 90;
    assert.equal(D.stats().n, full, "start with a populated normal-motion lens");
    const first = D.stats().first, clears = calls.clear;
    D.tick(dt, true, 1, true, 0, true);
    assert.equal(D.stats().n, full / 2, "existing population obeys the reduced cap immediately");
    assert.equal(D.stats().cap, full / 2, "telemetry reports the active cap");
    assert.equal(calls.clear, clears + 1, "old full-population pixels are erased");
    assert.ok(calls.frameDraws.length <= full / 2, "redraw contains only retained beads");
    if (!dt) {
      assert.deepEqual(D.stats().first, first, "paused trimming preserves the retained bead state");
      D.tick(0, true, 1, true, 0, true);
      assert.equal(calls.clear, clears + 1, "unchanged paused motion mode does not repaint");
      D.tick(0, true, 1, true, 0, false);
      assert.equal(D.stats().cap, full, "normal-motion cap is restored");
      assert.equal(D.stats().n, full / 2, "restoring the cap does not spawn paused water");
      assert.equal(calls.clear, clears + 2, "restoring motion repaints retained water once");
    }
  }
});

test("droplets: reduced motion — drops never move or streak", () => {
  const { D, calls } = makeDroplets();
  run(D, 3, true, 1, true, 80, true);
  assert.ok(D.stats().n > 0, "still shows water on the lens");
  assert.equal(calls.rotate, 0, "no streaks under reduced motion");
});

test("droplets: GRAPHICS LOW is off; pause freezes; a missing static element is built after #game", () => {
  const low = makeDroplets({ preset: "low" });
  run(low.D, 2, true, 1, true, 30, false);
  assert.equal(low.D.stats().n, 0, "LOW: no drops");
  assert.equal(low.el.hidden, true, "LOW: overlay hidden");

  const p = makeDroplets();
  run(p.D, 2, true, 1, false, 0, false);
  const n = p.D.stats().n, draws = p.calls.draw;
  for (let i = 0; i < 60; i++) p.D.tick(0, true, 1, false, 0, false);
  assert.equal(p.D.stats().n, n, "paused (dt 0): the glass is frozen");
  assert.equal(p.calls.draw, draws, "paused: no redraw");

  const dyn = makeDroplets({ staticEl: false });
  dyn.D.tick(1 / 60, true, 1, false, 0, false);
  assert.ok(dyn.calls.inserted && dyn.calls.inserted.id === "fx-droplets", "built #fx-droplets next to #game");
});

test("droplets: DPR capped (phones 1, desktop 1.5) and the canvas tracks the viewport", () => {
  const ph = makeDroplets({ mobile: true });
  ph.D.tick(1 / 60, true, 1, false, 0, false);
  assert.deepEqual([ph.el.width, ph.el.height], [844, 390], "phone: DPR 1 at 844×390");
  const dk = makeDroplets();
  dk.D.tick(1 / 60, true, 1, false, 0, false);
  assert.deepEqual([dk.el.width, dk.el.height], [1266, 585], "desktop: DPR capped at 1.5");
});

test("helmet rain: amount scales accumulation and OFF clears only the optional shield", () => {
  const light = makeDroplets({helmet:true,rainAmount:"light"}), heavy = makeDroplets({helmet:true,rainAmount:"heavy"});
  run(light.D, 2, true, 1, false, 0, false); run(heavy.D, 2, true, 1, false, 0, false);
  assert.ok(heavy.D.stats().n > light.D.stats().n * 2);
  const off = makeDroplets({helmet:true,rainAmount:"off"}); run(off.D, 2, true, 1, true, 0, false);
  assert.equal(off.D.stats().n, 0);
  const other = makeDroplets({rainAmount:"off"}); run(other.D, 2, true, 1, false, 0, false);
  assert.ok(other.D.stats().n > 0, "other onboard cameras retain their rain");
});

test("helmet rain: a stopped shower drains gradually; runoff controls retention", () => {
  const slow = makeDroplets({helmet:true,runoff:"slow"}), fast = makeDroplets({helmet:true,runoff:"fast"});
  for (const {D} of [slow,fast]) run(D, 1, true, 1, false, 0, false);
  slow.D.tick(1/60,true,0,false,0,false);
  assert.ok(slow.D.stats().n > 0, "ending rain does not erase collected water");
  run(slow.D, 3, true, 0, false, 0, false); run(fast.D, 3, true, 0, false, 0, false);
  assert.ok(slow.D.stats().n > fast.D.stats().n, "fast runoff clears sooner");
  run(slow.D, 55, true, 0, false, 0, false);
  assert.equal(slow.D.stats().n, 0); assert.equal(slow.el.hidden, true);
});

test("wet visor computes each stretched sprite direction once", () => {
  const { D, calls, math } = makeDroplets({ helmet: true, seed: 42, rainAmount: "heavy" });
  const angles = [];
  calls.angles = [];
  math.atan2 = (y, x) => {
    const angle = Math.atan2(y, x);
    angles.push(angle - Math.PI / 2);
    return angle;
  };
  run(D, 2, true, 1, true, 80, false);
  assert.ok(calls.rotate > 0);
  assert.equal(angles.length, calls.rotate, "no duplicate direction calculation when highlights are off");
  assert.deepEqual(calls.angles, angles);
});

test("helmet rain: stopped water falls vertically; speed bends it into sideways streaks", () => {
  let previousSideways = 0;
  for (const speed of [0, 30, 80]) {
    // A central initial bead survives this interval at every speed; an edge
    // bead can leave the shield and swap a different newborn into stats.first.
    const {D} = makeDroplets({helmet:true,seed:1}); run(D, 0.5, true, 1, false, speed, false);
    const start = D.stats().first;
    D.tick(0,true,1,false,speed,false); assert.deepEqual(D.stats().first, start);
    run(D, 0.2, true, 0, false, speed, false); const end = D.stats().first;
    assert.ok(Math.abs(end.hitAge-start.hitAge-0.2)<1e-6,"the same drop survived the measured runoff interval");
    if (!speed) { assert.equal(end.x,start.x); assert.ok(end.y>start.y); }
    else {
      assert.ok(Math.abs(end.vx)>previousSideways, `lateral airflow increases with speed (${speed}: ${end.vx}, previous ${previousSideways}; x ${start.x}→${end.x})`);
      if (speed===80) assert.ok(Math.abs(end.vx)>Math.abs(end.vy)*3, "fast streaks are predominantly sideways");
    }
    previousSideways=Math.abs(end.vx);
  }
  const {D,calls} = makeDroplets({helmet:true,runoff:"fast"});
  run(D, 0.5, true, 1, false, 80, true); const start = D.stats().first;
  run(D, 0.2, true, 0, false, 80, true); const end = D.stats().first;
  assert.equal(end.x,start.x); assert.equal(end.y,start.y); assert.equal(calls.rotate,0);
});

test("helmet impact: newborn water is visible with small satellites in its arrival frame", () => {
  const {D, calls} = makeDroplets({helmet:true, recordDraws:true});
  D.tick(0.06, true, 1, false, 80, false); // one arrival, before any simulation step of that drop
  const first = D.stats().first, draws = calls.frameDraws;
  assert.equal(D.stats().n, 1);
  assert.equal(first.hitAge, 0);
  assert.ok(draws.length > 1 && draws.every(d => d.alpha > 0), "arrival paints both the main bead and satellites");
  const widths = draws.map(d => d.dest[2]);
  assert.ok(Math.min(...widths) < Math.max(...widths) * 0.5, "satellites remain smaller than the main impact");
  assert.equal(calls.rotate, 0, "the impact has not become a runoff streak");
});

test("helmet rain: phone-sized impact beads remain visibly larger and stronger than classic lens rain", () => {
  for (const seed of [1,2,100,0xd809]) {
    const sample = helmet => {
      const {D,calls,el} = makeDroplets({helmet,mobile:true,recordDraws:true,seed});
      D.tick(0.06,true,1,false,0,false); // one bead, same random sequence for either camera
      D.tick(0.1,true,0,false,0,false); // visible envelope settled, still within the pinned impact
      const main = calls.frameDraws.reduce((a,b) => a.dest[2]*a.dest[3] > b.dest[2]*b.dest[3] ? a : b);
      return {n:D.stats().n, viewport:[el.width,el.height], width:main.dest[2], alpha:main.alpha};
    };
    const helmet = sample(true), classic = sample(false);
    assert.deepEqual([helmet.n,classic.n,helmet.viewport,classic.viewport],[1,1,[844,390],[844,390]],"compare the same single arrival in native phone pixels");
    assert.ok(helmet.width>=8.5 && helmet.width>classic.width*2.5,`seed ${seed}: helmet ${helmet.width}px is clearly larger than classic ${classic.width}px`);
    assert.ok(helmet.alpha>=0.7 && helmet.alpha>classic.alpha,`seed ${seed}: helmet ${helmet.alpha} has stronger ink than classic ${classic.alpha}`);
  }
});

test("helmet droplet size: paused adjustment rescales existing water without changing its motion or rebuilding the atlas", () => {
  const {D,calls,setDropSize} = makeDroplets({helmet:true,mobile:true,recordDraws:true,recordAtlas:true});
  D.tick(.06,true,1,false,0,false);D.tick(.09,true,0,false,0,false);
  const width = () => Math.max(...calls.frameDraws.map(d=>d.dest[2]));
  const normal = width(), before = D.stats(), builds = calls.atlasBuilds, draws = calls.draw;
  setDropSize(.5);D.tick(0,true,0,false,0,false);
  assert.ok(Math.abs(width()/normal-.5)<1e-7,"50% updates the painted radius while paused");
  assert.deepEqual(D.stats(),before,"size leaves positions, lifetime, adhesion clock and count unchanged");
  setDropSize(2);D.tick(0,true,0,false,0,false);
  assert.ok(Math.abs(width()/normal-2)<1e-7,"200% updates the same bead immediately");
  assert.deepEqual(D.stats(),before);
  assert.ok(calls.draw>draws,"paused size changes actually repaint");
  assert.equal(calls.atlasBuilds,builds,"size never rebuilds the cached meniscus atlas");
});

test("helmet droplet size: classic onboard water ignores the helmet size preference", () => {
  const widths = [];
  for (const dropSize of [.5,1,2]) {
    const {D,calls} = makeDroplets({dropSize,mobile:true,recordDraws:true});
    D.tick(.06,true,1,false,0,false);D.tick(.09,true,0,false,0,false);
    widths.push(calls.frameDraws[0].dest[2]);
  }
  assert.equal(widths[0],widths[1]);assert.equal(widths[2],widths[1]);
});

test("helmet impact: physical hit clock ignores runoff and speed, pins the hit, then releases water", () => {
  const cases = [{runoff:"slow",speed:0}, {runoff:"fast",speed:80}];
  for (const {runoff,speed} of cases) {
    const {D} = makeDroplets({helmet:true,runoff});
    D.tick(0.06, true, 1, false, speed, false);
    const start = D.stats().first;
    for (const dt of [0.1,0.03]) D.tick(dt, true, 0, false, speed, false);
    const pinned = D.stats().first;
    assert.ok(Math.abs(pinned.hitAge - 0.13) < 1e-6, `${runoff}: impact advances in physical seconds`);
    assert.deepEqual([pinned.x,pinned.y,pinned.vx,pinned.vy], [start.x,start.y,0,0], "adhesion pins the newborn for its first 0.14 seconds");
    D.tick(0.06, true, 0, false, speed, false);
    const released = D.stats().first;
    assert.ok(Math.abs(released.x-start.x) + Math.abs(released.y-start.y) > 0, `${runoff}: runoff resumes after impact`);
  }
});

test("helmet impact: spread peaks at 0.09 seconds and settles to bead size at 0.18", () => {
  const {D,calls} = makeDroplets({helmet:true,runoff:"slow",recordDraws:true});
  D.tick(0.06, true, 1, false, 0, false);
  // Slow runoff isolates the spread before the bead becomes a stretched streak.
  const scale = () => Math.sqrt(Math.max(...calls.frameDraws.map(d => d.dest[2]*d.dest[3]))) / (D.stats().first.radius * 2 * Math.min(D.stats().w,D.stats().h));
  const arrival = scale();
  D.tick(0.09, true, 0, false, 0, false); const peak = scale();
  D.tick(0.09, true, 0, false, 0, false); const settled = scale();
  assert.ok(Math.abs(arrival-1)<1e-5 && Math.abs(peak-1.65)<1e-5 && Math.abs(settled-1)<1e-5, `spread ${arrival} → ${peak} → ${settled}`);
  assert.equal(calls.frameDraws.length,1,"satellites end when the impact settles");
});

test("helmet impact: pause freezes the hit clock; clear and camera exit discard it", () => {
  const {D,calls} = makeDroplets({helmet:true});
  const spawn = () => D.tick(0.06,true,1,false,80,false);
  spawn(); D.tick(0.05,true,0,false,80,false);
  const before = D.stats().first, draws = calls.draw;
  for (let i=0;i<10;i++) D.tick(0,true,1,false,80,false);
  assert.deepEqual(D.stats().first,before,"pause preserves the impact's age and position");
  assert.equal(calls.draw,draws,"pause does not redraw or spawn impacts");
  D.clear(); assert.equal(D.stats().first,null);
  spawn(); assert.equal(D.stats().first.hitAge,0,"new race water has a fresh hit clock");
  D.tick(0.01,false,1,false,80,false); assert.equal(D.stats().first,null);
  spawn(); assert.equal(D.stats().first.hitAge,0,"camera exit discarded the old impact");
});

test("helmet impact: reduced motion and other onboard cameras keep the bead-only path", () => {
  for (const [helmet,reduced] of [[true,true],[false,false]]) {
    const {D,calls} = makeDroplets({helmet,recordDraws:true});
    run(D,0.2,true,1,false,0,reduced);
    assert.ok(D.stats().n>0);
    assert.equal(calls.frameDraws.length,D.stats().n,"one sprite per bead, without impact satellites");
    if (reduced) {
      const before = D.stats().first;
      run(D,0.1,true,0,false,80,true);
      const after = D.stats().first;
      assert.deepEqual([after.x,after.y,calls.rotate],[before.x,before.y,0],"reduced water stays still without streaks");
    }
  }
});

test("helmet rain: atlas follows helmet camera changes even paused, and stays cached between changes", () => {
  const {D,calls,setHelmet} = makeDroplets({helmet:true,recordAtlas:true});
  D.tick(0.06,true,1,false,0,false);
  const helmetStops = structuredClone(calls.atlasStops), initialBuilds = calls.atlasBuilds;
  assert.equal(initialBuilds, 1, "entry builds only the helmet atlas");
  const hit = D.stats().first.hitAge;
  for (let i=0;i<3;i++) D.tick(0.01,true,1,false,0,false);
  assert.equal(calls.atlasBuilds,initialBuilds,"ordinary helmet ticks reuse the atlas");
  D.tick(0,true,1,false,0,false);
  assert.ok(Math.abs(D.stats().first.hitAge-hit-0.03)<1e-6,"pausing the same lens freezes the impact clock");
  setHelmet(false);
  D.tick(0,true,1,false,0,false);
  const classicStops = structuredClone(calls.atlasStops);
  assert.notDeepEqual(classicStops,helmetStops,"classic onboard water has its original shading");
  assert.equal(calls.atlasBuilds,initialBuilds+1,"paused helmet exit rebuilds once");
  for (let i=0;i<3;i++) D.tick(0,true,1,false,0,false);
  assert.equal(calls.atlasBuilds,initialBuilds+1,"paused classic ticks reuse their atlas");
  setHelmet(true);
  D.tick(0,true,1,false,0,false);
  assert.deepEqual(calls.atlasStops,helmetStops,"helmet re-entry restores stronger helmet shading");
  assert.equal(calls.atlasBuilds,initialBuilds+2,"paused helmet re-entry rebuilds once");
  assert.equal(D.stats().n,0,"camera swaps while paused leave the new glass clear");
  D.tick(0.01,true,1,false,0,false);
  assert.equal(calls.atlasBuilds,initialBuilds+2,"resumed helmet rendering remains cached");
});

// ── spray ────────────────────────────────────────────────────────────────────
function makeParticles(mobile = false) {
  const rng = makeRng(0x5b7a);
  const ctx = vm.createContext({
    Float32Array, Uint8Array, Array, Object, Math: Object.assign(Object.create(Math), { random: () => rng.unit() }),
    LightTune: { LT: { particleMul: 1, rainCount: 8, rainStreak: 1, rainWind: 0, windDir: 0, rainSpeed: 1, rainOpacity: 1 } },
    PerfGov: { autoShed: () => 0 },
  });
  seedLog(ctx);
  const P = vm.runInContext(read("js/fx/particles.js") + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
  P.init({ mobileTier: mobile, drawParticles() {} });
  return P;
}

test("spray: strength scales with speed, wetness and the storm tier", () => {
  const P = makeParticles();
  assert.equal(P.sprayStr(10, 1, 1), 0, "below ~21 % of the envelope: none");
  assert.ok(P.sprayStr(40, 1, 1) < P.sprayStr(60, 1, 1), "faster → more");
  assert.ok(P.sprayStr(60, 1, 0.3) < P.sprayStr(60, 1, 0.9), "wetter → more");
  assert.ok(Math.abs(P.sprayStr(60, 1.35, 1) / P.sprayStr(60, 1, 1) - 1.35) < 1e-9, "storm ×1.35 (Storm.sprayK)");
  assert.ok(P.sprayRate(1.35) > P.sprayRate(1) && P.sprayRate(1) > 9 + 21, "denser than the old 9 + 21·str");
});

test("spray: never takes the pool's last quarter, and leaves mist hanging past the old 1.9 s plume", () => {
  const P = makeParticles();
  for (let i = 0; i < 240; i++) { P.spray(0, 0.3, 0, 0, -20, 1.35, 20); P.update(1 / 60); }
  assert.ok(P.count() <= P.capacity() * 0.75 + 1, `spray ≤ 75 % of the pool (${P.count()}/${P.capacity()})`);
  for (let i = 0; i < 150; i++) P.update(1 / 60);   // 2.5 s with no emission
  assert.ok(P.count() > 0, "mist clouds (3-4.5 s) still hang in the air");
});

test("spray: only the nearest N cars emit (desktop 6, phone 3)", () => {
  for (const [mobile, N] of [[false, 6], [true, 3]]) {
    const P = makeParticles(mobile);
    assert.equal(P.sprayCars(), N);
    const d2 = Array.from({ length: 12 }, (_, i) => (10 + i * 10) ** 2);
    d2.forEach((d) => P.sprayAdmit(d));   // frame 1: everyone (no threshold yet)
    P.update(1 / 60);
    const ok = d2.map((d) => P.sprayAdmit(d));
    assert.equal(ok.filter(Boolean).length, N, `frame 2 admits the nearest ${N}`);
    assert.deepEqual(ok.slice(0, N), Array(N).fill(true), "the nearest ones");
  }
});

test("spray: shuffled Float32 distances preserve the capped nearest-N threshold and hysteresis", () => {
  let seed = 0x73509;
  const rnd = () => { seed = Math.imul(seed ^ seed >>> 15, 0x85ebca6b) >>> 0; return seed / 4294967296; };
  for (const mobile of [false, true]) {
    const P = makeParticles(mobile), N = P.sprayCars();
    for (let run = 0; run < 150; run++) {
      const distances = Array.from({ length: run % 41 }, (_, i) => i % 7 ? rnd() * 40000 : i % 2 ? Infinity : 0);
      P.clear();
      distances.forEach(d => P.sprayAdmit(d));
      P.update(0);   // pause must not consume the current candidate set
      P.update(1 / 60);
      const stored = distances.slice(0, 32).map(Math.fround).sort((a, b) => a - b);
      const threshold = stored.length <= N ? Infinity : stored[N - 1] * 1.05;
      for (const d of distances.concat([0, 1, 40000, Infinity, threshold, threshold + .001]))
        assert.equal(P.sprayAdmit(d), d <= threshold, `mobile=${mobile}, run=${run}, d=${d}`);
    }
  }
});

// #10661 F2: paused frames (update(0)) used to append every car again, filling the 32 slots with duplicates, so the
// first roll after unpause took about the 2nd-3rd nearest car as the threshold instead of the N-th.
test("#10661 F2: spray admission after a pause matches a single unpaused frame", () => {
  const d2 = Array.from({ length: 20 }, (_, i) => (8 + i * 7) ** 2);
  const admittedAfter = (P, pausedFrames) => {
    for (let f = 0; f < pausedFrames; f++) { d2.forEach((d) => P.sprayAdmit(d)); P.update(0); }
    d2.forEach((d) => P.sprayAdmit(d)); P.update(0.016);
    return d2.map((d) => P.sprayAdmit(d)).filter(Boolean).length;
  };
  for (const mobile of [false, true]) {
    const single = admittedAfter(makeParticles(mobile), 0);
    assert.equal(single, makeParticles(mobile).sprayCars(), "one unpaused frame admits the nearest N");
    assert.equal(admittedAfter(makeParticles(mobile), 3), single, `mobile=${mobile}: three paused frames change nothing`);
  }
});

test("game.js wires the nearest-N gate, sprayStr/sprayRate and the Droplets tick", () => {
  const g = gameSource();
  assert.match(g, /Particles\.sprayAdmit\(_sdx \* _sdx \+ _sdz \* _sdz\)/);
  // #7198: spray strength and the engine-audio wet flag both read the surface under the car, not the view / lap mean.
  assert.ok(/Particles\.sprayStr\(vStd\(c\.speed\), Storm\.sprayK\(raceWeather\), carWet\(c\)\)/.test(g) && /_engArg\.wet = isWetAt\(player\)/.test(g));
  assert.match(g, /Droplets\.tick\(fxDt, onboard && !photoState\.mode && !dbgCam, underCover \? 0 : frame\.rain \|\| 0, Storm\.is\(raceWeather\)/);
});


test("wet refraction follows the same production bead field, leaves clean glass neutral and reuses storage", () => {
  const arm = makeDroplets({ helmet: true, mobile: true, refraction: "strong" });
  arm.D.tick(0.06, true, 1, false, 0, false);
  const drop = arm.D.stats().first, field = arm.D.waterLens();
  assert.ok(field && field.data.length === 128 * 128 * 4);
  const marked = [];
  for (let p = 0; p < field.data.length; p += 4) {
    if (field.data[p + 3]) marked.push([p / 4 % field.size, Math.floor(p / 4 / field.size)]);
    else assert.deepEqual([field.data[p], field.data[p + 1]], [128, 128], "uncovered pixels have exact neutral channels");
  }
  assert.ok(marked.length > 0 && marked.length < field.size * field.size / 20, "displacement is localized to the actual drop");
  const center = marked.reduce((a, p) => [a[0] + p[0] / marked.length, a[1] + p[1] / marked.length], [0, 0]);
  assert.ok(Math.abs(center[0] / field.size - drop.x) < 0.03 && Math.abs(center[1] / field.size - drop.y) < 0.03);
  const data = field.data, revision = field.revision, state = arm.D.stats();
  arm.D.tick(0, true, 0, false, 0, false);
  assert.equal(arm.D.waterLens().revision, revision, "pause never uploads another unchanged field");
  arm.setRefraction("light"); arm.D.tick(0, true, 0, false, 0, false);
  assert.equal(arm.D.waterLens().data, data);
  assert.deepEqual(arm.D.stats(), state, "editing refraction does not reset or move collected water");
  arm.setQuality("low"); arm.D.tick(0, true, 0, false, 0, false);
  assert.equal(arm.D.waterLens(), null); assert.ok(arm.D.stats().n > 0, "visor low quality keeps the existing surface water");
  arm.setQuality("auto"); arm.D.tick(0, true, 0, false, 0, false);
  assert.ok(arm.D.waterLens());
  arm.setBudget(2); arm.D.tick(0, true, 0, false, 0, false); assert.equal(arm.D.waterLens(), null);
  arm.setBudget(0); arm.D.tick(0, true, 0, false, 0, false); assert.ok(arm.D.waterLens());
  arm.D.tick(0, false, 0, false, 0, false); assert.equal(arm.D.waterLens(), null);
});

test("each refraction paint resets every uncovered texel to exactly [128,128,0,0] (#11831 B1)", () => {
  const arm = makeDroplets({ helmet: true, mobile: true, refraction: "strong" });
  arm.D.tick(0.06, true, 1, false, 0, false);
  const field = arm.D.waterLens(), data = field.data, revision = field.revision;
  data.fill(7);   // stale bytes the next paint must overwrite in every channel
  for (let i = 0; i < 40 && arm.D.waterLens().revision === revision; i++) arm.D.tick(0.02, true, 0, false, 0, false);
  assert.ok(arm.D.waterLens().revision > revision, "a later paint rebuilt the field");
  assert.equal(arm.D.waterLens().data, data, "the reset reuses the same storage");
  let neutral = 0;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3]) continue;
    assert.deepEqual([data[p], data[p + 1], data[p + 2], data[p + 3]], [128, 128, 0, 0], `texel ${p / 4}`);
    neutral++;
  }
  assert.ok(neutral > data.length / 4 * 0.9, "almost every texel is uncovered glass");
});

test("wet displacement updates at a bounded cadence while droplets continue their existing simulation", () => {
  const arm = makeDroplets({ helmet: true, refraction: "medium", mobile: true });
  arm.D.tick(0.06, true, 1, false, 0, false);
  const first = arm.D.stats().first, before = arm.D.waterLens().revision;
  run(arm.D, 1, true, 1, false, 0, false);
  assert.equal(arm.D.waterLens().revision - before, 30);
  assert.ok(arm.D.stats().first.hitAge > first.hitAge);
  arm.setRefraction("off"); arm.D.tick(0, true, 0, false, 0, false);
  assert.equal(arm.D.waterLens(), null);
});

test("helmet bead highlights respond to visible scene light and go dark without it", () => {
  const dark = { active: true, count: 0, ambient: [0, 0, 0], ambientStrength: 0, sources: [], revision: 1 };
  const arm = makeDroplets({ helmet: true, light: dark });
  arm.D.tick(0.06, true, 1, false, 0, false);
  arm.calls.highlightStrokes.length = 0;
  arm.D.tick(0.05, true, 0, false, 0, false);
  assert.equal(arm.calls.highlightStrokes.length, 0, "no fixed self-lit crescent is drawn in a dark light field");
  const state = arm.D.stats();
  arm.setLight({ ...dark, revision: 2, count: 1, sources: [{ x: 0.5, y: 0, k: 1, rgb: [1, 0.1, 0] }] });
  arm.D.tick(0, true, 0, false, 0, false);
  assert.ok(arm.calls.highlightStrokes.some(s => s.color === "rgb(255,26,0)" && s.alpha > 0));
  assert.deepEqual(arm.D.stats(), state, "a paused lighting change repaints the same beads");
  arm.calls.highlightStrokes.length = 0;
  arm.setLight({ ...dark, revision: 3 }); arm.D.tick(0, true, 0, false, 0, false);
  assert.equal(arm.calls.highlightStrokes.length, 0, "a newly blocked light leaves no stale highlight");
});


test("lensWaterHi off matches a build with no key; on, every onboard camera refracts the same beads", () => {
  const cams = [["cockpit", false], ["hood", false], ["tcam", false], ["helmet", true]];
  const shoot = (opts) => cams.map(([id, helmet]) => {
    const arm = makeDroplets({ helmet, refraction: "off", seed: 0xd809, ...opts });
    arm.D.tick(0.06, true, 1, false, 0, false, id);
    const s = arm.D.stats();
    const field = arm.D.waterLens();
    return { n: s.n, x: s.first && s.first.x, y: s.first && s.first.y, r: s.first && s.first.radius, water: field ? field.x : 0 };
  });
  const absent = shoot({ lensHi: "throw", apexTier: true });
  const off = shoot({ lensHi: false, apexTier: true });
  const blocked = shoot({ lensHi: true, apexTier: false });
  const phone = shoot({ lensHi: true, apexTier: true, mobile: true });
  assert.deepEqual(off, absent);
  assert.deepEqual(blocked, absent);
  assert.deepEqual(phone, absent);
  for (const row of absent) assert.equal(row.water, 0);
  const on = shoot({ lensHi: true, apexTier: true });
  assert.equal(on.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.ok(on[i].water > 0, cams[i][0]);
    assert.equal(on[i].n, absent[i].n, cams[i][0]);
    assert.equal(on[i].x, absent[i].x, cams[i][0]);
    assert.equal(on[i].y, absent[i].y, cams[i][0]);
    assert.equal(on[i].r, absent[i].r, cams[i][0]);
  }
  const strong = (lensHi) => {
    const arm = makeDroplets({ helmet: true, refraction: "strong", seed: 3, lensHi, apexTier: true });
    arm.D.tick(0.06, true, 1, false, 0, false, "helmet");
    const field = arm.D.waterLens();
    return field && [field.x, field.y, field.revision];
  };
  assert.deepEqual(strong(false), strong("throw"));
});

test("non-Three renderers keep surface water without generating an unused displacement texture", () => {
  for (const backend of ["webgl2", "webgpu"]) {
    const arm = makeDroplets({ helmet: true, refraction: "strong", backend });
    run(arm.D, 1, true, 1, false, 0, false);
    assert.equal(arm.D.waterLens(), null);
    assert.ok(arm.D.stats().n > 0 && arm.calls.draw > 0);
  }
});

// #7478 member 1, decision D (#7614): with refraction off the lens repaints at most 60 Hz.
// A 120 Hz clock paints <= 60/s (120 on base); a 60 Hz clock, jittered like a real rAF, still paints every frame.
test("refraction-off lens paints at most 60 Hz: 120 Hz clock halves, jittery 60 Hz clock unchanged", () => {
  const paints = (frameDt) => {
    const arm = makeDroplets({ helmet: true, mobile: true });
    for (let i = 0; i < 600; i++) arm.D.tick(frameDt(i), true, 1, false, 55, false); // warm up, drops alive
    const before = arm.calls.clear;
    let t = 0;
    for (let i = 0; t < 1 - 1e-9; i++) { const dt = frameDt(i); arm.D.tick(dt, true, 1, false, 55, false); t += dt; }
    assert.ok(arm.D.stats().n > 0, "drops are live");
    return arm.calls.clear - before;
  };
  const at120 = paints(() => 1 / 120);
  assert.ok(at120 <= 60 && at120 >= 58, `120 Hz clock: ${at120} redraws in 1 s of race time (want ~60, base 120)`);
  const at60 = paints((i) => (i % 2 ? 16.9 : 16.4) / 1000);
  assert.ok(at60 >= 60, `jittery 60 Hz clock: ${at60} redraws in 1 s (want every frame)`);
  const at90 = paints(() => 1 / 90);
  assert.ok(at90 <= 62, `90 Hz clock: ${at90} redraws in 1 s (want <= 60)`);
});

test("refraction-on lens keeps its 30 Hz field cadence under the 60 Hz paint cap", () => {
  const arm = makeDroplets({ helmet: true, mobile: true, refraction: "medium" });
  for (let i = 0; i < 600; i++) arm.D.tick(1 / 120, true, 1, false, 55, false);
  const before = arm.calls.clear;
  for (let i = 0; i < 120; i++) arm.D.tick(1 / 120, true, 1, false, 55, false);
  const n = arm.calls.clear - before;
  assert.ok(n >= 29 && n <= 31, `refraction on: ${n} redraws/s at 120 Hz (30 on base)`);
});

// #10711 F7: a helmet highlight is one matrix write and back per drop — no save/restore pair, and the
// rgb() string is built once per colour, not once per drop.
test("#10711 F7: helmet highlights paint with one setTransform per drop and no save/restore", () => {
  const one = { active: true, count: 1, ambient: [0, 0, 0], ambientStrength: 0, sources: [{ x: 0.5, y: 0, k: 1, rgb: [1, 0.1, 0] }], revision: 1 };
  const arm = makeDroplets({ helmet: true, light: one });
  for (let i = 0; i < 30; i++) arm.D.tick(1 / 30, true, 1, false, 0, false);
  arm.calls.highlightStrokes.length = 0; arm.calls.saves = 0; arm.calls.xforms = [];
  arm.D.tick(0.05, true, 0, false, 0, false);
  const n = arm.calls.highlightStrokes.length;
  assert.ok(n > 1, `highlights were painted (${n})`);
  assert.equal(arm.calls.saves, 0, "no save() per highlighted drop");
  assert.ok(arm.calls.xforms.length >= n, "each highlight sets its own matrix");
  for (const m of arm.calls.xforms) {
    const [a, b, c, d] = m;
    assert.ok(Math.abs(a * c + b * d) < 1e-6 * Math.max(1, Math.abs(a * d)), "rotate x scale keeps the axes orthogonal");
  }
  const colours = new Set(arm.calls.highlightStrokes.map((h) => h.color));
  assert.ok(colours.has("rgb(255,26,0)"), [...colours].join(" "));
  assert.ok(arm.calls.highlightStrokes.every((h) => h.alpha > 0 && h.alpha <= 0.55), "per-drop alpha still applies");
});

test("droplets: frame.rain eased to the 'wet' target (0.5) is damp, not falling rain (#11164 m1)", () => {
  const { D, el } = makeDroplets();
  // game.js renderLightingPrep's ease, from a shower down to the wet weather's intensity 0.5 (weather-arc INTENSITY).
  let rain = 1;
  for (let i = 0; i < 3600; i++) rain += (0.5 - rain) * Math.min(1, (1 / 60) * 0.8);
  assert.ok(rain >= 0.5 && rain - 0.5 < 1e-9, `the ease settles on the floor from above (${rain})`);
  assert.equal(D.rate(rain, false, false), 0, "no spawn rate at the settled wet floor");
  assert.equal(D.rate(rain, true, false), 0, "nor in the storm tier");
  run(D, 2, true, rain, false, 10, false);
  assert.equal(D.stats().n, 0, "no drops fall on a damp track");
  assert.equal(el.hidden, true, "the overlay stays down");
});

// #14662: GfxQuality.feature("lensWaterHi") touches the raw gfxx lane; once TLX is up and the answer is OFF,
// droplets must not re-read storage every rain frame, and must pick up a mid-session toggle at once.
test("#14662: lensWaterHi off does not re-read storage every rain frame after TLX is installed", () => {
  let reads = 0;
  const data = { gfxPreset: "extreme", gfxApex: true };
  const raw = { "apex26.gfxx.lensWaterHi": "0" };
  let rev = 0, rawRev = 0;
  const store = {
    get: (k, d) => (k in data ? data[k] : d), set(k, v) { data[k] = v; rev++; return true; },
    raw(k) { reads++; return Object.hasOwn(raw, k) ? raw[k] : null; },
    rawSet(k, v) { raw[k] = v; rawRev++; },
    get rev() { return rev; }, get rawRev() { return rawRev; },
  };
  const ctx = vm.createContext({
    Math: Object.assign(Object.create(Math), { random: () => 0.42 }), Float32Array, Object,
    GameStore: { store },
    document: {
      documentElement: { clientWidth: 844, clientHeight: 390 },
      body: { hasAttribute: () => false, getAttribute: () => null },
      addEventListener() {}, removeEventListener() {},
      getElementById: (id) => (id === "fx-droplets" ? { id: "fx-droplets", hidden: true, width: 0, height: 0, getContext: () => ctx2d({ clear: 0, draw: 0 }), setAttribute() {} } : id === "game" ? { parentNode: null } : null),
      createElement: () => ({ width: 0, height: 0, hidden: false, setAttribute() {}, getContext: () => ctx2d({ clear: 0, draw: 0 }) }),
    },
    window: { innerWidth: 844, innerHeight: 390, devicePixelRatio: 1 },
    Log: { info() {}, warn() {}, error() {}, debug() {} },
    CockpitOpts: { visor: () => "clear", visorRain: () => "normal", visorRunoff: () => "normal", visorDropSize: () => 1, visorRefraction: () => "off", visorQuality: () => "auto", visorReflections: () => "light" },
    VisorOptics: { tick() {}, clear() {}, lightField: () => null }, RendererPicker: { liveBackend: () => "three" },
    GLX: { isMobile: false, apexTier: true }, setTimeout() {},
  });
  seedLog(ctx);
  vm.runInContext(read("js/perf/quality-preset.js"), ctx, { filename: absSrc("js/perf/quality-preset.js") });
  vm.runInContext(read("js/render/shared/canvas-css-size.js"), ctx, { filename: absSrc("js/render/shared/canvas-css-size.js") });
  const D = vm.runInContext(read("js/fx/droplets.js") + ";Droplets", ctx, { filename: absSrc("js/fx/droplets.js") });
  const tick = () => D.tick(1 / 60, true, 1, false, 55, false, "cockpit");
  tick();
  const afterWarm = reads;
  for (let i = 0; i < 60; i++) tick();
  assert.equal(reads, afterWarm, `${reads - afterWarm} GfxQuality storage reads across 60 rain frames with Lens water off`);
  store.rawSet("apex26.gfxx.lensWaterHi", "1");
  tick();
  assert.ok(D.waterLens(), "turning Lens water on mid-session applies on the next frame");
  const afterOn = reads;
  for (let i = 0; i < 60; i++) tick();
  assert.equal(reads, afterOn, `${reads - afterOn} reads across 60 rain frames with Lens water on`);
});

test("droplets: a dry race after a wet one starts with frame.rain 0 on its first frame (#11164 m2)", async () => {
  const { createRequire } = await import("node:module");
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza", "day", "rain", { laps: 1 });
    for (let i = 0; i < 240; i++) { g.step(1); g.pumpFrame(); }
    assert.ok(g.G.frame.rain > 0.3, `the wet race rains at the view (${g.G.frame.rain})`);
    await g.race("monza", "day", "dry", { laps: 1 });
    assert.equal(g.G.frame.rain, 0, "the restart seeds this session's rain, not the last race's");
    g.step(1); g.pumpFrame();
    assert.equal(g.G.frame.rain, 0, "and the first frame stays dry");
  } finally { g.close(); }
});

test("droplets: RESTART clears the last race's drops off the visor (#14808)", async () => {
  const { createRequire } = await import("node:module");
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const lens = vm.runInContext("Droplets", g.ctx);
    vm.runInContext("GfxQuality", g.ctx).set("high");   // LOW draws no lens water
    const doc = g.sandbox.document;   // the VM's by-id element is a DIV: lend it a 2D context
    doc.getElementById("fx-droplets").getContext = (kind) => doc.createElement("canvas").getContext(kind);
    await g.race("monza", "day", "rain", { laps: 1 });
    for (let i = 0; i < 300; i++) lens.tick(1 / 60, true, 1, false, 0, false, "cockpit");
    assert.ok(lens.stats().n > 0, "the wet race left drops on the lens");
    g.sandbox.Scopes.exit("race", { why: "restart-red", phase: "grid" });
    assert.ok(lens.stats().n > 0, "a red-flag re-grid is the same race: its rain stays");
    await g.G.startRace();
    assert.equal(lens.stats().n, 0, "the restarted race begins with a clear visor");
  } finally { g.close(); }
});
