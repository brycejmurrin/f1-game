/* mirror-pass-watch — the broadcast PiP, the governor, the sun/tune views, standDown and XR for the HUD mirror. No browser.
 * Split from mirror-pass.test.mjs (T3-16); the VM rig is tests/helpers/mirror-pass-rig.mjs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { read, boot } from "../helpers/mirror-pass-rig.mjs";

test("a WATCH: the mirror stands down; the PiP draws its subject on the TV shot, unflipped, into #bc-pip, with ITS neighbours", () => {
  const b = boot({ cam: "cockpit", bc: true });
  const sub = { s: 1000, team: "s", code: "VER" }, near = { s: 1012, team: "n" };   // 900 m from the followed car
  b.G.cars.push(sub, near);
  b.mp.setSubject(sub, "tcam");
  b.render();
  const st = b.mp.state();
  assert.equal(st.shown, false, "no rear-view mirror on the TV picture (T-CAM is one of the director's shots)");
  assert.equal(b.frameEl.hidden, true);
  assert.equal(st.pip.shown, true); assert.equal(st.pip.code, "VER"); assert.equal(b.pipEl.hidden, false);
  const rect = b.calls.filter((c) => c[0] === "rect").pop();
  assert.deepEqual(Array.from(rect[1], (v) => +v.toFixed(4)), [900 / 1280, 60 / 720, 360 / 1280, 202 / 720].map((v) => +v.toFixed(4)));
  assert.equal(rect[2], false, "UNFLIPPED: a picture, not glass");
  assert.equal(b.vant.length, 1); assert.equal(b.vant[0].m, "tcam"); assert.equal(b.vant[0].s, 1000);
  const draws = b.calls.filter((c) => c[0] === "draw").map((c) => c[1]);
  assert.deepEqual(Array.from(draws), ["mesh:s", "mesh:n"], "the subject and the car beside it; the followed car 900 m away is not in reach");
  assert.ok(b.calls.some((c) => c[0] === "begin") && b.calls.some((c) => c[0] === "end"));
  assert.equal(b.frame.viewProj, b.mainVP, "the main camera is handed back");
  assert.equal(b.frameSky.invViewProj, b.mainInv);
  b.pooled.eye[2] = -1;   // the main camera re-solving next frame must not move the PiP's eye after the fact
  const beg = b.calls.find((c) => c[0] === "begin");
  assert.equal(beg[4][2], 988, "the eye was COPIED from the pooled rig (subject 1000 − 12)");
});

test("hiding and restoring the PiP frame updates the composite before the next timed measurement", () => {
  const h = boot({ bc: true, pipMode: "on" });
  let resize;
  h.ctx.ResizeObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(el) { if (el === h.pipEl) resize = this.cb; }
  };
  h.mp.setSubject(h.G.player, "chase");
  h.render();
  const rect = () => h.calls.filter(c => c[0] === "rect").at(-1)[1];
  assert.ok(rect());
  const visible = h.pipEl.getBoundingClientRect;
  h.pipEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });
  resize?.();
  h.render();
  assert.equal(rect(), null, "no floating video after hiding the broadcast");
  h.pipEl.getBoundingClientRect = visible;
  resize?.();
  h.render();
  assert.ok(rect(), "restored without advancing the clock");
});

test("the PiP: AUTO skips a software renderer and ON draws it; no subject, no PiP; after the WATCH the mirror is back, flipped", () => {
  const sub = { s: 400, team: "s", code: "HAM" };
  const soft = boot({ bc: true, soft: true });
  soft.G.cars.push(sub); soft.mp.setSubject(sub, "chase"); soft.render();
  assert.equal(soft.mp.state().pip.shown, false, "AUTO + software: a second world pass is seconds a frame");
  assert.equal(soft.calls.filter((c) => c[0] === "begin").length, 0);
  const forced = boot({ bc: true, soft: true, pipMode: "on" });
  forced.G.cars.push(sub); forced.mp.setSubject(sub, "chase"); forced.render();
  assert.equal(forced.mp.state().pip.shown, true, "ON: any renderer");
  const none = boot({ bc: true });
  none.render();
  assert.equal(none.mp.state().pip.shown, false); assert.equal(none.mp.state().shown, false, "and no mirror either in a WATCH");
  assert.equal(none.calls.filter((c) => c[0] === "begin").length, 0);
  // The WATCH ends (broadcast.js clears bc-on): the cockpit mirror comes back, flipped.
  none.classes.delete("bc-on");
  none.render();
  assert.equal(none.mp.state().shown, true);
  const rect = none.calls.filter((c) => c[0] === "rect").pop();
  assert.ok(rect[1] && rect[2] === undefined, "the mirror's composite: the default (flipped) path");
});

test("rear-view road refinement is requested only by the rear camera, including after leaving a broadcast", () => {
  const h = boot({ mode: "on", bc: true, pipMode: "on" }), rear = [];
  const begin = h.gfx.mirrorBegin;
  h.gfx.mirrorBegin = (...args) => { rear.push(args[3]); return begin(...args); };
  const sub = { s: 400, team: "s", code: "HAM" };
  h.G.cars.push(sub);
  h.mp.setSubject(sub, "chase");
  h.render();
  h.classes.delete("bc-on");
  h.render();
  assert.deepEqual(rear, [false, true]);
});

test("a refused first draw after switching inset cameras retries before the next cadence slot", () => {
  for (const bc of [false, true]) {
    const h = boot({ mode: "on", pipMode: "on", tier: 4, bc });
    h.pipEl.getBoundingClientRect = h.frameEl.getBoundingClientRect; // same size, different image
    h.mp.setSubject(h.G.player, "chase");
    h.render();
    h.render();
    if (bc) h.classes.delete("bc-on"); else h.classes.add("bc-on");
    const begin = h.gfx.mirrorBegin;
    h.gfx.mirrorBegin = () => false; // backend still warming
    h.render();
    const lastRect = () => h.calls.filter(c => c[0] === "rect").at(-1)[1];
    assert.equal(lastRect(), null, "do not composite the other camera");
    assert.equal(h.mp.drawing(), false, "no stale cockpit glass");
    h.gfx.mirrorBegin = begin;
    h.render();
    assert.ok(lastRect());
    assert.equal(h.mp.state().drawn, 2, "frame 4 retries");
    h.render();
    assert.equal(h.mp.state().drawn, 2, "frame 5 holds the new image");
    h.render();
    assert.equal(h.mp.state().drawn, 3, "frame 6 resumes normal cadence");
  }
});

test("a phone's governor cannot make the mirror flash: the target ignores render scale, a rung holds ~1.5 s", () => {
  const h = boot({ mode: "on", tier: 2 });
  h.render();
  const size = () => { const b = h.calls.filter((c) => c[0] === "begin").pop(); return [b[1], b[2]]; };
  assert.deepEqual(size(), [200, 57], "low rung: half of the 400x114 frame, no extra supersample");
  // Dynamic resolution rescales the render buffer; the mirror target does not move.
  h.gfx.width = 640; h.gfx.height = 360;
  for (let i = 0; i < 4; i++) h.render();
  assert.deepEqual(size(), [200, 57], "sized from the frame's CSS box, not the render buffer");
  // A tier blip shorter than the dwell never swaps the rung…
  h.setTier(4);
  for (let i = 0; i < 30; i++) h.render();
  assert.equal(h.mp.state().quality, "low", "a 30-frame blip to tier 4 holds the rung");
  h.setTier(2);
  for (let i = 0; i < 30; i++) h.render();
  assert.equal(h.mp.state().quality, "low");
  // …a tier that stays does, once.
  h.setTier(4);
  for (let i = 0; i < 89; i++) h.render();
  assert.equal(h.mp.state().quality, "low", "still inside the dwell");
  h.render();
  assert.equal(h.mp.state().quality, "min", "90 frames on: the rung follows");
});

test("the sun's view-dependent terms stay out of the mirror, and the main frame keeps its own tune", () => {
  const h = boot({ mode: "on" });
  const own = h.frame.tune;
  h.render();
  // world = [tag, viewProj, mirrorLite, freezeInstanced, tune]
  const seen = h.calls.find((c) => c[0] === "world")[4];
  // Glint, sparkle, window flash and cast shadows alias / sweep in a small
  // un-antialiased target — a phone report of a "flashy" mirror in the sun.
  assert.deepEqual([seen.carSunGlint, seen.carSparkle, seen.windowSunFlash, seen.shadowStr], [0, 0, 0, 0]);
  assert.equal(seen.keyMul, 1.1, "every other LIGHTING knob reaches the mirror unchanged");
  assert.equal(h.frame.tune, own, "the main pass gets its own tune object back");
  assert.equal(own.carSunGlint, 12, "and it is never written to");
  // The tuner edits its object in place; the next mirror pass follows it.
  own.keyMul = 0.9;
  h.render();
  assert.equal(h.calls.filter((c) => c[0] === "world").pop()[4].keyMul, 0.9);
});

// 5-F1 (hunt 3): the override used to Object.assign all ~190 LightKnobs.LT knobs (a dictionary-mode
// object) into a scratch object every mirror frame to change four — ~46 µs a frame for no visual effect.
test("the mirror's tune is a view built once per source table, never a per-frame copy of every knob (5-F1)", () => {
  const h = boot({ mode: "on" });
  const own = h.frame.tune;
  let enumerations = 0;
  // A copy enumerates the source ([[OwnPropertyKeys]]); a prototype read-through never does.
  const counted = new Proxy(own, { ownKeys(t) { enumerations++; return Reflect.ownKeys(t); } });
  h.frame.tune = counted;
  h.render();
  h.render();
  h.render();
  const worlds = h.calls.filter((c) => c[0] === "world");
  assert.equal(worlds.length, 3);
  assert.equal(enumerations, 0, "no pass enumerates the lighting table");
  assert.equal(worlds[0][5], worlds[2][5], "one view object across frames while the table is the same object");
  assert.equal(worlds[2][5].keyMul, own.keyMul, "the other knobs read through to the live table");
  assert.equal(worlds[2][5].carSunGlint, 0, "the four overrides stay on the view");
  assert.equal(h.frame.tune, counted, "the main pass gets its own table back");
  own.keyMul = 0.7;   // the tuner edits in place: no rebuild needed, the read-through follows
  h.render();
  assert.equal(h.calls.filter((c) => c[0] === "world").pop()[4].keyMul, 0.7);
  const other = { carSunGlint: 5, keyMul: 2 };   // a different table (a new frame.tune) rebuilds the view
  h.frame.tune = other;
  h.render();
  const last = h.calls.filter((c) => c[0] === "world").pop();
  assert.notEqual(last[5], worlds[0][5]);
  assert.deepEqual([last[4].keyMul, last[4].carSunGlint], [2, 0]);
  assert.equal(other.carSunGlint, 5, "the source table is never written");
});

test("standDown (the GARAGE preview frame) hides the mirror and clears the composite rect; the race brings it back", () => {
  const b = boot({ cam: "cockpit" });
  b.render();
  assert.equal(b.frameEl.hidden, false);
  b.calls.length = 0;
  b.mp.standDown();
  assert.equal(b.mp.state().shown, false);
  assert.equal(b.frameEl.hidden, true);
  assert.ok(!b.classes.has("hud-mirror-on"));
  assert.deepEqual(b.calls.filter((c) => c[0] === "rect").map((c) => c[1]), [null], "no stale mirror composited over the car");
  b.render();
  assert.equal(b.mp.state().shown, true, "the next race frame shows it again");
  assert.equal(b.frameEl.hidden, false);
});

// R3-RENDER-4: presentXR drops the post chain that composites the mirror, and the
// DOM frame is not in the headset — the pass was a whole world render per frame
// (+25 % of the stereo pair's prop triangles, scratch/hunt3-render/xr-mirror.cjs).

test("mirror and broadcast PiP reuse the lens while updating the moving camera", () => {
  const h = boot({ mode: "on", pipMode: "on" });
  const math = h.ctx.M4;
  let lensBuilds = 0, inversions = 0, passes = 0;
  h.ctx.M4 = { ...math,
    perspectiveTo(...args) { lensBuilds++; return math.perspectiveTo(...args); },
    invertTo(...args) { inversions++; return math.invertTo(...args); },
  };
  h.G.frozen = true; // bypass the PiP's frame cadence
  let lastVP;
  h.gfx.mirrorBegin = (frame, w, height) => {
    passes++;
    const aspect = w / height;
    const fov = h.classes.has("bc-on") ? h.pooled.fov * Math.PI / 180
      : 2 * Math.atan(Math.tan(56 * Math.PI / 180 / 2) / aspect);
    const proj = math.perspectiveTo(new Float32Array(16), fov, aspect, 0.5, 700);
    const vp = math.mulTo(new Float32Array(16), proj, frame.view);
    assert.deepEqual(frame.proj, proj);
    assert.deepEqual(frame.invProj, math.invertTo(new Float32Array(16), proj));
    assert.deepEqual(frame.viewProj, vp);
    assert.deepEqual(frame.invViewProj, math.invertTo(new Float32Array(16), vp));
    if (lastVP) assert.notDeepEqual(vp, lastVP);
    lastVP = vp;
    return true;
  };
  const check = (expectedPasses, expectedBuilds) => {
    h.render();
    assert.equal(passes, expectedPasses);
    assert.equal(lensBuilds, expectedBuilds);
    assert.equal(inversions, passes + lensBuilds);
    assert.equal(h.frame.proj, "P");
    assert.equal(h.frame.invProj, "IP");
    assert.equal(h.frame.viewProj, h.mainVP);
    assert.equal(h.frameSky.invViewProj, h.mainInv);
  };
  check(1, 1);
  h.G.player.s += 10;
  check(2, 1);
  h.classes.add("bc-on");
  const sub = { s: 500, team: "s" };
  h.G.cars.push(sub); h.mp.setSubject(sub, "chase");
  check(3, 2);
  sub.s += 10;
  check(4, 2);
  h.pooled.fov += 10;
  check(5, 3);
  const box = h.pipEl.getBoundingClientRect();
  h.pipEl.getBoundingClientRect = () => ({ ...box, width: box.width / 2, right: box.left + box.width / 2 });
  h.clock.t += 501;
  check(6, 4);
  h.classes.delete("bc-on");
  check(7, 5);
});

test("a hidden mirror with the PiP shown reports the mirror's rung, and the PiP names its own", () => {
  const h = boot({ mode: "on", tier: 0, pipMode: "on" });
  h.pipEl.getBoundingClientRect = h.frameEl.getBoundingClientRect;
  h.render();
  assert.equal(h.mp.state().shown, true);
  assert.equal(h.mp.state().quality, "full", "tier 0 settles the mirror on full");
  assert.equal(h.mp.state().lite, false);
  const sub = { s: 400, team: "s", code: "HAM" };
  h.G.cars.push(sub);
  h.mp.setSubject(sub, "chase");
  h.classes.add("bc-on");
  h.render();
  const st = h.mp.state();
  assert.equal(st.shown, false, "the watch hides the rear-view");
  assert.equal(st.pip.shown, true);
  assert.equal(st.quality, "full", "state().quality stays the mirror's rung");
  assert.equal(st.lite, false);
  assert.equal(st.pip.quality, "min", "the PiP names the cheapest rung it draws on");
  const pipBegin = h.calls.filter((c) => c[0] === "begin").pop();
  const min = boot({ mode: "on", tier: 4 });
  min.render();
  const minBegin = min.calls.find((c) => c[0] === "begin");
  assert.equal(pipBegin[1], minBegin[1], "the PiP target is the min rung's width");
  assert.equal(pipBegin[2], minBegin[2], "the PiP target is the min rung's height");
  assert.equal(pipBegin[5], minBegin[5], "the PiP culls at the min rung");
  assert.equal(h.calls.filter((c) => c[0] === "world").pop()[2], true, "that pass still draws lite");
  assert.equal(h.mp.MODES, undefined);
  assert.equal(h.ctx.MirrorPass.MODES.join(","), "auto,on,off");
});
