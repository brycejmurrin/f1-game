#!/usr/bin/env node
// merge-train.mjs — batch up to TRAIN_MAX green `land` PRs into ONE train PR that gets one CI run and one gate.
// @doc Merge train: folds green `land` PRs onto the deploy tip as a `train/*` PR; the gate checks each car's own rows.
// @section runner
// @skill steward
//
// Why (docs/notes/MERGE-TRAIN-2026-11-18.md, Bryce 2026-11-18 ~10:15Z "Merge train (Recommended)"): 91 open PRs, 23 at `land`, about 20 concurrent
// free runners, and every merge moves the tip, so each other `land` PR re-gates: 4–6 merges an hour. A train merges
// its cars onto the tip with merge commits (`Merge pull request #n …`, a clean merge each, a conflicting car is left
// out), opens that branch as an ordinary PR with `land`, and lets the EXISTING route land it: CI on the train head,
// land.yml's `gate`, arm, a merge commit into the deploy branch. Each car's head is then in the deploy branch, so
// GitHub marks that car merged. Nothing here merges, arms, pushes the deploy branch or changes a ruleset.
//
// THE TRAIN PR'S GATE (merge-gate.mjs, evaluate): a PR whose head branch starts `train/` carries a manifest
// (TRAIN_MARK) naming its base and its cars. Its config and raise rows become the cars' rows (trainRow): the head
// must be EXACTLY the fold of the car heads onto `base` (verifyTrain: first-parent chain, second parents, each tree
// the clean merge-tree of its parents), `base` must be on the deploy branch, and every car must still be open with
// that head, carry `land`, and pass its OWN trusted rows (open, hold, plan, ci, config, raise; carVerdict). So no row
// binding a PR is lost: Bryce's `config-ok`/`ratchet-raise` are read per car, a `hold` on any car vetoes the train.
// open, hold, plan, ci, base, gen, ratchets and retest are the train's own, measured on its head and merge result.
//
//   node tools/ci/merge-train.mjs --plan [--max <n>]     dry run: print the next train from live state, write nothing
//   node tools/ci/merge-train.mjs --screen --out <f>     land.yml `train-screen` job: each car's merge-result ratchets, tolerance-diff and fold guards
//   node tools/ci/merge-train.mjs --build [--screen-file <f>] [--max <n>]   land.yml `train` job: close a finished
//                                                        train, open the next from the cars the screen found green
//
// Bisect on red (trainHistory): a closed, unmerged train of n cars lets at most floor(n/2) of ITS cars ride the next
// train, so the suspect set halves each round; a car that was alone in a red train is left out until its head changes.
// SPLIT BISECT (#8353 row 4): the bisect train carries only that suspect half, and every other car rides the train
// stacked on it (bisectAccept modes, bisectMode), so a red bisect never holds a green car that was not a suspect. A build
// stacked on a train that carries NO suspect takes the innocents like a build onto the tip (BISECT ON A STACK, #9340
// row I; the bisect half rides a fold no other car boards, or once a suspect starves), and only a merged train that
// carried a suspect ends the bisect (STACKED TRAINS, 2026-12-03). When the red's failing tests name exactly one suspect's diff, that car
// is the whole suspect set and rides the bisect train alone (TARGETED SUSPECT, 2026-12-04). A red no car caused (a test that also fails on the base, a stale
// baseline row: classifyRed) closes stale and halves nothing (NOT THE CARS' RED); a red on specs first runs them on the
// base (BASE RUN). A train
// closed because a car moved or lost `land` is `stale`, not red. So is a train whose `gate` success stays unarmed
// (stuckGreen, T1 of the #6379 land-trigger note), and an unarmed one with green CI whose gate stayed pending or
// missing once its re-gates are proven spent (stuckPending, #9701). A train that goes red while its base (the deploy tip
// it was built on) is itself red is `stale` too (redOnRedTip): its cars were never the suspects. One train PR is open at a time;
// the next one is built on its head meanwhile as a bare `train-next/` ref (TWO TRAINS IN FLIGHT, #6584), whose CI runs
// early on a speculative PR without `land` (SPECULATIVE CI). A car merged outside an open train closes it `stale` (#6667).
//
// ORPHANS AND THE DEFAULT LANE (#6528, 2026-11-25; Bryce ~07:00Z "1 + 2 + 4 now"): a car whose own `gate` reads success
// used to be skipped as "it arms alone". #6444 (gate success 05:20Z) lost all three arms to a moving tip, land.yml's
// retry budget was spent ("the next train re-gates"), and train #6524 then skipped it the same way: orphaned ~1h20m
// (#6451 too). Now only a PR that IS landing alone is left out: auto-merge armed, or a land run for it still queued or
// running (landRunsInFlight). Every other green `land` PR boards, so with 2 or more of them a train is the lane, and a
// lone orphan rides a 1-car train instead of waiting for a push.
//
// FRAGMENT RE-SNAP (#6528: #6522 and #6421 went red after another PR merged, js/game.js codeLines/lines over by 1–2).
// A topic branch's tests/data/ratchets.d fragment is snapped against ITS base: a touched file's ceiling is set to its
// value, so a LOOSE base ceiling is folded into the delta. Once a sibling spends that slack, the merge is over by the
// slack, though neither branch grew past its own budget. resnapTree re-snaps such a row on the fold the way
// `ratchets.mjs --update` would on the car's own branch (mergeFragment: delta += value − ceiling), bounded so that a
// genuine overage still fails: only a line-count row (AUTO_RAISE_METRICS) of a file the car itself changed, never on a
// row the fold was already over before the car, within the commit hook's own auto-raise (autoRaiseBlockReason), and
// never past the car's own growth since its merge base (the re-snapped delta ≤ that growth, i.e. the car gets back
// exactly the slack its own snap counted on). Pure git + JSON: no PR code, so the build job may run it, and verifyTrain
// re-derives it, so a train head is still a proof. Tree metrics need PR code (boot wall) or are diff-relative already
// (pin counters): the screen and the gate measure those as before.
//
// Exit: 0 done (or nothing to do), 1 usage, API or git error.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { api, DEPLOY, isRateLimit, quotaWaiter, REPO } from "./github-api.mjs";
import { readDeployTip, RED_CONCLUSIONS } from "./lib/deploy-tip.mjs";
import { runTipGate, tipView, gitReason } from "./lib/tip-gate.mjs";
import { applyFragments, AUTO_RAISE_METRICS, autoRaiseBlockReason, entry as ratchetEntry, fragmentName, mergeFragment, METRICS } from "../check/ratchets.mjs";
import { stableStringify } from "../check/merge-hygiene.mjs";
import { parseNameStatusZ } from "../lib/changed-files.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** A train PR's head branch prefix: merge-gate treats only these as trains. */
export const TRAIN_PREFIX = "train/";
/** The label the builder adds to a train PR (with `land`), so boards and the dispatcher can tell it apart. */
export const TRAIN_LABEL = "train";
/** Cars per train (Bryce: "about 5 PRs at a time"; 2026-11-18 ~19:50Z "Bigger trains 5→10"; #6528 10→12: once trains
 *  are the default lane the cap can bind, and the 41 trains since the screen (2026-11-20..25) fit a per-car red rate
 *  of about 0.105, optimum ~9 cars per shot, ~11–12 once the base-moved fragment reds are re-snapped. Note
 *  docs/notes/MERGE-TRAIN-2026-11-18.md §Cap). 12→20 2026-12-01 ~22:22Z "Bigger trains"; 20→8 (#10815, Bryce
 *  2026-12-11 ~04:58Z): in the 24 h to 2026-12-11 05:00Z, 64 trains, 45 merged; green trains averaged ~5 cars, red
 *  ones ~12, and 235 of 467 boardings landed; 8 matches STACK_MAX and the ~9-car optimum above.
 *  DYNAMIC SIZE (Bryce 2026-12-30 "Can we make it more dynamic"; retro #15683 Q3: full 8-car trains left 12 and 17
 *  green labelled PRs behind, and waiting for a first train is 35% of PR time): 8 is the BASE a train takes by
 *  default (TRAIN_BASE) and TRAIN_MAX is the hard CEILING, 12. trainSize() grows the size by TRAIN_STEP after
 *  TRAIN_GROW_AFTER full green trains and puts it back to TRAIN_BASE on a car red. TRAIN_MAX stays the absolute bound
 *  (the --max clamp, array sanity checks, the "no bisect" value of a suspect cap). */
export const TRAIN_MAX = 12;
/** Cars a train takes by default: the size trainSize() starts from and resets to. */
export const TRAIN_BASE = 8;
/** trainSize(): cars added per growth step, and the full green trains in a row that earn one. */
export const TRAIN_STEP = 2, TRAIN_GROW_AFTER = 2;
/** BOUNDED STACK SCREEN (#9503 rec 3, #9340 row 5, 2026-12-09). Folds per screen stacked on an open train N's head.
 *  The screen-on-open kick measured every ready car onto N (up to TRAIN_MAX folds, ~70 s each: 20-25 min), so the
 *  `train-next/…` stack (D-057) opened after N's CI had finished and the next train waited for the whole screen. A
 *  stacked screen folds at most STACK_MAX cars within STACK_BUDGET_MS; the rest are `waiting` and ride a later fold.
 *  Stack depth stays 1, and the bisect (D-070) and eject-on-red are unchanged: they act on the cars aboard.
 *  8 → 10 (#16031 M3): most trains are stacked, so the DYNAMIC SIZE never showed. planTrain takes the smaller of the
 *  size and this, so a stack passes TRAIN_BASE only once trainSize() has grown. */
export const STACK_MAX = 10;
/** A stacked screen's wall-clock budget. Unmemoised stacked screens of 2026-12-30/31 (33, three lanes) reached their
 *  8th fold at a median 9.7 min and their 10th at 11.4 (slowest 14.6), so 12 min would cut a 10-fold screen short. */
export const STACK_BUDGET_MS = 15 * 60_000;
/** How far back closed trains count for the bisect (hours). */
export const HISTORY_H = 24;
/** The manifest in a train PR body: one JSON object, `{"base":sha,"cars":[{"pr":n,"head":sha,"ref":branch}]}`. */
export const TRAIN_MARK = /<!-- merge-train (\{[^\n]*\}) -->/;
/** The outcome a builder appends when it closes a train: `{"outcome":"red"|"stale","why":"…"}`. */
export const RESULT_MARK = /<!-- merge-train-result (\{[^\n]*\}) -->/;
/** The trusted rows a car must pass on its own. `base` is the train's (a red tip holds the train, not the car). */
export const CAR_ROWS = Object.freeze(["open", "hold", "plan", "ci", "config", "raise", "memory"]);
/** land.yml resolve's per-run gate cap (`sort_by(…) | .[:4]`). A train can hold up to TRAIN_MAX cars, so the cap alone can starve it. */
export const RESOLVE_CAP = 4;

const SHA = /^[0-9a-f]{40}$/;
const labelNames = (labels) => (labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
/** git in `cwd` as spawnSync results ({ status, stdout, stderr }): the fold helpers' `git`. */
export const gitIn = (cwd) => (args, extra = {}) => spawnSync("git", args, { cwd, encoding: "utf8", timeout: 120_000, ...extra });

// ---- manifest -------------------------------------------------------------------------------------------

/** Parse the manifest from a train PR body; null when absent or malformed. Pure. */
export function trainManifest(body) {
  const m = TRAIN_MARK.exec(String(body || ""));
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[1]); } catch { return null; }
  const base = String(j?.base || "").toLowerCase();
  if (!SHA.test(base) || !Array.isArray(j.cars) || !j.cars.length) return null;
  const cars = [];
  for (const c of j.cars) {
    const pr = Number(c?.pr), head = String(c?.head || "").toLowerCase();
    if (!Number.isInteger(pr) || pr < 1 || !SHA.test(head)) return null;
    cars.push({ pr, head, ref: String(c?.ref || "") });
  }
  if (new Set(cars.map((c) => c.pr)).size !== cars.length) return null;
  const onto = Number.isInteger(j.onto) && j.onto > 0 ? { onto: j.onto } : {};
  const failed = cleanFailed(j.failed);
  const rest = { ...onto, ...(failed.length ? { failed } : {}) };
  return j.rebased === true ? { base, cars, rebased: true, ...rest } : { base, cars, ...rest };
}

/* STACKED RATCHET BASE (#8239, train #8238 red 2026-12-02): a stacked train (`-on<N>`) is a PR into the deploy branch
 * whose head sits on train N's head, so while N is unlanded its refs/pull/<n>/merge diffs against the tip BEFORE N and
 * `ratchets.mjs --base` saw both trains' growth against one absorb (+4302 of #8237 + +2386 of its own vs 5000 B). The
 * ratchet base of a train is its manifest's fold base when that is on the head's line but not yet in the PR base:
 * exactly the commits the train itself adds. A plain train (fold base = an older or equal tip) keeps the PR base, so
 * it never counts another train's growth either. → the base to diff against. Pure but for `isAncestor`. */
export function trainRatchetBase({ ref, body, base, isAncestor }) {
  if (!String(ref || "").startsWith(TRAIN_PREFIX)) return base;
  const fold = trainManifest(body)?.base;
  if (!fold || fold === String(base || "").toLowerCase()) return base;
  return isAncestor(fold, "HEAD") && !isAncestor(fold, base) ? fold : base;
}

/* FAILED SPECS RIDE ON (#7916 m4, #7517 phase 4, Bryce D3 A). A red train's failing spec files used to be forgotten:
 * the next train (half the cars, bisect) ran only what ITS diff routed, so a red on a spec the half did not route
 * vanished and the bisect blamed the wrong half. Now the red close records them (`failed` in the result mark, read
 * from the train run's junit artifacts by tools/ci/junit-failed.mjs), every later train's manifest carries the union
 * (`failed`), and ci-select-specs-step.sh adds a train PR's manifest list to `--failed-from`. A train that MERGES
 * green ran them and clears the list (carriedFailed stops at the newest merge). Data only: a forged list can only add
 * existing spec files to a selection (select-specs drops a path that is not on disk). */
const SPEC_FILE = /^tests\/specs\/[\w.-]+(?:\/[\w.-]+)*\.spec\.js$/;
/** At most this many carried specs (a red run with more is a broken tip, not a list worth riding). */
export const FAILED_MAX = 40;
/** A spec list from untrusted text: tests/specs/… .spec.js paths only, unique, sorted, capped. Pure. */
export const cleanFailed = (list) => [...new Set((Array.isArray(list) ? list : []).map((f) => String(f)).filter((f) => SPEC_FILE.test(f) && !f.includes("..")))].sort().slice(0, FAILED_MAX);
/** Closed trains ({outcome, closed, failed}) → the specs the next train must run: the union since the newest merged
 *  train (a merged train ran them green). Pure. */
export function carriedFailed(past) {
  const out = [];
  for (const t of [...(past || [])].sort((a, b) => Date.parse(b.closed) - Date.parse(a.closed))) {
    if (t.outcome === "merged") break;
    out.push(...(t.failed || []));
  }
  return cleanFailed(out);
}

/** `rebased`: a stacked train rebuilt on the tip after the train under it closed unmerged (TWO TRAINS IN FLIGHT).
 *  `onto`: the open train a SPECULATIVE stacked PR sits on (SPECULATIVE CI below); promoting it drops the field. */
export const renderManifest = ({ base, cars, rebased = false, onto = 0, failed = [] }) =>
  `<!-- merge-train ${JSON.stringify({ base, cars: cars.map(({ pr, head, ref }) => ({ pr, head, ref })), ...(rebased ? { rebased: true } : {}), ...(onto ? { onto } : {}), ...(failed?.length ? { failed: cleanFailed(failed) } : {}) })} -->`;

/** A closed train's recorded outcome; null when none. Pure. */
export function trainResult(body) {
  const m = RESULT_MARK.exec(String(body || ""));
  if (!m) return null;
  try {
    const j = JSON.parse(m[1]);
    if (j?.outcome !== "red" && j?.outcome !== "stale") return null;
    const failed = cleanFailed(j.failed);
    const cause = RED_CAUSES.has(j.cause) ? { cause: j.cause, sig: SPEC_SIG.has(j.cause) ? cleanFailed(j.sig) : cleanSig(j.sig) } : {};
    const units = cleanSig(j.units), named = cleanNamed(j.named);
    const probe = cleanProbe(j.probe), unitProbe = cleanUnitMark(j.unitProbe);
    return { outcome: j.outcome, why: String(j.why || ""), ...(failed.length ? { failed } : {}), ...(units.length ? { units } : {}), ...(named ? { named } : {}), ...cause, ...(j.tipRed === true ? { tipRed: true } : {}), ...(probe ? { probe } : {}), ...(unitProbe ? { unitProbe } : {}) };
  } catch { return null; }
}

/** A result mark's `probe` (SUSPECT PROBES), untrusted → { base, specs, at, cars, tests? } or null. Pure. */
function cleanProbe(p) {
  const base = String(p?.base || "").toLowerCase(), specs = cleanFailed(p?.specs), cars = cleanProbeCars(p?.cars), tests = cleanFailedTests(p?.tests);
  return SHA.test(base) && specs.length && cars.length && Number.isFinite(Date.parse(p?.at)) ? { base, specs, at: String(p.at), cars, ...(tests.length ? { tests } : {}) } : null;
}
/** Most failed test ids a result mark's probe keeps. */
const FAILED_TESTS_MAX = 60;
/** Untrusted test ids (`tests/specs/<id>.spec.js › <title>`) → unique, sorted. Pure. */
const cleanTests = (list) => [...new Set((Array.isArray(list) ? list : []).map((t) => String(t).slice(0, 300)).filter((t) => { const i = t.indexOf(" › "); return i > 0 && SPEC_FILE.test(t.slice(0, i)) && !t.includes(".."); }))].sort();
/** Untrusted failed test ids → cleanTests, capped. Pure. */
export const cleanFailedTests = (list) => cleanTests(list).slice(0, FAILED_TESTS_MAX);
/** A Playwright junit.xml → its failed/errored test ids, `tests/specs/<id>.spec.js › <name>`. Pure. */
export const failedTestsOf = (xml) => cleanFailedTests(testsOf(xml).failed);
/** A Playwright junit.xml → { failed, passed } test ids; a skipped test is in neither. Pure.
 *  INLINED, NOT IMPORTED (tools/lib/junit.mjs `testcases`): this module is in the gate's import closure. */
export function testsOf(xml) {
  const un = (v) => String(v).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");
  const at = (attrs, k) => { const m = new RegExp(`\\b${k}="([^"]*)"`).exec(attrs); return m ? un(m[1]) : ""; };
  const failed = [], passed = [];
  for (const m of String(xml || "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "").matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const red = /<(?:failure|error)\b/.test(m[2] || "");
    if (!red && /<skipped\b/.test(m[2] || "")) continue;
    let file = at(m[1], "classname").split(" ")[0].replace(/^\.\//, "");
    if (file && !file.startsWith("tests/")) file = "tests/" + file;
    const name = at(m[1], "name");
    if (file && name) (red ? failed : passed).push(`${file} › ${name}`);
  }
  return { failed, passed };
}

/** The train PR body: Goal, a closed Plan (the gate's plan row) with the gate-exempt `land:` item, the manifest. Pure. */
export function trainBody({ base, cars, dropped = [], rebased = false, note = "", onto = 0, failed = [] }) {
  const lines = [
    "## Goal", "",
    `Merge train (docs/notes/MERGE-TRAIN-2026-11-18.md): ${cars.length} green \`land\` PR${cars.length === 1 ? "" : "s"} merged onto the deploy tip \`${base.slice(0, 12)}\` with merge commits, so one CI run and one \`gate\` land them all. Each car's own rows (hold, plan, ci, config, raise) are re-read by the gate.`, "",
    ...(note ? [note, ""] : []),
    "## Plan", "",
    ...cars.map((c) => `- [x] #${c.pr} \`${c.head.slice(0, 12)}\` merged clean${c.resnapped?.length ? ` (ratchets re-snapped on the fold: ${c.resnapped.map(resnapLine).join(", ")})` : ""}`),
    "- [ ] land: CI green on this head, then `gate` (each car's own rows) arms it", "",
  ];
  if (failed.length) lines.push("## Failed specs riding on", "", "A red train before this one failed these; this train's selection runs them (`--failed-from`) until a train merges green with them.", "", ...cleanFailed(failed).map((f) => `- \`${f}\``), "");
  if (dropped.length) lines.push("## Not in this train", "", ...dropped.map((d) => `- #${d.pr}: ${d.why}`), "");
  lines.push("Built by `tools/ci/merge-train.mjs --build`; nobody pushes to this branch.", "", renderManifest({ base, cars, rebased, onto, failed }));
  return lines.join("\n");
}

// ---- picking --------------------------------------------------------------------------------------------

const DESTINATION_UNREADABLE = "base destination unreadable";
function deployDestinationIssue(pull) {
  const ref = pull.base?.ref, repo = pull.base?.repo?.full_name;
  if (ref && ref !== DEPLOY) return `base is ${ref}`;
  if (repo && repo !== REPO) return `base repository is ${repo}`;
  return ref && repo ? "" : DESTINATION_UNREADABLE;
}

/** Candidate cars from open PRs (pulls list rows), in landing order: `priority` first, then oldest. `solo` maps a PR
 *  number to why it is landing alone (soloLane); nothing else keeps a green car off the train. Pure. */
export function carCandidates(pulls, { exclude = new Set(), solo = new Map(), starved = new Set(), order = [] } = {}) {
  const out = [], skipped = [];
  for (const p of pulls || []) {
    const n = p?.number, names = labelNames(p?.labels), head = String(p?.head?.sha || "").toLowerCase(), ref = String(p?.head?.ref || "");
    if (!names.includes("land")) continue;
    const why = p.state !== "open" ? "not open" : p.draft ? "draft" : names.includes("hold") ? "hold" : ref.startsWith(TRAIN_PREFIX) ? "a train itself"
      : p.head?.repo?.full_name && p.base?.repo?.full_name && p.head.repo.full_name !== p.base.repo.full_name ? "a fork"
      : deployDestinationIssue(p) || (exclude.has(`${n}@${head}`) ? "alone in a red train at this head" : solo.get(n) || "");
    if (why) skipped.push({ pr: n, why }); else out.push({ pr: n, head, ref, priority: names.includes("priority"), starved: starved.has(n), created: String(p.created_at || "") });
  }
  // `priority` first under any cap (#7916 m6, D5 A), then a STARVED car (#7877 P1), then (STABLE FOLD ORDER) the cars
  // `order` names at this head in its order, then oldest.
  const at = new Map();
  for (const k of order || []) if (!at.has(k)) at.set(k, at.size);
  const pos = (c) => at.get(`${c.pr}@${c.head}`) ?? Infinity;
  out.sort((a, b) => (b.priority - a.priority) || (b.starved - a.starved) || (pos(a) - pos(b) || 0) || a.created.localeCompare(b.created) || a.pr - b.pr);
  return { cars: out.map(({ pr, head, ref }) => ({ pr, head, ref })), skipped };
}

/* STABLE FOLD ORDER (#9451 proposal 1, #9503 rec 4b, 2026-12-08). A fold is cumulative, so the SCREEN MEMO answers a
 * car only when every car before it is the same. Oldest-first put a car that had just turned ready ahead of the cars
 * the last screen had measured (run 48122827504: #9343 and #9350 sorted first, so all 13 folds were measured again,
 * 733 s). Of 227 green folds measured on 12-08, 38 missed the memo for this reason alone. So within one tier (priority,
 * then starved: the starvation bound is unchanged) the cars the last screen measured GREEN at their current head keep
 * that screen's order, and the other cars follow, oldest first. The build takes the order from the screen file it
 * builds from, so it folds the cars in the order the screen measured them (screenAccept's verdicts are per fold).
 * RED CARS KEEP THEIR SEAT (#10533, 2026-12-10). A red car was left out of the order (it was dropped from the fold, so
 * it never was a parent of a later fold), so the build seated it after every green car while the screen had measured
 * it among them: #10420 (red alone on the tip, test-helper-ratchets) was screened after #10481,#10487 (fold 29ff7ee0)
 * and built after all 7 greens (fc2f6d57), so four trains read "not screened on this fold" and never told it its red.
 * A red row is no parent of any fold, so its seat changes no other car's fold: every measured car keeps its seat. */
/** The fold order a screen file records: every measured car's `pr@head`, green or red, in fold order ([] when
 *  unreadable). Pure. */
export function screenOrder(text) {
  const s = typeof text === "string" || text == null ? readScreen(text) : text;
  return [...new Set((s?.cars || []).map((c) => `${c.pr}@${c.head}`))]; // a car may hold rows on two folds: its first seat
}

/* EVERY CANDIDATE NAMED (#7916 m6, #7517 phase 7, Bryce D5 A). The body listed only the cars a fold dropped, so a
 * green `land` PR left out by the cap (a bisect halves it) or past the spares the builder gates was in no list at all:
 * "why did #7457 never board" had no answer. Now every ready + `land` PR is aboard or named with its reason.
 * STARVATION BOUND (#7877 P1, Bryce decision A). Oldest-first under a halving cap can pass the same green car over
 * train after train while newer `priority` PRs and reds keep the cap small. A car named WAITING in STARVE_TRAINS
 * recent train bodies seats right after the `priority` cars, so its wait is bounded by that many trains. */
/** The reason prefix of a green car left out only by the cap or the spares limit: the one reason that can starve. */
export const WAITING = "waiting";
/** Trains a car may be passed over (named WAITING) before it seats ahead of the oldest-first order. */
export const STARVE_TRAINS = 3;
/** Candidates neither aboard nor already named get a WAITING row. Pure. */
export function waitingRows({ cands, aboard, named, cap, suspects = new Set() }) {
  const seen = new Set([...aboard.map((c) => c.pr), ...named.map((d) => d.pr)]);
  return cands.filter((c) => !seen.has(c.pr)).map((c) => ({ pr: c.pr, why: `${WAITING}: the next train (${suspects.has(c.pr) && cap < TRAIN_MAX ? `it rode the red train; this one takes ${cap} of its cars (bisect)` : "this one is full"})` }));
}
/** What a red close tells its cars. Not "the next train": with a stack in flight the next train is that stack, rebuilt
 *  on the tip with none of them (#8485 after red #8484, 2026-12-03). */
export const BISECT_NEXT = "A bisect train takes half these cars (the next train built, or the one stacked on a train that is still running)";
/** What a red close with SUSPECT PROBES tells its cars instead of BISECT_NEXT. */
export const PROBE_NEXT = "Each car ran the failed specs alone on the train's base (SUSPECT PROBES): a car red alone is left out until its head changes and the others ride the next train at full size; with no culprit named, a bisect train takes half these cars";
/** What a red close whose UNIT PROBES named a culprit tells its cars (#13839). */
export const UNIT_PROBE_NEXT = "Each car ran the failing unit tests or guards alone on the train's base (UNIT PROBES, twice before a red counts): the car red alone is left out until its head changes and the others ride the next train at full size";
/** The reason prefix of a green car that did not ride the red train, left out of the bisect train: it rides the train
 *  stacked on it (SPLIT BISECT). Not WAITING: an innocent is not passed over, so it counts toward no starvation bound; a
 *  SUSPECT named PARALLEL ("it rode the red train", INNOCENTS FIRST) is passed over, and starvedPrs counts it (#12736). */
export const PARALLEL = "parallel";
/** foldCars' accept for the bisect: at most `cap` of the red train's cars (`suspects`) board; any other car only
 *  passes `accept` (the screen's). Counts only the suspects it let through to a kept car.
 *  SPLIT BISECT (#8353 row 4: the train after a red train was red again 16 of 42 times, 38% against 21% overall, and on
 *  11-28 eleven green cars waited ~4.6 h each behind five red bisect trains): `mode` "suspects" lets ONLY the suspect
 *  half board the bisect train, and every other car is left for the train stacked on it (TWO TRAINS IN FLIGHT: its
 *  speculative CI runs beside the bisect train's, and a red bisect rebases it onto the tip, never halving it); `mode`
 *  "others" is that stacked train: no suspect boards it (they wait on the bisect's verdict), every other car at full
 *  size. "all" (default) is the old mixed train. */
export function bisectAccept({ suspects = new Set(), cap = TRAIN_MAX, accept = null, mode = "all", under = 0, stacked = false }) {
  // `under`: set by planTrain only when train #`under` holds a suspect, so its refusal text is true. `stacked`: a fold
  // stacked on a train that holds none (BISECT ON A STACK below): the suspects WAIT there, so the starvation bound counts it.
  if (!suspects.size || cap >= TRAIN_MAX) return accept;
  let took = 0;
  return (x) => {
    const sus = suspects.has(x.car.pr);
    if (mode === "suspects" && !sus) return { ok: false, why: `${PARALLEL}: the train stacked on this one once it runs, else the next train (it did not ride the red train; the bisect train carries only its suspects)` };
    if (mode === "others" && sus) return { ok: false, why: under ? `${WAITING}: the next train (it rode the red train; train #${under} under this one carries the bisect half)`
      : stacked ? `${WAITING}: the next train (it rode the red train; INNOCENTS FIRST on a stack: the bisect half rides a fold no other car boards, or once a suspect has waited ${STARVE_TRAINS} trains)`
        : `${PARALLEL}: the train stacked on this one (it rode the red train; INNOCENTS FIRST: the bisect half rides on top of the other cars' train)` };
    if (sus && took >= cap) return { ok: false, why: `${WAITING}: the next train (it rode the red train; this one takes ${cap} of its cars, bisect)` };
    const a = accept ? accept(x) : { ok: true };
    if (a?.ok && sus) took++;
    return a;
  };
}
/** Which bisectAccept mode a fold takes. `bisecting`: a halved cap is on; `under`: the PRs aboard the open train this
 *  fold is stacked on (empty: a fold onto the tip); `suspects`: the red train's cars.
 *  STACKED TRAINS (2026-12-03, red #8484 of 11 cars): "others" used to be every stacked fold, so #8488, stacked on
 *  #8485 (a rebased stack holding none of the 11), refused all of them as "train #8485 under this one carries the
 *  bisect half" (land.yml job 144670166625) and no train took the half. "others" now needs a suspect aboard the train
 *  underneath; a fold stacked on a train with none is the bisect train itself ("suspects", with planTrain's mixed
 *  fallback when no suspect boards).
 *  INNOCENTS FIRST (#9184 row 2, 2026-12-08: on 12-06 eleven innocent cars waited 2–3.5 h stacked on serial bisect
 *  trains). A fold onto the TIP is "others": the cars that did not ride the red train go first, onto the tip, at full
 *  size, and the bisect half is the train stacked on them (planTrain folds the suspects onto the tip instead when no
 *  other car boards). A red bisect half then costs the innocents nothing: they are already under it.
 *  BISECT ON A STACK (#9340 row I, Bryce's "Yes, after rows A–D" 2026-12-08 ~08:01Z; run 48002616782): a fold stacked
 *  on a train with no suspect was "suspects", so on 12-08 06:41Z the stack on #9316 (its 3 cars all innocents) carried
 *  #9182 alone and refused 11 innocent cars (7 green) as `parallel` for ~46 min. It now bisects like a fold onto the
 *  tip: "others" (innocents board at full size, the suspects wait; planTrain folds the suspects when no other car
 *  boards). Liveness: once a suspect is in `starved` (named WAITING in STARVE_TRAINS train bodies) the stacked fold is
 *  "suspects" again, so a steady queue of innocents cannot starve the bisect half. Pure. */
export function bisectMode({ bisecting = false, under = new Set(), suspects = new Set(), starved = new Set() } = {}) {
  if (!bisecting) return "all";
  if (!under.size) return "others"; // INNOCENTS FIRST (#9184 row 2): a fold onto the tip carries the cars that were not suspects
  if ([...under].some((pr) => suspects.has(pr))) return "others"; // stacked on the bisect half
  return [...suspects].some((pr) => starved.has(pr)) ? "suspects" : "others"; // BISECT ON A STACK (#9340 row I)
}
/** PRs named WAITING, or PARALLEL with "(it rode the red train" (a suspect passed over by INNOCENTS FIRST), in at
 *  least `bound` of the given train bodies (newest trains, closed or open). #12736 (retro #12729 row 1): #12551, a lone
 *  suspect on folds onto the tip, was named PARALLEL by 5 trains and WAITING by 1, so the bound never fired. Pure. */
export function starvedPrs(bodies, bound = STARVE_TRAINS) {
  const count = new Map();
  const row = new RegExp(`^- #(\\d+): (?:${WAITING}:|${PARALLEL}: [^\\n]*\\(it rode the red train)`, "gm");
  for (const b of bodies || []) {
    const seen = new Set();
    for (const m of String(b || "").matchAll(row)) seen.add(Number(m[1]));
    for (const n of seen) count.set(n, (count.get(n) || 0) + 1);
  }
  return new Set([...count].filter(([, k]) => k >= bound).map(([n]) => n));
}

/* A LANE FOR A BROAD CAR (#8583 A2; Bryce 2026-12-04 07:21Z "Fix them", option A relayed 07:24Z). Since #8540 a car
 * whose retest bound ALONE is over the gate's line (retestBudget `defer`) leads a fold only when no other car boards, and
 * a 1-car fold opened only for an orphan (a green gate, which its retest-broad refusal is not). With a train every ~30
 * min another car always boards, so #8496 (~900 s, 110 unit files) and #8572 (~900 s, tests/helpers/apex-tools-mcp.mjs
 * forces the full suite) starved for hours with `land` (train #8599's "Not in this train", 07:06Z). THE RULE extends the
 * STARVATION BOUND (#7877 P1, Bryce decision A, STARVE_TRAINS; no new number) to that reason: a car named for its
 * retest bound (`- #<n>: … retest bound ~…`, deferred alone or refused with a car aboard) in STARVE_TRAINS train bodies
 * of HISTORY_H, and broad alone now (broadAlone), rides the NEXT train ALONE: a 1-car train, the two-car minimum waived,
 * its own full CI its re-test (it leads unmeasured, as any lead). Several such cars: the first in carCandidates order
 * (`priority`, then starved, then oldest), one per train, never mixed with others; the normal cars ride the train after.
 * Liveness: a broad car that is the only ready car while no train has closed for TRAIN_IDLE_MIN rides at once, since
 * no train would ever name it. */
/** PRs named for their retest bound (`- #<n>: … retest bound ~`) in at least `bound` of the given train bodies. Pure. */
export function broadStarvedPrs(bodies, bound = STARVE_TRAINS) {
  const count = new Map();
  for (const b of bodies || []) {
    const seen = new Set();
    for (const m of String(b || "").matchAll(/^- #(\d+): .*\bretest bound ~/gm)) seen.add(Number(m[1]));
    for (const n of seen) count.set(n, (count.get(n) || 0) + 1);
  }
  return new Set([...count].filter(([, k]) => k >= bound).map(([n]) => n));
}
/** The broad car that gets the lane, or null: the first `ready` car (carCandidates order) that is in `starved`
 *  (broadStarvedPrs) and `broadOf`, or the only ready car when the train path is `idle` and it is `broadOf`. Pure but
 *  for `broadOf`. → car | null. */
export function broadLane({ ready = [], starved = new Set(), broadOf = () => false, idle = false }) {
  for (const c of ready) if (starved.has(c.pr) && broadOf(c)) return c;
  return idle && ready.length === 1 && broadOf(ready[0]) ? ready[0] : null;
}

/** Keep both ends of a move as deletion and addition paths without loading
 * blobs for rename detection. Raw NUL records preserve literal filenames. */
export function treeDiffPaths(git, before, after) {
  const d = git(["diff", "--name-status", "-z", "--no-renames", before, after, "--"]);
  if (d.status !== 0) return { error: gitReason(d.stderr || d.error?.message) };
  return { paths: parseNameStatusZ(d.stdout) };
}

/** Is `car` broad alone on a fold onto `base` (the screen's own retestBudget test with no car aboard)? merge-gate
 *  retestBound over the paths its merge onto `base` changes, tip side `newer` ([]: the car's own breadth; a stacked
 *  train's diff as tip side made four normal cars read broad at 06:53Z, screen job 144879019502). Any doubt
 *  (no merge, a bound error or throw) is not broad: the car keeps the normal path. */
export function broadAlone({ base, newer = [], git, bound, limitMs }) {
  return (car) => {
    const m = git(["merge-tree", "--write-tree", "--no-messages", base, car.head]);
    const tree = m.status === 0 ? String(m.stdout || "").split("\n")[0].trim() : "";
    if (!tree) return false;
    const d = treeDiffPaths(git, base, tree);
    if (d.error) return false;
    try {
      const b = bound(d.paths, { newer });
      return !!b && !b.error && Number.isFinite(b.ms) && b.ms > limitMs;
    } catch { return false; }
  };
}

/** Land runs still queued or running for one PR (#6528), from actions/workflows/land.yml/runs pages: a
 *  pull_request_target run names its PR in `pull_requests`, a retry dispatch in its title (`Land retry pr=<n> …`),
 *  and a `workflow_run` re-gate after a PR's CI (whose `pull_requests` can be empty, and whose run-name is '') carries
 *  that PR's head as `head_sha` / `head_branch` (`heads`: [{number, head:{sha, ref}}], the landing PRs; PR #6561 review).
 *  Deploy-branch runs (sweep, Pages, schedule) name no PR and do not count, nor does `selfRun`, the run building
 *  the train. → Map(pr → run id). Pure. */
/** Pages of 100 read per run status before the builder refuses (landRunsInFlight). */
export const LAND_RUN_PAGES = 5;
export const LIVE_RUN = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
export function landRunsInFlight(pages, { selfRun = "", heads = [] } = {}) {
  const out = new Map();
  for (const page of pages || []) for (const r of page?.workflow_runs || []) {
    if (!r || !LIVE_RUN.has(String(r.status || "")) || String(r.id) === String(selfRun)) continue;
    const prs = (r.pull_requests || []).map((p) => Number(p?.number)).filter(Number.isInteger);
    const m = /^Land retry pr=(\d+)\b/.exec(String(r.display_title || ""));
    if (m) prs.push(Number(m[1]));
    const sha = String(r.head_sha || "").toLowerCase(), branch = String(r.head_branch || "");
    for (const p of heads) {
      const h = String(p?.head?.sha || "").toLowerCase(), ref = String(p?.head?.ref || "");
      if ((h && h === sha) || (ref && branch !== DEPLOY && ref === branch)) prs.push(p.number);
    }
    for (const n of prs) if (!out.has(n)) out.set(n, r.id);
  }
  return out;
}

/** Which green `land` PRs are landing alone (#6528) → Map(pr → why). Armed (auto-merge on): GitHub merges it. Gate
 *  success with a land run still in flight: that run may arm it, unless `trainOpen` (a train is in flight:
 *  trainInFlight): land.yml post then answers "waiting — train #N" and arms only a `deploy:red` fixer, so the PR stays a car
 *  (trains as default, 2026-11-25). Gate success, unarmed, no run: an ORPHAN (its arms lost to the tip, the retry
 *  budget is spent) and a train candidate, never "arms alone". Pure. */
const FIXER_LABEL = "deploy:red"; // merge-gate FIXER_LABEL (imported lazily there, so not imported here)
// `tipRed` (#6686 finding 4): post exempts only the red-tip fixer (its base row passed as the fixer), so a `deploy:red`
// label counts here only while the deploy tip is red; a stale label on a green tip boards like any car.
// DEFERRED CARS (research-ci row 4, #8583): a gate that waits `ci=TRAIN` (D-061) passes only as a train car, so no land
// run can arm it alone. Counted as an ORPHAN whatever runs are in flight (the run that KICKed this build is one of
// them); before this a lone deferred car never made `enough` at a cap of 2 or more and waited for a second car.
export const trainOnlyGate = (why) => /^= merge-gate waiting — /.test(String(why || "")) && ` ${why} `.includes(" ci=TRAIN ");
export function soloLane(landing, { gate = () => "", runs = new Map(), trainOpen = false, tipRed = true, trainOnly = () => false } = {}) {
  const solo = new Map(), orphans = new Set();
  for (const p of landing || []) {
    const n = p?.number;
    if (p?.auto_merge) { solo.set(n, "armed: auto-merge is on (it lands alone)"); continue; }
    if (gate(p) === "pending" && trainOnly(p)) { orphans.add(n); continue; }
    if (gate(p) !== "success") continue;
    if (runs.has(n) && trainOpen && !(tipRed && labelNames(p.labels).includes(FIXER_LABEL))) continue;
    if (runs.has(n)) solo.set(n, `its own gate passed and land run ${runs.get(n)} is still in flight (it may arm alone)`);
    else orphans.add(n);
  }
  return { solo, orphans };
}

/** A train in flight, as land.yml's post, retry and sweep count one (#6686 finding 4): an open, ready `train/` PR of
 *  this repository with `train` + `land` and no `hold`. A draft, held, unlabelled or fork `train/` PR, and a
 *  speculative stacked PR (no `land`), are not. Pure. */
export function trainInFlight(p) {
  const names = labelNames(p?.labels);
  return p?.state === "open" && !p.draft && String(p.head?.ref || "").startsWith(TRAIN_PREFIX)
    && !deployDestinationIssue(p) && !(p.head?.repo?.full_name && p.head.repo.full_name !== REPO)
    && names.includes(TRAIN_LABEL) && names.includes("land") && !names.includes("hold");
}

/** THE moved-head comparison (#10764): a car's live head (lowercase; "" when the pull names none) when it is not the
 *  head the car was screened or boarded at (`car.head`), else null. trainRow, eligibleManifest and the build's
 *  pre-push re-read (staleCars) share it, so the three cannot disagree on what "moved" means. Pure. */
export function movedHead(car, pull) {
  const now = String(pull?.head?.sha || "").toLowerCase();
  return now !== car.head ? now : null;
}

function eligibleManifest(p, pulls) {
  if (!trainInFlight(p) || p.mergeable === false) return null;
  const m = trainManifest(p.body);
  if (m?.cars.some(c => {
    const current = pulls.find(r => r.number === c.pr);
    if (!current) return false;
    const issue = deployDestinationIssue(current);
    // A partial inventory cannot release a reservation on its own (nor can a pull that names no head).
    return (issue && issue !== DESTINATION_UNREADABLE) || Boolean(movedHead(c, current));
  })) return null;
  return m;
}

/** A car's current head only rides a train whose manifest contains that exact commit. */
export function openTrainCarIds(pulls) {
  const ids = new Set();
  for (const p of pulls || []) for (const c of eligibleManifest(p, pulls)?.cars || []) ids.add(`${c.pr}@${c.head}`);
  return ids;
}

export function boardedTrainOf(pr, head, pulls) {
  for (const p of pulls || []) {
    if (eligibleManifest(p, pulls)?.cars.some(c => c.pr === Number(pr) && c.head === head)) return p.number;
  }
  return null;
}

/**
 * land.yml resolve's landable pick (#6055): an open train ahead of its cars, cars of an open train dropped so they
 * cannot take a slot or arm alone, then `priority`, then oldest; at most `cap`. Pure.
 * `rows`: `{ number, head, prio?, created?, train? }` (`train: true` or a `train/` ref marks the train PR).
 * `trainCarIds`: from `openTrainCarIds`.
 */
export function resolveLandable(rows, { trainCarIds = new Set(), cap = RESOLVE_CAP } = {}) {
  const out = [];
  for (const r of rows || []) {
    if (r?.number == null) continue;
    const isTrain = r.train === true || String(r.ref || "").startsWith(TRAIN_PREFIX);
    if (!isTrain && trainCarIds.has(`${r.number}@${r.head}`)) continue;
    const prio = isTrain ? -1 : (r.prio ?? 1);
    out.push({ number: r.number, head: r.head, prio, created: String(r.created || "") });
  }
  out.sort((a, b) => (a.prio - b.prio) || a.created.localeCompare(b.created) || (a.number - b.number));
  return out.slice(0, Math.max(0, cap)).map(({ number, head }) => ({ number, head }));
}

/** A car's own trusted gate (merge-gate evaluate --trusted): every CAR_ROWS row ok. Pure. */
export function carVerdict(v, head = "") {
  if (!v || v.error) return { ok: false, why: `gate error: ${v?.error || "no verdict"}` };
  if (head && v.head && v.head !== head) return { ok: false, why: `head moved to ${v.head.slice(0, 8)}` };
  const bad = CAR_ROWS.filter((k) => !v.rows?.[k]?.ok);
  return bad.length ? { ok: false, why: bad.map((k) => `${k}: ${String(v.rows?.[k]?.evidence || "missing").slice(0, 120)}`).join("; ") } : { ok: true, why: "" };
}

/** Does this car refuse on its `ci` row alone (carVerdict's reading of the same verdict)? Pure. */
const ciRowOnly = (v, head = "") => !!v && !v.error && !(head && v.head && v.head !== head) && CAR_ROWS.every((k) => (k === "ci" ? v.rows?.ci && !v.rows.ci.ok : v.rows?.[k]?.ok));

/** The specs a red train's OWN run failed: `ownFailed` (pastTrains: the result mark's `failed`), else `failed`.
 *  #14060: a pastTrains row's `failed` also holds the manifest's riding specs (FAILED SPECS RIDE ON), which that train
 *  only re-ran: #14057 rode track-designer from #14054 and went red on a unit test alone. Pure. */
export const ownFailed = (t) => cleanFailed(Array.isArray(t?.ownFailed) ? t.ownFailed : t?.failed);
/** The previous red train the tip-wide rule compares `train` with: the newest car red in `reds` (newest first; no
 *  `cause`, closed before `train` when it has a close time) whose OWN run failed `train`'s first own spec, else null.
 *  #14060: train #14058 failed track-designer; the newest car red before it (#14057, a unit red on other cars) never
 *  failed it, while #14054, which did, carried #14026 too. Pure. */
export function sameSpecRed(train, reds) {
  const spec = ownFailed(train)[0] || "";
  if (!spec) return null;
  const at = train?.closed ? Date.parse(train.closed) : Infinity;
  return (reds || []).find((t) => t && t !== train && t.outcome === "red" && !t.cause && Date.parse(t.closed) < at && ownFailed(t).includes(spec)) || null;
}

/** This red train's first own failed spec also failed `prev` (sameSpecRed's pick), and the two car sets share no PR.
 *  That is a tip-wide spec (it stranded #8887 and #8896), not a car that must sit out until its head changes. Pure. */
export function tipWideSpecRed(train, prev) {
  if (!train || !prev) return false;
  if ((train.outcome && train.outcome !== "red") || (prev.outcome && prev.outcome !== "red")) return false;
  if (train.cause || prev.cause) return false;
  const spec = ownFailed(train)[0] || "";
  if (!spec || !ownFailed(prev).includes(spec)) return false;
  const ids = (t) => new Set((t.cars || []).map((c) => Number(c.pr)));
  const a = ids(train), b = ids(prev);
  if (!a.size || !b.size) return false;
  for (const n of a) if (b.has(n)) return false;
  return true;
}

/** A red close whose first spec also failed the previous red train on a disjoint car set: `tipRed`, so the cars are
 *  not added to the "alone in a red train" exclude set. Outcome stays red (the run was red). Pure. */
export function applyTipWide(d, { failed = [], cars = [], prev = null } = {}) {
  if (!d || d.outcome !== "red" || d.cause || d.tipRed) return d;
  if (!tipWideSpecRed({ outcome: "red", failed, cars }, prev)) return d;
  return { ...d, tipRed: true };
}

/** Closed trains ({cars, outcome, closed, cause?}) → the next train's cap on the red train's own cars (`suspects`), and
 *  the cars left out. The newest red or stale close decides; a merged train after it ends a bisect only by carrying a
 *  suspect. A red with a recorded `cause` (NOT THE CARS' RED: tip-carried, stale baseline) is no car red: it
 *  ends a bisect like a stale close and halves nothing. A tip-wide spec red (`tipRed`, or the same first spec on the
 *  previous red train with a disjoint car set) is not added to `exclude`. Cars outside `suspects` board at full size
 *  (planTrain). `heads` (optional Map pr → current head sha, the open PRs): when EVERY suspect's current head differs
 *  from the head it rode the red train at, the bisect ends (#12736: #12551 rode red #12562 alone, pushed a new head,
 *  and stayed the only suspect for 5 h; the head it rode is no longer under test). A suspect with no known head
 *  (closed, or `heads` not given) counts as unchanged. Pure. */
export function trainHistory(closed, { now = Date.now(), hours = HISTORY_H, max = TRAIN_MAX, heads = null } = {}) {
  // GitHub lists pulls by last update; edits to an older train can move it ahead of a later closure.
  const recent = (closed || []).filter((t) => t && now - Date.parse(t.closed) <= hours * 3600_000)
    .sort((a, b) => Date.parse(b.closed) - Date.parse(a.closed));
  const exclude = new Set();
  const carRed = (t) => t.outcome === "red" && !t.cause;
  const reds = recent.filter(carRed);
  const skip = new Set();
  for (let i = 0; i < reds.length; i++) {
    if (reds[i].tipRed) skip.add(reds[i]);
    const prev = sameSpecRed(reds[i], reds.slice(i + 1));
    if (prev && tipWideSpecRed(reds[i], prev)) { skip.add(reds[i]); skip.add(prev); }
  }
  for (const t of recent) if (carRed(t) && t.cars.length === 1 && !skip.has(t)) exclude.add(`${t.cars[0].pr}@${t.cars[0].head}`);
  // BISECT MEMORY (2026-12-19, merge-train analysis P1). The suspects are the cars of the newest CAR red. A stale close
  // (owner push, tip red, cause-red) proves nothing about them, so it no longer ends the bisect (#13743 wiped one). A
  // merged train clears only the suspects it carried; the rest stay suspects at half their number. Before this, the
  // innocent half merging set the culprit loose at full size (#13781 → #13792 merged → #13799 and #13800 red again).
  // A merged train with none of them proves nothing (2026-12-03: #8488 → #8500). Exclusions stay tied to proven red
  // lone-car heads.
  const last = recent.find(carRed) || null;
  const at = last ? recent.indexOf(last) : -1;
  const cleared = new Set(recent.slice(0, Math.max(at, 0)).filter((t) => t.outcome === "merged").flatMap((t) => t.cars.map((c) => c.pr)));
  const left = last ? last.cars.filter((c) => !cleared.has(c.pr)) : [];
  const sus = new Set(left.map((c) => c.pr));
  const moved = (c) => { const h = heads?.get(c.pr); return Boolean(h && c.head) && String(h).toLowerCase() !== String(c.head).toLowerCase(); };
  const red = sus.size > 0 && !left.every(moved); // #12736: every remaining suspect pushed a new head since the red train
  const cap = red ? Math.max(1, Math.floor(Math.min(left.length, last.cars.length) / 2)) : max;
  return { cap: Math.min(cap, max), exclude, suspects: red ? sus : new Set() };
}

/** DYNAMIC SIZE: closed trains ({number?, cars, outcome, closed, cause?}) → how many cars the next train takes,
 *  { size, why }. Additive increase, reset on red, replayed oldest first over the window from `base`:
 *  - a MERGED train that carried at least the size it was offered is FULL; TRAIN_GROW_AFTER full trains in a row grow
 *    the size to the last one's car count + TRAIN_STEP, never past `max` (8, 8 → 10; 10, 10 → 12), and the count
 *    starts again;
 *  - a CAR RED (red, no `cause`) puts the size back to `base`; trainHistory's halving of the red train's own cars is
 *    separate and still applies (planTrain prints the smaller of the two);
 *  - a stale close, or a red with a recorded `cause` (NOT THE CARS' RED: base red, tip-carried), is neutral: it
 *    neither grows nor shrinks the size and does not break a run of full trains (#15610);
 *  - a merged train of at least `base` cars but fewer than the size is neutral too: it was built before the size grew,
 *    or is a stack at STACK_MAX; a smaller merged train (a drained queue, a lane, a bisect half) is back to `base`.
 *  DEMAND: `waiting` (the candidates of this plan) at or under `base` keeps `base`: nothing to grow for.
 *  The size a past train was offered is not in its manifest, so it is the replayed one. Pure. */
export function trainSize(closed, { now = Date.now(), hours = HISTORY_H, base = TRAIN_BASE, max = TRAIN_MAX, waiting = Infinity } = {}) {
  const top = Math.max(1, max), floor = Math.max(1, Math.min(base, top));
  const recent = (closed || []).filter((t) => t && now - Date.parse(t.closed) <= hours * 3600_000)
    .sort((a, b) => Date.parse(a.closed) - Date.parse(b.closed));
  const name = (t) => (t.number ? `train #${t.number}` : "a train");
  let size = floor, why = "base", run = [];
  for (const t of recent) {
    const n = (t.cars || []).length;
    if (t.outcome === "red" && !t.cause) {
      why = size > floor ? `reset: ${name(t)} red, was ${size}` : `reset: ${name(t)} red`;
      size = floor; run = [];
    } else if (t.outcome !== "merged") continue;
    else if (n >= size) {
      run.push(t);
      if (run.length < TRAIN_GROW_AFTER) continue;
      const next = Math.min(top, n + TRAIN_STEP);
      if (next > size) { size = next; why = `${TRAIN_GROW_AFTER} full green trains${run.every((r) => r.number) ? `: ${run.map((r) => `#${r.number}`).join(", ")}` : ""}${size === top ? "; the ceiling" : ""}`; }
      run = [];
    } else if (n < floor) {
      if (size > floor) why = `reset: ${name(t)} merged with ${n} car${n === 1 ? "" : "s"}, was ${size}`;
      size = floor; run = [];
    }
  }
  if (size > floor && waiting <= floor) return { size: floor, why: `base: ${waiting} car${waiting === 1 ? "" : "s"} wait, no more than ${floor}` };
  return { size, why };
}

/* TARGETED SUSPECT (Bryce 2026-12-04 04:36Z "drop the failing car straight away"). Train #8547 (8 cars) went red on
 * tests/unit/change-driver-tools.test.mjs, which spawns tools/ci/tooling-fast.mjs, and only #8526's diff held that
 * file; halving 8 cars costs up to 3 rounds of ~26 min. The red close records its failing tests (`failed` specs from
 * junit, `units` from the tooling-fast FAIL blocks); the next plan matches them against each suspect car's diff: a car
 * whose diff touches a failing test file itself, or a tools/ or js/ file that test names (a path in its text: an import
 * or a spawn). Matches are tiered, strongest first (MATCH_TIERS): the test file itself, a tools/ file it names, a js/
 * file it names; the first tier with any hit decides (#8547: the test names js/game.js as plan INPUT, which #8523
 * touched, and spawns tools/ci/tooling-fast.mjs, which #8526 touched: tier 2 holds only #8526). EXACTLY ONE car at
 * that tier → the suspect set is that car, the cap 1: the bisect train carries it alone and every other car rides the
 * stacked train at full size. Zero, two or more, or any diff unread → halving, unchanged. A wrong pick costs one round:
 * the lone car merges green, which ends the bisect, and the culprit goes red again in the stacked train. */
/** Match tiers: [label, (file, test, text) → bool], strongest first.
 *  @type {ReadonlyArray<[string, (f: string, t: string, text: string) => boolean]>} */
export const MATCH_TIERS = Object.freeze([
  ["touches the failing test", (f, t, _text) => f === t],
  ["touches a tools/ file the test names", (f, t, text) => f.startsWith("tools/") && text.includes(f)],
  ["touches a js/ file the test names", (f, t, text) => f.startsWith("js/") && text.includes(f)],
]);
/** The newest car red (red, no `cause`) in the window, as trainHistory picks it: the train whose cars are the
 *  suspects (BISECT MEMORY: a stale close no longer replaces it). Pure. */
export function lastClose(closed, { now = Date.now(), hours = HISTORY_H } = {}) {
  return (closed || []).filter((t) => t && now - Date.parse(t.closed) <= hours * 3600_000 && t.outcome === "red" && !t.cause)
    .sort((a, b) => Date.parse(b.closed) - Date.parse(a.closed))[0] || null;
}
/** A car's diff (`files`) against the failing tests (`texts`: Map test → source) → the strongest hit
 *  { tier, file, test }, or null. Pure. */
export function carTestMatch(files, texts) {
  for (let tier = 0; tier < MATCH_TIERS.length; tier++) {
    for (const [test, text] of texts) for (const f of files || []) if (MATCH_TIERS[tier][1](f, test, String(text || ""))) return { tier, file: f, test };
  }
  return null;
}
/** → { pr, why } when exactly one suspect holds the strongest tier any suspect hits, else null. `tests`: the red
 *  train's failing test files; `filesOf(pr)` → its diff paths, null when unread (any unread suspect → null: it could be
 *  the culprit); `textOf(test)` → the test's source ("" when unread). Pure but for the two readers. */
export function targetSuspect({ suspects, tests, filesOf, textOf = (_t) => "" }) {
  if (!suspects?.size || suspects.size < 2 || !tests?.length) return null;
  const texts = new Map(tests.map((t) => [t, textOf(t)]));
  const hits = [];
  for (const pr of suspects) {
    const files = filesOf(pr);
    if (!Array.isArray(files)) return null;
    const h = carTestMatch(files, texts);
    if (h) hits.push({ pr, ...h });
  }
  const top = Math.min(...hits.map((h) => h.tier));
  const best = hits.filter((h) => h.tier === top);
  if (best.length !== 1) return null;
  const h = best[0];
  return { pr: h.pr, why: h.tier === 0 ? `its diff ${MATCH_TIERS[0][0]}, ${h.test}` : `its diff touches ${h.file}, which ${h.test} names` };
}

/* NAMED SUSPECTS (#15298 R3). Train #15264 (8 cars) went red on tests/unit/vstd-invariant.test.mjs, whose output printed
 * a line of `js/input/adaptive-assists.js`: a file only #15238 touched. The test's source names no such path (it scans the
 * module roster), so targetSuspect named nobody and 7 innocent cars waited out a bisect. The red close now records the
 * repo paths each failing unit file's failure output prints (`named`). The suspects are the cars whose diff touches a
 * printed path or the failing test itself, ONLY when every failing test is explained that way and at least one car is
 * cleared; else targetSuspect, then halving, as before. A wrong pick costs one round, as a targeted suspect does. */
const PRINTED_PATH = /(?<![\w.-])(?:(?:js|css|tools|tests|types|docs|assets|\.github|\.claude)\/[\w./-]*\w\.[a-z0-9]+|(?<!\/)(?:index\.html|sw\.js))(?![\w-])/g;
/** More printed paths than this for one test is a listing, not a pointer: that test names nobody. */
export const NAMED_MAX = 20;
/** A result mark's `named` (untrusted: unit file → printed paths) → the valid rows, or null when none. Pure. */
export function cleanNamed(named) {
  const out = {};
  for (const t of cleanSig(Object.keys(named && typeof named === "object" ? named : {}))) {
    const paths = [...new Set((Array.isArray(named[t]) ? named[t] : []).map(String).filter((p) => p !== t && !p.includes("..") && p.match(PRINTED_PATH)?.[0] === p))].sort();
    if (paths.length && paths.length <= NAMED_MAX) out[t] = paths;
  }
  return Object.keys(out).length ? out : null;
}
/** The failed jobs' logs → cleanNamed's map. Reads the failures' detail lines only, never a test's name (it states what
 *  the test covers) nor a node_modules frame. Null when any failed job's log is unread or shows no failing unit file:
 *  that job's failure is unexplained, and could be a "cleared" car's. Pure. */
export function namedPaths(logs) {
  if ((logs || []).some((t) => !toolingFails(t).size)) return null;
  const named = {};
  for (const text of logs || []) for (const [t, r] of toolingFails(text)) {
    (named[t] ??= []).push(...r.lines.filter((l) => !l.includes("node_modules")).flatMap((l) => l.match(PRINTED_PATH) || []));
  }
  return cleanNamed(named);
}
/** → { prs, why } when the failure output points at some of the suspects and clears the rest, else null (also when any
 *  suspect's diff is unread). `tests`: the red's failing tests, specs included; `named`: cleanNamed's map. Pure. */
export function namedSuspects({ suspects, tests, named, filesOf }) {
  if (!named || !tests?.length || !(suspects?.size >= 2)) return null;
  const diffs = new Map([...suspects].map((pr) => [pr, filesOf(pr)]));
  if ([...diffs.values()].some((f) => !Array.isArray(f))) return null;
  const why = new Map();
  for (const t of tests) {
    const paths = [t, ...(named[t] || [])];
    const hits = [...diffs].map(([pr, files]) => [pr, paths.find((p) => files.includes(p))]).filter(([, p]) => p);
    if (!hits.length) return null; // a failure no car explains could be a cleared car's
    for (const [pr, p] of hits) if (!why.has(pr)) why.set(pr, `#${pr} touches ${p}, ${p === t ? "the failing test" : `printed by ${t}`}`);
  }
  if (why.size === suspects.size) return null;
  return { prs: [...why.keys()], why: [...why.values()].join("; "), named: true };
}

// ---- git: fold and verify -------------------------------------------------------------------------------

/** The commit message of one car's merge, as GitHub writes it. Pure. */
export const carMessage = (c, owner = REPO.split("/")[0]) => `Merge pull request #${c.pr} from ${owner}/${c.ref || `pr-${c.pr}`}\n\nmerge-train car #${c.pr}`;

// ---- ratchet fragment re-snap (#6528; FRAGMENT RE-SNAP in the header) ------------------------------------

export const RATCHETS_JSON = "tests/data/ratchets.json";
export const FRAG_DIR_REL = "tests/data/ratchets.d";
const resnapLine = (r) => `${r.file} ${r.metric} ${r.over > 0 ? "+" : ""}${r.over}`;

/** One over row on the fold after a car's merge → { ok, why }. `over` = value − effective ceiling on the fold,
 *  `parentOver` = the same row before this car, `own` = the car's own growth of the row since its merge base (null:
 *  unmeasurable), `delta` = what the car's fragment already carries for it, `baseSlack` = ceiling − value of the row at
 *  the car's merge base (the room its own snap counted on), `slackMax` = the entry's slack rule. The room is
 *  min(own − delta, baseSlack): own − delta past baseSlack means the car was over its own ceiling at its head. Pure. */
export function resnapVerdict({ file, metric, over, parentOver = 0, own, delta = 0, baseSlack, slackMax }) {
  if (!(over > 0)) return { ok: false, why: "not over" };
  if (parentOver > 0) return { ok: false, why: `the fold was already over by ${parentOver} before this car: not its overage` };
  const hook = autoRaiseBlockReason({ file, metric, over, slackMax, tree: false });
  if (hook) return { ok: false, why: hook };
  if (!Number.isFinite(own) || !Number.isFinite(baseSlack)) return { ok: false, why: "its own growth since its merge base is unmeasurable" };
  const room = Math.max(0, Math.min(own - delta, baseSlack));
  if (over > room) return { ok: false, why: `over by ${over}, but the car grows it by ${own} since its merge base (slack ${baseSlack} there) and its fragment carries ${delta}: growth past its own budget` };
  return { ok: true, why: "" };
}

/** Re-snap `car`'s fragment on `tree` (the clean merge of the car onto `parent`). Writes only git objects (a blob and
 *  a tree, through a private index file). Deterministic in its inputs, so verifyTrain re-derives it.
 *  → { tree, resnapped: [{file, metric, over}], refused: [{file, metric, over, why}] }. */
export function resnapTree({ tree, parent, car, base, git }) {
  const out = { tree, resnapped: [], refused: [] };
  const name = fragmentName(car?.ref || "");
  if (!name) return out;
  const blob = (rev, p) => { const r = git(["cat-file", "blob", `${rev}:${p}`], { maxBuffer: 64 << 20 }); return r.status === 0 ? r.stdout : null; };
  const effective = (rev) => {
    const raw = blob(rev, RATCHETS_JSON);
    if (raw === null) return null;
    const ls = git(["ls-tree", "--name-only", `${rev}:${FRAG_DIR_REL}`]);
    const frags = (ls.status === 0 ? ls.stdout.split("\n").filter((f) => f.endsWith(".json")).sort() : [])
      .map((f) => ({ name: f, data: JSON.parse(blob(rev, `${FRAG_DIR_REL}/${f}`) || "{}") }));
    return { data: applyFragments(JSON.parse(raw), frags), frag: frags.find((f) => f.name === name)?.data || null };
  };
  const mbR = git(["merge-base", car.head, base]);
  if (mbR.status !== 0) return out;
  const mb = mbR.stdout.trim();
  const touched = new Set(git(["diff", "--name-only", "--no-renames", mb, car.head]).stdout.split("\n").filter(Boolean));
  let now, before, atMb;
  try { now = effective(tree); before = effective(parent); atMb = effective(mb); } catch { return out; }
  if (!now) return out;
  const measure = (rev, file, metric) => { const t = blob(rev, file); return t === null ? null : METRICS[metric](file, t); };
  const rows = [];
  try {
    for (const [file, metrics] of Object.entries(now.data.files || {})) {
      if (!touched.has(file)) continue;
      for (const [metric, raw] of Object.entries(metrics)) {
        if (!AUTO_RAISE_METRICS.has(metric)) continue;
        const value = measure(tree, file, metric);
        if (value === null) continue;
        const { ceiling, slackMax } = ratchetEntry(raw, `${file} ${metric}`);
        const over = value - ceiling;
        if (over <= 0) continue;
        const pRaw = before?.data.files?.[file]?.[metric], pValue = measure(parent, file, metric);
        const parentOver = pRaw === undefined || pValue === null ? 0 : Math.max(0, pValue - ratchetEntry(pRaw, file).ceiling);
        const atHead = measure(car.head, file, metric), atBase = measure(mb, file, metric);
        const own = atHead === null ? null : atHead - (atBase ?? 0);
        const mbRaw = atMb?.data.files?.[file]?.[metric];
        const baseSlack = mbRaw === undefined || atBase === null ? 0 : ratchetEntry(mbRaw, file).ceiling - atBase;
        const delta = now.frag?.files?.[file]?.[metric] || 0;
        const v = resnapVerdict({ file, metric, over, parentOver, own, delta, baseSlack, slackMax });
        if (v.ok) rows.push({ file, metric, value, ceiling, over });
        else out.refused.push({ file, metric, over, why: v.why });
      }
    }
  } catch { return { tree, resnapped: [], refused: [] }; /* a malformed ceiling: no re-snap; the screen and gate judge it */ }
  if (!rows.length) return out;
  const frag = mergeFragment(JSON.parse(JSON.stringify(now.frag || {})), rows);
  const empty = !Object.keys(frag.files || {}).length && !Object.keys(frag.tree || {}).length;
  const fpath = `${FRAG_DIR_REL}/${name}`;
  const gd = git(["rev-parse", "--absolute-git-dir"]);
  if (gd.status !== 0) return out;
  const env = { ...process.env, GIT_INDEX_FILE: path.join(gd.stdout.trim(), `apex-resnap-${process.pid}.index`) };
  try {
    if (git(["read-tree", tree], { env }).status !== 0) return out;
    if (empty) { if (git(["update-index", "--force-remove", fpath], { env }).status !== 0) return out; }
    else {
      const h = git(["hash-object", "-w", "--stdin"], { input: stableStringify(frag) });
      if (h.status !== 0 || git(["update-index", "--add", "--cacheinfo", `100644,${h.stdout.trim()},${fpath}`], { env }).status !== 0) return out;
    }
    const wt = git(["write-tree"], { env });
    if (wt.status !== 0) return out;
    return { tree: wt.stdout.trim(), resnapped: rows.map(({ file, metric, over }) => ({ file, metric, over })), refused: out.refused };
  } finally { fs.rmSync(env.GIT_INDEX_FILE, { force: true }); }
}

// ---- must-shrink baselines regenerated on the fold (#7906 m2, #7739 R4) ---------------------------------------
// A shrink-only fixture (a count that may only fall) that two cars both edit conflicts on the fold, and a car that
// lowers it can leave the fold's copy stale. The registry (read from the train's BASE, the deploy branch: a car cannot
// add an entry) names each fixture; this file holds each entry's derive (pure git reads, no PR code). On every car's
// merge the fixture is re-derived from the fold's tree and written ONLY when every count is ≤ the parent's baseline plus
// the car's own raise since its merge base (a stale car copy raises nothing): any other call keeps the fixture (its test stays red; a conflict drops the
// car as before). Deterministic in its inputs, so verifyTrain re-derives it.

export const SHRINK_REGISTRY = "tests/data/must-shrink-baselines.json";
/** tests/unit/transition-direct-calls.test.mjs: the inline reset calls of the race transitions (it imports these). */
export const TRANSITIONS = Object.freeze([
  ["startRaceBody", "js/game.js", String.raw`async function startRaceBody\s*\([^)]*\)\s*\{`],
  ["redFlagRestart", "js/game.js", String.raw`\bfunction redFlagRestart\s*\([^)]*\)\s*\{`],
  ["endRace", "js/game.js", String.raw`\bfunction endRace\s*\([^)]*\)\s*\{`],
  ["quitToMenu", "js/game.js", String.raw`\bfunction quitToMenu\s*\([^)]*\)\s*\{`],
  ["resetEpisodeOwners", "js/game.js", String.raw`\bresetEpisodeOwners\s*\(\s*\)\s*\{`],
  ["LapRetry.retry", "js/race/lap-retry.js", String.raw`\bfunction retry\s*\(\s*\)\s*\{`],
]);
export const RESET_CALL = /([A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*?)\??\.(reset|clear|release|stop)\s*\(/g;

/** Blank out comments, strings and template text, keeping every offset. Pure. */
export function stripSource(src) {
  const out = src.split("");
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== "\n") out[k] = " "; };
  for (let i = 0; i < src.length;) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") { let j = src.indexOf("\n", i); if (j < 0) j = src.length; blank(i, j); i = j; }
    else if (c === "/" && d === "*") { let j = src.indexOf("*/", i + 2); j = j < 0 ? src.length : j + 2; blank(i, j); i = j; }
    else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) { if (src[j] === "\\") j++; j++; }
      blank(i + 1, j); i = j + 1;
    } else i++;
  }
  return out.join("");
}

/** The braced body that opens at the end of `decl`'s match; throws when absent or unbalanced. Pure. */
export function bodyOf(text, decl) {
  const m = new RegExp(decl).exec(text);
  if (!m) throw new Error("declaration not found: " + decl);
  const open = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open, i + 1);
  }
  throw new Error("unbalanced body: " + decl);
}

/** { transition: { "receiver.method": count } } (keys sorted) from `read(path)` → text. Throws on a missing file. */
export function transitionDirectCalls(read) {
  const out = {};
  for (const [name, file, decl] of TRANSITIONS) {
    const text = read(file);
    if (text === null || text === undefined) throw new Error(`${file} unreadable`);
    const counts = {};
    for (const m of bodyOf(stripSource(text), decl).matchAll(RESET_CALL)) { const k = m[1] + "." + m[2]; counts[k] = (counts[k] || 0) + 1; }
    out[name] = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
  return out;
}
/** The fixture text exactly as the test's UPDATE writes it. */
export const baselineText = (v) => JSON.stringify(v, null, 2) + "\n";
/** Registry id → derive(read). Only ids named here are honored. */
export const SHRINK_DERIVE = Object.freeze({ "transition-direct-calls": transitionDirectCalls });

const flatCounts = (v) => { const o = new Map(); for (const [g, ks] of Object.entries(v || {})) for (const [k, n] of Object.entries(ks || {})) o.set(`${g}\t${k}`, Number(n) || 0); return o; };
/** Shrink-only: every derived count is ≤ the parent's baseline plus the car's OWN raise since its merge base (a
 *  stale car fixture raises nothing; a missing key is 0). → the offending keys. Pure. */
export function shrinkOver(derived, { parent, car, mb }) {
  const P = flatCounts(parent), C = flatCounts(car), M = flatCounts(mb);
  const allow = (k) => (P.get(k) || 0) + Math.max(0, (C.get(k) || 0) - (M.get(k) || 0));
  return [...flatCounts(derived)].filter(([k, n]) => n > allow(k)).map(([k, n]) => `${k.replace("\t", " ")} ${allow(k)}→${n}`);
}

/** The registered fixture paths at `rev` (the train base). [] when absent or malformed. */
export function shrinkEntries(rev, git) {
  const r = git(["cat-file", "blob", `${rev}:${SHRINK_REGISTRY}`]);
  if (r.status !== 0) return [];
  try {
    return (JSON.parse(r.stdout).baselines || []).filter((e) => SHRINK_DERIVE[e?.id] && typeof e.fixture === "string");
  } catch { return []; }
}

/** Re-derive every registered fixture on `tree` (the merge of `car` onto `parent`). Writes only git objects.
 *  → { tree, regenerated: [id], unresolved: [path] } (`unresolved` ⊆ `conflicted`: a conflicted path left as is). */
export function shrinkTree({ tree, parent, car, base, git, conflicted = [] }) {
  const entries = shrinkEntries(base, git);
  const blob = (rev, p) => { const r = git(["cat-file", "blob", `${rev}:${p}`], { maxBuffer: 64 << 20 }); return r.status === 0 ? r.stdout : null; };
  const json = (t) => { try { return t === null ? null : JSON.parse(t); } catch { return null; } };
  const writes = [], regenerated = [];
  const mbR = entries.length ? git(["merge-base", parent, car.head]) : null;
  const mb = mbR?.status === 0 ? mbR.stdout.trim() : "";
  for (const e of entries) {
    let derived;
    try { derived = SHRINK_DERIVE[e.id]((p) => blob(tree, p)); } catch { continue; }
    const text = baselineText(derived);
    if (blob(tree, e.fixture) === text) continue;
    if (!mb || shrinkOver(derived, { parent: json(blob(parent, e.fixture)), car: json(blob(car.head, e.fixture)), mb: json(blob(mb, e.fixture)) }).length) continue;
    writes.push([e.fixture, text]); regenerated.push(e.id);
  }
  const written = new Set(writes.map(([p]) => p));
  const unresolved = conflicted.filter((p) => !written.has(p));
  if (!writes.length) return { tree, regenerated, unresolved };
  const gd = git(["rev-parse", "--absolute-git-dir"]);
  if (gd.status !== 0) return { tree, regenerated: [], unresolved: conflicted };
  const env = { ...process.env, GIT_INDEX_FILE: path.join(gd.stdout.trim(), `apex-shrink-${process.pid}.index`) };
  try {
    if (git(["read-tree", tree], { env }).status !== 0) return { tree, regenerated: [], unresolved: conflicted };
    for (const [p, t] of writes) {
      const h = git(["hash-object", "-w", "--stdin"], { input: t });
      if (h.status !== 0 || git(["update-index", "--add", "--cacheinfo", `100644,${h.stdout.trim()},${p}`], { env }).status !== 0) return { tree, regenerated: [], unresolved: conflicted };
    }
    const wt = git(["write-tree"], { env });
    return wt.status === 0 ? { tree: wt.stdout.trim(), regenerated, unresolved } : { tree, regenerated: [], unresolved: conflicted };
  } finally { fs.rmSync(env.GIT_INDEX_FILE, { force: true }); }
}

/* THE TIP'S DELETION ON THE FOLD (research-ci row 6, #8583 A3 evidence c7404837003). A path the tip made BUILT
 * (gitignored, rebuilt by ensure-built), ON_DEMAND or RETIRED conflicts with an older car only as modify/delete: the
 * tip deleted it, the car still edits it. js/roster.js left git at #8548 and every open car that touched it was left out
 * of train #8595 with `conflicts in js/roster.js (sync-pr.mjs)`; three of those syncs existed for nothing else. The
 * cure is deploy.mjs cureableConflicts' builtF (take the deletion) and needs no PR code, so the fold runs it: the lists
 * come from the PARENT's tools/lib/generated-paths.mjs, and the choice is the `remove` half of conflict-cure.mjs
 * planTipCures with no branch lists (the fold has none) and `tipTracks` = the parent's tree holds the path. Only
 * `remove`: a GENERATED path's cure regenerates, which runs PR code, so it stays sync-pr's (#8616) and the car is
 * still left out. INLINED, NOT IMPORTED: this module is in the gate's import closure, and an import would make
 * conflict-cure.mjs a gate module that merge-gate's PROTECTED_CONFIG_PATH must name; merge-train.test.mjs pins this
 * copy to planTipCures on the same inputs. */
const PATH_LISTS = "tools/lib/generated-paths.mjs";
const GONE_LISTS = Object.freeze(["BUILT_PATHS", "ON_DEMAND_PATHS", "RETIRED_PATHS"]);
const NEVER_WHOLE = Object.freeze(["package.json", "index.html", "tests/data/ratchets.json"]);

/** The conflicted paths the tip lists as BUILT, ON_DEMAND or RETIRED (in generated-paths.mjs's SOURCE `src`) and no
 *  longer tracks (`tipTracks(f)` false); never a partly authored file (NEVER_WHOLE). Pure. */
export function tipGone({ conflicted = [], src = "", tipTracks = () => true } = {}) {
  const listed = new Set(GONE_LISTS.flatMap((name) => {
    const m = new RegExp(`export\\s+const\\s+${name}\\s*=\\s*Object\\.freeze\\(\\[([\\s\\S]*?)\\]\\)`).exec(String(src || ""));
    return m ? [...m[1].matchAll(/["']([^"'\n]+)["']/g)].map((x) => x[1]) : [];
  }));
  return [...new Set(conflicted)].filter((f) => !NEVER_WHOLE.includes(f) && listed.has(f) && !tipTracks(f));
}

/** The conflicted paths the fold cures by the tip's deletion, and `tree` without them. Writes only git objects.
 *  → { tree, removed: [path] } (removed [] leaves `tree` as is). */
export function tipDeletions({ tree, parent, conflicted, git }) {
  const src = conflicted.length ? git(["cat-file", "blob", `${parent}:${PATH_LISTS}`]) : null;
  if (!src || src.status !== 0) return { tree, removed: [] };
  const remove = tipGone({ conflicted, src: src.stdout, tipTracks: (f) => git(["cat-file", "-e", `${parent}:${f}`]).status === 0 });
  if (!remove.length) return { tree, removed: [] };
  const gd = git(["rev-parse", "--absolute-git-dir"]);
  if (gd.status !== 0) return { tree, removed: [] };
  const env = { ...process.env, GIT_INDEX_FILE: path.join(gd.stdout.trim(), `apex-tipcure-${process.pid}.index`) };
  try {
    if (git(["read-tree", tree], { env }).status !== 0) return { tree, removed: [] };
    if (git(["update-index", "--force-remove", "--", ...remove], { env }).status !== 0) return { tree, removed: [] };
    const wt = git(["write-tree"], { env });
    return wt.status === 0 ? { tree: wt.stdout.trim(), removed: remove } : { tree, removed: [] };
  } finally { fs.rmSync(env.GIT_INDEX_FILE, { force: true }); }
}

/** One car's merge onto `parent` as the build and verifyTrain both make it: merge-tree, tipDeletions, resnapTree,
 *  shrinkTree. A conflict only in registered fixtures that shrinkTree resolves, or in paths the tip deleted as BUILT or
 *  RETIRED (tipDeletions), is clean (both parents' trees, so deterministic). → { tree, resnapped, refused,
 *  regenerated, cured } or { conflict: [path], status }. */
export function carTree({ parent, car, base, git }) {
  const mt = git(["merge-tree", "--write-tree", "--name-only", "--no-messages", parent, car.head]);
  const lines = String(mt.stdout || "").split("\n");
  const all = mt.status === 1 ? [...new Set(lines.slice(1).filter(Boolean))] : [];
  const td = mt.status === 1 ? tipDeletions({ tree: lines[0].trim(), parent, conflicted: all, git }) : { tree: lines[0].trim(), removed: [] };
  const conflicted = all.filter((p) => !td.removed.includes(p));
  if (mt.status !== 0 && !(mt.status === 1 && td.removed.length && !conflicted.length)) {
    const fixtures = new Set(shrinkEntries(base, git).map((e) => e.fixture));
    if (mt.status !== 1 || !conflicted.length || !conflicted.every((p) => fixtures.has(p))) return { conflict: all, status: mt.status, stderr: String(mt.stderr || "") };
  }
  const rs = resnapTree({ tree: td.tree, parent, car, base, git });
  const sh = shrinkTree({ tree: rs.tree, parent, car, base, git, conflicted });
  if (sh.unresolved.length) return { conflict: all, status: 1, stderr: "" };
  return { tree: sh.tree, resnapped: rs.resnapped, refused: rs.refused, regenerated: sh.regenerated, cured: td.removed };
}

/** The fold commits' author and committer (foldCars, and the PARALLEL SCREEN's look-ahead folds). */
const TRAIN_IDENT = Object.freeze({ GIT_AUTHOR_NAME: "merge-train", GIT_AUTHOR_EMAIL: "merge-train@users.noreply.github.com",
  GIT_COMMITTER_NAME: "merge-train", GIT_COMMITTER_EMAIL: "merge-train@users.noreply.github.com" });

/** Fold the car heads onto `base` in order: one clean merge commit each, a conflicting car is dropped. Writes only
 *  git objects (merge-tree + commit-tree): no worktree, no checkout, no hooks, no PR code. */
export function foldCars({ base, cars, cwd = ROOT, git = gitIn(cwd), max = TRAIN_MAX, env = {}, accept = null, from = null }) {
  // `from` {head, cars}: continue a fold of `cars` already made onto `base` (LATE GREEN, screenMain): new cars go on top.
  let cur = from?.head || base;
  const kept = [...(from?.cars || [])], dropped = [], late = [];
  const cenv = { ...process.env, ...TRAIN_IDENT, ...env };
  // A car the accept DEFERS (retestBudget: too broad to share a train) leads only when no other car boarded: it is
  // tried again, as the lead, after every other car; with a car aboard it is dropped with the accept's reason.
  // `next` (PARALLEL SCREEN): the cars after this one in order, so a screen can measure their likely folds at once.
  const order = function* () { for (let i = 0; i < cars.length; i++) yield [cars[i], false, cars.slice(i + 1)]; if (!kept.length) for (const l of late.splice(0)) yield [l.car, true, []]; };
  // FOLD IDENTITY (#9700 T2): the accept hears the parent's TREE beside the merge's tree, so a verdict binds to the fold
  // it measured (screenAccept); a commit with the same tree (a train's merge commit) is the same fold.
  let curTree = null;
  const parentTree = () => (curTree ??= String(git(["rev-parse", "--verify", "-q", `${cur}^{tree}`]).stdout || "").trim());
  for (const [c, lead, next] of order()) {
    if (kept.length >= max) break;
    if (git(["cat-file", "-e", `${c.head}^{commit}`]).status !== 0) { dropped.push({ pr: c.pr, why: `head ${c.head.slice(0, 8)} not fetched` }); continue; }
    if (git(["merge-base", "--is-ancestor", c.head, cur]).status === 0) { dropped.push({ pr: c.pr, why: "already on the tip" }); continue; }
    // A stale line-count fragment is re-snapped (resnapTree) and a must-shrink fixture re-derived (shrinkTree) on the
    // fold before the screen measures it (carTree); a conflict only in such a fixture is resolved by the re-derive.
    const rs = carTree({ parent: cur, car: c, base, git });
    if (rs.conflict) {
      const files = rs.conflict;
      dropped.push({ pr: c.pr, why: rs.status === 1 ? `conflicts${files.length ? ` in ${files.slice(0, 4).join(", ")}` : ""} (sync-pr.mjs)` : `merge-tree failed: ${rs.stderr.trim().split("\n")[0]}` });
      continue;
    }
    const tree = rs.tree;
    // The screen (screenFold on the tokenless screen job, screenAccept on the build): a car whose merge turns the fold
    // red is left out and the fold stays where it was, so the next car is measured without it.
    const a = accept ? accept({ car: c, tree, parent: cur, parentTree: parentTree(), kept: kept.length, lead, aboard: kept.map((k) => k.pr), next, room: max - kept.length - 1, base }) : { ok: true };
    if (!a?.ok && a?.defer && !lead) { late.push({ car: c, why: String(a.why || "deferred by the screen") }); continue; }
    // CONTEXTUAL REFUSAL (#9700 m2): a screen red measured only with other cars aboard keeps that context as data.
    if (!a?.ok) { dropped.push({ pr: c.pr, why: String(a?.why || "refused by the screen"), ...(a?.context ? { context: a.context } : {}) }); continue; }
    const msg = carMessage(c) + (rs.resnapped.length ? `\n\nratchets re-snapped on the fold: ${rs.resnapped.map(resnapLine).join(", ")}` : "")
      + (rs.regenerated.length ? `\n\nbaselines re-derived on the fold: ${rs.regenerated.join(", ")}` : "")
      + (rs.cured?.length ? `\n\nthe tip's deletion taken on the fold: ${rs.cured.join(", ")}` : "");
    const ct = git(["commit-tree", tree, "-p", cur, "-p", c.head, "-m", msg], { env: cenv });
    if (ct.status !== 0) return { error: `commit-tree for #${c.pr} failed: ${String(ct.stderr || "").trim()}` };
    cur = ct.stdout.trim();
    curTree = tree;
    kept.push(rs.resnapped.length ? { ...c, resnapped: rs.resnapped } : c);
  }
  for (const l of late) dropped.push({ pr: l.car.pr, why: l.why });
  return { head: cur, cars: kept, dropped };
}

/** The gate's purity check: `head` is exactly the fold of `cars` onto `base` (each tree the clean merge of its parents,
 *  re-snapped and re-derived by carTree exactly as the build does), and `base` is on `tip`. git only. */
export function verifyTrain({ base, head, cars, tip, cwd = ROOT, git = gitIn(cwd) }) {
  if (!cars?.length) return { ok: false, why: "the manifest names no car" };
  for (const s of [base, head, ...cars.map((c) => c.head)]) if (git(["cat-file", "-e", `${s}^{commit}`]).status !== 0) return { ok: false, why: `${String(s).slice(0, 8)} is not in this clone` };
  if (tip && git(["merge-base", "--is-ancestor", base, tip]).status !== 0) return { ok: false, why: `base ${base.slice(0, 8)} is not on the deploy branch` };
  const rl = git(["rev-list", "--first-parent", "--parents", head, `^${base}`]);
  if (rl.status !== 0) return { ok: false, why: `rev-list failed: ${String(rl.stderr || "").trim()}` };
  const chain = rl.stdout.trim().split("\n").filter(Boolean).map((l) => l.split(" ")).reverse();
  if (chain.length !== cars.length) return { ok: false, why: `head has ${chain.length} commit(s) past base on its first-parent line, the manifest names ${cars.length} car(s)` };
  let prev = base;
  for (let i = 0; i < chain.length; i++) {
    const [sha, p1, p2, extra] = chain[i];
    if (p1 !== prev || p2 !== cars[i].head || extra) return { ok: false, why: `commit ${sha.slice(0, 8)} is not the merge of #${cars[i].pr} ${cars[i].head.slice(0, 8)} onto ${prev.slice(0, 8)}` };
    const ct = carTree({ parent: p1, car: cars[i], base, git });
    const tree = git(["rev-parse", `${sha}^{tree}`]).stdout.trim();
    if (ct.conflict || ct.tree !== tree) return { ok: false, why: `commit ${sha.slice(0, 8)} (#${cars[i].pr}) is not the clean merge of its parents` };
    prev = sha;
  }
  return { ok: true, why: `${head.slice(0, 8)} is the clean fold of ${cars.map((c) => `#${c.pr}`).join(" ")} onto ${base.slice(0, 8)}` };
}

/** merge-gate's config/raise/memory rows for a train PR. `carGate(pr)` is merge-gate evaluate({pr, trusted:true}).
 *  #15090: when every refusing car refuses on its `ci` row alone, the refusal says which kind it is: `pending` when
 *  none of those reads is finished (no check-run yet, CI running: the train's rows WAIT, as the car's own does), else
 *  `carCi`. Neither passes; a purity refusal or any other car row carries neither. */
export function trainRow({ manifest, head, headRef, tip, verify, carGate, carPull }) {
  if (!manifest) return { ok: false, evidence: `a ${TRAIN_PREFIX} branch (${headRef}) with no valid merge-train manifest in its body` };
  const pure = verify({ base: manifest.base, head, cars: manifest.cars, tip });
  if (!pure.ok) return { ok: false, evidence: `train is not a pure merge of its cars: ${pure.why}` };
  const bad = [], ciBad = [];
  for (const c of manifest.cars) {
    const p = carPull(c.pr);
    if (p.error) return { error: `car #${c.pr}: ${p.error}` };
    const pull = p.json || {};
    const now = movedHead(c, pull);
    if (now !== null) { bad.push(`#${c.pr} head moved to ${now.slice(0, 8)}`); continue; }
    const destination = deployDestinationIssue(pull);
    if (destination === DESTINATION_UNREADABLE) return { error: `car #${c.pr}: ${destination}` };
    if (destination) { bad.push(`#${c.pr} ${destination}`); continue; }
    if (pull.merged_at) continue; // landed on deploy with this very head: its own gate passed
    if (String(pull.head?.ref || "").startsWith(TRAIN_PREFIX)) { bad.push(`#${c.pr} is a train`); continue; }
    if (!labelNames(pull.labels).includes("land")) { bad.push(`#${c.pr} no longer carries land`); continue; }
    const gate = carGate(c.pr, c.head), v = carVerdict(gate, c.head);
    if (!v.ok) bad.push(`#${c.pr} ${v.why}`);
    if (!v.ok && ciRowOnly(gate, c.head)) ciBad.push(gate.rows.ci);
  }
  const kind = ciBad.length < bad.length ? {} : ciBad.every((r) => r.pending) ? { pending: true } : { carCi: true };
  return bad.length ? { ok: false, ...kind, evidence: `car rows: ${bad.join(" | ")}`.slice(0, 900) }
    : { ok: true, evidence: `${pure.why}; every car passes open, hold, plan, ci, config and raise on its own` };
}

// ---- the screen: each car's merge-result ratchets, before the train is built ------------------------------

/* WHY (#5864, trains #5840 and #5862, 2026-11-19): a car's trusted rows say nothing about its merge onto the CURRENT
 * tip. #5862's cars #5668, #5679 and #5730 were each red ALONE on the train's base (eagerBytes +147 and +2057 against
 * the exact ceiling the tip snapped down after their own gates ran, a hud.js lowering delta written against an older
 * ceiling, assertPins +1), so the train closed red on its gate and the bisect halved the next one. Measuring needs PR
 * code (the ratchets run the merge result's own scripts), and LAND_TOKEN never meets PR code. So land.yml's
 * `train-screen` job (read-only token, no secret, like land-gate) runs `--screen`: the same fold, with merge-gate's
 * ratchetsOnMerge on each cumulative fold, and writes the verdicts as data. The build reads them (readScreen,
 * screenAccept): a forged file can only leave cars out; the train's own gate still measures everything. */

/** Screen wall-clock budget: a car the budget did not reach is "not screened" and waits for the next run. */
// 16 min until TRAIN_MAX 20 (Bryce "Bigger trains", 2026-12-01 ~22:22Z): the 9-car screen of 2026-11-25 01:37Z took 653 s
// (~70 s a car), so 75 s a car is the budget: 25 min for 20; land.yml's train-screen job allows 33 for npm ci and upload.
// Held at 25 min when TRAIN_MAX went 20→8 (#10815): a screen also folds the cars it ejects, so the budget keeps room for
// those (and stays above STACK_BUDGET_MS); it is a ceiling, not a target, and 8 clean cars finish in ~10 min.
// DYNAMIC SIZE (2026-12-30): the TRAIN_MAX ceiling of 12 cars is 15 min at 75 s a car, inside the same 25.
export const SCREEN_BUDGET_MS = 25 * 60_000;
const SCREEN_WHY_MAX = 200;
/** A verdict's why as plain one-line text: it lands in the train PR body beside the manifest marker. Pure. */
const plainWhy = (w) => String(w ?? "").replace(/[<>`\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, SCREEN_WHY_MAX);

/** Parse a screen file's text. `{tip, skip?, cars:[{pr, head, ok, why}], lane?}`, plus `stack`, `rebase`, or a late-car
 *  `join` / `next` (onto the open train). null when it is not a valid screen. Pure. */
export function readScreen(text) {
  let j;
  try { j = JSON.parse(String(text ?? "")); } catch { return null; }
  const tip = String(j?.tip || "").toLowerCase();
  // UNIT PROBES (#13839): the per-car verdicts of a train certain to close red, beside any verdict (a skip too).
  const up = j?.unitProbe != null ? cleanUnitProbe(j.unitProbe) : null, withUp = (r) => (up ? { ...r, unitProbe: up } : r);
  if (j?.skip) return withUp({ tip: SHA.test(tip) ? tip : "", skip: plainWhy(j.skip) || "skipped", cars: [] });
  if (!SHA.test(tip) || !Array.isArray(j.cars)) return null;
  let stack = null, rebase = "", join = "", next = "", onto = null;
  // #8583 A5: newcomers measured on the stacked fold. `join` rebuilds N+1; `next` is the fold after it.
  if (j.join != null || j.next != null) {
    if (j.stack != null || j.rebase != null || (j.join != null && j.next != null)) return null;
    const pr = Number(j.onto?.pr), head = String(j.onto?.head || "").toLowerCase();
    if (!Number.isInteger(pr) || pr < 1 || !SHA.test(head)) return null;
    join = j.join != null ? (parseStackRef(j.join)?.ref || "") : "";
    next = j.next != null ? (parseStackRef(j.next)?.ref || "") : "";
    if ((j.join != null && !join) || (j.next != null && !next)) return null;
    onto = { pr, head };
  }
  if (j.rebase != null) {
    rebase = parseStackRef(j.rebase)?.ref || "";
    if (!rebase || j.stack != null) return null;
  }
  if (j.stack != null) {
    const pr = Number(j.stack?.pr), head = String(j.stack?.head || "").toLowerCase();
    if (!Number.isInteger(pr) || pr < 1 || head !== tip) return null;
    stack = { pr, head };
  }
  const cars = [];
  for (const c of j.cars) {
    const pr = Number(c?.pr), head = String(c?.head || "").toLowerCase();
    if (!Number.isInteger(pr) || pr < 1 || !SHA.test(head) || typeof c.ok !== "boolean") return null;
    // FOLD IDENTITY (#9700 T2): the parent's tree and the fold's tree, both or neither (an older screen's row has
    // neither: it parses, and screenAccept never takes it).
    const parent = String(c.parent ?? "").toLowerCase(), tree = String(c.tree ?? "").toLowerCase();
    if ((c.parent != null || c.tree != null) && !(SHA.test(parent) && SHA.test(tree))) return null;
    // `with` (#9700 m2): the PRs folded before it, a list of PR numbers, only beside the fold's trees.
    const before = c.with == null ? null : Array.isArray(c.with) && c.with.length <= TRAIN_MAX * 2 && c.with.every((n) => Number.isInteger(n) && n > 0) ? c.with : undefined;
    if (before === undefined || (before && c.tree == null)) return null;
    cars.push({ pr, head, ok: c.ok, why: plainWhy(c.why), ...(c.tree != null ? { parent, tree } : {}), ...(before?.length ? { with: before } : {}) });
  }
  // #9184 row 1: the broad-car lane the screen picked (planTrain `lane`); the build follows it. Anything else: none.
  const lane = Number.isInteger(j.lane) && j.lane > 0 && cars.some((c) => c.pr === j.lane) ? j.lane : 0;
  const base = withUp({ tip, skip: "", cars, ...(lane ? { lane } : {}) });
  if (onto) return { ...base, ...(join ? { join } : {}), ...(next ? { next } : {}), onto };
  return stack ? { ...base, stack } : rebase ? { ...base, rebase } : base;
}

/* FOLD IDENTITY (#9700 T2, 2026-12-10). A verdict is a fold's, not a car's: the screen measures each car on the fold of
 * the cars before it. The build re-reads the queue and the trusted rows, so it can lose or reorder a predecessor at the
 * same tip and the same car head, and the PR@head key took the old verdict for a fold the screen never measured (green
 * on a fold it never saw, or red because of a predecessor that is no longer aboard). So each row records the TREE of
 * the fold's parent and of the fold itself (`parent`, `tree`), and the build takes a verdict only when PR, head, parent
 * tree and fold tree all match the fold it is making. Trees, not commits: a train's merge commit or a re-made fold
 * with other dates carries the same trees and is the same fold (stackedScreenOnTip, the memo). A row with no tree ids
 * (a screen from before this change) or for another fold matches nothing: the car is "not screened on this fold" and
 * the next screen measures it. foldCars hands every caller's accept the same trees (plain, stacked, late car, rebase). */
/** Refusal prefixes of a car with no verdict for the fold the build makes (the build names them: missingVerdicts). */
export const UNSCREENED_HEAD = "not screened at this head";
export const UNSCREENED_FOLD = "not screened on this fold";
/** The build's accept: only a car the screen measured green at this very head, on this very fold, rides. Pure. */
export function screenAccept(screen) {
  const rows = screen?.cars || [];
  return ({ car, tree = "", parentTree = "" }) => {
    const at = rows.filter((c) => c.pr === car.pr && c.head === car.head);
    if (!at.length) return { ok: false, why: `${UNSCREENED_HEAD} (the next train run screens it)` };
    const v = SHA.test(String(tree)) && SHA.test(String(parentTree)) ? at.find((c) => c.tree === tree && c.parent === parentTree) : null;
    if (!v) return { ok: false, why: `${UNSCREENED_FOLD} (screened at this head on ${at.some((c) => c.tree) ? "another fold" : "a fold it did not record"}; the next train run screens this one)` };
    if (v.ok) return { ok: true };
    const why = v.why || "over a ratchet", tip = screen.tip.slice(0, 8);
    // CONTEXTUAL REFUSAL (#9700 m2): only a car measured with nothing under it but the deploy tip is red alone.
    if (!v.with?.length && !screen.stack && !screen.onto) return { ok: false, why: `red alone on the fold (screen on ${tip}): ${why}` };
    const after = v.with?.length ? ` after ${v.with.map((n) => `#${n}`).join(",")}` : "";
    const on = screen.stack ? `train #${screen.stack.pr}'s head ${tip}` : screen.onto ? `the train stacked on #${screen.onto.pr} (${tip})` : `the tip ${tip}`;
    return { ok: false, context: CUMULATIVE, why: `${CUMULATIVE_RED}${after} onto ${on} (fold ${v.parent.slice(0, 8)}→${v.tree.slice(0, 8)}; screened only with the cars under it, so not this PR's own failure): ${why}` };
  };
}
/* CONTEXTUAL REFUSAL (#9700 m2, T1: #9663, Land run 48238213131). A screen verdict is measured on the CUMULATIVE fold,
 * but every refusal read "red alone on the fold". #9663 added a mesh.js ceiling of 1175, the file's line count on the
 * tip and on its own head; #9650, folded before it, grew mesh.js to 1178, so the fold was 3 over a ceiling #9663 meets
 * alone. The train body blamed #9663 "red alone", and the car heard nothing. Now each screen row names the cars folded
 * before it (`with`), a refusal measured with any car (or a running train) under it says so, names that fold, and
 * carries `context: "cumulative"` as data; postExclusions tells the car once per head, with no gate status: the
 * context is another car's, so it never becomes a durable failure of this head (no `exclude`, no pending gate). */
export const CUMULATIVE = "cumulative";
export const CUMULATIVE_RED = "red on the cumulative fold";
/** The cars a build's fold left out only for want of a verdict on that fold, as `#a,#b`, or "". Pure. */
export function missingVerdicts(dropped = []) {
  const prs = [...new Set((dropped || []).filter((d) => String(d?.why || "").startsWith(UNSCREENED_HEAD) || String(d?.why || "").startsWith(UNSCREENED_FOLD)).map((d) => d.pr))];
  return prs.map((n) => `#${n}`).join(",");
}
/** The tail of a build's "too few cars" line naming those cars ("" when none). Pure. */
const unscreenedNote = (dropped) => { const m = missingVerdicts(dropped); return m ? `; no screen verdict for this fold: ${m} (the next screen measures it)` : ""; };

/* SCREEN MEMO (#9340 row C, 2026-12-08). A screen measured every fold from scratch, about 70 s a car, so a re-screen of
 * the same 20 cars (a cron, a kick, a screen stacked on a train that just opened) cost 23 min for verdicts it already
 * had. A check reads only the worktree: HEAD is the fold base, the index and files are the fold's tree, and `changed`
 * is the diff from the parent fold's tree. So the key is the screening code (`salt`), the base's TREE, the parent
 * fold's TREE (it holds every earlier car's content, re-snaps included: stronger than the list of earlier heads, and
 * commit dates do not move it) and the fold's tree. A base with other content, a changed earlier car, a different
 * screener or a different merge result misses. A red is kept apart, for an hour (RED MEMO), and a memo can only skip work for a car the train's own gate still measures, like the verdict file itself.
 * A hit also skips the retest cap (MEMO RETEST, screenFold). land.yml hands the newest screen artifact's memo to the
 * next screen (--memo).
 *
 * TIP MOVES (#9446 row 1, 2026-12-08). The first key held the checkout's COMMIT as the salt and the base's COMMIT.
 * land.yml checks out the deploy tip, so every merge to deploy changed the salt and dropped every key, and a train's
 * own merge turned its head into a new commit with the same tree: 4 hits in 227 green folds over 46 screens. A check
 * reads the base only as a tree (ratchets.mjs relative mode and `--base HEAD` read `HEAD:<path>`; the tip-red
 * pre-check resets to HEAD's tree), which the lane already relies on: a fold screened on train N's head is built on
 * the merge commit that carries the same tree. So the base is keyed by its tree, and the salt is `screenSalt`: the
 * content of the files that decide a verdict, not the commit they sit in. pr@head left the key: no check reads it,
 * and a car re-synced to the same merge result is the same fold. A base whose CONTENT moved still misses, on purpose:
 * the pin counters judge growth against it, so a fold green on one base can be over on another. */
/** The screener's own code: these two files choose the steps and the environment a fold is measured with (every step
 *  itself is the fold's own script, read from the fold's tree), and the walk adds all they import. */
export const SCREENER_ENTRIES = Object.freeze(["tools/ci/merge-train.mjs", "tools/ci/merge-gate.mjs"]);
/** Read with them: the lockfile (the checkout's node_modules run the fold's scripts) and the workflow (Node, env). */
export const SCREENER_PINS = Object.freeze(["package-lock.json", ".github/workflows/land.yml"]);
/** SCREENER_ENTRIES and every file they reach by a relative import (static, dynamic or require), sorted. */
export function screenerFiles(root = ROOT, fsx = fs) {
  const seen = new Set(), todo = [...SCREENER_ENTRIES];
  while (todo.length) {
    const rel = todo.pop();
    if (seen.has(rel)) continue;
    let text;
    try { text = fsx.readFileSync(path.join(root, rel), "utf8"); } catch { continue; }
    seen.add(rel);
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g)) todo.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
  }
  return [...seen].sort();
}
/** The memo salt: 40 hex over the content of screenerFiles and SCREENER_PINS. "" (no memo this run) when an entry or
 *  a pin is unreadable: an unknown screener never reuses a verdict. */
export function screenSalt(root = ROOT, fsx = fs) {
  const files = screenerFiles(root, fsx);
  if (!SCREENER_ENTRIES.every((f) => files.includes(f))) return "";
  const h = createHash("sha256");
  try { for (const f of [...files, ...SCREENER_PINS]) h.update(`${f}\0${createHash("sha256").update(fsx.readFileSync(path.join(root, f))).digest("hex")}\n`); } catch { return ""; }
  return h.digest("hex").slice(0, 40);
}
export const MEMO_MAX = 400;
/** LATE GREEN re-polls of the land queue after the screen's fold (screenMain). */
export const LATE_POLLS = 3;
/** A build log line that opened or promoted a train (land.yml train job, output `opened`: train-kick screens again). */
export const TRAIN_OPENED = /^= merge-train (?:opened|promoted) #\d+/m;
const MEMO_KEY = /^[0-9a-f]{40}(?::[0-9a-f]{40}){3}$/; // salt:baseTree:parentTree:foldTree (a first-shape key drops)
/** A screen file's `memo` keys as a Set (malformed entries dropped, newest MEMO_MAX kept); empty when unreadable. Pure. */
export function readMemo(text) {
  let j;
  try { j = JSON.parse(String(text ?? "")); } catch { return new Set(); }
  return new Set((Array.isArray(j?.memo) ? j.memo : []).map((k) => String(k)).filter((k) => MEMO_KEY.test(k)).slice(-MEMO_MAX));
}

/* RED MEMO (#16031 M2). Every screen measured a red car again: #15815 at one head in 17 screens of 2026-12-30, five
 * pairs of them on one base, 1.5 to 5 min in each time. A red is kept beside the greens under the same key (screener,
 * base tree, parent tree, fold tree) with its reason, so the next screen of that fold names it at once and spends no
 * lane on it; any other base, head or screener measures again. A red can hold a PR back, a green cannot, so two bounds:
 * a red whose run hung or was killed is never kept (`transient`: #15964 went red twice on ETIMEDOUT alone), and a kept
 * one is measured again after RED_MEMO_MS, so a flaky test never holds a car on a tip that does not move. */
export const RED_MEMO_MS = 60 * 60_000, RED_MEMO_MAX = 100;
/** A screen file's `reds` ([{ key, why, at }]) as Map(key → { why, at }): well-formed, under RED_MEMO_MS old, the newest
 *  RED_MEMO_MAX; empty when unreadable. Pure. */
export function readRedMemo(text, now = Date.now()) {
  let j;
  try { j = JSON.parse(String(text ?? "")); } catch { return new Map(); }
  const live = (Array.isArray(j?.reds) ? j.reds : []).filter((r) => MEMO_KEY.test(String(r?.key)) && Number.isFinite(r?.at) && r.at <= now && now - r.at < RED_MEMO_MS && plainWhy(r.why));
  return new Map(live.slice(-RED_MEMO_MAX).map((r) => [String(r.key), { why: plainWhy(r.why), at: r.at }]));
}

/* FOLD LINT CACHE (#9503 rec 4, #9451 proposal 2, 2026-12-08). A measured fold cost ~59 s on the runner, and
 * ratchets.mjs was about half of it. Profiled on a local fold (tip fcafa568, train #9493's cars #9444 and #9446):
 * 25.4 s of ratchets.mjs, of which ~11 s is espree parses behind tools/lib/lint-cache.mjs (wait-polling-lint,
 * vm-filename-lint). The base side (`git show HEAD:` reads) is under 0.1 s. The cache misses on every fold because it
 * sits in the worktree's artifacts/.lintcache and `git clean -fdqx` deletes it before each fold. So the screen points
 * APEX_LINT_CACHE at one directory per screen, outside the worktree. The key is exact: sha256 of the linter's own
 * source, the espree version, the file name and the file's text (lint-cache.mjs). A fold re-parses only the files its
 * car changed, and a fold that edits a linter misses everywhere. Commit shas and times are not part of the key. The
 * verdict is the one an empty cache gives (lint-cache's own contract), and the train's CI measures with its own. */
/** The per-screen lint cache directory (outside the fold worktree). Pure. */
export const screenLintCache = (cwd = ROOT) => path.join(cwd, "artifacts", "merge-train", "screen-lintcache");

/* PARALLEL SCREEN (#10860, 2026-12-11). The screen measured one fold at a time in one worktree, ~70–90 s a fold, so a
 * 20-car screen took 16–30 min and was the train's critical path (58 `land` cars waited behind one screen after the
 * Actions token outage). A fold's verdict reads only the tip, the parent fold's tree and the fold's tree (SCREEN MEMO's
 * own premise), so the screen may measure folds before foldCars reaches them. With `k` > 1 and a `fan`, a fold that
 * needs measuring also builds the folds foldCars will most likely ask for next: the cars after it (`next`), each
 * merged onto the one before as if every one were green, skipping what foldCars would skip (not fetched, already on
 * the tip, a conflict, over the retest line, a fold already measured red), up to `k` folds and the fold's room. The
 * `fan` measures them at once, one worktree and one lint cache per lane, and each verdict is kept under its two trees.
 * foldCars still asks car by car in order and every refusal before a measurement (void, budget, retest, memo) runs as
 * before; a fold it reaches that the look-ahead measured answers from that verdict, any other fold measures afresh.
 * So the accept set, the `out` rows, the memo and the budget are the serial screen's, for any `k`: a guess the fold
 * did not take (a red car, a bisect refusal) only wastes a lane. Only a measured verdict is kept: an error
 * (worktree, fan) is the asking car's alone, as before. */
/** The most lanes a screen measures at once (each lane runs gen:check and the ratchets: CPU-bound node processes). */
export const SCREEN_K_MAX = 3;
/** The screen's lanes: APEX_SCREEN_K (1 = serial) when set, else one per core but one, at least 2, at most SCREEN_K_MAX
 *  (ubuntu-latest has 4 vCPU for this public repository: 3 lanes); a host of 2 cores or fewer screens serially (#10890:
 *  two CPU-bound lanes on one or two cores only contend). Pure. */
export function screenK({ env = process.env, cores = os.availableParallelism?.() ?? os.cpus().length } = {}) {
  const set = Number.parseInt(String(env.APEX_SCREEN_K ?? ""), 10);
  if (Number.isInteger(set) && set >= 1) return Math.min(set, SCREEN_K_MAX);
  if ((Number(cores) || 1) <= 2) return 1;
  return Math.max(2, Math.min(SCREEN_K_MAX, (Number(cores) || 1) - 1));
}
/** Materialise the fold `tree` in worktree `wt` (HEAD is the tip) and measure it: read-tree, clean, `prepare`
 *  (gen:check), `check`. → { error } | { prep: { ok: false, evidence } } | { r: { ok, evidence } }. */
export function measureFold({ wt, tree, changed = null, git, prepare = null, check }) {
  const rt = git(["read-tree", "-u", "--reset", tree], { cwd: wt });
  if (rt.status !== 0) return { error: `read-tree failed: ${String(rt.stderr || "").trim().split("\n")[0]}` };
  git(["clean", "-fdqx", "-e", "node_modules"], { cwd: wt });
  // The built files (BUILT_PATHS: circuit-meta.js & co.) are not in the tree: gen:check builds them, as the gate's
  // gen row does before its ratchets (without it every car read red on a missing js/track/circuit-meta.js).
  const p = prepare ? prepare({ cwd: wt }) : { ok: true };
  if (!p?.ok) return { prep: { ok: false, evidence: String(p?.evidence || ""), ...(p?.transient ? { transient: true } : {}) } };
  const r = check({ cwd: wt, changed });
  return { r: { ok: Boolean(r?.ok), evidence: String(r?.evidence || ""), ...(r?.fatal ? { fatal: true } : {}), ...(r?.transient ? { transient: true } : {}) } };
}

/** The screen job's accept: materialise each candidate fold in a throw-away worktree whose HEAD is the tip (so the
 *  pin counters judge the growth the fold adds, as the gate's own row does) and run `check` (merge-gate
 *  ratchetsOnMerge) there. Records every verdict in `out`. `memo` (a Set, SCREEN MEMO) answers a fold it holds with
 *  no check and gains each green one; `reds` (a Map, RED MEMO) does the same for the reds; `salt` is screenSalt (none: no memo). `k` lanes and a `fan` (jobs → results,
 *  measureFold's shape, in order): the PARALLEL SCREEN; without them one worktree, one fold at a time. → { accept, cleanup }. */
export function screenFold({ tip, cwd = ROOT, git = gitIn(cwd), check, prepare = null, out = [], now = Date.now, budgetMs = SCREEN_BUDGET_MS, fsx = fs, retest = null, memo = null, reds = null, salt = "", stop = null, onVerdict = null, env = process.env, lintCache = screenLintCache(cwd), k = 1, fan = null }) {
  const wt = path.join(cwd, "artifacts", "merge-train", "screen-wt");
  const lanes = fan ? Math.max(1, Math.min(Number(k) || 1, SCREEN_K_MAX)) : 1;
  const wts = Array.from({ length: lanes }, (_, i) => (i ? `${wt}-${i}` : wt));
  const started = now();
  let ready = null, tipTree = null;
  const treeOf = (c) => String(git(["rev-parse", "--verify", "-q", `${c}^{tree}`]).stdout || "").trim();
  const tipTreeOf = () => (tipTree ??= treeOf(tip));
  const changedOf = (from, to) => {
    const d = from ? git(["diff", "--name-only", from, to]) : null;
    return d && d.status === 0 ? String(d.stdout || "").split("\n").filter(Boolean) : null;
  };
  const memoKey = (pt, tree) => (memo && SHA.test(String(salt)) && SHA.test(String(pt)) ? `${salt}:${tipTreeOf()}:${pt}:${tree}` : "");
  // FOLD LINT CACHE (above): one cache for every fold of this screen, outside the worktree the fold's `git clean`
  // empties; with lanes, one per lane (a lane's checks never share a cache directory with another's). An
  // APEX_LINT_CACHE the caller set (0 = off) is kept; ours is put back as it was on cleanup.
  const ownCache = Boolean(lintCache) && env.APEX_LINT_CACHE === undefined;
  const caches = wts.map((_, i) => (!ownCache ? env.APEX_LINT_CACHE ?? null : i ? `${lintCache}-${i}` : lintCache));
  const cleanup = () => {
    for (const w of wts) git(["worktree", "remove", "--force", w]);
    git(["worktree", "prune"]);
    for (const w of wts) fsx.rmSync(w, { recursive: true, force: true });
    if (ownCache && env.APEX_LINT_CACHE === lintCache) { delete env.APEX_LINT_CACHE; fsx.rmSync(lintCache, { recursive: true, force: true }); }
    if (ownCache && lanes > 1) for (const c of caches) fsx.rmSync(c, { recursive: true, force: true });
  };
  const setup = () => {
    cleanup();
    if (ownCache && lanes === 1) env.APEX_LINT_CACHE = lintCache;
    for (const w of wts) {
      const add = git(["worktree", "add", "--detach", w, tip]);
      if (add.status !== 0) return `worktree add failed: ${String(add.stderr || "").trim().split("\n")[0]}`;
      try { fsx.symlinkSync(path.join(cwd, "node_modules"), path.join(w, "node_modules")); } catch { /* exists */ }
    }
    return "";
  };
  // PARALLEL SCREEN: verdicts measured ahead, by "parentTree:foldTree".
  const measured = new Map();
  const commitTree = (tree, a, b) => String(git(["commit-tree", tree, "-p", a, "-p", b, "-m", "merge-train screen look-ahead"], { env: { ...process.env, ...TRAIN_IDENT } }).stdout || "").trim();
  const lookAhead = ({ car, parent, ptree, tree, kept, next = [], room = 0, base = tip }) => {
    const jobs = [{ key: `${ptree}:${tree}`, tree, changed: changedOf(parent, tree) }];
    let cur = commitTree(tree, parent, car.head), curTree = tree, n = kept + 1;
    for (const c of next) {
      if (!SHA.test(cur) || jobs.length >= lanes || n - kept - 1 >= room) break;
      if (git(["cat-file", "-e", `${c.head}^{commit}`]).status !== 0) continue;
      if (git(["merge-base", "--is-ancestor", c.head, cur]).status === 0) continue;
      const ct = carTree({ parent: cur, car: c, base, git });
      if (ct.conflict) continue;
      const key = `${curTree}:${ct.tree}`, mk = memoKey(curTree, ct.tree);
      if (mk && reds?.has(mk)) continue;
      if (!(mk && memo.has(mk))) {
        if (retest && !retest({ tree: ct.tree, kept: n, lead: false })?.ok) continue;
        if (measured.has(key)) { if (!measured.get(key).r?.ok) continue; }
        else if (!jobs.some((j) => j.key === key)) jobs.push({ key, tree: ct.tree, changed: changedOf(cur, ct.tree) });
      }
      cur = commitTree(ct.tree, cur, c.head); curTree = ct.tree; n++;
    }
    const res = fan(jobs.map((j, i) => ({ wt: wts[i], tree: j.tree, changed: j.changed, lintCache: caches[i] })));
    jobs.forEach((j, i) => { if (res?.[i] && !res[i].error) measured.set(j.key, res[i]); });
    return res?.[0] || { error: "the fold fan returned no verdict" };
  };
  const accept = ({ car, tree, kept = 0, parent = "", parentTree = "", lead = false, aboard = [], next = [], room = 0, base = tip }) => {
    // One verdict per car head AND fold (FOLD IDENTITY): a deferred car later tried as the lead on the same fold
    // replaces its first verdict; the same car measured on another fold (a planTrain fallback) is a row of its own.
    // VOID SCREEN (#9503 rec 1): a screen whose verdict is already dead measures nothing more (and records nothing).
    const dead = stop ? stop(tip) : "";
    if (dead) return { ok: false, why: `not screened (screen void: ${dead})` };
    const ptree = SHA.test(String(parentTree)) ? parentTree : parent ? treeOf(parent) : "";
    // `with`: the cars folded before this one (CONTEXTUAL REFUSAL, #9700 m2); none: measured alone on the screen's base.
    const before = (aboard || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const ids = SHA.test(ptree) && SHA.test(String(tree)) ? { parent: ptree, tree, ...(before.length ? { with: before } : {}) } : {};
    const record = (ok, why) => {
      const i = out.findIndex((v) => v.pr === car.pr && v.head === car.head && v.parent === ids.parent && v.tree === ids.tree);
      if (i >= 0) out.splice(i, 1);
      out.push({ pr: car.pr, head: car.head, ok, why: plainWhy(why), ...ids });
      onVerdict?.({ pr: car.pr, head: car.head, ok, why, memo: hit || Boolean(redHit) });
      return { ok, why };
    };
    const key = parent ? memoKey(ptree, tree) : "";
    const hit = Boolean(key && MEMO_KEY.test(key) && memo.has(key));
    const redHit = !hit && key ? reds?.get(key) : null;
    if (redHit) return record(false, redHit.why);
    if (!hit && now() - started > budgetMs) return { ok: false, why: "not screened (screen time budget spent)" };
    // The car cap by retest seconds (retestBudget), before the ratchets: a car it refuses costs no screen time.
    // MEMO RETEST (#9451 P3): a hit skips it. A key is kept only after the retest passed on that fold (kept > 0, or a
    // first car that is not the lead), so the verdict is the memo's own. The one exception is a first car the key may
    // hold from a LEAD fold, whose retest is skipped (retestBudget): it is measured again unless it leads now too.
    const rb = retest && !(hit && (kept || lead)) ? retest({ tree, kept, lead }) : null;
    if (rb && !rb.ok) { record(false, rb.why); return rb; }
    if (hit) return record(true, "");
    const keep = (v) => { if (v.ok && key && MEMO_KEY.test(key)) memo.add(key); return v; };
    // FOLD-ONLY UNIT REDS: a check with no verdict names no car, so it fails the screen (no verdict file is written).
    const keepRed = (v, transient) => { if (reds && !transient && key && MEMO_KEY.test(key)) reds.set(key, { why: plainWhy(v.why), at: Date.now() }); return v; };
    const settle = (res) => (res.r?.fatal ? (() => { const m = `screen failed: ${res.r.evidence}`; throw Object.assign(new Error(m), { stack: m }); })()
      : res.error ? record(false, `screen: ${res.error}`)
      : res.prep ? keepRed(record(false, res.prep.evidence || "gen:check fails on the fold"), res.prep.transient)
        : res.r?.ok ? keep(record(true, "")) : keepRed(record(false, res.r?.evidence || "over a ratchet"), res.r?.transient));
    const fk = `${ptree}:${tree}`;
    if (lanes > 1 && measured.has(fk)) return settle(measured.get(fk));
    if (ready === null) ready = setup();
    if (ready) return record(false, `screen: ${ready}`);
    // The paths this car adds to the fold (FOLD GUARDS run a scoped guard only when the car touches its scope).
    if (lanes > 1 && parent && SHA.test(ptree) && SHA.test(String(tree))) return settle(lookAhead({ car, parent, ptree, tree, kept, next, room, base }));
    if (lanes > 1) return settle(fan([{ wt, tree, changed: changedOf(parent, tree), lintCache: caches[0] }])?.[0] || { error: "the fold fan returned no verdict" });
    return settle(measureFold({ wt, tree, changed: changedOf(parent, tree), git, prepare, check }));
  };
  return { accept, cleanup };
}

/* The production fan (PARALLEL SCREEN): the screen is synchronous (foldCars asks car by car), so `foldFan` blocks on
 * ONE child, `--fold-fan`, which starts one `--fold-check` child per job at once and prints every result. Each
 * `--fold-check` is the serial screen's own step (measureFold with screenChecks: gen:check, ratchetsOnMerge, the FOLD
 * GUARDS) in its lane's worktree with its lane's lint cache. The tip-red pre-check's verdicts (per tip head and guard)
 * travel in and out, so a lane re-runs a guard on the tip only when no lane did before. */
const SELF = fileURLToPath(import.meta.url);
const FOLD_RESULT = "= fold-result ";
/** One fold measurement's wall cap in the fan (the serial steps' own caps: gen 600 s, each check step 180 s). */
export const FOLD_TIMEOUT_MS = 1_200_000;
/** The JSON after the last FOLD_RESULT line of a child's stdout, or null. Pure. */
export function readFoldResult(text) {
  const line = String(text ?? "").split("\n").reverse().find((l) => l.startsWith(FOLD_RESULT));
  try { return line ? JSON.parse(line.slice(FOLD_RESULT.length)) : null; } catch { return null; }
}
const tailOf = (s) => String(s || "").split("\n").map((l) => l.trim()).filter(Boolean).slice(-1).join("").slice(0, 160);
/** Run the jobs at once, one `argv` child each (job and known tip reds on stdin). → { results, reds }. */
export async function fanFolds({ jobs = [], reds = [], argv = [SELF, "--fold-check"], cwd = ROOT, timeoutMs = FOLD_TIMEOUT_MS }) {
  const all = new Map(reds);
  const one = (job) => new Promise((resolve) => {
    const ch = spawn(process.execPath, argv, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let so = "", se = "";
    const timer = setTimeout(() => ch.kill("SIGKILL"), timeoutMs);
    ch.stdout.on("data", (d) => { so += d; });
    ch.stderr.on("data", (d) => { se += d; });
    ch.on("error", (e) => { clearTimeout(timer); resolve({ error: `fold check did not start: ${e.message}` }); });
    ch.on("close", (code, sig) => {
      clearTimeout(timer);
      const j = readFoldResult(so);
      if (!j || typeof j !== "object") return resolve({ error: `fold check ${sig ? `killed (${sig})` : `exit ${code}`}${tailOf(se || so) ? `: ${tailOf(se || so)}` : ""}` });
      for (const [k, v] of Array.isArray(j.reds) ? j.reds : []) all.set(k, v);
      const { reds: _r, ...res } = j;
      resolve(res);
    });
    // A child that exits before reading its stdin (#10890) is an EPIPE here: its own `close` above is the verdict.
    ch.stdin.on("error", () => {});
    ch.stdin.end(JSON.stringify({ job, reds: [...all] }));
  });
  const results = await Promise.all(jobs.map(one));
  return { results, reds: [...all] };
}
/** The synchronous fan screenFold takes: jobs → results (in order), through one `--fold-fan` child. A fan that fails
 *  answers every job with its error (the asking car is red with it; a look-ahead verdict is never kept from one). */
export function foldFan({ cwd = ROOT, run = spawnSync, timeoutMs = FOLD_TIMEOUT_MS + 60_000 } = {}) {
  const reds = new Map();
  return (jobs) => {
    const r = run(process.execPath, [SELF, "--fold-fan"], { cwd, input: JSON.stringify({ jobs, reds: [...reds] }), encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 << 20 });
    const j = readFoldResult(r.stdout);
    if (!Array.isArray(j?.results) || j.results.length !== jobs.length) {
      const why = `fold fan failed: ${r.error ? r.error.message : tailOf(r.stderr || r.stdout) || `exit ${r.status}`}`;
      return jobs.map(() => ({ error: why }));
    }
    for (const [k, v] of Array.isArray(j.reds) ? j.reds : []) reds.set(k, v);
    return j.results;
  };
}
/** `--fold-check`: one fold measured with merge-gate's checks (stdin: { job, reds }); prints FOLD_RESULT. */
async function foldCheckMain({ input, log }) {
  const { job, reds = [] } = JSON.parse(input);
  if (typeof job?.lintCache === "string") process.env.APEX_LINT_CACHE = job.lintCache; // before untrustedEnv copies it
  const tipReds = new Map(reds);
  // FOLD CHECKS SEAM (#10890): under node:test only, APEX_FOLD_CHECKS names a module whose { prepare, check } stand in
  // for merge-gate's, so a unit test drives the real --fold-fan → --fold-check chain on a small fixture.
  const seam = process.env.NODE_TEST_CONTEXT ? process.env.APEX_FOLD_CHECKS : "";
  const { prepare, check } = seam ? await import(pathToFileURL(seam).href) : screenChecks(await import("./merge-gate.mjs"), { reds: tipReds });
  const res = measureFold({ ...job, git: gitIn(job.wt), prepare, check });
  log(`${FOLD_RESULT}${JSON.stringify({ ...res, reds: [...tipReds] })}`);
  return 0;
}

/* VOID SCREEN (#9503 rec 1, 2026-12-08). The one `land-train-screen` slot was held 20-25 min by screens whose verdict
 * was dead before they finished: a plain-tip screen that started just before train #9493 opened (19:26Z) folded 19
 * cars onto a tip the build then called moved, and the screen-on-open kick, the one screen that could stack on #9493,
 * waited 20.7 min behind it. So a screen re-reads the open trains (and, folding onto the plain tip, the tip) between
 * folds, at most once per VOID_POLL_MS (1 open-PR page + 1 branch GET), and before its late-green polls. A train
 * that opened which this screen is not stacked on, or a tip that moved under a plain-tip screen, makes it void: it
 * writes `{skip: "void: …"}` and exits 0, freeing the slot. An unreadable read never voids (fail open: screen on). */
export const VOID_POLL_MS = 45_000;
/** Why a running screen's verdict is already dead, or "". `open`: the open pulls rows (null: unread); `known`: the
 *  train PR numbers open when the screen started; `ontoPr`: the train it is stacked on (0: none); `plain`: it folds onto
 *  the deploy tip `base`, and `tip` is the tip now ("" unread). Pure. */
export function screenVoid({ open = null, tip = "", base = "", ontoPr = 0, plain = true, known = [] }) {
  const fresh = (open || []).filter((p) => String(p?.head?.ref || "").startsWith(TRAIN_PREFIX) && !isStackPr(p) && p.number !== ontoPr && !known.includes(p.number));
  if (fresh.length) return `train #${fresh[0].number} opened`;
  const now = String(tip || "").toLowerCase(), was = String(base || "").toLowerCase();
  if (plain && SHA.test(now) && SHA.test(was) && now !== was) return `tip moved ${was.slice(0, 8)} to ${now.slice(0, 8)}`;
  return "";
}
/** A throttled screenVoid over live reads. `check(base, {force})` → the void reason ("" while live); once void, it stays
 *  void with no further reads. The first read is due VOID_POLL_MS after creation (planTrain has just read both). */
export function voidWatch({ request = api, ontoPr = 0, plain = true, known = [], clock = Date.now, everyMs = VOID_POLL_MS, log = (_s) => {} } = {}) {
  let why = "", last = clock(), warned = false;
  const check = (base = "", { force = false } = {}) => {
    if (why) return why;
    const t = clock();
    if (!force && t - last < everyMs) return "";
    last = t;
    const open = listPulls(request, "open");
    const tipR = plain ? request(`branches/${encodeURIComponent(DEPLOY)}`) : null;
    if ((open.error || tipR?.error) && !warned) { warned = true; log(`  void check unreadable (${open.error || tipR.error}): screening on`); }
    why = screenVoid({ open: open.error ? null : open.rows, tip: tipR && !tipR.error ? tipR.json?.commit?.sha : "", base, ontoPr, plain, known });
    if (why) log(`  screen void: ${why}; this screen stops (its verdict could not open a train)`);
    return why;
  };
  return { check, get why() { return why; } };
}
/** `[mm:ss]` of a duration in ms (the per-car screen line, #9503 rec 5b). Pure. */
export const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

/* FOLD GUARDS (#8353 row 5, ~13 train reds a week): two reds exist only on the fold, where every car was green alone.
 * Cars each under an entry's absorb add up past it (#8317, 20 cars: eagerCodeBytes +6,842 B against 5,000), which only
 * ci.yml's `ratchets.mjs --base <PR base>` sees; and never-grow counts kept outside ratchets.json (the quitToMenu count,
 * the waitForFunction and skill-ToC lints: 10 trains on 11-28) that ratchetsOnMerge does not run. So the screen also
 * runs, on each cumulative fold, `ratchets.mjs --base HEAD` (the worktree's HEAD is the tip: the fold's summed raises
 * against the tip's ceilings, exactly ci.yml's step) and each never-grow guard whose scope the car touches (a guard
 * outside the car's paths cannot turn red by its merge; `changed` unread runs every guard). No threshold moves: the
 * guards are the tests the train's own CI runs. */
export const FOLD_GUARDS = Object.freeze([
  { test: "tests/unit/transition-direct-calls.test.mjs", scope: /^js\/|^tests\/unit\/fixtures\/transition-direct-calls\.json$/ },
  { test: "tests/unit/wait-polling.test.mjs", scope: /^(?:tests|tools)\// },
  { test: "tests/unit/skill-progressive.test.mjs", scope: /^\.claude\/(?:skills|agents)\// },
  // #9340 row F: the count guards one car reddened alone on 4 trains (#9104 #9165 #9181 #9295); ~2.7 s together.
  { test: "tests/unit/dom-ownership.test.mjs", scope: /^(?:js|css)\/|^index\.html$|^tests\/data\/dom-ownership-baseline\.json$/ },
  { test: "tests/unit/frozen-globals.test.mjs", scope: /^js\/|^tools\/manifest\.cjs$|^tests\/data\/frozen-globals\.json$/ },
  { test: "tests/unit/test-helper-ratchets.test.mjs", scope: /^tests\/(?:helpers|unit|specs)\/|^tests\/data\/learn-drill-refs\.json$/ },
  // Train #10778 (2026-12-11, 20 cars): #10762 added an OS-temp-dir test that its own PR CI never ran; < 0.3 s each.
  { test: "tests/unit/tmpdir-ratchet.test.mjs", scope: /^tests\/(?:unit|helpers)\/|^tests\/data\/tmpdir-offenders\.json$/ },
  { test: "tests/unit/root-const-count.test.mjs", scope: /^tests\/(?:unit|helpers)\// },
  // #13182 R1 (O1b: 7 of 12 attributed train reds COMBINE): shared byte caps held in unit tests, not ratchets.json, that
  // two cars each fit alone and overflow together. agent-config holds AGENTS.md ≤ agentsMdBytes and every root-to-nested
  // AGENTS.md chain ≤ agentsChainBytes (Codex's project-doc cap; nested AGENTS.md are symlinks to CLAUDE.md), ~3.6 s;
  // storage-key-prefix holds RAW_CEILING (raw localStorage lines under js/), ~0.2 s. The cumulative fold runs each, so
  // the car that overflows the shared cap is dropped before boarding instead of sinking the train.
  { test: "tests/unit/agent-config.test.mjs", scope: /^(?:.*\/)?(?:AGENTS|CLAUDE)\.md$|^\.(?:claude|agents|codex)\/|^tests\/data\/agent-config-budgets\.json$/ },
  { test: "tests/unit/storage-key-prefix.test.mjs", scope: /^js\/|^tests\/helpers\/store-key-scan\.mjs$/ },
]);
/* A CAR'S OWN TESTS (train #10776, 2026-12-11, 20 cars): #10751's own test was green on its PR and red on the fold,
 * because #10717 merged first and removed the code path the test primed. The fold now also runs the unit test files
 * the car itself changed (at most OWN_TESTS_MAX, the first in diff order), so that red drops one car before boarding
 * instead of sinking a train. The car's whole routed suite runs 3-20 min a car (tooling-fast estimate, 21 cars):
 * over the screen's ~75 s a car, so the train's CI keeps that job. */
export const OWN_TESTS_MAX = 6;
/** The car's own changed unit test files the fold runs, minus the FOLD_GUARDS rows. Pure. */
export const ownTestsFor = (changed) => (Array.isArray(changed) ? changed : [])
  .filter((f) => /^tests\/unit\/[^/]+\.test\.mjs$/.test(f) && !FOLD_GUARDS.some((g) => g.test === f)).slice(0, OWN_TESTS_MAX);
/** The guards a fold must hold for a car that changed `changed` (null: unknown, every guard). Pure. */
export const foldGuardsFor = (changed) => FOLD_GUARDS.filter((g) => !Array.isArray(changed) || changed.some((f) => g.scope.test(f)));
/* FOLD-ONLY UNIT REDS (#13426 R10 E4, 2026-12-18). Two more checks were green on every car and red on the fold, so three
 * trains closed red on the train's own CI: tolerance-diff (#13392, #13398: one car removed an assertion with no
 * tests/data/tolerance-exceptions.json row, and it fails only beside a production change, which another car carried)
 * and ratchets.test's one slack rule (#13431: cars each lowered waitForTimeout inside its slack, and together they left
 * the ceiling LOOSE). The screen ran ratchets.mjs already (merge-gate ratchetsOnMerge), but under land.yml's event
 * name, where a LOOSE row is advisory; the train's CI is a pull_request run, where it is fatal. So:
 *  - looseRun hands ratchetsOnMerge's own `ratchets.mjs` call the pull_request rule (no GITHUB_EVENT_NAME: LOOSE is
 *    fatal, as on the train), with no second measure: an OVER still refuses through the gate's verdict, and a run red
 *    only for LOOSE rows passes the gate's step and leaves its LOOSE lines to foldGuards, which refuses the car for the
 *    lines the tip does not carry (the tip's own LOOSE rows are the tip's red, not the car's: TIP-RED PRE-CHECK).
 *  - foldGuards runs `tolerance-diff.mjs --diff-file` on the fold's diff against the worktree's HEAD (the tip, or the
 *    train the screen stacks on): ci.yml's `--base <train base>` step on the same tree. ~0.4 s.
 * Each finding is the folded car's (the previous fold held), with the check's line as its why; a check that gives no
 * verdict (an error, a timeout, an exit other than 0 or 1) names no car and FAILS THE SCREEN with its output (`fatal`):
 * no verdict file, so the build opens nothing on it. Neither rule is re-implemented here: both scripts decide. */
/** The lines of a ratchets.mjs check run that name a LOOSE row (the row only, the cure text dropped). Pure. */
export const looseLines = (text) => String(text ?? "").split("\n").map((l) => l.trim()).filter((l) => /^LOOSE\s/.test(l))
  .map((l) => l.replace(/^LOOSE\s+/, "").split(" — ")[0].trim());
const RATCHETS = "tools/check/ratchets.mjs";
/** A `run` for merge-gate's ratchetsOnMerge: its plain `ratchets.mjs` step runs as on a pull_request (LOOSE fatal);
 *  a run red only for LOOSE rows answers the gate green and pushes those rows onto `stash` for foldGuards. Every other
 *  step runs as given. */
export const looseRun = (stash, run = spawnSync) => (exe, argv, o = {}) => {
  if (!(argv?.length === 1 && argv[0] === RATCHETS)) return run(exe, argv, o);
  const env = { ...(o.env || process.env) };
  delete env.GITHUB_EVENT_NAME;
  const r = run(exe, argv, { ...o, env });
  const rows = looseLines(r.stdout);
  if (r.status === 1 && !r.error && rows.length && !/^(?:OVER|UNBOOKED)\s/m.test(String(r.stdout || ""))) { stash.push(...rows); return { ...r, status: 0 }; }
  return r;
};
/** The fold diff tolerance-diff reads: the index (the fold's tree, read-tree) against HEAD, the paths its own gitDiff
 *  reads. `tools` is there for deleted subjects only: without it a car that deletes a tool with its test reads as a
 *  bare test deletion and is left out (#15746: #15614, #15629). */
const TOL_DIFF = ["diff", "--cached", "-U0", "--no-color", "HEAD", "--", "tests", "js", "css", "index.html", "sw.js", "tools"];
/** A car whose paths can move tolerance-diff's verdict (a test, a production file, a tool, the exceptions file). */
const TOL_SCOPE = /^(?:tests|js|css|tools)\/|^index\.html$|^sw\.js$/;
const tailLines = (r) => `${r.stdout || ""}\n${r.stderr || ""}`.split("\n").map((l) => l.trim()).filter((l) => l && !/^#|^ok |^TAP/.test(l)).slice(-2).join(" | ").slice(0, 160);
/** tolerance-diff's finding lines (REMOVED, LOOSENED, STALE), else its tail. Pure. */
const tolWhy = (r) => String(r.stdout || "").split("\n").map((l) => l.trim()).filter((l) => /^(?:REMOVED|LOOSENED|STALE) /.test(l)).join(" | ").slice(0, 160) || tailLines(r);
/** Run `ratchets.mjs --base HEAD`, tolerance-diff on the fold's diff and the scoped FOLD_GUARDS in the fold worktree
 *  `cwd`, and judge the LOOSE rows `loose` (looseRun's stash). `env` is merge-gate's untrustedEnv (PR code runs
 *  here). TIP-RED PRE-CHECK (#9340 row F): with `tip` ({ reds: Map, reset(cwd) }), a guard red on the fold is re-run
 *  once per tip head on the tip (`reset` puts the worktree back on HEAD, built); red there too, it is the tip's red,
 *  not the car's, and refuses no car; a LOOSE row refuses only when the tip lacks it. The car's own changed tests
 *  (ownTestsFor) run after the guards, with the same pre-check, except a test file absent on the tip. A check with no
 *  verdict → { ok: false, fatal: true }. → { ok, evidence }. */
export function foldGuards({ cwd, changed = null, env = {}, run = spawnSync, tip = null, exists = fs.existsSync, loose = [], write = fs.writeFileSync }) {
  const e = { ...env };
  // Beside the worktree, not in it (the fold's own checks never read it; `git clean` of the next fold keeps it out).
  const diffFile = `${String(cwd).replace(/[\\/]+$/, "")}.tolerance.diff`;
  delete e.APEX_RATCHET_ABSOLUTE;
  delete e.NODE_TEST_CONTEXT; // a nested `node --test` exits 0 on a failing test under it (ratchetsOnMerge, 2026-10-21)
  const tolScoped = !Array.isArray(changed) || changed.some((f) => TOL_SCOPE.test(f));
  const steps = [{ name: "ratchets.mjs --base", argv: [RATCHETS, "--base", "HEAD"] },
    ...(tolScoped ? [{ name: "tolerance-diff", argv: ["tools/check/tolerance-diff.mjs", "--diff-file", diffFile], guard: "tools/check/tolerance-diff.mjs", diff: true, why: tolWhy }] : []),
    ...foldGuardsFor(changed).map((g) => ({ name: path.basename(g.test, ".test.mjs"), argv: ["--test", g.test], guard: g.test })),
    ...ownTestsFor(changed).filter((f) => exists(path.join(cwd, f)))
      .map((f) => ({ name: `own ${path.basename(f, ".test.mjs")}`, argv: ["--test", f], guard: f, own: true }))];
  const fatal = (msg) => ({ ok: false, fatal: true, evidence: `no verdict on the fold (names no car): ${msg}` });
  // One step's run: a `diff` step reads the fold's own diff (the index against HEAD) from diffFile. → { r } | { fatal }.
  const exec = (s) => {
    if (s.diff) {
      const d = run("git", TOL_DIFF, { cwd, encoding: "utf8", maxBuffer: 256 << 20 });
      if (d.error || d.status !== 0) return { fatal: `${s.name}: git diff failed: ${d.error ? d.error.message : tailLines(d) || `exit ${d.status}`}` };
      try { write(diffFile, String(d.stdout || "")); } catch (err) { return { fatal: `${s.name}: cannot write the fold diff: ${err.message}` }; }
    }
    const r = run(process.execPath, s.argv, { cwd, env: e, encoding: "utf8", timeout: 180_000, maxBuffer: 16 << 20 });
    if (s.diff && (r.error || (r.status !== 0 && r.status !== 1))) return { fatal: `${s.name}: ${r.error ? r.error.message : tailLines(r) || `exit ${r.status}`}` };
    return { r };
  };
  const bad = [];
  for (const s of steps) {
    const x = exec(s);
    if (x.fatal) return fatal(x.fatal);
    const { r } = x;
    if (r.error || r.status !== 0) bad.push({ s, msg: `${s.name}: ${r.error ? r.error.message : (s.why ? s.why(r) : tailLines(r)) || `exit ${r.status}`}` });
  }
  let head = "";
  const toTip = () => { if (!head) { head = String(run("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).stdout || "").trim() || "?"; tip.reset(cwd); } return head; };
  let tipErr = "";
  const tipRed = ({ s }) => {
    if (!tip || !s.guard) return false;
    toTip();
    if (s.own && !exists(path.join(cwd, s.guard))) return false; // a test the car adds cannot be the tip's red
    const key = `${head}:${s.guard}`;
    if (!tip.reds.has(key)) {
      const x = exec(s);
      if (x.fatal) { tipErr ||= x.fatal; return true; }
      tip.reds.set(key, Boolean(x.r.error) || x.r.status !== 0);
    }
    return tip.reds.get(key);
  };
  // The fold's LOOSE rows the tip does not carry (the tip's are read once per tip head, as the gate's step runs them).
  const looseNew = () => {
    const rows = [...new Set(loose || [])];
    if (!rows.length || !tip) return rows;
    const key = `${toTip()}:${RATCHETS}#loose`;
    if (!tip.reds.has(key)) {
      const te = { ...e, APEX_RATCHET_BASE_REF: "HEAD" };
      delete te.GITHUB_EVENT_NAME;
      const r = run(process.execPath, [RATCHETS], { cwd, env: te, encoding: "utf8", timeout: 180_000, maxBuffer: 16 << 20 });
      if (r.error || (r.status !== 0 && r.status !== 1)) { tipErr ||= `ratchets.mjs on the tip: ${r.error ? r.error.message : tailLines(r) || `exit ${r.status}`}`; return rows; }
      tip.reds.set(key, looseLines(r.stdout));
    }
    const onTip = new Set(Array.isArray(tip.reds.get(key)) ? tip.reds.get(key) : []);
    return rows.filter((l) => !onTip.has(l));
  };
  const real = bad.filter((b) => !tipRed(b));
  const lz = looseNew();
  if (tipErr) return fatal(tipErr);
  const excused = bad.filter((b) => !real.includes(b)).map((b) => b.s.name);
  const lzOld = (loose || []).length - lz.length;
  if (lzOld > 0) excused.push(`ratchets.mjs LOOSE (${lzOld} row(s))`);
  const note = excused.length ? ` (red on the tip too, not the car's: ${excused.join(", ")})` : "";
  const msgs = [...(lz.length ? [`ratchets.mjs LOOSE: ${lz.join(" | ")} — the fold leaves the ceiling over its slack; rebase on the tip, then node tools/check/ratchets.mjs --update --lower-only`.slice(0, 260)] : []), ...real.map((b) => b.msg)];
  return msgs.length ? { ok: false, evidence: `red on the fold: ${msgs.join("; ")}${note}` } : { ok: true, evidence: `${steps.map((s) => s.name).join(", ")} hold on the fold${note}` };
}
/** A run whose red may be the machine's: no exit code (timed out, killed, not started), or a failed run that names a
 *  machine fault (an inner timeout, a full disk, no network). Pure. */
const MACHINE_FAULT = /\b(ETIMEDOUT|ENOSPC|ENOMEM|EMFILE|EAGAIN|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|SIGKILL|SIGTERM)\b/;
const hungRun = (r) => Boolean(r?.error) || r?.status == null || (r.status !== 0 && MACHINE_FAULT.test(`${r.stdout || ""}\n${r.stderr || ""}`));
/** merge-gate's checks for one screen: `prepare` (gen:check, or the given one) and `check` (ratchetsOnMerge with its
 *  ratchets.mjs step under looseRun, then the FOLD GUARDS with the TIP-RED PRE-CHECK over `reds`, per tip head and
 *  guard). PR code runs under untrustedEnv. */
export function screenChecks(gate, { reds = new Map(), prepare = null, run = spawnSync } = {}) {
  const gen = prepare || (({ cwd: wt }) => {
    const r = spawnSync("npm", ["run", "-s", "gen:check"], { cwd: wt, env: gate.untrustedEnv(), encoding: "utf8", timeout: 600_000, maxBuffer: 16 << 20 });
    const tail = `${r.stdout || ""}\n${r.stderr || ""}`.split("\n").map((l) => l.trim()).filter((l) => l && !/^>|^npm /.test(l)).slice(-2).join(" | ");
    return r.status === 0 ? { ok: true } : { ok: false, evidence: `gen:check fails on the fold: ${tail || `exit ${r.status}`}`, ...(hungRun(r) ? { transient: true } : {}) };
  });
  const atTip = (c) => { spawnSync("git", ["read-tree", "-u", "--reset", "HEAD"], { cwd: c }); spawnSync("git", ["clean", "-fdqx", "-e", "node_modules"], { cwd: c }); gen({ cwd: c }); };
  return { prepare: gen, check: (o) => {
    const loose = [];
    let hung = false; // RED MEMO: a red reached with a hung or killed step is not kept
    const watched = (...a) => { const r = run(...a); hung ||= hungRun(r); return r; };
    const v = bothChecks((x) => gate.ratchetsOnMerge({ cwd: x.cwd, run: looseRun(loose, watched) }),
      (x) => foldGuards({ cwd: x.cwd, changed: x.changed, env: gate.untrustedEnv(), run: watched, tip: { reds, reset: atTip }, loose }))(o);
    return hung && !v.ok ? { ...v, transient: true } : v;
  } };
}
/** Two screen checks as one: both must hold; the first that refuses is the verdict (the second does not run). Pure. */
export const bothChecks = (a, b) => (o) => {
  const x = a(o);
  if (!x?.ok) return x;
  return b(o);
};

/* CAR CAP BY RETEST SECONDS (#6686 finding 5; #6610, #6538 and #6662 refused retest=FAIL retest-broad, ~458 s, at
 * 18:26–18:30Z 2026-11-25). A train whose retest row refuses for breadth closes `stale` and is rebuilt from the same
 * cars, so a fold too broad to re-test could loop. The screen stops adding cars once the fold's own retest bound
 * (merge-gate retestBound, the gate's own selection and committed timings) passes the gate's own refusal line
 * (RETEST_REFUSE_MS, 336 s). No new number: the line is the gate's. A refused car rides a later train.
 *
 * A BROAD CAR NEVER LEADS OTHERS (2026-12-04). The first car used to ride unmeasured (a 1-car train re-tests no more
 * than that PR would alone). #8496 (tests/groups.json + 100 unit files: the full suite, ~900 s alone) was the oldest
 * candidate, so it led every fold and the cumulative bound then refused every other car, whatever it touched; one car
 * is too few, so no train opened while 11 green cars waited (land.yml runs 47258106886 … 47260784201, five screens
 * 03:17–03:43Z, each `1 of N car(s) green … cars=#8496` then `merge-train idle … too few cars`). A first car that is
 * over the line ALONE is now deferred (`defer`): foldCars folds the other cars first and tries it as the lead (`lead`,
 * unmeasured as before) only when none boarded, so it still gets its 1-car fold and never blocks a train it cannot share.
 *
 * THE TIP SIDE (merge-train-throughput, 2026-12-03): the bound used to read the tip side as reaching every file, so a
 * car's whole unit selection counted (#8281: 578 files ~800 s, #8296: 300 files ~591 s at the 08:13Z screen) and a
 * broad car rode only as a first car, one per train. The retest row's tip side is what lands on the deploy tip after
 * the TRAIN's own CI run, and the screen knows it for the expected path (screenTipSide): a fold onto the deploy tip is
 * the tip its CI runs on, so nothing; a fold stacked on running train N meets N's merge, so N's own diff (its
 * manifest base to its head). An unreadable manifest or diff hands the bound no tip side, and it
 * reads "every file" (strict). A merge the screen cannot know of (a PR landing alone mid-train) can still make the row
 * refuse for breadth: the train closes `stale` (no bisect) and the next one, built on that tip, has it inside its CI.
 * (A first cut read each car's merge base to the fold base; that counted every tip-touched test the train's own CI
 * runs anyway, and read #8281 and #8296 at ~600 s on 85f2ecbf.)
 *
 * PER CAR, NOT THE OPEN TRAIN (#8729). Charging N's diff as that tip side made every car stacked on N pay for N's
 * re-test (land runs 47449742538 and 47450900303: "newer tip 317" / "newer tip 273", then one car a train). N's own CI
 * already ran that selection; this fold's base is N's head, so the diff from that base is the re-test this train adds.
 * A known tip-side list is therefore not passed to the bound. Earlier cars of THIS fold stay in that diff, and the
 * fold still stops at the gate's line (#6686: a union the retest row will refuse must not be rebuilt forever). A car
 * over the line on the fold's own paths, with nothing else aboard, still defers. null stays strict. */

/** The tip side screenTipSide can read for folds onto `base`: [] onto the deploy tip (no `onto`); the paths of
 *  running train `onto` (its manifest base → its head, which must be `base`) when stacked on it; null when that cannot
 *  be read. retestBudget does not charge a list (#8729); null is the strict side (every file). Git and the PR body
 *  only. → [paths] | null. */
export function screenTipSide({ base, onto = null, git }) {
  if (!onto) return [];
  const m = trainManifest(onto.body);
  if (!m?.base || String(onto.head?.sha || "").toLowerCase() !== String(base || "").toLowerCase()) return null;
  const d = treeDiffPaths(git, m.base, base);
  return d.error ? null : d.paths.sort();
}

/** The screen's retest budget for folds onto `base`: `bound(paths, { newer })` → { ms, files, how } | { error };
 *  `limitMs` the gate's line. `newer` is screenTipSide. A known list (N's files, or [] onto the deploy tip) is not
 *  charged: the paths are the fold's diff from `base`, the re-test this train adds (#8729). null means the side
 *  could not be read and the bound counts every file. Every doubt in the bound itself (a diff or bound that cannot
 *  be read or throws, no estimate) accepts: the train's own retest row still measures it, as before.
 *  → ({ tree, kept, lead }) → { ok, why?, ms?, defer? }. */
export function retestBudget({ base, newer = null, cwd = ROOT, git = gitIn(cwd), bound, limitMs, log = () => {} }) {
  // Known tip side: this car is not billed for the open train. Unknown (null): every file, strict.
  const tip = Array.isArray(newer) ? [] : newer;
  return ({ tree, kept = 0, lead = false }) => {
    if (!kept && lead) return { ok: true };
    const d = treeDiffPaths(git, base, tree);
    if (d.error) return { ok: true };
    let b;
    // A throw (an unreadable timings file, say) must not fail the screen job and stop every train (#6692 finding 4).
    try { b = bound(d.paths, { newer: tip }); } catch (e) {
      log(`  (retest bound threw: ${String(e?.message || e).split("\n")[0]}; the car is accepted and the gate's retest row still measures it)`);
      return { ok: true, ms: null };
    }
    if (!b || b.error || !Number.isFinite(b.ms) || b.ms <= limitMs) return { ok: true, ms: b?.ms ?? null };
    if (!kept) return { ok: false, defer: true, ms: b.ms, why: `retest bound ~${Math.round(b.ms / 1000)} s alone (${b.files.length} unit file(s), ${b.how}), over the gate's ${Math.round(limitMs / 1000)} s line: too broad to share a train, it leads one only when no other car boards` };
    return { ok: false, ms: b.ms, why: `retest bound ~${Math.round(b.ms / 1000)} s with this car (${b.files.length} unit file(s), ${b.how}), over the gate's ${Math.round(limitMs / 1000)} s line: it rides a later train` };
  };
}

// ---- live state (--plan / --build) ----------------------------------------------------------------------

/** Open PRs: every page (up to 10). Closed PRs (newest update first): page on while the page's oldest row was updated
 *  at or after `since` (ms), so the HISTORY_H window behind trainHistory never falls off page 1 on a busy day (#7047
 *  member 3: 4–6 merges an hour close a car PR each; a red 1-car train past row 100 boarded its car again). */
export function listPulls(request, state, { since = Infinity } = {}) {
  const rows = [];
  for (let page = 1; page <= 10; page++) {
    const r = request(`pulls?state=${state}&base=${encodeURIComponent(DEPLOY)}&per_page=100&page=${page}${state === "closed" ? "&sort=updated&direction=desc" : ""}`);
    if (r.error) return { error: r.error };
    const got = r.json || [];
    rows.push(...got);
    if (got.length < 100) break;
    if (state === "closed" && !(Date.parse(got.at(-1)?.updated_at || "") >= since)) break;
  }
  return { rows };
}

/** The head's newest `gate` status. `error` names a read that cannot tell "no gate" from "not read" (#9701: a failed
 *  read, or a full page with no gate on it); a missing gate is state "" with no error. */
const gateStatus = (sha, request) => {
  const r = request(`commits/${sha}/statuses?per_page=100`);
  const rows = r.error ? [] : r.json || [];
  const g = Array.isArray(rows) ? rows.find((s) => s.context === "gate") : null;
  const error = r.error ? String(r.error) : !g && (!Array.isArray(rows) || rows.length >= 100) ? "status page full or invalid, no gate on it" : "";
  return { state: g?.state || "", at: Date.parse(g?.created_at || ""), why: String(g?.description || ""), error };
};

/** T1's inputs for an open train whose `gate` is a success: read the tip's commit time and the retry dispatches only
 *  when the age rule alone does not already close it. */
function stuckInputs(t, g, request, now) {
  const s = { armed: t.auto_merge != null, gateAt: g.at, now, tipAt: null, attempts: null };
  if (s.armed || !Number.isFinite(g.at) || stuckGreen(s).close) return s;
  const tip = request(`branches/${encodeURIComponent(DEPLOY)}`);
  s.tipAt = tip.error ? null : Date.parse(tip.json?.commit?.commit?.committer?.date || "");
  if (!(s.tipAt > g.at)) return s;
  const runs = request(`actions/workflows/land.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(DEPLOY)}&per_page=100`);
  s.attempts = runs.error ? null : retryAttempts(runs.json, t.number, String(t.head?.sha || "").toLowerCase());
  return s;
}

/** T3's inputs (#9701) for an open train with green CI and a `pending`, missing or outdated (outdatedGate) `gate`. Reads nothing while armed
 *  (GitHub merges that one, except on a failed gate: its disarm failed, so the wait needs its bound) or
 *  while the CI check finished (or the gate was posted) under STUCK_GREEN_MIN ago; then the head's ci.yml runs (the
 *  sweep's CI window) and, once that window is aged, land.yml's dispatch history (the sweep's retry spend). */
function pendingInputs(t, g, ciCheck, request, now) {
  const s = { armed: t.auto_merge != null && g.state !== "failure", gate: g.state, gateAt: g.at, ciAt: Date.parse(ciCheck?.completed_at || ""), now, ci: null, retries: null };
  if (s.armed || !pendingAged(s, s.ciAt)) return s;
  const wr = request(`actions/workflows/ci.yml/runs?head_sha=${t.head.sha}&per_page=100`);
  s.ci = wr.error ? { error: wr.error } : ciWindow(wr.json);
  if (!Number.isFinite(s.ci.done) || !pendingAged(s, s.ci.done)) return s;
  const runs = request(`actions/workflows/land.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(DEPLOY)}&per_page=100`);
  s.retries = runs.error ? { error: runs.error } : retrySpend(runs.json, { pr: t.number, head: String(t.head?.sha || "").toLowerCase(), ciDone: s.ci.done });
  return s;
}

/** A closed PR counts as a past train only when it was one: its head branch lives in this repository and it carries
 *  the `train` label, as trainInFlight requires of an open one. A `train/`-named PR from any other head repository,
 *  or one without the label, is not a train. Pure. */
export const ownTrainPr = (p) => p?.head?.repo?.full_name === REPO && labelNames(p.labels).includes(TRAIN_LABEL);

/** Closed train PRs (pulls rows) → [{cars, closed, rebased, outcome, failed}]. A speculative stacked PR closed
 *  unpromoted never ran as a train: it neither ends nor feeds a bisect. Only this repository's labelled train PRs
 *  count (ownTrainPr). `failed`: the specs that train carried plus the ones its red close recorded (FAILED SPECS RIDE
 *  ON). Pure. */
export function pastTrains(rows) {
  return (rows || []).filter((p) => String(p.head?.ref || "").startsWith(TRAIN_PREFIX) && p.closed_at && !isStackPr(p) && ownTrainPr(p)).map((p) => {
    const m = trainManifest(p.body), r = trainResult(p.body);
    const redTests = p.merged_at ? [] : [...(r?.failed || []), ...(r?.units || [])];
    return m && { number: p.number, cars: m.cars, base: m.base, closed: p.closed_at, ...(!p.merged_at && r?.probe ? { probe: r.probe } : {}), ...(!p.merged_at && r?.unitProbe ? { unitProbe: r.unitProbe } : {}), rebased: Boolean(m.rebased), outcome: p.merged_at ? "merged" : r?.outcome || "red",
      failed: cleanFailed([...(m.failed || []), ...(r?.failed || [])]), ...(!p.merged_at && r ? { ownFailed: cleanFailed(r.failed || []) } : {}), ...(redTests.length ? { redTests } : {}), ...(!p.merged_at && r?.named ? { named: r.named } : {}), ...(!p.merged_at && r?.cause ? { cause: r.cause, sig: r.sig } : {}), ...(!p.merged_at && r?.tipRed ? { tipRed: true } : {}) };
  }).filter(Boolean);
}

/** TARGETED SUSPECT's reads for planTrain: each suspect's diff from the red train's base (`git diff base...head`, the
 *  head it rode the red train at, else its current head, fetched) and each failing test's source in `cwd` (the deploy
 *  checkout). NAMED SUSPECTS decide first. → { prs, why } | null; any git failure reads that car as unread (no
 *  targeting). */
export function targetedSuspect({ red, suspects, ready = [], cwd = ROOT, git = gitIn(cwd) }) {
  if (!red?.redTests?.length || !SHA.test(String(red.base || "")) || git(["cat-file", "-e", `${red.base}^{commit}`]).status !== 0) return null;
  const has = (sha) => SHA.test(String(sha || "")) && git(["cat-file", "-e", `${sha}^{commit}`]).status === 0;
  const read = new Map(), filesOf = (pr) => { if (!read.has(pr)) read.set(pr, diffOf(pr)); return read.get(pr); };
  const diffOf = (pr) => {
    let head = red.cars.find((c) => c.pr === pr)?.head;
    if (!has(head)) head = ready.find((c) => c.pr === pr)?.head;
    if (!has(head)) {
      git(["fetch", "--quiet", "--no-tags", "origin", `+refs/pull/${pr}/head:refs/remotes/origin/pr/${pr}`]);
      head = String(git(["rev-parse", `refs/remotes/origin/pr/${pr}`]).stdout || "").trim();
      if (!has(head)) return null;
    }
    const d = git(["diff", "--name-only", `${red.base}...${head}`]);
    return d.status === 0 ? String(d.stdout || "").split("\n").filter(Boolean) : null;
  };
  const textOf = (t) => { try { return fs.readFileSync(path.join(cwd, t), "utf8"); } catch { return ""; } };
  const n = namedSuspects({ suspects, tests: red.redTests, named: red.named, filesOf });
  if (n) return n;
  const t = targetSuspect({ suspects, tests: red.redTests, filesOf, textOf });
  return t && { prs: [t.pr], why: t.why };
}

/** The next train from live state. Reads GitHub and fetches car heads into `cwd`; writes only git objects. `onto`: the
 *  open train to stack on ({ number, head: { sha }, body }): the fold's base is its head and its cars are left out
 *  (TWO TRAINS IN FLIGHT); null folds onto the deploy tip as before. `lane`: the screen file's broad-car lane pick
 *  (readScreen `lane`, 0 = none) for the build; undefined picks it here (the screen). `foldMax` (default `max`) bounds
 *  only the cars folded (the BOUNDED STACK SCREEN); the bisect policy reads `max`, so a bounded screen bisects as the
 *  build does (#9700: a screen at max 8 read a halved cap of 8 or more as no bisect at all).
 *  DYNAMIC SIZE: `max` is the ceiling and the "no bisect" value of the suspect cap; the cars this train takes is
 *  `size` (trainSize, never above `max` or `foldMax`), returned beside `cap` = min(the suspect cap, size), the number
 *  the plan line prints. */
export async function planTrain({ request = api, cwd = ROOT, max = TRAIN_MAX, foldMax = max, now = Date.now(), log = (_s) => {}, acceptFor = null, onto = null, carGate = null, bisect = true, broadOf = null, lane: laneHint = undefined, runFailed = junitFailedOfRun, runFailedTests = junitFailedTestsOfRun, runTests = junitTestsOfRun, from = null, seen = null, order = [] } = {}) {
  const { evaluate, retestBound, RETEST_REFUSE_MS } = await import("./merge-gate.mjs");
  const gateOf = carGate || ((pr, sha) => evaluate({ pr, sha, request, trusted: true, forTrainCar: true }));
  const open = listPulls(request, "open");
  if (open.error) return { error: `open PRs: ${open.error}` };
  const running = open.rows.filter((p) => String(p.head?.ref || "").startsWith(TRAIN_PREFIX) && !isStackPr(p));
  const closed = listPulls(request, "closed", { since: now - HISTORY_H * 3600_000 });
  if (closed.error) return { error: `closed PRs: ${closed.error}` };
  const past = pastTrains(closed.rows);
  let hist = trainHistory(past, { now, max, heads: new Map(open.rows.map((p) => [p.number, p.head?.sha])) });
  // BISECT ONLY THE SUSPECTS: the halved cap bounds the red train's own cars; every other car boards up to `max`. The
  // screen folds with the same bisect as the build (SCREEN THE BUILD'S FOLD, screenMain): a verdict holds only for
  // the fold it measured (FOLD IDENTITY). Only the late-car join (absorbLate) folds with `bisect: false` on both sides.
  let suspectCap = bisect ? hist.cap : max;
  // SUSPECT PROBES: each car of the red train ran its failed specs alone on its base. A culprit is left out at that
  // head (on every build while its red is in HISTORY_H, even after a later train merges) and the rest ride at full
  // size; while the probes run the suspects wait and the other cars fold at once; no verdict halves as before.
  const held = new Map();
  if (bisect) {
    const current = hist.suspects.size ? lastClose(past, { now }) : null;
    const probed = probedReds(past, { now });
    for (const red of probed) {
      const live = red === current && red.cars.some((c) => hist.suspects.has(c.pr)); // BISECT MEMORY: a merged half leaves a subset
      // UNIT PROBES (#13839): the screen's verdict, already read at the close; only a culprit outcome is recorded.
      const po = red.unitProbe ? { state: "culprit", culprits: red.unitProbe.culprits.map((c) => ({ ...c, why: "red alone on the base on the red's failing unit tests or guards (UNIT PROBES)" })) }
        : readProbes({ red, request, runFailed, runFailedTests, runTests, now });
      if (po.state === "culprit") {
        for (const c of po.culprits) if (!held.has(c.pr)) held.set(c.pr, { head: c.head, why: `probe: ${c.why}: the culprit of red train #${red.number}, left out until its head changes` });
        if (live) log(`  suspect probes of train #${red.number}: ${po.culprits.map((c) => `#${c.pr}`).join(" ")} red alone; the other ${red.cars.length - po.culprits.length} car(s) ride at full size`);
      } else if (live && po.state === "probing") {
        for (const c of red.cars) if (!held.has(c.pr)) held.set(c.pr, { head: c.head, why: `probing: it rode red train #${red.number}; it boards once its probe has a verdict (${po.why})` });
        log(`  suspect probes of train #${red.number}: ${po.why}; the suspects wait, the other cars fold now`);
      } else if (live) log(`  suspect probes of train #${red.number}: ${po.why}`);
      if (live && po.state !== "fallback") { hist = { ...hist, suspects: new Set(), cap: max }; suspectCap = max; }
    }
  }
  const landing = open.rows.filter((p) => labelNames(p.labels).includes("land") && !p.draft);
  const pages = [];
  // Every page: a truncated list would read a mid-arm PR as an orphan (PR #6561 review), so a full last page refuses.
  for (const st of ["queued", "in_progress", "waiting"]) {
    for (let page = 1; ; page++) {
      const r = request(`actions/workflows/land.yml/runs?status=${st}&per_page=100&page=${page}`);
      if (r.error) return { error: `land runs (${st}): ${r.error}` };
      pages.push(r.json);
      if ((r.json?.workflow_runs || []).length < 100) break;
      if (page === LAND_RUN_PAGES) return { error: `land runs (${st}): more than ${LAND_RUN_PAGES * 100}, refusing to judge orphans on a partial list` };
    }
  }
  const tipR = request(`branches/${encodeURIComponent(DEPLOY)}`);
  const tip = String(tipR.json?.commit?.sha || "").toLowerCase();
  if (!tip) return { error: `deploy tip: ${tipR.error || "no sha"}` };
  // NO TRAIN BOARDS ONTO A RED BASE (tipBaseRed): only `deploy:red` fixers board while the tip carries a base red.
  const git = gitIn(cwd);
  const f = git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${DEPLOY}:refs/remotes/origin/${DEPLOY}`]);
  if (f.status !== 0) return { error: `fetch ${DEPLOY}: ${String(f.stderr || "").trim()}` };
  const base = onto ? String(onto.head?.sha || "").toLowerCase() : tip;
  if (onto) {
    if (!SHA.test(base) || !trainManifest(onto.body)?.cars?.length) return { error: `train #${onto.number}: no head or no manifest to stack on` };
    const fo = git(["fetch", "--quiet", "--no-tags", "origin", `+refs/pull/${onto.number}/head:refs/remotes/origin/pr/${onto.number}`]);
    if (fo.status !== 0 || git(["cat-file", "-e", `${base}^{commit}`]).status !== 0) return { error: `fetch train #${onto.number}: ${String(fo.stderr || "").trim() || "head not fetched"}` };
  }
  // SAME TREE: a commit this checkout does not hold has no tree here and matches nothing (the id compare still does).
  const treeOf = (c) => String(git(["rev-parse", "--verify", "-q", `${c}^{tree}`]).stdout || "").trim();
  const sameTree = (a, b) => { const t = treeOf(a); return SHA.test(t) && t === treeOf(b); };
  const redTip = tipBaseRed(past, tip, { now, sameTree });
  const baseRed = redTip || (onto ? tipBaseRed(past, base, { now, sameTree }) : null);
  const redAt = redTip ? { sha: tip, what: "the deploy tip" } : { sha: base, what: `train #${onto?.number}'s head` };
  if (baseRed) log(`  base red on ${redTip ? "the tip" : redAt.what} ${redAt.sha.slice(0, 8)} (train #${baseRed.train}: ${baseRed.specs.join(", ") || "a failed spec"}): only ${FIXER_LABEL} fixers board until the tip's content changes`);
  // The fixer exemption needs a red tip (soloLane `tipRed`): read only when a landing PR carries the label; an
  // unreadable tip keeps the exemption (as before). A base red on the tip is a red tip.
  const tipRed = landing.some((p) => labelNames(p.labels).includes(FIXER_LABEL)) ? Boolean(redTip) || (() => { const t = readDeployTip(DEPLOY, request); return Boolean(t.error) || t.state === "code-red"; })() : false;
  const trainOpen = open.rows.some(trainInFlight);
  const gs = new Map(), gsOf = (p) => { if (!gs.has(p.head.sha)) gs.set(p.head.sha, gateStatus(p.head.sha, request)); return gs.get(p.head.sha); };
  const { solo, orphans } = soloLane(landing, { gate: (p) => gsOf(p).state, trainOnly: (p) => trainOnlyGate(gsOf(p).why), runs: landRunsInFlight(pages, { selfRun: process.env.GITHUB_RUN_ID || "", heads: landing }), trainOpen, tipRed });
  // STARVATION BOUND: the bodies of the trains closed in HISTORY_H and of any open one.
  const trainRows = [...open.rows, ...closed.rows].filter((p) => String(p.head?.ref || "").startsWith(TRAIN_PREFIX) && !isStackPr(p));
  const starved = starvedPrs(trainRows.map((p) => p.body));
  const { cars: all, skipped } = carCandidates(open.rows, { exclude: hist.exclude, solo, starved, order });
  const under = new Set((onto ? trainManifest(onto.body)?.cars || [] : []).map((c) => c.pr));
  const heldOut = new Set(all.filter((c) => held.get(c.pr)?.head === c.head).map((c) => c.pr));
  for (const pr of heldOut) skipped.push({ pr, why: held.get(pr).why });
  // LATE GREEN (screenMain): `seen` cars already have a screen verdict at their head; only the others are polled.
  const isFixer = (pr) => labelNames(open.rows.find((p) => p.number === pr)?.labels).includes(FIXER_LABEL);
  const tipHeld = new Set(baseRed ? all.filter((c) => !isFixer(c.pr)).map((c) => c.pr) : []);
  for (const pr of tipHeld) if (!under.has(pr) && !heldOut.has(pr)) skipped.push({ pr, why: baseRedWait(baseRed, redAt.sha, redAt.what) });
  const boardable = all.filter((c) => !under.has(c.pr) && !heldOut.has(c.pr) && !tipHeld.has(c.pr));
  let cands = boardable.filter((c) => !seen?.has(`${c.pr}@${c.head}`));
  // DYNAMIC SIZE: the cars this train takes. `boardable` counts the cars a LATE GREEN poll has already seen, so the
  // poll plans at the size its first fold did. The line is logged only when the size left the base or fell back to it.
  const sized = trainSize(past, { now, max, waiting: boardable.length });
  const size = sized.size, take = Math.min(foldMax, size);
  if (sized.why !== "base" && (size > Math.min(TRAIN_BASE, max) || / was \d+$/.test(sized.why))) log(`  train size: cap=${size} (${sized.why})`);
  for (const c of all) if (under.has(c.pr)) skipped.push({ pr: c.pr, why: `rides train #${onto.number}, the one this train is stacked on` });
  // `from` continues a fold onto this very base; a moved tip or stacked head refuses it (the caller keeps its plan).
  if (from && from.base !== base) return { error: `the base moved from ${String(from.base).slice(0, 8)} to ${base.slice(0, 8)}` };
  // TARGETED SUSPECT / NAMED SUSPECTS: the cars the red train's failure points at are the whole suspect set.
  if (bisect && hist.suspects.size > 1) {
    const t = targetedSuspect({ red: lastClose(past, { now }), suspects: hist.suspects, ready: cands, cwd, git });
    if (t) {
      const cleared = new Set([...hist.suspects].filter((pr) => !t.prs.includes(pr)));
      suspectCap = Math.max(1, Math.floor(t.prs.length / 2));
      log(`  targeted suspect${t.prs.length > 1 ? "s" : ""}: ${t.prs.map((pr) => `#${pr}`).join(" ")} (${t.why}); the other ${cleared.size} red-train cars ride at full size`);
      hist = { ...hist, suspects: new Set(t.prs), cap: suspectCap };
      // CLEARED CARS FIRST (NAMED SUSPECTS only): ahead of the queue, behind `priority` and starved cars. The screen decides (`lane` is
      // undefined there); the build keeps the screen's order, whose folds are the only ones it may take.
      if (t.named && laneHint === undefined) {
        const seat = (c) => (starved.has(c.pr) || labelNames(open.rows.find((p) => p.number === c.pr)?.labels).includes("priority") ? 0 : cleared.has(c.pr) ? 1 : 2);
        cands = [...cands].sort((a, b) => seat(a) - seat(b));
      }
    }
  }
  const ready = [];
  for (const c of cands) {
    if (ready.length >= size * 2) break; // enough spares for conflicts
    const v = carVerdict(gateOf(c.pr, c.head), c.head);
    log(`car #${c.pr} ${c.head.slice(0, 8)}: ${v.ok ? "ok" : v.why}`);
    if (!v.ok) { skipped.push({ pr: c.pr, why: v.why }); continue; }
    git(["fetch", "--quiet", "--no-tags", "origin", `+refs/pull/${c.pr}/head:refs/remotes/origin/pr/${c.pr}`]);
    ready.push(c);
  }
  // SPLIT BISECT (#8353 row 4): the bisect train takes only suspects; the train stacked on it takes only the others. A
  // bisect train with no suspect left to board (excluded, conflicting, screened red) folds as the old mixed train, so
  // the other cars never wait on a bisect that cannot run. A fold stacked on a train with no suspect aboard takes the
  // innocents like a fold onto the tip, unless a suspect has starved (bisectMode, BISECT ON A STACK).
  const bisecting = bisect && hist.suspects.size > 0 && suspectCap < max;
  const mode = bisectMode({ bisecting, under, suspects: hist.suspects, starved });
  // The train underneath holds a suspect (the bisect half): only then do the refusals name it, and only a fold with
  // none under it (the tip, or a stack on innocents: BISECT ON A STACK) folds the suspects when no other car boards.
  const underSus = [...under].some((pr) => hist.suspects.has(pr));
  const splitOpts = { suspects: hist.suspects, cap: suspectCap, mode, under: underSus ? onto?.number || 0 : 0, stacked: under.size > 0 && !underSus };
  // A LANE FOR A BROAD CAR (above): a broad car passed over by STARVE_TRAINS trains rides the next train alone.
  // LANE FROM THE SCREEN (#9184 row 1): `laneHint` undefined (the screen, --plan) picks the lane here; a number (the
  // build, from its screen file: 0 = none) takes the screen's pick and never re-derives it, so the build cannot pick a
  // different lane than the one the screen measured.
  let lane = null;
  if (laneHint === undefined) {
    const idle = !running.length && !past.some((t) => now - Date.parse(t.closed) < TRAIN_IDLE_MIN * 60_000);
    lane = broadLane({ ready, starved: broadStarvedPrs(trainRows.map((p) => p.body)), idle,
      broadOf: broadOf || broadAlone({ base, newer: [], git, bound: retestBound, limitMs: RETEST_REFUSE_MS }) });
    if (lane) log(`  broad-car lane: #${lane.pr} is broad alone and was passed over by ${STARVE_TRAINS} trains (or waits alone): it rides a 1-car train; the other cars ride the next one`);
  } else if (laneHint) {
    lane = ready.find((c) => c.pr === laneHint) || null;
    if (lane) log(`  broad-car lane: #${lane.pr}, the screen's pick: it rides a 1-car train; the other cars ride the next one`);
    else log(`  broad-car lane: #${laneHint}, the screen's pick, is refused here (${skipped.filter((d) => d.pr === laneHint).map((d) => d.why).join("; ") || "not a ready car"}); the normal fold of the other screened cars runs`);
  }
  const acceptOn = acceptFor ? acceptFor(base) : null;
  // The fold without the lane car: the train when the lane does not run, and (the screen) the verdicts the build's
  // fallback needs when the build refuses the lane car (12-06 10:08-16:08Z: only #8853 was screened, so #8869 and
  // #8878 read "not screened" for 6 h).
  const laneOut = laneHint || lane?.pr || 0;
  const rest = laneOut ? ready.filter((c) => c.pr !== laneOut) : ready;
  if (lane) {
    const fl = foldCars({ base, cars: [lane], cwd, git, max: 1, accept: acceptOn });
    if (fl.error) return { error: fl.error };
    if (fl.cars.length) {
      if (laneHint === undefined && acceptOn && rest.length) {
        const pre = foldCars({ base, cars: rest, cwd, git, max: take, accept: bisectAccept({ ...splitOpts, accept: acceptOn }) });
        if (pre.error) return { error: pre.error };
      }
      for (const c of ready) if (c.pr !== lane.pr) skipped.push({ pr: c.pr, why: `${WAITING}: the next train (#${lane.pr} rides this one alone: a broad car's lane)` });
      return { tip, base, cap: Math.min(suspectCap, size), size, running: running.map((p) => p.number), cars: fl.cars, head: fl.head, dropped: [...fl.dropped, ...skipped], enough: true, failed: carriedFailed(past), lane: lane.pr };
    }
    log(`  broad-car lane: #${lane.pr} did not fold (${fl.dropped.map((d) => d.why).join("; ") || "refused"}); the normal fold of the other cars runs`);
    skipped.push(...fl.dropped);
  }
  let fold = foldCars({ base, cars: rest, cwd, git, max: take, from, accept: bisectAccept({ ...splitOpts, accept: acceptOn }) });
  if (!fold.error && mode === "suspects" && !fold.cars.length && rest.some((c) => !hist.suspects.has(c.pr))) {
    log("  split bisect: no suspect boards, so the other cars fold as one mixed train");
    fold = foldCars({ base, cars: rest, cwd, git, max: take, accept: bisectAccept({ suspects: hist.suspects, cap: suspectCap, accept: acceptOn }) });
  }
  // INNOCENTS FIRST: onto the tip, or a stack on a train with no suspect (#9340 row I), with no other car to board, the
  // bisect half itself is this train.
  // `rest`, like the folds above: a lane car the screen kept out stays out.
  if (!fold.error && mode === "others" && !underSus && !fold.cars.length && rest.some((c) => hist.suspects.has(c.pr))) {
    log(`  innocents first: no other car boards, so the bisect half folds onto ${onto ? `train #${onto.number}` : "the tip"}`);
    fold = foldCars({ base, cars: rest, cwd, git, max: take, accept: bisectAccept({ suspects: hist.suspects, cap: suspectCap, accept: acceptOn, mode: "suspects" }) });
  }
  if (fold.error) return { error: fold.error };
  skipped.push(...waitingRows({ cands, aboard: fold.cars, named: [...fold.dropped, ...skipped], cap: suspectCap, suspects: hist.suspects }));
  // A lone ORPHAN (green gate, unarmed, no land run: soloLane) rides a 1-car train; nothing else would land it (#6528).
  const min = suspectCap >= 2 ? 2 : 1;
  // A lone `deploy:red` fixer while the tip carries a base red rides a 1-car train: nothing else may board with it.
  const enough = fold.cars.length >= min || (fold.cars.length === 1 && (orphans.has(fold.cars[0].pr) || Boolean(baseRed)));
  return { tip, base, cap: Math.min(suspectCap, size), size, running: running.map((p) => p.number), cars: fold.cars, head: fold.head, dropped: [...fold.dropped, ...skipped], enough, failed: carriedFailed(past) };
}

/** The newest CI workflow run on a head from an actions/workflows/ci.yml/runs page; null
 *  when there is none. Newest by run id: a re-run keeps its id, a new run on the same head gets a higher one. Pure. */
export function newestRun(json) {
  if (!Array.isArray(json?.workflow_runs)) return null;
  const runs = json.workflow_runs.filter((r) => Number.isSafeInteger(Number(r?.id)) && Number(r.id) > 0);
  if (!runs.length) return null;
  const r = runs.reduce((a, b) => (Number(b.id) > Number(a.id) ? b : a));
  const attempt = Number(r.run_attempt);
  return { id: Number(r.id), attempt: Number.isSafeInteger(attempt) && attempt > 0 ? attempt : null, status: String(r.status || ""), conclusion: String(r.conclusion || "") };
}

/** Read the jobs from the observed attempt, even if a re-run starts during this read. */
function cancelledJobs(run, request) {
  if (!run.attempt) return { error: "workflow response has no valid attempt number" };
  const jobs = [];
  for (let page = 1; page <= 10; page++) {
    const r = request(`actions/runs/${run.id}/attempts/${run.attempt}/jobs?per_page=100&page=${page}`);
    if (r.error) return { error: r.error };
    const rows = r.json?.jobs;
    if (!Array.isArray(rows) || rows.some((job) => job?.status !== "completed" || !job.conclusion)) {
      return { error: "missing or incomplete jobs" };
    }
    jobs.push(...rows);
    if (jobs.length === r.json.total_count) return { jobs };
    if (rows.length < 100 || jobs.length > r.json.total_count) break;
  }
  return { error: "incomplete job list" };
}

/** Close an open train the builder can see is finished: a car moved (stale) or its CI/gate went red (red). Pure.
 *  `ciRun` is the head's newest CI workflow run, read when its aggregate is missing or cancelled. A cancelled run
 *  can have failed jobs: red jobs close it `red`, a complete list with none closes it `stale` (as in #5814), and
 *  an incomplete read keeps waiting. Failure, timeout or startup failure of the workflow itself closes it `red`.
 *  #6667 (train #6580 sat ~6 h, 2026-11-25): a car that MERGED outside the train (on its own, or in another train)
 *  closes it `stale` too: the train's merge result grows with every later tip move, so each re-gate re-tests more
 *  until the retest row refuses for breadth. Its other cars ride the next fold onto the tip. So does a `gate` failure
 *  whose only refused row is a retest too broad to run (`gateWhy` carries merge-gate's RETEST_BROAD word): a base too
 *  old to re-test is not the cars' red, and re-gating it can only grow the breadth. */
/* A MOVED CAR DROPS ONLY THAT CAR (#12055 fix 4). Train #12012 was red on a car's spec and waiting on its base run and
 * SUSPECT PROBES when car #11974 pushed a fix; the moved check came first, so the train closed stale and the red, its
 * base run and its probes were thrown away. Now a moved car on a train whose CI already has a red (a red conclusion,
 * a fail-fast job, a cancelled run with a failed job) keeps that red: the train finishes its base run and probes as
 * before, and the moved car is left off (`moved`): openTrainCarIds no longer counts it aboard, a culprit is held only
 * at the head it rode at, so its new head boards the next train. A gate-only red, a car-row refusal or a CI still
 * running and green so far closes stale as before: its fold no longer exists, and the rest ride the next fold. */
export function trainDisposition(args) {
  const { manifest, cars, ciConclusion, gate, ciRun = null, cancellation = null, stuck = null, pending = null, gateWhy = "", unread = [], early = null, carRefusals = [] } = args;
  if (!manifest) return { close: true, outcome: "stale", why: "no manifest" };
  // #7254 row 2: a car whose pulls/<n> read failed (a transient 403/404/5xx) is unknown, never "moved": closing would
  // delete a healthy train's branch. The train waits; the next build reads it again.
  if (unread.length) return { close: false, unreadable: true, why: `car${unread.length > 1 ? "s" : ""} ${unread.map((u) => `#${u.pr} (${u.error})`).join(" ")} unreadable, waiting` };
  const changed = [];
  for (const c of manifest.cars) {
    const pull = cars.get(c.pr);
    const destination = pull && deployDestinationIssue(pull);
    if (destination === DESTINATION_UNREADABLE) return { close: false, unreadable: true, why: `car #${c.pr} ${destination}, waiting` };
    if (destination) changed.push(`#${c.pr} ${destination}`);
  }
  if (changed.length) return { close: true, outcome: "stale", why: `car destination changed (${changed.join(", ")}): the rest ride the next fold onto the tip` };
  const moved = manifest.cars.filter((c) => { const p = cars.get(c.pr); return !p || (!p.merged_at && (String(p.head?.sha || "").toLowerCase() !== c.head || !labelNames(p.labels).includes("land") || p.state !== "open")); });
  if (moved.length) {
    const names = moved.map((c) => `#${c.pr}`).join(" "), many = moved.length > 1;
    // The CI's own red, read as if the cars had not moved (gate rows left out: they re-read the moved car).
    const asRode = new Map(cars);
    for (const c of moved) asRode.set(c.pr, { ...(cars.get(c.pr) || {}), state: "open", merged_at: null, head: { sha: c.head }, labels: [{ name: "land" }] });
    const red = trainDisposition({ ...args, cars: asRode, gate: "", gateWhy: "", stuck: null, pending: null, carRefusals: [] });
    if (red.close && red.outcome === "red") return { ...red, moved: moved.map((c) => c.pr), why: `${red.why} (car${many ? "s" : ""} ${names} moved since and ${many ? "are" : "is"} left off: a new head boards the next train)` };
    return { close: true, outcome: "stale", why: `car${many ? "s" : ""} ${names} moved, closed or lost land` };
  }
  const merged = manifest.cars.filter((c) => cars.get(c.pr)?.merged_at);
  if (merged.length) return { close: true, outcome: "stale", why: `car${merged.length > 1 ? "s" : ""} ${merged.map((c) => `#${c.pr}`).join(" ")} merged outside the train: the rest ride the next fold onto the tip`, outside: true };
  if (ciConclusion && !["success", "cancelled"].includes(ciConclusion)) return { close: true, outcome: "red", why: `CI ${ciConclusion} on the train head` };
  // FAIL-FAST (#8075 row 5): a failed job no quarantined spec explains, while the run is still in progress.
  if (!ciConclusion && early && ciRun && ciRun.status !== "completed") return { close: true, outcome: "red", why: `CI run ${ciRun.id} on the train head, still running, has a failed job: ${early.name} (${early.conclusion}; ${early.why})`, early: true };
  if (ciConclusion !== "success" && ciRun?.status === "completed") {
    if (ciRun.conclusion === "cancelled") {
      if (!cancellation?.jobs) {
        return { close: false, unreadable: true, why: `jobs for cancelled CI run ${ciRun.id} attempt ${ciRun.attempt ?? "unknown"} unreadable (${cancellation?.error || "no job evidence"}), waiting` };
      }
      const failed = cancellation.jobs.find((job) => RED_CONCLUSIONS.has(job?.conclusion));
      if (failed) return { close: true, outcome: "red", why: `cancelled CI run ${ciRun.id} attempt ${ciRun.attempt} has a failed job: ${failed.name} (${failed.conclusion})` };
      return { close: true, outcome: "stale", why: "the CI run on the train head was cancelled with no failed jobs" };
    }
    if (RED_CONCLUSIONS.has(ciRun.conclusion)) return { close: true, outcome: "red", why: `the CI run on the train head ended ${ciRun.conclusion} before its CI check completed` };
  }
  if (gate === "failure" && broadRetest(gateWhy)) return { close: true, outcome: "stale", why: "the gate refused only its retest row, as too broad to re-test (a base too old): no bisect, the cars ride the next fold onto the tip" };
  // ONE CAR'S OWN REFUSAL (#8353 row 6; #8313, #8234): only the car rows refused and the builder's own read names the
  // cars whose trusted rows fail. Those cars are the cause, not the fold: close stale, no bisect; planTrain's carVerdict
  // leaves them out until their rows pass. A car-row refusal no car repeats (the purity proof) stays red.
  if (gate === "failure" && carRowsOnly(gateWhy) && carRefusals.length) {
    return { close: true, outcome: "stale", carRefused: carRefusals, why: `only the car rows refused: ${carRefusals.map((c) => `#${c.pr} (${c.why})`).join(", ")}; no bisect, the rest ride the next fold onto the tip and ${carRefusals.length > 1 ? "those cars wait" : "that car waits"} until ${carRefusals.length > 1 ? "their" : "its"} own rows pass` };
  }
  // A CAR'S CI READ, SINCE PASSED (#15090; train #15087, 8 clean cars): the refusal was car `ci` rows alone (CAR_CI) and
  // no car repeats it. While the train's own CI runs, its end re-gates the head; a refusal older than that CI is re-gated
  // by the sweep (bounded); a newer one reads as current to it, so close stale. Never red: no bisect.
  if (gate === "failure" && carCiRefusal(gateWhy)) {
    if (ciConclusion !== "success") return { close: false, why: "the gate refused only a car's ci row: the train's CI end re-gates it" };
    if (pending) return stuckPending(pending);
    return { close: true, outcome: "stale", why: "the gate refused only a car's ci row, which no car repeats now: no bisect, the cars ride the next fold onto the tip" };
  }
  // OUTDATED GATE: `pending` is read for a failure only when the caller proved it outdated; wait for the next gate, bounded.
  if (gate === "failure" && ciConclusion === "success" && pending) return stuckPending(pending);
  if (gate === "failure") return { close: true, outcome: "red", why: "gate failure on the train head (gen, ratchets, retest or a car row)" };
  if (gate === "success" && stuck) return stuckGreen(stuck);
  // T3 (#9701): green CI, a gate pending or never posted, the retries spent: stuckPending's proof, else wait.
  if (ciConclusion === "success" && (gate === "pending" || gate === "") && pending) return stuckPending(pending);
  return { close: false };
}

/** The word merge-gate's summary line (rowLines) carries when its retest row refused for breadth alone (#6667). */
export const RETEST_BROAD = "retest-broad";
/** A `gate` description (merge-gate's summary line, as land.yml posts it) refusing ONLY the retest row, for breadth:
 *  `retest=FAIL` and RETEST_BROAD, and no other `<row>=FAIL` or `=WAIT`. Pure. */
export function broadRetest(desc) {
  const d = String(desc || "");
  if (!d.startsWith("= merge-gate refused — ")) return false;
  const words = d.split(/\s+/);
  const bad = words.filter((w) => /^[a-z]+=(?:FAIL|WAIT)$/.test(w));
  return words.includes(RETEST_BROAD) && bad.length === 1 && bad[0] === "retest=FAIL";
}

/** OUTDATED GATE (#15284). Train #15271's CI failed on a hung checkout, `gate` posted `ci=FAIL`, a re-run went green, and
 *  the build closed 7 green cars red before the next gate came. Is a `gate` failure outdated once CI on the head is a
 *  success? Yes when its only refused row is `ci`, or when no row is refused in it and it was posted before the CI
 *  finished. So is a car's `ci` refusal (carCiRefusal, #15090) posted before then. Any other `<row>=FAIL` is a refusal
 *  of its own: never outdated. Pure. */
export function outdatedGate({ why, gateAt, ciAt }) {
  const bad = String(why || "").split(/\s+/).filter((w) => /^[a-z]+=FAIL$/.test(w));
  if (carCiRefusal(why)) return gateAt < ciAt;
  if (bad.length) return String(why).startsWith("= merge-gate refused — ") && bad.every((w) => w === "ci=FAIL");
  return gateAt < ciAt; // NaN (an unread time) is false
}

/** The train gate's car rows (merge-gate: a train's config, raise and memory rows are its cars' own, trainRow). */
export const CAR_GATE_ROWS = Object.freeze(["config", "raise", "memory"]);
/** The word merge-gate's summary line (rowLines) carries when the car rows refused on cars' `ci` rows alone (#15090):
 *  the line names no car, so without it that refusal reads like a purity refusal, which must stay red. */
export const CAR_CI = "car-ci";
/** A `gate` description refusing the car rows for cars' `ci` rows alone: CAR_CI, and no `=FAIL` past CAR_GATE_ROWS. A
 *  `=WAIT` (the train's own CI still running) is no refusal. Pure. */
export function carCiRefusal(desc) {
  const words = String(desc || "").startsWith("= merge-gate refused — ") ? String(desc).split(/\s+/) : [];
  const bad = words.filter((w) => /^[a-z]+=FAIL$/.test(w)).map((w) => w.split("=")[0]);
  return words.includes(CAR_CI) && bad.includes("config") && bad.every((r) => CAR_GATE_ROWS.includes(r));
}
/** A `gate` description refusing ONLY car rows: `<row>=FAIL` on config (and raise and memory, which follow it) and no
 *  other `=FAIL` or `=WAIT`. Pure. */
export function carRowsOnly(desc) {
  const d = String(desc || "");
  if (!d.startsWith("= merge-gate refused — ")) return false;
  const bad = d.split(/\s+/).filter((w) => /^[a-z]+=(?:FAIL|WAIT)$/.test(w)).map((w) => w.split("=")[0]);
  return bad.includes("config") && bad.every((r) => CAR_GATE_ROWS.includes(r));
}

/** The cars of a train whose OWN trusted rows refuse now (carVerdict through `gateOf`, merge-gate evaluate trusted as a
 *  train car). A car that moved or merged is trainDisposition's; an unreadable verdict (a gate error) names no car. */
export function carRefusalsOf({ manifest, cars, gateOf }) {
  const out = [];
  for (const c of manifest?.cars || []) {
    const p = cars.get(c.pr);
    if (!p || p.merged_at || String(p.head?.sha || "").toLowerCase() !== c.head) continue;
    const v = gateOf(c.pr, c.head);
    if (!v || v.error) continue;
    const cv = carVerdict(v, c.head);
    if (!cv.ok) out.push({ pr: c.pr, why: cv.why });
  }
  return out;
}

/** Minutes a train's `gate` success may stay unarmed before the builder closes it (about two train cycles). */
export const STUCK_GREEN_MIN = 15;
/** land.yml's TRAIN_IDLE_MIN (#7047, #6913 phase 2): a passing non-train PR arms alone only once no train has been
 *  open for this long while it was green and told to wait (its first `gate` "no train open" status on its head);
 *  until then it boards the next train (a test pins the two equal). */
export const TRAIN_IDLE_MIN = 60;
/** land.yml's RETRY_MAX: immediate re-gates per head (a test pins the two equal). */
export const RETRY_MAX = 3;
const RETRY_TITLE = /^Land retry pr=(\d+) head=([0-9a-f]{40}|-) attempt=(\d{1,3})$/;

/** The highest `attempt` land.yml's `retry` dispatched for this PR at this head, from a land.yml workflow_dispatch
 *  runs page (display_title `Land retry pr=<n> head=<sha> attempt=<a>`). 0 when none; null when unreadable. Pure. */
export function retryAttempts(json, pr, head) {
  if (!Array.isArray(json?.workflow_runs)) return null;
  let max = 0;
  for (const r of json.workflow_runs) {
    const m = RETRY_TITLE.exec(String(r?.display_title || ""));
    if (m && Number(m[1]) === pr && (m[2] === head || m[2] === "-")) max = Math.max(max, Number(m[3]));
  }
  return max;
}

/** T1 (train #6382, 2026-11-24): a `gate` success that never armed. Its arm job failed on a GitHub 503 at 22:55Z, the
 *  retry budget was spent, and the open train held every later train until a person closed it at 00:27Z. Close it
 *  `stale` (no bisect: the cars stay eligible) when the success is unarmed past STUCK_GREEN_MIN, or when the tip moved
 *  after it and the head has spent RETRY_MAX re-gates (nothing re-gates it again). An armed train is GitHub's to merge.
 *  `stuck`: { armed, gateAt, now, tipAt, attempts } (times in ms; tipAt and attempts null when not read). Pure. */
export function stuckGreen({ armed, gateAt, now, tipAt = null, attempts = null }) {
  if (armed || !Number.isFinite(gateAt) || !Number.isFinite(now)) return { close: false };
  const at = new Date(gateAt).toISOString();
  const min = Math.floor((now - gateAt) / 60_000);
  if (now - gateAt > STUCK_GREEN_MIN * 60_000) return { close: true, outcome: "stale", why: `gate success at ${at} is still unarmed after ${min} min` };
  if (Number.isFinite(tipAt) && tipAt > gateAt && attempts >= RETRY_MAX) return { close: true, outcome: "stale", why: `gate success at ${at} measured an older deploy tip and its head spent the retry budget (${attempts} of ${RETRY_MAX})` };
  return { close: false };
}

/** A pending, outdated or missing gate's age is measured from the later of its post and the green CI: past
 *  STUCK_GREEN_MIN (land.yml sweep's 900 s) it is aged. An unreadable time is never aged. Pure. */
function pendingAged({ gate, gateAt, now }, ciAt) {
  const since = gate ? Math.max(gateAt, ciAt) : ciAt;
  return Number.isFinite(since) && Number.isFinite(now) && now - since > STUCK_GREEN_MIN * 60_000;
}

/** The head's CI window as land.yml's sweep reads it from a ci.yml runs page for that head_sha: any run not completed
 *  → `running`; else the newest run (by created_at) must be a success, and `done` is its updated_at (ms). Pure. */
export function ciWindow(json) {
  const runs = json?.workflow_runs;
  if (!Array.isArray(runs) || !runs.length) return { error: "no CI run read on the head" };
  if (runs.some((r) => r?.status !== "completed")) return { running: true };
  const last = [...runs].sort((a, b) => String(a?.created_at || "").localeCompare(String(b?.created_at || ""))).at(-1);
  if (last?.conclusion !== "success") return { red: String(last?.conclusion || "none") };
  const done = Date.parse(last.updated_at || "");
  return Number.isFinite(done) ? { done } : { error: "the green CI run has no finish time" };
}

/** The retry spend on this head since its CI finished, counted exactly as land.yml's `sweep` counts it before it says
 *  "the merge-train build closes it stale" (one source of truth, #9701): over land.yml's workflow_dispatch runs page
 *  (newest first), every run created at or after `ciDone` except `Land stale sweep` whose title is this PR's
 *  `Land retry pr=<n> head=<head|-> attempt=<a>` or unknown (it might target any PR); `spent` is the larger of that
 *  count and the highest attempt. `active`: such runs (any age) not completed yet, a re-gate that may still post a
 *  gate. `error` when the page is invalid (no array or total_count, a run without created_at) or partial without
 *  reaching back past `ciDone` (incomplete evidence: the spend is unproven). Pure. */
export function retrySpend(json, { pr, head, ciDone }) {
  const runs = json?.workflow_runs;
  if (!Array.isArray(runs) || typeof json.total_count !== "number" || json.total_count < runs.length) return { error: "invalid dispatch history" };
  const rows = runs.map((r) => ({ at: Date.parse(r?.created_at || ""), title: String(r?.display_title || ""), status: String(r?.status || "") }));
  if (rows.some((r) => !Number.isFinite(r.at))) return { error: "a dispatch run without its creation time" };
  if (!Number.isFinite(ciDone)) return { error: "no CI finish time" };
  if (json.total_count > rows.length && !(rows.length && Math.min(...rows.map((r) => r.at)) < ciDone)) return { error: "the dispatch history page does not reach back to the CI finish" };
  let n = 0, top = 0;
  const active = [];
  for (const r of rows) {
    if (r.title === "Land stale sweep") continue;
    const m = RETRY_TITLE.exec(r.title);
    if (m && !(Number(m[1]) === pr && (m[2] === head || m[2] === "-"))) continue;
    if (r.status !== "completed") active.push(`${r.title || "an untitled dispatch"} (${r.status || "no status"})`);
    if (r.at < ciDone) continue;
    n++;
    if (m) top = Math.max(top, Number(m[3]));
  }
  return { spent: Math.max(n, top), active };
}

/** T3 (#9701): an UNARMED train whose exact-head CI is green but whose `gate` stayed pending or was never posted: every
 *  Land handoff failed before it published (quota, errors) and the sweep spent its RETRY_MAX re-gates, then left it
 *  to this build ("closes it stale"), which aged only a success, so the train stayed open and held every later train.
 *  Close it `stale` (no bisect: healthy cars stay eligible and ride the next fold) only on proof: aged past
 *  STUCK_GREEN_MIN, no CI running, the newest CI run green, the retry spend complete and at RETRY_MAX, no re-gate
 *  queued or running. An unread or incomplete read waits (`unreadable`); an armed train is GitHub's to merge.
 *  `s`: pendingInputs. Pure. */
export function stuckPending({ armed, gate, gateAt, now, ci = null, retries = null }) {
  if (armed || !ci) return { close: false };
  if (ci.error) return { close: false, unreadable: true, why: `CI runs on the train head unreadable (${ci.error}), waiting` };
  if (ci.running) return { close: false, why: "a CI run on the train head is still running" };
  if (ci.red) return { close: false, why: `the newest CI run on the train head is ${ci.red}` };
  if (!retries || !pendingAged({ gate, gateAt, now }, ci.done)) return { close: false };
  if (retries.error) return { close: false, unreadable: true, why: `retry history unproven (${retries.error}), waiting` };
  if (retries.active.length) return { close: false, why: `a re-gate of the train head is still live: ${retries.active.slice(0, 3).join(", ")}` };
  // An outdated failure posted AFTER the green CI reads as current to land.yml's sweep: nothing re-gates it, so age alone closes it.
  if (retries.spent < RETRY_MAX && !(gate === "failure" && gateAt >= ci.done)) return { close: false, why: `${retries.spent} of ${RETRY_MAX} re-gates spent: the sweep re-gates it` };
  const state = gate ? `gate ${gate === "pending" ? "pending" : "failure outdated"} since ${new Date(gateAt).toISOString()}` : "no gate posted";
  return { close: true, outcome: "stale", why: `${state}, ${Math.floor((now - Math.max(gate ? gateAt : -Infinity, ci.done)) / 60_000)} min after green CI at ${new Date(ci.done).toISOString()}, unarmed, and ${retries.spent < RETRY_MAX ? "the sweep reads it as current" : `its head spent the retry budget (${retries.spent} of ${RETRY_MAX})`} with no re-gate live: no bisect, the cars ride the next fold onto the tip` };
}

/** A red close on a red tip is not the cars' red (trains #5822–#5827, 2026-11-19: four reds while the tip itself failed
 *  the eagerBytes ratchet halved the cap to 1 and ~10 green cars never rode). `tip` is merge-gate's base-row view of
 *  the train's base (tipView: the newest completed pages.yml run, else the tip gate on that sha). Only a `code-red`
 *  base turns a red into `stale`; green, platform, none and unverified keep the bisect exactly as before. Pure. */
export function redOnRedTip(d, tip, cause = null) {
  if (d?.close && d.outcome === "red" && cause?.cause) return { ...d, outcome: "stale", cause: cause.cause, sig: cause.sig, ...(cause.cause === "base" ? { tipRed: true } : {}), why: `${d.why}: ${cause.why}: not the cars' red, no bisect` };
  if (!d?.close || d.outcome !== "red" || tip?.state !== "code-red") return d;
  return { ...d, outcome: "stale", tipRed: true, why: `${d.why}, while the deploy tip was red (${String(tip.evidence || "code-red").slice(0, 300)}): not the cars' red, no bisect` };
}

/* NOT THE CARS' RED (train-shrink fix, Bryce 2026-12-01 ~21:20Z). Trains shrank 7→3→1 (#8011, #8064, #8080) on reds
 * no car caused: a unit test that fails on the deploy tip too, and a stale-baseline row ("baseline 4, now 2": a count
 * fell, the fix is to lower it). The builder reads the red run's failed jobs (tooling-fast `FAIL` blocks) and, when
 * every failure is one of those, closes the train `stale` with a `cause` (redOnRedTip), so trainHistory halves nothing.
 * So does a red whose every failed job failed in a set-up step (infraOnly: checkout, set up job, cache; no test ran).
 * A spec failure, a job with no tooling block, or a failure it cannot read keeps the red. The same stale-baseline
 * signature twice in a row counts as the cars' red (a car that keeps tripping its own row is bisected as before). */
export const RED_CAUSES = new Set(["tip", "stale-baseline", "infra", "quarantine", "base"]);
/** Causes whose `sig` is spec files (cleanFailed), not unit-test files (cleanSig). */
const SPEC_SIG = new Set(["quarantine", "base"]);
/** A failed step no car's code runs in (#8084, 2026-12-01 22:09Z: a network drop in actions/checkout, no test ran). */
export const INFRA_STEP = /^set up job$|\bcheckout\b|setup-node|\bapt\b|apt-cached-install|\bcache\b|^download\b|^initialize containers$/i;
/** Every failed job of a red run failed in an INFRA_STEP (`jobs`: the run's jobs with their `steps`). Pure. */
/* EARLY-EXIT LEGS ARE NO CAUSE (train #10776, 2026-12-11). A browser leg whose failed step is leg-early-exit's
 * "Is this run already red?" ran no spec: it stopped BECAUSE another job failed. #10776 had 1 real failure (a unit
 * test) and 26 such legs, so redCauseOf's "more than 6 failed jobs" bail fired before it read the unit log, the red
 * mark carried no `units`, and TARGETED SUSPECT halved 20 cars instead of naming #10751 alone. */
export const EARLY_EXIT_STEP = /^Is this run already red\?/;
/** The failed jobs that ran their own work: a leg that only stopped early (EARLY_EXIT_STEP) is left out, unless every
 *  failed job is one (then they are all kept: something must explain the red). Pure. */
export function causeJobs(jobs) {
  const bad = (jobs || []).filter((j) => ["failure", "timed_out"].includes(j?.conclusion));
  const own = bad.filter((j) => { const st = failedStep(j); return !(st && EARLY_EXIT_STEP.test(String(st.name || "").trim())); });
  return own.length ? own : bad;
}
/** The step that failed a job: its first red step, but never a checkout whose `Retry the checkout` step (ci.yml CHECKOUT
 *  LIMITS #15298) then succeeded: that job went on to run its tests. Pure. */
function failedStep(j) {
  const steps = j.steps || [], retried = steps.some((x) => /^Retry the checkout\b/.test(String(x?.name || "")) && x.conclusion === "success");
  return steps.find((x) => ["failure", "timed_out"].includes(x?.conclusion) && !(retried && /\bcheckout\b/i.test(String(x.name || ""))));
}
export function infraOnly(jobs) {
  const bad = (jobs || []).filter((j) => ["failure", "timed_out"].includes(j?.conclusion));
  return bad.length > 0 && bad.every((j) => { const st = failedStep(j); return Boolean(st) && INFRA_STEP.test(String(st.name || "").trim()); });
}

/* FAIL-FAST AND QUARANTINE (#8075 rows 4–5, merge-train-throughput 2026-12-03). A train whose run already has a failed
 * job waited for the slowest browser leg before the build closed it; now the build closes it red as soon as a failed
 * job is not one a quarantined spec could explain (failFastJob). And a red whose failed specs are all quarantined
 * (tests/data/flaky-quarantine.json, rows not past `expires`) with no unit failure is no car's red (quarantineCause). */

/** The spec paths of the active quarantine rows (`expires` ≥ `today`, inclusive UTC) in the flaky-quarantine JSON
 *  `json`. Every unreadable or invalid row is left out (fail closed: nothing it names is excused). Pure. */
export function activeQuarantine(json, today) {
  const rows = Array.isArray(json?.quarantine) ? json.quarantine : [];
  return new Set(rows.filter((r) => SPEC_FILE.test(String(r?.spec || "")) && /^\d{4}-\d\d-\d\d$/.test(String(r?.expires || "")) && String(r.expires) >= today).map((r) => r.spec));
}
/** The deploy checkout's quarantine (the build runs deploy-branch code, never a car's) → Set; empty when unreadable. */
export function readQuarantine({ cwd = ROOT, now = Date.now() } = {}) {
  try { return activeQuarantine(JSON.parse(fs.readFileSync(path.join(cwd, "tests/data/flaky-quarantine.json"), "utf8")), new Date(now).toISOString().slice(0, 10)); } catch { return new Set(); }
}
/** Does a job's log name a quarantined spec (its tests/specs path or its file name)? Pure. */
const mentionsQuarantined = (text, quarantine) => [...quarantine].some((s) => String(text || "").includes(s.slice("tests/".length)) || String(text || "").includes(path.basename(s)));

/** FAIL-FAST: the first failed job of a run still in progress that no quarantined spec can explain — a set-up step
 *  failure (infraOnly), a unit failure in its tooling-fast block, or a log that names no quarantined spec. A job whose
 *  log is unreadable or names a quarantined spec waits for the run to end (its retries decide). `jobs`: the run's
 *  latest-attempt jobs; `jobLog(id)` → text. → { name, conclusion, why } | null. */
export function failFastJob({ jobs, jobLog, quarantine }) {
  for (const j of jobs || []) {
    if (!RED_CONCLUSIONS.has(j?.conclusion) || j.conclusion === "cancelled") continue;
    if (infraOnly([j])) return { name: j.name, conclusion: j.conclusion, why: "a set-up step failed" };
    const text = jobLog(j.id);
    if (!text) continue;
    if (toolingFails(text).size) return { name: j.name, conclusion: j.conclusion, why: "a unit test failed" };
    if (!mentionsQuarantined(text, quarantine)) return { name: j.name, conclusion: j.conclusion, why: "its log names no quarantined spec" };
  }
  return null;
}

/* FAIL-FAST WAITS FOR ITS JUNIT (#13839 item 4). A spec leg's failed specs are read from its junit artifact
 * (junitFailedOfRun); a fail-fast close read before the artifact is listed saw no failed spec, so the red dispatched no
 * SUSPECT PROBE and halved blindly. A failed job whose junit upload step ran waits for a `spec-timings-junit-*`
 * artifact made since it started, at most JUNIT_WAIT_MS after it completed; then it closes anyway. Its log already
 * waits: failFastJob skips a job whose log is unread. */
export const JUNIT_WAIT_MS = 5 * 60_000;
const JUNIT_STEP = /^Spec timings \(junit/;
/** Is fail-fast's job still owed its junit artifact? `job` the run's job, `artifacts` the run's artifacts (null:
 *  unread). → why it waits, or null (close now). Pure. */
export function junitPending({ job, artifacts, now = Date.now(), waitMs = JUNIT_WAIT_MS }) {
  const step = (job?.steps || []).find((s) => JUNIT_STEP.test(String(s?.name || "")));
  if (step?.conclusion !== "success") return null;   // no junit step, or it was skipped or failed: nothing is coming
  const done = Date.parse(job.completed_at), from = Date.parse(job.started_at);
  if (!Number.isFinite(done) || !Number.isFinite(from) || now - done > waitMs) return null;
  if ((artifacts || []).some((a) => /^spec-timings-junit-/.test(String(a?.name || "")) && !a.expired && Date.parse(a.created_at) >= from)) return null;
  return `${job.name}: its junit artifact is ${artifacts ? "not listed" : "unread"} yet (${Math.round((now - done) / 1000)} s after it failed; the close waits up to ${Math.round(waitMs / 60_000)} min)`;
}

/** QUARANTINE-AWARE CAUSE: every failed spec of the red run (`specs`, its junit) is quarantined, and no failed job
 *  (`logs`: each one's log text) has a unit failure or names no quarantined spec. The same signature twice in a row
 *  is the cars' red after all (as classifyRed's stale-baseline). → { cause: "quarantine", sig, why } | null. Pure. */
export function quarantineCause({ specs = [], logs = [], quarantine, prev = null }) {
  const sig = cleanFailed(specs);
  if (!sig.length || sig.length !== specs.length || !sig.every((s) => quarantine.has(s))) return null;
  if (!logs.length || logs.some((t) => !t || toolingFails(t).size || !mentionsQuarantined(t, quarantine))) return null;
  if (prev?.cause === "quarantine" && JSON.stringify(prev.sig || []) === JSON.stringify(sig)) return null;
  return { cause: "quarantine", sig, why: `every failed spec is quarantined in tests/data/flaky-quarantine.json (${sig.join(", ")})` };
}

const SIG_MAX = 20;
/** A failure signature from untrusted text: unit-test paths only, unique, sorted, capped. Pure. */
export const cleanSig = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((f) => /^tests\/unit\/[\w./-]+\.test\.mjs$/.test(f) && !f.includes("..")))].sort().slice(0, SIG_MAX);
const LOG_STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
const TOOLING_TAG = /^\[tooling-fast\] /;
/** A unit test file in a TAP `location:` value or a load failure's test name (`node --test` names a file that threw
 *  before any test with its path). Pure. */
const TAP_FILE = /(?:^|[\s'"/])(tests\/unit\/[\w./-]+\.test\.mjs)(?::\d+:\d+)?['"]?$/;
/** The failing unit files in a job log → Map(file → { names: top-level `not ok` names, lines: detail lines }), from both
 *  formats a unit red prints (#13839: Pure-node reds recorded no failing file, so their trains halved blindly):
 *  tooling-fast's `FAIL  n/m <file>` blocks (`  | ` detail lines), and the TAP of a bare `node --test` / run-group
 *  (the Pure-node unit suites): a top-level `not ok N - <name>` (column 0; a nested one is indented, a `# TODO` or
 *  `# SKIP` one is no failure) whose YAML block's `location:` names the file, its `error:` the detail. Pure. */
export function toolingFails(text) {
  const out = new Map();
  let cur = null, tap = null;
  const take = () => {
    if (!tap?.file) { tap = null; return; }
    const row = out.get(tap.file) || (out.set(tap.file, { names: [], lines: [] }), out.get(tap.file));
    if (!row.names.includes(tap.name)) { row.names.push(tap.name); row.lines.push(...tap.lines); }
    tap = null;
  };
  for (const raw of String(text || "").split("\n")) {
    // tooling-fast prefixes its shard lines `[tooling-fast] ` (row G, #9340): FAIL and `  | ` detail alike.
    const L = raw.replace(/\r$/, "").replace(LOG_STAMP, "").replace(TOOLING_TAG, "");
    if (tap && L.startsWith("  ")) {
      const loc = /^ {2}location: (.+)$/.exec(L), err = /^ {2}error: (.*)$/.exec(L);
      if (loc) { const m = TAP_FILE.exec(loc[1].trim()); if (m && !m[1].includes("..")) tap.file = m[1]; }
      else if (err) tap.block = err[1].trim() === "|-" || err[1].trim() === "|" ? "err" : (tap.lines.push(err[1].trim().replace(/^'(.*)'$/, "$1")), "");
      else if (tap.block === "err" && L.startsWith("    ") && tap.lines.length < 8) tap.lines.push(L.trim());
      else if (!L.startsWith("    ")) tap.block = "";
      continue;
    }
    if (tap) take();
    const f = /^FAIL {2}\d+\/\d+ (\S+)/.exec(L);
    if (f) { cur = { names: [], lines: [] }; out.set(f[1], cur); continue; }
    const t = /^not ok \d+ - (.+)$/.exec(L);
    if (t && !/#\s*(?:TODO|SKIP)\b/i.test(t[1])) {
      cur = null;
      const name = t[1].trim(), own = TAP_FILE.exec(name);
      tap = { name, file: own && !own[1].includes("..") ? own[1] : "", lines: [], block: "" };
      continue;
    }
    if (!cur || !L.startsWith("  | ")) { cur = null; continue; }
    const d = L.slice(4), n = /^not ok \d+ - (.+)$/.exec(d);
    if (n) cur.names.push(n[1].trim()); else cur.lines.push(d);
  }
  if (tap) take();
  return out;
}
/** A detail line → "stale" (a count below its baseline: lower it), "growth" (over it) or "". Pure. */
export function baselineRow(line) {
  const m = /\bbaseline (\d+), now (\d+)/.exec(line);
  if (m) return Number(m[2]) < Number(m[1]) ? "stale" : Number(m[2]) > Number(m[1]) ? "growth" : "";
  return /\bstale baseline\b|\blower (?:it|the (?:ceiling|baseline|cap))\b/i.test(line) ? "stale" : "";
}
/* PROMISOR TIMEOUT (#13838 part B). CI checks out with `filter: blob:none`, so a test that reads an old blob fetches
 * it lazily; train #13823 (run 50427323337) went red on ratchets.test.mjs with "Connection timed out after 300014
 * milliseconds … could not fetch <sha> from promisor remote" and nothing else, and #13761's lone car was excluded 24 h
 * for the same network drop. A failed file whose detail lines carry at least one such fetch failure per failed test
 * (and no growth row) is no car's red: `infra`, closed stale, no bisect, no exclusion. */
const FETCH_FAIL = [/\bfrom promisor remote\b/i, /\bConnection timed out after \d+ milliseconds\b/i];
/** A tooling block failed only on a lazy git fetch: its fetch-failure lines cover every `not ok` name. Pure. */
export const fetchFailOnly = (r) => !r.lines.some((l) => baselineRow(l) === "growth")
  && Math.max(...FETCH_FAIL.map((re) => r.lines.filter((l) => re.test(l)).length)) >= Math.max(1, r.names.length);
/** → { cause, sig, why } when no car caused the red, else null. `fails`: toolingFails of every failed job (null: a
 *  failed job had none, unknown); `specs`: the run's failed spec files; `prev`: the newest closed train before it;
 *  `tipNames(files)`: the failing test names of `files` on the train's base (null: unread). Pure but for tipNames. */
export function classifyRed({ fails, specs = [], prev = null, tipNames = () => null }) {
  if (!fails?.size || specs.length) return null;
  const sig = cleanSig([...fails.keys()]);
  if (sig.length !== fails.size) return null;
  const rows = [...fails.values()];
  if (rows.every(fetchFailOnly)) return { cause: "infra", sig, why: `every failure is a git promisor fetch timeout (${sig.join(", ")}): no car's code failed` };
  const stale = rows.every((r) => { const k = r.lines.map(baselineRow); return !k.includes("growth") && k.filter((x) => x === "stale").length >= Math.max(1, r.names.length); });
  const repeat = prev?.cause === "stale-baseline" && JSON.stringify(prev.sig || []) === JSON.stringify(sig);
  if (stale && !repeat) return { cause: "stale-baseline", sig, why: `every failure is a stale baseline row to lower (${sig.join(", ")})` };
  if (rows.some((r) => !r.names.length)) return null;
  const tip = tipNames(sig);
  if (!Array.isArray(tip)) return null;
  const on = new Set(tip);
  if (!rows.every((r) => r.names.every((n) => on.has(n)))) return null;
  return { cause: "tip", sig, why: `every failing test also fails on the train's base (${sig.join(", ")})` };
}

/* BASE RUN (#7906 m1, #7517 §3 row 5, Bryce D3 A). Train #8484 closed red on menu-survey.spec.js #30 (a 5 s
 * waitForFunction timeout) and nothing proved which car caused it, so the bisect halved cars that may all have been
 * innocent. classifyRed re-runs a red's UNIT tests on the train's base; a failed SPEC needs a browser, which the build
 * job has not. So a red close whose failed specs no other cause explains first dispatches one base-run.yml run on the deploy
 * branch that runs exactly those specs at the train's base sha (inputs `specs`, `base_sha`, `base_run`, validated by
 * `--base-run-check` before checkout; its run-name is baseRunTitle), records the request on the train PR (BASE_RUN_MARK), and keeps the train open, so no other train
 * opens meanwhile. A later build reads that run: every failed spec red there too → the cause is the base (`stale`,
 * no bisect, a `tip-red:` bulletin on the Board); green there → the red stands and the bisect runs as before. A run
 * that cannot be dispatched or read, a cancel, a partial red or BASE_RUN_MAX_MIN without a verdict keep the red. */
export const BASE_RUN_MARK = /<!-- merge-train-base-run (\{[^\n]*\}) -->/;
/** How long a train waits for its base run before the red stands (minutes): a busy queue must not stall the line. */
export const BASE_RUN_MAX_MIN = 45;
/** The Board issue a base red posts its `tip-red:` bulletin on (tip-alarm.mjs's BOARD_ISSUE). */
export const BOARD_ISSUE = 1780;
/** The run-name ci.yml gives a base run, by which the build finds it again. Pure. */
export const baseRunTitle = (base, pr) => `base-run ${String(base)} train #${Number(pr)}`;
/** The workflow a base run dispatches (its own file: ci.yml's dispatch starts every job). */
export const BASE_RUN_WORKFLOW = "base-run.yml";
/** base-run.yml's inputs, text from whoever dispatched → { ok, specs, why }. Pure; git checks are the CLI's. */
export function baseRunInputs({ specs, base_sha, base_run, car_pr = "", car_sha = "" }) {
  const list = String(specs || "").split(" ").filter(Boolean);
  if (!list.length || list.length > FAILED_MAX) return { ok: false, why: `specs: 1 to ${FAILED_MAX} paths, got ${list.length}` };
  const bad = list.filter((s) => !SPEC_FILE.test(s) || s.includes("..") || !/^[\w./-]+$/.test(s));
  if (bad.length || new Set(list).size !== list.length) return { ok: false, why: `specs: not a unique tests/specs/*.spec.js list (${bad.slice(0, 3).join(" ") || "a duplicate"})` };
  if (!/^[0-9a-f]{40}$/.test(String(base_sha || ""))) return { ok: false, why: "base_sha: not a 40-hex commit sha" };
  if (!/^train #[1-9]\d{0,6}$/.test(String(base_run || ""))) return { ok: false, why: "base_run: not `train #<n>`" };
  // SUSPECT PROBE: a car folded alone onto the base; both inputs or neither.
  if (!car_pr && !car_sha) return { ok: true, specs: list };
  if (!/^[1-9]\d{0,6}$/.test(String(car_pr)) || !/^[0-9a-f]{40}$/.test(String(car_sha))) return { ok: false, why: "car_pr/car_sha: a PR number and its 40-hex head, both or neither" };
  return { ok: true, specs: list, car: { pr: Number(car_pr), head: String(car_sha) } };
}
/** The newest base-run request among a train PR's comment bodies → { base, specs, at } or null. Pure. */
export function baseRunRequest(bodies, base) {
  for (const b of [...(bodies || [])].reverse()) {
    const m = BASE_RUN_MARK.exec(String(b || ""));
    if (!m) continue;
    try {
      const j = JSON.parse(m[1]);
      if (j?.base === base && Number.isFinite(Date.parse(j.at))) { const probes = cleanProbeCars(j.probes); return { base, specs: cleanFailed(j.specs), at: String(j.at), ...(probes.length ? { probes } : {}) }; }
    } catch { /* a malformed mark is no request */ }
  }
  return null;
}
/** ONE FILE IS NOT ONE RED (#15838): train #15787 failed three time-trial.spec.js tests its base passed, and the base
 *  failed a fourth, so the file read "red on both" and the car at fault was never blamed. → the `specs` the base
 *  carries: red there (`failedOnBase`), minus each file with a test the train failed (`tests`) and the base run PASSED
 *  (`onBase`, junitTestsOfRun's { failed, passed }). A test the base skipped (a serial file stops at its first
 *  failure), or passed at one window size and failed at another, is no pass. Unread ids keep the file-level rule. Pure. */
export function baseRedSpecs({ specs, failedOnBase, tests = null, onBase = null }) {
  const red = new Set(cleanFailed(failedOnBase || [])), lost = new Set(cleanTests(onBase?.failed)), ok = new Set(cleanTests(onBase?.passed).filter((t) => !lost.has(t)));
  const mine = cleanFailedTests(tests);
  return cleanFailed(specs || []).filter((spec) => red.has(spec) && !mine.some((t) => t.startsWith(`${spec} › `) && ok.has(t)));
}
/** What the build does about a red train's failed `specs` on its base. `request` the recorded request (baseRunRequest)
 *  or null; `run` the dispatched ci.yml run or null; `failedOnBase` the run's failed spec files (null: unread);
 *  `tests` the train's failed test ids, `onBase` the base run's { failed, passed } (baseRedSpecs).
 *  → { act: "dispatch" } | { act: "wait", why } | { act: "decide", cause: {cause, sig, why} | null, why }. Pure. */
export function baseRunVerdict({ specs, request = null, run = null, failedOnBase = null, tests = null, onBase = null, now = Date.now(), maxMin = BASE_RUN_MAX_MIN }) {
  const sig = cleanFailed(specs);
  const keep = (why) => ({ act: "decide", cause: null, why });
  if (!sig.length || sig.length !== (specs || []).length) return keep("no failed spec the base run can name");
  if (!request) return { act: "dispatch" };
  if (JSON.stringify(request.specs) !== JSON.stringify(sig)) return keep(`the base run asked for ${request.specs.join(" ") || "nothing"}, not this red's specs`);
  const min = Math.round((now - Date.parse(request.at)) / 60_000);
  const late = now - Date.parse(request.at) > maxMin * 60_000;
  if (!run || run.status !== "completed") return late ? keep(`no base-run verdict ${min} min after the request (cap ${maxMin} min)`) : { act: "wait", why: `its base run ${run?.id ? `${run.id} is ${run.status || "queued"}` : "is not listed yet"} (${min} of ${maxMin} min)` };
  if (run.conclusion === "success") return keep(`the failed specs pass on the base (run ${run.id}): a car's red`);
  if (!RED_CONCLUSIONS.has(run.conclusion) || run.conclusion === "cancelled") return keep(`base run ${run.id} concluded ${run.conclusion || "?"}: not a verdict`);
  if (!Array.isArray(failedOnBase)) return keep(`base run ${run.id} is red but its failed specs are unread`);
  const on = new Set(cleanFailed(failedOnBase));
  const miss = sig.filter((s) => !on.has(s));
  if (miss.length) return keep(`base run ${run.id} is red, but ${miss.join(" ")} passed there: a car's red`);
  const held = baseRedSpecs({ specs: sig, failedOnBase, tests, onBase }), off = sig.filter((s) => !held.includes(s));
  if (off.length) return keep(`base run ${run.id} is red on ${off.join(" ")} too, but passed a test there the train failed: a car's red`);
  return { act: "decide", cause: { cause: "base", sig, run: run.id, why: `every failed spec also fails on the train's base in run ${run.id} (${sig.join(", ")})` }, why: "base red" };
}
/* NO TRAIN BOARDS ONTO A RED BASE (#12055 fix 2). Train #12026 folded 8 cars onto 50bf00ad while the deploy tip
 * already carried a red on menu-baseline.spec.js; it ran ~35 min, its base run (49378801557) proved the red was the
 * tip's, and it closed stale with nothing merged. A confirmed base red is a closed train's result mark with
 * `cause: "base"` (baseRunVerdict: every failed spec also failed on the train's own base). While the deploy tip is
 * still that very base, planTrain boards only `deploy:red` fixers (a lone fixer rides a 1-car train); every other car
 * is named waiting. A moved tip (the fix merged, or anything else) lifts it: the next train boards at full size and
 * its own base run re-proves a red that is still there. The bisect cap and the suspect probes are untouched.
 * SAME TREE (#16031 M1): a train stacked on train N has N's HEAD as its base, and N's merge is another commit with the
 * same tree. #15892 (base 988555e9, #15884's head) proved a base red; the tip was then #15884's merge eec43175, same
 * tree 84b2a4c2, and the id compare let 8 cars leave on #15925 to the same red (54 min). So the hold matches the tree,
 * and also reads the head a fold is stacked on: no car joins a base already proved red. */
/** The newest base red recorded on `tip` (the same commit, or `sameTree(base, tip)`: the same content) by a train closed
 *  within `hours` (pastTrains rows) → { train, specs } or null. Pure. */
export function tipBaseRed(past, tip, { now = Date.now(), hours = HISTORY_H, sameTree = (_a, _b) => false } = {}) {
  const sha = String(tip || "").toLowerCase();
  if (!SHA.test(sha)) return null;
  const hit = (past || []).filter((t) => t?.cause === "base" && now - Date.parse(t.closed) <= hours * 3600_000 && (t.base === sha || (SHA.test(String(t.base || "")) && sameTree(t.base, sha))))
    .sort((a, b) => Date.parse(b.closed) - Date.parse(a.closed))[0];
  return hit ? { train: hit.number, specs: hit.sig || [] } : null;
}
/** The reason prefix of a car held by a base red: not WAITING, so the wait counts toward no starvation bound. */
export const TIP_RED = "tip red";
/** The reason a non-fixer car waits while the tip (or `what`, the train head a fold stacks on) carries a base red. Pure. */
export const baseRedWait = (red, tip, what = "the deploy tip") => `${TIP_RED}: ${what} ${String(tip).slice(0, 8)} is red on its own base (${(red.specs || []).join(", ") || "a failed spec"}; train #${red.train}'s base run): only a \`${FIXER_LABEL}\` fixer boards until the tip's content changes`;

/** The `tip-red:` bulletin a base red posts on the Board (tip-alarm.mjs BULLETIN_RE reads its first line). Filed under
 *  ci.yml, a workflow tip-alarm watches, so the next green nightly CI run on the tip posts its `tip-green:`. Pure. */
export function baseRedBulletin({ cause, base, train }) {
  return [`tip-red: ci.yml run ${cause.run} on ${String(base).slice(0, 8)} — merge-train base run (${BASE_RUN_WORKFLOW}) for train #${train}: ${cause.sig.map((s) => `\`${s}\``).join(", ")} fail${cause.sig.length > 1 ? "" : "s"} on the deploy branch's own base, so the train closed stale (no bisect).`,
    `The tip carries this red: the first claimant fixes it in a PR (skill steward §Red 3). Run https://github.com/${REPO}/actions/runs/${cause.run}.`,
    "---\n_Generated by [Claude Code](https://claude.ai/code)_"].join("\n\n");
}

/** The base-run step for one red train, with its reads and writes: the recorded request, the dispatched run, its
 *  failed specs; a dispatch and its mark when none is recorded. Never throws; any failed read or write keeps the red
 *  (act "decide", cause null). Before a base red stands, the two runs' test ids are read (`trainTests()`,
 *  `baseTests(run.id)`; unread: the file-level verdict). */
export function baseRunStep({ request, train, base, specs, now, runFailed, log, cars = [], baseTests = () => null, trainTests = () => null }) {
  let req = null;
  // SUSPECT PROBES: a decided red hands the build its probes, so the red close records them for planTrain.
  const withProbe = (v) => (v.act === "decide" && !v.cause && req?.probes?.length ? { ...v, probe: { base, specs: req.specs, at: req.at, cars: req.probes } } : v);
  try {
    const sig = cleanFailed(specs);
    if (!sig.length) return baseRunVerdict({ specs, now });
    const cm = request(`issues/${train}/comments?per_page=100`);
    if (cm.error) return { act: "decide", cause: null, why: `train comments unread (${cm.error})` };
    req = baseRunRequest((Array.isArray(cm.json) ? cm.json : []).map((c) => c?.body), base);
    let run = null, failedOnBase = null;
    if (req) {
      const wr = request(`actions/workflows/${BASE_RUN_WORKFLOW}/runs?event=workflow_dispatch&branch=${encodeURIComponent(DEPLOY)}&per_page=50`);
      if (wr.error) return { act: "decide", cause: null, why: `base runs unread (${wr.error})` };
      const title = baseRunTitle(base, train), since = Date.parse(req.at) - 60_000;
      run = (wr.json?.workflow_runs || []).filter((r) => r?.display_title === title && Date.parse(r.created_at) >= since).sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
      if (run?.status === "completed" && RED_CONCLUSIONS.has(run.conclusion)) { try { failedOnBase = runFailed(run.id); } catch { failedOnBase = null; } }
    }
    let v = baseRunVerdict({ specs: sig, request: req, run, failedOnBase, now });
    if (v.cause) {
      let tests = null, onBase = null;
      try { tests = trainTests(); onBase = baseTests(run.id); } catch { tests = onBase = null; }
      v = baseRunVerdict({ specs: sig, request: req, run, failedOnBase, tests, onBase, now });
    }
    if (v.act !== "dispatch") return withProbe(v);
    const at = new Date(now).toISOString();
    const dp = request(`actions/workflows/${BASE_RUN_WORKFLOW}/dispatches`, { method: "POST", body: { ref: DEPLOY, inputs: { specs: sig.join(" "), base_sha: base, base_run: `train #${train}` } } });
    if (dp.error) return { act: "decide", cause: null, why: `the base run could not be dispatched (${dp.error})` };
    // SUSPECT PROBES, in the same breath as the base run: each car alone on the base, the same specs.
    const probes = [];
    for (const c of probeCarsOf(cars)) {
      const pr = request(`actions/workflows/${BASE_RUN_WORKFLOW}/dispatches`, { method: "POST", body: { ref: DEPLOY, inputs: { specs: sig.join(" "), base_sha: base, base_run: `train #${train}`, car_pr: String(c.pr), car_sha: c.head } } });
      if (pr.error) log(`  (probe of #${c.pr} not dispatched: ${pr.error})`); else probes.push(c);
    }
    const mark = `<!-- merge-train-base-run ${JSON.stringify({ base, specs: sig, at, ...(probes.length ? { probes } : {}) })} -->`;
    const also = probes.length ? ` Each of its ${probes.length} cars also runs ${sig.length > 1 ? "them" : "it"} alone on that base (SUSPECT PROBES): a car red alone is the culprit and the others ride the next train at full size.` : "";
    const pc = request(`issues/${train}/comments`, { method: "POST", body: { body: `merge-train: CI is red on ${sig.map((s) => `\`${s}\``).join(", ")}; running ${sig.length > 1 ? "them" : "it"} on the train's base \`${String(base).slice(0, 8)}\` before blaming a car (red there: no car's red, no bisect; green there: bisect). The train stays open up to ${BASE_RUN_MAX_MIN} min.${also}\n${mark}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_` } });
    // No mark, no later read of that run: the red stands now rather than re-dispatch on every build.
    if (pc.error) { log(`  (base-run mark on #${train} not posted: ${pc.error})`); return { act: "decide", cause: null, why: `the base-run request could not be recorded (${pc.error})` }; }
    return { act: "wait", why: `its base run was dispatched (${sig.join(" ")} on ${String(base).slice(0, 8)})` };
  } catch (e) { return { act: "decide", cause: null, why: `base run unread (${String(e?.message || e).split("\n")[0]})` }; }
}

/* SUSPECT PROBES (#9184 row 2, 2026-12-08). The 12-06 red trains were bisected serially: half the suspects rode the
 * next train, then half of that, so a culprit cost log2(n) rounds of ~30 min and innocent cars waited 2–3.5 h. Now the
 * base run's dispatch (baseRunStep) also dispatches one base-run.yml run per car of the red train (at most PROBE_MAX):
 * that car's head folded ALONE onto the train's base (inputs `car_pr`, `car_sha`; validated by `--base-run-check`),
 * running exactly the red's failed specs, with the base run's settings (no retry, APEX_FAIL_ON_FLAKY: fail-fast, and
 * the flaky-quarantine is the same `npm test` as the base run's). They run in parallel, CI-only: nothing merges and no
 * train waits on them. The red close records them (`probe` in the result mark) and planTrain reads their runs:
 *   a car whose probe is red on a failed spec → the culprit: left out at that head (a new head boards again);
 *     every other suspect rides the next train at full size. One round (~20 min), not log2(n) × 30.
 *   any probe still running (≤ BASE_RUN_MAX_MIN after the request) and no culprit yet → the suspects wait; the other
 *     cars fold onto the tip at once (no bisect train to stack on).
 *   every probe green (two cars that fail only together, or a flake), unread, cancelled, a conflicting fold (no junit),
 *     or past the cap → the bisect halves exactly as before (INNOCENTS FIRST ordering).
 * A red that names no failed spec (no junit read, a unit-only red) dispatches no base run and so no probe: halving. */
/** Most cars a red train probes; a bigger red halves as before (runner minutes: one browser job per car). */
export const PROBE_MAX = 8;
/** Most recent probed red trains planTrain reads for culprits (one base-run.yml runs list read each). */
export const PROBE_REDS = 3;
/** A probe's run-name (base-run.yml `run-name` with `car_pr`): the base run's title plus the car. Pure. */
export const probeTitle = (base, train, pr) => `${baseRunTitle(base, train)} car #${Number(pr)}`;
/** Untrusted probe cars → [{pr, head}] (unique PRs, 40-hex heads, at most PROBE_MAX). Pure. */
export function cleanProbeCars(list) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    const pr = Number(c?.pr), head = String(c?.head || "").toLowerCase();
    if (Number.isInteger(pr) && pr > 0 && SHA.test(head) && !out.some((o) => o.pr === pr)) out.push({ pr, head });
  }
  return out.slice(0, PROBE_MAX);
}
/** The cars a red train probes: 2 to PROBE_MAX of them (a lone car is already the culprit; more halves). Pure. */
export function probeCarsOf(cars) {
  const c = cleanProbeCars(cars);
  return c.length >= 2 && c.length === (cars || []).length ? c : [];
}
/** One probe's verdict: `run` its base-run.yml run (null: not listed), `failed` that run's failed specs (null: unread).
 *  `tests` the red train head's failed test ids and `failedTests` the probe's (null/[]: unread → spec level only).
 *  → { state: "pending" | "clear" | "culprit" | "unknown", why }. Pure.
 *  ONLY THE TRAIN'S OWN TESTS FRAME A CAR (#13662): train #13659 failed career.spec.js on one test (a real culprit),
 *  and four innocent cars' probes failed the same spec on another test the train head PASSED (the race-start hang,
 *  #13643, in the probe's fresh sweep). A probe red only on tests the train head passed is a base or probe fault:
 *  "unknown" (no culprit), so the outcome waits or halves, never holds that car.
 *  NOR DOES A SPEC RED ON THE TRAIN'S OWN BASE (#13960): train #13949's base run was red on menu-baseline (a tip-wide
 *  golden) and green on ui-scale; all seven probes failed menu-baseline and seven innocent cars were held. `baseFailed`
 *  is that base run's failed specs (null: unread or green → no filter); they are dropped before matching `hit`, so a
 *  probe red only on base-red specs is "unknown" (no culprit). `baseTests` its { failed, passed } test ids: a file where the
 *  base passed a test the train failed stays in play (baseRedSpecs), but frames a car only when this probe's readable
 *  ids name one of the train's own tests there; the base's own failed tests frame no car. */
export function probeVerdict({ specs, at, run = null, failed = null, tests = null, failedTests = null, baseFailed = null, baseTests = null, now = Date.now(), maxMin = BASE_RUN_MAX_MIN }) {
  const min = Math.round((now - Date.parse(at)) / 60_000);
  if (!run || run.status !== "completed") return now - Date.parse(at) > maxMin * 60_000 ? { state: "unknown", why: `no verdict ${min} min after the request (cap ${maxMin} min)` } : { state: "pending", why: `run ${run?.id || "not listed yet"} ${run?.status || ""}`.trim() };
  if (run.conclusion === "success") return { state: "clear", why: `the failed specs pass with it alone (run ${run.id})` };
  if (!RED_CONCLUSIONS.has(run.conclusion) || run.conclusion === "cancelled") return { state: "unknown", why: `run ${run.id} concluded ${run.conclusion || "?"}` };
  const onBase = new Set(baseRedSpecs({ specs: baseFailed, failedOnBase: baseFailed, tests, onBase: baseTests })), carried = cleanTests(baseTests?.failed);
  const offBase = (t) => !onBase.has(t.slice(0, t.indexOf(" › "))) && !carried.includes(t);
  const known = cleanFailedTests(tests).filter(offBase), seen = cleanFailedTests(failedTests).filter(offBase);
  const shared = new Set(cleanFailed(baseFailed || [])), own = (f) => seen.some((t) => t.startsWith(`${f} › `) && known.includes(t));
  const hit = cleanFailed(failed || []).filter((f) => (specs || []).includes(f) && !onBase.has(f) && (!shared.has(f) || own(f)));
  if (!hit.length && cleanFailed(failed || []).some((f) => shared.has(f))) return { state: "unknown", why: `run ${run.id} is red only on spec(s) the train's base also failed (${[...shared].join(" ")}): not this car's red, no culprit` };
  const ran = cleanFailedTests(failedTests).filter((t) => hit.includes(t.slice(0, t.indexOf(" › "))));
  if (hit.length && known.length && ran.length && !seen.some((t) => known.includes(t))) return { state: "unknown", why: `run ${run.id} is red only on test(s) the train head passed or its base failed (${ran.slice(0, 3).join("; ")}): a base or probe fault, no culprit` };
  return hit.length ? { state: "culprit", why: `red alone on the base on ${hit.join(" ")} (run ${run.id})` } : { state: "unknown", why: `run ${run.id} is red with no failed spec of the red train read (a conflicting fold or a set-up failure)` };
}
/** The probes of one red train → what planTrain does with its suspects. `verdicts`: Map pr → probeVerdict.
 *  → { state: "culprit", culprits: [{pr, head, why}] } | { state: "probing", why } | { state: "fallback", why }. Pure. */
export function probeOutcome({ cars, verdicts }) {
  const culprits = cars.filter((c) => verdicts.get(c.pr)?.state === "culprit").map((c) => ({ ...c, why: verdicts.get(c.pr).why }));
  if (culprits.length) return { state: "culprit", culprits };
  const pending = cars.filter((c) => verdicts.get(c.pr)?.state === "pending");
  if (pending.length) return { state: "probing", why: `${pending.length} of ${cars.length} probes still running (${pending.map((c) => `#${c.pr}`).join(" ")})` };
  const clear = cars.filter((c) => verdicts.get(c.pr)?.state === "clear").length;
  return { state: "fallback", why: clear === cars.length ? "every car passed alone (two cars that fail only together, or a flake): the bisect halves" : `${cars.length - clear} probe(s) gave no verdict: the bisect halves` };
}
/** The live probe outcome of `red` (a pastTrains row with `probe` and `number`): its base-run.yml runs, matched by
 *  probeTitle and created after the request, and each red run's failed specs. Never throws: an unread list is
 *  "fallback" (halving, as before). */
export function readProbes({ red, request, runFailed, runFailedTests = () => null, runTests = () => null, now = Date.now() }) {
  try {
    const p = red?.probe;
    if (!p?.cars?.length || !red.number) return { state: "fallback", why: "no probe recorded" };
    const wr = request(`actions/workflows/${BASE_RUN_WORKFLOW}/runs?event=workflow_dispatch&branch=${encodeURIComponent(DEPLOY)}&per_page=100`);
    if (wr.error) return { state: "fallback", why: `probe runs unread (${wr.error})` };
    const since = Date.parse(p.at) - 60_000, runs = (wr.json?.workflow_runs || []).filter((r) => Date.parse(r?.created_at) >= since);
    // #13960: the train's own base run (same list, no `car #`): its failed specs frame no car.
    const baseRun = runs.filter((r) => r?.display_title === baseRunTitle(p.base, red.number)).sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
    let baseFailed = null, baseTests = null;
    if (baseRun?.status === "completed" && RED_CONCLUSIONS.has(baseRun.conclusion) && baseRun.conclusion !== "cancelled") {
      try { baseFailed = runFailed(baseRun.id); } catch { baseFailed = null; }
      if (p.tests?.length && baseFailed?.length) { try { baseTests = runTests(baseRun.id); } catch { baseTests = null; } }
    }
    const verdicts = new Map();
    for (const c of p.cars) {
      const run = runs.filter((r) => r?.display_title === probeTitle(p.base, red.number, c.pr)).sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
      let failed = null, failedTests = null;
      if (run?.status === "completed" && RED_CONCLUSIONS.has(run.conclusion) && run.conclusion !== "cancelled") {
        try { failed = runFailed(run.id); } catch { failed = null; }
        if (p.tests?.length) { try { failedTests = runFailedTests(run.id); } catch { failedTests = null; } }
      }
      verdicts.set(c.pr, probeVerdict({ specs: p.specs, at: p.at, run, failed, tests: p.tests, failedTests, baseFailed, baseTests, now }));
    }
    return { ...probeOutcome({ cars: p.cars, verdicts }), verdicts };
  } catch (e) { return { state: "fallback", why: `probes unread (${String(e?.message || e).split("\n")[0]})` }; }
}

/** The probed red trains planTrain reads for culprits: newest first, at most PROBE_REDS, in HISTORY_H. A tip-wide red
 *  (`tipRed`) is read too (#14060): its probe still names a car red alone on a green base-run. Pure. */
export function probedReds(past, { now = Date.now(), hours = HISTORY_H } = {}) {
  return (past || []).filter((t) => t && (t.probe || t.unitProbe) && t.outcome === "red" && now - Date.parse(t.closed) <= hours * 3600_000)
    .sort((a, b) => Date.parse(b.closed) - Date.parse(a.closed)).slice(0, PROBE_REDS);
}
/** A red close's probe record, kept or dropped. A `cause` (NOT THE CARS' RED) drops it: no car's red. A tip-wide red
 *  KEEPS it (#14060): train #14058's base run was green and #14026 alone was red; the probe's culprit outranks the
 *  tip-wide rule, and only a car with no probe verdict rides on unchanged. Pure. */
export const closeProbe = (d, probe) => (!d || d.outcome !== "red" || d.cause ? null : probe || null);
/** The red close's line on what the next train does with these cars. Pure. */
export function redCloseNext(d, { probe = null, unitProbe = null } = {}) {
  const next = unitProbe ? UNIT_PROBE_NEXT : probe ? PROBE_NEXT : BISECT_NEXT;
  if (!d?.tipRed) return `${next}, so a car that did not cause it rides again unchanged; a car alone in a red train waits for a new head.`;
  return probe ? `The same spec failed the previous red train on other cars, but the SUSPECT PROBES decide first: ${PROBE_NEXT.charAt(0).toLowerCase()}${PROBE_NEXT.slice(1)}.`
    : "The same spec failed the previous red train on other cars, so this head is not left out of the next train.";
}

/* UNIT PROBES (#13839, 2026-12-19). About 26 of the 55 trains closed Dec 16-19 were unit or guard reds, and they halved
 * blindly: a red with no failed spec dispatches no base run, so no SUSPECT PROBE. Now the red's failing unit files
 * (toolingFails: tooling-fast and TAP) and failing guards (guardFails) are run on each car folded ALONE onto the train's
 * base (runTipGate on that fold: `node --test <files>` plus the guard scripts, 2 min each), at most PROBE_MAX cars
 * within UNIT_PROBE_BUDGET_MS, after a control run on the base itself (red there: no car's red, no verdict). A red probe
 * is retried once before it frames a car (a flake frames nobody). A car red alone, when not every car is, is the
 * culprit: held at that head, and the others ride the next train at full size (as a spec probe's culprit). No lone
 * culprit (an interaction red: two cars that fail only together, or nothing red) halves as before.
 * WHERE (Bryce's attended session, 2026-12-19): a probe runs CAR code, so it runs in land.yml's train-screen job (a
 * read-only token, `npm ci`, the job that already runs PR code: ratchetsOnMerge), never in the build, which holds
 * LAND_TOKEN. The screen probes a train certain to close red (EARLY SCREEN) and writes the verdicts to screen.json
 * (`unitProbe`, readScreen); the build closing that very train at that very head records the culprits in the result
 * mark (`unitProbe`), and planTrain holds them. A red the screen did not see as certain halves as before. */
/** The whole probe pass's cap in the screen (it comes off the screen's own SCREEN_BUDGET_MS). */
export const UNIT_PROBE_BUDGET_MS = 10 * 60_000;
/** Guard steps a probe can re-run on a fold: the log line naming a failing file, and the script's argv on base `b`. */
export const GUARD_PROBES = Object.freeze({
  "tolerance-diff": Object.freeze({ line: /^(?:REMOVED|LOOSENED) (tests\/[\w./-]+):/, argv: (b) => ["tools/check/tolerance-diff.mjs", "--base", b] }),
});
/** A job log's failing guard steps → Map(guard → { files, lines }) (GUARD_PROBES rows; the files the guard named). Pure. */
export function guardFails(text) {
  const out = new Map();
  for (const raw of String(text || "").split("\n")) {
    const L = raw.replace(/\r$/, "").replace(LOG_STAMP, "").replace(TOOLING_TAG, "");
    for (const [name, g] of Object.entries(GUARD_PROBES)) {
      const m = g.line.exec(L);
      if (!m || m[1].includes("..")) continue;
      const row = out.get(name) || (out.set(name, { files: [], lines: [] }), out.get(name));
      if (!row.files.includes(m[1])) row.files.push(m[1]);
      if (row.lines.length < 8) row.lines.push(L.slice(0, 300));
    }
  }
  return out;
}
/** What a unit probe re-runs, from the red run's failed-job logs → { units, guards } (both sorted, unique). Pure. */
export function probeTargets(logs) {
  const units = cleanSig((logs || []).flatMap((t) => [...toolingFails(t).keys()]));
  const guards = [...new Set((logs || []).flatMap((t) => [...guardFails(t).keys()]))].sort();
  return { units, guards };
}
const UNIT_STATES = new Set(["clear", "culprit", "unknown"]);
/** One car's probe: `fold(car)` → { head } | { error }; `probe({ sha, fresh })` → runTipGate's verdict. A red probe runs
 *  once more (fresh: no cached verdict) before it frames the car. → { state: "clear"|"culprit"|"unknown", why }. */
export function unitProbeCar({ car, fold, probe }) {
  const f = fold(car);
  if (!f?.head) return { state: "unknown", why: `no clean fold of #${car.pr} alone on the base (${plainWhy(f?.error || "conflict")})` };
  const first = probe({ sha: f.head, fresh: false });
  if (first?.error) return { state: "unknown", why: plainWhy(first.error) };
  if (first?.state === "green") return { state: "clear", why: "green alone on the base" };
  const again = probe({ sha: f.head, fresh: true });
  if (again?.error) return { state: "unknown", why: `red, then its retry failed to run (${plainWhy(again.error)})` };
  if (again?.state === "green") return { state: "unknown", why: "red, then green on its retry: a flake frames no car" };
  return { state: "culprit", why: plainWhy(`red alone on the base twice: ${(again?.jobs || first?.jobs || []).slice(0, 2).join("; ") || "a failing test"}`) };
}
/** The probes of one red train → { state: "culprit", culprits: [{pr, head, why}] } | { state: "fallback", why }. A car
 *  red alone is the culprit unless every car is (the base or the probe itself, not a car). Pure. */
export function unitProbeOutcome({ cars }) {
  const rows = cars || [];
  const culprits = rows.filter((c) => c.state === "culprit").map(({ pr, head, why }) => ({ pr, head, why }));
  if (culprits.length && culprits.length < rows.length) return { state: "culprit", culprits };
  if (culprits.length) return { state: "fallback", why: `every car is red alone (${culprits.length}): not one car's red, the bisect halves` };
  const clear = rows.filter((c) => c.state === "clear").length;
  return { state: "fallback", why: rows.length && clear === rows.length ? "every car is green alone (an interaction red: two cars that fail only together, or a flake): the bisect halves" : `${rows.length - clear} of ${rows.length} unit probe(s) gave no verdict: the bisect halves` };
}
/** The unit probes of a red train in the screen job. `train` the train PR, `manifest` its manifest, `targets`
 *  probeTargets, `moved` PRs left off (a new head boards anyway); `probe` defaults to runTipGate on the fold, `fold` to
 *  foldCars of the car alone. → the screen.json `unitProbe` row, or null when there is nothing to probe. Never throws. */
export function runUnitProbes({ train, manifest, targets, moved = [], cwd = ROOT, git = gitIn(cwd), probe = null, fold = null, clock = Date.now, budgetMs = UNIT_PROBE_BUDGET_MS, now = Date.now(), log = (_s) => {} }) {
  try {
    const cars = probeCarsOf((manifest?.cars || []).filter((c) => !moved.includes(c.pr)));
    if (!cars.length || !SHA.test(String(manifest?.base || "")) || !SHA.test(String(train?.head?.sha || "")) || !(targets?.units?.length || targets?.guards?.length)) return null;
    const base = manifest.base, units = targets.units, guards = targets.guards.filter((g) => GUARD_PROBES[g]);
    const commands = guards.map((g) => ({ name: g, argv: GUARD_PROBES[g].argv(base) }));
    const run = probe || (({ sha, fresh }) => runTipGate({ sha, base: DEPLOY, root: cwd, tests: units, commands, emptyOk: true, cache: !fresh }));
    // The cars' heads: the train PR's head carries every car head as a parent.
    if (cars.some((c) => git(["cat-file", "-e", `${c.head}^{commit}`]).status !== 0)) git(["fetch", "--quiet", "--no-tags", "origin", `+refs/pull/${train.number}/head:refs/remotes/origin/train-probe/${train.number}`]);
    const one = fold || ((car) => { const f = foldCars({ base, cars: [car], cwd, git, max: 1 }); return f.error ? { error: f.error } : f.cars.length ? { head: f.head } : { error: f.dropped[0]?.why || "dropped" }; });
    const row = { train: train.number, head: String(train.head.sha).toLowerCase(), base, at: new Date(now).toISOString(), units, guards, cars: [] };
    const t0 = clock();
    const ctl = run({ sha: base, fresh: false });
    if (ctl?.error || ctl?.state !== "green") {
      log(`  unit probes of train #${train.number}: the base ${base.slice(0, 8)} itself is ${ctl?.error ? `unread (${ctl.error})` : "red"} on ${[...units, ...guards].join(" ")}: no car's red to probe`);
      return { ...row, cars: cars.map((c) => ({ pr: c.pr, head: c.head, state: "unknown", why: "the base itself is not green on these tests" })) };
    }
    for (const c of cars) {
      if (clock() - t0 > budgetMs) { row.cars.push({ pr: c.pr, head: c.head, state: "unknown", why: `not probed: the ${Math.round(budgetMs / 60_000)} min probe budget is spent` }); continue; }
      const v = unitProbeCar({ car: c, fold: one, probe: run });
      row.cars.push({ pr: c.pr, head: c.head, ...v });
      log(`  unit probe #${c.pr} ${c.head.slice(0, 8)}: ${v.state} (${v.why})`);
    }
    return row;
  } catch (e) { log(`  (unit probes not run: ${String(e?.message || e).split("\n")[0]})`); return null; }
}
/** A screen.json / result-mark `unitProbe`, untrusted → the cleaned row or null. Pure. */
export function cleanUnitProbe(p) {
  const train = Number(p?.train), head = String(p?.head || "").toLowerCase(), base = String(p?.base || "").toLowerCase();
  const units = cleanSig(p?.units), guards = (Array.isArray(p?.guards) ? p.guards : []).filter((g) => Object.hasOwn(GUARD_PROBES, g));
  if (!Number.isInteger(train) || train < 1 || !SHA.test(head) || !SHA.test(base) || !Number.isFinite(Date.parse(p?.at)) || !(units.length || guards.length) || !Array.isArray(p?.cars)) return null;
  const cars = [];
  for (const c of p.cars.slice(0, PROBE_MAX)) {
    const pr = Number(c?.pr), h = String(c?.head || "").toLowerCase();
    if (!Number.isInteger(pr) || pr < 1 || !SHA.test(h) || !UNIT_STATES.has(c?.state) || cars.some((x) => x.pr === pr)) return null;
    cars.push({ pr, head: h, state: c.state, why: plainWhy(c.why) });
  }
  return cars.length ? { train, head, base, at: String(p.at), units, guards, cars } : null;
}
/** The build's read of the screen's unit probes for the train it closes: only this train, at this head, on this base.
 *  → unitProbeOutcome plus the row, or null. Pure. */
export function screenUnitVerdict(screen, { train, head, base }) {
  const u = screen?.unitProbe;
  if (!u || u.train !== train || u.head !== String(head || "").toLowerCase() || u.base !== String(base || "").toLowerCase()) return null;
  return { ...unitProbeOutcome({ cars: u.cars }), row: u };
}
/** The result mark's `unitProbe` (a culprit outcome only), untrusted → { base, at, culprits: [{pr, head}] } or null. */
function cleanUnitMark(p) {
  const base = String(p?.base || "").toLowerCase(), culprits = cleanProbeCars(p?.culprits);
  return SHA.test(base) && culprits.length && Number.isFinite(Date.parse(p?.at)) ? { base, at: String(p.at), culprits } : null;
}
/** The screen's unit probes of `train`, certain to close red (`state`: readTrainState). Only a red whose every failed
 *  job names a failing unit file or guard, with no failed spec (a spec red is the SUSPECT PROBES'), is probed; any
 *  unread read probes nothing (halving, as before). → runUnitProbes' row or null. Never throws. */
export function screenUnitProbes({ train, state, request, jobLog, runFailed, log = (_s) => {}, ...rest }) {
  try {
    const { m, d } = state || {};
    if (d?.outcome !== "red" || !m) return null;
    let run = state.ciRun;
    if (!run) { const wr = request(`actions/workflows/ci.yml/runs?head_sha=${train.head.sha}&per_page=20`); run = wr.error ? null : newestRun(wr.json); }
    if (!run?.id) return null;
    const j = request(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
    const bad = j.error ? [] : causeJobs(j.json?.jobs);
    if (!bad.length || bad.length > 6 || infraOnly(bad)) return null;
    const logs = bad.map((b) => jobLog(b.id));
    if (logs.some((t) => !toolingFails(t).size && !guardFails(t).size)) return null;
    if (cleanFailed(runFailed(run.id)).length) return null;
    return runUnitProbes({ train, manifest: m, targets: probeTargets(logs), moved: d.moved || [], log, ...rest });
  } catch (e) { log(`  (unit probes not run: ${String(e?.message || e).split("\n")[0]})`); return null; }
}

// ---- two trains in flight (#6584) ------------------------------------------------------------------------

/* WHY (#6584; Bryce ~10:15Z 2026-11-25 "Two trains in flight", from the orchestrator's 49 h throughput study): the serial
 * merge is the bottleneck, not runners. With one train open at a time the next one was screened (~70 s a car) and
 * built only after the last one merged and Pages went green, so a cycle was CI + gate + arm + Pages + screen + build.
 * Now, while train N runs, the screen folds the next candidates (none of N's cars) onto N's HEAD and the build pushes
 * that fold as a bare ref `train-next/<N's head>-<cars>`. A bare ref, not a PR: ci.yml has no push trigger, so N+1
 * runs no CI and holds no runner, and land.yml still sees ONE open train (resolve, T3 and the retry budget are
 * unchanged). Its manifest is the fold itself (readStack: one merge-train car commit per car on the first-parent line
 * down to N's head), so nothing else has to be stored. On a later build:
 *   N still running, N+1 intact, no new car  → wait;
 *   N still running, a car went green after N+1 was built, and N+1's selected browser
 *     legs have not started (#8583 A5)       → restack N+1 so that car boards it (no third train, #6584);
 *   N still running, that car, and those legs have started
 *                                            → wait, and the car boards the next fold (the run is not cancelled);
 *   N still running, an N+1 car moved/held   → restack the rest on N's head (the moved car rides a later train);
 *   N merged (its head is on the tip)        → promote: open N+1's `train/*` PR from the very fold. Its base, N's head,
 *                                              is on the deploy branch, so the gate's verifyTrain proves it as usual;
 *   N red, stale or closed (head not on tip) → rebase: refold N+1's cars, without N's, on the tip and open that,
 *                                              marked `rebased`. Its merge keeps N's bisect for the train after it
 *                                              unless it carried a suspect of an older red (trainHistory).
 *                                              With --screen-file it waits for a screen of THAT fold (#6652 nit 2: the
 *                                              next screen job, seeing a rebase due, measures the kept cars onto the
 *                                              tip, `rebase: <ref>` in its file), as the build of any other train does.
 *                                              Its cap stays full (the fold is not re-planned; trainHistory) and
 *                                              `exclude` cannot name one (only a 1-car red train adds a head, and the
 *                                              only train that closed while it was stacked is N, whose cars it lacks).
 * Merges stay in order: N+1 has no PR, so no CI, gate or arm, until N has merged or closed. */

/** The ref prefix of a stacked train (no PR, no CI). */
export const STACK_PREFIX = "train-next/";
const STACK_REF = /^(?:refs\/heads\/)?train-next\/([0-9a-f]{40})-(\d+(?:-\d+)*)$/;
/** The stacked train's ref: its base (the open train's head) and its cars in order. Pure. */
export const stackRef = (base, cars) => `${STACK_PREFIX}${base}-${cars.map((c) => c.pr).join("-")}`;
/** → { ref, base, prs } or null. Pure. */
export function parseStackRef(ref) {
  const m = STACK_REF.exec(String(ref || ""));
  return m ? { ref: String(ref).replace(/^refs\/heads\//, ""), base: m[1], prs: m[2].split("-").map(Number) } : null;
}

/** The stacked train's manifest, read back from its fold: the first-parent chain from `head` down to `base`, each a
 *  two-parent `merge-train car #<n>` commit for the next car its ref names. `refOf(pr)` is the car's branch (resnapTree
 *  needs it). → { base, head, cars } or { error }. git only. */
export function readStack({ base, head, prs, refOf = () => "", git }) {
  const rl = git(["rev-list", "--first-parent", "--parents", head, `^${base}`]);
  if (rl.status !== 0) return { error: `rev-list failed: ${String(rl.stderr || "").trim().split("\n")[0]}` };
  const chain = rl.stdout.trim().split("\n").filter(Boolean).map((l) => l.split(" ")).reverse();
  if (chain.length !== prs.length) return { error: `${chain.length} commit(s) past its base, its ref names ${prs.length} car(s)` };
  const cars = [];
  let prev = base;
  for (let i = 0; i < chain.length; i++) {
    const [sha, p1, p2, extra] = chain[i];
    const msg = String(git(["log", "-1", "--format=%B", sha]).stdout || "");
    if (p1 !== prev || !p2 || extra || !new RegExp(`^merge-train car #${prs[i]}$`, "m").test(msg)) return { error: `commit ${sha.slice(0, 8)} is not the merge-train car #${prs[i]} onto ${prev.slice(0, 8)}` };
    cars.push({ pr: prs[i], head: p2, ref: String(refOf(prs[i]) || "") });
    prev = sha;
  }
  return { base, head, cars };
}

/** A selected browser leg has left the queue. Queued, waiting and skipped legs have not, so the run can still be
 *  replaced. `Selected specs (verdict)` is the roll-up, not a leg. Pure. */
export function selectedLegsStarted(jobs) {
  for (const j of jobs || []) {
    const name = String(j?.name || "");
    if (!name.startsWith("Selected specs (change-aware gate)")) continue;
    const status = String(j?.status || ""), conclusion = String(j?.conclusion || "");
    if (conclusion === "skipped" || status === "queued" || status === "waiting") continue;
    if (j?.started_at || status === "in_progress" || status === "completed") return true;
  }
  return false;
}

/** What the build does with a stacked train (the table in the WHY above). `stack` { base, cars }; `running` the open
 *  train still running, null when none; `onTip` whether `stack.base` is on the deploy branch (the train under it
 *  merged); `cars` Map(pr → pulls/<n> row); `bad` Map(pr → why) for cars whose own trusted rows fail (read only when
 *  no train runs). `extra` is screen-acceptable cars that went green after the stack was built; `legsStarted` is
 *  whether that stack's selected browser legs have left the queue (#8583 A5). → { act, keep, why, next? }. Pure. */
export function stackPlan({ stack, running, onTip, cars, bad = new Map(), extra = [], legsStarted = false }) {
  const off = (c) => {
    const p = cars.get(c.pr);
    if (!p) return "unreadable";
    // #6667: a car merged on its own leaves the stack (a train holding it would close stale at once); an empty stack drops.
    const destination = deployDestinationIssue(p);
    if (destination) return destination;
    if (p.merged_at) return "merged outside the train";
    const names = labelNames(p.labels), now = String(p.head?.sha || "").toLowerCase();
    return p.state !== "open" ? "closed" : now !== c.head ? `head moved to ${now.slice(0, 8)}` : !names.includes("land") ? "lost land"
      : names.includes("hold") ? "hold" : bad.get(c.pr) || "";
  };
  const out = [], keep = [];
  for (const c of stack.cars) { const w = off(c); if (w) out.push(`#${c.pr} ${w}`); else keep.push(c); }
  // A late car joins only an intact stack. A moved or held car still restacks without it (that path is unchanged).
  const join = [];
  if (!out.length) {
    const seen = new Set(keep.map((c) => c.pr));
    for (const c of extra || []) {
      const pr = Number(c?.pr), head = String(c?.head || "").toLowerCase();
      if (!Number.isInteger(pr) || pr < 1 || !SHA.test(head) || seen.has(pr)) continue;
      seen.add(pr);
      join.push({ pr, head, ref: String(c?.ref || "") });
    }
  }
  if (running) {
    const head = String(running.head?.sha || "").toLowerCase();
    if (head !== stack.base) return { act: "drop", keep: [], why: `its base ${stack.base.slice(0, 8)} is not the head of open train #${running.number}` };
    if (!out.length && join.length && !legsStarted && keep.length + join.length <= TRAIN_BASE) return { act: "restack", keep: [...keep, ...join], why: `green after the stack was built: ${join.map((c) => `#${c.pr}`).join(",")}` };
    if (!out.length && join.length) return { act: "wait", keep, next: join, why: `stacked on train #${running.number}, still running; ${join.map((c) => `#${c.pr}`).join(",")} ${join.length === 1 ? "boards" : "board"} the next fold` };
    if (!out.length) return { act: "wait", keep, why: `stacked on train #${running.number}, still running` };
    return { act: keep.length ? "restack" : "drop", keep, why: out.join(", ") };
  }
  if (onTip && !out.length) return { act: "promote", keep, why: "the train under it merged" };
  if (!keep.length) return { act: "drop", keep, why: out.join(", ") || "no car left" };
  return { act: "rebase", keep, why: onTip ? `the train under it merged, but ${out.join(", ")}` : `the train under it closed unmerged (red, stale or by hand)${out.length ? `; ${out.join(", ")}` : ""}` };
}

/** carCandidates' "alone in a red train" skip, a screen/gate drop whose reason is the plan row, or a car the screen
 *  found red alone on the fold (screenAccept): its own red, so it hears it on the PR (#13630). */
export function isExcludeWhy(why) {
  const w = String(why || "");
  return w === "alone in a red train at this head" || /(^|;\s*)plan:/.test(w) || w.startsWith("red alone on the fold");
}
/** What the left-out PR does next. Pure. */
export function excludeStep(why) {
  if (String(why || "") === "alone in a red train at this head") return "push a new head; this head stays off the train";
  if (/(^|;\s*)plan:/.test(String(why || ""))) return "close the open Plan item other than land:";
  if (String(why || "").startsWith("red alone on the fold")) return "fix the red at this head; a new head re-boards it";
  return "a new head re-boards it";
}
/** Pending `gate` description for a left-out car (land.yml posts the same text). Pure. */
export const excludeStatus = (why) => `= merge-gate excluded — ${why}; a new head re-boards it`;
/** One comment line per left-out car. Pure. */
export const excludeComment = (pr, train, why) => `merge-train: #${pr} left out of train #${train} — ${why}. Next: ${excludeStep(why)}.`;

/** Post the honest pending gate and ONE comment per head for cars the new train left out (F1c). A comment whose
 *  body already names this head is not posted again. Statuses are newest-wins, so they are posted every time. */
export function postExclusions({ request, train, dropped = [], log = () => {} }) {
  for (const d of dropped || []) {
    if (d.context === CUMULATIVE) { postContextual({ request, train, d, log }); continue; }
    if (!isExcludeWhy(d.why)) continue;
    let head = String(d.head || "");
    if (!head) {
      const p = request(`pulls/${d.pr}`);
      head = String(p?.json?.head?.sha || "");
    }
    if (head) {
      const r = request(`statuses/${head}`, { method: "POST", body: { state: "pending", context: "gate", description: excludeStatus(d.why).slice(0, 140) } });
      if (r?.error) log(`  (excluded status on #${d.pr} not posted: ${r.error})`);
    }
    const line = excludeComment(d.pr, train, d.why);
    const marker = head ? `<!-- excluded-head ${head} -->` : "";
    const prev = request(`issues/${d.pr}/comments?per_page=100`);
    const list = Array.isArray(prev?.json) ? prev.json : [];
    if (marker && list.some((c) => String(c?.body || "").includes(marker))) continue;
    const note = marker ? `${line}\n\n${marker}` : line;
    const c = request(`issues/${d.pr}/comments`, { method: "POST", body: { body: `${note}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_` } });
    if (c?.error) log(`  (excluded comment on #${d.pr} not posted: ${c.error})`);
  }
}
/** The one comment a car refused only on the cumulative fold hears (CONTEXTUAL REFUSAL). Pure. */
export const contextualComment = (pr, train, why) => `merge-train: #${pr} left out of train #${train} — ${why}.\n\nThis is the fold's context, not a failure of this PR alone: nothing on its head is marked failed, and the next train screens it again on the fold it then meets. If the cars before it land first and it stays red on the tip, that is the fix to make.`;
/** One contextual comment per head (marker `contextual-head`), and NO gate status: another car's context never
 *  becomes this head's failure. */
function postContextual({ request, train, d, log }) {
  const head = String(d.head || request(`pulls/${d.pr}`)?.json?.head?.sha || "");
  // No head means no dedupe marker: posting anyway would repeat the comment on every build, so skip (#10201 review).
  if (!head) { log(`  (contextual comment on #${d.pr} skipped: head unknown)`); return; }
  const marker = `<!-- contextual-head ${head} -->`;
  const prev = request(`issues/${d.pr}/comments?per_page=100`);
  if ((Array.isArray(prev?.json) ? prev.json : []).some((c) => String(c?.body || "").includes(marker))) return;
  const note = contextualComment(d.pr, train, d.why);
  const c = request(`issues/${d.pr}/comments`, { method: "POST", body: { body: `${note}\n\n${marker}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_` } });
  if (c?.error) log(`  (contextual comment on #${d.pr} not posted: ${c.error})`);
}

/* TRAIN-STALE (#10764, train #10761 on 2026-12-11): the screen and the plan read each car's head minutes before the
 * build pushes train/<stamp>. #10687's fix d1bf2ca6 was pushed at 00:54Z, after that read, so the train boarded its old
 * head b823eb9e and spent a whole CI cycle before the gate's trainRow refused the moved car. So the build re-reads every
 * car's live head just before the push (staleCars, the same movedHead the gate uses), drops a car whose head moved,
 * and folds the train again without it; the dropped car re-queues at its new head. A car whose pull is unreadable
 * stays aboard (logged): the gate re-reads it anyway, and a transient 5xx must not empty a train. */

/** Re-read each car's live pull: → { kept, stale: [{pr, old, now}], unread: [{pr, error}] }. */
export function staleCars({ cars, request }) {
  const kept = [], stale = [], unread = [];
  for (const c of cars || []) {
    const r = request(`pulls/${c.pr}`);
    if (r?.error || !r?.json) { unread.push({ pr: c.pr, error: r?.error || "no pull" }); kept.push(c); continue; }
    const now = movedHead(c, r.json);
    if (now === null) kept.push(c); else stale.push({ pr: c.pr, old: c.head, now });
  }
  return { kept, stale, unread };
}
/** The build's log line for a dropped stale car. Pure. */
export const trainStaleLine = (s) => `TRAIN-STALE #${s.pr} ${String(s.old).slice(0, 7)}→${String(s.now).slice(0, 7) || "none"} dropped`;

/** The plan with every stale car dropped and the rest folded again onto the plan's base with the same screen accept
 *  (the fold up to the first dropped car is the screened fold; a car after it needs a screen of the new fold and
 *  waits). → the plan unchanged when no car moved, else { ...plan, cars, head, dropped } (cars [] opens no train). */
export function dropStale({ plan, request, cwd = ROOT, git = gitIn(cwd), accept = null, log = (_s) => {} }) {
  const r = staleCars({ cars: plan.cars, request });
  for (const u of r.unread) log(`  (car #${u.pr} not re-read before the push: ${u.error}; it stays aboard, the gate re-reads it)`);
  if (!r.stale.length) return plan;
  for (const s of r.stale) log(trainStaleLine(s));
  const gone = r.stale.map((s) => ({ pr: s.pr, head: s.old, why: `head moved to ${s.now.slice(0, 8)} after the screen (TRAIN-STALE): it re-queues at its new head` }));
  if (!r.kept.length) return { ...plan, cars: [], head: plan.base, dropped: [...gone, ...plan.dropped] };
  const f = foldCars({ base: plan.base, cars: r.kept.map(({ resnapped: _r, ...c }) => c), cwd, git, accept });
  if (f.error) return { ...plan, error: f.error };
  return { ...plan, cars: f.cars, head: f.head, dropped: [...gone, ...f.dropped, ...plan.dropped] };
}

/** Push `head` as train/<stamp>-<cars> and open its PR with `land` + `train`; with `onto`, the SPECULATIVE stacked PR
 *  (train/<stamp>-<cars>-on<N>, `train` only, no `land`). → { number, ref } or { error }. */
function openTrain({ request, cwd, now, head, base, cars, dropped = [], rebased = false, note = "", onto = 0, failed = [] }) {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, "").slice(0, 13);
  const ref = `${TRAIN_PREFIX}${stamp}-${cars.map((c) => c.pr).join("-")}${onto ? `-on${onto}` : ""}`;
  const push = gitIn(cwd)(["push", "--quiet", "origin", `${head}:refs/heads/${ref}`], { timeout: 300_000 });
  if (push.status !== 0) return { error: `push ${ref}: ${String(push.stderr || "").trim()}` };
  const title = `merge train${onto ? ` (stacked on #${onto}, CI only until it merges)` : ""}: ${cars.map((c) => `#${c.pr}`).join(" ")}`;
  const pr = request("pulls", { method: "POST", body: { title, head: ref, base: DEPLOY, body: trainBody({ base, cars, dropped, rebased, note, onto, failed }) } });
  if (pr.error) return { error: `open PR: ${pr.error}` };
  const lab = request(`issues/${pr.json.number}/labels`, { method: "POST", body: { labels: onto ? [TRAIN_LABEL] : ["land", TRAIN_LABEL] } });
  if (lab.error) {
    // #7254 row 3: an unlabeled train/ PR is no train to land.yml and gets no gate, so the builder would wait on it as
    // "still running" forever. Undo it now; a failed undo is swept by unlabeledTrain on a later build.
    const why = `its labels failed (${lab.error})`;
    const c = request(`pulls/${pr.json.number}`, { method: "PATCH", body: { state: "closed", body: `${trainBody({ base, cars, dropped, rebased, note, onto, failed })}\n<!-- merge-train-result ${JSON.stringify({ outcome: "stale", why })} -->` } });
    const d = c.error ? null : request(`git/refs/heads/${ref}`, { method: "DELETE" });
    const undo = c.error ? `; not closed: ${c.error}` : d.error ? `; closed, branch not deleted: ${d.error}` : "; closed and its branch deleted";
    return { error: `labels on #${pr.json.number}: ${lab.error}${undo}` };
  }
  return { number: pr.json.number, ref };
}

/* SPECULATIVE CI (#6584 follow-up; Bryce ~17:45Z 2026-11-25 "Yes, one PR"). The bare stacked ref ran no CI, so the two
 * trains overlapped only the screen and build, and a promoted N+1 then waited a whole CI run (~16 min median) on its
 * new PR. Now the build also opens the stack as a PR of its own: the same fold commit on a `train/…-on<N>` branch,
 * manifest `onto: N`, label `train` and NO `land`. Without `land` it is not a train to land.yml (resolve, the arm, the
 * sweep and the boarded-car reads all need `train` + `land`), nor to this builder (isStackPr), nor to the bisect
 * history; it only gets `pull_request` CI, the same full tier a train PR gets, on the same commit. PROMOTE (N merged,
 * the stack unchanged) adds `land` to THAT PR and rewrites its body without `onto`: no new PR, no new CI run. The gate
 * is unchanged: its ci row reads this PR's own CI on this very head, verifyTrain proves the fold onto N's head (now on
 * the tip), every car's own rows are re-read, and the retest row re-tests the tip merges since that run unless the
 * run's recorded merge tree is the gate's own merge tree byte for byte (merge-gate retestOnMerge). Restack, rebase and
 * drop close the speculative PR and delete its branch. COST: at most one run per stacked ref (opened once, never
 * pushed to), none while N is red (trainRedNow, read before it opens; unreadable counts as red), and on the merged
 * path none extra: it is the run the promoted PR would have started anyway. A stack closed after its run started
 * wastes that one run (~117 runner-min, THROUGHPUT 2026-11-25). TRUST: the same LAND_TOKEN PR open as a train's; no
 * job runs PR code with a write token or a secret. */

/** A speculative stacked PR: a `train/` head, a manifest with `onto`, no `land`. Pure. */
/** Minutes an open train/ PR may lack `train` or `land` before the build closes it stale (#7254 row 3): openTrain
 *  labels it in the very next call, so anything older is an orphan of a failed label POST (or a removed label). */
export const UNLABELED_TRAIN_MIN = 10;
/** Why an open non-stack train/ PR is an unlabeled orphan to close stale, else "". An unreadable age keeps it. Pure. */
export function unlabeledTrain(p, now) {
  const names = labelNames(p?.labels);
  const missing = [TRAIN_LABEL, "land"].filter((n) => !names.includes(n));
  const at = Date.parse(p?.created_at || "");
  if (!missing.length || !Number.isFinite(at) || now - at <= UNLABELED_TRAIN_MIN * 60_000) return "";
  return `an unlabeled train (no ${missing.map((n) => `\`${n}\``).join(" or ")} after ${Math.floor((now - at) / 60_000)} min): no gate runs on it, so it would wait forever`;
}

export function isStackPr(p) {
  return String(p?.head?.ref || "").startsWith(TRAIN_PREFIX) && !labelNames(p?.labels).includes("land") && Boolean(trainManifest(p?.body)?.onto);
}

/** Train N is red, or may be, right now: its CI check-run or newest ci.yml run ended other than success, a job of
 *  that run already failed, or a read failed. A speculative run is opened only when this is false. */
function trainRedNow(request, t) {
  const sha = String(t?.head?.sha || "").toLowerCase();
  const runs = request(`commits/${sha}/check-runs?check_name=CI&per_page=20`);
  if (runs.error) return `its CI check is unreadable (${runs.error})`;
  const ci = (runs.json?.check_runs || []).find((r) => r.app?.slug === "github-actions");
  if (ci?.status === "completed") return ci.conclusion === "success" ? "" : `CI ${ci.conclusion}`;
  const wr = request(`actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`);
  if (wr.error) return `its CI run is unreadable (${wr.error})`;
  const list = (wr.json?.workflow_runs || []).filter((r) => r && Number.isFinite(Number(r.id)));
  if (!list.length) return "";
  const run = list.reduce((a, b) => (Number(b.id) > Number(a.id) ? b : a));
  if (run.status === "completed" && run.conclusion !== "success") return `its CI run ended ${run.conclusion}`;
  const jobs = request(`actions/runs/${run.id}/jobs?per_page=100`);
  if (jobs.error) return `its CI jobs are unreadable (${jobs.error})`;
  const bad = (jobs.json?.jobs || []).filter((j) => ["failure", "timed_out", "cancelled"].includes(j?.conclusion));
  return bad.length ? `CI job ${bad[0].name} ${bad[0].conclusion}` : "";
}

/** Open the speculative PR for the stacked fold `x` ({ sha, base }) on running train `running`, unless N is red. */
function openSpec({ request, cwd, now, log, running, x, cars, failed = [] }) {
  const red = trainRedNow(request, running);
  if (red) { log(`  no speculative CI for the stack on #${running.number}: ${red}`); return null; }
  const note = `Two trains in flight (#6584), SPECULATIVE CI: stacked on \`${x.base.slice(0, 12)}\`, the head of open train #${running.number}. No \`land\` until #${running.number} merges; then the build adds it and this run's CI is the one the gate reads.`;
  const o = openTrain({ request, cwd, now, head: x.sha, base: x.base, cars, note, onto: running.number, failed });
  log(o.error ? `  (speculative PR not opened: ${o.error})` : `  opened speculative #${o.number} for the stack on #${running.number}: its CI runs now`);
  return o.error ? null : o;
}

/** Close a speculative PR and delete its branch (restack, rebase, drop, or an orphan). */
function closeSpec(request, log, p, why) {
  const body = `${p.body || ""}\n<!-- merge-train-result ${JSON.stringify({ outcome: "stale", why: `speculative stack closed: ${why}` })} -->`;
  const r = request(`pulls/${p.number}`, { method: "PATCH", body: { body, state: "closed" } });
  if (r.error) { log(`  (speculative #${p.number} not closed: ${r.error})`); return; }
  const d = request(`git/refs/heads/${p.head.ref}`, { method: "DELETE" });
  log(`  closed speculative #${p.number}: ${why}${d.error ? ` (branch not deleted: ${d.error})` : ""}`);
}

/** The train/ and train-next/ branch names on the remote (`git/matching-refs`); [] when unreadable (logged). */
function listTrainRefs(request, log) {
  const out = [];
  for (const prefix of [TRAIN_PREFIX, STACK_PREFIX]) {
    const r = request(`git/matching-refs/heads/${prefix}`);
    // An unread train-next/ list is stackStep's to report (FALLBACK); either way nothing is swept this run.
    if (r.error) { if (prefix === TRAIN_PREFIX) log(`  (${prefix}* refs unread: ${r.error}; no branch sweep this run)`); return []; }
    for (const x of r.json || []) out.push(String(x?.ref || "").replace(/^refs\/heads\//, ""));
  }
  return out;
}

/** Branch cleanup (#6667 part 3; 7 closed trains' branches lingered 2026-11-19..25, one from a hand close): the
 *  train/ branches no open PR has as its head (merged, closed by the build or by hand, or a push whose PR never
 *  opened), and the train-next/ refs whose name does not parse (stackStep owns the rest). Car work is never lost: a
 *  train is a fold of car heads that live on their own branches. `open`: the open pulls rows. Pure. */
export function strayTrainRefs({ refs, open }) {
  const heads = new Set((open || []).map((p) => String(p?.head?.ref || "")));
  return (refs || []).filter((r) => (r.startsWith(TRAIN_PREFIX) && !heads.has(r)) || (r.startsWith(STACK_PREFIX) && !parseStackRef(r)));
}

/** The open stacked refs (`git/matching-refs`), parsed. → { refs } or { error }. */
function listStacks(request) {
  const r = request(`git/matching-refs/heads/${STACK_PREFIX}`);
  if (r.error) return { error: `stacked trains: ${r.error}` };
  return { refs: (r.json || []).map((x) => ({ ...parseStackRef(x?.ref), sha: String(x?.object?.sha || "").toLowerCase() })).filter((x) => x.base && SHA.test(x.sha)) };
}

/** The one line a stacking failure logs (FALLBACK). Exported for the test. */
export const stackSkipped = (why) => `= merge-train stack skipped — ${why}: one train at a time this run`;

/** The stacked ref the build acts on first (one on the running head, else by name), then the rest. Pure. */
const pickStacks = (refs, runHead = "") => [...refs].sort((a, b) => (b.base === runHead) - (a.base === runHead) || a.ref.localeCompare(b.ref));

/** Read stacked ref `x` back and plan it (stackPlan): fetch it and the deploy branch, read its cars' pulls rows, its
 *  manifest (readStack), the tip, and with no train running each car's own trusted rows. Shared by the build
 *  (stackStep) and the screen (a rebase due, #6652 nit 2). → { stack, cars, tip, onTip, plan } | { degraded: why }
 *  (a read or fetch failed) | { invalid: why } (the ref is not a stack). Writes only git objects. */
async function readStackState({ request, git, x, running, carGate = null }) {
  for (const spec of [`+refs/heads/${x.ref}:refs/remotes/origin/${x.ref}`, `+refs/heads/${DEPLOY}:refs/remotes/origin/${DEPLOY}`]) {
    const f = git(["fetch", "--quiet", "--no-tags", "origin", spec]);
    if (f.status !== 0) return { degraded: `fetch ${spec.split(":")[0].slice(1)}: ${String(f.stderr || "").trim()}` };
  }
  const cars = new Map();
  for (const pr of x.prs) {
    const q = request(`pulls/${pr}`);
    if (q.error) return { degraded: `pulls/${pr}: ${q.error}` };
    if (q.json && deployDestinationIssue(q.json) === DESTINATION_UNREADABLE) return { degraded: `pulls/${pr}: ${DESTINATION_UNREADABLE}` };
    cars.set(pr, q.json);
  }
  const stack = readStack({ base: x.base, head: x.sha, prs: x.prs, refOf: (n) => cars.get(n)?.head?.ref, git });
  if (stack.error) return { invalid: stack.error };
  const tipR = request(`branches/${encodeURIComponent(DEPLOY)}`);
  const tip = String(tipR.json?.commit?.sha || "").toLowerCase();
  if (!tip) return { degraded: `deploy tip: ${tipR.error || "no sha"}` };
  const onTip = git(["merge-base", "--is-ancestor", x.base, tip]).status === 0;
  const bad = new Map();
  if (!running) {
    const gateOf = carGate || (await import("./merge-gate.mjs").then(({ evaluate }) => (pr, sha) => evaluate({ pr, sha, request, trusted: true, forTrainCar: true })));
    for (const c of stack.cars) {
      const p = cars.get(c.pr);
      if (!p || p.merged_at || String(p.head?.sha || "").toLowerCase() !== c.head) continue;
      const v = carVerdict(gateOf(c.pr, c.head), c.head);
      if (!v.ok) bad.set(c.pr, v.why);
    }
  }
  return { stack, cars, tip, onTip, plan: stackPlan({ stack, running, onTip, cars, bad }) };
}

/** How long a due rebase may wait for its screen before the build logs `= merge-train error` (#6652 review nit 3):
 *  three land.yml sweeps at its :07/:37 cron. A screen of the fold normally lands at the first sweep after N closes. */
export const REBASE_WAIT_MAX_MIN = 90;

/** When the due rebase started waiting: N's close (the closed train PR whose head is the stack's base, read with
 *  `commits/<base>/pulls`), else the stacked fold's own commit time (earlier, so it errs toward the error line). ms. */
function rebaseWaitSince({ request, git, x }) {
  const r = request(`commits/${x.base}/pulls?per_page=100`);
  const n = (r.json || []).find((p) => String(p?.head?.sha || "").toLowerCase() === x.base && p.closed_at);
  if (n) return Date.parse(n.closed_at);
  return Number(String(git(["log", "-1", "--format=%ct", x.sha]).stdout || "").trim()) * 1000;
}

/** Jobs of the newest ci.yml run on `sha`. No run → { jobs: [] }. Unreadable → { error }. */
function ciJobs(request, sha) {
  const wr = request(`actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`);
  if (wr.error) return { error: wr.error };
  const list = (wr.json?.workflow_runs || []).filter((r) => r && Number.isFinite(Number(r.id)));
  if (!list.length) return { jobs: [] };
  const run = list.reduce((a, b) => (Number(b.id) > Number(a.id) ? b : a));
  const jobs = request(`actions/runs/${run.id}/jobs?per_page=100`);
  if (jobs.error) return { error: jobs.error };
  return { jobs: Array.isArray(jobs.json?.jobs) ? jobs.json.jobs : [] };
}

/** A ready `land` car that is in neither train N nor the stacked ref. Pure. */
function lateCandidate(rows, running, stackPrs) {
  const under = new Set([...(trainManifest(running?.body)?.cars || []).map((c) => c.pr), ...(stackPrs || [])]);
  return carCandidates(rows).cars.some((c) => !under.has(c.pr));
}

/** planTrain's `onto` for a fold on the stacked head: N's cars and the stack's cars are already aboard. */
function joinOnto({ running, stack, stackHead }) {
  const head = String(stackHead || "").toLowerCase();
  if (!SHA.test(head)) return null;
  const aboard = [], seen = new Set();
  for (const c of [...(trainManifest(running?.body)?.cars || []), ...(stack?.cars || [])]) {
    const pr = Number(c?.pr), h = String(c?.head || "").toLowerCase();
    if (!Number.isInteger(pr) || pr < 1 || !SHA.test(h) || seen.has(pr)) continue;
    seen.add(pr);
    aboard.push({ pr, head: h, ref: String(c.ref || "") });
  }
  if (!aboard.length) return null;
  return { number: running.number, head: { sha: head }, body: renderManifest({ base: head, cars: aboard }) };
}

/** While N runs and the stack is intact, fold screen-acceptable late cars into it (#8583 A5). null: nothing new,
 *  the caller waits as before. Selected legs that have started are not cancelled; those cars are the next fold. */
async function absorbLate({ request, cwd, log, running, now, x, stack, cars, spec, screenFile, carGate }) {
  if (screenFile == null || !running) return null;
  let text = null;
  try { text = fs.readFileSync(screenFile, "utf8"); } catch { return null; }
  const s = readScreen(text);
  const ref = s?.join || s?.next;
  if (!s || !ref || ref !== x.ref || s.onto?.pr !== running.number || s.onto?.head !== x.base || s.tip !== x.sha) return null;
  const onto = joinOnto({ running, stack, stackHead: x.sha });
  if (!onto) return null;
  const plan = await planTrain({ request, cwd, now, log, onto, carGate, bisect: false, acceptFor: () => screenAccept(s), lane: s.lane || 0, order: screenOrder(s) });
  if (plan.error) { log(`  (late car not folded: ${plan.error})`); return null; }
  const who = (cs) => cs.map((c) => `#${c.pr}`).join(",");
  const waiting = (tail) => ({ code: 0, msg: `= merge-train waiting — train #${running.number} is still running; ${who(stack.cars)} stacked on it (${x.ref}${spec ? `, speculative #${spec.number}` : ""}); ${tail}` });
  if (plan.lane) return waiting(`#${plan.lane} boards the next fold (a broad car rides alone)`);
  if (!plan.cars.length) return null;
  const jr = ciJobs(request, x.sha);
  const legs = Boolean(jr.error) || selectedLegsStarted(jr.jobs);
  const decision = stackPlan({ stack, running, onTip: false, cars, extra: plan.cars, legsStarted: legs || stack.cars.length + plan.cars.length > TRAIN_BASE });
  if (decision.act === "wait" && decision.next?.length) return waiting(`${who(decision.next)} ${decision.next.length === 1 ? "boards" : "board"} the next fold (${legs || jr.error ? "selected legs have started" : "the stack is full"})`);
  if (decision.act !== "restack" || decision.keep.length <= stack.cars.length) return null;
  const git = gitIn(cwd);
  const f = foldCars({ base: x.base, cars: decision.keep, cwd, git });
  if (f.error || f.cars.length <= stack.cars.length) return null;
  const refNew = stackRef(x.base, f.cars);
  const push = git(["push", "--quiet", "origin", `${f.head}:refs/heads/${refNew}`], { timeout: 300_000 });
  if (push.status !== 0) return { code: 0, msg: stackSkipped(`push ${refNew}: ${String(push.stderr || "").trim().split("\n")[0]}`) };
  if (spec) closeSpec(request, log, spec, `the stack was restacked (${decision.why})`);
  if (refNew !== x.ref) {
    const d = request(`git/refs/heads/${x.ref}`, { method: "DELETE" });
    if (d.error) log(`  (old stack ${x.ref} not deleted: ${d.error})`);
  }
  openSpec({ request, cwd, now, log, running, x: { sha: f.head, base: x.base }, cars: f.cars });
  return { code: 0, msg: `= merge-train restacked ${who(f.cars)} on train #${running.number} (${decision.why})` };
}

/** Why the screen file is not the due rebase's (the artifact the error line names). Pure. */
function screenMiss(s, screenFile, ref, tip) {
  if (!s) return `no valid screen verdict at ${screenFile || "(no path)"}`;
  if (s.skip) return `the screen skipped (${s.skip})`;
  if (s.rebase !== ref) return `the screen measured ${s.rebase ? s.rebase : s.stack ? `a fold stacked on #${s.stack.pr}` : `a plain fold onto ${s.tip.slice(0, 8)}`}, not ${ref}`;
  return `the screen measured the fold onto ${s.tip.slice(0, 8)}, the tip is ${tip.slice(0, 8)}`;
}

/** The build's stacked-train step (stackPlan, then act). null: no stack is left and the build goes on as before;
 *  { code, msg }: this run is done; { degraded }: stacking failed (a refs read, a fetch, a car read), logged once, and
 *  the build goes on exactly as with ONE train at a time (FALLBACK: a LAND_TOKEN that may not create train-next/*, or
 *  any other stacking error, never fails the run, the open train or its merge). */
async function stackStep({ request, cwd, log, running, now, carGate = null, open = [], screenFile = null }) {
  const degraded = (why) => { log(stackSkipped(why)); return { degraded: true }; };
  const ls = listStacks(request);
  if (ls.error) return degraded(ls.error);
  const specs = open.filter(isStackPr);
  if (!ls.refs.length) { for (const p of specs) closeSpec(request, log, p, "no stacked train is left"); return null; }
  const git = gitIn(cwd);
  const del = (x) => request(`git/refs/heads/${x.ref}`, { method: "DELETE" });
  const runHead = String(running?.head?.sha || "").toLowerCase();
  const [x, ...extra] = pickStacks(ls.refs, runHead);
  for (const e of extra) { del(e); log(`  deleted ${e.ref}: one stacked train at a time`); }
  // The speculative PR of this very fold (SPECULATIVE CI); any other is an orphan.
  const spec = specs.find((p) => String(p.head?.sha || "").toLowerCase() === x.sha && trainManifest(p.body)?.base === x.base) || null;
  for (const p of specs) if (p !== spec) closeSpec(request, log, p, `its fold is not the stacked train ${x.ref}`);
  const sr = await readStackState({ request, git, x, running, carGate });
  if (sr.degraded) return degraded(sr.degraded);
  if (sr.invalid) { del(x); log(`= merge-train dropped ${x.ref}: ${sr.invalid}`); return null; }
  const { stack, tip, onTip, plan } = sr;
  const names = (cs) => cs.map((c) => `#${c.pr}`).join(",");
  // No speculative PR is opened while waiting: one per stacked ref, at the push that made it (cost bound).
  // #6652 nit 2: with --screen-file a rebase rides only on a screen of that very fold onto this tip (the screen job
  // measures it the run after N closes); the stack and its cars wait one run, never an unscreened train.
  let accept = null;
  if (plan.act === "rebase" && screenFile !== null) {
    let text = null;
    try { text = fs.readFileSync(screenFile, "utf8"); } catch { /* missing: wait */ }
    const s = readScreen(text);
    if (!s || s.rebase !== x.ref || s.tip !== tip) {
      if (spec) closeSpec(request, log, spec, `the stack rebases onto the tip (${plan.why})`);
      const short = `${x.ref.slice(0, STACK_PREFIX.length + 12)}…`;
      const since = rebaseWaitSince({ request, git, x });
      const min = Math.floor((now - since) / 60_000);
      // A broken screen job must not wedge the stack silently: past the bound the line is an error the watcher greps.
      if (Number.isFinite(min) && min > REBASE_WAIT_MAX_MIN) return { code: 0, msg: `= merge-train error — ${names(stack.cars)} (${short}) has waited ${min} min (over ${REBASE_WAIT_MAX_MIN}) to rebase onto the tip ${tip.slice(0, 8)}: ${screenMiss(s, screenFile, x.ref, tip)}; is the train-screen job failing?` };
      return { code: 0, msg: `= merge-train waiting — ${names(stack.cars)} (${short}) rebase onto the tip ${tip.slice(0, 8)} once a screen measures that fold (${plan.why})` };
    }
    accept = screenAccept(s);
  }
  if (plan.act === "wait") {
    const late = await absorbLate({ request, cwd, log, running, now, x, stack, cars: sr.cars, spec, screenFile, carGate });
    if (late) return late;
    return { code: 0, msg: `= merge-train waiting — train #${running.number} is still running; ${names(stack.cars)} stacked on it (${x.ref}${spec ? `, speculative #${spec.number}` : ""})` };
  }
  if (spec && plan.act !== "promote") closeSpec(request, log, spec, `the stack was ${plan.act === "drop" ? "dropped" : plan.act === "restack" ? "restacked" : "rebased onto the tip"} (${plan.why})`);
  if (plan.act === "drop") { del(x); log(`= merge-train dropped ${x.ref}: ${plan.why}`); return null; }
  if (plan.act === "restack") {
    const f = foldCars({ base: x.base, cars: plan.keep, cwd, git });
    if (f.error || !f.cars.length) { del(x); log(`= merge-train dropped ${x.ref}: ${f.error || "no car folds"}`); return null; }
    const ref = stackRef(x.base, f.cars);
    const push = git(["push", "--quiet", "origin", `${f.head}:refs/heads/${ref}`], { timeout: 300_000 });
    if (push.status !== 0) return { code: 0, msg: stackSkipped(`push ${ref}: ${String(push.stderr || "").trim().split("\n")[0]}`) };
    if (ref !== x.ref) del(x);
    openSpec({ request, cwd, now, log, running, x: { sha: f.head, base: x.base }, cars: f.cars });
    return { code: 0, msg: `= merge-train restacked ${names(f.cars)} on train #${running.number} (${plan.why})` };
  }
  if (plan.act === "promote" && spec) {
    // SPECULATIVE CI: the stack's own PR becomes the train. `land` first, so a failed body edit still leaves a train
    // (a `land` PR is never isStackPr); the gate then reads the CI this PR already ran on this head.
    const lab = request(`issues/${spec.number}/labels`, { method: "POST", body: { labels: ["land", TRAIN_LABEL] } });
    if (lab.error) return { code: 1, msg: `= merge-train error — labels on speculative #${spec.number}: ${lab.error}` };
    const body = `${String(spec.body || "").replace(TRAIN_MARK, renderManifest({ base: x.base, cars: stack.cars, failed: trainManifest(spec.body)?.failed }))}\n\nPromoted by the build: the train under it merged, so \`land\` is on and the gate reads the CI this PR already ran.`;
    const ed = request(`pulls/${spec.number}`, { method: "PATCH", body: { title: `merge train: ${stack.cars.map((c) => `#${c.pr}`).join(" ")}`, body } });
    if (ed.error) log(`  (body of #${spec.number} not rewritten: ${ed.error}; its manifest still names the cars and base)`);
    del(x);
    return { code: 0, msg: `= merge-train promoted #${spec.number} — ${names(stack.cars)} (${plan.why}; its CI already ran on this head)` };
  }
  let head = x.sha, base = x.base, kept = stack.cars, dropped = [];
  if (plan.act === "rebase") {
    const f = foldCars({ base: tip, cars: plan.keep, cwd, git, accept });
    if (f.error || !f.cars.length) { del(x); log(`= merge-train dropped ${x.ref}: ${f.error || "no car folds onto the tip"}`); return null; }
    ({ head, cars: kept, dropped } = f); base = tip;
  }
  const rebased = plan.act === "rebase" && !onTip;
  const note = plan.act === "promote"
    ? `Two trains in flight (#6584): built on \`${x.base.slice(0, 12)}\`, the head of the train before it, while that one ran CI; promoted once it merged.`
    : `Two trains in flight (#6584): stacked on \`${x.base.slice(0, 12)}\`, rebuilt on the tip because ${plan.why}.`;
  // The train under it just closed (rebase) or merged (promote): the specs a red close recorded ride this one.
  const closed = listPulls(request, "closed", { since: now - HISTORY_H * 3600_000 });
  const failed = closed.error ? [] : carriedFailed(pastTrains(closed.rows));
  if (closed.error) log(`  (closed trains unread: ${closed.error}; no failed specs carried)`);
  const o = openTrain({ request, cwd, now, head, base, cars: kept, dropped, rebased, note, failed });
  if (o.error) return { code: 1, msg: `= merge-train error — ${o.error}` };
  postExclusions({ request, train: o.number, dropped, log });
  del(x);
  return { code: 0, msg: `= merge-train opened #${o.number} — ${plan.act === "promote" ? "promoted" : rebased ? "rebased" : "rebuilt"} ${names(kept)} (${plan.why})` };
}

const USAGE = `usage: node tools/ci/merge-train.mjs --plan|--screen --out <file>|--build [--screen-file <file>] [--max <n>]
  --ratchet-base <base>  print the base ci.yml's ratchet step diffs a train PR against (TRAIN_REF, TRAIN_BODY env)
  --plan   print the next train from live GitHub state (cars, dropped with why, bisect cap); writes nothing but git objects
  --screen land.yml's train-screen job (read-only token): fold the next train's candidates onto the tip, run merge-gate's
           ratchetsOnMerge on each cumulative fold (PR code), write the per-car verdicts to <file>
  --memo <file>  with --screen: the last screen's file; a fold it measured green (same screener commit, tip, parent
           tree, tree and car head) is not measured again
  --screen-file  with --build: only cars that file measured green at their head, on the same fold (its parent and
           merge trees), ride; a missing or invalid file
           opens no train (exit 1). Without the flag the build is unscreened.
  --build  land.yml's train job: close a finished train (red or stale), else push train/<stamp> and open its PR with
           \`land\` + \`${TRAIN_LABEL}\` (needs GH_TOKEN = LAND_TOKEN so CI runs on it). One open train PR at a time; while
           it runs, the next is pushed as a bare train-next/ ref on its head and opened once it merges (#6584).`;

/** The failed spec files of a red train's CI run: its junit artifacts (`spec-timings-junit-*`, uploaded `always()`),
 *  read by the deploy branch's junit-failed.mjs as a subprocess (no import: the gate closure is unchanged). [] on any
 *  error: a list we cannot read rides nothing, the close itself is unchanged. */
export function junitFailedOfRun(runId, { cwd = ROOT, spawn = spawnSync } = {}) {
  return withRunJunit(runId, { cwd, spawn }, (dir) => {
    const out = [];
    for (const a of fs.readdirSync(dir)) {
      const r = spawn(process.execPath, [path.join(cwd, "tools/ci/junit-failed.mjs"), path.join(dir, a)], { cwd, encoding: "utf8", timeout: 60_000 });
      if (r.status === 0) out.push(...String(r.stdout || "").split("\n"));
    }
    return cleanFailed(out);
  });
}
/** A run's junit artifacts (`spec-timings-junit-*`) downloaded to a temp dir, `read(dir)`'s result, the dir removed.
 *  [] on a bad id, a failed download or a throw. One gh spawn for both junit readers. */
function withRunJunit(runId, { cwd = ROOT, spawn = spawnSync } = {}, read) {
  if (!/^\d+$/.test(String(runId))) return [];
  const tmp = process.env.RUNNER_TEMP || path.join(cwd, "artifacts", "tmp");
  let dir = "";
  try { fs.mkdirSync(tmp, { recursive: true }); dir = fs.mkdtempSync(path.join(tmp, "train-junit-")); } catch { return []; }
  try {
    const dl = spawn("gh", ["run", "download", String(runId), "--repo", REPO, "--pattern", "spec-timings-junit-*", "--dir", dir], { cwd, encoding: "utf8", timeout: 180_000 });
    return dl.status !== 0 ? [] : read(dir);
  } catch { return []; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** The failed test ids of a red run (`tests/specs/<id>.spec.js › <name>`): its junit artifacts, parsed here
 *  (failedTestsOf). [] on any error: a probe then judges at spec level, as before (#13662). */
export function junitFailedTestsOfRun(runId, o = {}) {
  return cleanFailedTests(junitTestsOfRun(runId, o)?.failed);
}
/** A run's { failed, passed } test ids (testsOf over its junit artifacts), or null when unread. */
export function junitTestsOfRun(runId, { cwd = ROOT, spawn = spawnSync } = {}) {
  const got = withRunJunit(runId, { cwd, spawn }, (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith("junit.xml")).map((f) => testsOf(fs.readFileSync(path.join(dir, String(f)), "utf8"))));
  return got.length ? { failed: got.flatMap((g) => g.failed), passed: got.flatMap((g) => g.passed) } : null;
}

/** The red train run's failed specs (FAILED SPECS RIDE ON): the newest ci.yml run on its head, read when the build
 *  had no run in hand. Never throws; [] when unread. */
function redRunFailed({ request, sha, ciRun, runFailed, log }) {
  let run = ciRun;
  if (!run) {
    const wr = request(`actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`);
    run = wr.error ? null : newestRun(wr.json);
  }
  if (!run?.id) return [];
  let failed = [];
  try { failed = cleanFailed(runFailed(run.id)); } catch (e) { log(`  (failed specs of run ${run.id} unread: ${e.message})`); }
  if (failed.length) log(`  run ${run.id} failed ${failed.length} spec(s); they ride the next trains: ${failed.join(" ")}`);
  return failed;
}

/** The red train run's failed test ids, for its SUSPECT PROBES (#13662): only these frame a car. Never throws. */
export function redRunTests({ request, sha, ciRun, runFailedTests, log = () => {} }) {
  let run = ciRun;
  if (!run) {
    const wr = request(`actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`);
    run = wr.error ? null : newestRun(wr.json);
  }
  if (!run?.id) return [];
  try { return cleanFailedTests(runFailedTests(run.id)); } catch (e) { log(`  (failed tests of run ${run.id} unread: ${e.message})`); return []; }
}

/** One Actions job's log text through `gh api` (follows the redirect); "" on any error, which it LOGS.
 *  TOKEN (row G, #9340): the build exports GH_TOKEN=LAND_TOKEN, a PAT with no Actions permission, so every log read
 *  failed and fail-fast skipped every red job unseen (#9295: "still running" 66 s after its first failure). land.yml
 *  passes the workflow token (actions: read) as APEX_LOG_TOKEN; it wins over GH_TOKEN for this one read. */
export function ghJobLog(id, { spawn = spawnSync, env = process.env, log = (s) => console.log(s) } = {}) {
  if (!/^\d+$/.test(String(id))) return "";
  const childEnv = env.APEX_LOG_TOKEN ? { ...env, GH_TOKEN: env.APEX_LOG_TOKEN } : env;
  const route = `repos/${REPO}/actions/jobs/${id}/logs`;
  // ESCAPES (#9628): the runner's gh refuses output holding terminal escape sequences ("pass
  // --allow-escape-sequences"), and job logs carry ANSI colour. An older gh (2.89) has no such flag and would fail on
  // an unknown one, so the flag rides only a retry after this gh's own refusal named it.
  let r;
  for (const args of [["api", route], ["api", "--allow-escape-sequences", route]]) {
    r = spawn("gh", args, { encoding: "utf8", timeout: 120_000, maxBuffer: 64 << 20, env: childEnv });
    if (r.status === 0 || !/--allow-escape-sequences/.test(String(r.stderr || ""))) break;
  }
  if (r.status === 0) return stripAnsi(String(r.stdout || ""));
  log(`  (job ${id} log unread: ${String(r.stderr || r.error?.code || `exit ${r.status}`).trim().split("\n")[0]})`);
  return "";
}

/** A log's text without terminal escapes (CSI colour/cursor codes and OSC sequences), so the line-anchored parsers
 *  (toolingFails, failFastJob) see `FAIL  …` at the start of a coloured line. */
export function stripAnsi(s) {
  return String(s || "").replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
}

/** NOT THE CARS' RED, the reads behind classifyRed: the red run's failed jobs (at most 6) and their tooling blocks, the
 *  newest closed train, and the failing tests on the base (tipCheck = runTipGate with the failed files). Never throws;
 *  null keeps the red. */
function redCauseOf({ request, sha, ciRun, base, specs, cwd, now, tipCheck, jobLog, log, quarantine = () => new Set(), seen = {} }) {
  try {
    let run = ciRun;
    if (!run) { const wr = request(`actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`); run = wr.error ? null : newestRun(wr.json); }
    if (!run?.id) return null;
    const j = request(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
    const bad = causeJobs(j.json?.jobs);
    if (j.error || !bad.length) return null;
    if (infraOnly(bad)) { const c = { cause: "infra", sig: [], why: `every failed job failed in a set-up step (${bad.map((b) => b.name).slice(0, 3).join(", ")}): no test ran` }; log(`  red run ${run.id}: ${c.why}`); return c; }
    if (bad.length > 6) return null;
    let prevRead = false, prev = null;
    const prevTrain = () => {
      if (!prevRead) { prevRead = true; const closed = listPulls(request, "closed", { since: now - HISTORY_H * 3600_000 }); prev = closed.error ? null : pastTrains(closed.rows).sort((a, b) => Date.parse(b.closed) - Date.parse(a.closed))[0] || null; }
      return prev;
    };
    const logs = bad.map((b) => jobLog(b.id));
    // BLIND (#9628): every failed job's log unread (jobLog's "" is its error, logged per job) means no cause can be
    // read. Say it once, loudly, and record it on the train body, never a silent fall-through to a full bisect. No
    // second source: the unit (tooling) jobs upload no junit; junitFailedOfRun reads the spec legs only.
    if (logs.every((t) => !String(t || "").trim())) {
      seen.blind = `${logs.length}/${bad.length}`;
      log(`  red run ${run.id}: red cause BLIND: ${seen.blind} job logs unread (${bad.map((b) => b.name).slice(0, 3).join(", ")}); the red stands`);
    }
    seen.units =cleanSig(logs.flatMap((t) => [...toolingFails(t).keys()])); // TARGETED SUSPECT: the failing unit files
    seen.named = namedPaths(logs); // NAMED SUSPECTS: the paths their failure output prints
    if (specs.length) { // QUARANTINE-AWARE CAUSE (#8075 row 4): a red only quarantined specs explain
      const q = quarantineCause({ specs, logs, quarantine: quarantine(), prev: prevTrain() });
      log(q ? `  red run ${run.id}: ${q.why}` : `  red run ${run.id}: a failed spec is not quarantined, or a failed job is not a quarantined spec's`);
      return q;
    }
    const fails = new Map();
    for (const text of logs) {
      const f = toolingFails(text);
      if (!f.size) return null;
      for (const [k, v] of f) fails.set(k, v);
    }
    prevTrain();
    const tipNames = (tests) => { const g = tipCheck({ sha: base, base: DEPLOY, root: cwd, tests }); return g?.error ? null : g.state === "code-red" ? g.jobs || [] : []; };
    const c = classifyRed({ fails, specs, prev, tipNames });
    log(c ? `  red run ${run.id}: ${c.why}` : `  red run ${run.id}: a car's red (${[...fails.keys()].join(" ")})`);
    return c;
  } catch (e) { log(`  (red cause unread: ${String(e?.message || e).split("\n")[0]}; the red stands)`); return null; }
}

/** CULPRIT COMMENT (#8075 row 6): the first failure of a red train, for the comment on each car PR — the first failed
 *  job of the newest ci.yml run on the head, its first failing unit test (tooling-fast block) or else the first failed
 *  spec, and the run link; a red with no failed job (a gate red) names the gate's line. Never throws. → text. */
export function firstFailure({ request, sha, ciRun = null, failed = [], jobLog, gateWhy = "" }) {
  try {
    let run = ciRun;
    if (!run) { const wr = request(`actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`); run = wr.error ? null : newestRun(wr.json); }
    const link = run?.id ? (String(run.html_url || "").startsWith("https://github.com/") ? run.html_url : `https://github.com/${REPO}/actions/runs/${run.id}`) : "";
    const j = run?.id ? request(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`) : { error: "no run" };
    const bad = j.error ? null : (j.json?.jobs || []).find((x) => ["failure", "timed_out"].includes(x?.conclusion));
    if (!bad) return gateWhy ? `the gate: ${String(gateWhy).slice(0, 300)}` : link ? `no failed job read; run ${link}` : "no failed job read";
    const f = toolingFails(jobLog(bad.id));
    const [file, v] = f.size ? [...f][0] : [failed[0] || "", null];
    const test = file ? ` — \`${file}\`${v?.names?.[0] ? ` (${String(v.names[0]).slice(0, 160)})` : ""}` : "";
    return `job \`${String(bad.name || "").slice(0, 120)}\` (${bad.conclusion})${test}${link ? ` — run ${link}` : ""}`;
  } catch (e) { return `unread (${String(e?.message || e).split("\n")[0]})`; }
}

/** One open train's live state, read the way the build judges it: its cars, its CI check and run (a cancelled run's
 *  jobs, a running run's fail-fast job), its `gate` status, and trainDisposition's verdict `d`. The build acts on `d`;
 *  the screen reads it to see a train that is certain to close (EARLY SCREEN, #8353 row 3). GitHub reads only. */
export async function readTrainState(t, { request = api, now = Date.now(), log = (s) => void s, carGate = null, jobLog = ghJobLog, quarantine = () => new Set() } = {}) {
  const m = trainManifest(t.body);
  const cars = new Map(), unread = [];
  for (const c of m?.cars || []) { const r = request(`pulls/${c.pr}`); if (r.error) unread.push({ pr: c.pr, error: r.error }); else cars.set(c.pr, r.json); }
  const runs = request(`commits/${t.head.sha}/check-runs?check_name=CI&per_page=20`);
  const ci = (runs.json?.check_runs || []).find((r) => r.app?.slug === "github-actions");
  const ciConclusion = ci?.status === "completed" ? ci.conclusion : "";
  let ciRun = null, cancellation = null, runNote = "";
  if (!ciConclusion || ciConclusion === "cancelled") {
    const wr = request(`actions/workflows/ci.yml/runs?head_sha=${t.head.sha}&per_page=20`);
    if (wr.error) runNote = ` (its CI run could not be read: ${wr.error})`;
    else {
      ciRun = newestRun(wr.json);
      if (ciRun?.status === "completed" && ciRun.conclusion === "cancelled") cancellation = cancelledJobs(ciRun, request);
    }
  }
  let early = null;
  if (!ciConclusion && ciRun?.id && ciRun.status !== "completed") {
    const jr = request(`actions/runs/${ciRun.id}/jobs?filter=latest&per_page=100`);
    if (!jr.error) { try { early = failFastJob({ jobs: jr.json?.jobs || [], jobLog, quarantine: quarantine() }); } catch (e) { log(`  (fail-fast read of run ${ciRun.id} failed: ${String(e?.message || e).split("\n")[0]}; the train waits for its run)`); } }
    const job = early && (jr.json?.jobs || []).find((j) => j?.name === early.name);
    if (job && (job.steps || []).some((x) => JUNIT_STEP.test(String(x?.name || "")))) {   // FAIL-FAST WAITS FOR ITS JUNIT
      const ar = request(`actions/runs/${ciRun.id}/artifacts?per_page=100`);
      const wait = junitPending({ job, artifacts: ar.error ? null : ar.json?.artifacts || [], now });
      if (wait) { log(`  fail-fast held: ${wait}`); early = null; }
    }
  }
  const g = gateStatus(t.head.sha, request);
  const orphan = unlabeledTrain(t, now);
  // ONE CAR'S OWN REFUSAL (#8353 row 6): read the cars' own rows only when nothing but the car rows refused.
  const carRefusals = !orphan && m && g.state === "failure" && carRowsOnly(g.why)
    ? carRefusalsOf({ manifest: m, cars, gateOf: carGate || (await import("./merge-gate.mjs").then(({ evaluate }) => (pr, sha) => evaluate({ pr, sha, request, trusted: true, forTrainCar: true }))) }) : [];
  const d = orphan ? { close: true, outcome: "stale", why: orphan }
    : trainDisposition({ manifest: m, cars, ciConclusion, gate: g.state, gateWhy: g.why, ciRun, cancellation, unread, early, carRefusals, stuck: g.state === "success" ? stuckInputs(t, g, request, now) : null,
      pending: ciConclusion === "success" && (g.state === "pending" || (g.state === "" && !g.error) || (g.state === "failure" && outdatedGate({ why: g.why, gateAt: g.at, ciAt: Date.parse(ci?.completed_at || "") }))) ? pendingInputs(t, g, ci, request, now) : null });
  return { m, cars, ciConclusion, ciRun, runNote, g, d };
}

/** BUILD ERRORS NAME THEIR CALL (train-403, 2026-12-08: runs 48132268831 and 48134785725 logged only
 *  `= merge-train error — HTTP 403`). Wraps `request` so a failed call's error reads `<METHOD> <path>: HTTP <status> —
 *  <GitHub message>`; `limited` holds the route of the last rate-limited reply (isRateLimit). Pure apart from `request`. */
export function namedRequest(request) {
  const seen = { limited: "" };
  const wrapped = (pathQs, opts = {}) => {
    const r = request(pathQs, opts);
    if (!r?.error) return r;
    const route = `${String(opts?.method || "GET").toUpperCase()} ${String(pathQs).replace(/\?.*$/, "")}`;
    if (isRateLimit(r)) seen.limited = route;
    return { ...r, error: `${route}: ${r.error}${r.message ? ` — ${r.message}` : ""}` };
  };
  return { request: wrapped, seen };
}

/** READS OFF LAND_TOKEN (#9503 rec 2, 2026-12-08 18:36-19:29Z: every build failed with HTTP 403 because LAND_TOKEN,
 *  Bryce's user PAT, shares its 5,000/h REST quota with every agent session). `readToken` (land.yml's
 *  TRAIN_READ_TOKEN, the job's own GITHUB_TOKEN with its own per-repo quota) carries every GET; a write (push, PR
 *  create, labels, comments, ref deletes) keeps `request`'s own token, LAND_TOKEN, so its events still start workflows.
 *  A GET the read token is refused (403: a scope land.yml does not grant, or its own quota spent; 429) is asked once
 *  more on LAND_TOKEN, exactly as before this split. No read token (a local run): `request` unchanged. Pure. */
export function splitRequest(request, readToken) {
  if (!readToken) return request;
  return (pathQs, opts = {}) => {
    if (String(opts?.method || "GET").toUpperCase() !== "GET") return request(pathQs, opts);
    const r = request(pathQs, { ...opts, token: readToken });
    return r?.error && (r.status === 403 || r.status === 429) ? request(pathQs, opts) : r;
  };
}

/** The --build exit: an error line caused by a rate-limited call (its route in the line) is an idle, exit 0, not a
 *  red: the next scheduled run retries. Any other error, a permission 403 included, stays an error. Before that, a
 *  quota 403/429 is waited out once (github-api quotaWait: reset within QUOTA_WAIT_CAP_MS, one budget per build). */
export async function main(argv, opts = {}) {
  if (!argv.includes("--build")) return mainRun(argv, opts);
  const log = opts.log || console.log;
  const env = opts.env || process.env;
  const waiter = opts.quotaWait || quotaWaiter({ log: (s) => log(`= merge-train ${s}`) });
  const base = opts.request || api;
  const waiting = (pathQs, o = {}) => base(pathQs, { quotaWait: waiter, ...o });
  const { request, seen } = namedRequest(splitRequest(waiting, env.TRAIN_READ_TOKEN || ""));
  let idle = false;
  const gate = (line) => {
    const s = String(line);
    if (seen.limited && /^= merge-train error\b/.test(s) && s.includes(`${seen.limited}: HTTP`)) {
      idle = true;
      log(`= merge-train idle — rate-limited on ${seen.limited}; the next run retries (${s.replace(/^= merge-train error — /, "")})`);
      return;
    }
    log(line);
  };
  const code = await mainRun(argv, { ...opts, request, log: gate });
  return idle ? 0 : code;
}

async function mainRun(argv, { request = api, cwd = ROOT, log = console.log, now = Date.now(), tipCheck = runTipGate, carGate = null, runFailed = junitFailedOfRun, runFailedTests = junitFailedTestsOfRun, runTests = junitTestsOfRun, jobLog = ghJobLog, readQuarantineOf = readQuarantine } = {}) {
  // PARALLEL SCREEN (#10860): the screen's fan (--fold-fan) and its per-fold child (--fold-check); stdin JSON.
  if (argv.includes("--fold-check")) return foldCheckMain({ input: fs.readFileSync(0, "utf8"), log });
  if (argv.includes("--fold-fan")) {
    const { jobs = [], reds = [] } = JSON.parse(fs.readFileSync(0, "utf8"));
    log(`${FOLD_RESULT}${JSON.stringify(await fanFolds({ jobs, reds, cwd }))}`);
    return 0;
  }
  // ci.yml's ratchet step (#8239): TRAIN_REF/TRAIN_BODY are the event's head ref and body; prints the base to diff.
  const rb = argv.indexOf("--ratchet-base");
  if (rb >= 0) {
    const base = argv[rb + 1] || "", git = gitIn(cwd);
    const isAncestor = (a, b) => git(["merge-base", "--is-ancestor", a, b]).status === 0;
    log(trainRatchetBase({ ref: process.env.TRAIN_REF, body: process.env.TRAIN_BODY, base, isAncestor }));
    return 0;
  }
  if (argv.includes("--base-run-check")) { // base-run.yml, before it checks out the base: env SPECS, BASE_SHA, BASE_RUN
    const v = baseRunInputs({ specs: process.env.SPECS, base_sha: process.env.BASE_SHA, base_run: process.env.BASE_RUN, car_pr: process.env.CAR_PR || "", car_sha: process.env.CAR_SHA || "" });
    if (!v.ok) { log(`::error::base run refused — ${v.why}`); return 1; }
    const git = gitIn(cwd), sha = process.env.BASE_SHA;
    if (git(["merge-base", "--is-ancestor", sha, "HEAD"]).status !== 0) { log(`::error::base run refused — ${sha} is not on the deploy branch`); return 1; }
    if (v.car) { // SUSPECT PROBE: the head must be on that PR's own head ref (fetched here, read by the fold step)
      const ref = `refs/remotes/origin/pr/${v.car.pr}`;
      const f = git(["fetch", "--quiet", "--no-tags", "origin", `+refs/pull/${v.car.pr}/head:${ref}`]);
      if (f.status !== 0 || git(["merge-base", "--is-ancestor", v.car.head, ref]).status !== 0) { log(`::error::probe refused — ${v.car.head} is not on PR #${v.car.pr}'s head`); return 1; }
    }
    const gone = v.specs.filter((s) => git(["cat-file", "-e", `${sha}:${s}`]).status !== 0);
    if (gone.length) { log(`::error::base run refused — not in ${sha.slice(0, 8)}: ${gone.join(" ")}`); return 1; }
    log(`base run: ${v.specs.length} spec(s) at ${sha.slice(0, 8)} for ${process.env.BASE_RUN}`);
    return 0;
  }
  if (argv.includes("--help") || argv.includes("-h") || !(argv.includes("--plan") || argv.includes("--build") || argv.includes("--screen"))) { log(USAGE); return argv.includes("--help") || argv.includes("-h") ? 0 : 1; }
  const i = argv.indexOf("--max");
  const max = i >= 0 ? Math.max(1, Math.min(TRAIN_MAX, Number(argv[i + 1]) || TRAIN_MAX)) : TRAIN_MAX;
  const build = argv.includes("--build");
  const argOf = (k) => { const j = argv.indexOf(k); return j >= 0 ? argv[j + 1] || "" : null; };
  if (argv.includes("--screen") && !build) return screenMain({ argv, out: argOf("--out"), memoFile: argOf("--memo"), request, cwd, log, now, max, carGate, jobLog, readQuarantineOf, runFailed });
  const screenFile = argOf("--screen-file");
  // UNIT PROBES (#13839): the close loop reads the screen's `unitProbe` row; one read per build.
  let screenRead;
  const readScreenOnce = () => { if (screenRead === undefined) { let text = null; try { text = screenFile ? fs.readFileSync(screenFile, "utf8") : null; } catch { /* none */ } screenRead = readScreen(text); } return screenRead; };
  let q = null;
  const quarantine = () => (q ??= readQuarantineOf({ cwd, now }));
  let running = null, runNoteOf = "";
  if (build) {
    const open = listPulls(request, "open");
    if (open.error) { log(`= merge-train error — ${open.error}`); return 1; }
    for (const ref of strayTrainRefs({ refs: listTrainRefs(request, log), open: open.rows })) {
      const r = request(`git/refs/heads/${ref}`, { method: "DELETE" });
      log(r.error ? `  (stray ${ref} not deleted: ${r.error})` : `  deleted stray ${ref}: no open PR has it as its head`);
    }
    const trains = open.rows.filter((p) => String(p.head?.ref || "").startsWith(TRAIN_PREFIX) && !isStackPr(p));
    for (const t of trains) {
      const { m, cars, ciRun, runNote, g, d: d0 } = await readTrainState(t, { request, now, log, carGate, jobLog, quarantine });
      let d = d0;
      if (!d.close) {
        if (d.unreadable) log(`  train #${t.number}: ${d.why}`);
        if (!running) { running = t; runNoteOf = runNote; }
        // #6652 nit 3: one train at a time; a second one still running is named, never skipped silently.
        else log(`= merge-train ignored #${t.number} — a second open train still running; this run follows #${running.number} (one train at a time)`);
        continue;
      }
      // The open list is a snapshot: a train that merged since reads its cars merged too, and is not closed.
      if (d.outside) {
        const fresh = request(`pulls/${t.number}`);
        if (fresh.error || fresh.json?.merged_at || fresh.json?.state !== "open") { log(`= merge-train left #${t.number} alone: ${fresh.error ? `unreadable (${fresh.error})` : "it merged or closed since the list was read"}`); continue; }
        delete d.outside;
      }
      if (d.outcome === "red" && m) { // the base row's own signal, on the sha the train was built on
        const pages = readDeployTip(DEPLOY, request);
        if (!pages.error) d = redOnRedTip(d, tipView(pages, { tipSha: m.base, tipAt: null, gate: () => tipCheck({ sha: m.base, base: DEPLOY, root: cwd }) }));
        else log(`  (deploy tip unread: ${pages.error}; the red stands)`);
      }
      // FAILED SPECS RIDE ON: a red close records the train run's failed spec files for the trains after it.
      let failed = d.outcome === "red" ? redRunFailed({ request, sha: t.head.sha, ciRun, runFailed, log }) : [];
      const seen = {};
      if (d.outcome === "red" && m) { // NOT THE CARS' RED: a tip-carried test or a stale baseline row halves nothing
        const c = redCauseOf({ request, sha: t.head.sha, ciRun, base: m.base, specs: failed, cwd, now, tipCheck, jobLog, log, quarantine, seen });
        // A quarantined red keeps its specs riding: the next train runs them again (a car's red recurs there).
        if (c) { d = redOnRedTip(d, null, c); if (c.cause !== "quarantine") failed = []; }
      }
      let baseRed = null, probe = null;
      if (d.outcome === "red" && m && failed.length) { // BASE RUN (#7906 m1): the failed specs on the train's base first
        const b = baseRunStep({ request, train: t.number, base: m.base, specs: failed, now, runFailed, log, cars: m.cars, baseTests: runTests, trainTests: () => redRunTests({ request, sha: t.head.sha, ciRun, runFailedTests, log }) });
        if (b.act === "wait") {
          log(`  train #${t.number} is red; it stays open while ${b.why}`);
          if (!running) { running = t; runNoteOf = ` (red, waiting on its base run)`; }
          continue;
        }
        log(`  train #${t.number} base run: ${b.why}`);
        // The base carries it: no car's red, and its specs do not ride on (each later train would re-dispatch them).
        if (b.cause) { d = redOnRedTip(d, null, b.cause); failed = []; baseRed = b.cause; }
        else if (b.probe) { const tests = redRunTests({ request, sha: t.head.sha, ciRun, runFailedTests, log }); probe = tests.length ? { ...b.probe, tests } : b.probe; }
      }
      if (d.outcome === "red" && m) {
        const closed = listPulls(request, "closed", { since: now - HISTORY_H * 3600_000 });
        const reds = closed.error ? [] : pastTrains(closed.rows).filter((x) => x.outcome === "red" && !x.cause).sort((a, b) => Date.parse(b.closed) - Date.parse(a.closed));
        const prev = sameSpecRed({ failed }, reds); // #14060: the newest red that failed this spec itself, its real cars
        d = applyTipWide(d, { failed, cars: m.cars, prev });
        if (d.tipRed) log(`  train #${t.number}: tip-wide spec ${ownFailed({ failed })[0]} (red train #${prev?.number} on other cars)${probe ? "; its suspect probes still decide" : ""}`);
      }
      probe = closeProbe(d, probe); // a cause drops it; a tip-wide red keeps it (#14060: the probe culprit outranks)
      // UNIT PROBES (#13839): a car's red with no failed spec (no spec probe) takes the screen's per-car verdicts for
      // this very train and head; only a lone culprit is recorded (planTrain holds it); anything else halves.
      let unitProbe = null;
      if (d.outcome === "red" && m && !d.cause && !d.tipRed && !probe && !failed.length) {
        const u = screenUnitVerdict(readScreenOnce(), { train: t.number, head: t.head.sha, base: m.base });
        if (u) {
          log(`  unit probes of train #${t.number}: ${u.state === "culprit" ? `${u.culprits.map((c) => `#${c.pr}`).join(" ")} red alone; the others ride at full size` : u.why}`);
          if (u.state === "culprit") unitProbe = { base: m.base, at: u.row.at, culprits: u.culprits.map(({ pr, head }) => ({ pr, head })) };
        }
      }
      const body = `${t.body || ""}\n<!-- merge-train-result ${JSON.stringify({ outcome: d.outcome, why: d.why, ...(failed.length ? { failed } : {}), ...(d.outcome === "red" && seen.units?.length ? { units: seen.units } : {}), ...(d.outcome === "red" && seen.named ? { named: seen.named } : {}), ...(d.outcome === "red" && seen.blind ? { blind: seen.blind } : {}), ...(d.cause ? { cause: d.cause, sig: d.sig } : {}), ...(d.tipRed ? { tipRed: true } : {}), ...(probe ? { probe } : {}), ...(unitProbe ? { unitProbe } : {}) })} -->`;
      for (const [p, b] of [[`pulls/${t.number}`, { body, state: "closed" }], [`issues/${t.number}/comments`, { body: `merge-train: closed (${d.outcome}) — ${d.why}. ${d.outcome === "red" ? `${unitProbe ? UNIT_PROBE_NEXT : probe ? PROBE_NEXT : BISECT_NEXT}; a car alone in a red train waits for a new head.` : d.tipRed ? "The tip was red on the train's base, so these cars are not suspects: the next train is rebuilt at full size once the tip is fixed." : d.cause ? "No car caused this red, so the next train is rebuilt at full size (no bisect)." : "The next train is rebuilt from the current state."}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_` }]]) {
        const r = request(p, { method: p.endsWith("comments") ? "POST" : "PATCH", body: b });
        if (r.error) { log(`= merge-train error — ${p}: ${r.error}`); return 1; }
      }
      if (baseRed) { // the tip alarm: one `tip-red:` bulletin on the Board, as tip-alarm.mjs posts for a red Pages run
        const r = request(`issues/${BOARD_ISSUE}/comments`, { method: "POST", body: { body: baseRedBulletin({ cause: baseRed, base: m.base, train: t.number }) } });
        log(r.error ? `  (tip-red bulletin not posted: ${r.error})` : `  posted tip-red on Board #${BOARD_ISSUE}: base run ${baseRed.run}`);
      }
      for (const c of d.carRefused || []) { // ONE CAR'S OWN REFUSAL (#8353 row 6): that car hears why it was left out
        const r = request(`issues/${c.pr}/comments`, { method: "POST", body: { body: `merge-train: train #${t.number} closed (stale) — this PR's own gate rows refused: ${c.why}.\n\nThe other cars ride the next fold onto the tip with no bisect; this PR boards again once its own rows pass (an open Plan item other than \`land:\` refuses the plan row while it rides).\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_` } });
        if (r.error) log(`  (refusal comment on #${c.pr} not posted: ${r.error})`);
      }
      if (d.outcome === "red" && m?.cars?.length) { // CULPRIT COMMENT (#8075 row 6): each car hears the first failure
        const first = firstFailure({ request, sha: t.head.sha, ciRun, failed, jobLog, gateWhy: g.why });
        const again = redCloseNext(d, { probe, unitProbe });
        for (const c of m.cars) {
          const r = request(`issues/${c.pr}/comments`, { method: "POST", body: { body: `merge-train: train #${t.number} (${m.cars.length} car${m.cars.length > 1 ? "s" : ""}) closed red — ${d.why}.\n\nFirst failure: ${first}.\n\nThis PR rode it at \`${String(c.head).slice(0, 8)}\`. ${again}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_` } });
          if (r.error) log(`  (culprit comment on #${c.pr} not posted: ${r.error})`);
        }
      }
      const dr = request(`git/refs/heads/${t.head.ref}`, { method: "DELETE" });
      log(`= merge-train closed #${t.number} (${d.outcome}): ${d.why}${dr.error ? ` (branch ${t.head.ref} not deleted: ${dr.error}; the next build sweeps it)` : ""}`);
    }
    const st = await stackStep({ request, cwd, log, running, now, carGate, open: open.rows, screenFile });
    if (st?.degraded) { if (running) { log(`= merge-train waiting — train #${running.number} is still running${runNoteOf}`); return 0; } }
    else if (st) { log(st.msg); return st.code; }
    if (running) return stackBuild({ request, cwd, log, now, max, running, screenFile, note: runNoteOf, carGate });
  }
  let screen = null, screenTip = "";
  if (build && screenFile !== null) {
    let text = null;
    try { text = fs.readFileSync(screenFile, "utf8"); } catch { /* missing: refused below */ }
    screen = readScreen(text);
    if (!screen) { log(`= merge-train error — no valid screen verdict at ${screenFile || "(no path)"} (the train-screen job failed?): no train opened`); return 1; }
    if (screen.skip) { log(`= merge-train idle — the screen skipped (${screen.skip}); the next run screens and builds`); return 0; }
    if (screen.rebase) { log(`= merge-train idle — the screen measured the rebase of ${screen.rebase}, which is no longer stacked; the next run screens onto the tip`); return 0; }
    screenTip = screen.tip;
    if (screen.stack) {
      // #6652 nit 4: N merged between the screen and this build. When the tip's tree is still N's head's tree (nothing
      // else merged), the screen's folds are the folds onto the tip, so the build goes on now instead of idling a cycle.
      const { why, tip } = stackedScreenOnTip({ screen, request, git: gitIn(cwd) });
      screenTip = tip;
      if (why) { log(`= merge-train idle — the screen was stacked on train #${screen.stack.pr}, which is no longer running (${why}); the next run screens onto the tip`); return 0; }
      log(`  the screen was stacked on train #${screen.stack.pr}, merged since with the tip's tree its head's: its verdicts hold onto the tip`);
    }
  }
  const plan = await planTrain({ request, cwd, max, now, log: build ? log : () => {}, carGate, acceptFor: screen ? () => screenAccept(screen) : null, lane: screen ? screen.lane || 0 : undefined, order: screenOrder(screen) });
  if (plan.error) { log(`= merge-train error — ${plan.error}`); return 1; }
  // #7254 row 1: the screen's verdicts hold only for folds onto the tip it measured (the rebase path's `s.tip !== tip`).
  if (screen && plan.tip !== screenTip) { log(`= merge-train idle — the screen measured the tip ${screenTip.slice(0, 8)}, the tip is ${plan.tip.slice(0, 8)} now; the next run screens onto it`); return 0; }
  for (const d of plan.dropped) log(`  - #${d.pr}: ${d.why}`);
  const line = `cars=${plan.cars.map((c) => `#${c.pr}`).join(",") || "none"} cap=${plan.cap} tip=${plan.tip.slice(0, 12)} head=${plan.head.slice(0, 12)}`;
  if (!build) { log(`= merge-train plan — ${line}${plan.running.length ? ` (train #${plan.running.join(",")} is open: --build waits for it)` : ""}${plan.enough ? "" : " (too few cars: no train)"}`); return 0; }
  if (!plan.enough) { log(`= merge-train idle — ${line}: too few cars${unscreenedNote(screen ? plan.dropped : [])}`); return 0; }
  // TRAIN-STALE (#10764): a car whose head moved since the screen is dropped here, before the push.
  const fresh = dropStale({ plan, request, cwd, accept: screen ? screenAccept(screen) : null, log });
  if (fresh.error) { log(`= merge-train error — ${fresh.error}`); return 1; }
  if (!fresh.cars.length) { log(`= merge-train idle — no car left once the moved heads were dropped (${plan.cars.map((c) => `#${c.pr}`).join(",")}): no train; they re-queue`); return 0; }
  const freshLine = fresh === plan ? line : `cars=${fresh.cars.map((c) => `#${c.pr}`).join(",")} cap=${plan.cap} tip=${plan.tip.slice(0, 12)} head=${fresh.head.slice(0, 12)}`;
  const o = openTrain({ request, cwd, now, head: fresh.head, base: plan.tip, cars: fresh.cars, dropped: fresh.dropped, failed: plan.failed });
  if (o.error) { log(`= merge-train error — ${o.error}`); return 1; }
  postExclusions({ request, train: o.number, dropped: fresh.dropped, log });
  log(`= merge-train opened #${o.number} — ${freshLine}`);
  return 0;
}

/** #6652 nit 4: { why: "", tip } when a screen stacked on train N still holds onto the deploy tip `tip` — N merged
 *  and the tip's tree is N's head's tree (its merge commit, nothing after it) — else { why, tip: "" }. Fetches the
 *  deploy branch. */
function stackedScreenOnTip({ screen, request, git }) {
  const no = (why) => ({ why, tip: "" });
  const n = request(`pulls/${screen.stack.pr}`);
  if (n.error) return no(`#${screen.stack.pr} unreadable: ${n.error}`);
  if (!n.json?.merged_at) return no(`#${screen.stack.pr} closed unmerged`);
  const destination = deployDestinationIssue(n.json);
  if (destination) return no(`#${screen.stack.pr} ${destination}`);
  const tipR = request(`branches/${encodeURIComponent(DEPLOY)}`);
  const tip = String(tipR.json?.commit?.sha || "").toLowerCase();
  if (!SHA.test(tip)) return no(`deploy tip: ${tipR.error || "no sha"}`);
  const f = git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${DEPLOY}:refs/remotes/origin/${DEPLOY}`]);
  if (f.status !== 0) return no(`fetch ${DEPLOY}: ${String(f.stderr || "").trim().split("\n")[0]}`);
  const tree = (c) => String(git(["rev-parse", "--verify", "-q", `${c}^{tree}`]).stdout || "").trim();
  const a = tree(tip), b = tree(screen.stack.head);
  return a && a === b ? { why: "", tip } : no(`the tip ${tip.slice(0, 8)} moved past #${screen.stack.pr}'s merge`);
}

/** The build while train `running` is still running and nothing is stacked on it: fold the cars a screen measured on
 *  its head and push them as the stacked ref (no PR: no CI until `running` merges). Without --screen-file, or with a
 *  screen that was not stacked on this very head, it waits as before. */
async function stackBuild({ request, cwd, log, now, max, running, screenFile, note = "", carGate = null }) {
  const head = String(running.head?.sha || "").toLowerCase();
  const wait = (why = "") => { log(`= merge-train waiting — train #${running.number} is still running${note}${why}`); return 0; };
  if (screenFile === null) return wait();
  let text = null;
  try { text = fs.readFileSync(screenFile, "utf8"); } catch { /* missing: wait */ }
  const screen = readScreen(text);
  if (!screen) return wait(`; no valid screen verdict at ${screenFile || "(no path)"}, nothing stacked`);
  if (screen.skip) return wait(`; the screen skipped (${screen.skip})`);
  if (screen.stack?.pr !== running.number || screen.stack?.head !== head) return wait(`; the screen was not stacked on its head ${head.slice(0, 8)}, nothing stacked`);
  const plan = await planTrain({ request, cwd, max, now, log, onto: running, carGate, acceptFor: () => screenAccept(screen), lane: screen.lane || 0, order: screenOrder(screen) });
  if (plan.error) { log(`= merge-train error — ${plan.error}`); return 1; }
  for (const d of plan.dropped) log(`  - #${d.pr}: ${d.why}`);
  const line = `cars=${plan.cars.map((c) => `#${c.pr}`).join(",") || "none"} cap=${plan.cap} base=${plan.base.slice(0, 12)} head=${plan.head.slice(0, 12)}`;
  if (!plan.enough) return wait(`; too few cars to stack (${line})${unscreenedNote(plan.dropped)}`);
  const ref = stackRef(plan.base, plan.cars);
  const push = gitIn(cwd)(["push", "--quiet", "origin", `${plan.head}:refs/heads/${ref}`], { timeout: 300_000 });
  // FALLBACK: a refused push (LAND_TOKEN may not create train-next/*) is one logged line; train #running is untouched.
  if (push.status !== 0) { log(stackSkipped(`push ${ref}: ${String(push.stderr || "").trim().split("\n")[0]}`)); return 0; }
  log(`= merge-train stacked ${ref.slice(0, STACK_PREFIX.length + 12)}… on train #${running.number} — ${line}`);
  openSpec({ request, cwd, now, log, running, x: { sha: plan.head, base: plan.base }, cars: plan.cars, failed: plan.failed });
  return 0;
}

/** SCREEN CLEANUP (#10890): runs `body(fold)`, where `fold` is screenFold that remembers each screen it makes, and
 *  cleans every one of them up in a finally, so a throw mid-screen leaks none of up to SCREEN_K_MAX worktrees. A
 *  screen's own cleanup() still runs where the body calls it; each runs once. */
export async function withScreens(body, make = screenFold) {
  const made = [];
  const fold = (o) => {
    const sf = make(o);
    let done = false;
    const cleanup = () => { if (!done) { done = true; sf.cleanup(); } };
    made.push(cleanup);
    return { ...sf, cleanup };
  };
  try { return await body(fold); } finally { for (const c of made) c(); }
}

/** `--screen`: the train-screen job. Skips (writes `{skip}`) while a train is open: the build closes it first and the
 *  next run screens. `check` defaults to merge-gate's ratchetsOnMerge, `gen` to gen:check (both run the fold's own scripts). Exit 0 with a file written, 1 on an error. */
export function screenMain(opts) { return withScreens((fold) => screenRun({ ...opts, fold })); }
async function screenRun({ fold = screenFold, out, request = api, cwd = ROOT, log = console.log, now = Date.now(), max = TRAIN_MAX, stackMax = STACK_MAX, stackBudgetMs = STACK_BUDGET_MS, check = null, gen = null, clock = Date.now, carGate = null, bound = null, limitMs = null, jobLog = ghJobLog, readQuarantineOf = readQuarantine, memoFile = null, salt = screenSalt(), runFailed = junitFailedOfRun, unitProbes = screenUnitProbes }) {
  if (!out) { log(USAGE); return 1; }
  // SCREEN MEMO (row C): the last screen's green folds, salted with the screening code this process runs (screenSalt).
  let memoText = null;
  if (memoFile) try { memoText = fs.readFileSync(path.resolve(cwd, memoFile), "utf8"); } catch { /* none: screen everything */ }
  const memo = readMemo(memoText), memoIn = memo.size, memoOrder = screenOrder(memoText); // STABLE FOLD ORDER
  const reds = readRedMemo(memoText, Date.now()), redsIn = reds.size; // RED MEMO
  let unitProbe = null, probeMs = 0; // UNIT PROBES (#13839): rides every verdict this screen writes
  const write = (j) => { fs.mkdirSync(path.dirname(path.resolve(cwd, out)), { recursive: true }); fs.writeFileSync(path.resolve(cwd, out), `${JSON.stringify({ ...j, ...(unitProbe ? { unitProbe } : {}), memo: [...memo].slice(-MEMO_MAX), reds: [...reds].slice(-RED_MEMO_MAX).map(([key, v]) => ({ key, ...v })) })}\n`); };
  const open = listPulls(request, "open");
  if (open.error) { log(`= merge-train error — ${open.error}`); return 1; }
  const trains = open.rows.filter((p) => String(p.head?.ref || "").startsWith(TRAIN_PREFIX) && !isStackPr(p));
  const skip = (why) => { write({ skip: why }); log(`= merge-train screen skipped — ${why}`); return 0; };
  const known = trains.map((p) => p.number);
  if (trains.length > 1) return skip(`trains ${trains.map((p) => `#${p.number}`).join(",")} are open`);
  // EARLY SCREEN (#8353 row 3: after a red or stale close the lane sat empty p50 17 min, up to 27, because the only
  // screen was stacked on the dead train's head; run 47038669898 closed #8321 and #8322 opened 27 min later). The open
  // train is read the way the build judges it (readTrainState); once it is certain to close, the screen measures what
  // the build will need next as if it were already closed: the fold onto the tip, or the rebase of the train stacked
  // on it. The build closes it and opens the next train in the same run. A close that waits on a re-read (a car merged
  // outside the train: the train itself may have merged) is not certain, and screens as before.
  let closing = null;
  if (trains.length === 1) {
    const st = await readTrainState(trains[0], { request, now, log, carGate, jobLog, quarantine: () => readQuarantineOf({ cwd, now }) });
    if (st.d.close && !st.d.outside) closing = st.d;
    // UNIT PROBES (#13839): a red certain to close has each car run the failing unit files and guards alone on its
    // base HERE (read-only token; the build holds LAND_TOKEN and runs no car code); the build reads the verdicts.
    if (closing?.outcome === "red") {
      const t1 = clock();
      unitProbe = unitProbes({ train: trains[0], state: st, request, jobLog, runFailed, cwd, log, now });
      probeMs = clock() - t1;
    }
  }
  const live = closing ? [] : trains;
  if (closing) log(`  train #${trains[0].number} is certain to close (${closing.outcome}: ${closing.why}): the screen measures the fold the next train needs, onto the tip`);
  // Two trains in flight (#6584): one open train → screen the next onto its head; a stacked train → the build acts on it.
  const ls = listStacks(request);
  // FALLBACK: refs unreadable → never stack this run (one open train: skip as before; none: screen onto the tip).
  if (ls.error) { log(stackSkipped(ls.error)); if (live.length) return skip(`train #${live[0].number} is open (stacked refs unreadable)`); }
  let due = null; // #6652 nit 2: a stacked train whose rebase onto the tip is due (no train open): screen THAT fold
  let late = null; // #8583 A5: a green car that missed the stack, measured while N is still running
  if (!ls.error && ls.refs.length) {
    const stacked = `train ${ls.refs[0].prs.map((n) => `#${n}`).join(",")} is stacked${trains.length ? ` on #${trains[0].number}` : ""}: the build promotes, restacks or rebases it`;
    if (live.length) {
      const runHead = String(live[0].head?.sha || "").toLowerCase();
      const [x] = pickStacks(ls.refs, runHead);
      if (x?.base === runHead && lateCandidate(open.rows, live[0], x.prs)) {
        const sr = await readStackState({ request, git: gitIn(cwd), x, running: live[0], carGate });
        if (!sr.degraded && !sr.invalid && sr.plan.act === "wait") {
          const jr = ciJobs(request, x.sha);
          late = { x, sr, started: Boolean(jr.error) || selectedLegsStarted(jr.jobs), stacked };
        }
      }
      if (!late) return skip(stacked);
    } else {
      const [x] = pickStacks(ls.refs);
      const sr = await readStackState({ request, git: gitIn(cwd), x, running: null, carGate });
      if (sr.degraded || sr.invalid || sr.plan.act !== "rebase") return skip(sr.degraded || sr.invalid ? `${stacked} (${sr.degraded || sr.invalid})` : stacked);
      due = { x, ...sr };
    }
  }
  const onto = live[0] || null;
  const gate = check ? null : await import("./merge-gate.mjs");
  const std = gate ? screenChecks(gate, { prepare: gen }) : null; // the tip-red pre-check's verdicts live in it, per screen
  const ratchets = check || std.check;
  const prepare = gen || std?.prepare || null;
  // PARALLEL SCREEN (#10860): merge-gate's own checks only (an injected check or gen runs in this process, serially).
  const lanes = check || gen ? 1 : screenK();
  const par = lanes > 1 ? { k: lanes, fan: foldFan({ cwd }) } : {};
  if (lanes > 1) log(`  screen lanes: ${lanes} folds measured at once (PARALLEL SCREEN)`);
  const verdicts = [];
  let sf = null;
  // PER-CAR TIMES (#9503 rec 5b): one `[mm:ss]` line per verdict, streamed (land.yml tees), so per-fold cost is readable.
  const tStart = clock();
  const stamp = (v) => log(`  [${mmss(clock() - tStart)}] ${v.ok ? "ok  " : "RED "} #${v.pr} ${String(v.head).slice(0, 8)}${v.memo ? " (memo)" : ""}`);
  const voided = (w) => skip(`void: ${w.why}`);
  const boundOf = bound || (gate ? (p, o) => gate.retestBound(p, o) : null);
  const line = limitMs ?? gate?.RETEST_REFUSE_MS ?? null;
  const retestFor = (tip, stackedOn = null) => (boundOf && Number.isFinite(line) ? retestBudget({ base: tip, newer: screenTipSide({ base: tip, onto: stackedOn, git: gitIn(cwd) }), cwd, bound: boundOf, limitMs: line, log }) : null);
  if (late) { // newcomers on the stacked head. Legs that have not started rebuild N+1; started legs are left running.
    const ontoJoin = joinOnto({ running: live[0], stack: late.sr.stack, stackHead: late.x.sha });
    if (!ontoJoin) return skip(late.stacked);
    const lateVerdicts = [];
    let lateSf = null;
    const w = voidWatch({ request, ontoPr: live[0].number, plain: false, known, clock, log });
    const latePlan = await planTrain({ request, cwd, max, foldMax: TRAIN_BASE, now, log, onto: ontoJoin, carGate, bisect: false, order: memoOrder, acceptFor: (tip) => (lateSf = fold({ tip, cwd, check: ratchets, prepare, out: lateVerdicts, now: clock, retest: retestFor(tip, ontoJoin), memo, reds, salt, stop: w.check, onVerdict: stamp, ...par })).accept });
    lateSf?.cleanup();
    if (w.why) return voided(w);
    const lateCars = latePlan?.cars || [];
    if (latePlan?.error || (!lateCars.length && !latePlan?.lane)) return skip(late.stacked);
    const full = late.sr.stack.cars.length + lateCars.length > TRAIN_BASE; // the stack bound stackPlan and absorbLate use, not the grown size
    const hold = late.started || Boolean(latePlan.lane) || full || !lateCars.length;
    write({ tip: late.x.sha, onto: { pr: live[0].number, head: late.x.base }, cars: lateVerdicts, ...(latePlan.lane ? { lane: latePlan.lane } : {}), ...(hold ? { next: late.x.ref } : { join: late.x.ref }) });
    const ids = (lateCars.length ? lateCars.map((c) => `#${c.pr}`) : [`#${latePlan.lane}`]).join(",");
    const why = late.started ? "selected legs have started" : latePlan.lane ? "a broad car rides alone" : full ? "the stack is full" : "selected legs have not started";
    log(`= merge-train screen — ${ids} ${hold ? "boards the next fold" : "joins the stacked train"} (${why})`);
    return 0;
  }
  if (due) { // the cars the build's rebase keeps, folded onto the tip in order, each cumulative fold screened
    const w = voidWatch({ request, known, clock, log });
    sf = fold({ tip: due.tip, cwd, check: ratchets, prepare, out: verdicts, now: clock, retest: retestFor(due.tip), memo, reds, salt, stop: w.check, onVerdict: stamp, ...par });
    const f = foldCars({ base: due.tip, cars: due.plan.keep, cwd, accept: sf.accept });
    sf.cleanup();
    if (w.why) return voided(w);
    if (f.error) { log(`= merge-train error — rebase screen of ${due.x.ref}: ${f.error}`); return 1; }
    write({ tip: due.tip, rebase: due.x.ref, cars: verdicts });
    for (const v of verdicts) log(`  ${v.ok ? "ok  " : "RED "} #${v.pr} ${v.head.slice(0, 8)}${v.ok ? "" : `: ${v.why}`}`);
    log(`= merge-train screen — ${verdicts.filter((v) => v.ok).length} of ${verdicts.length} car(s) green on the rebase of ${due.x.ref.slice(0, STACK_PREFIX.length + 12)}… onto ${due.tip.slice(0, 12)} (${due.plan.why})`);
    return 0;
  }
  const t0 = clock();
  // BOUNDED STACK SCREEN: stacked on train N, at most stackMax folds within stackBudgetMs, so the stack opens in N's CI.
  const cap = onto ? Math.min(max, stackMax) : max, budget = (onto ? Math.min(SCREEN_BUDGET_MS, stackBudgetMs) : SCREEN_BUDGET_MS) - probeMs;
  const w = voidWatch({ request, ontoPr: onto?.number || 0, plain: !onto, known, clock, log });
  /* SCREEN THE BUILD'S FOLD (#9700, Dec 9 control: Land runs 48279683373 and 48287347339). The screen folded with
   * `bisect: false`: oldest first, seven suspects of an earlier red train took seven of the STACK_MAX 8 folds, one
   * innocent the eighth, and the second innocent waited. The build bisects (INNOCENTS FIRST): it refused the seven,
   * kept one innocent, and opened a 1-car train or no stack. With FOLD IDENTITY the build can only take folds the screen
   * measured, so the screen folds with the build's own bisect policy (suspect cap, bisectMode, the starvation bound,
   * probes, the targeted suspect, the innocents-first and mixed fallbacks): its folds are the build's. A car the build
   * then cannot match is named on the build's idle line (missingVerdicts), never silently left out. */
  let plan = await planTrain({ request, cwd, max, foldMax: cap, now, log, onto, carGate, order: memoOrder, acceptFor: (tip) => (sf = fold({ tip, cwd, check: ratchets, prepare, out: verdicts, now: clock, budgetMs: budget, retest: retestFor(tip, onto), memo, reds, salt, stop: w.check, onVerdict: stamp, ...par })).accept });
  sf?.cleanup();
  if (w.why) return voided(w);
  if (plan.error) { log(`= merge-train error — ${plan.error}`); return 1; }
  /* LATE GREEN (#9340 row D, 2026-12-08). The screen polled the land queue once, at its start; a car that got `land` or
   * turned green during its 20-25 min read "not screened at this head" on the build (screenAccept: 36 rows on 15 trains)
   * and waited a whole train (#9342 left 11 such PRs behind). So the queue is polled again before the verdict is
   * written: each car with no verdict at its head is screened ON TOP of the fold (foldCars `from`), so no earlier
   * verdict is re-measured, within what is left of SCREEN_BUDGET_MS, at most LATE_POLLS times, while the fold has
   * room. A moved base (tip or stacked head) keeps the first fold. A broad car's lane rides alone: no re-poll. */
  for (let poll = 0; !plan.lane && plan.cars.length < Math.min(cap, plan.size ?? cap) && poll < LATE_POLLS; poll++) {
    const left = budget - (clock() - t0);
    if (left <= 0) break;
    if (w.check(plan.base, { force: true })) return voided(w);
    const seen = new Set(verdicts.map((v) => `${v.pr}@${v.head}`));
    sf = null;
    const more = await planTrain({ request, cwd, max, foldMax: cap, now, log: () => {}, onto, carGate, lane: 0, seen, from: { base: plan.base, head: plan.head, cars: plan.cars },
      acceptFor: (tip) => (sf = fold({ tip, cwd, check: ratchets, prepare, out: verdicts, now: clock, budgetMs: left, retest: retestFor(tip, onto), memo, reds, salt, stop: w.check, onVerdict: stamp, ...par })).accept });
    sf?.cleanup();
    if (w.why) return voided(w);
    if (more.error) { log(`  late green: no re-poll (${more.error})`); break; }
    if (more.cars.length <= plan.cars.length) break;
    log(`  late green: ${more.cars.slice(plan.cars.length).map((c) => `#${c.pr}`).join(",")} screened on top of the fold`);
    plan = more;
  }
  if (memoIn) log(`  screen memo: ${memoIn} green fold(s) read from the last screen`);
  if (redsIn) log(`  screen memo: ${redsIn} red fold(s) read from the last screen (each under ${RED_MEMO_MS / 60_000} min old)`);
  const capped = onto && cap < max ? (plan.dropped || []).filter((d) => String(d.why).startsWith(`${WAITING}: the next train (this one is full)`)).map((d) => `#${d.pr}`) : [];
  if (capped.length) log(`  stack cap: ${capped.join(",")} wait for a later fold (STACK_MAX ${cap} folds on train #${onto.number})`);
  write({ tip: plan.base, ...(onto ? { stack: { pr: onto.number, head: plan.base } } : {}), cars: verdicts, ...(plan.lane ? { lane: plan.lane } : {}) });
  for (const v of verdicts) log(`  ${v.ok ? "ok  " : "RED "} #${v.pr} ${v.head.slice(0, 8)}${v.ok ? "" : `: ${v.why}`}`);
  log(`= merge-train screen — ${verdicts.filter((v) => v.ok).length} of ${verdicts.length} car(s) green on the fold onto ${plan.base.slice(0, 12)}${onto ? ` (train #${onto.number}'s head)` : ""}; cars=${plan.cars.map((c) => `#${c.pr}`).join(",") || "none"}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // No top-level await: merge-gate imports this module, and a dynamic import of it from a module still awaiting its
  // own top level never settles (the entry would wait on itself).
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.log(`= merge-train error — ${e?.stack || e}`); process.exitCode = 1; });
}
