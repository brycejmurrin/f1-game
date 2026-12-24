/* stint-drill-vm.mjs — LEARN's STINT: TWO CURVES drill (js/learn-drills/stint.js, #6559 step 16) in the real game VM,
 * through game.js's own host (__apex.drillLaunch). SimDrill.sync(true): each round's three DrillFork branches run in
 * one drain() call instead of frame slices.
 *
 *   const d = await stintDrill();                 // boot, launch, round 1 on the decision card
 *   const f = await stintDrill({ failLoadOnce: true });   // the DrillFork load fails once: on the failure card
 *   const r = d.play([{ fuel: -0.1, wear: 1, crossing: null }, …]);   // three predictions, null = no crossing
 *
 * Writer: `node tests/helpers/stint-drill-vm.mjs --write` plays every round once and writes each round's three
 * measured slopes into tests/data/learn-drill-refs.json "stint". */
import { REFS, bootDrill, writeRefs } from "./drill-boot.mjs";
import vm from "node:vm";
import { isMain } from "../../tools/lib/is-main.mjs";

export { REFS };

/** Wait out DrillFork's bundle load until the drill shows `phase`; false when it never does. `g` also fires the VM's
 *  queued timers each turn: ScriptLoader's retries wait on them, and the VM never runs them by itself. */
export async function settle(V, phase, g = null) {
  for (let i = 0; i < 50 && (!V.state() || V.state().phase !== phase); i++) {
    if (g) g.flushTimers();
    await new Promise((r) => setTimeout(r, 10));
  }
  return !!V.state() && V.state().phase === phase;
}

/** Every <script> injection of js/race/drill-fork.js errors, as a dropped fetch would (ScriptLoader's retries
 *  included), until the returned stop() (#11663 H1). ScriptLoader is frozen, so the seam is document.head. */
export function failForkLoad(g) {
  const head = g.ctx.document.head, append = head.appendChild;
  let failing = true;
  head.appendChild = function (el) {
    if (!failing || !el || el.tagName !== "SCRIPT" || String(el.src).indexOf("drill-fork") < 0) return append.call(this, el);
    setImmediate(() => { if (typeof el.onerror === "function") el.onerror({ type: "error" }); });
    return el;
  };
  return () => { failing = false; };
}

export async function stintDrill({ failLoadOnce = false, cls } = {}) {
  let before, stopFailing = null;
  const { g, G } = await bootDrill("stint", { cls, game: { carMeshes: false }, maxSteps: 900, headless: false,
    prep: (g) => { before = { tyreWear: g.G.raceTyreWear }; if (failLoadOnce) stopFailing = failForkLoad(g); } });
  const V = vm.runInContext("StintDrill", g.ctx), S = vm.runInContext("SimDrill", g.ctx);
  S.sync(true);
  const card = failLoadOnce ? "failed" : "decide";
  if (!(await settle(V, card, failLoadOnce ? g : null))) throw new Error("stint-drill-vm: no " + card + " card " + JSON.stringify(V.state()));
  if (stopFailing) stopFailing();   // the first load failed for good; the next one is real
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
  return { g, G, V, S, before, play, retry: () => g.apex.drillRetry().ok, settle: (phase) => settle(V, phase, g), close: () => g.close() };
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
