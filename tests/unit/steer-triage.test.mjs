/* tools/shot/steer-triage.mjs: which source it names from one __apex.inputState() readout. Pins the TOOL's hand copy of
   the order (key > phone > pad > buttons / tilt / drag), the menu gate, and the symptom notes (ramp vs latch, typing
   gate, uncalibrated pad). It never loads js/input/input.js, so a reordered DEVICE_SOURCES stays green here: the
   game's real order is input-source-precedence.test.mjs's. No browser. */
import test from "node:test";
import assert from "node:assert/strict";
import { triage, formatTriage, parseArgs, main } from "../../tools/shot/steer-triage.mjs";

const S = (o = {}) => ({
  steerMode: "buttons", gate: { anyOpen: false, typing: false, hudControl: false, focus: { id: null, tag: "BODY" } },
  key: { left: false, right: false }, btn: { left: false, right: false, steerVal: 0 },
  pad: { connected: false, steer: 0 }, padRestOffset: 0, touchSteer: 0, touchActive: false,
  remote: { active: false, steers: false, stick: null, ageMs: null }, ...o });

test("the tool's source order: key, phone, pad, then the on-screen source", () => {
  assert.equal(triage(S({ key: { left: true }, pad: { connected: true, steer: 0.5 } })).source, "key");
  assert.equal(triage(S({ key: { right: true } })).value, 1);
  assert.equal(triage(S({ remote: { steers: true, stick: 0.4 }, pad: { connected: true, steer: 0.5 } })).source, "phone", "an engaged phone outranks the pad");
  const rollPad = triage(S({ remote: { steers: true, stick: null, roll: 12 }, pad: { connected: true, steer: 0.5 } }));
  assert.equal(rollPad.source, "pad", "roll engagement unobservable: deflected pad wins over an ambiguous phone");
  assert.ok(rollPad.assume.some((a) => /roll engagement unobservable/.test(a)));
  const quiet = triage(S({ remote: { steers: true, stick: 0 }, pad: { connected: true, steer: 0.5 } }));
  assert.equal(quiet.source, "pad", "a quiet phone yields to a deflected pad");
  assert.ok(quiet.assume.some((a) => /quiet phone/.test(a)));
  assert.equal(triage(S({ remote: { steers: true, stick: 0 } })).source, "phone", "a quiet phone still claims the wheel over the arrows");
  assert.equal(triage(S({ pad: { connected: true, steer: 0.0005 } })).source, "buttons", "an idle pad never wins");
  assert.equal(triage(S({ steerMode: "tilt" })).source, "tilt");
  assert.equal(triage(S({ steerMode: "touch", touchSteer: -0.3, touchActive: true })).value, -0.3);
});

test("the menu gate centres keys and on-screen steering", () => {
  const k = triage(S({ key: { left: true }, gate: { anyOpen: true } }));
  assert.equal(k.value, 0);
  assert.ok(k.symptoms.some((s) => /key held under an open layer/.test(s.note)));
  assert.equal(triage(S({ btn: { steerVal: 0.6 }, gate: { anyOpen: true } })).value, 0);
  assert.equal(triage(S({ steerMode: "touch", touchSteer: 0.5, gate: { anyOpen: true } })).value, 0);
});

test("symptoms: latch vs ramp, typing gate, uncalibrated pad", () => {
  const latch = triage(S({ btn: { left: true, steerVal: -1 } }));
  assert.ok(latch.symptoms.some((s) => /LATCH/.test(s.note) && /menu-leak-touch\.md$/.test(s.ref)));
  const ramp = triage(S({ btn: { left: false, steerVal: -0.2 } }));
  assert.ok(ramp.symptoms.some((s) => /KEY_RAMP_OUT decay, not a latch/.test(s.note)));
  const typing = triage(S({ gate: { typing: true, focus: { id: "set-name", tag: "INPUT" } } }));
  assert.ok(typing.symptoms.some((s) => /focus is on set-name/.test(s.note)));
  const drift = triage(S({ pad: { connected: true, steer: 0.08 }, padRestOffset: 0 }));
  assert.ok(drift.symptoms.some((s) => /never calibrated/.test(s.note) && /pad-drift\.md$/.test(s.ref)));
  assert.equal(triage(S({ pad: { connected: true, steer: 0.08 }, padRestOffset: 0.07 })).symptoms.length, 0);
});

test("ghost pointer: a non-zero holdPointers / canvasTouches count (the real inputState shape)", () => {
  // debugStateNow: holdPointers = holdButtons.pointerCounts(), one count per wireHold() button (gas, brake, left, right).
  const ghost = triage(S({ holdPointers: [0, 0, 1, 0], canvasTouches: 0, btn: { left: true, right: false, steerVal: -1 } }));
  assert.deepEqual(ghost.symptoms.map((s) => s.note), [
    "btn.left still true: a LATCH if no finger is down (four release nets)",
    "holdPointers left:1: a GHOST pointer if no finger is down (its pointerup was lost; on the phone: ?inputdebug=1)"]);
  assert.equal(ghost.symptoms[1].ref, ".claude/skills/input-controls/references/menu-leak-touch.md");
  const stale = triage(S({ steerMode: "touch", holdPointers: [2, 0, 0, 0, 1], canvasTouches: 1 }));
  assert.deepEqual(stale.symptoms.map((s) => s.note), [
    "holdPointers gas:2 #4:1: a GHOST pointer if no finger is down (its pointerup was lost; on the phone: ?inputdebug=1)",
    "canvasTouches 1: a stale canvas touch if no finger is down (its touchend was lost)"]);
  assert.deepEqual(triage(S({ holdPointers: [0, 0, 0, 0], canvasTouches: 0 })).symptoms, []);
});

test("formatTriage and refusals", () => {
  assert.equal(formatTriage(triage(S())), [
    "steer source: buttons = 0.000 (steerMode buttons: the on-screen arrows)",
    "  assume: no key held; a key's release ramp (not in the readout) would still win while the pad is quiet",
    "  no symptom in the readout"].join("\n"));
  assert.throws(() => triage({}), /steerMode/);
  assert.throws(() => parseArgs([]), /--from/);
  assert.throws(() => parseArgs(["--x"]), /unknown/);
  const out = [];
  assert.equal(main(["--from", "-", "--json"], { log: (s) => out.push(s), error: () => {}, read: () => JSON.stringify({ result: S({ pad: { connected: true, steer: 1 } }) }) }), 0);
  assert.equal(JSON.parse(out[0]).source, "pad");
  assert.equal(main(["--from", "-"], { log: () => {}, error: () => {}, read: () => "{bad" }), 1);
});
