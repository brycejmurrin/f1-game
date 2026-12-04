// merge-path-7739.mjs — a synthetic merge-path input built to #7739's measured window
// (2026-11-28T11:03Z → 2026-11-30T11:03Z, 48 h) for the #7739 R1 cost rows (#7905 m1, #8022). Like
// merge-path-6913.mjs it is NOT the raw REST pages (those stayed in that session's scratch/): every distribution is laid
// out so its nearest-rank p50 / p90 equals #7739 §1, and the runner-minute sums are its table.
//
// From #7739 §1: 100 PRs merged = 49 solo + 2 fixers (#7589 15 min, #7659 31 min) + 49 cars in 14 merged trains.
// Land → merge p50 / p90: solo 92 / 684, car 334 / 956; car green → first board 79 / 275. Runner minutes: ci.yml
// 219 full-tier runs 18,342 + 24 fast-tier 455 + 25 train runs 5,960 (238 per run); pages.yml 66 runs 6,479; land.yml
// ≈ 2,900 (680 runs that ran: 200 with jobs read at 256 s, the rest estimated at their mean) → ≈ 34,100, ≈ 341 per PR.
// Red tip: b2a01c12 18:08Z 11-29 for 108 min, 23411a7a 05:34Z 11-30 for 290 min; #7659 names #7563 (merged 11-28
// 20:33Z), the latent cause of the second (≈ 33 h). Each car first boards a red train of its own at land + green→board,
// so the train-closed counts here are NOT #7739's (merge-path-6913.mjs pins those rows).

export const FROM = "2026-11-28T11:03:00Z";
export const TO = "2026-11-30T11:03:00Z";
const F = Date.parse(FROM), T = Date.parse(TO), SPAN = T - F;
const MIN = 60_000;
const iso = (t) => new Date(t).toISOString();

/** n values (minutes) through anchors [[index, value], …], linear between them. Index 0 and n-1 must be anchors. */
function ramp(n, anchors) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const k = anchors.findIndex(([j]) => j >= i);
    const [j1, v1] = anchors[k];
    if (j1 === i) { out.push(v1); continue; }
    const [j0, v0] = anchors[k - 1];
    out.push(Math.round((v0 + ((v1 - v0) * (i - j0)) / (j1 - j0)) * 10) / 10);
  }
  return out;
}
const shuffle = (a, step) => a.map((_, i) => a[(i * step) % a.length]);
/** `total` minutes over n runs, as even as tenths allow. */
const spread = (n, total) => Array.from({ length: n }, (_, i) => Math.round(((total * 10 * (i + 1)) / n)) - Math.round(((total * 10 * i) / n))).map((x) => x / 10);

// nearest-rank on n = 49: p50 = sorted[24], p90 = sorted[44]
export const SOLO = shuffle(ramp(49, [[0, 6], [24, 92], [44, 684], [48, 900]]), 19);
// A car's land→merge and its green→board share one permutation, so green→board < land→merge on every car.
const PERM = (i) => (i * 17) % 49;
const CAR_SORTED = ramp(49, [[0, 90], [24, 334], [44, 956], [48, 1100]]);
const BOARD_SORTED = ramp(49, [[0, 4], [24, 79], [44, 275], [48, 300]]);
export const CAR = CAR_SORTED.map((_, i) => CAR_SORTED[PERM(i)]);
export const GREEN_TO_BOARD = BOARD_SORTED.map((_, i) => BOARD_SORTED[PERM(i)]);
/** 14 merged trains carrying 49 cars. */
export const TRAIN_SIZES = [4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3];

export const RED = [
  { sha: "b2a01c12", from: "2026-11-29T18:08:00Z", to: "2026-11-29T19:56:00Z" }, // 108 min, fixed by #7589
  { sha: "23411a7a", from: "2026-11-30T05:34:00Z", to: "2026-11-30T10:24:00Z" }, // 290 min, fixed by #7659
];
export const CULPRIT = { number: 7563, merged_at: "2026-11-28T20:33:00Z" };

export function buildMergePath7739() {
  let n = 20_000;
  const prs = [];
  const branches = []; // non-train heads, for the ci.yml runs
  const trainRefs = [];
  // 63 merge commits (49 solo + 14 trains), evenly spaced; every ~4.5th slot is a train.
  const slots = 63;
  const trainSlot = new Set(Array.from({ length: 14 }, (_, k) => Math.floor(((k + 0.5) * slots) / 14)));
  const culpritAt = Date.parse(CULPRIT.merged_at);
  let nearest = { d: Infinity, s: -1 };
  for (let s = 0; s < slots; s++) {
    const at = F + Math.round(((s + 0.5) * SPAN) / slots / MIN) * MIN;
    if (!trainSlot.has(s) && Math.abs(at - culpritAt) < nearest.d) nearest = { d: Math.abs(at - culpritAt), s };
  }
  let d = 0, t = 0, c = 0;
  for (let s = 0; s < slots; s++) {
    const at = s === nearest.s ? culpritAt : F + Math.round(((s + 0.5) * SPAN) / slots / MIN) * MIN;
    if (trainSlot.has(s)) {
      const cars = [];
      for (let k = 0; k < TRAIN_SIZES[t]; k++, c++) {
        const num = n++;
        const land = at - CAR[c] * MIN;
        const board = land + GREEN_TO_BOARD[c] * MIN;
        cars.push(num);
        prs.push({ number: num, head_ref: `claude/car-${num}`, created_at: iso(land - 600 * MIN), merged_at: iso(at), closed_at: iso(at), land_at: iso(land), green_at: iso(land - 20 * MIN) });
        branches.push(`claude/car-${num}`);
        // Its first boarding: a train that went red 30 min later (the car rode on to the merged train).
        const bnum = n++;
        prs.push({ number: bnum, head_ref: `train/${bnum}`, created_at: iso(board), merged_at: null, closed_at: iso(board + 30 * MIN), land_at: null, cars: [num], outcome: "red" });
      }
      const num = n++;
      prs.push({ number: num, head_ref: `train/${num}`, created_at: iso(at - 25 * MIN), merged_at: iso(at), closed_at: iso(at), land_at: null, cars, outcome: null, merge_commit_sha: `${num}`.padEnd(40, "c") });
      trainRefs.push(`train/${num}`);
      t++;
    } else {
      const num = s === nearest.s ? CULPRIT.number : n++;
      prs.push({ number: num, head_ref: `claude/solo-${num}`, created_at: iso(at - 900 * MIN), merged_at: iso(at), closed_at: iso(at), land_at: iso(at - SOLO[d] * MIN), merge_commit_sha: `${num}`.padEnd(40, "a") });
      branches.push(`claude/solo-${num}`);
      d++;
    }
  }
  // The two fixers, merged as their reds closed; #7659 names #7563 (and an issue number that is no PR here).
  const fixers = [[7589, RED[0].to, 15, "settings-tabs race behind settings-reload.spec.js (Refs #7586)"], [7659, RED[1].to, 31, "Fixes the perf-frametime heap red: #7563's lamp-bake scratch pool (Closes #7650)"]];
  for (const [num, at, wait, names] of fixers) {
    const m = Date.parse(at);
    prs.push({ number: num, head_ref: `claude/fix-${num}`, created_at: iso(m - 120 * MIN), merged_at: at, closed_at: at, land_at: iso(m - wait * MIN), fixer: true, names });
    branches.push(`claude/fix-${num}`);
  }

  // ci.yml: 219 full-tier (18,342 min) + 24 fast-tier (455) runs on PR heads, 25 train runs (5,960 min).
  const runAt = (i, k) => iso(F + Math.round(((i + 0.5) * SPAN) / k));
  const ciRuns = [];
  let id = 1;
  spread(219, 18_342).forEach((m, i) => ciRuns.push({ id: id++, head_branch: branches[i % branches.length], event: "pull_request", conclusion: i % 9 ? "success" : "failure", created_at: runAt(i, 219), updated_at: runAt(i, 219), run_min: m }));
  spread(24, 455).forEach((m, i) => ciRuns.push({ id: id++, head_branch: branches[(i * 7) % branches.length], event: "pull_request", conclusion: "success", created_at: runAt(i, 24), updated_at: runAt(i, 24), run_min: m }));
  spread(25, 5_960).forEach((m, i) => ciRuns.push({ id: id++, head_branch: trainRefs[i % trainRefs.length], event: "pull_request", conclusion: "success", created_at: runAt(i, 25), updated_at: runAt(i, 25), run_min: m }));
  // One run from the day before the window: read for greens, never charged.
  ciRuns.push({ id: id++, head_branch: branches[0], event: "pull_request", conclusion: "success", created_at: iso(F - 600 * MIN), updated_at: iso(F - 560 * MIN), run_min: 500 });

  // pages.yml: 66 runs (6,479 min); the two reds open and close at #7739's times, the rest are green outside them.
  const pagesMin = spread(66, 6_479);
  const redJobs = [{ name: "ci / Smoke", conclusion: "failure", steps: [] }];
  const pagesRuns = [];
  const fixed = [
    [RED[0].from, "failure", RED[0].sha], [RED[0].to, "success", "7589aaaa"],
    [RED[1].from, "failure", RED[1].sha], [RED[1].to, "success", "7659aaaa"],
  ];
  const inRed = (tm) => RED.some((r) => tm >= Date.parse(r.from) && tm <= Date.parse(r.to));
  const greens = [];
  for (let i = 0; greens.length < 66 - fixed.length; i++) {
    const tm = F + Math.round(((i + 0.5) * SPAN) / 76);
    if (!inRed(tm)) greens.push([iso(tm), "success", `9${String(i).padStart(7, "0")}`]);
  }
  [...fixed, ...greens].forEach(([at, conclusion, sha], i) => {
    const end = Date.parse(at);
    pagesRuns.push({ id: 900 + i, head_sha: sha, created_at: iso(end - 40 * MIN), updated_at: iso(end), conclusion, run_min: pagesMin[i], ...(conclusion === "failure" ? { jobs: redJobs } : {}) });
  });
  // Created 40 min before it finished: keep every run's creation inside the window.
  for (const r of pagesRuns) if (Date.parse(r.created_at) < F) r.created_at = iso(F + MIN);

  // land.yml: 1000 started, 320 skipped, 680 ran; the newest 200 that ran carry one 256 s land-gate job.
  const landRuns = [];
  for (let i = 0; i < 1000; i++) {
    const at = F + Math.round(((i + 0.5) * SPAN) / 1000);
    const skippedRun = i % 25 < 8; // 320 of 1000
    const r = { id: 50_000 + i, created_at: iso(at), updated_at: iso(at + 5 * MIN), conclusion: skippedRun ? "skipped" : "success", title: `Land pr=${20_000 + (i % 100)}`, event: "pull_request_target" };
    landRuns.push(r);
  }
  const ranNewest = landRuns.filter((r) => r.conclusion !== "skipped").slice(-200);
  for (const r of ranNewest) {
    const a = Date.parse(r.created_at) + MIN;
    r.jobs = [{ name: "land-gate (#1)", created_at: iso(a - MIN), started_at: iso(a), completed_at: iso(a + 256_000), conclusion: "success" }];
  }
  return { window: { from: FROM, to: TO }, prs, landRuns, pagesRuns, ciRuns };
}
