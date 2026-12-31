/* livery-race-car-vm.test.mjs — #13172 m3: a SAVED livery is the paint the player's race car is built with.
 *
 * Every CarDraw.create test (tests/helpers/car-draw-vm.mjs among them) injects a stub resolveLivery, and the
 * custom-liveries tests never build a car, so nothing loaded js/car/custom-liveries.js and js/car/car-draw.js
 * together: a saved livery could look right in the garage and race in factory paint. This boots the real
 * js/game.js (which composes CarDraw with CustomLiveries' resolveLivery), saves a livery through the SAME
 * CustomLiveries instance the garage's setup sheet saves through (saveAndFitLivery, the real store), starts a
 * race, and records the colours Car3D.build and LiveryTex.buildAtlas receive for the player's car.
 *
 * Deliberate break this must catch: make the shipped resolveLivery ignore the custom store (return the
 * factory livery, e.g. getLiveries -> Liveries.forTeam only).
 * Run: node --test tests/unit/livery-race-car-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import vm from "node:vm";
import { evalRealRace } from "../helpers/eval-real-race.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null, liv = null, draw = null;
const builds = [], atlases = [];
function trap(sb, name, wrap) {
  let v;
  Object.defineProperty(sb, name, { configurable: true, enumerable: true, get: () => v, set: (x) => { v = x && typeof x === "object" ? wrap(x) : x; } });
}

before(async () => {
  g = await createGame({
    storage: { trackId: "monza" },
    onSandbox: (sb) => {
      // game.js's own CustomLiveries.create({ store }) — the instance the setup sheet saves through.
      trap(sb, "CustomLiveries", (C) => Object.assign({}, C, { create(...a) { const r = C.create(...a); if (!liv) liv = r; return r; } }));
      trap(sb, "CarDraw", (C) => Object.assign({}, C, { create(...a) { return (draw = C.create(...a)); } }));
      trap(sb, "Car3D", (C) => {
        const build = C.build;
        C.build = function (c1, c2, o) { builds.push({ team: o && o.teamId, c1, c2, field: !!(o && o.field) }); return build.apply(this, arguments); };
        return C;
      });
      trap(sb, "LiveryTex", (L) => {
        const atlas = L.buildAtlas;
        L.buildAtlas = function (id, l, num, isP) { atlases.push({ id, c1: l && l.c1, c2: l && l.c2, isP: !!isP }); return atlas.apply(this, arguments); };
        return L;
      });
    },
  });
  assert.ok(liv && typeof liv.saveAndFitLivery === "function", "game.js's CustomLiveries instance was captured");
});
after(() => { if (g) g.close(); });

const SAVED = { id: "c_glue13172", name: "Glue", c1: [0.11, 0.77, 0.33], c2: [0.9, 0.2, 0.6] };

test("a livery saved through the garage store paints the player's race car; rivals keep factory paint", async () => {
  g.G.teamIdx = 0; g.G.driverIdx = 0;
  const team = g.sandbox.Teams.LIST[0], rival = g.sandbox.Teams.LIST[1];
  const factory = liv.factoryLivery(team);
  assert.notDeepEqual(factory.c1, SAVED.c1, "the saved paint differs from the factory paint");

  const r = liv.saveAndFitLivery(team.id, null, SAVED);
  assert.equal(r.ok, true, "the real store took the save");
  assert.equal(liv.getLiveryId(team.id), SAVED.id, "the saved livery is the fitted one");

  builds.length = 0; atlases.length = 0;
  await g.race("monza", "day", "dry", { laps: 3 });
  g.apex.go(); g.G.headlessMode = false;
  for (let i = 1; i <= 3; i++) g.pumpFrame(16 * i);
  assert.equal(g.G.player.team.id, team.id, "the player races the team the livery was saved for");

  const mine = builds.filter((b) => b.team === team.id && !b.field);
  const msg = JSON.stringify({ mine: mine.slice(0, 3), atlases: atlases.filter((a) => a.isP).slice(0, 3) });
  assert.ok(mine.length > 0, "the player's car body was built: " + msg);
  for (const b of mine) {
    assert.deepEqual(b.c1, SAVED.c1, "body c1 is the saved livery: " + msg);
    assert.deepEqual(b.c2, SAVED.c2, "body c2 is the saved livery: " + msg);
  }
  const playerAtlas = atlases.filter((a) => a.isP);
  assert.ok(playerAtlas.length > 0, "the player's livery atlas was built: " + msg);
  for (const a of playerAtlas) assert.deepEqual([a.id, a.c1, a.c2], [team.id, SAVED.c1, SAVED.c2], "atlas paint is the saved livery: " + msg);

  // A rival team never races this phone's saved paint.
  const theirs = builds.filter((b) => b.team === rival.id);
  assert.ok(theirs.length > 0, "a rival car was built");
  for (const b of theirs) assert.notDeepEqual(b.c1, SAVED.c1, "rival keeps its own paint");
});

// #16097 C4: resolveLivery and getTeamParts answer from this phone's garage by TEAM, so the followed car of a
// replay put on that team's saved paint and parts, and took them off again when the camera moved on.
test("WATCH: following a car never changes any car's paint or parts, whatever this phone has saved", async () => {
  g.G.quitToMenu();
  evalRealRace(g.ctx);
  const { S, Teams, Tracks, RR } = vm.runInContext("({ S: DataRealRaceScript, Teams, Tracks, RR: RealRace })", g.ctx);
  const byName = (n) => Teams.LIST.find((t) => t.name === n) || null;
  const script = S.build(JSON.parse(fs.readFileSync(`${ROOT}/tests/fixtures/openf1-baku-2026-race.json`, "utf8")), byName, Tracks.LIST);
  const mercedes = Teams.LIST.find((t) => t.drivers.some((d) => d.code === "RUS")), ferrari = Teams.LIST.find((t) => t.drivers.some((d) => d.code === "LEC"));
  const PAINT = { [mercedes.id]: [0.9, 0.05, 0.6], [ferrari.id]: [0.05, 0.9, 0.7] };
  for (const t of [mercedes, ferrari]) {
    assert.equal(liv.saveAndFitLivery(t.id, null, { id: "c_w_" + t.id, name: "W", c1: PAINT[t.id], c2: [0.2, 0.2, 0.2] }).ok, true);
    g.G.store.set("parts." + t.id, { aero: "low" });
  }
  const line = (p, x) => ({ t: [-5, 0, 200], prog: [p, p, p + 10000], x: [x, x, x] });
  const prev = g.G.cars;
  builds.length = 0; atlases.length = 0;
  assert.ok(RR.launch(script, { seat: "RUS", watch: true, camera: "heli", startLap: 1, traces: { frame: "track", cars: { 63: line(-14, 0), 16: line(-24, 2) } } }));
  assert.equal(await g.settleAsync(() => g.G.cars !== prev && g.G.state === "count", 8000), true);
  g.step(2); g.apex.go(); g.G.headlessMode = false;
  let at = 1e5;
  const frames = () => { for (let i = 0; i < 3; i++) g.pumpFrame(at += 16); };
  const looks = () => Object.fromEntries([mercedes, ferrari].map((t) => [t.id, JSON.stringify([g.G.getLiveryId(t.id), g.G.getTeamParts(t.id)])]));
  const stamps = () => g.G.cars.map((c) => c.code + c.visStamp);
  const car = (code) => g.G.cars.find((c) => c.code === code);
  frames();
  const first = looks(), firstStamps = stamps();
  const Parts = vm.runInContext("Parts", g.ctx), setParts = draw.setPlayerParts;
  let worn = null;
  draw.setPlayerParts = (vt, key) => { worn = vt; return setParts(vt, key); };
  for (const code of ["LEC", "RUS", "LEC"]) {
    worn = null;
    g.G.followCar(car(code));
    assert.deepEqual({ ...worn?._ids }, { ...Parts.getFactorySetup(car(code).team) }, "the followed car's wheels are its own works set, not the last car's: " + code);
    frames();
    assert.equal(g.G.player.code, code);
    assert.deepEqual(looks(), first, "following " + code);
    assert.deepEqual(stamps(), firstStamps, "no car's parts stamp moves, following " + code);
  }
  draw.setPlayerParts = setParts;
  assert.ok(firstStamps.every((s) => s.length === 3), "every car is a factory build: " + firstStamps);
  assert.ok(builds.length > 0 && atlases.some((a) => a.isP), "the followed cars were built");
  for (const t of [mercedes, ferrari]) {
    const factory = Array.from(liv.factoryLivery(t).c1);
    for (const b of builds.filter((x) => x.team === t.id).concat(atlases.filter((x) => x.id === t.id)))
      assert.deepEqual(Array.from(b.c1), factory, t.id + " is in factory paint");
  }
  g.G.quitToMenu();
  assert.equal(g.G.getLiveryId(ferrari.id), "c_w_" + ferrari.id, "the garage has its saved paint back");
  assert.equal(g.G.getTeamParts(ferrari.id).aero, "low", "and its saved parts");
  assert.equal(draw.teamDecalState(ferrari, true).parts._ids.aero, "low", "the garage car wears them again, not the replay's works build");
});
