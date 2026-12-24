/* vsc-drill-vm.mjs — LEARN's VSC: BOX OR STAY drill (js/learn-drills/vsc.js, #6559 step 17) in the real game VM,
 * through game.js's own host (__apex.drillLaunch). SimDrill.sync(true): each round's two DrillFork branches run in
 * one drain() call instead of frame slices.
 *
 *   const d = await vscDrill();          // boot, launch, round 1 on the decision card
 *   const r = d.play(["box", "stay", "stay"]);   // three calls; returns the host's result
 *   d.retry();                           // RETRY: the three rounds again from the drill's start
 *
 * Writer: `node tests/helpers/vsc-drill-vm.mjs --write` plays all-BOX then all-STAY and writes every round's two
 * branch times into tests/data/learn-drill-refs.json "vsc". */
import { REFS, bootDrill, writeRefs } from "./drill-boot.mjs";
import vm from "node:vm";
import { isMain } from "../../tools/lib/is-main.mjs";
import { settle, failForkLoad } from "./stint-drill-vm.mjs";

export { REFS };

export async function vscDrill({ failLoadOnce = false, cls } = {}) {
  let before, stopFailing = null;
  const { g, G } = await bootDrill("vsc", { cls, game: { carMeshes: false }, maxSteps: 900, headless: false,
    prep: (g) => { before = { tyreWear: g.G.raceTyreWear }; if (failLoadOnce) stopFailing = failForkLoad(g); } });
  const V = vm.runInContext("VscDrill", g.ctx), S = vm.runInContext("SimDrill", g.ctx);
  S.sync(true);
  const card = failLoadOnce ? "failed" : "decide";
  if (!(await settle(V, card, failLoadOnce ? g : null))) throw new Error("vsc-drill-vm: no " + card + " card " + JSON.stringify(V.state()));
  if (stopFailing) stopFailing();   // the first load failed for good; the next one is real
  function play(picks) {
    const before = G.drills().lastResult();
    for (const p of picks) {
      if (!V.choose(p)) throw new Error("vsc-drill-vm: choose refused in " + JSON.stringify(V.state()));
      const st = V.drain();
      if (st.phase !== "result") throw new Error("vsc-drill-vm: round did not finish " + JSON.stringify(st));
      V.next();
    }
    const r = G.drills().lastResult();
    return r && r !== before ? r : null;
  }
  return { g, G, V, S, before, play, retry: () => g.apex.drillRetry().ok, settle: (phase) => settle(V, phase, g), close: () => g.close() };
}

if (isMain(import.meta.url) && process.argv.includes("--write")) {
  const d = await vscDrill();
  let box, stay;
  try {
    box = d.play(["box", "box", "box"]);
    if (!d.retry()) throw new Error("retry refused");
    stay = d.play(["stay", "stay", "stay"]);
  } finally { d.close(); }
  const rounds = box.rounds.map((x, k) => ({ id: x.id, box: x.box, stay: x.stay, best: x.best, boxPick: box.rounds[k].lost, stayPick: stay.rounds[k].lost }));
  const refs = writeRefs("vsc", {
    how: "node tests/helpers/vsc-drill-vm.mjs --write: the Red Bull Ring VSC drill, one boot, all-BOX then RETRY and all-STAY; each round's BOX and STAY branches run by DrillFork to the flag",
    metric: "your car's race time to the flag in each branch, s (js/learn-drills/vsc.js timeToFlag); a round is right when the pick is the faster branch",
    rule: "medals count right calls: bronze 1, silver 2, gold 3 (#6554 §1.4); deterministic, so no noise band (#6559 decision 4)",
    rounds,
    tiers: { bronze: 1, silver: 2, gold: 3 },
  });
  console.log(JSON.stringify(rounds));
}
