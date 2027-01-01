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
  let quali, openQuali;   // the model's instance and the sheet's opener: game.js keeps both off G
  const onEval = (rel, ctx) => {
    if (/race-settings\.js$/.test(rel)) {
      const { create: make } = ctx.RaceSettings;
      ctx.RaceSettings = Object.freeze({ ...ctx.RaceSettings, create: (...a) => { openQuali = a.find((x) => x?.openQuali)?.openQuali; return make(...a); } });
    }
    if (!/quali-model\.js$/.test(rel)) return;
    const { create } = ctx.Quali;
    ctx.Quali = Object.freeze({ ...ctx.Quali, create: (...a) => (quali = create(...a)) });
  };
  const g = await createGame({ track: "monza", carMeshes: false, search: "?seed=42", onEval, ...opts });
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
  return { ...g, el, grid, started, finish, quali, openQuali };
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

// ---- A FAST CAR STARTS LAST --------------------------------------------------------------------------------------
const shared = boot({ storage: { raceGrid: "quali", raceLaps: 5 } });
/** Open the sheet on a seed; { note: who it names, rows: the classification's ids, el }. */
async function sheet(g, seed, set = () => {}) {
  g.G.quitToMenu(); g.G.flow = "gp"; g.G.session = "race"; g.G.raceGrid = "quali"; g.G.raceLaps = 5; g.G.duel = false; g.G.lastOut = false;
  g.G.simSeed(seed); g.G.raceRound = 0; set();
  await g.G.startRace();
  assert.ok(await settle(() => !g.el("quali").hidden, 8000), "the sheet opened");
  const c = Array.from(g.G.cars).find((x) => x.newEngine);
  return { id: c ? c.driverId : "", note: !!g.el("q-table").children.find((x) => x.id === "q-engine") };
}
async function toGrid(g) {
  const was = g.G.cars; g.el("q-go").onclick(); g.G.startRace(); await g.started(was);
  return g.grid();
}

test("about one qualifying session in four sends one of the four quickest AI drivers to the back, the same one for the same seed", async () => {
  const g = await shared, hits = new Map();
  let n = 0;
  for (let seed = 1; seed <= 240; seed++) {
    const s = await sheet(g, seed);
    assert.equal(s.note, !!s.id, "the sheet says so exactly when there is one");
    if (!s.id) continue;
    n++;
    const ai = Array.from(g.quali.results()).filter((r) => !r.isPlayer).map((r) => r.driverId);
    const at = ai.indexOf(s.id);
    assert.ok(at >= 0 && at < 4, "seed " + seed + ": AI qualifier " + (at + 1));
    hits.set(seed, s.id);
  }
  assert.ok(n >= 42 && n <= 78, n + " of 240 (a quarter is 60)");
  for (const [seed, id] of [...hits].slice(0, 5)) assert.equal((await sheet(g, seed)).id, id, "seed " + seed + " again");
});

const seedWith = async (g, want) => { for (let s = 1; s < 60; s++) if (!!(await sheet(g, s)).id === want) return s; throw new Error("no seed"); };

test("the grid and the sheet agree, RESTART and RACE AGAIN keep it, and the player's result never moves the pick", async () => {
  const g = await shared, seed = await seedWith(g, true);
  const picks = [];
  for (const mine of [0, 60, 300]) {   // simulated, on pole, last
    const s = await sheet(g, seed); picks.push(s.id);
    g.el("q-sim").onclick();
    if (mine) { g.quali.simulate(mine); }
    const rows = Array.from(g.quali.results()).map((r) => r.driverId);
    const grid = await toGrid(g);
    assert.deepEqual(grid, rows.filter((id) => id !== s.id).concat(s.id), "qualifying order, the new engine last");
    if (!mine) assert.equal(g.el("q-go").dataset.startPosition, String(grid.indexOf(g.G.player.driverId) + 1));
    let was = g.G.cars; g.el("pm-restart").onclick(); await g.started(was);
    assert.deepEqual(g.grid(), grid, "RESTART");
    const { order } = g.finish();
    was = g.G.cars; g.el("res-next").onclick(); await g.started(was);
    assert.deepEqual(g.grid(), grid, "RACE AGAIN");
    g.finish();
    was = g.G.cars; g.el("res-back").onclick(); await g.started(was);
    assert.deepEqual(g.grid(), order, "RUN IT BACK has no new engine");
    assert.ok(!Array.from(g.G.cars).some((c) => c.newEngine));
  }
  assert.deepEqual(new Set(picks).size, 1, "the same pick whatever the player did: " + picks);
});

test("a driven qualifying lap the sheet opens on, quickest or slowest, leaves the pick alone", async () => {
  const g = await shared, seed = await seedWith(g, true), { id } = await sheet(g, seed), me = Array.from(g.G.cars).find((c) => c.isPlayer).driverId;
  for (const [lap, place] of [[60, 1], [300, g.G.cars.length]]) {
    g.quali.simulate(lap);
    await g.openQuali();   // begin() restores the driven order before the draw
    assert.equal(Array.from(g.quali.results()).findIndex((r) => r.driverId === me) + 1, place, "the sheet opened on the driven lap");
    assert.equal(Array.from(g.G.cars).find((c) => c.newEngine)?.driverId, id);
  }
});

test("no new engine in a short race, another grid rule, a duel, LAST OUT, a daily, a friend race or a championship", async () => {
  const g = await shared, seed = await seedWith(g, true), G = g.G;
  const off = async (name, set, undo = () => {}) => { try { assert.equal((await sheet(g, seed, set)).id, "", name); } finally { undo(); } };
  await off("4 laps", () => { G.raceLaps = 4; });
  await off("reversed top ten", () => { G.raceGrid = "rev10"; });
  await off("duel", () => { G.duel = true; }, () => { G.duel = false; });
  await off("LAST OUT", () => { G.lastOut = true; }, () => { G.lastOut = false; });
  const { isActive, current } = G.daily, status = G.netPlay.status;
  await off("daily", () => { G.daily.isActive = () => true; G.daily.current = () => ({ class: "open" }); }, () => { Object.assign(G.daily, { isActive, current }); });
  await off("friend", () => { G.netPlay.status = () => ({ active: true }); }, () => { G.netPlay.status = status; });
  assert.ok((await sheet(g, seed)).id, "the control");
});

test("a race without a new engine draws the same random stream as one with it", async () => {
  const g = await shared, spent = [];
  for (const want of [true, false]) {
    await sheet(g, await seedWith(g, want)); g.el("q-sim").onclick();
    g.G.simSeed(9); await toGrid(g); spent.push(g.G.simSeed(undefined, true));
  }
  assert.equal(spent[0], spent[1]);
});
