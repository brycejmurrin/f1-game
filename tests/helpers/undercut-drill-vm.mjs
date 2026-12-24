/* undercut-drill-vm.mjs — the LEARN pit duel (js/learn-drills/undercut.js) in the real game VM, every offered call played (#14721).
 *
 *   const d = await pitDuel("pit-duel");   // boot, launch, first decision card
 *   const calls = d.sweep();               // each call the card offers: [{ stays, pick, lap, medal, best, margins, stops, rivalStops, shown }]
 *
 * Live circuits by default, unlike the other drill helpers: the medals have to be there on the Monza the player gets
 * (drill-pit-duel-vm.test.mjs runs the frozen one).
 *
 * The seat is the shipped default; `storage` ({ team, difficulty }) picks another, and must not change which call wins gold.
 *
 * CLI: `node tests/helpers/undercut-drill-vm.mjs <id> ['{"gap":1}' …]` prints the sweep; each JSON argument is laid over
 * the scenario in turn and the round is staged again (the way to look for a gap, wear or tyre that a real call wins). */
import vm from "node:vm";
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

  /** Every BOX and COPY the card offers, after each number of STAYs it allows. A round is a pure function of the lap the
   *  call stops on (choose() maps COPY to copyLap), so a second call for a lap already run reuses that run's numbers. */
  function sweep() {
    const calls = [], byLap = new Map();
    for (let stays = 0, more = true; more; stays++) {
      const open = () => { card(); for (let i = 0; i < stays; i++) if (!drill.choose("stay")) throw new Error("undercut-drill-vm: STAY refused"); };
      open();
      const keys = offered();
      more = keys.includes("s");
      for (const [key, pick] of [["b", "box"], ["c", "copy"]]) {
        if (!keys.includes(key)) continue;
        const { lap: now, copyLap } = drill.state(), had = byLap.get(pick === "copy" ? copyLap : now);
        if (had) { calls.push({ ...had, stays, pick }); continue; }
        if (drill.state().phase !== "decide") open();
        drill.choose(pick);
        const s = drill.drain();
        if (s.phase !== "result") throw new Error("undercut-drill-vm: " + id + " " + pick + " did not finish: " + (s.why || s.phase));
        const { lap, medal, best, outcomes } = s.result;
        const of = (f) => Object.fromEntries(Object.entries(outcomes).map(([k, o]) => [k, o[f]]));
        const call = { stays, pick, lap, medal, best, margins: of("margin"), stops: of("stop"), rivalStops: of("rivalStop"), shown: sim.shown() };
        byLap.set(lap, call);
        calls.push(call);
      }
    }
    return calls;
  }
  return { G, g, drill, sim, scenario, card, sweep, close: () => g.close() };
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
          console.log(`  ${c.stays} stay, ${c.pick} L${c.lap}: medal ${c.medal}, best ${c.best} | ${row(c.margins)} | you ${row(c.stops)} | rival ${row(c.rivalStops)}`);
      } catch (e) { console.log("  " + e.message); }
    }
  } finally { d.close(); }
}
