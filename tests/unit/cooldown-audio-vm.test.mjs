/* cooldown-audio-vm.test.mjs — the driven cooldown lap has an engine and rivals (#14756): endRace stops the race's
 * engine, the ceremony starts it again for the lap and stops it when the lap ends.
 * Run: node --test tests/unit/cooldown-audio-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));

const FNS = ["startEngine", "stopEngine", "setEngine", "setSkid", "setRivals", "brakeCue"];

/** A one-lap race a second old, with every engine call logged. The VM has no audio context: the calls are the contract. */
async function atFlag({ sound = true } = {}) {
  const g = await createGame({ carMeshes: false });
  const log = [];
  await g.race("monza", "day", "dry", { laps: 1 });
  for (const fn of FNS) g.sandbox.GameAudio[fn] = (...args) => { log.push({ fn, args }); };   // after race(): it swaps the real engine in
  g.G.soundOn = sound;
  g.step(60);
  log.length = 0;
  return { g, log, cer: () => g.sandbox.RaceCeremony.get() };
}
const flag = (g) => { g.apex.finishRace({ ceremony: true }); assert.equal(g.apex.ceremony().phase, "cooldown"); };
const names = (log) => log.map((e) => e.fn);
const lastOnOff = (log) => names(log).filter((n) => n === "startEngine" || n === "stopEngine").pop();

test("the cooldown lap starts the engine after the flag's stop and feeds it the driven car", async () => {
  const { g, log } = await atFlag();
  try {
    const p = g.G.player;
    // What a car can cross the line with, and must not keep for the lap.
    p.offroad = p.onKerb = true; p.frontUtil = 1.2; p.slipFactor = 0.2;
    flag(g);
    const n = names(log);
    assert.ok(n.indexOf("stopEngine") >= 0 && n.lastIndexOf("startEngine") > n.lastIndexOf("stopEngine"), n.join());
    log.length = 0;
    g.apex.setInput({ throttle: true, brake: false, steer: 0 });
    g.step(120);
    const feeds = log.filter((e) => e.fn === "setEngine"), [rev, , offroad, v01, gear, arg] = feeds.at(-1).args;
    assert.ok(p.speed > 1, "the lap is driven");
    assert.ok(Math.abs(v01 - p.speed / g.G.vTop()) < 1e-9, "fed the player's speed");
    assert.ok(rev > 0 && gear === p.gear);
    assert.equal(arg.throttle, 1, "GAS is heard as load"); assert.equal(arg.brake, 0);
    assert.equal(offroad, false); assert.equal(arg.onKerb, false); assert.equal(arg.slip, 1);
    assert.equal(p.frontUtil, 0, "no scrub left over from the line");
    assert.ok(names(log).includes("setRivals") && names(log).includes("setSkid"));
    assert.ok(!names(log).includes("brakeCue"), "no braking coach after the flag");
    g.apex.setInput({ throttle: true, brake: true, steer: 0 });
    g.step(1);
    const last = log.filter((e) => e.fn === "setEngine").at(-1).args[5];
    assert.equal(last.throttle, 0, "BRAKE wins over GAS"); assert.equal(last.brake, 1);
  } finally { g.close(); }
});

test("#15457: an unfinished player at the race time limit skips the driven cooldown", async () => {
  const { g, log } = await atFlag();
  try {
    g.G.raceT = 359.9;   // one lap, just before finishDelay's 360 s limit
    g.step(20);
    assert.equal(g.G.state, "results");
    assert.equal(g.G.player.finished, false);
    assert.equal(g.G.player.retired, false);
    assert.equal(g.apex.ceremony().phase, "parcFerme");
    assert.equal(g.apex.ceremony().inputOwner, "none");
    assert.equal(lastOnOff(log), "stopEngine");
  } finally { g.close(); }
});

test("a car the flag froze on the road makes no racing note", async () => {
  const { g } = await atFlag();
  try {
    const c = g.G.cars.find((x) => !x.human);
    flag(g);
    c.finished = false; c.speed = 70; c.rpm = 11000; c.throttleDemand = c.skidIntensity = 1;
    const s = c.s;
    g.step(1);
    assert.equal(c.s, s);
    assert.deepEqual([c.speed, c.rpm, c.throttleDemand, c.skidIntensity], [0, 0, 0, 0]);
  } finally { g.close(); }
});

test("the engine stops on SKIP, when the lap's time is up, and on QUIT", async () => {
  const { g, log, cer } = await atFlag();
  const ends = {
    skip: () => g.apex.ceremony("skip"),
    time: () => { for (let i = 0; i < 50 && g.apex.ceremony().phase === "cooldown"; i++) cer().tick(1); },
    quit: () => g.G.quitToMenu(),
  };
  try {
    for (const [why, end] of Object.entries(ends)) {
      if (g.G.state !== "race") { await g.race("monza", "day", "dry", { laps: 1 }); g.G.soundOn = true; g.step(60); }
      flag(g);
      assert.equal(lastOnOff(log), "startEngine", why);
      end();
      assert.notEqual(g.apex.ceremony().phase, "cooldown", why);
      assert.equal(lastOnOff(log), "stopEngine", why);
      log.length = 0;
      g.step(5);
      assert.ok(!names(log).includes("setEngine"), `${why}: no feed after the lap`);
    }
  } finally { g.close(); }
});

test("SOUND off starts nothing, and SOUND off during the lap ends the feed", async () => {
  const { g, log } = await atFlag({ sound: false });
  try {
    flag(g);
    g.step(30);
    assert.ok(!names(log).includes("startEngine") && !names(log).includes("setEngine"));
    await g.race("monza", "day", "dry", { laps: 1 });
    g.G.soundOn = true;
    flag(g);
    g.step(5);
    g.G.soundOn = false;
    log.length = 0;
    g.step(30);
    assert.deepEqual(names(log).filter((n) => n === "startEngine" || n === "setEngine"), []);
  } finally { g.close(); }
});

test("no driven cooldown: the engine stays stopped after the flag", async () => {
  const { g, log } = await atFlag();
  const silent = (why) => {
    assert.equal(lastOnOff(log), "stopEngine", why);
    log.length = 0;
    g.step(30);
    assert.ok(!names(log).includes("startEngine") && !names(log).includes("setEngine"), why);
  };
  const again = async () => { await g.race("monza", "day", "dry", { laps: 1 }); g.G.soundOn = true; g.step(60); };
  try {
    g.apex.finishRace();
    silent("SKIP TO RESULTS: no ceremony");
    await again();
    g.G.player.retired = true;
    g.apex.finishRace({ ceremony: true });
    assert.equal(g.apex.ceremony().phase, "parcFerme");
    silent("a retired player has no lap to drive");
    // The sessions RaceCeremony.eligible refuses.
    const { eligible } = g.sandbox.RaceCeremony;
    const G = { session: "race", practice: false, netPlay: { active: () => false } };
    assert.equal(eligible(G, {}), true);
    for (const [why, over, meta] of [["time trial", { session: "tt" }], ["qualifying", { session: "quali" }],
      ["practice", { practice: true }], ["duel", {}, { duel: true }], ["VS FRIEND", { netPlay: { active: () => true } }],
      ["WATCH", {}, { watch: true }]]) assert.equal(eligible({ ...G, ...over }, meta || {}), false, why);
  } finally { g.close(); }
});
