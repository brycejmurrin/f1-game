/* ai-teammate-gap-pool-vm.test.mjs — the teammate-gap pool, split out of ai-field-spread-vm.test.mjs.
 *
 * Teammate gap is the pool, not each 5-lap seed (#7798, Bryce decision a): the unweighted mean of
 * mateGapPct.mean over bahrain and monza, seeds 1-4, 10 laps, ceiling 1.5 % (#7155). Moved unchanged
 * (same tracks, seeds, laps, assertion) into its own file so each file stays under the merge gate's
 * 300 s per-file retest cap. Header of the sibling file has the calibration history.
 *
 * The eight races are independent VMs (deterministic per seed), so they run on worker threads,
 * up to four at once: the same races and the same pooled assertion, in about a quarter of the
 * wall time (#8226: the sequential file took 194 s and the gate SIGKILLed it at 300 s).
 *
 * Run: node --test tests/unit/ai-teammate-gap-pool-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

const SPREAD = new URL("../../tools/check/ai-spread.mjs", import.meta.url).href;
/** summarize(raceSpread(opts)) in its own worker thread (its own game VM). */
const spreadInWorker = (opts) => new Promise((resolve, reject) => {
  const w = new Worker(`const { parentPort, workerData } = require("node:worker_threads");
import(workerData.mod).then(async (m) => parentPort.postMessage(m.summarize(await m.raceSpread(workerData.opts))));`,
    { eval: true, workerData: { mod: SPREAD, opts } });
  w.once("message", resolve);
  w.once("error", reject);
  w.once("exit", (code) => { if (code) reject(new Error(`race worker exited ${code}`)); });
});
/** At most n races in flight; each call returns that race's own promise. */
function limiter(n) {
  let active = 0;
  const queue = [];
  const pump = () => {
    while (active < n && queue.length) {
      const { fn, resolve, reject } = queue.shift();
      active++;
      fn().then(resolve, reject).finally(() => { active--; pump(); });
    }
  };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); pump(); });
}
const run = limiter(Math.min(4, availableParallelism()));

/* #7798: eight 10-lap races. One seed's mateGapPct.mean no longer decides the 1.5 % ceiling. */
const MATE_TRACKS = ["bahrain", "monza"];
const MATE_SEEDS = [1, 2, 3, 4];
const MATE_LAPS = 10;

test("teammate gap pool: mean across seeds and tracks stays within 1.5 %", { timeout: 900_000 }, async () => {
  const races = MATE_TRACKS.flatMap((track) => MATE_SEEDS.map((seed) => ({ track, seed })));
  const sums = await Promise.all(races.map(({ track, seed }) => run(() => spreadInWorker({ track, laps: MATE_LAPS, seed, diff: "hard", wear: "off", storage: { raceGrid: null } }))));
  const rows = [];
  races.forEach(({ track, seed }, i) => {
    const s = sums[i];
    assert.equal(s.laps, MATE_LAPS, `${track} seed ${seed}`);
    assert.ok(s.mateGapPct && Number.isFinite(s.mateGapPct.mean), `${track} seed ${seed} has no teammate gap`);
    rows.push({ track, seed, mate: s.mateGapPct.mean });
  });
  const mean = rows.reduce((a, r) => a + r.mate, 0) / rows.length;
  if (process.env.APEX_PRINT_SPREAD) console.log("POOL " + JSON.stringify({ laps: MATE_LAPS, mean: +mean.toFixed(3), rows }));
  assert.ok(mean <= 1.5, `pooled teammate gap ${mean.toFixed(3)} % over 1.5 — ${JSON.stringify(rows)}`);
});
