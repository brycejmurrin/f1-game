/* ers-audio-otOn-vm.test.mjs — #14969 R7: driveAudio passes otOn from player.otT into setEngine. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame, settle } = require("../../tools/lib/game-vm.cjs");
const { install } = require("./fake-audio-vm.cjs");

let g = null;
const engArgs = [];

before(async () => {
  g = await createGame({
    carMeshes: false,
    storage: { sound: true, trackId: "monza" },
    onSandbox: (sb) => { install(sb); },
  });
  const sb = g.sandbox;
  sb.dispatchEvent({ type: "pointerdown", pointerType: "mouse" });
  await settle(() => !sb.GameAudio._stub && !sb.AudioPanel._stub, 4000);
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
  sb.GameAudio.init();
  g.G.driverIdx = 0;
  g.G.teamIdx = 0;
  await g.race("monza", "day", "dry", { laps: 2 });
  g.apex.go();
  g.G.headlessMode = false;
  g.G.soundOn = true;
  sb.GameAudio.setSkid = () => {};
  sb.GameAudio.setEngine = (...a) => { engArgs.push({ ...a[5] }); };
});
after(() => { if (g) g.close(); });

function withOtT(otT, fn) {
  const p = g.G.player;
  const prev = p.otT;
  Object.defineProperty(p, "otT", { configurable: true, enumerable: true, get: () => otT, set: () => {} });
  try { fn(); } finally {
    delete p.otT;
    p.otT = prev;
  }
}

function pump(n = 3) {
  engArgs.length = 0;
  let t = 1000;
  for (let i = 0; i < n; i++) {
    g.apex.setInput({ steer: 0, throttle: true });
    t += 1000 / 60;
    g.pumpFrame(t);
  }
}

test("driveAudio sets _engArg.otOn from player.otT", () => {
  const p = g.G.player;
  p.deploying = true;
  p.energy = 0;
  withOtT(2, () => pump(4));
  assert.ok(engArgs.length > 0, "setEngine ran with sound on");
  assert.ok(engArgs.every((bag) => bag.otOn === true), "otOn true while otT > 0");

  withOtT(0, () => pump(4));
  assert.ok(engArgs.every((bag) => bag.otOn === false), "otOn false when otT is 0");
});
test("driveAudio hands setEngine the vTop behind its speed01 (#15379: the kerb rate)", () => {
  pump(4);
  assert.ok(engArgs.length > 0, "setEngine ran with sound on");
  assert.ok(g.G.vTop() > 0);
  assert.ok(engArgs.every((bag) => bag.vTop === g.G.vTop()), "the bag carries vTop()");
});
