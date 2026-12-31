// pause-key-tools — the pause key (P / gamepad Start) with a TOOL open from the
// pause menu. The garage arrival tuner, the photo studio and the Spotify panel
// each hide the pause and settings sheets and put up their own layer; the pause
// key used to see neither sheet and UNPAUSE, leaving the tool over a running
// race (driving input gated behind it, the car coasting, #garrival's lt-open
// hiding the pause button), and its close door then reopened SETTINGS over a
// race that was not paused. Now it presses the top layer's own Escape door,
// as Escape does. The real onPause body from js/ui/platform-session.js, run in
// a vm against stubs. Under a second.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/platform-session.js"), "utf8");

function onPauseBody() {
  const open = "Input.init(canvas, { onPause: () => {";
  const i = SRC.indexOf(open);
  assert.ok(i >= 0, "the pause handler is where this test expects it");
  const end = SRC.indexOf("\n  setPaused(!G.paused, \"key\");\n},", i);
  assert.ok(end > i, "…and ends with the plain toggle");
  return SRC.slice(i + open.length, end) + "\n  setPaused(!G.paused, \"key\");";
}

function rig({ paused = true, top = null, upright = false } = {}) {
  const clicks = [], toggles = [];
  const el = (id, extra = {}) => ({ id, hidden: true, dataset: {}, ...extra });
  const els = { howtoplay: el("howtoplay"), pmsettings: el("pmsettings"), pausemenu: el("pausemenu", { hidden: false }) };
  const doors = { "ga-close": { click: () => clicks.push("ga-close") }, "ps-close": { click: () => clicks.push("ps-close") }, "sp-close": { click: () => clicks.push("sp-close") } };
  doors["screen-arranger-cancel"] = { click: () => clicks.push("screen-arranger-cancel") };
  doors["dock-edit-cancel"] = { click: () => clicks.push("dock-edit-cancel") };
  doors["hud-arrange-cancel"] = { click: () => clicks.push("hud-arrange-cancel") };
  const layer = () => (top === "pausemenu" ? els.pausemenu : top === "pmsettings" ? els.pmsettings : top);
  const ctx = {
    G: { paused }, els,
    UiLayers: { top: () => (upright ? { id: "rotate-device", dataset: {} } : layer()), topUnderRotate: () => layer() },
    document: { getElementById: (id) => doors[id] || null },
    setPaused: (p, why) => toggles.push([p, why]),
    settingsBack: () => true, closeSettings: () => clicks.push("closeSettings"),
  };
  vm.createContext(ctx);
  const fn = vm.runInContext(SRC.slice(SRC.indexOf("function closeTool("), SRC.indexOf("function initInput(")) + "\n(function onPause() {" + onPauseBody() + "\n})", ctx);
  return { fn, clicks, toggles, els };
}

for (const [layer, door] of [["garrival", "ga-close"], ["photo-studio", "ps-close"], ["spotifypanel", "sp-close"]]) {
  test(`paused with #${layer} on top: the pause key closes the tool (${door}), the race stays paused`, () => {
    const r = rig({ top: { id: layer, dataset: { escClose: door } } });
    r.fn();
    assert.deepEqual(r.clicks, [door]);
    assert.deepEqual(r.toggles, [], "no unpause under an open tool");
  });
}

test("paused with a tool under the rotate screen: the pause key still closes the tool, the race stays paused (#14869)", () => {
  const r = rig({ upright: true, top: { id: "garrival", dataset: { escClose: "ga-close" } } });
  r.fn();
  assert.deepEqual(r.clicks, ["ga-close"]);
  assert.deepEqual(r.toggles, []);
});

for (const [id, door] of [
  ["screen-arranger", "screen-arranger-cancel"],
  ["dock-edit-bar", "dock-edit-cancel"],
  ["hud-arrange-bar", "hud-arrange-cancel"],
]) {
  test(`P and gamepad Start cancel #${id} at Home or in a paused race`, () => {
    for (const paused of [false, true]) {
      const r = rig({ paused, top: { id, dataset: { escClose: door } } });
      r.fn();
      assert.deepEqual(r.clicks, [door]);
      assert.deepEqual(r.toggles, [], id + " keeps race state");
    }
  });
}

test("the pause menu itself on top: the key resumes, as before", () => {
  const r = rig({ top: "pausemenu" });
  r.fn();
  assert.deepEqual(r.toggles, [[false, "key"]]);
  assert.deepEqual(r.clicks, []);
});

test("settings on top keeps its own BACK path", () => {
  const r = rig({ top: "pmsettings" });
  r.els.pmsettings.hidden = false;
  r.fn();
  assert.deepEqual(r.clicks, ["closeSettings"]);
  assert.deepEqual(r.toggles, []);
});

test("racing (not paused): the key pauses, whatever layer the DOM reports", () => {
  const r = rig({ paused: false, top: { id: "garrival", dataset: { escClose: "ga-close" } } });
  r.fn();
  assert.deepEqual(r.toggles, [[true, "key"]]);
  assert.deepEqual(r.clicks, []);
});

test("pre-race #loading on top: pause key is a no-op while unpaused", () => {
  // Escape is refused via data-esc="none" + anyOpen(); KeyP / Start still hit
  // onPause and must not open #pausemenu over the plate.
  const r = rig({ paused: false, top: { id: "loading" } });
  r.fn();
  assert.deepEqual(r.toggles, [], "no pause under the loading plate");
  assert.deepEqual(r.clicks, []);
});

test("pre-race #loading on top: pause key is a no-op while already paused", () => {
  const r = rig({ paused: true, top: { id: "loading" } });
  r.fn();
  assert.deepEqual(r.toggles, [], "no resume / toggle under the loading plate");
  assert.deepEqual(r.clicks, []);
});

test("the phone-pairing card on top: the pause key neither pauses, resumes nor answers it (#16091)", () => {
  for (const paused of [false, true]) {
    const r = rig({ paused, top: { id: "phonepad-confirm", dataset: {} } });
    r.fn();
    assert.deepEqual(r.toggles, [], "paused: " + paused);
    assert.deepEqual(r.clicks, []);
  }
});

test("a tool setPaused(false) closes itself (the lighting tuner) still resumes on the key", () => {
  // ui-button-touch.spec.js "pause key leaves tuner-owned photo mode": the
  // lighting tuner has its own Escape door, but unpausing is what closes it.
  const r = rig({ top: { id: "lighting", dataset: { escClose: "lt-close" } } });
  r.fn();
  assert.deepEqual(r.toggles, [[false, "key"]]);
  assert.deepEqual(r.clicks, []);
});

// #7708 member 2 (#7660 row 3): poll() latched anyOpen() before pollGamepad, so a pause the
// pad's Start opened in that poll left a held key driving the rest of the frame.
test("#7708: a key held while pad Start opens pause stops driving in that same poll", async () => {
  const { boot, fakePad } = await import("../helpers/key-binds-rig.mjs");
  const r = boot({ onPause: () => { r.anyOpen.on = true; } });
  const { Input, sb, fire, key } = r;
  const { press } = fakePad(sb, fire);
  key("KeyW", true);
  Input.poll();
  assert.equal(Input.throttle(), true, "control: the held key drives before the pause");
  press(9);
  Input.poll();
  assert.equal(Input.throttle(), false, "the latch was taken again after the pad opened pause");
  assert.equal(Input.throttleLevel(), 0);
});
