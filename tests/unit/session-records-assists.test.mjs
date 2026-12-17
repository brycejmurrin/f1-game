/* session-records-assists.test.mjs — #5024: GRIP STEER and WheelState are part of the
 * record/ghost key (Bryce, 2026-11-11: "Yes, separate key"), only when not OFF, and a
 * STANDARD daily runs with both OFF.
 * Run: node --test tests/unit/session-records-assists.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (f) => fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8");

function load() {
  let level = 1, wheel = false, daily = null, wind = "real";
  const announced = [];
  const G = { player: { team: { id: "mclaren" }, tierV: 1 }, track: { def: { id: "monza" }, n: 1, total: 1 },
    session: "tt", raceWeather: "dry", difficulty: "normal", raceTimeOfDay: "day", store: { rev: 1 },
    recordControls: null, announce: (m) => announced.push(m), daily: { current: () => daily } };
  const ctx = vm.createContext({ G, Teams: { LIST: [{ id: "mclaren" }] }, Input: { setSteerSpeedRef() {} },
    PhysicsConsts: { REVISION: 1 }, Ghost: { contextKey: (c) => JSON.stringify(c) },
    Wind: { level: () => wind },
    GripSteer: { level: () => level, setLevel: (v) => { level = v; } },
    WheelState: { enabled: () => wheel, setEnabled: (v) => { wheel = !!v; } } });
  vm.runInContext(read("js/race/session-phys.js") + ";globalThis.SessionPhys = SessionPhys;", ctx, { filename: absSrc("js/race/session-phys.js") });
  vm.runInContext(read("js/race/session-records.js"), ctx, { filename: absSrc("js/race/session-records.js") });
  // game.js recordControls, through the same SessionPhys.controls seam
  G.recordControls = () => ctx.SessionPhys.controls({ autoThrottle: false, gearsManual: false, steerMode: "keys", aero: "auto" });
  const rec = vm.runInContext("SessionRecords.create(G)", ctx);
  return { G, ctx, rec, announced, set: (o) => { if ("level" in o) level = o.level; if ("wheel" in o) wheel = o.wheel; if ("wind" in o) wind = o.wind; },
    get: () => ({ level, wheel }), setDaily: (d) => { daily = d; } };
}

test("#5024: GRIP STEER and WheelState ON each change the key; OFF leaves the old key byte-identical", () => {
  const h = load();
  const off = h.rec.current();
  assert.ok(!off.includes("gripSteer") && !off.includes("wheelState"), "OFF adds no field: pre-#5024 keys stay valid");
  h.set({ level: 8 });
  const grip = h.rec.current();
  assert.notEqual(grip, off, "GRIP 8 is its own class");
  h.set({ level: 1, wheel: true });
  const wheel = h.rec.current();
  assert.notEqual(wheel, off, "WheelState ON is its own class");
  assert.notEqual(wheel, grip);
  h.set({ wheel: false });
  assert.equal(h.rec.current(), off);
});

test("#5024: a STANDARD daily forces both OFF, restores them after, and refuses a lap if one is turned back on", () => {
  const h = load();
  const defaultPace = Math.pow(1.06, 3);
  h.G.PACE = defaultPace;
  h.set({ level: 8, wheel: true });
  h.rec.prepareDaily();
  assert.equal(h.G.PACE, 0.84, "daily keeps the same competitive pace as older runs");
  assert.deepEqual(h.get(), { level: 1, wheel: false }, "prepareDaily: both OFF");
  h.setDaily({ class: "standard" });
  h.set({ level: 6 });
  assert.equal(h.rec.accept(), false, "GRIP STEER turned on mid-daily: the lap is refused");
  assert.match(h.announced.at(-1), /STANDARD DAILY/);
  h.rec.restoreDaily();
  assert.equal(h.G.PACE, defaultPace, "daily restores the player's current pace");
  assert.deepEqual(h.get(), { level: 8, wheel: true }, "restoreDaily: the driver's own settings come back");
});

test("#5895: WIND OFF is its own record/ghost class; the default REAL leaves the old key byte-identical", () => {
  const h = load();
  const real = h.rec.current();
  assert.equal(JSON.parse(real).wind, undefined, "REAL adds no field: every key recorded before #5895 stays valid");
  h.set({ wind: "off" });
  const calm = h.rec.current();
  assert.notEqual(calm, real, "a windless lap never shares a board or ghost with a windy one");
  assert.equal(JSON.parse(calm).wind, "off");
  h.set({ wind: "real" });
  assert.equal(h.rec.current(), real);
});

test("#11701: a mid-lap store revision with a changed key spoils the lap through sample and sampleInput", () => {
  for (const entry of ["sample", "sampleInput"]) {
    const h = load();
    const recorded = [];
    const ghost = { setTrack() {}, bestTime: () => Infinity };
    Object.assign(h.ctx.Ghost, ghost, { record: (...a) => recorded.push(a) });
    h.ctx.InputGhost = { ...ghost, record: (i) => recorded.push(i), startLap() {} };
    h.ctx.GameStore = { ttBoard: () => [] };
    h.rec.begin();
    const car = { lapTime: 1, s: 10, x: 0 };
    h.rec[entry](car, { steer: 0 });
    const before = recorded.length;
    assert.ok(before > 0, entry + ": an unspoiled lap records");
    h.G.store.rev++;
    h.rec[entry](car, { steer: 0 });
    assert.equal(recorded.length, 2 * before, entry + ": same key after a revision still records");
    h.set({ level: 8 });   // a settings write that changes the key
    h.G.store.rev++;
    h.rec[entry](car, { steer: 0 });
    assert.equal(recorded.length, 2 * before, entry + ": a changed key spoils the lap — nothing more is recorded");
  }
});

test("Time Trial separates identical setups by fitted vehicle and preserves prior F1 ghosts", () => {
  const { G, ctx, rec } = load();
  const saved = new Map(), board = new Map();
  function recorder() {
    let key;
    return { setTrack(_, k) { key = k; }, bestTime: () => saved.get(key) ?? Infinity, startLap() {} };
  }
  Object.assign(ctx.Ghost, recorder(), { track: () => "monza" });
  ctx.InputGhost = recorder();
  ctx.GameStore = { ttBoard: (_, k) => board.get(k) ?? [] };
  const f1 = rec.current();
  assert.equal(Object.hasOwn(JSON.parse(f1), "vehicle"), false);
  const times = { F1: 80, F2: 86, F3: 90, GT: 105 };
  for (const [id, time] of Object.entries(times)) {
    G.player.tyreBaseMods = { drive: { id } };
    const key = rec.begin();
    if (id === "F1") assert.equal(key, f1);
    else assert.equal(JSON.parse(key).vehicle, id);
    assert.equal(G.ttRecord, Infinity);
    assert.equal(ctx.Ghost.bestTime(), Infinity);
    assert.equal(ctx.InputGhost.bestTime(), Infinity);
    const old = JSON.stringify({ ...rec.config(), tyreWear: "light" });
    saved.set(old, time);
    board.set(key, [{ t: time }]);
  }
  for (const [id, time] of Object.entries(times)) {
    G.player.tyreBaseMods = id === "F1" ? {} : { drive: { id } };
    rec.begin();
    assert.equal(G.ttRecord, time);
    assert.equal(ctx.Ghost.bestTime(), time);
    assert.equal(ctx.InputGhost.bestTime(), time);
    assert.equal(rec.board("monza")[0].t, time);
    assert.equal(rec.matchesContext(f1), id === "F1");
  }
  G.player.tyreBaseMods = { drive: { id: "F3" } };
  assert.equal(rec.accept(), false, "a mid-lap powertrain change invalidates the old class");
});
