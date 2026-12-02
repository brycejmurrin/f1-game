/* ai-field-spread-vm.test.mjs — the AI field's race spread stays in a real-F1 band (#6564).
 *
 * Bryce (2026-11-25): "they still seem way more bunched up … the spread should
 * be larger". The calibration study (#6565, real 2026, 15 dry races) found the
 * AI field already AS WIDE as real F1 or wider in percent; what bunched it was
 * the RANDOM grid default (fast cars stuck behind slow ones). This pins the
 * shipped default (QUALIFYING; a scripted start grids on team tier, the proxy
 * for a qualifying order the VM does not drive) so
 * the field neither collapses into a train nor blows apart:
 *
 *   - lap 1: P10's gap to the leader (real median 6.5 s; ours runs ~2x on
 *     longer laps and a calm start, so the band is the measured one);
 *   - the flag: gaps grow with position (P2 <= P5 <= P10 <= last);
 *   - race pace by pace rank (median green lap vs the fastest): P10 and P20
 *     (real +1.89 % / +4.16 %);
 *   - teammates (real 0.39 %, worst pair 1.0 %), lap-time CV (real 0.95 %);
 *   - not processional: most cars finish somewhere other than their grid slot.
 *
 * Bands from tools/check/ai-spread.mjs on this tree (HARD, wear off, 5 laps):
 * bahrain/monza seeds 1-2 measured lap1 P10 11.5-13.1 s, flag last 44.7-49.2 s,
 * P10 pace 2.11-3.71 %, P20 5.58-7.03 %, teammates 0.67-1.49 %, lap CV
 * 0.49-0.97 %, moved 15-18 of 21. On the old RANDOM grid the same instrument read
 * teammates 1.43 % and lap CV 1.57 % (16-race medians), outside these bands.
 * #6575 (a chaser past 0.25 s no longer puts a car on its home lane) tightened
 * them: the same four races read lap1 P10 10.65-13.1 s, flag last 38.5-44.1 s,
 * P10 pace 2.18-2.93 %, P20 3.95-6.09 %, teammates 0.53-1.07 %, lap CV
 * 0.24-0.59 %, moved 14-17 (docs/notes/AI-FIELD-SPREAD-2026-11-26.md).
 * Deterministic per seed (sim time, fixed step).
 *
 * Teammate gap is the pool below, not each 5-lap seed (#7798, Bryce decision a).
 * Monza seed 1's 5-lap mean sat at 1.47 % on the #7155 ceiling of 1.5, so one
 * seed's noise decided the band. The ceiling stays 1.5. The pool is the
 * unweighted mean of mateGapPct.mean over bahrain and monza, seeds 1-4, 10 laps.
 *
 * Run: node --test tests/unit/ai-field-spread-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { raceSpread, summarize } from "../../tools/check/ai-spread.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const CASES = [["bahrain", 1], ["bahrain", 2], ["monza", 1], ["monza", 2]];

for (const [track, seed] of CASES) {
  test(`${track} seed ${seed}: the shipped-grid AI field spreads like a real race`, { timeout: 240_000 }, async () => {
    const s = summarize(await raceSpread({ track, laps: 5, seed, diff: "hard", wear: "off", storage: { raceGrid: null } }));
    if (process.env.APEX_PRINT_SPREAD) console.log("SPREAD " + JSON.stringify({ track, seed, laps: s.laps, lap1: s.lap1.p10, last: s.flag.last, p10: s.racePacePct.p10, p20: s.racePacePct.p20, mate: s.mateGapPct.mean, cv: s.lapCvMedPct, moved: s.moved }));
    const tag = JSON.stringify(s);
    assert.equal(s.laps, 5, tag);
    assert.ok(s.lap1.p10 >= 8 && s.lap1.p10 <= 14.5, `lap-1 P10 gap ${s.lap1.p10} s outside [8, 14.5] — ${tag}`);
    const f = s.flag;
    assert.ok(f.p2 <= f.p5 && f.p5 <= f.p10 && f.p10 <= f.last, `flag gaps grow with position — ${tag}`);
    assert.ok(f.last >= 25 && f.last <= 60, `P1 to last ${f.last} s outside [25, 60] — ${tag}`);
    assert.ok(s.racePacePct.p10 >= 1.0 && s.racePacePct.p10 <= 3.8, `race pace P10 ${s.racePacePct.p10} % outside [1.0, 3.8] — ${tag}`);
    assert.ok(s.racePacePct.p20 >= 3.0 && s.racePacePct.p20 <= 7.5, `race pace P20 ${s.racePacePct.p20} % outside [3.0, 7.5] — ${tag}`);
    assert.ok(s.lapCvMedPct >= 0.2 && s.lapCvMedPct <= 1.2, `lap-time CV ${s.lapCvMedPct} % outside [0.2, 1.2] (a metronome is as wrong as a lottery) — ${tag}`);
    assert.ok(s.moved >= 10, `only ${s.moved} cars finished off their grid slot: processional — ${tag}`);
  });
}

/* #7798: eight 10-lap races. One seed's mateGapPct.mean no longer decides the 1.5 % ceiling. */
const MATE_TRACKS = ["bahrain", "monza"];
const MATE_SEEDS = [1, 2, 3, 4];
const MATE_LAPS = 10;

test("teammate gap pool: mean across seeds and tracks stays within 1.5 %", { timeout: 900_000 }, async () => {
  const rows = [];
  for (const track of MATE_TRACKS) {
    for (const seed of MATE_SEEDS) {
      const s = summarize(await raceSpread({ track, laps: MATE_LAPS, seed, diff: "hard", wear: "off", storage: { raceGrid: null } }));
      assert.equal(s.laps, MATE_LAPS, `${track} seed ${seed}`);
      assert.ok(s.mateGapPct && Number.isFinite(s.mateGapPct.mean), `${track} seed ${seed} has no teammate gap`);
      rows.push({ track, seed, mate: s.mateGapPct.mean });
    }
  }
  const mean = rows.reduce((a, r) => a + r.mate, 0) / rows.length;
  if (process.env.APEX_PRINT_SPREAD) console.log("POOL " + JSON.stringify({ laps: MATE_LAPS, mean: +mean.toFixed(3), rows }));
  assert.ok(mean <= 1.5, `pooled teammate gap ${mean.toFixed(3)} % over 1.5 — ${JSON.stringify(rows)}`);
});

/* Full distance (#7094): the 5-lap cases above never reach the lapped-car count or the
 * settled pace ladder. One real-length race (bahrain, 57 laps, seed 1, HARD, wear off,
 * ~2.7 min) pins P10 race pace to the real +1.89 % (measured 1.89-2.20 % over bahrain/monza
 * seeds 1-2, docs/notes/AI-FIELD-SPREAD-2026-11-25.md §Full distance). The lapped-car count
 * (real about 7, band 4-10) is pinned to the measured 11-16 instead (#7178, option B on #7148):
 * it is pace arithmetic, not traffic. P10's gap grows at its pace deficit (1.88 vs 1.89 %/lap),
 * and on the lead lap a car must be under ~1.62 %/lap off over 57 laps; real P10 pace is 1.89 %.
 * Real F1 stays near 7 through SC/VSC neutralisation, and this VM race has none (no Rapier,
 * no incidents). The note's §Where the lapped count comes from has the numbers. */
test("bahrain seed 1 full distance: P10 race pace stays on the real ladder and the lapped count on the measured band", { timeout: 600_000 }, async () => {
  const s = summarize(await raceSpread({ track: "bahrain", laps: 57, seed: 1, diff: "hard", wear: "off", storage: { raceGrid: null } }));
  const tag = JSON.stringify(s);
  assert.equal(s.laps, 57, tag);
  assert.ok(s.racePacePct.p10 >= 1.2 && s.racePacePct.p10 <= 2.6, `full-distance race pace P10 ${s.racePacePct.p10} % outside [1.2, 2.6] (real 1.89) — ${tag}`);
  assert.ok(s.racePacePct.p20 >= 2.5 && s.racePacePct.p20 <= 5.0, `full-distance race pace P20 ${s.racePacePct.p20} % outside [2.5, 5.0] (real 4.16) — ${tag}`);
  assert.ok(s.lapped >= 11 && s.lapped <= 16, `full-distance lapped ${s.lapped} of ${s.cars} outside [11, 16] (no SC/VSC in the VM race; #7178) — ${tag}`);
});

/* #7798: the uncrowded return damps toward baseLane. A 0.18 fan is home within
 * ~90 s at every rate in the measured band (0.02–0.04/s). A street queue does not. */
function loadAiDrive() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/physics/ai-drive.js"]) {
    vm.runInContext(readFileSync(join(root, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return vm.runInContext("AiDrive", ctx);
}

test("a fanned lane returns home on a clear road within 90 s", () => {
  const A = loadAiDrive();
  const dt = 1 / 60;
  let lane = 0.18;
  const clear = { nearby: 0, street: false, roomL: 3, roomR: 3, baseLane: 0 };
  for (let i = 0; i < 90 * 60; i++) lane = A.adaptLane(lane, clear, dt);
  assert.ok(Math.abs(lane) < 0.04, `fanned lane still ${lane} after 90 s of clear air`);
  const queued = { nearby: 1, street: true, queueT: 60, traits: { craft: 0.75, awareness: 0.75, aggression: 0 }, roomL: 2, roomR: 2, baseLane: 0 };
  assert.equal(A.adaptLane(0.18, queued, 0.5), 0.18, "a street queue keeps the fanned lane");
});
