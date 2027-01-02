#!/usr/bin/env node
// lap-grade.cjs — the steepest road grades and the worst terrain-over-road on one circuit, in a Node VM.
// @doc Steepest-grade top N and worst terrain-over-road (`groundY().overRoad`) over a lap or a frac window; VM, no browser.
// @skill agent-view
//
// Replaces the two inline scripts agents re-typed (agent-view track-geometry.md §Whole-lap recipe and
// debug-tracks-sweeps.md §Terrain-over-road sweep) with one command and one lifecycle: the game is closed in
// `finally`, and a rejection sets exitCode 1 (the VM otherwise swallows it and exits 0 with no output).
//
//   node tools/track/lap-grade.cjs interlagos
//   node tools/track/lap-grade.cjs spa --window 0.13-0.18 --lats -12,-6,0,6,12
//   node tools/track/lap-grade.cjs monza --top 10 --steps 1000 --json
//
// Fracs are RACING fracs (`s = frac * total`, already past `_sceneryShift`). grade % = 100·slope/√(1−slope²), `+` is
// uphill in the driving direction; it is the BUILT road (SRTM bake + bumps + undulate), not the real circuit's figure.
// Default lats are -1, 0, +1 half-widths (`trackProfile().hw` at the sample); `--lats` takes metres instead.
// `overRoad > 0` is terrain above the banked surface (a defect); null where no terrain is sampled (across the carved road; street circuits can still have terrain off it).
"use strict";

const path = require("node:path");
const { operands, refuseExtra } = require("../lib/one-circuit.cjs");

const HELP = `lap-grade — steepest grades and worst terrain-over-road on one circuit (Node VM)

  node tools/track/lap-grade.cjs <id> [--window f0-f1] [--top 5] [--steps 500] [--lats m,m,..] [--json]

  --window  racing-frac range to scan (default the whole lap, 0-1)
  --top     how many steepest samples to print (default 5)
  --steps   groundY stations across the window (default 500)
  --lats    lateral offsets in metres (+right); default -hw, 0, +hw at each station

Owned by agent-view.`;

/** Grade in percent from trackProfile's slope (the tangent's Y component, sin of the pitch). */
function gradePct(slope) {
  const s = Math.max(-0.999999, Math.min(0.999999, Number(slope) || 0));
  return +(100 * s / Math.sqrt(1 - s * s)).toFixed(1);
}

/** "0.13-0.18" -> [0.13, 0.18]; null/empty -> [0, 1]. Throws on a malformed or inverted window. */
function parseWindow(text) {
  if (text == null || text === "") return [0, 1];
  const m = /^\s*([0-9.]+)\s*-\s*([0-9.]+)\s*$/.exec(String(text));
  if (!m) throw new Error(`--window wants f0-f1 (e.g. 0.13-0.18), got ${text}`);
  const a = +m[1], b = +m[2];
  if (!(a >= 0 && b <= 1 && a < b)) throw new Error(`--window ${text}: need 0 <= f0 < f1 <= 1`);
  return [a, b];
}

/** The `top` steepest profile samples inside [f0, f1], by |grade|. */
function steepest(profile, total, win, top) {
  const [f0, f1] = win;
  return profile
    .filter((q) => q && q.frac >= f0 && q.frac <= f1)
    .map((q) => ({ frac: +q.frac.toFixed(4), m: Math.round(q.frac * total), pct: gradePct(q.slope) }))
    .sort((x, y) => Math.abs(y.pct) - Math.abs(x.pct))
    .slice(0, top);
}

/** Worst overRoad over `steps` stations in the window. `ground(frac, latM)` is `__apex.groundY`; `hwAt(frac)` the
 *  half-width; `lats` metres, or null for -hw/0/+hw. Returns null when nothing sampled terrain. */
function worstOverRoad(ground, hwAt, win, steps, lats) {
  const [f0, f1] = win;
  let worst = null;
  for (let i = 0; i <= steps; i++) {
    const f = f0 + (f1 - f0) * (i / steps);
    const hw = hwAt(f);
    const offsets = lats || [-hw, 0, hw];
    for (const lat of offsets) {
      const r = ground(f % 1, lat);
      if (!r || r.overRoad == null || !Number.isFinite(r.overRoad)) continue;
      if (!worst || r.overRoad > worst.overRoad) worst = { frac: +f.toFixed(4), latM: +lat.toFixed(2), overRoad: +r.overRoad.toFixed(3) };
    }
  }
  return worst;
}

function flagValue(argv, name, dflt) {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : dflt;
}

async function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const values = ["--window", "--top", "--steps", "--lats"];
  refuseExtra("lap-grade", argv, { values, all: false });
  const id = operands(argv, values)[0];
  if (!id) throw new Error("lap-grade: name a circuit id (see --help)");
  const win = parseWindow(flagValue(argv, "window", null));
  const top = Math.max(1, +flagValue(argv, "top", 5) || 5);
  const steps = Math.max(10, +flagValue(argv, "steps", 500) || 500);
  const latsArg = flagValue(argv, "lats", null);
  const lats = latsArg ? latsArg.split(",").map(Number).filter(Number.isFinite) : null;
  const { createGame } = require(path.join(__dirname, "..", "lib", "game-vm.cjs"));
  let g;
  try {
    g = await createGame({ track: id });
    const a = g.apex;
    const N = 1000;
    const profile = a.trackProfile(N);
    const total = a.info().total;
    const hwAt = (f) => { const q = profile[Math.min(N - 1, Math.floor((f % 1) * N))]; return (q && q.hw) || 6; };
    const out = {
      id, window: win, totalM: Math.round(total),
      steepest: steepest(profile, total, win, top),
      worstOverRoad: worstOverRoad((f, lat) => a.groundY(f, lat), hwAt, win, steps, lats),
    };
    if (out.worstOverRoad) out.worstOverRoad.m = Math.round(out.worstOverRoad.frac * total);
    if (argv.includes("--json")) { console.log(JSON.stringify(out, null, 2)); return; }
    console.log(`${id}  ${out.totalM} m  window ${win[0]}-${win[1]}  (racing fracs; + = uphill)`);
    for (const s of out.steepest) console.log(`  ${String(s.pct).padStart(6)} %  frac ${s.frac.toFixed(4)}  ${s.m} m`);
    const w = out.worstOverRoad;
    console.log(w ? `  worst overRoad ${w.overRoad} m at frac ${w.frac} (${w.m} m), lat ${w.latM} m${w.overRoad > 0 ? "  DEFECT: terrain above road" : ""}`
      : "  overRoad: no terrain sampled (street circuit or no ribbon)");
  } finally { if (g) g.close(); }
}

module.exports = { gradePct, parseWindow, steepest, worstOverRoad };

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${(e && e.stack) || e}\n`); process.exitCode = 1; });
}
