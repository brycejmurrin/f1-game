/* drill-class-vm.mjs — the F2, F3 and GT medal cutoffs of the Charge and Tyre heat drills (#14699). F1's cutoffs are
 * charge-drill-vm.mjs's and tyre-heat-drill-vm.mjs's own; a slower class gets F1's, scaled by what the same reference
 * driver does in that class:
 *
 *   charge      F1 cutoff x (class lap mean / F1 lap mean), the line driver (drill-pursuit.mjs createLineInput) at
 *               CHARGE_PUSH in both. The ratio hardly moves with the push (F3: 0.888 at 1.5, 0.885 at 1.7 and 2.1).
 *   tyre-heat   F1 cutoff x (best clean share in the class / F1's gold, its own best clean share), over HEAT_SWEEP:
 *               the centreline driver at a pace, and the line driver at a push.
 *   Both floored to 0.1.
 *
 * Writer: `node tests/helpers/drill-class-vm.mjs --write` (about 15 min) into tests/data/learn-drill-refs.json "classes". */
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { REFS, writeRefs } from "./drill-boot.mjs";
import { chargeDrill } from "./charge-drill-vm.mjs";
import { thermalDrill } from "./tyre-heat-drill-vm.mjs";
import { createLineInput, createPursuitInput } from "./drill-pursuit.mjs";
import { isMain } from "../../tools/lib/is-main.mjs";

export const CLASSES = ["F2", "F3", "GT"];
export const CHARGE_PUSH = 1.7;
/** [driver, value] rows; a class's grid sits round the fastest value it holds without leaving the track. */
export const HEAT_SWEEP = {
  F2: [["centre", 1.13], ["centre", 1.12], ["centre", 1.11], ["line", 1.7], ["line", 1.75], ["line", 1.8]],
  F3: [["centre", 0.98], ["centre", 0.97], ["centre", 0.96], ["line", 1.7], ["line", 1.75], ["line", 1.8], ["line", 1.85]],
  GT: [["centre", 0.7], ["line", 1.6], ["line", 1.65], ["line", 1.7], ["line", 1.75], ["line", 1.8], ["line", 1.85]],
};

const scale = (tiers, k) => Object.fromEntries(["bronze", "silver", "gold"].map((m) => [m, Math.floor(tiers[m] * k * 10 + 1e-9) / 10]));
export const chargeClassTiers = (f1Tiers, f1Kmh, kmh) => scale(f1Tiers, kmh / f1Kmh);
export const heatClassTiers = (f1Tiers, runs) => scale(f1Tiers, Math.max(...runs.filter((r) => r.clean).map((r) => r.value)) / f1Tiers.gold);

/** drive(driver, value): one run of a booted charge or tyre-heat drill, the host's result (null: none in maxS). */
export function classDriver({ g, G, host }) {
  const mods = vm.runInContext("({ Tracks, TrackLine, DrivingLine, PhysicsConsts })", g.ctx);
  const inputs = { line: createLineInput(G, mods), centre: createPursuitInput(G, mods.Tracks) };
  return function drive(driver, value, maxS = 250) {
    const attempt = host.state().attempt;
    for (let i = 0; i < 60 * maxS; i++) {
      g.apex.act(inputs[driver](value), 1 / 60, 1);
      if (host.state() && host.state().attempt > attempt) return host.lastResult();
    }
    return null;
  };
}

async function sweep(boot, cls, rows) {
  const run = await boot({ cls }), drive = classDriver(run), out = [];
  try {
    for (const [k, [driver, value]] of rows.entries()) {
      if (k && !run.retry()) throw new Error("retry refused before " + driver + " " + value);
      const r = drive(driver, value);
      if (!r) throw new Error(cls + ": no finish, " + driver + " " + value);
      out.push({ driver, at: value, value: r.kmh ?? r.value, clean: r.clean, reason: r.reason });
      console.log(cls, JSON.stringify(out.at(-1)));
    }
  } finally { run.close(); }
  return out;
}

if (isMain(import.meta.url) && process.argv.includes("--write")) {
  const refs = JSON.parse(readFileSync(REFS, "utf8"));
  const lap = async (cls) => (await sweep(chargeDrill, cls, [["line", CHARGE_PUSH]]))[0];
  const f1 = await lap("F1"), charge = { F1: { run: f1 } }, heat = {};
  for (const cls of CLASSES) {
    const run = await lap(cls), runs = await sweep(thermalDrill, cls, HEAT_SWEEP[cls]);
    charge[cls] = { run, tiers: chargeClassTiers(refs.charge.tiers, f1.value, run.value) };
    heat[cls] = { runs, tiers: heatClassTiers(refs["tyre-heat"].tiers, runs) };
  }
  writeRefs("classes", {
    how: "node tests/helpers/drill-class-vm.mjs --write: Charge and Tyre heat in F2, F3 and GT cars with the reference drivers of tests/helpers/drill-pursuit.mjs",
    rule: "charge: F1 cutoff x class lap mean / F1 lap mean, the line driver at one push; tyre-heat: F1 cutoff x best clean share / F1's gold; floored to 0.1",
    charge, "tyre-heat": heat,
  });
  console.log(JSON.stringify({ charge, heat }, (k, v) => (k === "runs" ? undefined : v), 1));
}
