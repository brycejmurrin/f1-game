// pad-loss-lbrb-10865.test.mjs — A controller lost only by polling expiry reports the same driving-pad loss as an unplug, and a rebound LB or RB held under a menu layer does not drive after the menu closes (#10865).
// The production Input + InputPadMenu modules run in the key-binds VM rig.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { boot, fakePad, menuRig, rawPad, read, setBtn } from "../helpers/key-binds-rig.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";

const GRACE_MS = 250;

function clocked(initOpts) {
  const h = boot(initOpts);
  let now = 0;
  h.sb.performance.now = () => now;
  h.advance = (ms) => { now += ms; h.Input.poll(); };
  return h;
}

// G011: getGamepads() going empty never fires gamepaddisconnected. The 250 ms
// grace still ends by clearing the driving pad and reporting the loss.
test("#10865 polling expiry of the driving pad reports the loss and clears it", () => {
  let losses = 0;
  const h = clocked({ onPadLost() { losses++; } });
  const { pad, press, release } = fakePad(h.sb, h.fire);
  pad.index = 0;
  let present = true;
  h.sb.navigator.getGamepads = () => (present ? [pad] : []);
  h.advance(16);
  press(7); h.advance(16);
  assert.equal(h.Input.throttleLevel(), 1, "the pad is the driver");
  present = false;
  h.advance(16);
  assert.equal(losses, 0, "one empty snapshot is still the grace window");
  assert.equal(h.Input.physicalPadAvailable(), true, "the hardware stays available through the grace");
  h.advance(GRACE_MS);
  assert.equal(losses, 1, "past the grace, polling-only loss reports like an unplug");
  assert.equal(h.Input.physicalPadAvailable(), false);
  release(7);
  present = true;
  h.fire("gamepadconnected", { gamepad: pad });
  h.advance(16);
  assert.equal(h.Input.throttleLevel(), 0, "the pad returns idle");
  present = false;
  h.fire("gamepaddisconnected", { gamepad: pad });
  assert.equal(losses, 1, "an idle return is not a second loss");
});

test("#10865 an idle pad expiring by polling does not report a driving loss", () => {
  let losses = 0;
  const h = clocked({ onPadLost() { losses++; } });
  const { pad } = fakePad(h.sb, h.fire);
  pad.index = 0;
  let present = true;
  h.sb.navigator.getGamepads = () => (present ? [pad] : []);
  h.advance(16);
  present = false;
  h.advance(16);
  h.advance(GRACE_MS);
  assert.equal(losses, 0, "a pad that never drove is not an interruption");
  assert.equal(h.Input.physicalPadAvailable(), false, "the grace still retires the hardware");
});

test("#10865 gamepaddisconnected still reports the driving pad at once", () => {
  let losses = 0;
  const h = clocked({ onPadLost() { losses++; } });
  const { pad, press } = fakePad(h.sb, h.fire);
  pad.index = 0;
  h.advance(16);
  press(7); h.advance(16);
  assert.equal(h.Input.throttleLevel(), 1);
  h.sb.navigator.getGamepads = () => [];
  h.fire("gamepaddisconnected", { gamepad: pad });
  assert.equal(losses, 1, "the event path does not wait out the polling grace");
});

// G016: LB/RB navigate under a menu layer. Rebound onto gas/brake, a held
// shoulder must be consumed the way LT/RT already are (#6835).
function shoulder(button, action, level, arrow) {
  const h = menuRig();
  const pad = fakePad(h.sb, h.fire, "Xbox Wireless Controller");
  const bound = h.Input.setPadBinding(action, 1, button);
  assert.equal(bound.ok, true, action);
  h.tick();
  h.dispatched.length = 0;
  pad.press(button); h.tick();
  assert.ok(h.dispatched.some((e) => e.key === arrow), "the shoulder steps the menu");
  assert.equal(h.Input[level](), 0, "the menu owns the held shoulder");
  h.navOpen.on = false;
  h.tick(); h.tick();
  assert.equal(h.Input[level](), 0, "a held rebound shoulder is not drive after the menu closes");
  pad.release(button); h.tick();
  pad.press(button); h.tick();
  assert.equal(h.Input[level](), 1, "a fresh press after release drives");
}

test("#10865 rebound LB held under a menu layer is not gas after close", () => {
  shoulder(4, "throttle", "throttleLevel", "ArrowLeft");
});

test("#10865 rebound RB held under a menu layer is not brake after close", () => {
  shoulder(5, "brake", "brakeLevel", "ArrowRight");
});

// #15254: the real PlatformSession.initInput hands the real Input its onPadLost.
// A friend race must run on with a message; a solo race still pauses.
function raceRig({ net = false, netStarting = false, state = "race" } = {}) {
  const h = boot();
  let now = 0;
  h.sb.performance.now = () => now;
  const pauses = [], says = [];
  const G = {
    state, paused: false, els: {}, store: {},
    $: (id) => h.sb.document.getElementById(id),
    netPlay: { active: () => net },
    announce(text, dur, kind) { says.push({ text, kind }); return true; },
  };
  const deps = {
    canvas: h.sb.document.getElementById("game"),
    setPaused(on, why) { pauses.push([on, why]); G.paused = on; h.anyOpen.on = on; },
    netStarting: () => netStarting,
    showTouchControls() {}, paintSteer() {}, refreshGearsBtn() {},
  };
  const live = () => G.state === "race" || G.state === "count";
  Object.assign(h.sb.UiLayers, { setRaceGetter() {}, inRace: live });
  Object.assign(h.sb, { G, deps, I18n: i18nStub(), RaceCeremony: { get: () => null } });
  h.sb.document.body.classList.contains = () => false;
  h.sb.document.body.toggleAttribute = () => {};
  vm.runInContext(read("js/ui/platform-session.js"), h.sb, { filename: absSrc("js/ui/platform-session.js") });
  vm.runInContext('PlatformSession.create(G, deps).initInput({ steerMode: "buttons", throttleLatchOpt: false })', h.sb);
  const { pad, press } = fakePad(h.sb, h.fire);
  pad.index = 0;
  const step = (ms = 16) => { now += ms; h.Input.poll(); return h.Input.steer(ms / 1000); };
  const drive = () => {
    step();
    press(7); press(6); pad.axes[0] = 1;
    for (let i = 0; i < 30; i++) step();
    assert.equal(h.Input.throttleLevel(), 1, "precondition: the pad holds full throttle");
    assert.equal(h.Input.brakeLevel(), 1, "precondition: the pad holds full brake");
    assert.ok(Math.abs(h.Input.steer(0.016)) > 0.5, "precondition: the pad holds full lock");
  };
  const lose = {
    event() { h.sb.navigator.getGamepads = () => []; h.fire("gamepaddisconnected", { gamepad: pad }); },
    polling() { h.sb.navigator.getGamepads = () => []; step(); step(GRACE_MS); },
  };
  return { ...h, pauses, says, step, drive, lose };
}

for (const how of ["event", "polling"]) {
  for (const opts of [{ net: true }, { netStarting: true, state: "count" }]) {
    test(`#15254 friend race (${opts.net ? "running" : "starting"}), pad lost by ${how}: a message, no pause, no held input`, () => {
      const r = raceRig(opts);
      r.drive();
      r.lose[how]();
      assert.deepEqual(r.pauses, [], "the friend races on, so this car is not paused");
      // No RESUME (there is no pause), and "race": the film cameras drop coach and info cards.
      assert.deepEqual(r.says, [{ text: "CONTROLLER DISCONNECTED — USE TOUCH OR KEYS", kind: "race" }]);
      for (let i = 0; i < 60; i++) r.step();
      assert.equal(r.Input.throttleLevel(), 0, "no stuck throttle");
      assert.equal(r.Input.throttle(), false);
      assert.equal(r.Input.brakeLevel(), 0, "no stuck brake");
      assert.equal(r.Input.braking(), false);
      assert.equal(Math.abs(r.Input.steer(0.016)), 0, "no stuck steering");
      r.key("ArrowUp", true);
      assert.equal(r.Input.throttleLevel(), 1, "the keyboard takes over");
    });
  }
  test(`#15254 solo race, pad lost by ${how}: still pauses and says how to resume`, () => {
    const r = raceRig();
    r.drive();
    r.lose[how]();
    assert.deepEqual(r.pauses, [[true, "pad-lost"]]);
    assert.deepEqual(r.says, [{ text: "CONTROLLER DISCONNECTED — RECONNECT OR PRESS RESUME", kind: "coach" }]);
  });
}

test("#15254 friend race, paired phone lost: a message, no pause, no held input", () => {
  const r = raceRig({ net: true });
  for (let i = 0; i < 30; i++) { r.Input.remoteSample({ source: "phone", steer: 1, thr: 1, brk: 1 }); r.step(); }
  assert.equal(r.Input.throttleLevel(), 1, "precondition: the phone holds full throttle");
  r.Input.remoteLost("phone");
  for (let i = 0; i < 60; i++) r.step();
  assert.deepEqual(r.pauses, []);
  assert.deepEqual(r.says, [{ text: "CONTROLLER DISCONNECTED — USE TOUCH OR KEYS", kind: "race" }]);
  assert.deepEqual([r.Input.throttleLevel(), r.Input.brakeLevel(), Math.abs(r.Input.steer(0.016))], [0, 0, 0]);
});

function twoPads(net) {
  const r = raceRig({ net });
  const driver = r.sb.navigator.getGamepads()[0], spare = rawPad({ index: 1 });
  const pads = [driver, spare];
  r.sb.navigator.getGamepads = () => pads;
  r.fire("gamepadconnected", { gamepad: spare });
  r.drive();
  pads[0] = null;
  r.step();
  assert.deepEqual([r.Input.throttleLevel(), r.Input.brakeLevel(), r.Input.steer()], [0, 0, 0], "release immediately");
  r.step(GRACE_MS - 1);
  assert.deepEqual(r.says, [], "a short gap is tolerated");
  return { r, pads, driver, spare };
}

for (const net of [false, true]) {
  test(`Polling loses the driving pad with an idle spare (${net ? "friend" : "solo"})`, () => {
    const { r, driver } = twoPads(net);
    r.step(1);
    assert.deepEqual(r.pauses, net ? [] : [[true, "pad-lost"]]);
    assert.equal(r.says.length, 1);
    assert.equal(r.Input.physicalPadAvailable(), true);
    assert.deepEqual([r.Input.throttleLevel(), r.Input.brakeLevel(), r.Input.steer()], [0, 0, 0]);
    r.fire("gamepaddisconnected", { gamepad: driver });
    r.step(GRACE_MS);
    assert.equal(r.says.length, 1, "a late disconnect is not another loss");
  });
}

test("Return or spare takeover during the grace cancels the pending loss", () => {
  for (const takeover of [false, true]) {
    const { r, pads, driver, spare } = twoPads(false);
    if (takeover) setBtn(spare, 7, true);
    else pads[0] = driver;
    r.step(1);
    r.step(GRACE_MS);
    assert.equal(r.Input.throttleLevel(), 1);
    assert.deepEqual(r.pauses, []);
    assert.deepEqual(r.says, []);
  }
});
