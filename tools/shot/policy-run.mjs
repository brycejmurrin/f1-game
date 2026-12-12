#!/usr/bin/env node
// policy-run — drive the player with the agent-view CAP starter policy until terminal(), a lap count or a time cap.
// @doc Closed-loop policy runner (VM): seeded reset, world() → act() until done; prints off-track entries, laps, cuts.
// @skill agent-view
//
// Replaces the ~50-line inline driving recipe (agent-view surface.md §starter policy, state.md §No browser) that
// agents re-type and re-tune per circuit. The policy is the documented one: a FLAT speed cap (`--cap`, m/s), heading
// and lateral recentring, early braking for the next corner, an off-track crawl, and brake gated above 3 m/s (below
// that brake reverses). It is a starting point, not a controller: tune `--cap` per circuit and quote seed, start
// frac, cap and the terminal reason with any number.
//
//   node tools/shot/policy-run.mjs monza
//   node tools/shot/policy-run.mjs suzuka --seed 1 --cap 30 --seconds 240 --laps 2
//   node tools/shot/policy-run.mjs monza --frac 0.97 --speed 30 --json
//
// Sectors and lap times fill only once lap >= 1 (start near 0.97 and cross the line); a track-limit cut deletes that
// lap's time. `seconds` is SIM time, stepped 6 ticks of 1/60 s per decision.

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HELP = `policy-run — CAP starter policy driven until terminal() / laps / time (Node VM)

  node tools/shot/policy-run.mjs <track> [--seed 1] [--cap 33] [--frac 0.97] [--speed 30]
                                 [--seconds 180] [--laps 1] [--every 6] [--json]

  --cap      flat speed governor in m/s (33 = 119 kph, tuned on Monza)
  --laps     stop after this many completed laps (0 = run until --seconds or terminal)
  --every    ticks per decision (1/60 s each)

Owned by agent-view.`;

/** The agent-view starter policy (surface.md), pure: brief world -> input. */
export function capPolicy(w, cap = 33) {
  const e = w.ego, nc = w.nextCorner;
  const off = Math.abs(e.lateralM) > (e.halfWidthM || 6);
  let steer = -e.headingErrDeg * 0.045 - e.lateralM * (off ? 0.12 : 0.045);
  steer = Math.max(-1, Math.min(1, steer));
  const tgt = nc ? (nc.apexSpeedKph / 3.6) * 0.5 : 40;
  const hot = !!nc && e.speed > tgt && nc.distM < nc.suggestBrakeM * 6.0;
  const braking = hot || e.speed > cap;
  return { steer, throttle: off ? e.speed < 15 : !braking, brake: braking && !off && e.speed > 3 };
}

/** Running tally over brief-world samples: off-track entries, top speed, laps, cuts. */
export function createTally() {
  // lapBase is the lap at the FIRST line crossing: the run up to it is an out-lap, so `--laps 1` is one full lap.
  const t = { samples: 0, offTrackEntries: 0, offTrackS: 0, topKph: 0, startLap: null, lapBase: null, lap: null, cuts: 0, firstOff: null };
  let wasOn = true;
  return {
    sample(ego, dt) {
      t.samples++;
      if (t.startLap == null) t.startLap = ego.lap;
      t.lap = ego.lap;
      if (t.lapBase == null && ego.lap !== t.startLap) t.lapBase = ego.lap;
      t.topKph = Math.max(t.topKph, ego.speedKph || 0);
      t.cuts = (ego.penalties && ego.penalties.cuts) || t.cuts;
      const on = ego.onTrack !== false;
      if (!on) t.offTrackS += dt;
      if (wasOn && !on) { t.offTrackEntries++; if (!t.firstOff) t.firstOff = { s: ego.s, frac: ego.frac }; }
      wasOn = on;
    },
    lapsDone() { return t.lapBase == null ? 0 : t.lap - t.lapBase; },
    report() { return { ...t, lapsDone: this.lapsDone(), offTrackS: +t.offTrackS.toFixed(2) }; },
  };
}

function num(argv, name, dflt) {
  const i = argv.indexOf(`--${name}`);
  const v = i >= 0 ? Number(argv[i + 1]) : NaN;
  return Number.isFinite(v) ? v : dflt;
}

async function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const track = argv[0];
  const seed = num(argv, "seed", 1), cap = num(argv, "cap", 33), frac = num(argv, "frac", 0.97);
  const speed = num(argv, "speed", 30), seconds = num(argv, "seconds", 180), laps = num(argv, "laps", 1);
  const every = Math.max(1, Math.round(num(argv, "every", 6)));
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const { createGame } = createRequire(import.meta.url)(path.join(ROOT, "tools/lib/game-vm.cjs"));
  const g = await createGame({ track, search: `?seed=${seed}` });
  try {
    const a = g.apex;
    a.headless(true);
    a.reset(frac, speed, 0);
    const dt = 1 / 60, tally = createTally();
    let simS = 0, term = { done: false };
    while (simS < seconds) {
      const w = a.world({ detail: "brief" });
      if (!w || !w.ego) throw new Error("policy-run: world().ego is null (player not placed)");
      tally.sample(w.ego, every * dt);
      if (laps > 0 && tally.lapsDone() >= laps) break;
      a.act(capPolicy(w, cap), dt, every);
      simS += every * dt;
      term = a.terminal() || term;
      if (term.done) break;
    }
    const hist = typeof a.lapHistory === "function" ? a.lapHistory() : null;
    const out = { track, seed, cap, frac, speed, simS: +simS.toFixed(1), terminal: term, ...tally.report(), best: hist ? hist.best : null };
    if (argv.includes("--json")) { console.log(JSON.stringify(out, null, 2)); return; }
    console.log(`${track} seed ${seed} cap ${cap} m/s from frac ${frac}: ${out.simS} s sim, laps ${out.lapsDone}, ` +
      `terminal ${term.done ? term.reason : "none"}`);
    console.log(`  off-track entries ${out.offTrackEntries} (${out.offTrackS} s), top ${out.topKph} kph, cuts ${out.cuts}` +
      `${out.firstOff ? `, first off at s=${out.firstOff.s} m` : ""}, best ${out.best == null ? "none" : out.best}`);
  } finally { g.close(); }
}

if (path.resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${(e && e.stack) || e}\n`); process.exitCode = 1; });
}
