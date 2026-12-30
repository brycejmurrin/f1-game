// train-size.mjs — dynamic merge-train sizing (#13308; Bryce 2026-12-17 ~19:25Z picked "Risk-budget packing",
// "Deeper stacking", "Eject and continue"). Three pure planners; nothing here reads GitHub, runs git or edits a train.
// The wiring into merge-train.mjs / land.yml (PROTECTED) is an attended follow-up: these modules only decide.
// @doc Merge-train sizing: per-car red risk, risk-budget packing, stacked trains with rebuild-above-red, eject+continue.
// @skill dispatcher
//
// 1. RISK-BUDGET PACKING. TRAIN_MAX = 8 sized a train of eight prose cars and a train of eight js/ cars the same.
//    carRisk() is a car's chance to turn a train red (its path class's measured per-car red rate, scaled by diff size);
//    packTrain() fills a train in the boarding order it is given until the summed hazard reaches the budget, between a
//    hard floor and ceiling. The order is never re-sorted (priority tiers are the caller's: #13306 boardOrder).
// 2. DEEPER STACKING. stackPlan() stacks up to `depth` speculative trains on an open train, each on the one under it,
//    bounded by a runner budget; stackRebuild() rebuilds every train above a red one without the suspects, through
//    merge-train's own bisectAccept / bisectMode (never a second copy of their rules).
// 3. EJECT AND CONTINUE. ejectRebuild(): when SUSPECT PROBES name exactly one car, the same train minus that car is
//    rebuilt at once on the same base, crediting the test groups the red run already passed that the culprit did not
//    route (D-045's first-attempt-green rule), so only the culprit-touched and failed groups re-run.
//
// Constants come from the Step 0 window (docs/notes/TRAIN-SIZE-2026-12-17.md; `train-replay.mjs stats`).
import { bisectAccept, bisectMode, TRAIN_BASE } from "./merge-train.mjs";

/** Path classes, riskiest first: a car's class is the riskiest class any of its files falls in. */
export const PATH_CLASSES = Object.freeze(["js", "tools", "tests", "other", "prose"]);

/** One changed path → its class. Pure. */
export function pathClass(file) {
  const f = String(file || "");
  if (/^(js|css|three|glx|webgpu|assets)\//.test(f) || /^(index\.html|sw\.js|manifest\.json|version\.json)$/.test(f)) return "js";
  if (/^(tools|\.github|\.claude|\.githooks|types)\//.test(f) || /^package(-lock)?\.json$/.test(f)) return "tools";
  if (/^tests\//.test(f)) return "tests";
  if (/^docs\//.test(f) || /\.md$/.test(f)) return "prose";
  return "other";
}

/** A car's files → the riskiest class among them ("other" for none). Pure. */
export function carClass(files) {
  const got = new Set((files || []).map(pathClass));
  return PATH_CLASSES.find((k) => got.has(k)) || "other";
}

/** The Step 0 prior (420 trains, 2026-12-10 19:00Z → 2026-12-17 19:31Z; docs/notes/TRAIN-SIZE-2026-12-17.md):
 *  per-car-head red rate by class (js 42/823, tools 21/348, tests 6/66, prose 1/28; "other" saw 0/6, too few heads
 *  to call it safe, so it takes the pooled 70/1271 ≈ 0.056), the median diff size in lines (84, the js median: js
 *  is 65% of heads), and how steeply size scales risk (risk ∝ (lines / median) ^ sizeExp, clamped ×0.5..×2). */
export const DEFAULT_STATS = Object.freeze({
  rate: Object.freeze({ js: 0.051, tools: 0.06, tests: 0.091, other: 0.056, prose: 0.036 }),
  medianLines: 84,
  sizeExp: 0.25,
});
/** Risk bounds: no car is free, none is certain. */
export const RISK_MIN = 0.002, RISK_MAX = 0.9;

/** A probability → its hazard −ln(1−p); hazards add, so a train's P(green) = exp(−Σ hazard). Pure. */
export const hazard = (p) => -Math.log(1 - Math.min(RISK_MAX, Math.max(0, Number(p) || 0)));

/** A car ({files, lines} or {class, lines}) → its chance to turn a train red. Pure. */
export function carRisk(car, stats = DEFAULT_STATS) {
  const k = car?.class || carClass(car?.files);
  const base = stats.rate?.[k] ?? DEFAULT_STATS.rate[k] ?? DEFAULT_STATS.rate.other;
  const lines = Math.max(1, Number(car?.lines) || 0);
  const scale = Math.min(2, Math.max(0.5, (lines / (stats.medianLines || 1)) ** (stats.sizeExp ?? 0)));
  return Math.min(RISK_MAX, Math.max(RISK_MIN, base * scale));
}

/** Measured cars ({files, lines, bad}) → stats, each class's rate shrunk toward the prior by `k` pseudo-cars, so a
 *  class with few heads keeps its prior. Pure. */
export function fitStats(cars, { prior = DEFAULT_STATS, k = 10 } = {}) {
  const n = {}, red = {}, lines = [];
  for (const c of cars || []) { const cls = carClass(c.files); n[cls] = (n[cls] || 0) + 1; red[cls] = (red[cls] || 0) + (c.bad ? 1 : 0); lines.push(Number(c.lines) || 0); }
  const rate = {};
  for (const cls of PATH_CLASSES) rate[cls] = +(((red[cls] || 0) + k * prior.rate[cls]) / ((n[cls] || 0) + k)).toFixed(4);
  lines.sort((a, b) => a - b);
  return { rate, medianLines: lines.length ? Math.max(1, lines[Math.floor(lines.length / 2)]) : prior.medianLines, sizeExp: prior.sizeExp };
}

/** The default hazard budget per train. N cars of hazard h land N·e^(−Nh) per CI cycle when a red costs the whole
 *  cycle, best at Nh = 1 (P(green) ≈ 0.37: TRAIN_MAX 8 at the 2026-12-11 rate 0.105 sat there). Eject and continue
 *  makes a red with one culprit cost only the re-run share of a cycle, which moves the optimum up. The Step 0 replay
 *  ran at 1.0 (≈ 19 median js cars at 0.051, so PACK_MAX binds first on a deep queue): eject + 3 trains in flight
 *  cut time-to-land p90 309 → 165 min (docs/notes/TRAIN-SIZE-2026-12-17.md). */
export const DEFAULT_BUDGET = 1.0;
/** Hard floor and ceiling on cars per train, whatever the budget says. */
export const PACK_MIN = 2, PACK_MAX = 20;

/** Fill a train from `cands` in the order given (never re-sorted) until the summed hazard would pass `budget`; at
 *  least `min` cars (when there are that many) and at most `max`. A car may carry its own `risk`, else carRisk().
 *  The first car that does not fit ends the train: a later, lighter car does not jump it (boarding order is the
 *  caller's priority). → { cars, rest, hazard, pGreen }. Pure. */
export function packTrain(cands, { budget = DEFAULT_BUDGET, min = PACK_MIN, max = PACK_MAX, stats = DEFAULT_STATS } = {}) {
  const list = [...(cands || [])];
  const cars = [];
  let sum = 0;
  for (const c of list) {
    if (cars.length >= max) break;
    const h = hazard(Number.isFinite(c?.risk) ? c.risk : carRisk(c, stats));
    if (cars.length >= min && sum + h > budget) break;
    cars.push(c); sum += h;
  }
  return { cars, rest: list.slice(cars.length), hazard: +sum.toFixed(4), pGreen: +Math.exp(-sum).toFixed(4) };
}

/** Stack depth bounds (trains stacked ON the open one): 1 is today's single stacked screen; the default 2 under a
 *  3-run budget is the replay's "stack 3" row (train-replay simulate counts every train in flight). */
export const STACK_DEPTH = 2, STACK_DEPTH_MAX = 3;
/** Train CI runs in flight at once (open + stacked) the runners carry without queueing the other PRs' CI. */
export const RUNNER_BUDGET = 3;

/** Plan the speculative trains stacked on an open train. `open`: { pr, cars:[{pr}], verdict } with verdict "running"
 *  (green so far), "green" or "red"; null when no train is open (the first train then goes onto the tip). `queue`: the
 *  boarding order. `inFlight`: train runs already going (the open one counts). Each planned train is packed with
 *  packTrain and sits `onto` the one under it (`onto: 0` = the tip; the next ones name their position `-1`, `-2`
 *  until a PR exists). A red open train plans nothing: stackRebuild or ejectRebuild acts first.
 *  → { trains: [{ onto, cars, hazard, pGreen }], waiting, why }. Pure. */
export function stackPlan({ open = null, queue = [], depth = STACK_DEPTH, runners = RUNNER_BUDGET, inFlight = open ? 1 : 0, budget, min, max, stats } = {}) {
  if (open?.verdict === "red") return { trains: [], waiting: [...queue], why: "the open train is red: rebuild it (eject or bisect) first" };
  const aboard = new Set((open?.cars || []).map((c) => c.pr));
  let rest = queue.filter((c) => !aboard.has(c.pr));
  const room = Math.max(0, Math.min(Math.min(depth, STACK_DEPTH_MAX) + (open ? 0 : 1), runners - inFlight));
  const trains = [];
  for (let k = 0; k < room && rest.length; k++) {
    const p = packTrain(rest, { budget, min, max, stats });
    if (!p.cars.length) break;
    trains.push({ onto: k === 0 ? (open?.pr || 0) : -k, cars: p.cars, hazard: p.hazard, pGreen: p.pGreen });
    rest = p.rest;
  }
  const why = !room ? `no room: ${inFlight} train runs in flight of a ${runners}-run budget` : rest.length ? `the stack is full (${trains.length} train${trains.length === 1 ? "" : "s"})` : "";
  return { trains, waiting: rest, why };
}

/** A red at stack position `red` (0 = the bottom train): every train above it is rebuilt without the suspects, in
 *  order, onto the train under the red one (the tip when none). Admission is merge-train's own bisectAccept, in the
 *  mode bisectMode picks for that fold (`under` = the cars of the train it now sits on), so the rules of SPLIT
 *  BISECT / INNOCENTS FIRST / BISECT ON A STACK hold unchanged. `suspects`: the culprit set (SUSPECT PROBES' one car,
 *  else the red train's cars); `starved`: merge-train's starvedPrs. → { trains: [{ onto, cars }], waiting: [{ pr, why }] }.
 *  The red train itself is not in the result: ejectRebuild or the bisect decides it. Pure. */
export function stackRebuild({ stack = [], red = 0, suspects = new Set(), starved = new Set(), cap } = {}) {
  const redTrain = stack[red];
  if (!redTrain) return { trains: [], waiting: [] };
  const sus = suspects.size ? suspects : new Set(redTrain.cars.map((c) => c.pr));
  const half = cap ?? Math.max(1, Math.floor(redTrain.cars.length / 2));
  let under = red > 0 ? stack[red - 1] : null;
  const trains = [], waiting = [];
  for (const t of stack.slice(red + 1)) {
    const mode = bisectMode({ bisecting: true, under: new Set((under?.cars || []).map((c) => c.pr)), suspects: sus, starved });
    const accept = bisectAccept({ suspects: sus, cap: Math.min(half, TRAIN_BASE - 1), mode, accept: null, under: 0 }) || (() => ({ ok: true }));
    const cars = [];
    for (const c of t.cars) {
      const v = accept({ car: c });
      if (v?.ok === false) waiting.push({ pr: c.pr, why: v.why }); else cars.push(c);
    }
    if (!cars.length) continue;
    const rebuilt = { onto: under?.pr || 0, cars };
    trains.push(rebuilt);
    under = rebuilt;
  }
  return { trains, waiting };
}

/** EJECT AND CONTINUE. `train`: { pr, base, cars:[{pr}] }; `culprits`: the cars SUSPECT PROBES found red alone;
 *  `greenGroups` / `failedGroups`: the test groups the red train's run passed / failed; `groupsOf(pr)`: the groups a
 *  car's diff routes; `firstAttempt`: the red run's greens were first-attempt (D-045 credits nothing else).
 *  Exactly one culprit and at least one other car: rebuild on the same base without it, at once, crediting the green
 *  groups the culprit did not route; the rest re-run. Anything else → { eject: false, why } and the red close and
 *  bisect stand. Pure. */
export function ejectRebuild({ train, culprits = [], greenGroups = [], failedGroups = [], groupsOf = () => [], firstAttempt = true } = {}) {
  const named = [...new Set(culprits)];
  if (!train?.cars?.length) return { eject: false, why: "no train" };
  if (named.length !== 1) return { eject: false, why: named.length ? `${named.length} cars red alone: bisect` : "no car red alone: bisect" };
  const [culprit] = named;
  if (!train.cars.some((c) => c.pr === culprit)) return { eject: false, why: `#${culprit} did not ride train #${train.pr}` };
  const cars = train.cars.filter((c) => c.pr !== culprit);
  if (!cars.length) return { eject: false, why: `#${culprit} rode alone: nothing to continue` };
  const touched = new Set(groupsOf(culprit) || []);
  const failed = new Set(failedGroups);
  const credit = firstAttempt ? [...new Set(greenGroups)].filter((g) => !touched.has(g) && !failed.has(g)).sort() : [];
  const all = new Set([...greenGroups, ...failedGroups, ...cars.flatMap((c) => groupsOf(c.pr) || [])]);
  const rerun = [...all].filter((g) => !credit.includes(g)).sort();
  return { eject: true, base: train.base, cars, ejected: culprit, credit, rerun };
}
