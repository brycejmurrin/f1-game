/* ai-teammate-gap-pool-vm.test.mjs — the teammate-gap pool, split out of ai-field-spread-vm.test.mjs.
 *
 * Teammate gap is the pool, not each 5-lap seed (#7798, Bryce decision a): the unweighted mean of
 * mateGapPct.mean over bahrain and monza, seeds 1-4, 10 laps, ceiling 1.5 % (#7155). Moved unchanged
 * (same tracks, seeds, laps, assertion) into its own file so each file stays under the merge gate's
 * 300 s per-file retest cap. Header of the sibling file has the calibration history.
 *
 * Run: node --test tests/unit/ai-teammate-gap-pool-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { raceSpread, summarize } from "../../tools/check/ai-spread.mjs";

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
