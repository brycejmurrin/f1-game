/* session-records-input-meta.test.mjs — #10404 M3: ONE InputGhost lap-meta builder.
 * game.js restartTTRecorders used to build {seed, physRev, build, dt} inline from simSeed() while
 * js/race/session-records.js inputMeta() built the same four fields from G.seed. Now game.js calls
 * records.inputMeta(). The seeds agree because G.seed's getter IS simSeed() (game.js); this test shows
 * the meta seed equals the race seed in a module VM and in the booted game VM.
 * Run: node --test tests/unit/session-records-input-meta.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { loadJs, createGame } from "../../tools/lib/game-vm.cjs";

const read = (f) => fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8");

function load(seed) {
  const metas = [];
  const Ghost = { contextKey: (c) => JSON.stringify(c), setTrack() {}, envelope: () => null, startLap() {}, record() {},
    bestTime: () => Infinity, medal: () => null, finishLap: () => false };
  const G = { seed, player: { team: { id: "mclaren" }, tierV: 1, code: "NOR", name: "Norris" },
    track: { def: { id: "monza" }, n: 1, total: 1 }, session: "tt", raceWeather: "dry", difficulty: "normal",
    raceTimeOfDay: "day", store: { rev: 1 }, PACE: 0.84, ttRecord: Infinity, fmtTime: (t) => t.toFixed(3),
    recordControls: () => "keys", announce() {},
    daily: { current: () => null, isActive: () => false, record() {} } };
  const ctx = vm.createContext({ G, Ghost, InputGhost: { startLap: (m) => metas.push(m), record() {}, setTrack() {}, bestTime: () => Infinity, envelope: () => null },
    Teams: { LIST: [{ id: "mclaren" }] }, Input: { setSteerSpeedRef() {} },
    PhysicsConsts: { REVISION: 7, FIXED_DT: 1 / 60 }, GameStore: { ttBoard: () => [], ttBoardAdd() {} } });
  seedLog(ctx);
  loadJs(ctx, "js/race/quali-model.js");
  vm.runInContext("globalThis.Quali = Quali;", ctx);
  vm.runInContext(read("js/race/session-phys.js") + ";globalThis.SessionPhys = SessionPhys;", ctx, { filename: absSrc("js/race/session-phys.js") });
  ensureM4(ctx); loadJs(ctx, "js/race/session-records.js");
  return { rec: vm.runInContext("SessionRecords.create(G)", ctx), metas };
}

test("the ghost meta seed equals the race seed (G.seed), with the physics revision and fixed dt", () => {
  for (const seed of [1, 42, 0xdeadbeef]) {
    const { rec, metas } = load(seed);
    const m = rec.inputMeta();
    assert.equal(m.seed, seed >>> 0, `inputMeta().seed for race seed ${seed}`);
    assert.equal(m.physRev, 7);
    assert.equal(m.dt, 1 / 60);
    rec.begin();   // the lap arm in records hands the same meta to InputGhost
    assert.ok(metas.length >= 1, "begin() arms InputGhost");
    assert.equal(metas.at(-1).seed, seed >>> 0);
  }
});

// The game's own wiring: after a real race boot the session records are the real module (not the
// session stub), and the meta game.js hands InputGhost carries the race seed G.seed / simSeed.
test("in the game VM, G.records.inputMeta().seed is the race seed", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const G = g.G;
    assert.ok(G.records && !G.records._stub && typeof G.records.inputMeta === "function", "real SessionRecords after race entry");
    for (const seed of [7, 31337]) {
      G.seed = seed;
      assert.equal(G.seed, seed);
      assert.equal(G.records.inputMeta().seed, seed, `ghost meta seed for race seed ${seed}`);
    }
  } finally { g.close(); }
});
