// #5945 2A: a refresh or close mid-race loses the race (there is no resume), so
// a running race asks first through `beforeunload` (js/ui/platform-session.js).
// Time trial, the menus and automation never ask.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import { fakePad } from "../helpers/key-binds-rig.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

function leaving(g) {
  const ev = { type: "beforeunload", prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } };
  g.ctx.dispatchEvent(ev);
  return ev.prevented;
}

async function start(tt) {
  const g = await createGame({ track: "monza" });
  g.G.daily.stop(); g.G.raceWeather = "dry";
  if (tt) g.G.timeTrial = true;
  await g.G.startRace(); g.apex.go(); g.apex.headless(true);
  return g;
}

test("a running race asks before the page unloads; the results and the menu do not", async () => {
  const g = await start(false);
  try {
    g.apex.step(1 / 60, 1);
    assert.equal(g.G.state, "race");
    assert.equal(leaving(g), true, "a running race asks before leaving");
    g.G.endRace();
    assert.equal(leaving(g), false, "the results never ask (the race is over)");
    g.G.quitToMenu();
    assert.equal(g.G.state, "menu");
    assert.equal(leaving(g), false, "the menu never asks");
    await g.G.startRace(); g.apex.go();
    assert.equal(leaving(g), true);
    g.ctx.navigator.webdriver = true;
    assert.equal(leaving(g), false, "automation never sees the prompt (a test's reload would hang)");
  } finally { g.close(); }
});

test("time trial never asks before the page unloads", async () => {
  const g = await start(true);
  try {
    g.apex.step(1 / 60, 1);
    assert.equal(g.G.state, "race");
    assert.equal(leaving(g), false);
  } finally { g.close(); }
});

// #10505: the game's own recovery reload (device loss, stall watchdog) calls allowLeave() first, so a running race
// does not stall it on "Leave site?" (probe: a WebGL context loss mid-race raised the dialog in live Chromium).
// The window is short: a player's own leave a few seconds later still asks.
test("allowLeave() lets the game's own reload through a running race; a later player leave still asks", async () => {
  const g = await start(false);
  try {
    g.apex.step(1 / 60, 1);
    assert.equal(g.G.state, "race");
    const ev = { type: "beforeunload", prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } };
    g.ctx.PlatformSession.allowLeave();
    g.ctx.dispatchEvent(ev);
    assert.equal(ev.prevented, false, "a recovery reload is not prompted");
    assert.equal(ev.returnValue, undefined, "no returnValue: Chrome shows no dialog");
    const VmDate = vm.runInContext("Date", g.ctx), realNow = VmDate.now;
    VmDate.now = () => realNow() + 3500;
    try { assert.equal(leaving(g), true, "a player's own leave after the window still asks"); }
    finally { VmDate.now = realNow; }
  } finally { g.close(); }
});

// #14652: two interruptions after the flag, through the real loop and the real Input. A tab hidden for 10 s used to
// hand the whole gap to the ceremony and skip a beat; a driving pad lost on the cooldown lap said nothing.
async function race() {
  const g = await createGame({ track: "monza" });
  g.G.daily.stop(); g.G.raceWeather = "dry";
  await g.G.startRace(); g.apex.go();
  g.apex.step(1 / 60, 1);
  assert.equal(g.G.state, "race");
  return g;
}

/** Pump the real loop for `s` seconds at 60 fps from `now`; returns the new now, or stops once `until()` holds. */
function run(g, now, s, until = () => false) {
  for (let i = 0; i < s * 60 && !until(); i++) g.pumpFrame(now += 1000 / 60);
  return now;
}

test("a 10 s gap in the frames skips neither parc fermé nor the podium", async () => {
  const g = await race();
  try {
    let now = run(g, performance.now(), 0.1);
    g.apex.finishRace({ ceremony: true });
    for (const beat of ["parcFerme", "podium"]) {
      g.apex.ceremony(beat);
      now = run(g, now, 0.5);
      g.pumpFrame(now += 10000);
      const st = g.apex.ceremony();
      assert.equal(st.phase, beat, "still on the beat after the gap");
      assert.ok(st.age > 1 && st.age < 2, `the gap counts as about a second, got age ${st.age}`);
    }
  } finally { g.close(); }
});

/** Drive with a pad, then unplug it. */
function losePad(g) {
  const fire = (type, extra) => g.ctx.dispatchEvent({ type, preventDefault() {}, ...extra });
  const { pad, press } = fakePad(g.ctx, fire);
  pad.index = 0;
  g.ctx.Input.poll();
  press(7);
  g.ctx.Input.poll();
  assert.equal(g.ctx.Input.throttleLevel(), 1, "the pad drives");
  g.ctx.navigator.getGamepads = () => [];
  fire("gamepaddisconnected", { gamepad: pad });
}

test("the driving pad lost on the cooldown lap is announced and the lap goes on", async () => {
  const g = await race();
  try {
    g.apex.finishRace({ ceremony: true });
    assert.equal(g.apex.ceremony().inputOwner, "player");
    losePad(g);
    // The plate, not #announce: css/hud.css hides that card on the cooldown beat.
    const plate = g.ctx.document.getElementById("ceremony-speed");
    assert.ok(plate.textContent.startsWith("CONTROLLER LOST"));
    let now = run(g, performance.now(), 1);
    assert.ok(plate.textContent.startsWith("CONTROLLER LOST"), "it stays up to be read");
    assert.equal(g.G.paused, false);
    assert.equal(g.apex.ceremony().inputOwner, "player", "touch or keys can drive on");
    const speed = g.G.player.speed;
    g.ctx.dispatchEvent({ type: "keydown", code: "ArrowUp", key: "ArrowUp", preventDefault() {}, stopPropagation() {} });
    now = run(g, now, 1);
    assert.ok(g.G.player.speed > speed, `a key drives the car on: ${speed} -> ${g.G.player.speed}`);
    run(g, now, 6);
    assert.ok(plate.textContent.startsWith("COOLDOWN · "), "then the speed comes back");
  } finally { g.close(); }
});

test("the driving pad lost in the race still pauses", async () => {
  const g = await race();
  try {
    losePad(g);
    assert.equal(g.G.paused, true);
  } finally { g.close(); }
});
