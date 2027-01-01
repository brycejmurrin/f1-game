/* run-it-back-vm.test.mjs — #16378 in the real game (Node VM): RUN IT BACK's grid, and the qualifier who takes a
 * new engine and starts last. Run: node --test tests/unit/run-it-back-vm.test.mjs
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame, settle } = require("../../tools/lib/game-vm.cjs");

const games = [];
after(() => games.forEach((g) => g.close()));
async function boot(opts = {}) {
  const g = await createGame({ track: "monza", carMeshes: false, search: "?seed=42", ...opts });
  games.push(g);
  const el = (id) => g.sandbox.document.getElementById(id);
  const grid = () => Array.from(g.G.cars).sort((a, b) => a.gridPos - b.gridPos).map((c) => c.driverId);
  const started = async (was) => assert.ok(await settle(() => g.G.cars !== was && /count|race/.test(g.G.state), 8000), "a new race started");
  // Finish in a made-up order: the reverse of the grid, with two retirements.
  const finish = () => {
    const field = Array.from(g.G.cars).sort((a, b) => b.gridPos - a.gridPos);
    const out = [field[2], field[6]];
    field.forEach((c, i) => { c.lap = g.G.lapsTarget; c.prog = 1e5 - i; c.best = 80 + i; c.finished = true; c.finishT = 300 + i; c.penalty = 0; });
    out.forEach((c, i) => { c.finished = false; c.finishT = 0; c.retired = true; c.dnf = "engine"; c.lap = 1; c.prog = 900 - i; });
    g.G.endRace();
    const order = Array.from(g.G.cars).sort((a, b) => a.finPos - b.finPos).map((c) => c.driverId);
    return { order, out: out.map((c) => c.driverId) };
  };
  return { ...g, el, grid, started, finish };
}

for (const rule of ["quali", "rev10", "tier", "random"]) test(`RUN IT BACK grids the finishing order; RESTART keeps it; RACE AGAIN drops it (${rule})`, async () => {
  const g = await boot({ storage: { raceGrid: rule } });
  let was = g.G.cars;
  if (rule === "quali" || rule === "rev10") {
    g.G.quitToMenu(); await g.G.startRace();
    assert.ok(await settle(() => !g.el("quali").hidden, 8000), "the qualifying sheet opened");
    g.el("q-sim").onclick(); was = g.G.cars; g.el("q-go").onclick();
    g.G.startRace();   // the flyby card holds the start on real timers; the sheet already handed the grid over
  } else g.apex.race("monza", "day", "dry", { grid: rule });
  await g.started(was);
  const first = g.grid();
  const { order, out } = g.finish();
  assert.deepEqual(order.slice(-2), out, "the retired cars are classified last");
  const btn = g.el("res-back"), me = g.G.player.driverId;
  assert.equal(btn.hidden, false, "the button is offered");
  assert.equal(btn.textContent, "RUN IT BACK · START P" + (order.indexOf(me) + 1));
  const stream = () => g.G.simSeed(undefined, true);
  was = g.G.cars; g.G.simSeed(7); btn.onclick(); await g.started(was);
  const spent = stream();
  assert.deepEqual(g.grid(), order, "every car starts where it finished");
  was = g.G.cars; g.el("pm-restart").onclick(); await g.started(was);
  assert.deepEqual(g.grid(), order, "RESTART keeps the grid");
  g.finish();
  was = g.G.cars; g.G.simSeed(7); g.el("res-next").onclick(); await g.started(was);
  assert.equal(stream(), spent, "both grids leave the random stream at the same point");
  if (rule !== "tier" && rule !== "random") assert.deepEqual(g.grid(), first, "RACE AGAIN is the qualifying grid again");
  else assert.notDeepEqual(g.grid(), order);
});

test("no RUN IT BACK after a friend race, a championship, a career, a daily, a time trial, a drill or a watched race", async () => {
  const g = await boot();
  const shows = (set) => {
    const undo = set() || (() => {});
    g.G.cars.forEach((c, i) => { c.finPos = i + 1; });
    try { g.finish(); } finally { undo(); }
    const btn = g.el("res-back"); return !!btn && !btn.hidden;
  };
  const again = async () => { const was = g.G.cars; g.G.quitToMenu(); g.apex.race("monza", "day", "dry"); await g.started(was); };
  const patch = (o, k, v) => () => { const was = o[k]; o[k] = v; return () => { o[k] = was; }; };
  assert.equal(shows(() => {}), true, "the control: a plain solo race offers it");
  const cases = {
    "friend, live": patch(g.G.netPlay, "active", () => true),
    "friend, last peer gone": patch(g.G.netPlay, "status", () => ({ active: true })),
    daily: patch(g.G.daily, "isActive", () => true),
    drill: () => { g.G.practice = true; },
    "time trial": () => { g.G.session = "tt"; return () => { g.G.session = "race"; }; },
    "watched or Data Hub race": patch(g.G.realRace, "status", () => ({ active: true, watch: true })),
  };
  for (const [name, set] of Object.entries(cases)) { await again(); assert.equal(shows(set), false, name); }
  for (const flow of ["season", "career"]) {
    await again();
    const fn = g.el("res-back"); fn.hidden = false;
    g.G.flow = flow;
    try { g.finish(); } catch (_) { /* no save behind this flow: the sheet still built or did not */ }
    assert.equal(fn.hidden, true, flow);
    g.G.flow = "gp";
  }
});
