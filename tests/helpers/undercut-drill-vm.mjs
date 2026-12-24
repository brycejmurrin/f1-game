/* undercut-drill-vm.mjs — the LEARN pit duel (js/learn-drills/undercut.js) in the real game VM, the offered calls played (#14721).
 *
 *   const d = await pitDuel("pit-duel");   // boot, launch, first decision card
 *   d.offers();                            // what each card of the window offers, no round run: [{ lap, box, copy }]
 *   d.box(7);                              // one played call: { lap, medal, best, margins, stops, rivalStops, shown }
 *   d.sweep();                             // every BOX on offer, played (30 to 60 s of CPU per lap)
 *   medalCases("pit-duel");                // { gold, otherTeam }: the test bodies of tests/unit/drill-pit-duel-medals-*-vm.test.mjs
 *
 * Live circuits by default, unlike the other drill helpers: the medals have to be there on the Monza the player gets
 * (drill-pit-duel-vm.test.mjs runs the frozen one).
 *
 * The seat is the shipped default; `storage` ({ team, difficulty }) picks another, and must not change which call wins gold.
 *
 * CLI: `node tests/helpers/undercut-drill-vm.mjs <id> ['{"gap":1}' …]` prints the sweep; each JSON argument is laid over
 * the scenario in turn and the round is staged again (the way to look for a gap, wear or tyre that a real call wins). */
import assert from "node:assert/strict";
import vm from "node:vm";
import { Worker, parentPort, workerData } from "node:worker_threads";
import { bootDrill } from "./drill-boot.mjs";
import { isMain } from "../../tools/lib/is-main.mjs";

export async function pitDuel(id, { live = true, storage } = {}) {
  const { G, g } = await bootDrill(id, { game: { carMeshes: false, live, seat: "shipped", storage }, headless: false });
  const drill = vm.runInContext("UndercutDrill", g.ctx), sim = vm.runInContext("SimDrill", g.ctx);
  sim.sync(true);
  await g.settleAsync(() => drill.state().phase !== "loading");
  const scenario = drill.SCENARIOS.find((s) => s.id === id);

  /** The round from its start, on its first decision card. */
  function card() {
    const s = drill.state().phase === "measuring" ? drill.drain() : (g.apex.drillRetry(), drill.drain());
    if (s.phase !== "decide") throw new Error("undercut-drill-vm: " + id + " never reached the card: " + (s.why || s.phase));
    return s;
  }
  const offered = () => g.ctx.document.getElementById("sim-drill").children.map((el) => el.dataset?.simKey).filter(Boolean);

  const stay = () => { if (!drill.choose("stay")) throw new Error("undercut-drill-vm: STAY refused"); };

  /** What each decision card of the window offers, read by STAYing to the last one: [{ lap, box, copy }], copy = the lap a
   *  COPY there stops on, or null. No round is run. */
  function offers() {
    card();
    for (const rows = []; ; stay()) {
      const keys = offered(), { lap, copyLap } = drill.state();
      rows.push({ lap, box: keys.includes("b"), copy: keys.includes("c") ? copyLap : null });
      if (!keys.includes("s")) return rows;
    }
  }

  /** The round that BOX on `lap` runs, from the card on screen when it is not past that lap (a new card costs a scouting run). */
  function box(lap) {
    if (drill.state().phase !== "decide" || drill.state().lap > lap) card();
    while (drill.state().lap < lap) stay();
    drill.choose("box");
    const s = drill.drain();
    if (s.phase !== "result") throw new Error("undercut-drill-vm: " + id + " BOX L" + lap + " did not finish: " + (s.why || s.phase));
    const { medal, best, outcomes } = s.result;
    const of = (f) => Object.fromEntries(Object.entries(outcomes).map(([k, o]) => [k, o[f]]));
    return { lap, medal, best, margins: of("margin"), stops: of("stop"), rivalStops: of("rivalStop"), shown: sim.shown() };
  }

  /** Every BOX on offer. COPY needs no round of its own: a round is a pure function of the lap the call stops on, and
   *  choose() maps COPY to BOX on copyLap. */
  const sweep = () => offers().map((o) => box(o.lap));
  return { G, g, drill, sim, scenario, card, offers, box, sweep, close: () => g.close() };
}

/** Boot `id` in a worker thread, play BOX on `lap` and quit: { offers (null for lap 5), call, team, difficulty }. */
const play = (id, lap, storage) => new Promise((resolve, reject) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { pitDuelPlay: { id, lap, storage } } });
  w.once("message", resolve).once("error", reject).once("exit", (code) => reject(new Error(`undercut-drill-vm: ${id} BOX L${lap} worker exited ${code} without a result`)));
});

/** The medal contract of one scenario (#14721): the best offered call must earn gold, and a worse one less: a medal no
 *  call can win teaches nothing. One scenario per test file and its three rounds side by side: the merge train gives each
 *  changed unit file 180 s, and a round is 30 to 60 s of simulation. The file calls test() itself: the runner books a
 *  case to the file that declares it, and file-verdict-reporter.mjs fails a test file with none. */
export function medalCases(id) {
  // Laps 5 and 7 only. The lap 5 round runs lap 6 too and ranks them; the lap 7 round is the worse call.
  const plays = [play(id, 5), play(id, 7), play(id, 5, { team: 9, difficulty: "easy" })];
  for (const p of plays) p.catch(() => {});   // reported by the case that awaits it

  async function gold() {
    const [{ call: first }, { offers, call: last }] = await Promise.all(plays.slice(0, 2));
    assert.deepEqual(offers.map((o) => o.box && o.lap), [5, 6, 7], "BOX is offered on every lap of the window");
    // Each round is scored two laps after its own stop, so margins compare within a round, not between rounds: the best
    // offered call is the lap the first card's round ranks best.
    const bestLap = first.stops[first.best], top = bestLap === 5 ? first : (await play(id, bestLap)).call;
    const table = JSON.stringify([first, last, top]);
    assert.equal(top.medal, 3, "the best offered call earns gold: " + table);
    assert.ok(top.margins.chosen > 0 && top.stops.chosen != null && top.rivalStops.chosen != null, "gold is a pass with both stops made: " + table);
    assert.ok(last.medal < 3, "a worse call earns less: " + table);
    // Laps 4 and 8 are run and shown, but were never calls: the card has to say so.
    for (const [{ shown }, run] of [[first, 4], [last, 8]])
      assert.ok(shown.includes("Lap " + run + " (not one of your calls): "), "the card marks the lap " + run + " run: " + shown);
    // The medal is measured only against stops the card offers: laps 5 to 7, never a run that has not stopped.
    for (const c of [first, last, top]) assert.ok(c.stops[c.best] >= 5 && c.stops[c.best] <= 7, "the best call is one on offer: " + table);
  }

  // The cars used to be the player's own team's: the call that won gold in one team's car won bronze in another's. Aston
  // Martin is a slow team with its pit box past the line; the drill stages the same cars and difficulty for every player.
  async function otherTeam() {
    const { call, team, difficulty } = await plays[2];
    assert.equal(team, "astonmartin", "the player's team is seated");
    assert.equal(call.medal, 3, JSON.stringify(call));
    assert.equal(call.stops.chosen, 5, "the stop is the lap you called, not the lap the box is on");
    assert.equal(difficulty, "easy", "the player's difficulty comes back when the drill ends");
  }
  return { gold, otherTeam };
}

if (workerData?.pitDuelPlay) {
  const { id, lap, storage } = workerData.pitDuelPlay, d = await pitDuel(id, { storage });
  try {
    // Lap 5's card comes first, so only a later lap reads the offers on its way there: one scouting run either way.
    const team = d.G.cars[0].team.id, offers = lap === 5 ? null : d.offers(), call = d.box(lap);
    d.G.quitToMenu();
    parentPort.postMessage({ offers, call, team, difficulty: d.G.difficulty });
  } finally { d.close(); }
}

if (isMain(import.meta.url)) {
  const [id, ...overlays] = process.argv.slice(2);
  const d = await pitDuel(id);
  const row = (o) => Object.values(o).map((v) => v ?? "-").join(" / ");
  const shipped = { ...d.scenario };
  try {
    for (const text of overlays.length ? overlays : ["{}"]) {
      Object.assign(d.scenario, shipped, JSON.parse(text));
      console.log(id + " " + text);
      try {
        for (const c of d.sweep())
          console.log(`  BOX L${c.lap}: medal ${c.medal}, best ${c.best} | ${row(c.margins)} | you ${row(c.stops)} | rival ${row(c.rivalStops)}`);
      } catch (e) { console.log("  " + e.message); }
    }
  } finally { d.close(); }
}
