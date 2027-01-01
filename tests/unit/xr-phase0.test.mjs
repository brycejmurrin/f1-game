/* XR — pure rig math + controller mapping (no WebXR runtime). */
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { waitXrFrames, installIwerFixture } from "../helpers/iwer-install.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

// Virtual page clock: progress comes from the XR producer, not the waiter.
function xrWaitPage(countAt) {
  let now = 0, evaluations = 0;
  const context = vm.createContext({
    performance: { now: () => now },
    XrSession: { frameCount: () => countAt(now) },
    setTimeout: (callback, delay) => { queueMicrotask(() => { now += delay; callback(); }); },
  });
  return {
    page: { evaluate: (fn, arg) => {
      evaluations++;
      context.arg = arg;
      return vm.runInContext(`(${fn.toString()})(arg)`, context);
    } },
    evaluations: () => evaluations,
  };
}

test("XR waiter uses one evaluation and requires progress beyond a nonzero baseline", async () => {
  const h = xrWaitPage((now) => now < 2200 ? 9 : 12);
  assert.equal(await waitXrFrames(h.page, 2), 9);
  assert.equal(h.evaluations(), 1);
});

test("XR waiter rejects frozen and exactly-delta frames within the original budget", async () => {
  for (const countAt of [() => 0, (now) => now > 0 ? 2 : 0]) {
    const h = xrWaitPage(countAt);
    await assert.rejects(waitXrFrames(h.page, 2, { timeout: 2400 }), /timed out after 2400ms/);
    assert.equal(h.evaluations(), 1);
  }
});

test("XR waiter cannot accept progress first observed at the deadline", async () => {
  const h = xrWaitPage((now) => now >= 2000 ? 3 : 0);
  await assert.rejects(waitXrFrames(h.page, 2, { timeout: 2000 }), /base=0, fc=3/);
  assert.equal(h.evaluations(), 1);
});

test("XR waiter's Node watchdog rejects a blocked evaluation without page timers", async () => {
  let evaluations = 0;
  const page = { evaluate: () => { evaluations++; return new Promise(() => {}); } };
  await assert.rejects(waitXrFrames(page, 2, { timeout: 20 }), /after 20ms.*evaluation or timers stalled/);
  assert.equal(evaluations, 1);
});

function bootXr() {
  const ctx = vm.createContext({
    console, Math, Float32Array, performance: { now: () => 0 },
  });
  seedLog(ctx);
  // M4 is a dependency of xr-rig.
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/xr/xr-rig.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-rig.js") });
  vm.runInContext(read("js/xr/xr-input.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-input.js") });
  return ctx;
}

test("XrRig.stickToSteer deadzones and signs", () => {
  const { XrRig } = bootXr();
  assert.equal(XrRig.stickToSteer(0), 0);
  assert.equal(XrRig.stickToSteer(0.05), 0);
  assert.ok(XrRig.stickToSteer(1) > 0.99);
  assert.ok(XrRig.stickToSteer(-1) < -0.99);
  assert.ok(XrRig.stickToSteer(0.5) > 0 && XrRig.stickToSteer(0.5) < 1);
});

test("XrRig.composeEye puts the seated eye at the world anchor with identity HMD", () => {
  const { XrRig, M4 } = bootXr();
  const out = {
    view: M4.ident(), proj: M4.ident(), viewProj: M4.ident(),
    invProj: M4.ident(), invViewProj: M4.ident(), eye: [0, 0, 0],
  };
  // Identity view (no HMD offset) + identity proj → eye lands on the anchor.
  const ident = M4.ident();
  XrRig.composeEye(
    { eye: [10, 2, -5], fwd: [0, 0, 1], up: [0, 1, 0] },
    ident,
    ident,
    out,
  );
  assert.ok(Math.abs(out.eye[0] - 10) < 1e-4, `eye.x=${out.eye[0]}`);
  assert.ok(Math.abs(out.eye[1] - 2) < 1e-4, `eye.y=${out.eye[1]}`);
  assert.ok(Math.abs(out.eye[2] - -5) < 1e-4, `eye.z=${out.eye[2]}`);
});

test("XrRig recenter defines the seated origin in the base space, not an inverse pose", () => {
  const { XrRig, M4 } = bootXr();
  const pose = M4.ident();
  pose[12] = 1.5; pose[13] = 1.65; pose[14] = -2;
  const off = XrRig.recenterOffsetFromPose(pose);
  assert.deepEqual({ ...off.position }, { x: 1.5, y: pose[13], z: -2 });
  assert.deepEqual({ ...off.orientation }, { x: 0, y: 0, z: 0, w: 1 });
});

test("XrInput.mapFrame: right trigger thr, left brake, stick steer, stable squeeze gaze, edges", () => {
  const { XrInput } = bootXr();
  const latch = { primary: false, secondary: false };
  const sources = [
    {
      handedness: "right",
      gamepad: {
        buttons: [
          { value: 0.8 }, // trigger
          { value: 1 },   // squeeze leaves seated gaze stable
          { value: 0 },
          { value: 0 },
          { value: 0 }, // A
          { value: 0 },
        ],
        axes: [0, 0, 0, 0],
      },
    },
    {
      handedness: "left",
      gamepad: {
        buttons: [
          { value: 0.6 },
          { value: 0 },
          { value: 0 },
          { value: 0 },
          { value: 0 },
          { value: 0 },
        ],
        axes: [0, 0, 0.9, 0],
      },
    },
  ];
  const m = XrInput.mapFrame(sources, latch);
  assert.ok(m.sample.thr > 0.7);
  assert.ok(m.sample.brk > 0.5);
  assert.ok(m.sample.roll > 0.5);
  assert.equal(m.sample.held, 0);
  assert.equal(m.recenter, false);
  assert.equal(m.events.length, 0);

  // Rising edge on A → recenter; rising edge on B → pause
  sources[0].gamepad.buttons[4] = { value: 1 };
  sources[0].gamepad.buttons[5] = { value: 1 };
  const m2 = XrInput.mapFrame(sources, latch);
  assert.equal(m2.recenter, true);
  assert.equal(m2.events.length, 1);
  assert.equal(m2.events[0], "pause");
  // Held — no second edge
  const m3 = XrInput.mapFrame(sources, latch);
  assert.equal(m3.recenter, false);
  assert.equal(m3.events.length, 0);
});

test("XrInput.inject feeds Input.remoteSample / remoteEvent", () => {
  const { XrInput } = bootXr();
  const samples = [];
  const events = [];
  const input = {
    steerToTilt: (c) => c * 10,
    remoteSample: (s) => { samples.push(s); return true; },
    remoteEvent: (k) => { events.push(k); return true; },
  };
  XrInput.inject(input, {
    sample: { roll: 0.5, thr: 0.2, brk: 0.1, held: 0 },
    events: ["pause"],
  });
  assert.equal(samples.length, 1);
  // A STICK, not a lean: no steerToTilt, so no tilt filter, slew or lamp-1 recalibration.
  assert.equal(samples[0].steer, 0.5);
  assert.equal(samples[0].roll, undefined);
  assert.equal(samples[0].thr, 0.2);
  assert.deepEqual(events, ["pause"]);
});

test("XrInput.inject reuses one scratch sample across frames, fields updated (#10644 X3)", () => {
  const { XrInput } = bootXr();
  const calls = [];
  const input = { remoteSample: (s) => { calls.push({ obj: s, snap: { ...s } }); return true; }, remoteEvent() {} };
  XrInput.inject(input, { sample: { roll: 0.5, thr: 0.2, brk: 0, held: 0 }, events: [] });
  XrInput.inject(input, { sample: { roll: null, thr: 0, brk: 0.7, held: 1 }, events: [] });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].obj, calls[1].obj, "one object, not a fresh sample per frame");
  assert.deepEqual(calls[0].snap, { source: "xr", thr: 0.2, brk: 0, held: 0, steer: 0.5 });
  assert.equal(calls[1].snap.thr, 0);
  assert.equal(calls[1].snap.brk, 0.7);
  assert.equal(calls[1].snap.held, 1);
  assert.equal(calls[1].snap.steer, null, "no stick this frame: no stale steer");
  assert.equal(calls[1].snap.source, "xr");
});

// #11790 B1: the scratch sample keeps a stable shape (steer nulled, never deleted,
// so it never drops into dictionary mode), and real Input.remoteSample steers
// exactly as it did when a pedals-only frame carried no steer key at all.
function bootXrInput() {
  const clock = { t: 100 };
  const el = () => ({ addEventListener() {}, removeEventListener() {}, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }), setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false });
  const sb = { console, Math, Object, Array, Number, isFinite, JSON, Map, Set, Date, Float32Array,
    performance: { now: () => clock.t }, navigator: { getGamepads: () => [] }, screen: {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, setTimeout: () => 0, clearTimeout() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: { addEventListener() {}, removeEventListener() {}, getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false, body: el() } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  for (const f of ["js/core/mat4.js", "js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js", "js/xr/xr-rig.js", "js/xr/xr-input.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el());
  return { Input, XrInput: vm.runInContext("XrInput", ctx), tick: () => { clock.t += 17; } };
}

test("XrInput.inject: a pedals-only frame then a roll frame keeps one shape and steers as before (#11790 B1)", () => {
  const xr = bootXrInput(), ref = bootXrInput();
  const seen = [];
  const realSample = xr.Input.remoteSample;
  const spy = { remoteSample: (s) => { seen.push({ obj: s, keys: Object.keys(s) }); return realSample(s); }, remoteEvent() {}, remoteLost() {} };
  const frames = [
    { roll: null, thr: 0.6, brk: 0, held: 0 },   // pedals-only pad: no stick
    { roll: -0.7, thr: 0.3, brk: 0, held: 0 },   // a stick arrives
    { roll: null, thr: 0, brk: 0.4, held: 0 },   // and goes again
  ];
  const steers = [];
  for (const f of frames) {
    xr.tick(); ref.tick();
    xr.XrInput.inject(spy, { driving: true, sample: f, events: [] });
    // The old wire: a pedals-only frame carried no steer key at all.
    const old = { source: "xr", thr: f.thr, brk: f.brk, held: f.held };
    if (typeof f.roll === "number") old.steer = f.roll;
    ref.Input.remoteSample(old);
    const got = xr.Input.steer(0.016);
    steers.push(got);
    assert.equal(got, ref.Input.steer(0.016), "steer matches the keyless sample (roll " + f.roll + ")");
    assert.equal(xr.Input.throttleLevel(), ref.Input.throttleLevel());
    assert.equal(xr.Input.brakeLevel(), ref.Input.brakeLevel());
  }
  assert.equal(steers[0], 0, "a pedals-only frame never steers");
  assert.ok(steers[1] < 0, "the roll frame steers left (" + steers[1] + ")");
  assert.equal(seen.length, 3);
  assert.ok(seen.every((c) => c.obj === seen[0].obj), "one reused object");
  for (const c of seen) assert.deepEqual(c.keys, ["source", "thr", "brk", "held", "steer"], "steer is never deleted: the shape is stable");
  assert.equal(seen[0].obj.steer, null);
});

test("XrSession._test.sessionInit never lists webgpu while the attach is WebGL-only; featureGranted reads enabledFeatures", () => {
  // sessionInit is pure — reuse the XR VM (no navigator.xr required).
  // gfx.attachXrSession builds an XRWebGLLayer and nothing makes an XRGPUBinding:
  // a granted "webgpu" feature would fail every ENTER VR (audit 2026-11-09 W10 #7).
  const ctx = bootXr();
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  for (const prefer of [false, true]) assert.ok(!ctx.XrSession._test.sessionInit(prefer).optionalFeatures.includes("webgpu"), "prefer " + prefer);
  assert.equal(ctx.XrSession._test.featureGranted({ enabledFeatures: ["local-floor"] }, "webgpu"), false);
  assert.equal(ctx.XrSession._test.featureGranted({ enabledFeatures: ["local-floor", "webgpu"] }, "webgpu"), true);
  assert.equal(ctx.XrSession._test.featureGranted({ enabledFeatures: new Set(["webgpu"]) }, "webgpu"), true);
});

// The three webxr addons (XRButton / VRButton / WebGLXRFallback) had no importer: js/xr/ builds its own
// ENTER VR path. They left the vendored tree on 2026-11-10 (dead-weight audit W17).
test("pinned IWER ships under tests/vendor; the unimported three webxr addons stay out of vendor", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "tests/vendor/iwer-2.5.0.min.js")));
  const m = JSON.parse(read("vendor/three-0.187.0/MANIFEST.json"));
  for (const f of ["addons/webxr/XRButton.js", "addons/webxr/VRButton.js", "addons/webxr/WebGLXRFallback.js"]) assert.ok(!m.files[f], f);
  const iwer = read("tests/vendor/iwer-2.5.0.min.js");
  assert.match(iwer, /XRDevice/);
  assert.match(iwer, /metaQuest3/);
  // Never referenced from the production shell.
  assert.doesNotMatch(read("index.html"), /tests\/vendor\/iwer/);
});

test("XrBoot façade: comfort off until presenting; applyEyes null outside XR", () => {
  const ctx = bootXr();
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  assert.equal(ctx.XrBoot.comfort(), false);
  assert.equal(ctx.XrBoot.loopByXr(), false);
  assert.equal(ctx.XrBoot.camComfort(false), false);
  assert.equal(ctx.XrBoot.camComfort(true), true);
  assert.equal(ctx.XrBoot.applyEyes({}, [0, 1, 0], [0, 1, 1], [0, 1, 0]), null);
  assert.equal(ctx.XrBoot.present(null, null, null), false);
  assert.equal(ctx.XrBoot.canAttach(), false);
});

test("B4: XrBoot.afterTick dedupes window rAF so EXIT VR cannot double-loop", () => {
  const ctx = bootXr();
  const rafCalls = [];
  ctx.requestAnimationFrame = (fn) => { rafCalls.push(fn); return rafCalls.length; };
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  let ticks = 0;
  const tick = () => { ticks++; };
  ctx.XrBoot.bind({
    gfx: { attachXrSession: async () => ({}), xrCapable: () => true },
    tickBody: () => {},
    windowTick: tick,
    getCamMode: () => 0,
    setCamMode: () => {},
  });
  // Two afterTick calls before the rAF fires → only one scheduled.
  assert.equal(ctx.XrBoot.afterTick(tick), true);
  assert.equal(ctx.XrBoot.afterTick(tick), false);
  assert.equal(rafCalls.length, 1);
  rafCalls[0](0);
  assert.equal(ticks, 1);
  // Simulate EXIT VR: onEnd chains once more (via chainWindowRaf).
  assert.equal(ctx.XrBoot.chainWindowRaf(tick), true);
  assert.equal(ctx.XrBoot.chainWindowRaf(tick), false);
  assert.equal(rafCalls.length, 2);
});

test("B5: VR cockpit cam override does not persist; restore returns to saved mode", () => {
  const ctx = bootXr();
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  let cam = 1; // chase-ish
  const store = [];
  ctx.CamModes = { CAM_MODES: [{ id: "chase" }, { id: "far" }, { id: "drift" }, { id: "cockpit" }] };
  ctx.XrBoot.bind({
    gfx: { attachXrSession: async () => ({}), xrCapable: () => true },
    tickBody: () => {},
    windowTick: () => {},
    getCamMode: () => cam,
    setCamMode: (i, opts) => {
      cam = i;
      if (!(opts && opts.persist === false)) store.push(i);
    },
  });
  ctx.XrBoot.saveAndForceCockpit();
  assert.equal(cam, 3, "forced to cockpit");
  assert.equal(store.length, 0, "must not persist VR override");
  assert.equal(ctx.XrBoot.diag().savedCam, 1);
  ctx.XrBoot.restoreSavedCam();
  assert.equal(cam, 1, "restored pre-VR mode");
  assert.equal(store.length, 0, "restore is also ephemeral (store still holds player choice)");
  assert.equal(ctx.XrBoot.diag().savedCam, -1);
});

test("B3: ensureXrBackend refuses silently only when storage is blocked; else pins TLX+forceGL", () => {
  const ctx = bootXr();
  const store = Object.create(null);
  ctx.localStorage = {
    setItem(k, v) { store[k] = String(v); },
    getItem(k) { return store[k] == null ? null : store[k]; },
    removeItem(k) { delete store[k]; },
  };
  let reloaded = 0;
  ctx.location = { reload() { reloaded++; } };
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  // No gfx bound → cannot attach → pin + reload.
  const r = ctx.XrBoot.ensureXrBackend();
  assert.equal(r.ok, false);
  assert.equal(r.reloading, true);
  assert.equal(store["apex26.gfxBackend"], "three");
  assert.equal(store["apex26.tlxForceGL"], "1");
  assert.equal(store["apex26.xrEnterPending"], "1");
  assert.equal(reloaded, 1);
  // With an attachable gfx, ensure is a no-op.
  ctx.XrBoot.bind({
    gfx: { attachXrSession: async () => ({}), xrCapable: () => true },
    tickBody: () => {},
    windowTick: () => {},
    getCamMode: () => 0,
    setCamMode: () => {},
  });
  assert.equal(ctx.XrBoot.canAttach(), true);
  assert.equal(ctx.XrBoot.ensureXrBackend().ok, true);
});

test("ensureXrBackend refuses the renderer reload while a race runs (W10 #8)", () => {
  const ctx = bootXr();
  const store = Object.create(null);
  ctx.localStorage = { setItem(k, v) { store[k] = String(v); }, getItem(k) { return store[k] == null ? null : store[k]; }, removeItem(k) { delete store[k]; } };
  let reloaded = 0, racing = true;
  ctx.location = { reload() { reloaded++; } };
  ctx.UiLayers = { inRace: () => racing };
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  const r = ctx.XrBoot.ensureXrBackend();
  assert.equal(r.ok, false);
  assert.equal(r.reloading, undefined);
  assert.match(r.message, /AFTER THE RACE/);
  assert.equal(reloaded, 0, "no reload mid-race");
  assert.equal(store["apex26.gfxBackend"], undefined, "no pin either");
  racing = false;
  assert.equal(ctx.XrBoot.ensureXrBackend().reloading, true, "in the menus the pin + reload runs");
  assert.equal(reloaded, 1);
});

function xrUiOn({ ua, xr = null, presenting = false } = {}) {
  const button = { hidden: true, disabled: false, textContent: "", attrs: {}, addEventListener() {}, setAttribute(k, v) { this.attrs[k] = v; } };
  const ctx = vm.createContext({
    document: { body: { appendChild(n) { return n; } }, createElement: () => button },
    navigator: { userAgent: ua },
    localStorage: { getItem: (k) => (k === "apex26.xr" ? xr : null) },
    XrSession: { on: () => () => {}, probe: async () => true, isPresenting: () => presenting, isSupported: () => true },
    setTimeout: () => 1, clearTimeout() {},
  });
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  vm.runInContext(read("js/xr/xr-ui.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-ui.js") });
  ctx.XrUi._test.show(true);
  return button;
}

test("ENTER VR on a phone shows only once VR MODE is ON; a headset shows it unarmed (W10 #8)", () => {
  const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
  const quest = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.0 Chrome/130.0 VR Safari/537.36";
  assert.equal(xrUiOn({ ua: android }).hidden, true, "Cardboard probe alone: hidden");
  assert.equal(xrUiOn({ ua: android, xr: "1" }).hidden, false, "VR MODE ON: shown");
  assert.equal(xrUiOn({ ua: android, presenting: true }).hidden, false, "EXIT VR never hides while presenting");
  assert.equal(xrUiOn({ ua: quest }).hidden, false, "a headset browser needs no arming");
  assert.equal(xrUiOn({ ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0" }).hidden, false, "desktop + headset");
});

test("css: ENTER VR hides during a race; EXIT VR stays (W10 #8)", () => {
  const rules = cssRules(read("css/loading.css"));
  assert.equal(decl(rules, 'body.in-race #xr-enter[aria-pressed="false"]', "display"), "none");
  assert.equal(decl(rules, 'body.in-race #xr-enter[aria-pressed="true"]', "display"), null, "no rule hides EXIT VR");
});

test("a pending VR entry waits for a fresh tap after renderer reload", async () => {
  const store = new Map([["apex26.xrEnterPending", "1"]]);
  const listeners = {};
  const button = {
    hidden: true, disabled: false, textContent: "", attrs: {},
    addEventListener(type, fn) { listeners[type] = fn; },
    setAttribute(key, value) { this.attrs[key] = value; },
  };
  const body = { appendChild(node) { node.parentNode = this; return node; } };
  let activeGesture = false, requests = 0;
  const ctx = vm.createContext({
    document: { body, createElement: () => button }, window: {},
    localStorage: { getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    navigator: { xr: { requestSession: () => {
      requests++;
      assert.equal(activeGesture, true, "immersive request needs the new click's activation");
      return Promise.resolve({});
    } } },
    XrSession: { bind() {}, on: () => () => {}, probe: async () => true,
      isPresenting: () => false, isSupported: () => true,
      start() { return ctx.navigator.xr.requestSession("immersive-vr"); } },
  });
  seedLog(ctx);
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  vm.runInContext(read("js/xr/xr-ui.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-ui.js") });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  ctx.XrBoot.bind({ gfx: { xrCapable: () => true, attachXrSession() {} }, tickBody() {}, windowTick() {},
    getCamMode: () => 0, setCamMode() {} });
  ctx.XrBoot.mountUi();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests, 0, "mount never tries to auto-enter without activation");
  assert.equal(store.has("apex26.xrEnterPending"), false);
  assert.equal(button.hidden, false);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, "TAP TO ENTER VR");

  activeGesture = true;
  const click = listeners.click({ preventDefault() {}, stopPropagation() {} });
  activeGesture = false;
  await click;
  assert.equal(requests, 1, "the user tap requests the immersive session");
});

test("CamModes.setCamMode({persist:false}) skips store.write", () => {
  const writes = [];
  const G = {
    $: () => null,
    camMode: 0,
    camCutT: 0,
    store: { set(k, v) { writes.push([k, v]); } },
  };
  const ctx = vm.createContext({ console, Math, document: { body: { classList: { toggle() {} }, toggleAttribute() {} }, getElementById: () => null } });
  seedLog(ctx);
  ctx.window = ctx;
  ctx.CamTunerPanel = { refresh() {} };
  ctx.GameAudio = undefined;
  vm.runInContext(read("js/camera/cam-picker.js"), ctx, { filename: absSrc("js/camera/cam-picker.js") });
  vm.runInContext(read("js/camera/mode-switch.js").replace(/^window\.CamModes/, "var CamModes").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/camera/mode-switch.js") });
  // mode-switch assigns window.CamModes — pull it off the sandbox.
  const CamModes = ctx.CamModes || ctx.window.CamModes;
  const api = CamModes.create(G);
  api.setCamMode(3, { persist: false });
  assert.equal(G.camMode, 3);
  assert.equal(writes.length, 0);
  api.setCamMode(1);
  assert.equal(G.camMode, 1);
  assert.deepEqual(writes, [["camMode", 1], ["camChasePreset", "far"]]);
});

test("XrSession test-only members sit under _test; recenter/sessionInit are not runtime exports (#12545)", () => {
  const ctx = bootXr();
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  assert.deepEqual(Object.keys(ctx.XrSession).sort(), [
    "_test", "backend", "bind", "enabledFeatures", "end", "eyeFrames", "frameCount", "getSession",
    "isPresenting", "isProbed", "isStarting", "isSupported", "isVisible", "lastError", "on", "probe",
    "seed", "setAnchor", "start",
  ]);
  assert.deepEqual(Object.keys(ctx.XrSession._test).sort(), ["featureGranted", "getAnchor", "getFrame", "getRefSpace", "recenter", "sessionInit"]);
  assert.ok(Object.isFrozen(ctx.XrSession) && Object.isFrozen(ctx.XrSession._test));
});

test("XrUi runtime surface is mount alone; test-only members sit under _test (#11790 B3)", () => {
  const ctx = vm.createContext({ document: { body: { appendChild(n) { return n; } } }, setTimeout: () => 1, clearTimeout() {} });
  loadDom(ctx);
  vm.runInContext(read("js/xr/xr-ui.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-ui.js") });
  assert.deepEqual(Object.keys(ctx.XrUi).sort(), ["_test", "mount"]);
  assert.deepEqual(Object.keys(ctx.XrUi._test).sort(), ["ensureButton", "flashMessage", "onClick", "show", "syncLabel", "unmount"]);
  assert.ok(Object.isFrozen(ctx.XrUi) && Object.isFrozen(ctx.XrUi._test));
});

test("XrUi.mount creates hidden #xr-enter until capability probe says yes", () => {
  // Minimal DOM so ensureButton can append without a real browser.
  const kids = [];
  const body = {
    appendChild(n) { kids.push(n); return n; },
  };
  const btnStore = { attrs: Object.create(null), text: "", hidden: true, parentNode: null };
  const document = {
    body,
    createElement(tag) {
      if (tag === "span") return { setAttribute(k, v) { this[k] = v; } };
      assert.equal(tag, "button");
      const el = {
        id: "",
        type: "",
        hidden: true,
        textContent: "",
        parentNode: null,
        setAttribute(k, v) { btnStore.attrs[k] = v; },
        addEventListener() { /* */ },
      };
      Object.defineProperty(el, "textContent", {
        get() { return btnStore.text; },
        set(v) { btnStore.text = v; },
      });
      Object.defineProperty(el, "hidden", {
        get() { return btnStore.hidden; },
        set(v) { btnStore.hidden = !!v; },
      });
      btnStore.el = el;
      return el;
    },
  };
  const ctx = bootXr();
  ctx.document = document;
  // Stub XrSession so mount's probe path resolves unsupported (button stays hidden).
  ctx.XrSession = {
    isPresenting: () => false,
    isSupported: () => false,
    probe: async () => false,
    start: async () => null,
    end: async () => {},
    on: () => () => {},
  };
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  vm.runInContext(read("js/xr/xr-ui.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-ui.js") });
  const btn = ctx.XrUi.mount(body);
  assert.equal(btn.id, "xr-enter");
  assert.equal(kids.length, 2);
  assert.equal(kids[1].role, "status");
  assert.equal(btnStore.attrs["aria-describedby"], kids[1].id);
  assert.equal(btnStore.hidden, true);
  ctx.XrUi._test.show(true);
  assert.equal(btnStore.hidden, false);
  assert.match(btnStore.text, /ENTER VR/i);
  ctx.setTimeout = () => 1; ctx.clearTimeout = () => {};
  ctx.XrUi._test.flashMessage("Headset unavailable");
  assert.equal(kids[1].textContent, "Headset unavailable");
  assert.equal(btnStore.attrs["aria-label"], "Headset unavailable");
  ctx.XrUi._test.unmount();
  assert.notEqual(ctx.XrUi.mount(body), btn, "a transient failure cannot disable the remounted entry");
});

// Browser-independent WebXR ownership and reference-space contract. This models
// offset-space inverse composition; headset rendering remains the browser gate.
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function xrHarness(options = {}) {
  const ctx = bootXr(), { M4, XrRig } = ctx;
  const mul = (a, b) => M4.mulTo(M4.ident(), a, b);
  const pose = (x = 0, y = 1.65, z = 0, yaw = 0, pitch = 0, roll = 0) => {
    const ry = M4.ident(), rx = M4.ident(), rz = M4.ident();
    ry[0] = ry[10] = Math.cos(yaw); ry[8] = Math.sin(yaw); ry[2] = -ry[8];
    rx[5] = rx[10] = Math.cos(pitch); rx[6] = Math.sin(pitch); rx[9] = -rx[6];
    rz[0] = rz[5] = Math.cos(roll); rz[1] = Math.sin(roll); rz[4] = -rz[1];
    const m = mul(mul(ry, rx), rz); m[12] = x; m[13] = y; m[14] = z;
    return m;
  };
  const makeSpace = (origin = M4.ident()) => {
    const events = new Map();
    return {
      origin, events,
      addEventListener(name, fn) { events.set(name, fn); },
      removeEventListener(name, fn) { if (events.get(name) === fn) events.delete(name); },
      fireReset(transform) { const fn = events.get('reset'); if (fn) fn({ target: this, transform }); },
      getOffsetReferenceSpace(t) { return makeSpace(mul(origin, t.matrix)); },
    };
  };
  ctx.XRRigidTransform = class {
    constructor(p, q) {
      this.matrix = pose(p.x, p.y, p.z, 2 * Math.atan2(q.y, q.w));
    }
  };
  let physical = pose(), tracking = true, requestCount = 0, attachments = 0, detachments = 0;
  let windowTicks = 0, xrTicks = 0, cam = 0, nextWindow = 0;
  const sessions = [], windowQueue = new Map(), windowHistory = [], windowCancelled = [];
  ctx.requestAnimationFrame = (fn) => {
    const id = ++nextWindow; windowQueue.set(id, fn); windowHistory.push(fn); return id;
  };
  ctx.cancelAnimationFrame = (id) => { windowCancelled.push(id); windowQueue.delete(id); };
  const createSession = () => {
    const events = new Map(), frames = new Map(), history = [], cancelled = [];
    let next = 0, ended = false;
    const base = makeSpace();
    const s = {
      enabledFeatures: ['local-floor'], visibilityState: 'visible', inputSources: [],
      addEventListener(name, fn) { events.set(name, fn); },
      removeEventListener(name, fn) { if (events.get(name) === fn) events.delete(name); },
      requestReferenceSpace(type) {
        if (options.reference) return options.reference(type, base);
        return Promise.resolve(base);
      },
      requestAnimationFrame(fn) {
        if (ended || options.rafFails) throw new Error('XR request failed');
        const id = ++next; frames.set(id, fn); history.push(fn); return id;
      },
      cancelAnimationFrame(id) { frames.delete(id); cancelled.push(id); },
      async end() { ended = true; const fn = events.get('end'); if (fn) fn({ target: s }); },
      frames, history, cancelled, base,
    };
    sessions.push(s); return s;
  };
  ctx.navigator = { xr: {
    isSessionSupported: async () => true,
    requestSession() { requestCount++; return options.request ? options.request(createSession) : Promise.resolve(createSession()); },
  } };
  ctx.localStorage = { getItem: () => null };
  for (const name of ['session', 'boot'])
    vm.runInContext(read(`js/xr/xr-${name}.js`).replace(/^const\b/gm, 'var'), ctx);
  const tick = () => { windowTicks++; ctx.XrBoot.afterTick(tick); };
  ctx.CamModes = { CAM_MODES: [{ id: 'chase' }, { id: 'cockpit' }] };
  ctx.XrBoot.bind({
    gfx: {
      xrCapable: () => true,
      attachXrSession(s) { attachments++; return options.attach ? options.attach(s) : Promise.resolve(); },
      detachXrSession() { detachments++; },
    },
    tickBody: () => { xrTicks++; if (options.onFrame) options.onFrame(ctx); },
    windowTick: tick, getCamMode: () => cam, setCamMode: (v) => { cam = v; },
  });
  const frame = () => ({ getViewerPose(space) {
    if (!tracking) return null;
    const inv = XrRig.invertRigidTo(M4.ident(), space.origin);
    const head = mul(inv, physical);
    const views = [-0.032, 0.032].map((x) => {
      const eye = M4.ident(); eye[12] = x;
      return { transform: { matrix: mul(head, eye) }, projectionMatrix: M4.ident() };
    });
    return { transform: { matrix: head }, views };
  } });
  return {
    ctx, pose, sessions, windowQueue, windowHistory, windowCancelled, tick, frame,
    physical(m) { physical = m; }, tracking(v) { tracking = v; },
    stats: () => ({ requestCount, attachments, detachments, windowTicks, xrTicks, cam }),
    fire(s = sessions.at(-1)) {
      const [id, fn] = s.frames.entries().next().value; s.frames.delete(id); fn(16, frame());
    },
  };
}
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-5, `${label}: ${a} != ${b}`);
const midpoint = (eyes) => eyes[0].eye.map((v, i) => (v + eyes[1].eye[i]) / 2);

test('XR seated origin removes floor height and yaw, preserving stereo, pitch/roll and head movement', async () => {
  for (const useLocal of [false, true]) {
    const h = xrHarness({ reference: (type, base) => type === 'local-floor' && useLocal
      ? Promise.reject(new Error('floor unavailable')) : Promise.resolve(base) });
    const { XrSession: xr } = h.ctx;
    const height = useLocal ? 0 : 1.65;
    h.physical(h.pose(3, height, -2, .7, .2, .1));
    xr.setAnchor([10, .82, 20], [0, 0, 1], [0, 1, 0]);
    await xr.start(); h.fire();
    const eyes = xr.eyeFrames(null, h.frame());
    midpoint(eyes).forEach((v, i) => near(v, [10, .82, 20][i], 'seated midpoint'));
    near(Math.hypot(...eyes[0].eye.map((v, i) => v - eyes[1].eye[i])), .064, 'IPD');
    // Centering cancels yaw only: the remaining pose is physical pitch and roll.
    const seated = h.frame().getViewerPose(xr._test.getRefSpace()).transform.matrix;
    const expected = h.pose(0, 0, 0, 0, .2, .1);
    Array.from(seated).forEach((v, i) => near(v, expected[i], `pose[${i}]`));
    const before = Array.from(eyes[0].view);
    assert.equal(xr._test.recenter(h.frame()), true);
    assert.equal(xr._test.recenter(h.frame()), true);
    xr.eyeFrames(null, h.frame())[0].view.forEach((v, i) => near(v, before[i], 'repeat recenter'));
    h.physical(h.pose(3.1, height + .2, -2.3, .9, .2, .1));
    const moved = midpoint(xr.eyeFrames(null, h.frame()));
    near(moved[1], 1.02, 'physical vertical movement retained');
    near(Math.hypot(moved[0] - 10, moved[2] - 20), Math.hypot(.1, .3), 'physical lean retained');
    const turned = h.frame().getViewerPose(xr._test.getRefSpace()).transform.matrix;
    assert.ok(Math.abs(turned[8] - seated[8]) > .1, 'physical head turn remains visible');
    await xr.end();
  }
});

test('XR identity gaze remains car-forward across repeated recenter; unavailable pose waits for calibration', async () => {
  const h = xrHarness(), { XrSession: xr, XrRig, M4 } = h.ctx;
  xr.setAnchor([0, .82, 0], [0, 0, 1]);
  h.tracking(false); await xr.start(); h.fire();
  assert.equal(xr.eyeFrames(null, h.frame()), null);
  h.tracking(true); h.fire();
  for (let i = 0; i < 3; i++) {
    assert.equal(xr._test.recenter(h.frame()), true);
    const eye = xr.eyeFrames(null, h.frame())[0];
    const world = XrRig.invertRigidTo(M4.ident(), eye.view);
    near(-world[10], 1, 'world gaze +Z'); near(eye.eye[1], .82, 'seat height');
  }
  assert.equal(xr._test.getFrame(), null, 'do not expose expired XRFrame after callback');
  await xr.end();
});

test('XR transition cancels queued window tick and rejects stale callbacks across exit and re-entry', async () => {
  const h = xrHarness(), { XrSession: xr, XrBoot: boot } = h.ctx;
  boot.afterTick(h.tick); const staleWindow = h.windowHistory[0];
  await xr.start(); const first = h.sessions[0];
  assert.equal(h.windowCancelled.length, 1);
  staleWindow(0); assert.equal(h.stats().windowTicks, 0);
  assert.equal(boot.diag().windowPending, false);
  h.fire(); assert.equal(h.stats().xrTicks, 1);
  const staleXr = first.history.at(-1);
  await xr.end();
  assert.equal(first.frames.size, 0); assert.equal(first.cancelled.length, 1);
  assert.equal(h.windowQueue.size, 1); assert.equal(h.stats().cam, 0);
  staleWindow(1); staleXr(1, h.frame());
  assert.equal(h.stats().windowTicks, 0); assert.equal(h.stats().xrTicks, 1);
  assert.equal(boot.diag().windowPending, true, 'stale callback cannot clear newer request');
  await xr.start();
  staleXr(2, h.frame()); assert.equal(h.stats().xrTicks, 1);
  assert.equal(h.sessions[1].frames.size, 1, 'old session cannot chain onto new session');
  await xr.end();
  const [id, fn] = h.windowQueue.entries().next().value; h.windowQueue.delete(id); fn(3);
  assert.equal(h.stats().windowTicks, 1); assert.equal(h.windowQueue.size, 1);
});

test('XR end during frame processing neither reschedules XR nor duplicates the window clock', async () => {
  const h = xrHarness({ onFrame: (ctx) => { void ctx.XrSession.end(); } });
  await h.ctx.XrSession.start(); h.fire();
  assert.equal(h.sessions[0].frames.size, 0);
  assert.equal(h.ctx.XrSession.isPresenting(), false);
  assert.equal(h.windowQueue.size, 1);
  assert.equal(h.ctx.XrBoot.loopByXr(), false);
});

test('XR start is deduped and cancellation while requestSession is pending closes the late session', async () => {
  const pending = deferred(); let create;
  const h = xrHarness({ request: (factory) => { create = factory; return pending.promise; } });
  await h.ctx.XrSession.probe();
  const a = h.ctx.XrSession.start(), b = h.ctx.XrSession.start();
  assert.equal(a, b); assert.equal(h.stats().requestCount, 1);
  await h.ctx.XrSession.end(); pending.resolve(create());
  assert.equal(await a, null);
  assert.equal(h.stats().attachments, 0); assert.equal(h.ctx.XrSession.getSession(), null);
  assert.equal(h.sessions[0].frames.size, 0);
});

test('XR ended during pending reference or renderer attachment cannot resume presentation', async () => {
  for (const phase of ['reference', 'attach']) {
    const pending = deferred(), entered = deferred();
    const h = xrHarness(phase === 'reference'
      ? { reference: (_type, base) => { entered.resolve(base); return pending.promise; } }
      : { attach: () => { entered.resolve(); return pending.promise; } });
    const started = h.ctx.XrSession.start();
    const base = await entered.promise;
    await h.sessions[0].end(); // browser-initiated end, not the app end method
    pending.resolve(base);
    assert.equal(await started, null);
    assert.equal(h.ctx.XrBoot.loopByXr(), false);
    assert.equal(h.ctx.XrSession._test.getRefSpace(), null);
    assert.equal(h.sessions[0].frames.size, 0);
    assert.equal(h.stats().cam, 0);
    assert.equal(h.windowQueue.size, 1);
    if (phase === 'attach') assert.equal(h.stats().detachments, 2, 'late attachment also cleaned up');
  }
});

for (const phase of ['reference', 'attach']) for (const outcome of ['resolve', 'reject']) for (const presenting of [false, true]) {
  test(`XR immediate retry survives stale ${phase} ${outcome} while replacement ${presenting ? 'presents' : 'starts'}`, async () => {
    const pending = deferred(), entered = deferred(), replacementAttach = deferred();
    let references = 0, attachments = 0;
    const h = xrHarness({
      reference: (_type, base) => {
        if (phase === 'reference' && references++ === 0) { entered.resolve(base); return pending.promise; }
        return Promise.resolve(base);
      },
      attach: () => {
        if (phase === 'attach' && attachments++ === 0) { entered.resolve(); return pending.promise; }
        return replacementAttach.promise;
      },
    });
    const xr = h.ctx.XrSession, old = xr.start();
    const base = await entered.promise;
    await xr.end();
    const replacement = xr.start();
    assert.notEqual(replacement, old, 'retry owns a new startup immediately');
    await new Promise((r) => setImmediate(r));
    assert.equal(h.stats().requestCount, 2, 'retry requested a new immersive session before old work settled');
    const newer = h.sessions[1], detachments = h.stats().detachments;
    if (presenting) { replacementAttach.resolve(); assert.equal(await replacement, newer); }
    if (outcome === 'reject') pending.reject(new Error('old startup failed'));
    else pending.resolve(base);
    assert.equal(await old, null);
    if (!presenting) assert.equal(xr.start(), replacement, 'old finally must not clear the replacement startup promise');
    assert.equal(xr.getSession(), newer, 'late completion/error cannot end the newer session');
    const wantDetach = phase === 'attach' && outcome === 'resolve' ? detachments + 1 : detachments;
    assert.equal(h.stats().detachments, wantDetach,
      phase === 'attach' && outcome === 'resolve'
        ? 'stale attach resolve undoes its renderer binding'
        : 'late cleanup cannot detach the newer renderer session');
    assert.equal(xr.lastError(), null, 'stale error is not reported against a fresh attempt');
    replacementAttach.resolve();
    assert.equal(await replacement, newer);
    assert.equal(xr.isPresenting(), true);
    assert.equal(newer.frames.size, 1);
    h.fire(newer);
    assert.equal(xr.frameCount(), 1, 'new XR frame clock still advances');
    await xr.end();
  });
}

for (const phase of ['compatible', 'renderState']) {
  test(`TLX late XR ${phase} completion cannot overwrite or detach a replacement renderer session`, async () => {
    const pending = deferred(), entered = deferred();
    let calls = 0;
    // Execute the shipped ownership code (tlx-xr.js, carved from tlx.js in #7875 PR B3) through tlx.js's own
    // forwards, with only native GL/XR operations replaced by controlled promises.
    const tlx = read('js/render/three/tlx.js');
    const from = tlx.indexOf('        // --- WebXR (Phase 0): tlx-xr.js'), to = tlx.indexOf('        begin(frame) {', from);
    const ctx = vm.createContext({
      XRWebGLLayer: class { constructor(session) { this.session = session; this.framebuffer = {}; } },
    });
    seedLog(ctx);
    vm.runInContext(read('js/render/three/tlx-xr.js') + '\nglobalThis.TLXXr = TLXXr;', ctx);
    const ownGL = { makeXRCompatible() {
      if (phase === 'compatible' && calls++ === 0) { entered.resolve(); return pending.promise; }
      return Promise.resolve();
    } };
    ctx._xrActive = false;
    ctx._xr = ctx.TLXXr.create({ renderer: {}, isWebGPU: () => false, canvas: {}, camera: null, gl: () => ownGL, remapClipDepth() {},
      setActive: (on) => { ctx._xrActive = on; } });
    const gfx = vm.runInContext(`({ ${tlx.slice(from, to)} })`, ctx);
    const first = { updateRenderState() {
      if (phase === 'renderState') { entered.resolve(); return pending.promise; }
      return Promise.resolve();
    } };
    const old = gfx.attachXrSession(first);
    await entered.promise;
    gfx.detachXrSession();
    const newer = { updateRenderState: async () => {} };
    const layer = await gfx.attachXrSession(newer);
    assert.equal(gfx._xrSession, newer);
    pending.resolve();
    assert.equal(await old, null, 'canceled renderer attach reports no adoption');
    assert.equal(gfx._xrSession, newer, 'late attach cannot install the old native session');
    assert.equal(gfx._xrLayer, layer, 'new session retains its own base layer');
    assert.equal(ctx._xrActive, true);
    gfx.detachXrSession();
    assert.equal(gfx._xrSession, null);
    assert.equal(ctx._xrActive, false);
  });
}

test('XR reference, attachment and frame-request failures release ownership and keep one window loop', async () => {
  for (const options of [
    { reference: () => Promise.reject(new Error('no reference')) },
    { attach: () => Promise.reject(new Error('no layer')) },
    { rafFails: true },
  ]) {
    const h = xrHarness(options);
    h.ctx.XrBoot.afterTick(h.tick);
    assert.equal(await h.ctx.XrSession.start(), null);
    assert.equal(h.ctx.XrSession.isPresenting(), false);
    assert.equal(h.ctx.XrSession.getSession(), null);
    assert.equal(h.ctx.XrSession._test.getRefSpace(), null);
    assert.equal(h.ctx.XrBoot.loopByXr(), false);
    assert.equal(h.windowQueue.size, 1);
    assert.equal(h.stats().detachments, 1);
    assert.equal(h.stats().cam, 0);
    assert.ok(h.ctx.XrSession.lastError());
  }
});


test('XR input accepts native indexed XRInputSourceArray without Array methods', async () => {
  const h = xrHarness();
  const right = { handedness: 'right', gamepad: { buttons: [{ value: .8 }], axes: [0, 0, .6, 0] } };
  const left = { handedness: 'left', gamepad: { buttons: [{ value: .3 }], axes: [0, 0, -.4, 0] } };
  const sources = { 0: right, length: 1, *[Symbol.iterator]() { for (let i = 0; i < this.length; i++) yield this[i]; } };
  let mapped = h.ctx.XrInput.mapFrame(sources, {});
  near(mapped.sample.thr, .8); assert.ok(mapped.sample.roll > 0);
  sources[1] = left; sources.length = 2;
  mapped = h.ctx.XrInput.mapFrame(sources, {});
  near(mapped.sample.brk, .3); assert.ok(mapped.sample.roll < 0, 'left stick preferred');
  let samples = 0;
  h.ctx.Input = { remoteSample() { samples++; }, remoteEvent() {} };
  await h.ctx.XrSession.start(); h.sessions[0].inputSources = sources; h.fire();
  assert.equal(samples, 1); assert.equal(h.stats().xrTicks, 1);
  assert.equal(h.sessions[0].frames.size, 1);
  await h.ctx.XrSession.end();
});

test('XR input injection failure releases controls and keeps rendering on one XR clock', async () => {
  const h = xrHarness(); let lost = 0;
  h.ctx.Input = { remoteSample() { throw new Error('input consumer failed'); }, remoteLost() { lost++; } };
  await h.ctx.XrSession.start();
  h.fire(); h.fire();
  assert.equal(lost, 2); assert.equal(h.stats().xrTicks, 2);
  assert.equal(h.sessions[0].frames.size, 1);
  assert.equal(h.ctx.XrSession._test.getFrame(), null);
  assert.equal(h.ctx.XrBoot.loopByXr(), true);
  await h.ctx.XrSession.end();
});


test('XR recenter queues outside a frame, survives tracking loss, and applies on the next valid frame', async () => {
  const h = xrHarness(), xr = h.ctx.XrSession;
  assert.equal(xr._test.recenter(), false);
  await xr.start(); h.fire();
  h.physical(h.pose(.4, 1.85, -.3, .7));
  assert.equal(xr._test.getFrame(), null);
  const before = xr._test.getRefSpace();
  assert.equal(xr._test.recenter(), true);
  assert.equal(xr._test.getRefSpace(), before, 'request cannot consume an expired frame');
  h.tracking(false); h.fire();
  assert.equal(xr._test.getRefSpace(), before, 'pending until tracking resumes');
  h.tracking(true); h.fire();
  const centered = h.frame().getViewerPose(xr._test.getRefSpace()).transform.matrix;
  near(centered[12], 0); near(centered[13], 0); near(centered[14], 0);
  near(centered[8], 0); near(centered[10], 1);
  h.physical(h.pose(.4, 1.95, -.3, .7)); h.fire();
  near(h.frame().getViewerPose(xr._test.getRefSpace()).transform.matrix[13], .1, 'request consumed once');
  assert.equal(xr._test.recenter(), true);
  await xr.end();
  h.physical(h.pose(0, 1.65, 0)); await xr.start(); h.fire();
  h.physical(h.pose(0, 1.85, 0)); h.fire();
  near(h.frame().getViewerPose(xr._test.getRefSpace()).transform.matrix[13], .2, 'pending request cleared at end');
  await xr.end();
});

test('in-frame recenter with a null pose stays pending and applies on the next valid frame', async () => {
  const h = xrHarness(), xr = h.ctx.XrSession;
  h.physical(h.pose(.5, 1.7, -.2));
  await xr.start(); h.fire();
  const before = xr._test.getRefSpace();
  h.tracking(false);
  assert.equal(xr._test.recenter(h.frame()), true, 'null pose queues rather than swallowing the edge');
  assert.equal(xr._test.getRefSpace(), before);
  h.tracking(true); h.fire();
  const after = h.frame().getViewerPose(xr._test.getRefSpace()).transform.matrix;
  near(after[12], 0); near(after[13], 0); near(after[14], 0);
  await xr.end();
});

function storages(ss) {
  return {
    sessionStorage: makeStorage(ss),
    localStorage: { getItem: (k) => (k === 'apex26.xrBackend' ? 'webgpu' : null), setItem() {}, removeItem() {} },
  };
}

test('VR RENDERER WEBGPU never requests the webgpu feature, and the session runs on the WebGL path', async () => {
  const ss = new Map(), inits = [];
  const h = xrHarness({ request: (make) => Promise.resolve(Object.assign(make(), { enabledFeatures: ['local-floor', 'webgpu'] })) });
  Object.assign(h.ctx, storages(ss));
  h.ctx.XRGPUBinding = function XRGPUBinding() {};
  const req = h.ctx.navigator.xr.requestSession.bind(h.ctx.navigator.xr);
  h.ctx.navigator.xr.requestSession = (mode, init) => { inits.push(init); return req(mode, init); };
  assert.ok(await h.ctx.XrSession.start(), 'enters even where the runtime would grant webgpu');
  assert.equal(inits.length, 1);
  assert.equal(inits[0].optionalFeatures.includes('webgpu'), false);
  assert.equal(h.ctx.XrSession.backend(), 'webgl2', 'the XRWebGLLayer attach is the only one');
  await h.ctx.XrSession.end();
});

test('an attach failure under the WEBGPU preference latches webgl2 for the next tap', async () => {
  const ss = new Map(), notes = [];
  const h = xrHarness({ attach: () => Promise.reject(new Error('layer refused')) });
  Object.assign(h.ctx, storages(ss));
  h.ctx.ApexXR = { noteFallback(from, to, reason) { notes.push({ from, to, reason }); ss.set('apex26.xrFallback', to); return {}; } };
  const errors = [];
  h.ctx.XrSession.on((ev, d) => { if (ev === 'error') errors.push(d.phase); });
  assert.equal(await h.ctx.XrSession.start(), null);
  assert.deepEqual(errors, ['attachSession']);
  assert.equal(ss.get('apex26.xrFallback'), 'webgl2');
  assert.deepEqual(notes.map((n) => n.reason), ['attachSession failed']);
  assert.equal(h.ctx.XrSession.isPresenting(), false);
});

test('an attach failure with the default WEBGL2 preference latches nothing', async () => {
  const ss = new Map();
  const h = xrHarness({ attach: () => Promise.reject(new Error('layer refused')) });
  Object.assign(h.ctx, storages(ss));
  h.ctx.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  assert.equal(await h.ctx.XrSession.start(), null);
  assert.equal(ss.has('apex26.xrFallback'), false);
});

test('isVisible resets at session end: a session that ended hidden does not report the page hidden', async () => {
  let vis = null;
  const h = xrHarness({ request: (make) => {
    const sess = make(), add = sess.addEventListener;
    sess.addEventListener = (name, fn) => { if (name === 'visibilitychange') vis = fn; add.call(sess, name, fn); };
    return Promise.resolve(sess);
  } });
  const xr = h.ctx.XrSession, s = await xr.start();
  assert.ok(s && vis);
  s.visibilityState = 'hidden'; vis();
  assert.equal(xr.isVisible(), false);
  await xr.end();
  assert.equal(xr.isVisible(), true, 'no session: nothing hides the page');
});

test('pinned IWER offset adapter restores standard rigid-transform viewer and stereo poses', () => {
  const ctx = bootXr();
  Object.assign(ctx, { EventTarget, Event, DOMException,
    DOMPointReadOnly: class { constructor(x = 0, y = 0, z = 0, w = 1) { Object.assign(this, { x, y, z, w }); } },
  });
  vm.runInContext(read('tests/vendor/iwer-2.5.0.min.js'), ctx);
  const iwer = ctx.IWER;
  const base = new iwer.XRReferenceSpace('local-floor');
  const center = new iwer.XRRigidTransform({ x: .4, y: 1.65, z: -.3 });
  const viewer = new iwer.XRSpace(base, center.matrix);
  const views = Object.fromEntries([['left', -.032], ['right', .032]].map(([eye, x]) =>
    [eye, new iwer.XRSpace(viewer, new iwer.XRRigidTransform({ x, y: 0, z: 0 }).matrix)]));
  const session = { [iwer.P_SESSION]: { device: { viewerSpace: viewer, viewSpaces: views },
    mode: 'immersive-vr', frameTrackedAnchors: new Set(), getProjectionMatrix: () => ctx.M4.ident() } };
  const frame = new iwer.XRFrame(session, 1, true, true, 16);
  // Pin the vendor defect explicitly so an upgrade removes/revisits the adapter.
  const broken = base.getOffsetReferenceSpace(center);
  assert.ok(Array.from(broken[iwer.P_SPACE].offsetMatrix).every(Number.isNaN));
  // The fixture uses actual IWER space/transform/frame classes. Only device
  // installation is stubbed here because this Node test has no browser/GL.
  iwer.XRDevice = class { version = '2.5.0'; installRuntime() {} };
  vm.runInContext(`(${installIwerFixture.toString()})(true)`, ctx);
  vm.runInContext(`(${installIwerFixture.toString()})(true)`, ctx); // idempotent install
  const shifted = base.getOffsetReferenceSpace(center);
  assert.ok(Array.from(shifted[iwer.P_SPACE].offsetMatrix).every(Number.isFinite));
  const pose = frame.getViewerPose(shifted);
  for (const i of [12, 13, 14]) near(pose.transform.matrix[i], 0, 'viewer centered');
  const eyes = pose.views;
  for (const i of [12, 13, 14]) near((eyes[0].transform.matrix[i] + eyes[1].transform.matrix[i]) / 2, 0, 'stereo midpoint centered');
  near(eyes[1].transform.matrix[12] - eyes[0].transform.matrix[12], .064, 'IPD preserved');
  const further = shifted.getOffsetReferenceSpace(new iwer.XRRigidTransform({ x: 0, y: .2, z: 0 }));
  near(frame.getViewerPose(further).transform.position.y, -.2, 'nested offsets retain standard sign');
});

test("mountUi on a flat session does not fetch LAZY_XR", () => {
  const ctx = vm.createContext({
    console, Math,
    navigator: {},
    document: { body: {}, readyState: "complete", addEventListener() {}, createElement() { return {}; } },
    localStorage: { getItem() { return null; } },
    window: {},
    ApexRoster: { LAZY_XR: ["js/xr/xr-session.js"], LAZY_XR_EDGES: [] },
    ScriptLoader: { create() { return { load() { ctx.fetched += 1; return Promise.resolve(true); } }; } },
  });
  seedLog(ctx);
  ctx.window = ctx;
  ctx.fetched = 0;
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  ctx.XrBoot.mountUi();
  assert.equal(ctx.fetched, 0);
  assert.equal(typeof ctx.window.__apexXr.ensure, "function");
  ctx.XrBoot.bind({ gfx: {}, tickBody() {}, windowTick() {}, getCamMode() { return 0; }, setCamMode() {} });
  assert.equal(ctx.XrBoot.isBound(), false);
});

// bug-hunt 2.6: a retry re-injected the XR files that had already evaluated; the
// ones declaring script-level consts throw "Identifier has already been declared".
// ensureXr passes a `loaded` Set (the ensureDataHub idiom) so only the missing file goes out.
test("XrBoot.ensureXr: a retry after a failed load injects only the files not yet loaded", async () => {
  const ctx = vm.createContext({ console, Math, performance: { now: () => 0 } });
  seedLog(ctx);
  const injected = [];
  let failOnce = true;
  ctx.ApexRoster = { LAZY_XR: ["xr1", "xr2"], LAZY_XR_EDGES: [] };
  // The real loader's contract for `opts.loaded`: skip what is in it, add what lands.
  ctx.ScriptLoader = { create: () => ({ load: async (files, _edges, opts) => {
    let ok = true;
    for (const f of files) {
      if (opts && opts.loaded && opts.loaded.has(f)) continue;
      injected.push(f);
      if (f === "xr2" && failOnce) { failOnce = false; ok = false; continue; }
      if (opts && opts.loaded) opts.loaded.add(f);
    }
    return ok;
  } }) };
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  assert.equal(await ctx.XrBoot.ensureXr(), false);
  assert.deepEqual(injected, ["xr1", "xr2"]);
  assert.equal(await ctx.XrBoot.ensureXr(), true);
  assert.deepEqual(injected, ["xr1", "xr2", "xr2"], "the retry injects only the missing file");
});

// 14-XR: wantXrBundle was `!!navigator.xr`, which is true on every Chrome / Edge
// desktop with no headset, so each of them fetched the ~42 KB LAZY_XR bundle (and
// mounted an ENTER VR button that could only fail). It now asks isSessionSupported
// ("immersive-vr") first and only a definite "no" skips the fetch.
async function mountWith({ xr, ls = {} }) {
  const loads = [];
  const store = new Map(Object.entries(ls));
  const ctx = vm.createContext({
    console,
    Log: { warn() {}, info() {} },
    window: {},
    document: { body: {} },
    localStorage: makeStorage(store),
    navigator: xr === undefined ? {} : { xr },
    ApexRoster: { LAZY_XR: ["js/xr/xr-plan.js"], LAZY_XR_EDGES: [] },
    ScriptLoader: { create: () => ({ load: async (files) => { loads.push(files.slice()); return true; }, }) },
    setTimeout: (fn) => setImmediate(fn),   // the probe's cap fires on the next turn
    clearTimeout() {},
  });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  ctx.XrBoot.mountUi();
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  return loads;
}

test("fresh lazy XR boot publishes capability to settings and the next boot", async () => {
  const values = new Map();
  const ctx = bootXr();
  const element = () => ({ hidden: false, disabled: false, setAttribute() {}, addEventListener() {}, appendChild() {} });
  ctx.localStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
  ctx.navigator = { xr: { isSessionSupported: async () => true } };
  ctx.document = { readyState: "loading", body: element(), addEventListener() {}, createElement: element };
  ctx.setTimeout = setTimeout; ctx.clearTimeout = clearTimeout;
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx,
    { filename: absSrc("js/xr/xr-boot.js") });
  ctx.ApexRoster = { LAZY_XR: ["plan", "opts", "apex", "session", "ui"], LAZY_XR_EDGES: [] };
  ctx.ScriptLoader = { create: () => ({ load: async () => {
    loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
    for (const name of ["xr-plan", "xr-opts", "apex-xr", "xr-session", "xr-ui"])
      vm.runInContext(read(`js/xr/${name}.js`).replace(/^const\b/gm, "var"), ctx,
        { filename: absSrc(`js/xr/${name}.js`) });
    return true;
  } }) };
  ctx.XrBoot.mountUi();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  assert.equal(ctx.XrSession.isSupported(), true);
  assert.equal(ctx.XrUi._test.ensureButton().hidden, false);
  assert.equal(ctx.XROpts._test.capsVr(), true, "VR settings see the fresh headset capability");
  assert.equal(values.get("apex26.xrCaps"), "1", "next boot receives the positive capability");
});

test("XrBoot.mountUi: a desktop browser with navigator.xr but no headset never fetches the XR bundle", async () => {
  assert.deepEqual(await mountWith({ xr: { isSessionSupported: async (m) => { assert.equal(m, "immersive-vr"); return false; } } }), []);
});

test("XrBoot.mountUi: a headset (isSessionSupported true) fetches it", async () => {
  assert.equal((await mountWith({ xr: { isSessionSupported: async () => true } })).length, 1);
});

test("XrBoot.mountUi: a probe that throws, rejects or hangs keeps the old answer (fetch)", async () => {
  assert.equal((await mountWith({ xr: { isSessionSupported() { throw new Error("SecurityError"); } } })).length, 1);
  assert.equal((await mountWith({ xr: { isSessionSupported: () => Promise.reject(new Error("x")) } })).length, 1);
  assert.equal((await mountWith({ xr: { isSessionSupported: () => new Promise(() => {}) } })).length, 1, "past the cap");
  assert.equal((await mountWith({ xr: {} })).length, 1, "no isSessionSupported at all");
});

test("XrBoot.mountUi: no navigator.xr fetches nothing; an armed VR mode or a pending enter fetches without probing", async () => {
  assert.deepEqual(await mountWith({ xr: undefined }), []);
  let probed = 0;
  const xr = { isSessionSupported: async () => { probed++; return false; } };
  assert.equal((await mountWith({ xr, ls: { "apex26.xr": "1" } })).length, 1);
  assert.equal((await mountWith({ xr, ls: { "apex26.xrEnterPending": "1" } })).length, 1);
  assert.equal(probed, 0);
});


// #4324 / #5417 (re-land of #4596): any isSessionSupported call marks the page "webxrdevice", which Chrome
// will not restore from the back/forward cache. Boots after the first read the
// stored apex26.xrCaps answer; only SETTINGS (XrBoot.recheck) asks again.
test("XrBoot.mountUi: a stored apex26.xrCaps answer decides the fetch without probing", async () => {
  let probed = 0;
  const xr = { isSessionSupported: async () => { probed++; return true; } };
  assert.deepEqual(await mountWith({ xr, ls: { "apex26.xrCaps": "0" } }), []);
  assert.equal((await mountWith({ xr, ls: { "apex26.xrCaps": "1" } })).length, 1);
  assert.equal(probed, 0, "a stored answer never reaches navigator.xr");
});

function lazyXrBoot(values, xr) {
  const ctx = bootXr();
  const element = () => ({ hidden: false, disabled: false, setAttribute() {}, addEventListener() {}, appendChild() {} });
  ctx.localStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
  ctx.navigator = { xr };
  ctx.document = { readyState: "loading", body: element(), addEventListener() {}, createElement: element };
  ctx.setTimeout = setTimeout; ctx.clearTimeout = clearTimeout;
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  ctx.ApexRoster = { LAZY_XR: ["plan", "opts", "apex", "session", "ui"], LAZY_XR_EDGES: [] };
  ctx.ScriptLoader = { create: () => ({ load: async () => {
    loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
    for (const name of ["xr-plan", "xr-opts", "apex-xr", "xr-session", "xr-ui"])
      vm.runInContext(read(`js/xr/${name}.js`).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(`js/xr/${name}.js`) });
    return true;
  } }) };
  return ctx;
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test("a later boot with a stored positive answer shows ENTER VR with zero isSessionSupported calls", async () => {
  let probed = 0;
  const values = new Map([["apex26.xrCaps", "1"]]);
  const ctx = lazyXrBoot(values, { isSessionSupported: async () => { probed++; return true; } });
  ctx.XrBoot.mountUi();
  await settle();
  assert.equal(ctx.XrSession.isSupported(), true);
  assert.equal(ctx.XrUi._test.ensureButton().hidden, false, "ENTER VR still appears");
  assert.equal(ctx.XROpts._test.capsVr(), true);
  assert.equal(probed, 0, "boot never asks navigator.xr once the answer is stored");
});

test("a stored yes without navigator.xr is dropped to a stored no and the button stays hidden", async () => {
  const values = new Map([["apex26.xrCaps", "1"]]);
  const ctx = lazyXrBoot(values, undefined);
  await ctx.ScriptLoader.create().load();
  const caps = await ctx.ApexXR.detect();
  assert.equal(caps.vr, false);
  assert.equal(values.get("apex26.xrCaps"), "0");
  assert.equal((await ctx.ApexXR.detect()).vr, false, "a second detect does not re-adopt the yes");
  assert.equal(await ctx.XrBoot.recheck(), false);
  assert.equal(ctx.XrSession.isSupported(), false);
  assert.equal(ctx.XrUi._test.ensureButton().hidden, true);
});

test("a stored yes with a navigator.xr object is still adopted with zero asks", async () => {
  let probed = 0;
  const values = new Map([["apex26.xrCaps", "1"]]);
  const ctx = lazyXrBoot(values, { isSessionSupported: async () => { probed++; return true; } });
  await ctx.ScriptLoader.create().load();
  assert.equal((await ctx.ApexXR.detect()).vr, true);
  assert.equal(values.get("apex26.xrCaps"), "1");
  assert.equal(probed, 0);
});

test("XrBoot.recheck (SETTINGS) re-asks the headset and rewrites the stored answer both ways", async () => {
  let answer = true, probed = 0;
  const values = new Map([["apex26.xrCaps", "0"]]);
  const ctx = lazyXrBoot(values, { isSessionSupported: async () => { probed++; return answer; } });
  ctx.XrBoot.mountUi();
  await settle();
  assert.equal(probed, 0);
  assert.equal(typeof ctx.XrSession, "undefined", "a stored no fetches nothing at boot");
  assert.equal(await ctx.XrBoot.recheck(), true, "a headset plugged in since is found from SETTINGS");
  assert.equal(probed, 1);
  assert.equal(values.get("apex26.xrCaps"), "1");
  assert.equal(ctx.XrSession.isSupported(), true);
  assert.equal(ctx.XrUi._test.ensureButton().hidden, false);
  assert.equal(ctx.XROpts._test.capsVr(), true);
  answer = false;
  assert.equal(await ctx.XrBoot.recheck(), false);
  assert.equal(values.get("apex26.xrCaps"), "0");
  assert.equal(ctx.XrSession.isSupported(), false);
  assert.equal(ctx.XrUi._test.ensureButton().hidden, true, "the button hides again");
  assert.equal(ctx.XROpts._test.capsVr(), false);
});

test("a first visit asks navigator.xr exactly once (boot probe, ApexXR, ENTER VR share the stored answer)", async () => {
  let probed = 0;
  const values = new Map();
  const ctx = lazyXrBoot(values, { isSessionSupported: async () => { probed++; return true; } });
  ctx.XrBoot.mountUi();
  await settle();
  assert.equal(probed, 1, "one isSessionSupported per first visit, none after");
  assert.equal(values.get("apex26.xrCaps"), "1");
  assert.equal(ctx.XrSession.isSupported(), true);
  assert.equal(ctx.XrUi._test.ensureButton().hidden, false);
});

test("XrInput prefers only a usable left stick and otherwise accepts the right controller", () => {
  const { XrInput } = bootXr();
  const right = { handedness: "right", targetRayMode: "tracked-pointer", gamepad: { axes: [0, 0, 0.8, 0], buttons: [] } };
  const expected = XrInput.mapFrame([right]).sample.roll;
  assert.ok(expected > 0.7);
  for (const left of [
    { handedness: "left" },
    { handedness: "left", gamepad: { axes: [], buttons: [] } },
    { handedness: "left", gamepad: { axes: [0, 0, NaN], buttons: [] } },
    { handedness: "left", targetRayMode: "gaze", gamepad: { axes: [0, 0, -0.8], buttons: [] } },
  ]) {
    for (const sources of [[left, right], [right, left]]) assert.equal(XrInput.mapFrame(sources).sample.roll, expected);
  }
  const left = { handedness: "left", gamepad: { axes: [0, 0, -0.8], buttons: [] } };
  for (const sources of [[left, right], [right, left]]) assert.ok(XrInput.mapFrame(sources).sample.roll < -0.7);
  left.gamepad.axes[2] = 0;
  assert.equal(XrInput.mapFrame([right, left]).sample.roll, 0, "a centered usable left stick retains preference");
  // Centered right must not be overwritten by a later handedness:"none" (0 is falsy).
  const none = { handedness: "none", gamepad: { axes: [0, 0, 0.9, 0], buttons: [] } };
  const centeredRight = { handedness: "right", gamepad: { axes: [0, 0, 0, 0], buttons: [] } };
  assert.equal(XrInput.mapFrame([centeredRight, none]).sample.roll, 0, "centered right keeps steer over a later none");
});

test("XrRig.worldFromAnchorTo stays orthonormal when fwd is zero or parallel to up", () => {
  const { XrRig } = bootXr();
  const check = (fwd, up) => {
    const m = Array.from({ length: 16 }, () => 0);
    XrRig.worldFromAnchorTo(m, [1, 2, 3], fwd, up);
    const col = (i) => [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]];
    const [r, u, z] = [col(0), col(1), col(2)];
    for (const c of [r, u, z]) {
      assert.ok(c.every(Number.isFinite), "finite column");
      assert.ok(Math.abs(Math.hypot(...c) - 1) < 1e-5, "unit column");
    }
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    assert.ok(Math.abs(dot(r, u)) < 1e-5 && Math.abs(dot(r, z)) < 1e-5 && Math.abs(dot(u, z)) < 1e-5);
  };
  check([0, 1, 0], [0, 1, 0]);
  check([0, 0, 0], [0, 1, 0]);
  check([0, -1, 0], [0, 1, 0]);
});


test('XR overlay menu navigation is granted-only, edge-triggered and releases driving', () => {
  const { XrInput } = bootXr();
  const src = [{ handedness: 'left', gamepad: { axes: [0, 0, 0.8, 0], buttons: Array.from({ length: 6 }, () => ({ value: 1 })) } }];
  const latch = { primary: false, secondary: false };
  let m = XrInput.mapFrame(src, latch, { menuOpen: true, overlay: true });
  assert.deepEqual(Array.from(m.events), ['navSelect', 'navBack', 'navRight']);
  assert.equal(m.recenter, false);
  assert.deepEqual({ ...m.sample }, { roll: 0, thr: 0, brk: 0, held: 0 });
  assert.equal(XrInput.mapFrame(src, latch, { menuOpen: true, overlay: true }).events.length, 0);
  src[0].gamepad.axes[2] = 0;
  XrInput.mapFrame(src, latch, { menuOpen: true, overlay: true });
  src[0].gamepad.axes[2] = -0.8;
  assert.deepEqual(Array.from(XrInput.mapFrame(src, latch, { menuOpen: true, overlay: true }).events), ['navLeft']);
  m = XrInput.mapFrame(src, null, { menuOpen: true, overlay: false });
  assert.deepEqual(Array.from(m.events), ['pause']);
  assert.equal(m.recenter, true);
  assert.equal(m.sample.brk, 0);
});

test('XR eye list is borrowed and shrinks exactly for a mono frame', async () => {
  const h = xrHarness(), xr = h.ctx.XrSession;
  await xr.start(); h.fire();
  const eyes = xr.eyeFrames(null, h.frame());
  const left = eyes[0];
  const stereoFrame = h.frame();
  const mono = { getViewerPose(space) { const p = stereoFrame.getViewerPose(space); p.views.length = 1; return p; } };
  assert.equal(xr.eyeFrames(null, mono), eyes);
  assert.equal(eyes.length, 1);
  assert.equal(eyes[0], left);
  assert.equal(xr.eyeFrames(null, h.frame()), eyes);
  assert.equal(eyes.length, 2);
  h.tracking(false);
  assert.equal(xr.eyeFrames(null, h.frame()), null);
  await xr.end();
  assert.equal(eyes.length, 0);
});

test('XR session asks for DOM overlay only when a document root exists', () => {
  const h = xrHarness();
  assert.equal(h.ctx.XrSession._test.sessionInit(false).domOverlay, undefined);
  h.ctx.document = { body: {} };
  const init = h.ctx.XrSession._test.sessionInit(false);
  assert.equal(init.domOverlay.root, h.ctx.document.body);
  assert.ok(init.optionalFeatures.includes('dom-overlay'));
});


test('nonidentity runtime reset waits for explicit recenter and cleans its base listener', async () => {
  const h = xrHarness(), xr = h.ctx.XrSession;
  const lost = [];
  h.ctx.Input = { remoteLost: () => lost.push(1), remoteSample() {}, remoteEvent() {} };
  await xr.start(); h.fire();
  const base = h.sessions[0].base;
  const reset = h.pose(3, 0.4, -2, 0.8, 0.2, -0.1);
  base.origin = reset;
  const lostBeforeReset = lost.length;
  base.fireReset({ matrix: reset });
  assert.equal(lost.length, lostBeforeReset + 1, "reset releases XR input independently of earlier disconnect frames");
  assert.equal(xr.eyeFrames(null, h.frame()), null);
  h.fire();
  assert.equal(xr.eyeFrames(null, h.frame()), null, 'no automatic compensation or recenter guessed');
  h.tracking(false);
  assert.equal(xr._test.recenter(), true);
  h.fire();
  assert.equal(xr.eyeFrames(null, h.frame()), null);
  h.tracking(true); h.fire();
  assert.equal(xr.eyeFrames(null, h.frame()).length, 2);
  const lostBeforeEnd = lost.length;
  await xr.end();
  assert.equal(lost.length, lostBeforeEnd + 1, 'session end releases its XR source');
  assert.equal(base.events.has('reset'), false);
  base.fireReset();
  assert.equal(lost.length, lostBeforeEnd + 1, 'stale base has no callback');
});

test('a reset recenters by itself only when no input source has an A/X button (#16093)', async () => {
  const h = xrHarness(), xr = h.ctx.XrSession;
  await xr.start(); h.fire();
  const s = h.sessions[0], eyes = () => xr.eyeFrames(null, h.frame());
  const fire = (n) => { for (let i = 0; i < n; i++) h.fire(); };
  const pad = (n) => ({ handedness: 'right', targetRayMode: 'tracked-pointer', gamepad: { axes: [0, 0, 0, 0], buttons: Array.from({ length: n }, () => ({ value: 0 })) } });

  s.base.fireReset();
  fire(59);
  assert.equal(eyes(), null, 'not before the pose has settled');
  h.tracking(false); h.fire(); h.tracking(true);
  fire(59);
  assert.equal(eyes(), null, 'a tracking dropout starts the count over');
  s.visibilityState = 'visible-blurred'; h.fire(); s.visibilityState = 'visible';
  fire(59);
  assert.equal(eyes(), null, 'so does a system menu over the session');
  h.fire();
  assert.equal(eyes().length, 2, 'no controller: 60 tracked frames recenter');

  const touch = pad(6);
  s.inputSources = [touch];
  s.base.fireReset();
  fire(200);
  assert.equal(eyes(), null, 'a Touch controller keeps the explicit recenter');
  touch.gamepad.buttons[4].value = 1; h.fire();
  assert.equal(eyes().length, 2, 'A/X recenters');

  s.inputSources = [pad(1)];
  s.base.fireReset();
  fire(60);
  assert.equal(eyes().length, 2, 'a pinch-only hand has no A/X to press, so it is not stranded');
  await xr.end();
});

test('immersive cockpit blocks keyboard and latched look-back while flat cockpit still turns', () => {
  const ctx = bootXr();
  let immersive = false, held = true, latched = false;
  ctx.XrBoot = { comfort: () => immersive };
  ctx.Input = { lookingBack: () => held };
  ctx.CamFeel = { shouldLookBack: (_, down) => down || latched, modeFov: () => 64, applyFreeLook() {} };
  ctx.Tracks = {
    sample(_, s, out) { out.p[0] = 0; out.p[1] = 0; out.p[2] = s; out.t[0] = 0; out.t[1] = 0; out.t[2] = 1; out.r[0] = 1; out.r[1] = 0; out.r[2] = 0; return out; },
    banking: (_, __, ___, out) => { out.dy = 0; out.roll = 0; return out; },
  };
  vm.runInContext(read('js/track/core/space.js').replace(/^const\b/gm, 'var'), ctx, { filename: absSrc("js/track/core/space.js") });
  vm.runInContext(read('js/camera/vantage-ride.js'), ctx, { filename: absSrc("js/camera/vantage-ride.js") });
  vm.runInContext(read('js/camera/vantage.js').replace(/^const\b/gm, 'var'), ctx, { filename: absSrc("js/camera/vantage.js") });
  const track = { total: 100, n: 4, py: [0, 0, 0, 0], def: {} };
  const direction = () => { const v = ctx.GameCams.vantage(track, 'cockpit', 10, 0, 0, 0, { att: {}, carPos: [0, 10], carHead: 0 }); return v.tgt[2] - v.eye[2]; };
  assert.ok(direction() < 0, 'flat key look-back remains available');
  immersive = true;
  assert.ok(direction() > 0, 'immersive key cannot rotate seated gaze');
  held = false; latched = true;
  assert.ok(direction() > 0, 'pre-existing flat latch cannot rotate immersive gaze');
  immersive = false;
  assert.ok(direction() < 0, 'flat latch is restored after XR');
});

test("XR driving source choice preserves phone ownership and absent sticks do not claim steering", () => {
  const { XrInput } = bootXr();
  let owner = "phone", latest = { thr: .7, steer: .2 }, samples = 0; const events = [];
  const input = {
    remoteSample(s) { samples++; owner = s.source || "remote"; latest = s; },
    remoteLost(source) { if (!source || source === owner) { owner = null; latest = null; } },
    remoteEvent(e) { events.push(e); },
  };
  const pad = { handedness: "right", targetRayMode: "tracked-pointer", gamepad: { axes: [0,0,.5,0], buttons: [{ value: .8 }, {}, {}, {}, {}, { value: 1 }] } };
  XrInput.inject(input, XrInput.mapFrame([pad], {}, { driving: false }));
  assert.equal(owner, "phone"); assert.equal(latest.thr, .7); assert.equal(samples, 0);
  assert.deepEqual(events, ["pause"], "pause stays available with existing controls");
  XrInput.inject(input, XrInput.mapFrame([]));
  assert.equal(owner, "phone", "disconnect cannot clear a newer phone sample");
  XrInput.inject(input, XrInput.mapFrame([pad]));
  assert.equal(owner, "xr"); assert.equal(latest.thr, .8); assert.ok(latest.steer > 0);
  XrInput.inject(input, XrInput.mapFrame([]));
  assert.equal(owner, null, "disconnect releases our previous held pedals");
  const noStick = { handedness: "right", gamepad: { axes: [], buttons: [{ value: .5 }] } };
  XrInput.inject(input, XrInput.mapFrame([noStick]));
  assert.equal(latest.thr, .5);
  assert.equal(latest.steer, null, "no stick: steer is null, which remoteSample reads as no stick (#11790 B1)");
  assert.equal(Object.hasOwn(latest, "roll"), false, "pedals-only never enters tilt either");
});

test("live XR session obeys existing-controls choice and teardown preserves a newer phone sample", async () => {
  const h = xrHarness(); let mode = "existing", owner = "phone", samples = 0;
  h.ctx.XROpts = { xrInput: () => mode };
  h.ctx.Input = {
    remoteSample(s) { owner = s.source; samples++; },
    remoteLost(source) { if (source === owner) owner = null; }, remoteEvent() {},
  };
  await h.ctx.XrSession.start();
  h.sessions[0].inputSources = [{ handedness: "right", gamepad: { axes: [0,0,.5,0], buttons: [{ value: .5 }] } }];
  h.fire();
  assert.equal(owner, "phone"); assert.equal(samples, 0);
  mode = "controllers"; h.fire();
  assert.equal(owner, "xr"); assert.equal(samples, 1);
  owner = "phone";
  await h.ctx.XrSession.end();
  assert.equal(owner, "phone", "session-end releases only its own source");
});

// R3-18: js/xr entries that had no direct case.
test("XrRig.worldFromAnchorTo builds an orthonormal basis: -Z is the car's forward, +Y banks with up, translation is the eye", () => {
  const { XrRig } = bootXr();
  const m = Array.from({ length: 16 }, () => 0);
  // Heading +X, level: right = +Z (world), up = +Y, view -Z = +X.
  XrRig.worldFromAnchorTo(m, [3, 4, 5], [2, 0, 0], [0, 3, 0]);   // unnormalised inputs
  const col = (i) => [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const [r, u, z] = [col(0), col(1), col(2)];
  for (const c of [r, u, z]) assert.ok(Math.abs(Math.hypot(...c) - 1) < 1e-6, "unit column");
  assert.ok(Math.abs(dot(r, u)) < 1e-6 && Math.abs(dot(r, z)) < 1e-6 && Math.abs(dot(u, z)) < 1e-6, "orthogonal");
  assert.deepEqual(z.map((v) => Math.round(v * 1e6) / 1e6 + 0), [-1, 0, 0], "view +Z is behind the driver, so -Z looks along fwd");
  assert.deepEqual(u.map((v) => Math.round(v * 1e6) / 1e6 + 0), [0, 1, 0]);
  assert.deepEqual(r.map((v) => Math.round(v * 1e6) / 1e6 + 0), [0, 0, 1], "driver's right of a +X heading, +Y up, is +Z");
  assert.deepEqual(Array.from(m).slice(12), [3, 4, 5, 1], "translation is the eye");
});

test("XrBoot.present forwards to gfx.presentXR only when the backend can; setFoveation delegates or reports false", () => {
  const ctx = bootXr();
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-boot.js") });
  const calls = [];
  const gfx = { presentXR: (e, po) => calls.push([e, po]), setFoveation: (v) => { calls.push(["fov", v]); return "ok"; },
    attachXrSession: async () => ({}), xrCapable: () => true };
  const eyes = [{ id: 1 }], po = { x: 1 };
  assert.equal(ctx.XrBoot.present(gfx, eyes, po), true);
  assert.deepEqual(calls[0], [eyes, po]);
  assert.equal(ctx.XrBoot.present({}, eyes, po), false, "backend without presentXR");
  assert.equal(ctx.XrBoot.present(gfx, null, po), false, "no eyes, no present");
  assert.equal(calls.length, 1);
  assert.equal(ctx.XrBoot.setFoveation(1), false, "unbound: no gfx to delegate to");
  ctx.XrBoot.bind({ gfx, tickBody() {}, windowTick() {}, getCamMode: () => 0, setCamMode() {} });
  assert.equal(ctx.XrBoot.setFoveation(0.5), "ok");
  assert.deepEqual(calls[1], ["fov", 0.5]);
  const bare = bootXr();
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), bare, { filename: absSrc("js/xr/xr-session.js") });
  vm.runInContext(read("js/xr/xr-boot.js").replace(/^const\b/gm, "var"), bare, { filename: absSrc("js/xr/xr-boot.js") });
  bare.XrBoot.bind({ gfx: { attachXrSession: async () => ({}), xrCapable: () => true }, tickBody() {}, windowTick() {}, getCamMode: () => 0, setCamMode() {} });
  assert.equal(bare.XrBoot.setFoveation(0.5), false, "backend without setFoveation");
});

test("XrUi.flashMessage disables the button for 3.5 s then restores the label; onClick shows the gate message and never starts a session", async () => {
  const timers = [];
  const el = { id: "", textContent: "", disabled: false, hidden: true, setAttribute() {}, addEventListener() {} };
  const ctx = bootXr();
  ctx.document = { createElement: () => el };
  ctx.setTimeout = (fn, ms) => { timers.push([fn, ms]); return timers.length; };
  ctx.clearTimeout = () => {};
  let starts = 0;
  ctx.XrSession = { isPresenting: () => false, isSupported: () => true, probe: async () => true,
    start: async () => { starts++; return {}; }, end: async () => {}, on: () => () => {} };
  ctx.XrBoot = { ensureXrBackend: () => ({ ok: false, message: "VR needs WebGL2 (allow site storage)" }) };
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  vm.runInContext(read("js/xr/xr-ui.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-ui.js") });
  await ctx.XrUi._test.onClick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(el.textContent, "VR needs WebGL2 (allow site storage)");
  assert.equal(el.disabled, true);
  assert.equal(timers.at(-1)[1], 3500);
  assert.equal(starts, 0, "a refused gate must not start XR");
  await ctx.XrUi._test.onClick();   // disabled button swallows the click
  assert.equal(starts, 0);
  timers.at(-1)[0]();
  assert.equal(el.disabled, false, "re-enabled after the flash");
  assert.match(el.textContent, /ENTER VR/i, "label restored");
  ctx.XrBoot = { ensureXrBackend: () => ({ ok: false, reloading: true }) };
  await ctx.XrUi._test.onClick();
  assert.equal(el.textContent, "SWITCHING…");
});

test("XrSession.probe keeps a seeded supported answer until isSessionSupported resolves (#4354)", async () => {
  const ctx = bootXr();
  let answer;
  ctx.XrBoot = {
    probeCaps: () => new Promise((resolve) => { answer = (v) => resolve(!!v); }),
  };
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  assert.equal(ctx.XrSession.seed(true), true);
  const pending = ctx.XrSession.probe();
  assert.equal(ctx.XrSession.isSupported(), true, "a stored yes stays yes while the probe is in flight");
  answer(false);
  assert.equal(await pending, false);
  assert.equal(ctx.XrSession.isSupported(), false, "the resolved answer wins");
});

test("#7346 row 13: pollInput memoizes xrInput on GameStore.rawRev (not one read per frame)", async () => {
  const h = xrHarness();
  let xrIn = 0;
  h.ctx.GameStore = { store: { rawRev: 3 } };
  h.ctx.XROpts = { xrInput() { xrIn++; return "controllers"; } };
  h.ctx.Input = { remoteSample() {}, remoteEvent() {}, remoteLost() {} };
  await h.ctx.XrSession.start();
  h.sessions[0].inputSources = [];
  for (let i = 0; i < 120; i++) h.fire();
  assert.equal(xrIn, 1, "stable rawRev: one xrInput read for many frames");
  h.ctx.GameStore.store.rawRev++;
  h.fire();
  assert.equal(xrIn, 2, "rawRev bump re-seeds the memo");
  await h.ctx.XrSession.end();
});

// #7414 (ledger #7346 row 14): mapFrame ran every XR frame (72-120 Hz) and built a fresh result, sample and events
// array each time. It now reuses one scratch, so every field must be rewritten on each call, nothing carried over.
test("XrInput.mapFrame reuses one result per call and rewrites every field (no per-frame garbage, no stale edge)", () => {
  const { XrInput } = bootXr();
  const pad = (b4, sx) => ({ handedness: "right", targetRayMode: "tracked-pointer",
    gamepad: { axes: [0, 0, sx, 0], buttons: [{ value: .9 }, {}, {}, {}, { value: b4 }, {}] } });
  const latch = {};
  const a = XrInput.mapFrame([pad(1, .8)], latch, { menuOpen: true, overlay: true });
  assert.deepEqual(Array.from(a.events), ["navSelect", "navRight"]);
  assert.equal(a.driving, true);
  const b = XrInput.mapFrame([], latch, { driving: false });
  assert.equal(b, a, "the same scratch object");
  assert.equal(b.sample, a.sample); assert.equal(b.events, a.events);
  assert.equal(b.events.length, 0, "last frame's edges are gone");
  assert.equal(b.driving, false); assert.equal(b.sample.roll, null); assert.equal(b.sample.thr, 0);
  assert.equal(b.latch, latch, "the caller's latch is still the one handed back");
  b.driving = false;   // xr-session.js pollInput writes this field; the next call must rewrite it
  assert.equal(XrInput.mapFrame([pad(0, 0)], {}).driving, true);
});

test("a probe that finishes after unmount does not attach a button (#16222)", async () => {
  let resolveProbe;
  const kids = [];
  const body = {
    appendChild(n) { n.parentNode = this; kids.push(n); return n; },
    removeChild(n) {
      const i = kids.indexOf(n);
      if (i >= 0) kids.splice(i, 1);
      n.parentNode = null;
      return n;
    },
  };
  let created = 0;
  const document = {
    body,
    createElement(tag) {
      created++;
      return {
        id: "", type: "", hidden: true, textContent: "", parentNode: null,
        setAttribute() {}, addEventListener() {},
        tag,
      };
    },
  };
  const ctx = bootXr();
  ctx.document = document;
  ctx.setTimeout = () => 1; ctx.clearTimeout = () => {};
  ctx.XrSession = {
    isProbed: () => false,
    isPresenting: () => false,
    isSupported: () => true,
    probe: () => new Promise((r) => { resolveProbe = r; }),
    start: async () => null,
    end: async () => {},
    on: () => () => {},
  };
  loadDom(ctx);
  vm.runInContext(read("js/xr/xr-ui.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-ui.js") });
  ctx.XrUi.mount(body);
  assert.equal(kids.length, 2, "mount appends the button and status");
  ctx.XrUi._test.unmount();
  assert.equal(kids.length, 0, "unmount removes both nodes");
  const afterUnmount = created;
  resolveProbe(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(kids.length, 0, "a late probe must not reattach");
  assert.equal(created, afterUnmount, "a late probe must not create a detached button");
});

test("session end passes the live session into detachSession (#16222)", async () => {
  const detached = [];
  const h = xrHarness();
  h.ctx.XrSession.bind({
    attachSession: async () => {},
    detachSession: (s) => { detached.push(s); },
    onStart() {},
    onEnd() {},
  });
  const session = await h.ctx.XrSession.start();
  assert.ok(session);
  await h.ctx.XrSession.end();
  assert.equal(detached.length, 1);
  assert.equal(detached[0], session, "onSessionEnd must pass the session so TLXXr.detach can match it");
});

test('#8328 row 4: a session stuck before its first frame reads EXIT VR and the button leaves it', async () => {
  const pending = deferred(), entered = deferred();
  const h = xrHarness({ attach: () => { entered.resolve(); return pending.promise; } });
  const attrs = Object.create(null);
  let click = null;
  const btn = { hidden: true, disabled: false, textContent: '', setAttribute(k, v) { attrs[k] = v; },
    addEventListener(name, fn) { if (name === 'click') click = fn; } };
  h.ctx.document = { body: { appendChild: (n) => n },
    createElement: (tag) => (tag === 'button' ? btn : { setAttribute(k, v) { this[k] = v; } }) };
  h.ctx.XrBoot = undefined;   // the backend gate is covered elsewhere; this is the session label
  loadDom(h.ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  vm.runInContext(read('js/xr/xr-ui.js').replace(/^const\b/gm, 'var'), h.ctx, { filename: absSrc('js/xr/xr-ui.js') });
  h.ctx.XrSession.seed(true);
  h.ctx.XrUi.mount(h.ctx.document.body);
  assert.equal(btn.textContent, 'ENTER VR');
  const started = h.ctx.XrSession.start();
  await entered.promise;
  assert.equal(h.ctx.XrSession.isPresenting(), false, 'no first frame yet');
  assert.equal(btn.textContent, 'EXIT VR', 'the label follows the granted session');
  assert.equal(attrs['aria-pressed'], 'true');
  await click(null);
  assert.equal(h.ctx.XrSession.getSession(), null, 'the click ended the session instead of re-entering');
  assert.equal(h.stats().requestCount, 1, 'no second requestSession');
  pending.resolve();
  assert.equal(await started, null);
  assert.equal(btn.textContent, 'ENTER VR');
});
