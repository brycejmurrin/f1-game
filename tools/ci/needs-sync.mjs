#!/usr/bin/env node
/**
 * @doc Sync the deploy tip? conflict|union-conflict|github-dirty|stale-red|retest-refused|gate-refused|tip-crossed|tip-red|no.
 * @section runner
 * @skill steward
 *
 *   node tools/ci/needs-sync.mjs <branch>            # cached remote refs (no fetch), decide, print `= sync needed: …` first
 *   node tools/ci/needs-sync.mjs <branch> --fetch    # fetch the branch and the deploy tip first (slow; background it)
 *   node tools/ci/needs-sync.mjs <branch> --json     # the facts behind the verdict
 *   node tools/ci/needs-sync.mjs <branch> --offline  # cached refs, no fetch, no API (CI state unknown)
 *   node tools/ci/needs-sync.mjs <branch> --no-merge-check  # skip the local merge (tip-crossed undetected)
 *   node tools/ci/needs-sync.mjs --prs 8438,8446,8501       # SWEEP: one fetch, one deploy-tip read, one line per PR
 *   node tools/ci/needs-sync.mjs <branch> <branch> …        # SWEEP by branch name (two or more)
 *   node tools/ci/needs-sync.mjs --all-land [--json]        # SWEEP every open PR that carries `land`
 *
 * Sweep mode (two or more branches, --prs or --all-land; read-only like the rest). Why: one call with the merge check
 * measured 110-114 s (the scenery-catalog rebuild 61 s, ratchets 41 s), so a 27-PR loop hit a 30-minute limit at 22
 * PRs (2026-12-03), while the git half for 22 PRs together is ~1 s.
 *   - ONE `git fetch` with an explicit refspec per head (`+refs/pull/<n>/head:refs/remotes/origin/pr/<n>` when the PR
 *     number is known, which also reads a head whose branch is already deleted), and ONE deploy-tip read. A missing
 *     pull ref falls back to the PR's branch in this repo; with that missing too, only that PR is `unknown` (#14204).
 *   - The cheap pass decides every PR first (conflict, union-conflict, github-dirty, the CI and `gate` reads). The
 *     local merge (tip-crossed) then runs only where it can change the verdict (a green, behind head that read `no`),
 *     and NEVER for a train-boardable car (ready, `land`, no `hold`, unarmed): the train's fold screen runs ratchets
 *     and the guards on each fold, and a train car is never synced for a re-test alone (#7837 F4). The line says so.
 *   - A merge result is cached by (head sha, tip sha) in artifacts/cache/needs-sync-merge.json: a repeat sweep on an
 *     unmoved tip runs no merge. The CI and gate reads are never cached here (they change under the same shas).
 *   - Output: one `= sync needed: <verdict> (<why>) pr=#<n> branch=<b>` line per PR (`unknown` when that PR could not
 *     be decided), then `= sweep: …` with the verdict counts. --json prints { tip, seconds, counts, merges, results }.
 *   - Exit: 1 when at least one PR needs a sync, else 3 when one could not be decided, else 0.
 * Single-branch refs (#8584 row 5): the CLI reads the CACHED `origin/<branch>` and `origin/<deploy>` (as `sync-pr --plan`
 * does); a foreground fetch cost 1.5-4.5 min per call. `--fetch` fetches first. The CI and gate reads still go to the
 * API, so only the shas can be stale: a session's own push updates `origin/<branch>`, and `sync-pr` fetches before it
 * asks this predicate. An unresolvable cached ref says to pass `--fetch`. The sweep keeps its one fetch (below).
 * A single branch whose origin branch is gone (with --fetch) (a merged or deleted train branch) falls back to its PR's
 * `refs/pull/<n>/head` (the PR is looked up by head branch, any state) instead of failing the fetch.
 *
 * Verdicts (issue #2449 design, phase 0):
 *   conflict   `git merge-tree --write-tree` of the deploy tip and the branch exits 1
 *              (sync-pr.mjs still cures generated-file-only conflicts itself)
 *   union-conflict  merge-tree is clean only because a `merge=union` path (.gitattributes, e.g.
 *              docs/notes/CEILING-HISTORY.md) changed on both sides and git's union driver joined
 *              them. GitHub's mergeability check ignores merge drivers, so it merges that path as
 *              text, calls the PR dirty and never merges it (#5922, #5778). The same paths are
 *              re-merged as plain text (`git merge-file` on the three blobs); a conflict there is
 *              this verdict. sync-pr runs it as a normal sync: its local merge applies the union.
 *   github-dirty  merge-tree is clean, but the tip and the head have MORE THAN ONE merge base (`git merge-base
 *              --all`: a criss-cross left by earlier sync merges) AND GitHub reports the open PR `mergeable:false` /
 *              `mergeable_state:dirty`. git's ort merges the bases recursively and comes out clean; GitHub's
 *              mergeability check does not, so it never merges the PR (#8412: #8391 sat dirty for hours with three
 *              bases while this said `no`). A sync is the cure: its merge commit makes the tip the one merge base.
 *              The PR is read only when there are several bases (a single-base clean merge is what GitHub sees);
 *              offline, an unreadable PR or a `mergeable` GitHub has not computed yet (null) stays `no` with a note.
 *   stale-red  the newest ci.yml run on the branch head failed AND the deploy tip gained
 *              a commit after that run started, OR the run's recorded merge base (the
 *              tooling A `apex-guards` annotation, merge-gate ciRecordedBase) is not the
 *              current tip (#5832: a pull/<n>/merge ref built on an older tip, while the
 *              tip commit itself is older than the run): a re-run re-tests the stale
 *              merge ref, only a new head can clear it. A heuristic (a flake looks the same): name
 *              the failing job in the PR, and never re-run twice. A newest run that ended
 *              `cancelled` counts as failed when at least one of its jobs concluded
 *              `failure` (it was red before the cancel); with zero failed jobs it stays
 *              `no` (AGENTS.md rule 8: a timeout until proven otherwise), and a jobs read
 *              error keeps `no` and names the error. A newest run that is green only on
 *              `run_attempt` > 1 counts as failed when an earlier attempt had a red job
 *              (failure / timed_out / startup_failure): merge-gate's ci row refuses that
 *              green (a pass that needed a retry is a red). A re-run after a cancel-only
 *              attempt stays green, and so does one after a ci-freeze pause (#15704); an unreadable
 *              attempt keeps `no` and names the error.
 *   retest-refused  the newest `gate` status on the branch head (land.yml, by the Actions bot) is a refusal whose
 *              `retest` row failed after the ci and gen rows passed, AND merge-gate's own window (newerTipPaths:
 *              first-parent tip commits the head lacks, newer than the CI run less its margin or past the run's
 *              recorded base) still names at least one tip merge, or names none while the head is still behind
 *              (the gate saw one when it refused; #5832: workers waited hours on a `no` here). The row's cure is a sync and a push, so a fresh
 *              CI run tests the combination (#5554). A status on an older head is never read (statuses are per
 *              sha); a refusal with no tip merge in the window stays `no` (a sync cannot help); read only when
 *              the head's ci.yml run is green. NOT while a merge train can board the PR (open, ready, `land`, no
 *              `hold`, not armed: lib/merge-status.mjs trainBoardable): the train screen re-tests every car on the
 *              fold, so the refusal is cured there and a per-PR sync only adds a full CI run to a saturated pool
 *              (#7837 F4: a dozen such syncs deepened the 2026-12-01 runner starvation). Then it is `no`.
 *   gate-refused  the newest `gate` status on the head (read as for retest-refused, ci and open rows ok) failed its
 *              `gen` or `ratchets` row: the merge onto the tip does not regenerate cleanly or breaks a tree-wide
 *              ceiling (#5832: #5683, #5618, #5778). The cure starts with a sync, so this head's CI tests the
 *              combination (then fix what it shows). The gate rows are read only on a green head that is behind.
 *   tip-crossed  the head is green and behind with no conflict, and a throw-away local merge onto the deploy tip
 *              fails merge-gate's `gen` or `ratchets` row, computed by merge-gate itself (localMergeGenCheck, read
 *              as its evaluate() reads it: mergeCrossing; no gate status needed). Why: the tip moved a tree-wide number under a green
 *              draft (#5975 re-seeded eagerCodeBytes exact, and #5972, #5985, #5959, #5952 then failed `ratchets`
 *              on the merge), and `gate-refused` needs a posted `gate` status, which a draft never gets: the
 *              clean-behind rule (`no`) left them with no cure but a force flag. The cure starts with a sync, so
 *              the head's CI tests the combination (then fix what it shows). Only when nothing else decided and
 *              the CLI or sync-pr asked for the merge (`mergeCheck`; pr-board skips it: it runs gen:check); an
 *              unreadable merge (fetch, worktree) is no verdict: it stays `no` and names the error (fail safe).
 *              Reason `fold-red` (#10964, the verdict's `reason` field; the why starts `fold-red:`): a green `land` PR
 *              that the NEWEST train PR body lists as `- #<n>: red alone on the fold (screen on <tip>)` at its current
 *              head. The train's screen IS that merge onto the tip, measured with nothing but the tip under the car
 *              (merge-train screenAccept), so its red is this verdict's red, and the car never boards again until its
 *              head changes; the local merge would only repeat it (it is skipped). The row names no head, so it counts
 *              only when the head was pushed (its first ci.yml run, else its commit date) no later than the train PR
 *              was created: the screen then measured this very head. A newer head, no row, a PR without `land`, or an
 *              unreadable PR or train list is no fold-red (fail safe, with a note). #10683 (dom-ownership baseline) and
 *              #10901 (helper ratchets past their absorb) sat out every train for hours on `no`.
 *   tip-red    the branch is behind, but the deploy tip is red on CODE (the newest completed pages.yml run failed
 *              in a job other than a Pages-side publish failure; tools/ci/lib/deploy-tip.mjs, #5425): syncing
 *              would import the red. Wait for the fix to land; sync-pr refuses (only the fixer's own branch may
 *              sync onto it, with --onto-red-tip). Wins over conflict and stale-red.
 *   no         up to date, or merely behind with no conflict and no stale red: a green
 *              PR merges as it stands, and a clean refresh buys a full tier that repeats
 *              the old verdict. (The `distance` verdict went with merge-gate's distance
 *              row on 2026-11-03: gen and ratchets run on the real merge result.)
 * Exit: 0 no sync needed (no | tip-red), 1 sync needed (conflict | union-conflict | github-dirty | stale-red | retest-refused |
 * gate-refused | tip-crossed), 2 bad args, 3 could not decide (#8584 row 5: a decided `no` exited 1 and read as an error) (fetch / git / merge-tree failed). The API half degrades: no token or an API
 * error leaves ci "unknown", so only `conflict` can fire (the line says so).
 * Needs the merge base: a shallow clone must be deep enough for `git merge-tree`.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { gitRun } from "../lib/git-run.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOY, REPO } from "./github-api.mjs";
import { branchPrPath } from "./lib/gh-rows.mjs";
import { createSnapshot } from "../lib/pr-snapshot.mjs";
import { workflowVerdict } from "./lib/green.mjs";
import { pausedAttempt, retriedRun } from "./lib/land-ci-evidence.mjs";
import { readDeployTip } from "./lib/deploy-tip.mjs";
import { STARVE_TRAINS, TRAIN_PREFIX } from "./merge-train.mjs";
import { trainBoardable } from "./lib/merge-status.mjs";
import { ciRecordedBase, localMergeGenCheck, newerTipPaths, retestBound, RETEST_REFUSE_MS } from "./merge-gate.mjs";
import { RED } from "./lib/conclusions.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const VERDICTS = ["conflict", "union-conflict", "github-dirty", "stale-red", "retest-refused", "gate-refused", "tip-crossed", "tip-red", "no"];
/** The verdicts that mean "sync now" (exit 1). */
export const SYNC_VERDICTS = Object.freeze(["conflict", "union-conflict", "github-dirty", "stale-red", "retest-refused", "gate-refused", "tip-crossed"]);

/**
 * ci.yml state on one head sha from its runs (the API list for `head_sha`), read by the one green reader
 * (tools/ci/lib/green.mjs, #8268): a live run wins over any finished one (a rerun, or the draft/ready dedupe whose
 * cancelled sibling is not a red); otherwise the newest run decides. `green` is first-attempt green; `retried` marks
 * a newest run that passed only on attempt > 1, which is red (AGENTS.md rule 9). `state` stays the raw class
 * (`success` for a retried pass too) because this module mirrors merge-gate's own retry rule on it. Defined here, not in
 * pr-board.mjs, since #7935 m6: pr-board imports needs-sync, and the reverse import closed a cycle.
 * With `request`, a retried pass whose earlier attempts ci-freeze only paused is first-attempt green (retriedRun,
 * #15704); unreadable jobs keep it retried.
 * @returns {{ state: "none"|"queued"|"in_progress"|"success"|"failure"|"cancelled", runId: number|null, green: boolean, retried: boolean }}
 */
export function ciState(runs, request = null) {
  const list = (runs || []).filter((r) => r && (r.path ? r.path.endsWith("/ci.yml") : true));
  const v = workflowVerdict(list);
  const retried = v.state === "success" && v.verdict === "red" && !(request && !retriedRun(v.run, request).retried);
  return { state: v.state, runId: v.run?.id ?? null, green: v.state === "success" && !retried, retried };
}

/**
 * The verdict from the facts. Pure.
 * @param {{ behind: boolean, conflict: boolean, unionConflicts?: string[], githubDirty?: { bases: string[], evidence: string }|null, ci?: string, runStartedAt?: string|null, tipNewestAt?: string|null,
 *   failedJobs?: number|null, jobsError?: string|null, attempt?: number, retryFailedJobs?: number|null,
 *   tip?: { state: string, evidence: string }|null, retest?: { refused: boolean, tipMerges?: number, commits?: string[] }|null,
 *   boardable?: boolean,
 *   screenAlone?: { ms: number, files: number, how: string, limitMs: number } | null,
 *   gate?: { refused: boolean, rows: string[] }|null, ciBase?: string, baseMoved?: boolean, baseMoves?: number,
 *   merge?: { rows: string[], evidence: string }|null }} f
 *   unionConflicts = `merge=union` paths whose plain-text merge conflicts (unionTextConflicts()).
 *   githubDirty = the merge bases and GitHub's mergeability evidence when the PR reads dirty while the local merge is
 *   clean and criss-crossed (null: one base, not read, or GitHub not dirty).
 *   tipNewestAt = committer date of the newest commit on the tip that the branch lacks; tip = tipState() of the deploy
 *   branch's newest completed pages.yml run (null: not read).
 *   failedJobs = jobs of a `cancelled` newest run that concluded `failure` (null: not read); jobsError = why not.
 *   attempt = the newest run's run_attempt; retryFailedJobs = red jobs across its earlier attempts (green runs only).
 *   retest = gateRetestRefusal() of the head's newest `gate` status, plus tipMerges / commits: the tip merges
 *   merge-gate's retest window still names for this head (null: not read). boardable = a merge train can board the PR
 *   (read only when retest refused): retest-refused alone is then `no` (#7837 F4); screenAlone (a
 *   screenDefersAlone() result: the train screen defers the car alone, #8583 A2) names the broad-car lane instead.
 *   gate = gateMergeRefusal() of the same status; ciBase / baseMoved / baseMoves = the newest run's recorded merge base
 *   and whether (how many) first-parent tip commits the head lacks lie past it (#5832).
 *   merge = mergeCrossing() of a local merge onto the tip: the merge-gate rows (gen / ratchets) it FAILs (null: not run
 *   or unreadable).
 *   foldRed = foldRedFact(): the newest train's "red alone on the fold" row for this PR at this head (null: none) —
 *   `tip-crossed` with reason `fold-red` (#10964).
 * @returns {{ verdict: "conflict"|"union-conflict"|"github-dirty"|"stale-red"|"retest-refused"|"gate-refused"|"tip-crossed"|"tip-red"|"no", why: string, reason?: "fold-red" }}
 */
export function decideSync(f) {
  if (!f.behind) return { verdict: "no", why: "the branch already contains the deploy tip" };
  if (f.tip?.state === "code-red") return { verdict: "tip-red", why: `${f.tip.evidence}: do not sync onto a red tip; wait for the fix to land` };
  if (f.conflict) return { verdict: "conflict", why: "merging the deploy tip conflicts" };
  if (f.unionConflicts?.length) {
    const shown = f.unionConflicts.slice(0, 3).join(", ") + (f.unionConflicts.length > 3 ? ` +${f.unionConflicts.length - 3}` : "");
    return { verdict: "union-conflict", why: `merge=union path(s) ${shown} conflict as text: git's union driver merges them, GitHub does not, so it reports the PR dirty and never merges it` };
  }
  if (f.githubDirty?.bases?.length > 1) {
    const b = f.githubDirty.bases;
    const shown = b.slice(0, 3).map((x) => String(x).slice(0, 8)).join(", ") + (b.length > 3 ? ` +${b.length - 3}` : "");
    return { verdict: "github-dirty", why: `GitHub reports the PR ${f.githubDirty.evidence} while the local merge is clean: ${b.length} merge bases (${shown}), a criss-cross git's ort merges and GitHub's check does not; sync once, so the tip becomes the one merge base` };
  }
  const ran = Date.parse(f.runStartedAt || ""), tipAt = Date.parse(f.tipNewestAt || "");
  const timeMoved = !!(ran && tipAt && tipAt > ran);
  // #5832: a date is not a commit. The run's merge ref sat on `ciBase`; tip commits past it (that the head lacks)
  // mean the run tested an older tip even when every tip commit predates the run.
  const baseMoved = f.baseMoved === true;
  const moved = timeMoved || baseMoved;
  const n = f.ci === "cancelled" && Number.isInteger(f.failedJobs) ? f.failedJobs : null;
  const cancelledRed = n !== null && n > 0;
  const attempt = Number(f.attempt) || 1;
  const m = f.ci === "success" && attempt > 1 && Number.isInteger(f.retryFailedJobs) ? f.retryFailedJobs : null;
  const retriedRed = m !== null && m > 0;
  const what = cancelledRed ? `ci cancelled after ${n} failed job(s)`
    : retriedRed ? `ci green only on attempt ${attempt} after ${m} failed job(s)` : "ci.yml is red";
  if ((f.ci === "failure" || cancelledRed || retriedRed) && moved) {
    const since = !timeMoved && baseMoved
      ? `the run merged onto ${String(f.ciBase || "").slice(0, 8)}, not the current tip (${f.baseMoves} tip commit(s) past that base)`
      : "the tip has moved since that run started";
    return { verdict: "stale-red", why: `${what} on the head and ${since}` };
  }
  const gateRows = (f.gate?.rows || []).filter((r) => r === "gen" || r === "ratchets");
  if (f.gate?.refused && gateRows.length) {
    return { verdict: "gate-refused", why: `the gate refused this head on ${gateRows.map((r) => `${r}=FAIL`).join(" ")} (the merge onto the tip): sync and push, so this head's CI tests the combination, then fix what it shows` };
  }
  if (f.foldRed) {
    // #10964: the train screen's merge onto the tip, measured alone, is red; a train car's `no` below would park it forever.
    const r = f.foldRed;
    return { verdict: "tip-crossed", reason: FOLD_RED, why: `${FOLD_RED}: train #${r.train} left this head out, red alone on the fold (screen on ${r.screen})${r.why ? `: ${r.why}` : ""}; its own CI never ran on that merge, so no train takes it until its head changes: sync and push, so its CI tests the combination, then fix what it shows` };
  }
  if (f.retest?.refused && f.boardable && f.screenAlone) {
    // #8583 A2: the train screen defers this car ALONE (merge-train retestBudget: too broad to share a train). A sync
    // would not change that (the screen measures the car's diff, not its CI); the broad-car lane boards it alone once
    // STARVE_TRAINS trains have named it (merge-train.mjs broadLane), so the answer stays `no`, with the reason.
    const a = f.screenAlone;
    return { verdict: "no", why: `the gate's retest row refused this head, and the train screen defers it alone (retest bound ~${Math.round(a.ms / 1000)} s, ${a.files} unit file(s), over the gate's ${Math.round(a.limitMs / 1000)} s line): a sync changes neither; the broad-car lane gives it a 1-car train once ${STARVE_TRAINS} trains have passed it over` };
  }
  if (f.retest?.refused && f.boardable) {
    return { verdict: "no", why: "the gate's retest row refused this head, but it is a train car (ready, land, no hold, unarmed): the next train re-tests it on the fold; sync only for a conflict, a stale red or a real red" };
  }
  if (f.retest?.refused) {
    const shown = (f.retest.commits || []).slice(0, 3).map((c) => String(c).slice(0, 8)).join(", ");
    const left = f.retest.tipMerges > 0 ? `${f.retest.tipMerges} tip merge(s) since its CI run remain${shown ? ` (${shown})` : ""}`
      : "the head is still behind the tip it was re-tested on";
    return { verdict: "retest-refused", why: `the gate's retest row refused this head and ${left}: sync and push, so a fresh CI run tests this combination` };
  }
  if (f.ci === "success" && f.merge?.rows?.length) {
    return { verdict: "tip-crossed", why: `a local merge onto the tip fails merge-gate's ${f.merge.rows.map((r) => `${r}=FAIL`).join(" ")} (${f.merge.evidence}): the tip moved under this green head; sync and push, so its CI tests the combination, then fix what it shows` };
  }
  const red = f.ci === "failure" || cancelledRed || retriedRed ? `${cancelledRed || retriedRed ? what : "ci red"} but the tip has not moved since`
    : f.ci === "unknown" ? "ci state unknown"
    : f.ci === "cancelled" && f.jobsError ? `ci cancelled; its jobs are unreadable (${f.jobsError})`
    : n === 0 ? "ci cancelled with 0 failed jobs: a timeout until proven otherwise, AGENTS.md rule 8"
    : f.ci === "success" && attempt > 1 && f.jobsError ? `ci success on attempt ${attempt}; its earlier attempts are unreadable (${f.jobsError})`
    : m === 0 ? `ci success on attempt ${attempt}; earlier attempts had no failed job`
    : `ci ${f.ci || "none"}`;
  return { verdict: "no", why: `behind with no conflict (${red}): clean-behind is not a reason` };
}

/**
 * Whether the newest `gate` commit status of a head (the statuses list, newest first) is a merge-gate refusal on the
 * `retest` row that the row really evaluated: state `failure`, posted by the Actions bot, its description the
 * `= merge-gate refused — …` summary line (merge-gate.mjs rowLines) with `ci=ok`, `gen=ok` and `retest=FAIL` (a red
 * ci or gen row leaves retest "not evaluated", which is not this refusal). Pure.
 * @returns {{ refused: boolean, evidence: string }}
 */
export function gateRetestRefusal(statuses) {
  const g = (Array.isArray(statuses) ? statuses : []).find((s) => s?.context === "gate");
  const d = String(g?.description || "");
  const rows = new Set(d.split(" "));
  const refused = g?.state === "failure" && g?.creator?.login === "github-actions[bot]" && d.startsWith("= merge-gate refused — ")
    && rows.has("ci=ok") && rows.has("gen=ok") && rows.has("retest=FAIL");
  return { refused, evidence: d };
}

/**
 * #8583 A2: would the merge train's screen defer this car ALONE? The screen's own test (merge-train retestBudget with
 * no car aboard): merge-gate retestBound over the paths the car's merge onto the deploy tip changes, with an empty tip
 * side (a fold onto the deploy tip), past the gate's RETEST_REFUSE_MS line. Such a car rides only as the lead of a
 * 1-car fold; the broad-car lane (merge-train.mjs broadLane) gives it one once STARVE_TRAINS trains have named it. A
 * sync changes neither (#8496: 5.7 h with `land`, three adoptions, synced and still left out), so the verdict names
 * the lane instead of the train's generic answer. Every doubt (a merge-tree or diff that fails, a bound that errors or
 * throws) returns null: the car keeps the train's answer, as before. → { ms, files, how, limitMs } | null.
 */
export function screenDefersAlone({ tip, head, readGit = git, bound = retestBound, limitMs = RETEST_REFUSE_MS }) {
  const m = readGit(["merge-tree", "--write-tree", "--no-messages", tip, head]);
  const tree = m.code === 0 ? String(m.out || "").split("\n")[0].trim() : "";
  if (!tree) return null;
  const d = readGit(["diff", "--name-only", tip, tree]);
  if (d.code !== 0) return null;
  let b;
  try { b = bound(String(d.out || "").split("\n").map((l) => l.trim()).filter(Boolean), { newer: [] }); } catch { return null; }
  if (!b || b.error || !Number.isFinite(b.ms) || !(b.ms > limitMs)) return null;
  return { ms: b.ms, files: (b.files || []).length, how: String(b.how || "the gate's selection"), limitMs };
}

/**
 * The merge bases of `tip` and `head` (`git merge-base --all`). More than one is a criss-cross. `readGit` injectable.
 * @returns {{ bases: string[], error?: string }}
 */
export function mergeBases(tip, head, readGit = git) {
  const r = readGit(["merge-base", "--all", tip, head]);
  if (r.code !== 0) return { bases: [], error: `merge-base --all failed: ${r.err || r.out || `exit ${r.code}`}` };
  return { bases: String(r.out || "").split("\n").map((x) => x.trim()).filter(Boolean) };
}

/**
 * GitHub's mergeability of one PR (`pulls/<n>`), read as dirty only on `mergeable === false` or `mergeable_state ===
 * "dirty"`; `mergeable: null` (GitHub has not computed it yet) is unknown, not dirty. Pure.
 * @returns {{ dirty: boolean, known: boolean, evidence: string }}
 */
export function githubMergeability(pr) {
  const m = pr?.mergeable, st = pr?.mergeable_state;
  const dirty = m === false || st === "dirty";
  return { dirty, known: dirty || m === true, evidence: `mergeable:${m === undefined ? "?" : m}/${st || "?"}` };
}

/** The open PR of `branch` into the deploy branch (the pulls list), or { error }. */
function openPr(request, branch) {
  const p = request(branchPrPath(branch, { owner: REPO.split("/")[0], perPage: 10 }));
  if (p.error) return { error: p.error };
  return { pr: Array.isArray(p.json) ? p.json.find((x) => x?.base?.ref === DEPLOY) || null : null };
}

/** The merge-result rows of merge-gate (LOCAL_ROWS) that a sync can cure, as the summary line spells them. */
const MERGE_ROWS = ["gen", "ratchets", "retest"];

/**
 * The newest `gate` status of a head (newest first), read as merge-gate's summary line: a bot-posted refusal whose
 * open and ci rows passed (a draft or a red ci leaves the merge rows "not evaluated", which is no refusal of theirs),
 * and which of gen / ratchets / retest it FAILed. A ratchets or retest FAIL behind a gen FAIL is "not evaluated" in
 * the gate, but the cure is the same sync. Pure.
 * @returns {{ refused: boolean, rows: string[], evidence: string }}
 */
export function gateMergeRefusal(statuses) {
  const g = (Array.isArray(statuses) ? statuses : []).find((s) => s?.context === "gate");
  const d = String(g?.description || "");
  const words = new Set(d.split(" "));
  const shape = g?.state === "failure" && g?.creator?.login === "github-actions[bot]" && d.startsWith("= merge-gate refused — ")
    && words.has("open=ok") && words.has("ci=ok");
  const rows = shape ? MERGE_ROWS.filter((r) => words.has(`${r}=FAIL`)) : [];
  return { refused: rows.length > 0, rows, evidence: d };
}

/** Job conclusions that make an earlier attempt red (as merge-gate's ci row reads them; a cancelled job is not one). */
const RED_JOB = RED;

/** Jobs of one run (or one of its attempts) whose conclusion is in `bad`, paged through `request`. An attempt that
 *  ci-freeze only paused (pausedAttempt, #15704) has none: its red aggregator tested nothing.
 *  @returns {{ failed?: number, error?: string }} */
export function failedJobCount(request, runId, { attempt = null, bad = new Set(["failure"]) } = {}) {
  const jobs = [];
  const base = attempt ? `actions/runs/${runId}/attempts/${attempt}/jobs` : `actions/runs/${runId}/jobs`;
  for (let page = 1; page <= 20; page++) {
    const r = request(`${base}?per_page=100&page=${page}`);
    if (r?.error) return { error: r.error };
    const batch = r?.json?.jobs || [];
    jobs.push(...batch);
    if (batch.length < 100) return { failed: pausedAttempt(jobs) ? 0 : jobs.filter((j) => bad.has(j?.conclusion)).length };
  }
  return { error: "more than 20 pages of jobs" };
}

/** The empty blob (a path absent on one side merges against it, as add/add does). */
const EMPTY_BLOB = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";

/**
 * `merge=union` paths that both sides changed since their merge base and whose PLAIN-TEXT three-way merge conflicts:
 * what GitHub's mergeability check sees, since it runs no merge driver (#5922). Attributes are read from the tip's
 * tree. A path deleted on one side counts as a conflict (modify/delete). `readGit` injectable.
 * @returns {{ paths: string[], error?: string }}
 */
export function unionTextConflicts(tip, head, readGit = git) {
  const base = readGit(["merge-base", tip, head]);
  if (base.code !== 0 || !base.out) return { paths: [], error: `merge-base failed: ${base.err || base.out || "no common ancestor"}` };
  const changed = (to) => {
    const d = readGit(["diff", "--name-only", "--no-renames", base.out, to]);
    return d.code === 0 ? d.out.split("\n").filter(Boolean) : null;
  };
  const a = changed(tip), b = changed(head);
  if (!a || !b) return { paths: [], error: "git diff failed" };
  const both = a.filter((p) => b.includes(p));
  if (!both.length) return { paths: [] };
  const attr = readGit(["check-attr", "--source", tip, "merge", "--", ...both]);
  if (attr.code !== 0) return { paths: [], error: `git check-attr failed: ${attr.err || attr.out}` };
  const union = attr.out.split("\n").map((l) => l.match(/^(.*): merge: union$/)?.[1]).filter(Boolean);
  const paths = [];
  for (const p of union) {
    const blob = (rev) => { const r = readGit(["rev-parse", "--verify", "--quiet", `${rev}:${p}`]); return r.code === 0 ? r.out : null; };
    const o = blob(base.out) || EMPTY_BLOB, t = blob(tip), h = blob(head);
    if (!t || !h) { paths.push(p); continue; }
    // merge-file exits with the conflict count (0 clean); a negative (255) is an error, not a verdict.
    const m = readGit(["merge-file", "-p", "--object-id", h, o, t]);
    if (m.code > 0 && m.code < 128) paths.push(p);
    else if (m.code !== 0) return { paths: [], error: `git merge-file failed on ${p} (${m.code}): ${m.err}` };
  }
  return { paths };
}

/**
 * merge-gate's `gen` / `ratchets` rows for one localMergeGenCheck result, read as merge-gate's evaluate() reads it
 * (`gen` = g.ok, `ratchets` = g.ratchets.ok; ratchets is absent, "not evaluated", behind a gen FAIL; `g.error` is no
 * row): the rows it FAILs and their evidence. An unreadable merge (fetch or worktree failed) is never a crossing:
 * { error }. Pure. merge-gate.mjs is a protected config path, so the mapping is read here, not exported from there.
 * @returns {{ rows: string[], evidence: string } | { error: string }}
 */
export function mergeCrossing(g) {
  if (!g || g.error) return { error: String(g?.evidence || "no merge result") };
  if (!g.ok) return { rows: ["gen"], evidence: String(g.evidence || "") };
  if (g.ratchets && !g.ratchets.ok) return { rows: ["ratchets"], evidence: String(g.ratchets.evidence || "") };
  return { rows: [], evidence: "" };
}

/** The `reason` of a `tip-crossed` verdict read from a train body's "red alone on the fold" row (#10964). */
export const FOLD_RED = "fold-red";
/** How many recent PRs into the deploy branch are read to find the newest train. */
const TRAIN_SCAN = 30;

/**
 * The newest train PR's `- #<pr>: red alone on the fold (screen on <tip>)[: <why>]` row (merge-train screenAccept, written
 * under "Not in this train" by trainBody) → { screen, why } | null. Pure.
 */
export function foldRedRow(body, pr) {
  if (!Number.isInteger(pr) || pr < 1) return null;
  const m = new RegExp(`^- #${pr}: red alone on the fold \\(screen on ([0-9a-f]{7,40})\\)(?::[ \\t]*([^\\n]*))?$`, "m").exec(String(body || ""));
  return m ? { screen: m[1], why: String(m[2] || "").trim().slice(0, 200) } : null;
}

/** The newest train PR (head ref `train/…`, into the deploy branch, any state) of a `sort=created` desc pulls list,
 *  or null. Pure. */
export function newestTrain(pulls) {
  return (Array.isArray(pulls) ? pulls : []).filter((p) => String(p?.head?.ref || "").startsWith(TRAIN_PREFIX) && p?.base?.ref === DEPLOY)
    .sort((a, b) => Date.parse(b.created_at || "") - Date.parse(a.created_at || ""))[0] || null;
}

/** When a head was pushed, as best known: its first ci.yml run's creation (a push starts one), else its commit date
 *  (never later than the push). → ms since epoch, or NaN. Pure. */
export function headPushedAt(runs, committedAt = "") {
  const t = (Array.isArray(runs) ? runs : []).map((r) => Date.parse(r?.created_at || "")).filter(Number.isFinite);
  return t.length ? Math.min(...t) : Date.parse(committedAt || "");
}

/**
 * The fold-red fact for PR `pr` at a head pushed at `pushedAt`: the newest train's row, counted only when the head was
 * there before that train was created (the row names no head; the screen measured the head the car had then).
 * → { train, screen, why } | null. Pure.
 */
export function foldRedFact({ train, pr, pushedAt }) {
  const row = train ? foldRedRow(train.body, pr) : null;
  const built = Date.parse(train?.created_at || "");
  if (!row || !Number.isFinite(built) || !Number.isFinite(pushedAt) || pushedAt > built) return null;
  return { train: train.number, ...row };
}

/** The newest train PR from the API → { train } | { error }. */
function readNewestTrain(request) {
  const r = request(`pulls?state=all&base=${encodeURIComponent(DEPLOY)}&sort=created&direction=desc&per_page=${TRAIN_SCAN}`);
  return r?.error ? { error: r.error } : { train: newestTrain(r?.json) };
}

// The {code,out,err} git helper is tools/lib/git-run.mjs (audit3 T11).
function git(args, run = spawnSync) { return gitRun(args, { cwd: ROOT, run }); }

/**
 * Gather facts and decide. `readGit` / `request` injectable.
 * @returns {{ ok: boolean, error?: string, branch?: string, head?: string, tip?: string, behind?: boolean, conflict?: boolean,
 *   ci?: string, verdict?: string, why?: string, note?: string|null }}
 */
export function needsSync(branch, { fetch = true, offline = false, readGit = git, request = null, mergeCheck = null,
  headRef = null, pull = null, deployTip: knownTip = undefined, trainCarSkipsMerge = false, mergeCache = null, trains = null } = {}) {
  // Default transport: the shared ETag-cached snapshot (tools/lib/pr-snapshot.mjs).
  let snap = null;
  if (!request) { snap = createSnapshot(); request = snap.get; }
  let note00 = null;
  if (fetch && !offline) {
    const f = readGit(["fetch", "--no-tags", "origin", branch, DEPLOY]);
    if (f.code !== 0) {
      // A deleted head branch (a merged train branch): GitHub keeps every PR head as refs/pull/<n>/head.
      const n = missingRemoteRef(f) ? prNumberOfBranch(request, branch) : null;
      snap?.save();
      const f2 = n ? readGit(["fetch", "--no-tags", "origin", headRefspec(DEPLOY), pullRefspec(n)]) : null;
      if (!f2 || f2.code !== 0) return { ok: false, error: `fetch failed: ${f.err || f.out}` };
      headRef = pullTracking(n);
      note00 = `origin/${branch} is gone: the head is read from refs/pull/${n}/head`;
    }
  }
  const head = readGit(["rev-parse", "--verify", headRef || `origin/${branch}`]);
  const tip = readGit(["rev-parse", "--verify", `origin/${DEPLOY}`]);
  if (head.code !== 0 || tip.code !== 0) return { ok: false, error: `cannot resolve origin/${head.code !== 0 ? branch : DEPLOY}` };
  const behind = readGit(["merge-base", "--is-ancestor", tip.out, head.out]).code !== 0;
  let conflict = false;
  if (behind) {
    // exit 0 clean, 1 conflicts, anything else (>1) is an error, not a verdict.
    const m = readGit(["merge-tree", "--write-tree", "--name-only", tip.out, head.out]);
    if (m.code !== 0 && m.code !== 1) return { ok: false, error: `git merge-tree failed (${m.code}): ${m.err || m.out}` };
    conflict = m.code === 1;
  }
  let unionConflicts = [], note0 = note00, bases = [];
  if (behind && !conflict) {
    const u = unionTextConflicts(tip.out, head.out, readGit);
    if (u.error) note0 = `${note0 ? `${note0}; ` : ""}union paths unchecked (${u.error}): a union-conflict cannot be detected`;
    unionConflicts = u.paths;
    // #8412: a criss-cross (several merge bases) merges clean here and can still read dirty on GitHub.
    const mb = mergeBases(tip.out, head.out, readGit);
    if (mb.error) note0 = note0 ? `${note0}; ${mb.error}` : `${mb.error}: github-dirty cannot be detected`;
    bases = mb.bases;
  }
  let ciBase = "", baseMoved = false, baseMoves = 0, gate = null, boardable = false, screenAlone = null, githubDirty = null;
  let headRuns = [], ci = "unknown", runStartedAt = null, note = note0, failedJobs = null, jobsError = null, attempt = 1, retryFailedJobs = null, deployTip = null, retest = null;
  const addNote = (t) => { note = note ? `${note}; ${t}` : t; };
  // A sweep hands in the PR it already read (`pull`) and the one deploy-tip read (`deployTip`).
  const readPr = () => (pull ? { pr: pull } : openPr(request, branch));
  const carOf = (pr) => { const labels = (pr?.labels || []).map((l) => l?.name || l); return !!pr && pr.state !== "closed" && trainBoardable({ draft: pr.draft, land: labels.includes("land"), hold: labels.includes("hold"), armed: !!pr.auto_merge, branch }); };
  if (behind && !offline) {
    const t = knownTip !== undefined ? knownTip : readDeployTip(DEPLOY, request);
    snap?.save();
    if (t.error) addNote(`deploy tip state unreadable (${t.error}): tip-red cannot be detected`);
    else deployTip = t;
  }
  if (behind && !conflict && !unionConflicts.length && bases.length > 1) {
    const crisscross = `${bases.length} merge bases (criss-cross)`;
    if (offline) addNote(`${crisscross}; offline: GitHub's mergeability not read, github-dirty cannot be detected`);
    else {
      const o = readPr();
      // The pulls LIST carries no `mergeable`; only a full read does.
      const full = o.pr?.number ? (pull && pull.mergeable !== undefined ? { json: pull } : request(`pulls/${o.pr.number}`)) : null;
      snap?.save();
      if (o.error || full?.error) addNote(`${crisscross}; PR unreadable (${o.error || full.error}): github-dirty cannot be detected`);
      else if (!o.pr) addNote(`${crisscross}; no open PR into ${DEPLOY}: github-dirty cannot be detected`);
      else {
        const g = githubMergeability(full.json);
        if (g.dirty) githubDirty = { bases, evidence: g.evidence };
        else if (!g.known) addNote(`${crisscross}; GitHub has not computed mergeability yet (${g.evidence}): re-run for github-dirty`);
      }
    }
  }
  if (behind && !conflict && !offline) {
    const r = request(`actions/workflows/ci.yml/runs?head_sha=${head.out}&per_page=20`);
    snap?.save();
    if (r.error) addNote(`CI state unreadable (${r.error}): only a conflict can be detected`);
    else {
      const runs = r.json?.workflow_runs || [];
      headRuns = runs;
      const s = ciState(runs);
      ci = s.state;
      const run = runs.find((x) => x.id === s.runId);
      runStartedAt = run?.run_started_at || run?.created_at || null;
      if (ci === "cancelled" && s.runId != null) {
        const j = failedJobCount(request, s.runId);
        if (j.error) { jobsError = j.error; addNote(`jobs of cancelled run ${s.runId} unreadable (${j.error}): a cancelled run counts as no`); }
        else failedJobs = j.failed;
      }
      attempt = Number(run?.run_attempt) || 1;
      if (ci === "success" && attempt > 1) {
        let red = 0;
        for (let k = 1; k < attempt && !jobsError; k++) {
          const j = failedJobCount(request, s.runId, { attempt: k, bad: RED_JOB });
          if (j.error) { jobsError = `attempt ${k}: ${j.error}`; addNote(`earlier attempts of run ${s.runId} unreadable (${jobsError}): a retried green counts as no`); }
          else red += j.failed;
        }
        if (!jobsError) retryFailedJobs = red;
      }
      // #5832: the base the run's merge ref sat on. Read for a red run only (a stale green is clean-behind).
      const redish = ci === "failure" || (ci === "cancelled" && failedJobs > 0) || retryFailedJobs > 0;
      if (redish && run) {
        ciBase = ciRecordedBase(run, request);
        if (ciBase) {
          const known = readGit(["cat-file", "-e", `${ciBase}^{commit}`]).code === 0;
          const c = known ? readGit(["rev-list", "--count", "--first-parent", tip.out, `^${head.out}`, `^${ciBase}`]) : null;
          if (!known) addNote(`the run's recorded base ${ciBase.slice(0, 8)} is not in this clone: judged by time only`);
          else if (c.code !== 0) addNote(`git rev-list past the run's base failed: judged by time only`);
          else { baseMoves = Number(c.out) || 0; baseMoved = baseMoves > 0; }
        }
      }
      // #5554: a green head the gate refused on its retest row. The tip merges are counted with merge-gate's own
      // window (the same git reads, the same recorded base), so this verdict and that row cannot disagree.
      if (ci === "success") {
        const st = request(`commits/${head.out}/statuses?per_page=100`);
        if (st.error) addNote(`gate status unreadable (${st.error}): retest-refused and gate-refused cannot be detected`);
        else if ((gate = gateMergeRefusal(st.json)), (retest = gateRetestRefusal(st.json)).refused) {
          const asGate = (args) => { const g = readGit(args); return { status: g.code, stdout: g.out, stderr: g.err }; };
          const t = newerTipPaths({ cwd: ROOT, tip: tip.out, head: head.out, ciAt: run?.created_at || runStartedAt, ciBase: ciBase || ciRecordedBase(run, request), gitRun: asGate });
          if (t.error) addNote(`the retest window is unreadable (${t.error}): retest-refused cannot be confirmed`);
          retest = { ...retest, tipMerges: t.error ? 0 : t.commits.length, commits: t.error ? [] : t.commits };
          // #7837 F4: a train car is not synced for retest alone. An unreadable PR keeps the old verdict (sync).
          const p = readPr();
          if (p.error) addNote(`PR unreadable (${p.error}): whether a train can board it is unknown`);
          boardable = carOf(p.pr || null);
          if (boardable) screenAlone = screenDefersAlone({ tip: tip.out, head: head.out, readGit });
        }
      }
      snap?.save();
    }
  } else if (offline) addNote("offline: CI state not read, only a conflict can be detected");
  const tipNewestAt = behind ? readGit(["log", "-1", "--format=%cI", `${head.out}..${tip.out}`]).out || null : null;
  const facts = { behind, conflict, unionConflicts, githubDirty, ci, runStartedAt, tipNewestAt, failedJobs, jobsError, attempt, retryFailedJobs, tip: deployTip, retest, gate, ciBase, baseMoved, baseMoves, boardable, screenAlone };
  let d = decideSync(facts), merge = null, mergeSkipped = null, foldRed = null;
  // #10964 fold-red: a green `land` PR the newest train left out "red alone on the fold" at this head. Read only where
  // it can change the verdict (a green behind head that read `no`), before the local merge it makes moot.
  if (!offline && behind && !conflict && ci === "success" && d.verdict === "no") {
    const p = readPr();
    const pr = p.pr || null;
    if (p.error) addNote(`PR unreadable (${p.error}): fold-red cannot be detected`);
    else if (pr && pr.state !== "closed" && (pr.labels || []).some((l) => (l?.name || l) === "land")) {
      const t = trains ? trains() : readNewestTrain(request);
      snap?.save();
      if (t.error) addNote(`train PRs unreadable (${t.error}): fold-red cannot be detected`);
      else if (t.train) {
        foldRed = foldRedFact({ train: t.train, pr: pr.number, pushedAt: headPushedAt(headRuns, readGit(["log", "-1", "--format=%cI", head.out]).out) });
        if (foldRed) { facts.foldRed = foldRed; d = decideSync(facts); }
      }
    }
  }
  // tip-crossed: only a green head nothing else decided, and only when the caller asked (it runs gen:check). The
  // merge is merge-gate's own throw-away worktree (no ci time: its retest row is not this verdict's).
  if (mergeCheck && !offline && d.verdict === "no" && behind && ci === "success") {
    // Sweep only (trainCarSkipsMerge): the train's fold screen runs gen, ratchets and the guards on every car, so the
    // ~110 s merge here cannot change what happens to a train car. An unreadable PR is no car: the merge runs.
    const car = trainCarSkipsMerge && (boardable || carOf(readPr().pr || null));
    const cached = car ? null : mergeCache?.get(head.out, tip.out) || null;
    if (car) {
      mergeSkipped = "train-car";
      addNote("local merge skipped: a train car (ready, land, no hold, unarmed); the train's fold screen runs gen, ratchets and the guards on it");
    } else if (cached) { merge = cached; mergeSkipped = "cached"; d = decideSync({ ...facts, merge }); }
    else {
      const g = mergeCheck({ pr: `sync-${head.out.slice(0, 12)}`, head: head.out, headRef: branch, ciAt: null });
      const c = mergeCrossing(g);
      if (c.error) addNote(`the local merge onto the tip is unreadable (${c.error}): tip-crossed cannot be detected`);
      else {
        merge = c; d = decideSync({ ...facts, merge });
        // Only a merge onto the tip this verdict names is that pair's result (the merge fetches the tip itself).
        if (g?.tip === tip.out) mergeCache?.set(head.out, tip.out, c);
      }
    }
    snap?.save();
  }
  const out = { ok: true, branch, head: head.out, tip: tip.out, behind, conflict, unionConflicts, mergeBases: bases, githubDirty, ci, failedJobs, attempt, retryFailedJobs, deployTip, retest, gate, ciBase, baseMoved, merge, foldRed, ...d, note };
  if (mergeSkipped) out.mergeSkipped = mergeSkipped;
  return out;
}

/** `git fetch` failed because the remote has no such ref (a deleted branch): the ref it names, else "". */
export function missingRemoteRef(f) {
  return /couldn't find remote ref (\S+)/i.exec(`${f?.err || ""}\n${f?.out || ""}`)?.[1] || "";
}
const pullTracking = (n) => `refs/remotes/origin/pr/${n}`;
const pullRefspec = (n) => `+refs/pull/${n}/head:${pullTracking(n)}`;
const headTracking = (b) => `refs/remotes/origin/${b}`;
const headRefspec = (b) => `+refs/heads/${b}:${headTracking(b)}`;

/** The number of the newest PR (any state) of head `branch` into the deploy branch, or null. */
function prNumberOfBranch(request, branch) {
  const p = request(branchPrPath(branch, { owner: REPO.split("/")[0], state: "all", perPage: 10 }));
  const hit = Array.isArray(p?.json) ? p.json.find((x) => x?.base?.ref === DEPLOY) : null;
  return Number.isInteger(hit?.number) ? hit.number : null;
}

/** Where sweep mode keeps merge results: { "<head>:<tip>": { rows, evidence, at } }. Ignored (artifacts/). */
export const MERGE_CACHE_FILE = path.join(ROOT, "artifacts/cache/needs-sync-merge.json");
const MERGE_CACHE_MAX = 300;

/**
 * mergeCrossing() results by (head sha, tip sha): the merged tree, and so its gen and ratchets rows, is a function of
 * that pair alone. Advisory: an unreadable or unwritable file is an empty cache. `file` null keeps it in memory.
 * @returns {{ get: (head: string, tip: string) => { rows: string[], evidence: string }|null, set: (head: string, tip: string, c: { rows: string[], evidence: string }) => void }}
 */
export function createMergeCache(file = MERGE_CACHE_FILE) {
  let store = {};
  try { if (file) store = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { store = {}; }
  return {
    get(head, tip) {
      const c = store[`${head}:${tip}`];
      return c && Array.isArray(c.rows) ? { rows: c.rows, evidence: String(c.evidence || "") } : null;
    },
    set(head, tip, c) {
      store[`${head}:${tip}`] = { rows: c.rows, evidence: c.evidence, at: new Date().toISOString() };
      const keys = Object.keys(store);
      for (const k of keys.slice(0, Math.max(0, keys.length - MERGE_CACHE_MAX))) delete store[k];
      if (!file) return;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(store));
        fs.renameSync(tmp, file);
      } catch { /* advisory */ }
    },
  };
}

/** Open PRs into the deploy branch (the pulls list, paged; pr-snapshot's `paths.openPrs` URL, so its memo serves it). */
function openPulls(request) {
  const all = [];
  for (let page = 1; page <= 5; page++) {
    const r = request(`pulls?state=open&base=${encodeURIComponent(DEPLOY)}&per_page=100&page=${page}`);
    if (r?.error) return { error: r.error };
    const batch = Array.isArray(r?.json) ? r.json : [];
    all.push(...batch);
    if (batch.length < 100) return { json: all };
  }
  // A full fifth page means the list was cut: a partial list would read PR 501+ as absent (#11420 m1).
  return { error: "more than 5 pages of open PRs" };
}

/**
 * Many PRs in one pass: ONE fetch of every head, ONE deploy-tip read, then needsSync() per PR on the fetched refs
 * with the cheap pass first (see the header). Read-only. `targets` are { pr: <n> } or { branch: "<name>" }; `allLand`
 * adds every open PR that carries `land`. `readGit` / `request` / `mergeCheck` / `mergeCache` / `prefetch` injectable.
 * @returns {{ ok: boolean, error?: string, tip?: string, results?: object[], counts?: Record<string, number>,
 *   merges?: { run: number, cached: number, skippedTrainCar: number } }}
 *   results[i] = a needsSync() result plus { pr } (a PR that could not be decided is { ok: false, error, pr, branch }).
 */
export function needsSyncSweep(targets, { offline = false, readGit = git, request = null, mergeCheck = null, mergeCache = null, allLand = false, prefetch = null } = {}) {
  let snap = null;
  if (!request) { snap = createSnapshot(); request = snap.get; prefetch = prefetch || snap.prefetch; }
  if (allLand && offline) return { ok: false, error: "--all-land needs the API (not --offline)" };
  /** @type {{ pr: number|null, branch: string, pull: object|null, ref: string, spec: string, error?: string, gone?: boolean, viaBranch?: boolean }[]} */
  const rows = [];
  const byNumber = new Map();
  const all = [...(targets || [])];
  if (!offline && (allLand || all.some((t) => t.pr != null))) {
    const list = openPulls(request);
    if (list.error && allLand) return { ok: false, error: `open PRs unreadable: ${list.error}` };
    for (const p of list.json || []) byNumber.set(p.number, p);
  }
  if (allLand) {
    for (const p of byNumber.values()) {
      if ((p.labels || []).some((l) => (l?.name || l) === "land") && !all.some((t) => t.pr === p.number)) all.push({ pr: p.number });
    }
  }
  for (const t of all) {
    if (t.pr == null) { rows.push({ pr: null, branch: t.branch, pull: null, ref: headTracking(t.branch), spec: headRefspec(t.branch) }); continue; }
    let pull = byNumber.get(t.pr) || null;
    if (!pull && !offline) {
      // Not in the open list: closed, merged, or into another base. Its pull ref still exists.
      const one = request(`pulls/${t.pr}`);
      if (one?.error || !one?.json?.head) { rows.push({ pr: t.pr, branch: "", pull: null, ref: "", spec: "", error: `PR #${t.pr} unreadable: ${one?.error || "no head"}` }); continue; }
      pull = one.json;
    }
    rows.push({ pr: t.pr, branch: pull?.head?.ref || `pr/${t.pr}`, pull, ref: pullTracking(t.pr), spec: pullRefspec(t.pr) });
  }
  if (!offline) {
    // One fetch. A branch that is gone falls back to its PR's pull ref, a missing pull ref to its PR's branch (#14204);
    // git names one missing ref per attempt, and a row can miss twice.
    for (let attempt = 0; ; attempt++) {
      const specs = rows.filter((r) => !r.error).map((r) => r.spec);
      const f = readGit(["fetch", "--no-tags", "origin", headRefspec(DEPLOY), ...specs]);
      if (f.code === 0) break;
      const gone = missingRemoteRef(f);
      const row = gone && attempt < 2 * all.length ? rows.find((r) => !r.error && (r.pr == null || r.viaBranch
        ? gone === r.branch || gone === `refs/heads/${r.branch}` : gone === `refs/pull/${r.pr}/head`)) : null;
      if (!row) return { ok: false, error: `fetch failed: ${f.err || f.out}` };
      if (row.pr != null) {
        const pullRef = `refs/pull/${row.pr}/head`;
        if (!row.viaBranch && row.pull?.head?.ref && row.pull.head.repo?.full_name === REPO) {
          Object.assign(row, { viaBranch: true, spec: `+refs/heads/${row.branch}:${row.ref}` });
        } else row.error = `${pullRef} is missing on origin${row.viaBranch ? `, and so is refs/heads/${row.branch}` : ""}`;
        continue;
      }
      const n = prNumberOfBranch(request, row.branch);
      if (!n) { row.error = `origin/${row.branch} is gone and no PR of that head into ${DEPLOY} was found`; continue; }
      Object.assign(row, { pr: n, ref: pullTracking(n), spec: pullRefspec(n), gone: true });
    }
  }
  const tip = readGit(["rev-parse", "--verify", `origin/${DEPLOY}`]);
  if (tip.code !== 0) return { ok: false, error: `cannot resolve origin/${DEPLOY}` };
  const deployTip = offline ? undefined : readDeployTip(DEPLOY, request);
  // The per-head CI reads go out as one pooled round (pr-snapshot prefetch) instead of one round trip each.
  if (!offline && prefetch) {
    const shas = rows.filter((r) => !r.error).map((r) => readGit(["rev-parse", "--verify", r.ref])).filter((h) => h.code === 0).map((h) => h.out);
    prefetch([...new Set(shas)].map((sha) => `actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`));
  }
  snap?.save();
  const results = [], counts = {}, merges = { run: 0, cached: 0, skippedTrainCar: 0 };
  let trainRead = null;
  const trains = () => (trainRead ||= readNewestTrain(request)); // one train-list read per sweep (#10964)
  for (const r of rows) {
    let ran = false;
    const check = mergeCheck ? (a) => { ran = true; return mergeCheck(a); } : null;
    const v = r.error ? { ok: false, error: r.error }
      : needsSync(r.branch, { fetch: false, offline, readGit, request, mergeCheck: check, headRef: r.ref, pull: r.pull, deployTip, trainCarSkipsMerge: true, mergeCache, trains });
    if (v.ok && r.gone) v.note = `origin/${r.branch} is gone: the head is read from refs/pull/${r.pr}/head${v.note ? `; ${v.note}` : ""}`;
    if (v.ok && r.viaBranch) v.note = `refs/pull/${r.pr}/head is missing on origin: the head is read from refs/heads/${r.branch}${v.note ? `; ${v.note}` : ""}`;
    if (ran) merges.run++;
    if (v.mergeSkipped === "cached") merges.cached++;
    if (v.mergeSkipped === "train-car") merges.skippedTrainCar++;
    const key = v.ok ? v.verdict : "unknown";
    counts[key] = (counts[key] || 0) + 1;
    results.push({ ...v, pr: r.pr, branch: r.branch });
  }
  snap?.save();
  return { ok: true, tip: tip.out, results, counts, merges };
}

/** One sweep line: the single-branch verdict line, then which PR it is. */
export function sweepLine(v) {
  const id = `${v.pr != null ? `pr=#${v.pr} ` : ""}branch=${v.branch}`;
  return v.ok ? `${verdictLine(v)} (${v.why}) ${id}` : `= sync needed: unknown (${v.error}) ${id}`;
}
/** The sweep's exit: 1 a PR needs a sync, else 3 when one could not be decided, else 0. */
export const sweepExitCode = (s) => (!s.ok ? 3 : s.results.some((v) => v.ok && SYNC_VERDICTS.includes(v.verdict)) ? 1 : s.results.some((v) => !v.ok) ? 3 : 0);

/**
 * The CLI's argv, read. `--prs` takes `n,n,…` as the next word or after `=`. Pure.
 * @returns {{ branches: string[], prs: number[], flags: Set<string>, bad: string }}
 */
export function parseArgs(argv) {
  const KNOWN = ["--json", "--offline", "--fetch", "--no-merge-check", "--help", "--all-land"];
  const branches = [], prs = [], flags = new Set();
  let bad = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--prs" || a.startsWith("--prs=")) {
      const v = a === "--prs" ? argv[++i] : a.slice(6);
      const ns = String(v ?? "").split(",").map((x) => x.trim().replace(/^#/, "")).filter(Boolean);
      if (!ns.length || ns.some((x) => !/^[1-9]\d*$/.test(x))) bad = bad || `--prs ${v ?? ""}`.trim();
      else prs.push(...ns.map(Number));
      flags.add("--prs");
    } else if (a.startsWith("--")) { if (KNOWN.includes(a)) flags.add(a); else bad = bad || a; }
    else branches.push(a);
  }
  return { branches, prs: [...new Set(prs)], flags, bad };
}

/** The one verdict line. */
export const verdictLine = (v) => `= sync needed: ${v.verdict}`;
/** Single-branch exit: 0 no sync needed, 1 sync needed, 3 could not decide. */
export const exitCode = (v) => (!v.ok ? 3 : SYNC_VERDICTS.includes(v.verdict) ? 1 : 0);
/** The single-branch CLI's needsSync options: cached refs unless --fetch; --offline never fetches. Pure. */
export const cliOptions = (flags) => ({ fetch: flags.has("--fetch") && !flags.has("--offline"), offline: flags.has("--offline") });
/**
 * The single-branch CLI's output, the verdict line FIRST (stdout), then the notes (stderr). `fetched` says whether the
 * refs were fetched this call; a cached read adds that note, and an unresolvable cached ref names --fetch. Pure.
 * @returns {{ stream: "out"|"err", text: string }[]}
 */
export function cliLines(v, { fetched = false, json = false } = {}) {
  if (!v.ok) return [{ stream: "err", text: `needs-sync: ${v.error}${!fetched && /^cannot resolve /.test(v.error || "") ? " (cached refs: pass --fetch)" : ""}` }];
  if (json) return [{ stream: "out", text: JSON.stringify({ ...v, refs: fetched ? "fetched" : "cached" }, null, 2) }];
  const lines = [{ stream: "out", text: `${verdictLine(v)} (${v.why})` }];
  if (v.note) lines.push({ stream: "err", text: `needs-sync: ${v.note}` });
  if (!fetched) lines.push({ stream: "err", text: `needs-sync: cached refs ${v.head?.slice(0, 8)} on tip ${v.tip?.slice(0, 8)} (no fetch; --fetch re-reads the remote)` });
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const { branches, prs, flags, bad } = parseArgs(argv);
  const sweep = flags.has("--prs") || flags.has("--all-land") || branches.length > 1;
  if (flags.has("--help") || bad || (!sweep && branches.length !== 1)) {
    console.error(`usage: node tools/ci/needs-sync.mjs <branch> [--fetch] [--json] [--offline] [--no-merge-check]
       node tools/ci/needs-sync.mjs <branch> <branch>… | --prs <n,n,…> | --all-land  [--json] [--offline] [--no-merge-check]${bad ? `\nunknown arg: ${bad}` : ""}
verdict line: ${VERDICTS.map((v) => `= sync needed: ${v}`).join(" | ")}
one branch reads the cached origin refs; --fetch fetches the branch and the deploy tip first (slow: background it)
exit: 0 no sync needed (no|tip-red), 1 sync needed (${SYNC_VERDICTS.join("|")}), 2 bad args, 3 could not decide
--no-merge-check skips the local merge onto the tip (merge-gate's gen and ratchets rows): tip-crossed is not detected
sweep (2+ branches, --prs, --all-land = every open PR with \`land\`): one fetch, one line per PR ending pr=#<n> branch=<b>, then = sweep: …;
  the local merge runs only on a green behind head that read no, never on a train car (ready, land, no hold, unarmed), and is cached by (head, tip);
  always one fetch; exit 1 when any PR needs a sync, else 3 when one could not be decided, else 0`);
    process.exit(flags.has("--help") ? 0 : 2);
  }
  const offline = flags.has("--offline");
  const mergeCheck = flags.has("--no-merge-check") ? null : localMergeGenCheck;
  if (sweep) {
    const t0 = Date.now();
    const s = needsSyncSweep([...prs.map((pr) => ({ pr })), ...branches.map((branch) => ({ branch }))],
      { offline, mergeCheck, mergeCache: createMergeCache(), allLand: flags.has("--all-land") });
    if (!s.ok) { console.error(`needs-sync: ${s.error}`); process.exit(3); }
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    if (flags.has("--json")) console.log(JSON.stringify({ tip: s.tip, seconds, counts: s.counts, merges: s.merges, results: s.results }, null, 2));
    else {
      for (const v of s.results) {
        if (v.ok && v.note) console.error(`needs-sync: ${v.pr != null ? `#${v.pr}` : v.branch}: ${v.note}`);
        console.log(sweepLine(v));
      }
      const tally = Object.entries(s.counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");
      console.log(`= sweep: ${s.results.length} PR(s) in ${seconds} s on tip ${s.tip.slice(0, 8)} — ${tally || "none"}; local merges run ${s.merges.run}, cached ${s.merges.cached}, skipped (train car) ${s.merges.skippedTrainCar}`);
    }
    process.exit(sweepExitCode(s));
  }
  const opts = cliOptions(flags);
  const v = needsSync(branches[0], { ...opts, mergeCheck });
  for (const l of cliLines(v, { fetched: opts.fetch, json: flags.has("--json") })) (l.stream === "out" ? console.log : console.error)(l.text);
  process.exit(exitCode(v));
}
