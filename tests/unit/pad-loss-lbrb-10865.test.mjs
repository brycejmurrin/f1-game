// pad-loss-lbrb-10865.test.mjs — A controller lost only by polling expiry reports the same driving-pad loss as an unplug, and a rebound LB or RB held under a menu layer does not drive after the menu closes (#10865).
// The production Input + InputPadMenu modules run in the key-binds VM rig.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, fakePad, menuRig } from "../helpers/key-binds-rig.mjs";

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
