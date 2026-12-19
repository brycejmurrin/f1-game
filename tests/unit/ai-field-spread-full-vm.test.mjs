/* ai-field-spread-full-vm.test.mjs — the AI field's spread over a full race distance (#7094),
 * split out of ai-field-spread-vm.test.mjs (#8353 row 7): beside the four 5-lap races that file
 * ran past the merge gate's 300 s per-file retest bound and was SIGKILLed (land run 47069978209,
 * job 144127448002, duration=300.1s). Same race, same assertions, its own process: measured
 * 189.7 s alone on a quiet 4-core box then, 58.4 s alone on 2026-12-18 (#13901).
 * The declared timeout stays 600 s: in CI's vm-b2 job, beside the rest of the group, the race
 * ran past 300 s (PR #8390 run 47080656805, job 144164350206), so a 300 s timeout fails a green race.
 * It then ran past 600 s there too (train #8408, run 47116540805, job 144289362472) on a vm-b2 that
 * measured 600-800 s green and 1013-1330 s on a slow runner, against vm-b1's ~350 s. So it sits in
 * test:game-vm-b1 (ci.yml vm-b1). It ran in its own serial phase (isolatedFiles) until #13901: at 58 s
 * that phase left three cores idle, so it is now tests/groups.json poolHeadFiles — the FIRST file of the
 * pool (tools/ci/run-node-group.mjs nodeGroupPhases): it holds one slot from t=0 and the pool runs at
 * concurrency − 1 beside it, never more siblings beside it than that.
 *
 * Run: node --test tests/unit/ai-field-spread-full-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";

const SPREAD = new URL("../../tools/check/ai-spread.mjs", import.meta.url).href;
/** summarize(raceSpread(opts)) in its own worker thread (its own game VM), as in ai-field-spread-vm.test.mjs. */
const spreadInWorker = (opts) => new Promise((resolve, reject) => {
  const w = new Worker(`const { parentPort, workerData } = require("node:worker_threads");
import(workerData.mod).then(async (m) => parentPort.postMessage(m.summarize(await m.raceSpread(workerData.opts))));`,
    { eval: true, workerData: { mod: SPREAD, opts } });
  w.once("message", resolve);
  w.once("error", reject);
  w.once("exit", (code) => { if (code) reject(new Error(`race worker exited ${code}`)); });
});
const FULL = spreadInWorker({ track: "bahrain", laps: 57, seed: 1, diff: "hard", wear: "off", storage: { raceGrid: null } });
FULL.catch(() => {});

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
  const s = await FULL;
  const tag = JSON.stringify(s);
  assert.equal(s.laps, 57, tag);
  assert.ok(s.racePacePct.p10 >= 1.2 && s.racePacePct.p10 <= 2.6, `full-distance race pace P10 ${s.racePacePct.p10} % outside [1.2, 2.6] (real 1.89) — ${tag}`);
  assert.ok(s.racePacePct.p20 >= 2.5 && s.racePacePct.p20 <= 5.0, `full-distance race pace P20 ${s.racePacePct.p20} % outside [2.5, 5.0] (real 4.16) — ${tag}`);
  assert.ok(s.lapped >= 11 && s.lapped <= 16, `full-distance lapped ${s.lapped} of ${s.cars} outside [11, 16] (no SC/VSC in the VM race; #7178) — ${tag}`);
});
