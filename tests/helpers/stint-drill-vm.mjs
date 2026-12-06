/* stint-drill-vm.mjs — LEARN's STINT: TWO CURVES drill (js/learn-drills/stint.js, #6559 step 16) in the real game VM,
 * through game.js's own host (__apex.drillLaunch). SimDrill.sync(true): each round's three DrillFork branches run in
 * one drain() call instead of frame slices.
 *
 *   const d = await stintDrill();                 // boot, launch, round 1 on the decision card
 *   const r = d.play([{ fuel: -0.1, wear: 1, crossing: null }, …]);   // three predictions, null = no crossing
 *
 * Writer: `node tests/helpers/stint-drill-vm.mjs --write` plays every round once and writes each round's three
 * measured slopes into tests/data/learn-drill-refs.json "stint". */
import { REFS, bootDrill, writeRefs } from "./drill-boot.mjs";
import vm from "node:vm";
import { isMain } from "../../tools/lib/is-main.mjs";

export { REFS };

export async function stintDrill() {
  let before;
  const { g, G } = await bootDrill("stint", { game: { carMeshes: false }, maxSteps: 900, headless: false,
    prep: ({ G }) => { before = { tyreWear: G.raceTyreWear }; } });
  const V = vm.runInContext("StintDrill", g.ctx), S = vm.runInContext("SimDrill", g.ctx);
  S.sync(true);
  for (let i = 0; i < 50 && (!V.state() || V.state().phase !== "decide"); i++) await new Promise((r) => setTimeout(r, 10));   // DrillFork's bundle load
  if (!V.state() || V.state().phase !== "decide") throw new Error("stint-drill-vm: no decision card " + JSON.stringify(V.state()));
  function play(picks) {
    const before = G.drills().lastResult();
    for (const p of picks) {
      if (!V.choose(p)) throw new Error("stint-drill-vm: choose refused in " + JSON.stringify(V.state()));
      const st = V.drain();
      if (st.phase !== "result") throw new Error("stint-drill-vm: round did not finish " + JSON.stringify(st));
      V.next();
    }
    const r = G.drills().lastResult();
    return r && r !== before ? r : null;
  }
  return { g, G, V, S, before, play, retry: () => g.apex.drillRetry().ok, close: () => g.close() };
}

if (isMain(import.meta.url) && process.argv.includes("--write")) {
  const d = await stintDrill();
  let res;
  try { res = d.play(Array.from({ length: d.V.ROUNDS.length }, () => ({ fuel: 0, wear: 0, crossing: null }))); } finally { d.close(); }
  const rounds = res.rounds.map((x) => ({ id: x.id, best: x.best, real: x.real, wear: x.wear, fuel: x.fuel, crossing: x.crossing }));
  writeRefs("stint", {
    how: "node tests/helpers/stint-drill-vm.mjs --write: the stint drill, one boot, one call per round; each round's REAL, WEAR-ONLY (tank held) and FUEL-ONLY (set frozen) branches run by DrillFork over the 10-lap stint",
    metric: "least-squares slope of your car's lap times, s/lap, laps 2-10 of each branch, and the lap where tyre loss overtakes fuel gain relative to lap 2",
    rule: "bronze for the right signs, silver within 50% and two laps, gold within 25% and one lap, on every compound",
    rounds,
    tiers: { bronze: 1, silver: 2, gold: 3 },
  });
  console.log(JSON.stringify(res.rounds, null, 1));
}
