#!/usr/bin/env node
/**
 * @doc One-parameter physics A/B (VM): player-dyn skidpad rows per value x CAR WEIGHT and a yaw/uF/uR/aF/aR delta table.
 * @skill tune-physics
 *
 * physics-ab-sweep.mjs — the understeer-recipe step 2 loop (tune-physics understeer-recipe.md, harness.md §Seeded
 * A/B) as a command. Each value gets a FRESH game (no state carry-over), `setPhysics({[param]: value})`, then
 * player-dyn's pinned `measure()`; the skidpad rows at vStd = v / pace <= --vmax are kept. The delta table compares
 * every value against the BASE value (the one nearest 1, or --base) at the same carWeight, v and steer, so a result
 * reads as a direction (yaw up, uF down), never a target magnitude.
 *
 *   node tools/check/physics-ab-sweep.mjs                                   # frontGrip 0.94,1,1.06 x weights 5,10
 *   node tools/check/physics-ab-sweep.mjs --param yawInertia --values 0.9,1,1.1 --weights 10
 *   node tools/check/physics-ab-sweep.mjs --param wheelbase --values 3.0,3.23,3.6 --base 3.23 --seat shipped --json
 *
 * setPhysics silently ignores a key it does not know (a typo would print an all-zero table and exit 0), so --param
 * must be one of SWEEP_KEYS, the numeric keys setPhysics honours (js/agent/apex.js; the unit test pins the list):
 * anything else exits 2 naming them. Non-finite values are refused by parseList and by the setter.
 */
import { createRequire } from "node:module";
import { isMain } from "../lib/is-main.mjs";
import { argReader } from "../lib/cli-args.mjs";

const HELP = `physics-ab-sweep — one setPhysics parameter, skidpad deltas vs a base value (Node VM)

  node tools/check/physics-ab-sweep.mjs [--param frontGrip] [--values 0.94,1,1.06] [--base 1]
        [--weights 5,10] [--seat pin|shipped] [--track monza] [--vmax 30] [--json]

  --param  a numeric setPhysics key (frontGrip, yawInertia, maxSlip, wheelbase, ...); an unknown one exits 2 listing them
  --vmax   keep skidpad rows with vStd = v / pace at or under this (30 = the slow blend rows)
  --json   {param, base, rows, deltas} (diffable)

Owned by tune-physics.`;

const FIELDS = ["yaw", "uF", "uR", "aF", "aR"];

/** The numeric keys setPhysics applies (its finite-check list in js/agent/apex.js); any other key is a silent no-op. */
export const SWEEP_KEYS = Object.freeze(["drift", "pace", "speedRef", "wheelbase", "expo", "maxSlip", "roadFollow",
  "playerGrip", "frontGrip", "yawDamp", "yawInertia", "maxTilt", "deadzone", "tiltCutoff"]);

/** null when setPhysics honours `param`, else the one-line refusal naming the honoured keys. */
export function paramError(param) {
  return SWEEP_KEYS.includes(param) ? null
    : `--param ${param} is not a setPhysics key (it would be ignored); honoured: ${SWEEP_KEYS.join(", ")}`;
}

/** "0.94,1,1.06" -> [0.94, 1, 1.06]; throws on an empty or non-numeric list. */
export function parseList(text, name) {
  const out = String(text || "").split(",").map((s) => s.trim()).filter(Boolean).map(Number);
  if (!out.length || out.some((v) => !Number.isFinite(v))) throw new Error(`--${name} wants numbers a,b,c; got ${text}`);
  return out;
}

/** The base value: --base when given (must be in values), else the value nearest 1. */
export function pickBase(values, base) {
  if (base != null) { if (!values.includes(base)) throw new Error(`--base ${base} is not in --values`); return base; }
  return values.reduce((b, v) => (Math.abs(v - 1) < Math.abs(b - 1) ? v : b), values[0]);
}

/** rows: [{carWeight, value, slow:[{v, steer, yaw, uF, ...}]}] -> per non-base row, the field deltas vs base at the same v+steer. */
export function deltaTable(rows, base) {
  const out = [];
  for (const r of rows) {
    if (r.value === base) continue;
    const ref = rows.find((x) => x.carWeight === r.carWeight && x.value === base);
    if (!ref) continue;
    for (const s of r.slow) {
      const b = ref.slow.find((x) => x.v === s.v && x.steer === s.steer);
      if (!b) continue;
      const d = { carWeight: r.carWeight, value: r.value, v: s.v, steer: s.steer };
      for (const k of FIELDS) d[k] = Number.isFinite(s[k]) && Number.isFinite(b[k]) ? +(s[k] - b[k]).toFixed(3) : null;
      out.push(d);
    }
  }
  return out;
}


async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const arg = argReader(argv, { prefix: "--", stop: "--" });
  const param = arg("param", "frontGrip");
  const bad = paramError(param);
  if (bad) { console.error(bad); process.exitCode = 2; return; }
  const values = parseList(arg("values", "0.94,1,1.06"), "values");
  const weights = parseList(arg("weights", "5,10"), "weights");
  const baseArg = arg("base", null);
  const base = pickBase(values, baseArg == null ? null : Number(baseArg));
  const seat = arg("seat", "pin"), track = arg("track", "monza"), vmax = Number(arg("vmax", 30));
  const require = createRequire(import.meta.url);
  const { createGame } = require("../lib/game-vm.cjs");
  const { measure } = await import("./player-dyn.mjs");
  const rows = [];
  for (const carWeight of weights) for (const value of values) {
    const g = await createGame({ track, seat, storage: { difficulty: "normal", autoThrottle: false, carWeight } });
    try {
      await g.race(track);
      const res = g.apex.setPhysics({ [param]: value });
      if (res && (res.rejected || res.error)) throw new Error(`setPhysics refused ${param}=${value}: ${JSON.stringify(res)}`);
      const pace = g.apex.tuning().pace;
      const slow = measure(g, 0).skidpad.filter((r) => r.v / pace <= vmax)
        .map(({ v, steer, yaw, aF, aR, uF, uR }) => ({ v, steer, yaw, aF, aR, uF, uR }));
      rows.push({ carWeight, value, pace, slow });
    } finally { g.close(); }
  }
  const deltas = deltaTable(rows, base);
  if (argv.includes("--json")) { console.log(JSON.stringify({ param, base, seat, track, vmax, rows, deltas }, null, 1)); return; }
  console.log(`${param}: values ${values.join(",")} vs base ${base}; weights ${weights.join(",")}; seat ${seat}; ${track}; vStd <= ${vmax}`);
  if (!deltas.length) { console.log("  no comparable rows (no skidpad row under --vmax, or only the base value)"); return; }
  console.log(`  ${"wt".padStart(3)} ${"value".padStart(6)} ${"v".padStart(4)} ${"steer".padStart(5)}  ${FIELDS.map((k) => ("d" + k).padStart(7)).join(" ")}`);
  for (const d of deltas)
    console.log(`  ${String(d.carWeight).padStart(3)} ${String(d.value).padStart(6)} ${String(d.v).padStart(4)} ${String(d.steer).padStart(5)}  ${FIELDS.map((k) => String(d[k]).padStart(7)).join(" ")}`);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error((e && e.stack) || e); process.exitCode = 1; });
