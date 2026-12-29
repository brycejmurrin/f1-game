// key-binds-ui.test.mjs — the CONTROLS page and HOW TO PLAY slots: capture, unbind, calibrate, reset, disarm.
// Split from key-binds.test.mjs (T3-16); the VM rig is tests/helpers/key-binds-rig.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { read, boot, fakePad, plain, bootUi, slotOf, releaseWheelPedal } from "../helpers/key-binds-rig.mjs";
import { gameSource } from "../helpers/game-source.mjs";

test("a phone hides both tables behind one hint until a key or a pad is seen", () => {
  const { $, press, fire, sb } = bootUi(false);
  assert.equal($("pm-keys-section").hidden, true, "no keyboard seen yet");
  assert.equal($("pm-pad-section").hidden, true, "no pad seen yet");
  assert.equal($("pm-ctl-hint").hidden, false, "the hint says what to press");
  press("KeyW");
  assert.equal($("pm-keys-section").hidden, false, "the first physical key reveals the KEYBOARD table");
  assert.equal($("pm-ctl-hint").hidden, true, "and the hint goes");
  assert.equal($("pm-pad-section").hidden, true, "the pad table still waits for a pad");
  fakePad(sb, fire);
  assert.equal($("pm-pad-section").hidden, false, "gamepadconnected reveals CONTROLLER");
});

// hunt2 ui-menus: desktop create shows KEYBOARD without a keydown; rerender
// must unhook the one-shot reveal listener. Behavioural: `pre` wraps the rig's
// window listener table and records which keydown handlers the module removes.
function bootKeydownLog(desktop) {
  const log = { added: [], removed: [] };
  const ui = bootUi(desktop, {}, null, (sb) => {
    const add = sb.addEventListener, del = sb.removeEventListener;
    sb.addEventListener = (t, f, o) => { if (t === "keydown") log.added.push(f); return add(t, f, o); };
    sb.removeEventListener = (t, f, o) => { if (t === "keydown") log.removed.push(f); return del(t, f, o); };
  });
  return { ui, log };
}
test("desktop create shows KEYBOARD and rerender unhooks the reveal keydown", () => {
  const phone = bootKeydownLog(false);
  assert.equal(phone.ui.$("pm-keys-section").hidden, true, "phone waits for a key");
  assert.deepEqual(phone.log.removed, [], "the phone keeps its reveal listener armed");
  const desk = bootKeydownLog(true);
  assert.equal(desk.ui.$("pm-keys-section").hidden, false, "desktop shows KEYBOARD at create");
  assert.equal(desk.log.removed.length, 1, "rerender drops exactly one keydown listener");
  assert.equal(desk.log.added.filter((f) => f === desk.log.removed[0]).length, 1,
    "the dropped listener is one the module added (the reveal)");
});

test("an armed slot left behind (BACK / CLOSE / RESUME) never captures the next key in the race", () => {
  // Bug hunt 2026-09-22: nothing disarmed a slot when the page hid, so the
  // first key pressed in the race was swallowed and rebound.
  const { Input, kb, press, $ } = bootUi(true);
  const host = $("pm-keys");
  let hiddenPage = false;
  host.closest = (sel) => (sel === "[hidden]" && hiddenPage ? {} : null);
  const chip = (id, slot) => host.kids.flatMap((row) => row.kids || []).flatMap((c) => c.kids || [])
    .find((b) => b.dataset && b.dataset.action === id && b.dataset.slot === String(slot));
  chip("throttle", 0).onclick();                 // armed: waiting for a key
  hiddenPage = true;                              // the player left the page without pressing one
  press("ArrowLeft");
  const map = Object.fromEntries(Input.keyBindings().map((a) => [a.id, a.codes]));
  assert.equal(map.left[0], "ArrowLeft", "steer-left keeps its key");
  assert.equal(map.throttle[0], "ArrowUp", "throttle was not rebound");
  hiddenPage = false;
  chip("throttle", 0).onclick();
  kb.disarmAll();                                 // closeSettings()
  press("KeyQ");
  assert.equal(Object.fromEntries(Input.keyBindings().map((a) => [a.id, a.codes])).throttle[0], "ArrowUp",
    "disarmAll leaves nothing listening");
});

test("disarmAll aborts the wheel wizard so the pad drives again", () => {
  // Bug hunt 2026-09-24: disarmAll cleared key/pad button slots but not
  // beginAxisCapture, so SET UP A WHEEL + leave settings left the pad zeroed.
  const { Input, kb, $, fire, sb } = bootUi(true);
  const { press } = fakePad(sb, fire);
  $("pm-pad-wheel").onclick();
  assert.equal($("pm-pad-wheel").textContent, "CANCEL", "wizard armed");
  press(7, 1);
  Input.poll();
  assert.equal(Input.debugState().pad.throttle, false, "axis capture owns the frame");
  kb.disarmAll();
  assert.equal($("pm-pad-wheel").textContent, "SET UP A WHEEL", "button label restored");
  Input.poll();
  assert.equal(Input.debugState().pad.throttle, true, "disarmAll cleared axis capture");
});


test("Backspace on an armed KEY slot unbinds it, and the chip says so", () => {
  // Bug hunt 2026-09-30: Input.clearKeyBinding had no caller — a slot could be
  // moved but never emptied.
  const disk = {};
  const { Input, press, $ } = bootUi(true, {}, disk);
  slotOf($("pm-keys"), "boost", 0).onclick();
  press("Backspace");
  assert.deepEqual(plain(Input.getKeyMap().boost), [null, null], "BOOST has no key now");
  const chip = slotOf($("pm-keys"), "boost", 0);
  assert.equal(chip.textContent, "—");
  assert.match(chip.attrs["aria-label"], /unset/);
  assert.deepEqual(plain(disk.keys.boost), [null, null], "the cleared map was saved");
  assert.match($("pm-keys-note").textContent, /BOOST key cleared/);
  press("Space");
  assert.equal(Input.consumeBoostToggle(), false, "Space no longer boosts");
  // Delete clears the SECOND slot alone.
  slotOf($("pm-keys"), "left", 1).onclick();
  press("Delete");
  assert.deepEqual(plain(Input.getKeyMap().left), ["ArrowLeft", null]);
  // Nothing is left armed: the next key is not captured.
  press("KeyG");
  assert.deepEqual(plain(Input.getKeyMap().left), ["ArrowLeft", null]);
});

test("Backspace from the keyboard unbinds an armed CONTROLLER slot and disarms the capture", () => {
  const disk = {};
  const { Input, $, press, fire, sb } = bootUi(true, {}, disk);
  const pad = fakePad(sb, fire);
  slotOf($("pm-pad"), "throttle", 1).onclick();
  press("Backspace");
  assert.deepEqual(plain(Input.getPadMap().throttle), [7, null], "A no longer means gas");
  assert.deepEqual(plain(disk.pad.throttle), [7, null]);
  assert.equal(slotOf($("pm-pad"), "throttle", 1).textContent, "—");
  pad.press(0); Input.poll();
  assert.deepEqual(plain(Input.getPadMap().throttle), [7, null], "the capture was disarmed, A was not bound");
  assert.equal(Input.debugState().pad.throttle, false, "and A does not drive");
});

test("a key captured on the CONTROLS page is stored and drives the car after a reload (B·H11 settings audit)", () => {
  const disk = {};
  const a = bootUi(true, {}, disk);
  const host = a.$("pm-keys");
  const chip = (h, id, slot) => h.kids.flatMap((row) => row.kids || []).flatMap((c) => c.kids || [])
    .find((b) => b.dataset && b.dataset.action === id && b.dataset.slot === String(slot));
  chip(host, "throttle", 0).onclick();           // armed
  a.press("KeyQ");                               // captured
  assert.ok(disk.keys, "the capture is stored as apex26.keys");
  const map = (I) => Object.fromEntries(I.keyBindings().map((r) => [r.id, r.codes]));
  assert.equal(map(a.Input).throttle[0], "KeyQ", "applies in this session");
  const b = bootUi(true, {}, { keys: disk.keys });
  assert.equal(map(b.Input).throttle[0], "KeyQ", "a fresh boot loads the binding");
  const ev = { code: "KeyQ", isTrusted: true, repeat: false, preventDefault() {}, stopPropagation() {} };
  b.fire("keydown", ev);                         // held, not tapped
  assert.equal(b.Input.throttle(), true, "and the stored key drives");
  b.fire("keyup", ev);
});

test("CALIBRATE STICK is stored and applied on the next boot; a garbage value is ignored", () => {
  // Bug hunt 2026-09-30: the hint promised the offset applies "from then on",
  // and it was lost on reload.
  const disk = {};
  const a = bootUi(true, {}, disk);
  const pa = fakePad(a.sb, a.fire);
  pa.pad.axes[0] = 0.08;
  a.$("pm-pad-calib").onclick();
  assert.ok(Math.abs(disk.padRest["Xbox Wireless Controller"] - 0.08) < 1e-9, "the offset was stored per pad id: " + JSON.stringify(disk.padRest));
  const b = bootUi(true, {}, { padRest: disk.padRest });
  const pb = fakePad(b.sb, b.fire);
  assert.ok(Math.abs(b.Input.padRest() - 0.08) < 1e-9, "a fresh boot loads it for that pad");
  pb.pad.axes[0] = 0.08; b.Input.poll();
  assert.equal(b.Input.debugState().pad.steer, 0, "a stick resting at 0.08 steers nothing");
  const c = bootUi(true, {}, {});
  const pc = fakePad(c.sb, c.fire);
  pc.pad.axes[0] = 0.08; c.Input.poll();
  assert.ok(c.Input.debugState().pad.steer > 0, "control: uncalibrated, the same rest steers");
  for (const junk of ["x", 0.9, -3, [0.1], { v: 0.1 }, Infinity, true]) {
    assert.equal(bootUi(true, {}, { padRest: junk }).Input.padRest(), 0, "ignored: " + JSON.stringify(junk));
  }
});

test("the wheel wizard drops a stored rest offset when the steering axis moves", () => {
  const disk = { padRest: 0.08 };
  const { Input, $, fire, sb } = bootUi(true, {}, disk);
  const { pad } = fakePad(sb, fire);
  pad.axes = [0.08, 0, 0, 0];
  $("pm-pad-wheel").onclick();
  pad.axes[1] = -0.9; Input.poll();     // steer -> axis 1
  pad.axes[2] = 0.9; Input.poll();      // throttle -> axis 2
  releaseWheelPedal(Input, sb, pad, 2, 0);
  pad.axes[3] = 0.9; Input.poll();      // brake -> axis 3
  releaseWheelPedal(Input, sb, pad, 3, 0);
  assert.equal(disk.padAxes.steer, 1, "the wizard finished");
  assert.equal(Input.padRest(), 0, "the old axis's offset is not carried over");
  assert.equal(disk.padRest, 0, "…and not stored");
});

test("leaving the CONTROLS page aborts the wheel wizard via SettingsNav.onLeave (hunt3 1b-F1)", () => {
  // SettingsNav.onLeave shipped (#1309/#1320) with no subscriber: BACK from
  // CONTROLS left the wizard zeroing the pad and waiting to save padAxes.
  let leave = null;
  const { Input, $, fire, sb } = bootUi(true, {}, {}, (g) => { g.SettingsNav = { onLeave: (fn) => { leave = fn; } }; });
  assert.equal(typeof leave, "function", "key-binds subscribes to the page-leave hook");
  const { press } = fakePad(sb, fire);
  $("pm-pad-wheel").onclick();
  assert.equal($("pm-pad-wheel").textContent, "CANCEL");
  leave("display");
  assert.equal($("pm-pad-wheel").textContent, "CANCEL", "another page hiding is not the CONTROLS page");
  leave("controls");
  assert.equal($("pm-pad-wheel").textContent, "SET UP A WHEEL", "BACK from CONTROLS stops the wizard");
  press(7, 1);
  Input.poll();
  assert.equal(Input.debugState().pad.throttle, true, "the pad drives again");
});

test("without SettingsNav.onLeave KeyBinds.create still boots", () => {
  assert.doesNotThrow(() => bootUi(true, {}, {}, (g) => { g.SettingsNav = {}; }));
  assert.doesNotThrow(() => bootUi(true));
});

test("CONTROLLER RESET clears wheel axes and stick rest, not only the button map", () => {
  // Bug hunt 2026-10-06: RESET called Input.resetPad() alone. SET UP A WHEEL /
  // CALIBRATE STICK kept driving after "Controller reset to the defaults", and
  // with default buttons the RESET chip stayed disabled.
  const disk = {};
  const { Input, $, fire, sb } = bootUi(true, {}, disk);
  const { pad } = fakePad(sb, fire);
  pad.axes = [0, 0, 0, 0];
  $("pm-pad-wheel").onclick();
  pad.axes[1] = -0.9; Input.poll();
  pad.axes[2] = 0.9; Input.poll();
  releaseWheelPedal(Input, sb, pad, 2, 0);
  pad.axes[3] = 0.9; Input.poll();
  releaseWheelPedal(Input, sb, pad, 3, 0);
  assert.equal(Input.padAxesAreDefault(), false, "wizard left a custom axis map");
  assert.equal(Input.padsAreDefault(), true, "buttons stayed at shipped defaults");
  assert.equal($("pm-pad-reset").disabled, false, "RESET is live when only axes differ");

  // Calibrate on the wizard's steer axis (1), not axis 0.
  pad.axes = [0, 0.08, 0, 0];
  $("pm-pad-calib").onclick();
  assert.ok(Math.abs(disk.padRest["Xbox Wireless Controller"] - 0.08) < 1e-9, "rest offset stored: " + JSON.stringify(disk.padRest));
  assert.equal($("pm-pad-reset").disabled, false, "RESET stays live with a rest offset");

  Input.setPadBinding("boost", 0, 11);
  assert.equal(Input.padsAreDefault(), false);
  $("pm-pad-reset").onclick();
  assert.equal(Input.padsAreDefault(), true, "buttons reset");
  assert.equal(Input.padAxesAreDefault(), true, "wheel axes reset");
  assert.equal(Input.padRest(), 0, "stick rest cleared");
  assert.equal(Object.prototype.hasOwnProperty.call(disk, "padAxes"), false, "padAxes removed from store");
  assert.equal(Object.prototype.hasOwnProperty.call(disk, "padRest"), false, "padRest removed from store");
  assert.equal($("pm-pad-reset").disabled, true, "RESET disables once everything is shipped");
  assert.match($("pm-pad-note").textContent, /Controller reset/);
});

function bootSavedController(disk) {
  return bootUi(true, {}, disk, (sb) => {
    sb.GameStore = { store: { get: (key, fallback) => disk[key] ?? fallback, set(key, value) { disk[key] = plain(value); } } };
  });
}

test("CONTROLLER RESET keeps the disconnected wheel's profile and stick centre after reload", () => {
  const wheel = { id: "Wheel", axes: { steer: 3, throttle: 2 }, buttons: { camera: [19, null] } };
  const disk = {
    padProfiles: { v: 1, legacyClaimed: true, devices: [wheel] },
    padRest: { Wheel: 0.2, Pad: 0.1 },
  };
  const r = bootSavedController(disk);
  fakePad(r.sb, r.fire, "Pad");
  r.Input.poll();
  r.Input.setPadBinding("camera", 0, 18);
  r.$("pm-pad-reset").onclick();
  assert.equal(r.Input.getPadMap().camera[0], 8);
  assert.equal(r.Input.padRest(), 0);
  assert.deepEqual(disk.padRest, { Wheel: 0.2 });

  const fresh = bootSavedController(disk);
  const { pad } = fakePad(fresh.sb, fresh.fire, "Wheel");
  pad.mapping = "";
  pad.axes[3] = 0.2;
  fresh.Input.poll();
  assert.equal(fresh.Input.getPadAxisMap().steer, 3);
  assert.equal(fresh.Input.getPadAxisMap().throttle, 2);
  assert.equal(fresh.Input.getPadMap().camera[0], 19);
  assert.equal(fresh.Input.padRest(), 0.2);
});

test("CONTROLLER RESET leaves an unclaimed legacy wheel map and centre available after reload", () => {
  const disk = { padAxes: { steer: 3, throttle: 2 }, pad: { camera: [19, null] }, padRest: 0.2 };
  const r = bootSavedController(disk);
  fakePad(r.sb, r.fire, "Pad");
  r.Input.poll();
  assert.equal(r.Input.padRest(), 0);
  slotOf(r.$("pm-pad"), "camera", 0).onclick();
  r.press("Backspace");
  assert.equal(r.Input.getPadMap().camera[0], null);
  assert.equal(r.$("pm-pad-reset").disabled, false);
  r.$("pm-pad-reset").onclick();
  assert.equal(r.Input.getPadMap().camera[0], 8);
  assert.equal(disk.padProfiles.legacyClaimed, false);
  assert.deepEqual(disk.padAxes, { steer: 3, throttle: 2 });
  assert.deepEqual(disk.pad, { camera: [19, null] });
  assert.equal(disk.padRest, 0.2);

  const fresh = bootSavedController(disk);
  const { pad } = fakePad(fresh.sb, fresh.fire, "Wheel");
  pad.mapping = "";
  pad.axes[3] = 0.2;
  fresh.Input.poll();
  assert.equal(fresh.Input.getPadAxisMap().steer, 3);
  assert.equal(fresh.Input.getPadAxisMap().throttle, 2);
  assert.equal(fresh.Input.getPadMap().camera[0], 19);
  assert.equal(fresh.Input.padRest(), 0.2);
});

test("CLEAR protects the last controller's binding across polling loss and a pre-poll swap", () => {
  const disk = {};
  const r = bootSavedController(disk);
  const { pad } = fakePad(r.sb, r.fire, "Wheel");
  pad.mapping = "";
  r.Input.poll();
  r.Input.setPadBinding("camera", 0, 19);
  const before = plain(disk);
  const arm = () => slotOf(r.$("pm-pad"), "camera", 0).onclick();
  arm();
  // Lose the device without a disconnect event, leaving the chip armed.
  let now = 100;
  r.sb.performance.now = () => now;
  r.sb.navigator.getGamepads = () => [];
  r.Input.poll();
  now += 500;
  r.Input.poll();
  assert.equal(r.Input.physicalPadAvailable(), false);
  r.press("Backspace");
  assert.deepEqual(disk, before, "a missing controller cannot lose its binding");
  assert.equal(r.$("pm-pad-note").textContent, "Controller changed or disconnected. Try again with the controller connected.");
  assert.equal(slotOf(r.$("pm-pad"), "camera", 0).dataset.armed, undefined);

  fakePad(r.sb, r.fire, "Pad");
  arm();
  r.press("Delete");
  assert.deepEqual(disk, before, "the new pad has not yet loaded its own profile");
  r.Input.poll();
  arm();
  r.press("Delete");
  const camera = id => disk.padProfiles.devices.find(row => row.id === id).buttons.camera[0];
  assert.equal(camera("Pad"), null);
  assert.equal(camera("Wheel"), 19);
});

test("CONTROLLER RESET keeps saved profiles when the controller disconnects or swaps before polling", () => {
  const wheel = { id: "Wheel", axes: { steer: 3 }, buttons: { camera: [19, null] } };
  const disk = {
    padAxes: { steer: 3 },
    padProfiles: { v: 1, legacyClaimed: true, devices: [wheel] },
    padRest: { Wheel: 0.2, Pad: 0.1 },
  };
  const r = bootSavedController(disk);
  const reset = r.$("pm-pad-reset");
  const beforeConnection = plain(disk);
  reset.onclick();
  assert.deepEqual(disk, beforeConnection, "no active profile means no writes");

  const { pad } = fakePad(r.sb, r.fire, "Wheel");
  pad.mapping = "";
  r.Input.poll();
  const beforeSwap = plain(disk);
  r.sb.navigator.getGamepads = () => [];
  r.fire("gamepaddisconnected", { gamepad: pad });
  reset.onclick();
  assert.deepEqual(disk, beforeSwap, "the disconnected profile stays intact");
  assert.equal(r.$("pm-pad-note").textContent, "Controller changed or disconnected. Try again with the controller connected.");

  fakePad(r.sb, r.fire, "Pad");
  reset.onclick();
  assert.deepEqual(disk, beforeSwap, "neither controller is reset during the swap");
  r.Input.poll();
  reset.onclick();
  assert.deepEqual(disk.padRest, { Wheel: 0.2 });
  assert.equal(disk.padProfiles.devices.find((profile) => profile.id === "Wheel").buttons.camera[0], 19);
});

test("How to Play input disclosures stay on the article the player opened", () => {
  // Bug hunt 2026-10-06: after helpInputReady, every render forced the active
  // device <details> open and insertBefore'd it to the front.
  const mkDetails = (kind, open) => ({
    open: !!open,
    tagName: "DETAILS",
    getAttribute: (name) => (name === "data-input" ? kind : null),
  });
  const keyboard = mkDetails("keyboard", true);
  const pad = mkDetails("pad", false);
  const touch = mkDetails("touch", false);
  const kids = [keyboard, pad, touch];
  const { kb, $ } = bootUi(true, {}, {});
  const htp = $("htp-inputs");
  htp.dataset = { helpInputReady: "1" };
  htp.querySelectorAll = (sel) => (sel === "details[data-input]" ? kids.slice() : []);
  htp.insertBefore = (node) => {
    const i = kids.indexOf(node);
    if (i >= 0) kids.splice(i, 1);
    kids.unshift(node);
    htp.firstElementChild = kids[0];
    return node;
  };
  htp.firstElementChild = kids[0];
  $("howtoplay").hidden = false;
  kb.render();
  assert.equal(keyboard.open, true, "player-opened Keyboard stays open");
  assert.equal(pad.open, false, "pad was not forced open");
  assert.equal(kids[0], keyboard, "order was not rewritten to the active device");
  assert.equal(touch.open, false);
});

test("a desktop shows both tables and never the hint", () => {
  const { $ } = bootUi(true);
  assert.equal($("pm-keys-section").hidden, false);
  assert.equal($("pm-pad-section").hidden, false);
  assert.equal($("pm-ctl-hint").hidden, true);
});

test("How to Play binding slots are painted from the live key and pad tables", () => {
  const slot = (attr, action) => ({
    textContent: "stale",
    kids: [],
    getAttribute: (name) => name === attr ? action : null,
    append(...children) { this.kids.push(...children); },
  });
  const keySlot = slot("data-help-keys", "aero");
  const padSlot = slot("data-help-pad", "overtake");
  const { $, kb } = bootUi(true, {
    "[data-help-keys]": [keySlot],
    "[data-help-pad]": [padSlot],
  });
  kb.render();
  assert.equal(keySlot.textContent, "", "the stale key hint is replaced");
  assert.equal(keySlot.kids[0].textContent, "Z", "keyboard slot uses the live key label");
  assert.equal(padSlot.kids[0].textContent, "Y", "controller slot uses the live pad label");
  assert.equal($("htp-inputs").dataset.activeInput, "keyboard", "help records the current input kind");
});

test("#1903: a pad re-render (gamepadconnected) disarms capture so A does not rebind", () => {
  const { Input, $, fire, sb } = bootUi(true);
  const { pad, press: padPress } = fakePad(sb, fire);
  // BOOST's second slot is unset — a captured press would bind here; the default
  // throttle second slot is already A (0), so it cannot prove disarm.
  slotOf($("pm-pad"), "boost", 1).onclick();
  assert.equal(slotOf($("pm-pad"), "boost", 1).dataset.armed, "1");
  fire("gamepadconnected", { gamepad: pad });
  assert.equal(slotOf($("pm-pad"), "boost", 1).dataset.armed, undefined, "render dropped the armed chip");
  padPress(0);
  Input.poll();
  assert.deepEqual(plain(Input.getPadMap().boost), [2, null], "A was not bound onto the armed slot after reconnect");
});

test("#1903: KeyBinds.render disarms an armed pad slot", () => {
  const { Input, kb, $, fire, sb } = bootUi(true);
  const { press } = fakePad(sb, fire);
  slotOf($("pm-pad"), "boost", 0).onclick();
  kb.render();
  press(2);
  Input.poll();
  assert.deepEqual(plain(Input.getPadMap().boost), [2, null], "X still boosts — capture was cleared");
});

test("#1902: CALIBRATE STICK defers save until the timer; cancel on RESET", () => {
  const disk = {};
  const { $, fire, sb, flushTimers, pendingTimers } = bootUi(true, {}, disk, null, { deferTimers: true });
  const pa = fakePad(sb, fire);
  pa.pad.axes[0] = 0.08;
  $("pm-pad-calib").onclick();
  assert.equal(pendingTimers(), 1, "calibration waits 450 ms");
  assert.equal(disk.padRest, undefined);
  $("pm-pad-reset").onclick();
  flushTimers(500);
  assert.equal(disk.padRest, undefined, "RESET cancelled the pending save");
});

test("#1902: CALIBRATE STICK cancelled when leaving CONTROLS before save", () => {
  const leaveFns = [];
  const disk = {};
  const { $, fire, sb, flushTimers } = bootUi(true, {}, disk, (g) => {
    g.SettingsNav = { onLeave: (fn) => { leaveFns.push(fn); } };
  }, { deferTimers: true });
  const pa = fakePad(sb, fire);
  pa.pad.axes[0] = 0.08;
  $("pm-pad-calib").onclick();
  for (const fn of leaveFns) fn("controls");
  flushTimers(500);
  assert.equal(disk.padRest, undefined);
});

test("#1902: CALIBRATE STICK cancelled on disarmAll (settings close)", () => {
  const disk = {};
  const { kb, $, fire, sb, flushTimers } = bootUi(true, {}, disk, null, { deferTimers: true });
  const pa = fakePad(sb, fire);
  pa.pad.axes[0] = 0.08;
  $("pm-pad-calib").onclick();
  kb.disarmAll();
  flushTimers(500);
  assert.equal(disk.padRest, undefined);
});

test("#1902: CALIBRATE STICK cancelled on gamepad disconnect before save", () => {
  const disk = {};
  const { $, fire, sb, flushTimers } = bootUi(true, {}, disk, null, { deferTimers: true });
  const { pad } = fakePad(sb, fire);
  pad.axes[0] = 0.08;
  $("pm-pad-calib").onclick();
  fire("gamepaddisconnected", { gamepad: pad });
  flushTimers(500);
  assert.equal(disk.padRest, undefined);
});

test("#1902: a second CALIBRATE press cancels the first timer", () => {
  const disk = {};
  const { $, fire, sb, flushTimers, pendingTimers } = bootUi(true, {}, disk, null, { deferTimers: true });
  const pa = fakePad(sb, fire);
  pa.pad.axes[0] = 0.08;
  $("pm-pad-calib").onclick();
  const firstId = pendingTimers();
  assert.equal(firstId, 1);
  pa.pad.axes[0] = 0.12;
  $("pm-pad-calib").onclick();
  assert.equal(pendingTimers(), 1, "only the latest calibration is pending");
  flushTimers(500);
  assert.ok(Math.abs(disk.padRest["Xbox Wireless Controller"] - 0.12) < 1e-9, "saved offset matches the second sample");
});

test("#1902: CALIBRATE STICK does not save when CONTROLS is hidden before the timer", () => {
  const disk = {};
  const { $, fire, sb, flushTimers } = bootUi(true, {}, disk, null, { deferTimers: true });
  const pa = fakePad(sb, fire);
  pa.pad.axes[0] = 0.08;
  const panel = $("pm-panel-controls");
  panel.hidden = false;
  $("pm-pad-calib").onclick();
  panel.hidden = true;
  flushTimers(500);
  assert.equal(disk.padRest, undefined);
});

test("a successful key capture rebuilds once, restores the changed slot's focus, and reports through a status", () => {
  const { $, press, sb } = bootUi(true);
  const host = $("pm-keys");
  const find = (node, action, slot) => {
    if (node.dataset && node.dataset.action === action && node.dataset.slot === String(slot)) return node;
    for (const child of node.kids || []) { const hit = find(child, action, slot); if (hit) return hit; }
    return null;
  };
  const before = find(host, "recover", 0);
  assert.ok(before, "the RECOVER primary slot is rendered");
  before.focus(); before.onclick();
  const clears = host.clears;
  press("KeyF");
  const after = find(host, "recover", 0);
  assert.notEqual(after, before, "capture replaces the rendered button");
  assert.equal(host.clears, clears + 1, "successful capture performs one render, not disarm + render");
  assert.equal(sb.document.activeElement, after, "focus follows the same logical slot onto its replacement");
  assert.equal(after.textContent, "F");
  assert.match($("pm-keys-note").textContent, /Select a key slot/);
  assert.match(read("index.html"), /id="pm-keys-note"[^>]*role="status"/,
    "the capture result is exposed as a polite status update");
});


test("clean-room 12: a pointer-kind flip re-renders KEYBOARD after syncPointerKind writes body.desktop", () => {
  // key-binds subscribes before platform-session, so a synchronous rerender
  // read the stale class; the deferred one reads the new verdict.
  let desk = false, flip = null;
  const { $, Input, flushTimers } = bootUi(false, {}, null, (s) => {
    s.document.body.classList.contains = (c) => c === "desktop" && desk;
    s.matchMedia = () => ({ matches: true, addEventListener: (t, f) => { flip = f; } });
  }, { deferTimers: true });
  flushTimers();
  assert.equal($("pm-keys-section").hidden, true, "touch: hidden behind the hint");
  Input.onPointerKindChange(() => { desk = true; });      // syncPointerKind, subscribed later at boot
  flip({ matches: false });
  flushTimers();
  assert.equal($("pm-keys-section").hidden, false, "desktop class shows the KEYBOARD table");
  assert.equal($("pm-ctl-hint").hidden, true, "and drops the phone hint");
});

// #6883 row 3: the aria-label overrides the chip text, so an armed slot must not keep announcing "press to change".
test("an armed slot's aria-label says it is waiting; Esc restores the binding label", () => {
  const { $, kb, sb } = bootUi(true);
  const chip = slotOf($("pm-keys"), "throttle", 0);
  const before = chip.attrs["aria-label"];
  assert.match(before, /press to change/);
  chip.onclick();
  assert.match(chip.attrs["aria-label"], /waiting for a key, Esc cancels/);
  assert.doesNotMatch(chip.attrs["aria-label"], /press to change/);
  assert.equal(chip.attrs["aria-pressed"], "true");
  sb.dispatchEvent({ type: "keydown", code: "Escape", preventDefault() {}, stopPropagation() {} });
  const again = slotOf($("pm-keys"), "throttle", 0);
  assert.equal(again.attrs["aria-label"], before, "render() rebuilt the chip with the binding label");
  assert.equal(again.attrs["aria-pressed"], undefined);
});

test("RESET hands its focus to the table it disables itself beside; a failed reset keeps it (#14761)", () => {
  const { Input, $, sb, fire } = bootUi(true);
  fakePad(sb, fire);
  const press = (id) => { $(id).focus(); $(id).onclick(); return sb.document.activeElement; };
  for (const [dev, set, list] of [
    ["pm-keys", () => Input.setKeyBinding("boost", 0, "KeyG"), Input.keyBindings],
    ["pm-pad", () => Input.setPadBinding("boost", 0, 11), Input.padBindings],
  ]) {
    set();
    const at = press(`${dev}-reset`);
    assert.equal($(`${dev}-reset`).disabled, true, `${dev}: RESET disabled itself`);
    assert.ok(at === slotOf($(dev), list().at(-1).id, 0), `${dev}: focus is on the last row's live chip`);
    assert.equal(at.disabled, false);
  }
  // A tap that never focused RESET (iOS Safari) moves no focus.
  const elsewhere = $("elsewhere");
  Input.setKeyBinding("boost", 0, "KeyG");
  elsewhere.focus();
  $("pm-keys-reset").onclick();
  assert.ok(sb.document.activeElement === elsewhere);

  const disk = {};
  const r = bootSavedController(disk);
  fakePad(r.sb, r.fire, "Wheel");
  r.Input.poll();
  r.Input.setPadBinding("camera", 0, 19);
  fakePad(r.sb, r.fire, "Pad");   // swapped, not polled yet: the reset is refused
  const before = plain(disk);
  r.$("pm-pad-reset").focus();
  r.$("pm-pad-reset").onclick();
  assert.deepEqual(disk, before, "the reset was refused: nothing changed");
  assert.equal(r.$("pm-pad-reset").disabled, false);
  assert.ok(r.sb.document.activeElement === r.$("pm-pad-reset"), "a failed reset leaves focus on RESET");
});

test("fine-pointer copy: cited desktop strings have no tap/swipe/thumb (#14958)", () => {
  const BAD = /\btap\b|swipe|thumb/i;
  const cited = [
    read("css/touch-controls.css").match(/HUD HIDDEN · PRESS EYE/)?.[0],
    read("js/ui/pause-opts.js").match(/"PRESS AGAIN"/)?.[0],
    read("js/ui/results-sheet.js").match(/"PRESS AGAIN TO CLEAR"/)?.[0],
    read("js/ui/select-screen.js").match(/"SCROLL ROUNDS →"/)?.[0],
    read("js/data/telemetry-view.js").match(/Select a driver to show or hide their lap/)?.[0],
    read("js/ui/key-binds.js").match(/Select a key slot, then press the key you want/)?.[0],
    gameSource().match(/HOLD: keep GAS pressed\./)?.[0],
    read("js/ui/screen-looks.js").match(/Click anywhere or press Esc to return/)?.[0],
    read("js/ui/settings-tabs.js").match(/RESET UNAVAILABLE — PRESS TO RETRY/)?.[0],
    read("js/editor/designer.js").match(/Click to select · SELECT END \/ shift-click a SPAN/)?.[0],
    read("js/career/career-ui.js").match(/RETIRE\? PRESS AGAIN — THE SLOT BECOMES READ-ONLY/)?.[0],
  ];
  assert.equal(cited.every(Boolean), true, "every cited fine-pointer string is present");
  assert.equal(cited.some((s) => BAD.test(s)), false, cited.join(" | "));
});

test("CSS pins desktop start lights, TEAR OFF type, garage orbit and idle hide (#14958)", () => {
  const overlays = read("css/overlays.css");
  const hud = read("css/hud.css");
  assert.equal(/\.light \{ width: max\(26px, 2\.1vw\); height: max\(26px, 2\.1vw\);/.test(hud), true);
  assert.equal(/font: 600 calc\(var\(--fs-micro\) \* var\(--tear-z\)\)/.test(hud), true);
  assert.equal(/body:has\(> #carsetup:not\(\[hidden\]\)\) #game \{ cursor: grab; \}/.test(overlays), true);
  assert.equal(/data-cursor-idle/.test(overlays) && /cursor: none/.test(overlays), true);
});
