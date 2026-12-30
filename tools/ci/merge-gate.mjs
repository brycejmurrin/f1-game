#!/usr/bin/env node
// merge-gate.mjs — the landing gate: the CI check named `gate` (.github/workflows/land.yml), runnable locally.
// @doc Landing gate (`gate` check): open, hold (Bryce lifts), Plan, CI, config-ok, gen + ratchets + re-test on the merge.
// @section runner
// @skill steward
//
// Why (docs/plans/2026-10-27-orchestration-redesign.md §3, §4.3): GitHub lands PRs; agents never merge. This gate
// is a pure function of GitHub state plus a throw-away merge of the head onto the CURRENT base tip. It writes
// nothing (no receipt, no bus line), reads no bus, and pins no session identity: the branch ruleset requires the
// `gate` check and `land.yml` arms auto-merge when it is green.
//
//   node tools/ci/merge-gate.mjs --pr <n> [--sha <head>] [--check] [--trusted] [--json <path>]
//   (a bare <n> is --pr <n>, --k=v reads as --k v, an unknown flag or stray argument is exit 1: prArg, #13315)
//
// Rows (all must pass; each prints `= gate <row>: ok|FAIL <reason>`, then one final `= merge-gate passed|refused …`
// line, which land.yml reads as the check title):
//   open      the PR is open and not a draft, and its head is the `--sha` the workflow gated (when given)
//   hold      no `hold` label, and the label events walked oldest first: once Bryce has set `hold` in person
//             (performed_via_github_app null), the PR stays held until a LATER unlabel of his own; any other
//             unlabel or re-label in between changes nothing. A hold only an agent ever set is lifted by any
//             removal. (provenance, docs/plans/2026-11-03-agent-surface-reset.md §4.3; tools/ci/lib/provenance.mjs)
//   plan      the body's `## Plan` checklist is closed (ready-gate's parser; an item starting `land:` is ignored);
//             a body with no Plan fails, except a fold bot's PR (author `*[bot]`), whose body has none
//   ci        the `CI` check-run from the GitHub Actions app, in the check suite of a ci.yml workflow run, is
//             `success` on the PR's current head, newest attempt; a run that went green only on a re-run after a
//             failed job (`run_attempt` > 1) fails the row. CREDIT ACROSS A CLEAN TIP-SYNC (D-045, Bryce 2026-11-21
//             ~03:47Z): while the head's own CI is missing or still running, the row passes on a prior head H0's green
//             CI (attempt 1, same rules) when the head is a chain of at most CREDIT_CHAIN_MAX clean tip-sync merges
//             of H0 (cleanTipSync: two parents, the second a deploy first-parent commit, `git merge-tree --write-tree`
//             reproduces the head's tree byte for byte, so no conflict resolution and no hand edit). The row and the
//             summary (`credited=<sha>`) name H0, and the retest row then always runs against H0. A red head CI is
//             never credited over. DEFERRED TO THE TRAIN (D-061, Bryce 2026-12-04 04:48Z "Approve, one PR"): a green
//             run whose selected browser legs ci.yml deferred to the merge train (trainDeferral) is not a verdict
//             for a PR landing ALONE: the row WAITs, marked `ci=TRAIN` (not `ci=WAIT`, which land.yml re-gates), and
//             passes only as a train car (forTrainCar) or on a run that ran the legs.
//   base      the deploy tip is not red on CODE (#5425, Bryce's decision 1 "Gate holds merges, one fixer"): the newest
//             completed pages.yml run on the base branch, read through its jobs (tools/ci/lib/deploy-tip.mjs). A
//             failed job other than a Pages-side publish failure (`deploy` with PLATFORM_STEP failed; run 42880431465)
//             makes the row WAIT (pending, so the next Pages train re-gates). The fixer is never held, two ways:
//             (1) proof: the PR carries `deploy:red` (anyone's, the fixer's claim) AND its head CONTAINS the red
//             run's commit, so the `ci` row's green was earned on top of the red tip; (2) `deploy:red` or `priority`
//             last added by Bryce in person after the red run started. An agent's label without the proof does not
//             count. An infrastructure red holds too and clears on a re-run, the pages.yml cron or route (1).
//             When that run is not on the base tip's own sha (Pages queued or cancelled in a backlog: #5714 + #5634
//             red the tip on 2026-11-19 and eight PRs merged onto it), the tip's own budget tests decide on a worktree
//             of the tip (tools/ci/lib/tip-gate.mjs; ~4 s, cached per sha): a red WAITs like a Pages red, a gate
//             that cannot run WAITs as `unverified`, and the fixer routes are the same with the tip sha as the red.
//   config    a diff touching a CONFIG_PATH (the harness, the gate's own code, the agent config; renames by either
//             name) needs the `config-ok` label, last added by Bryce in person (or, for ROUTINE config paths only, by
//             an agent through the Claude app: PROTECTED_CONFIG_PATH, #5455, D-034), and every push after it must leave the
//             PR's own config diff as the label saw it (configPushState: a tip sync keeps it, #5432); any other diff
//             passes. A package.json diff that is ONLY the generated `test:*` file lists (generatedPkgVerdict) does not count. Replaces the hook "ask".
//   raise     a diff that RAISES a tree-wide ceiling (tests/data/ratchets.json `tree`, plus the tests/data/ratchets.d
//             deltas, compared head vs merge base; a lowered, unchanged or new ceiling is no raise) needs the
//             `ratchet-raise` label, last added by Bryce in person or by an agent through the Claude app (D-042; his
//             own removal vetoes agent re-adds), and newer than the last push touching a ratchet file.
//             Per-file ceilings (`files`, the commit hook's --auto-raise) are not this row's. Bryce's pick, 2026-11-11
//             ~09:10Z: "Build the check (Recommended)" (#5405 option b; .claude/rules/game-code.md).
//   memory    `.claude/memory/` edits carry the `memory-change: <reason>` body marker or the `memory-change` label
//             (ready-gate.mjs memoryVerdict, the same rule the ready flip checks; #10709 H1-6); a train reads it per car
//   gen       clean merge onto the current base tip; `gen:check` passes and the scenery catalog builds there
//   ratchets  tools/check/ratchets.mjs and the whole-tree count tests hold on that same merge result
//             (two PRs under a ceiling alone can be over it together, #3236 + #3237, 2026-10-20)
//   retest    the CI run tested a merge ref as of ITS creation, so a PR merged onto the tip since then is untested in
//             combination (#5407: #5300 × #5392 → deploy red #5396). On the same merge result, the unit tests that
//             BOTH the newer tip merges and the PR select (tooling-fast's own --changed selection, once per side) plus
//             the touched tests/unit files of either side run once (only the touched files when the selection widens
//             to the whole floor); a failing, timed-out, too-broad or un-runnable re-test refuses. Both sides, not
//             either (#5597): a test only the PR selects reads nothing the tip merges changed, so the PR's CI run is
//             still its verdict, and a test only the tip selects was green on the tip. This trusts the selection per
//             side, as ci.yml's --changed guard shards do: a test that reads a path its side's selection does not pin
//             it to is not re-tested.
//             Bryce's pick, 2026-11-11 ~09:02Z: "Quick re-test at merge (Recommended)" (#5407 option b).
//             It catches ACCIDENTAL crossings: the merge result's own scripts (gen:check, the ratchets) ran before it
//             as the same user and could steer it, the same trust the gen and ratchets rows already have.
// A MERGE TRAIN (a head branch starting `train/`, built by tools/ci/merge-train.mjs; docs/notes/MERGE-TRAIN-2026-11-18.md)
// has the same rows, but its config and raise rows are its CARS' rows: the head must be exactly the clean fold of the manifest's car heads
// onto a deploy-branch commit (git objects only: rev-list, merge-tree), and each car must be open at that head, carry
// `land` and pass its own open, hold, plan, ci, config and raise rows (evaluate --trusted per car). Its own diff is
// never read. So Bryce's per-PR labels stay per PR, and a `hold` on any car refuses the train.
// The `distance` row (merge-base at most N game merges behind the tip) was retired 2026-11-03 (plan §6): gen and
// ratchets already run on the real merge result, which is what catches composition reds; the row only bought syncs.
//
// `--trusted` evaluates only the rows that run no code from the PR (open, hold, plan, ci, base, config, raise, memory): GitHub reads only,
// nothing checked out or run. land.yml's `trusted-rows` job runs it, so `post` never takes those rows from the
// artifact of the leg that ran the PR's scripts (WP-L2).
//
// TRAIN LOCAL CACHE (#9340 row E; Bryce 2026-12-08 ~08:01Z "Yes, reuse"): a train's land run at open (its CI still
// running) runs `--check --cache-out <f>`, which keeps the passing gen and ratchets rows of the merge of (head, tip);
// the CI-done land-gate leg passes that file back as `--local-cache <f>` and skips gen:check, the scenery catalog and
// the ratchets only when the PR, the train head, the deploy tip and the merge tree all match (localCacheHit). A moved
// head or tip, or any other mismatch, runs the full local check as before; the retest row always runs live.
//
// Exit: 0 every row ok, 2 a row failed, 3 waiting on CI, 4 trusted API quota backoff, 1 other usage/API/git error. `--check` is accepted (the
// workflow's spelling). `--json <path>` writes the row summary there; nothing else is written outside the
// throw-away worktree under artifacts/merge-gate/.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api, DEPLOY } from "./github-api.mjs";
import { memoryVerdict, planVerdict, nowHint } from "./ready-gate.mjs";
import { renderPkg } from "../gen/gen-test-groups.mjs";
import { exitIfHelp, prArg } from "../lib/cli-args.mjs";
import { AGENT_APP_SLUG, BUS_ISSUE, OWNER, byAgent, byCodex, codexOrchestratorLive, byOwner, describeActor, holdLiftShadow, labelEvents, newestLabelEvent, ownerSet, scriptedShadow } from "./lib/provenance.mjs";
import { readDeployTip } from "./lib/deploy-tip.mjs";
import { runTipGate, tipView, ownWorktreePath, gitReason } from "./lib/tip-gate.mjs";
import { ciEvidenceKey, draftRunEvidence, infraTimeout, isRedJob, landCiEvidence, redLabel } from "./lib/land-ci-evidence.mjs";
import { TRAIN_PREFIX, trainManifest, trainRow, verifyTrain, boardedTrainOf, RETEST_BROAD, treeDiffPaths } from "./merge-train.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The deploy branch's required CI check (ci.yml `ci-verdict`, Bryce 2026-10-15). */
export const REQUIRED_CHECK = "CI";
/** The only app whose `CI` check-run counts: ci.yml runs under GitHub Actions. Any token with `checks: write` can
 * create a check-run named `CI`, but only under its OWN app, so a run from another app (or none) is ignored. */
export const CI_APP = "github-actions";
/** The workflow file whose run must own the `CI` check-run: a job named `CI` in any OTHER workflow (a PR can add one)
 * is an Actions-app check-run too, so the app alone does not pin it (r2 landing-design, WP-L3e). */
export const CI_WORKFLOW = "ci.yml";
/** The label that vetoes a landing (plan §4.1); since 2026-11-03 only Bryce's own click lifts it (the hold row). */
export const HOLD_LABEL = "hold";
/** The label Bryce adds in person to let a PR that raises a tree-wide ratchet ceiling land (the raise row, #5405). */
export const RAISE_LABEL = "ratchet-raise";
/** The ratchet ceiling files: the base table and the per-branch delta fragments (tools/check/ratchets.mjs). */
export const RATCHET_FILE = /^tests\/data\/(ratchets\.json|ratchets\.d\/[^/]+\.json)$/;
export const ratchetFiles = (files) => (files || []).filter((f) => RATCHET_FILE.test(String(f || "").replace(/^\.\//, "")));
/** The label Bryce adds in person to let a PR that edits the agent harness land (the config row). */
export const CONFIG_LABEL = "config-ok";
/** The paths whose edit needs CONFIG_LABEL: the hooks, settings, workflows and actions that enforce every other rule,
 *  the CI tools that compute this gate and the dispatcher, the MCP and hook tooling, the generated-path list, the
 *  package scripts, every host's hook and agent config, the tracked memory and the issue templates. */
/** The gate's import-closure modules (gateClosure in tools/lib/gate-receipt.mjs) that live OUTSIDE tools/ci/ (#5467):
 *  their top level runs when the gate imports them and gen-test-groups decides generatedPkgVerdict, so each is a
 *  config path AND a protected one. A test fails on any closure module either list misses. */
const GATE_MODULE_OUTSIDE_CI = ["tools/gen/gen-test-groups\\.mjs$", "tools/lib/changed-files\\.mjs$", "tools/lib/cli-args\\.mjs$",
  "tools/lib/gate-receipt\\.mjs$", "tools/lib/work-tree-id\\.mjs$",
  // #6528: merge-train's fragment re-snap (resnapTree) reads ceilings through these, inside verifyTrain.
  "tools/check/ratchets\\.mjs$", "tools/check/merge-hygiene\\.mjs$"];
export const CONFIG_PATH = new RegExp("^(" + [
  "\\.claude/hooks/", "\\.claude/settings(\\.local)?\\.json$", "\\.claude/agents/", "\\.claude/memory/",
  "\\.github/workflows/", "\\.github/actions/", "\\.github/ISSUE_TEMPLATE/", "\\.githooks/", "\\.mcp\\.json$",
  "tools/ci/", "tools/hooks/", "tools/mcp/", "tools/lib/generated-paths\\.mjs$", "package\\.json$",
  "\\.cursor/hooks", "\\.codex/hooks", ...GATE_MODULE_OUTSIDE_CI,
].join("|") + ")");
export const isConfigPath = (p) => CONFIG_PATH.test(String(p || "").replace(/^\.\//, ""));
/** The PROTECTED config paths (#5455; D-034 narrowed them on 2026-11-18): only Bryce's own `config-ok` tap covers a
 *  diff that touches one; an agent's `config-ok` covers ROUTINE config paths only (every other CONFIG_PATH). Kept: the
 *  gate (this module, which defines both lists; provenance; deploy-tip; ready-gate; the GitHub client and token, and
 *  the rest of the gate's import closure, under tools/ci/ and outside it (#5467), because a module's top level runs
 *  when the gate imports it — a test pins the closure), the land workflow, and every host's hooks and settings.
 *  D-034 ("Shrink the list") supersedes the 2026-11-11 ci.yml call ("Protect ci.yml"): ci.yml, pick-tests and
 *  preflip-probe are ROUTINE now, still config paths, so they still need a `config-ok`, but an agent's counts. */
export const PROTECTED_CONFIG_PATH = new RegExp("^(" + [
  "tools/ci/merge-gate\\.mjs$", "tools/ci/lib/provenance\\.mjs$", "tools/ci/lib/deploy-tip\\.mjs$", "tools/ci/lib/tip-gate\\.mjs$", "tools/ci/ready-gate\\.mjs$",
  "tools/ci/github-api\\.mjs$", "tools/ci/merge-train\\.mjs$", "tools/ci/github-token\\.mjs$", "tools/ci/lib/land-ci-evidence\\.mjs$",
  "\\.github/workflows/land\\.yml$", "\\.claude/hooks/", "\\.claude/settings[^/]*\\.json$", "tools/hooks/", "\\.githooks/",
  "\\.cursor/hooks", "\\.codex/hooks", ...GATE_MODULE_OUTSIDE_CI,
].join("|") + ")");
export const isProtectedConfigPath = (p) => PROTECTED_CONFIG_PATH.test(String(p || "").replace(/^\.\//, ""));
export const configFiles = (files) => (files || []).filter(isConfigPath);
/** The paths a pulls/<n>/files or compare row names: `filename`, and `previous_filename` for a rename. Pure. */
export const filePaths = (rows) => (rows || []).flatMap((f) => [f?.filename, f?.previous_filename]).filter(Boolean);
/** Row order, which is also print order. */
export const ROWS = Object.freeze(["open", "hold", "plan", "ci", "base", "config", "raise", "memory", "gen", "ratchets", "retest"]);
/** The rows that need the throw-away merge (git + the merge result's code); `--trusted` evaluates none of them. */
export const LOCAL_ROWS = Object.freeze(["gen", "ratchets", "retest"]);
/** The rows `--trusted` evaluates: none of them runs code from the PR. */
export const TRUSTED_ROWS = Object.freeze(ROWS.filter((k) => !LOCAL_ROWS.includes(k)));

const row = (ok, evidence) => ({ ok: !!ok, evidence });
const git = (args, cwd = ROOT, extra = {}) => spawnSync("git", args, { cwd, encoding: "utf8", timeout: 120_000, ...extra });

// ---- pure rows ------------------------------------------------------------------------------------------

/** open: the PR exists, is open and is not a draft. Pure. */
export function openVerdict(pull) {
  if (!pull || !pull.state) return row(false, "no pull request");
  if (pull.state !== "open") return row(false, `PR is ${pull.state}${pull.merged ? " (merged)" : ""}`);
  if (pull.draft) return row(false, `draft: flip ready first — ready-gate, then gh api -X POST repos/{o}/{r}/pulls/${pull.number || "<n>"}/ccr/ready_for_review, then land`);
  return row(true, "open and ready for review");
}

/** hold: no `hold` label, and (when the PR's label events are given) the `hold` events walked in order (created_at,
 *  then list order): an owner's in-person `labeled` sets a hold that only a LATER owner `unlabeled` clears; nothing
 *  anyone else does in between clears it. Labels may be strings or `{ name }` objects (the API's shape); `events`
 *  null skips the provenance half (pure callers without events). Pure. */
export function holdVerdict(labels, events = null, owner = OWNER, ctx = undefined) {
  const names = (labels || []).map((l) => String(typeof l === "string" ? l : l?.name || "").toLowerCase());
  if (names.includes(HOLD_LABEL)) return row(false, `the \`${HOLD_LABEL}\` label is set: whoever set it removes it; one ${owner} set, only his own click`);
  const at = (e) => Date.parse(e?.created_at || "") || 0;
  const walk = labelEvents(events, HOLD_LABEL).map((e, i) => ({ e, i })).sort((a, b) => at(a.e) - at(b.e) || a.i - b.i).map((x) => x.e);
  // A lift must be his AND unshadowed: GitHub records no app on ANY unlabeled event (measured 2026-12-03), so an
  // agent's DELETE reads as byOwner; an agent's comment or app write near it voids the lift. On a train the builder's
  // traces do too, but not the train itself (holdLiftShadow, #9703): his clean lift clears a train hold.
  const sh = (e) => holdLiftShadow(e, { events, comments: [], ...(ctx || {}) }, owner);
  let ownerHold = null, lifted = null, shadowed = null;
  for (const e of walk) {
    if (e.event === "labeled" && byOwner(e, owner)) ownerHold = e;
    else if (e.event === "unlabeled") {
      lifted = e;
      if (ownerHold && byOwner(e, owner)) { const why = sh(e); if (why) shadowed = why; else ownerHold = null; }
    }
  }
  if (ownerHold) {
    return row(false, `hold set by ${owner} at ${ownerHold.created_at || "?"} was not removed by ${owner} himself (last unlabel: ${lifted ? `${describeActor(lifted)} at ${lifted.created_at || "?"}` : "none recorded"}${shadowed ? `; an owner-looking removal is shadowed: ${shadowed}` : ""}): still held until he removes it`);
  }
  return row(true, lifted ? `no \`${HOLD_LABEL}\` label (last removed by ${describeActor(lifted)})` : `no \`${HOLD_LABEL}\` label`);
}

/** The labels that let a PR land over a code-red deploy tip, counted only when Bryce added them in person (#5425). */
export const BASE_ESCAPE_LABELS = Object.freeze(["deploy:red", "priority"]);

/** The label a fixer's PR carries; with the proof (below) it passes `base` whoever set it. */
export const FIXER_LABEL = "deploy:red";

/** Does `head` contain the red run's commit `redSha`? One compare read: "ahead" or "identical" means every commit of
 *  the red tip is in the head, so the head's own CI ran on top of the red. → { contains, redSha } | { error }. */
export function fixerProof({ redSha, head, request }) {
  if (!redSha || !head) return { contains: false, redSha: redSha || null };
  const c = request(`compare/${encodeURIComponent(redSha)}...${encodeURIComponent(head)}`);
  if (c.error) return { error: `compare ${redSha.slice(0, 8)}...${head.slice(0, 8)}: ${c.error}` };
  const status = c.json?.status;
  if (typeof status !== "string") return { error: `compare ${redSha.slice(0, 8)}...${head.slice(0, 8)}: no status in the response` };
  return { contains: status === "ahead" || status === "identical", redSha };
}

/** base: `tip` is tipState() from tools/ci/lib/deploy-tip.mjs. A code red WAITS (pending) unless this PR is the fixer:
 *  (1) proof: FIXER_LABEL is on the PR (set by anyone) and `proof.contains` (fixerProof: the head contains the red
 *  run's commit), so the head's CI ran on top of the red and the `ci` row is the evidence that it is fixed; a later
 *  red has another commit, so the proof never carries over; or
 *  (2) one of BASE_ESCAPE_LABELS is on the PR, its newest event is Bryce's own `labeled` (ownerSet:
 *  performed_via_github_app null, actor the owner), AND that click is newer than the red run's start (`tip.runAt`):
 *  a label he set for an earlier red, or `priority` set for scheduling, does not wave through a later red.
 *  Any other state passes. `events` null honours no owner escape; `proof` null honours no proof. Pure. */
export function baseVerdict(tip, labels, events = null, owner = OWNER, proof = null, ctx = undefined) {
  if (tip?.state !== "code-red" && tip?.state !== "unverified") return row(true, tip?.evidence || "deploy tip state not given");
  const names = (labels || []).map((l) => (typeof l === "string" ? l : l?.name));
  const sha8 = String(tip.sha || "").slice(0, 8) || "?";
  if (names.includes(FIXER_LABEL) && proof?.contains === true) {
    return row(true, `${tip.evidence}; \`${FIXER_LABEL}\` is set and this head contains the red commit ${sha8}: its CI ran on top of the red tip, so the ci row is the proof (the fixer)`);
  }
  const redAt = Date.parse(tip.runAt || "");
  const after = (l) => { const t = Date.parse(newestLabelEvent(events, l)?.created_at || ""); return !!t && !!redAt && t > redAt; };
  // Corroborated (provenance.mjs scriptedShadow): an unmarked add near an agent's comment or app write is not his.
  const shadowOf = (l) => scriptedShadow(newestLabelEvent(events, l), { events, comments: [], ...(ctx || {}) });
  const mine = BASE_ESCAPE_LABELS.filter((l) => ownerSet(labels, events, l, owner) && after(l) && !shadowOf(l));
  const shadowed = BASE_ESCAPE_LABELS.filter((l) => ownerSet(labels, events, l, owner) && after(l) && shadowOf(l));
  if (mine.length) {
    const e = newestLabelEvent(events, mine[0]);
    return row(true, `${tip.evidence}; \`${mine[0]}\` added by ${owner} in person at ${e?.created_at || "?"}: this PR may land over the red tip (the fixer)`);
  }
  const notHis = BASE_ESCAPE_LABELS.filter((l) => names.includes(l));
  const shade = shadowed.length ? `; \`${shadowed[0]}\` looks like his click but is shadowed (${shadowOf(shadowed[0])}), so it is read as an agent's write` : "";
  const why = notHis.length ? `; \`${notHis.join("`, `")}\` is set but not added by ${owner} in person after this red run started (${tip.runAt || "?"}), with no proof that this head contains the red commit ${sha8}, so it does not count${shade}` : "";
  return { ...row(false, `${tip.evidence}: merges wait until the tip is green${why}; the fixer's PR lands with \`${FIXER_LABEL}\` once its head contains ${sha8} (sync-pr --onto-red-tip) and its CI is green, or once ${owner} adds \`${FIXER_LABEL}\` to it himself`), pending: true };
}

/** Which kind of `config-ok` labeled event is this: "owner" (his own click, byOwner), "agent" (owner login through the
 *  Claude app, byAgent), "codex" (a live Codex orchestrator's, D-083 (3): byCodex and `ctx.bus`, #8679's comments,
 *  passes codexOrchestratorLive; routine paths only, like "agent") or null (anything else). Pure. */
export const configLabelKind = (e, owner = OWNER, ctx = undefined) => (e?.event !== "labeled" ? null
  : byOwner(e, owner) ? (ctx && scriptedShadow(e, { comments: [], ...ctx }) ? "agent" : "owner") : byAgent(e, owner) ? "agent"
  : ctx?.bus && codexOrchestratorLive(e, ctx.bus, owner).ok ? "codex" : null);

/** How close (ms) an app-attributed `labeled` must follow an unattributed `unlabeled` of the same label for
 *  the pair to be an agent's remove-and-re-add (#8670, option a). GitHub records no app on DELETE, so that
 *  removal reads as byOwner. #8659 measured 6s (2026-12-04T17:28:51Z → 17:28:57Z). A wider gap stays a veto. */
export const RETAP_WINDOW_MS = 15_000;

/** The owner's own newest `unlabeled` of `label`, when no own `labeled` came after it (walked oldest first, like
 *  hold): it vetoes every agent re-add until his own click (#5455). An unattributed `unlabeled` whose next
 *  same-label event is a `byAgent` `labeled` within RETAP_WINDOW_MS is the agent's own remove half and is
 *  skipped; skipping it does not clear a veto already recorded (#8670). → the event, or null. Pure. */
export function ownerVeto(events, label, owner = OWNER) {
  const at = (e) => Date.parse(e?.created_at || "") || 0;
  const ordered = labelEvents(events, label).map((e, i) => ({ e, i })).sort((x, y) => at(x.e) - at(y.e) || x.i - y.i).map((x) => x.e);
  const retap = new Set();
  for (let i = 0; i < ordered.length - 1; i++) {
    const e = ordered[i], nxt = ordered[i + 1];
    if (e.event !== "unlabeled" || nxt.event !== "labeled" || !byOwner(e, owner) || !byAgent(nxt, owner)) continue;
    const ta = at(e), tb = at(nxt);
    if (ta && tb >= ta && tb - ta <= RETAP_WINDOW_MS) retap.add(e);
  }
  let veto = null;
  for (const e of ordered) {
    if (retap.has(e)) continue;
    if (!byOwner(e, owner)) continue;
    veto = e.event === "unlabeled" ? e : null;
  }
  return veto;
}

/** config: a diff touching a CONFIG_PATH needs `config-ok`, and its newest label event must be a `labeled` one that
 *  counts. The owner's own click covers any diff. An agent's (configLabelKind "agent") covers a diff of ROUTINE config
 *  paths only: one PROTECTED path in the diff needs the owner's click for the whole row; and an owner's own `unlabeled`
 *  voids every later agent re-add until his own `labeled` (#5455). A diff touching none passes. `files` are the PR's
 *  changed paths (filePaths over pulls/<n>/files). `push` (configPushState) binds the label to the head: "after" (a
 *  CONFIG_PATH push came after the label) fails, "unknown" waits; null skips the binding (pure callers only). Pure. */
export function configVerdict(files, labels, events = null, owner = OWNER, push = null, ctx = undefined) {
  const touched = configFiles(files);
  if (ctx?.runnerPolicy) touched.push(TEST_GROUPS);
  if (!touched.length) return row(true, `no config path (harness, CI tools, agent config) in the diff (${(files || []).length} file(s))`);
  const list = (a) => a.slice(0, 4).join(", ") + (a.length > 4 ? ", …" : "");
  const shown = list(touched);
  const prot = touched.filter(isProtectedConfigPath);
  const protNote = prot.length ? `; protected path(s), his own tap only: ${list(prot)}` : "";
  const names = (labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
  const last = newestLabelEvent(events, CONFIG_LABEL);
  if (!names.includes(CONFIG_LABEL)) return row(false, `needs ${CONFIG_LABEL} from ${owner}: the diff edits ${shown}${protNote}`);
  const kind = configLabelKind(last, owner, ctx && { events, ...ctx });
  if (!kind) {
    const codex = byCodex(last, owner) ? `; a Codex orchestrator's counts on routine paths only while live (D-083): ${codexOrchestratorLive(last, ctx?.bus, owner).evidence}` : "";
    if (codex && !prot.length) return row(false, `needs ${CONFIG_LABEL} from ${owner}: the label was last added by ${describeActor(last)}${codex} (the diff edits ${shown})`);
    return row(false, `needs ${CONFIG_LABEL} from ${owner}: the label was ${last ? `last ${last.event === "labeled" ? "added" : "removed"} by ${describeActor(last)}` : "found but its label event was not"} — only his own click, or an agent's (${AGENT_APP_SLUG} app) on routine paths, counts (the diff edits ${shown}${protNote})`);
  }
  if (kind !== "owner") {
    if (prot.length) return row(false, `needs ${CONFIG_LABEL} from ${owner} himself: an agent's label (${describeActor(last)}) covers routine config paths only, and the diff edits protected path(s) ${list(prot)}`);
    const veto = ownerVeto(events, CONFIG_LABEL, owner);
    if (veto) return row(false, `needs ${CONFIG_LABEL} from ${owner}: he removed it himself at ${veto.created_at || "?"}, so an agent's re-add does not count until his own (the diff edits ${shown})`);
  }
  const by = kind === "owner" ? `${CONFIG_LABEL} by owner (${owner}`
    : kind === "codex" ? `${CONFIG_LABEL} by a live Codex orchestrator (D-083), routine paths only (${codexOrchestratorLive(last, ctx.bus, owner).evidence}`
    : `${CONFIG_LABEL} by agent (${AGENT_APP_SLUG} app), routine paths only (${describeActor(last)}`;
  if (push?.state === "after") return row(false, `needs a fresh ${CONFIG_LABEL}: ${push.evidence} after the label at ${last.created_at || "?"} (${by}; remove and re-add it)`);
  if (push?.state === "unknown") return { ...row(false, `${by}) found, head push not resolved yet: ${push.evidence}`), pending: true };
  return row(true, `${by}) at ${last.created_at || "?"} covers ${shown}${push?.evidence ? ` (${push.evidence})` : ""}`);
}

/** The compare API lists at most this many files; a list that long may be truncated. */
export const COMPARE_FILE_CAP = 300;

function gitTreeAt(request, ref) {
  const tr = request(`git/trees/${encodeURIComponent(ref)}?recursive=1`);
  const at = `tree ${String(ref).slice(0, 8)}`;
  if (tr.error) return { error: `${at}: ${tr.error}` };
  if (!Array.isArray(tr.json?.tree) || tr.json.truncated) return { error: `${at} is unreadable or truncated` };
  return { entries: tr.json.tree };
}

/**
 * The PR's own config-path changes at `ref`: the CONFIG_PATH rows of the three-dot `compare/<base>...<ref>` (only the
 * PR's side of the merge base, the diff the PR's Files tab shows). `skipPkg` drops a plain (not renamed) package.json
 * row; `touches` picks the paths (CONFIG_PATH by default). Each row's key holds what the compare shows (names, status, blob sha, patch) plus the file's MODE at `ref`
 * from the recursive tree: the compare never shows a mode, and a `chmod -x` on a hook disables it with the same blob.
 * When enabled, the runner-policy row keys only the authored policy delta at that ref's merge base.
 * → { rows: [{ path, key }] } sorted by path, or { error } when the compare or the tree is unreadable or may be
 * truncated, or a changed config row carries no patch to compare. Side effects only through `request`.
 */
export function ownConfigDiff({ base, ref, request, skipPkg = false, touches = configFiles, runnerPolicy = false }) {
  const at = `${base}...${String(ref).slice(0, 8)}`;
  const cmp = request(`compare/${encodeURIComponent(base)}...${encodeURIComponent(ref)}`);
  if (cmp.error) return { error: `compare ${at}: ${cmp.error}` };
  const files = cmp.json?.files;
  if (!Array.isArray(files)) return { error: `compare ${at} lists no files` };
  if (files.length >= COMPARE_FILE_CAP) return { error: `compare ${at} lists ${files.length} files (the API stops at ${COMPARE_FILE_CAP})` };
  const own = files.filter((f) => touches(filePaths([f])).length && !(skipPkg && f.filename === GENERATED_PKG && !f.previous_filename));
  let modes = null;
  if (own.some((f) => f.status !== "removed")) {
    const tree = gitTreeAt(request, ref);
    if (tree.error) return tree;
    modes = new Map(tree.entries.map((e) => [e.path, String(e.mode || "")]));
  }
  const mb = String(cmp.json?.merge_base_commit?.sha || "").toLowerCase();
  const rows = [];
  if (runnerPolicy && filePaths(files).includes(TEST_GROUPS)) {
    const policy = runnerPolicyAt({ request, head: ref, mb });
    if (policy.error) return policy;
    if (policy.changes.length) rows.push({ path: TEST_GROUPS, key: JSON.stringify(policy.changes) });
  }
  for (const f of own) {
    // The patch pins the base side too: the same head blob over a different base (a resolution that reverts what
    // the tip changed in that file) is a different change. A pure rename has no patch and no changes.
    const patch = typeof f.patch === "string" ? f.patch : (Number(f.changes) === 0 ? "" : null);
    if (patch == null) return { error: `compare ${at}: ${f.filename} has no patch to compare` };
    const mode = f.status === "removed" ? "" : modes.get(f.filename);
    if (f.status !== "removed" && !mode) return { error: `tree ${String(ref).slice(0, 8)} has no mode for ${f.filename}` };
    rows.push({ path: f.filename, key: JSON.stringify([f.filename, f.previous_filename || "", f.status || "", f.sha || "", patch, mode]),
      // The same change with the line numbers and the head blob left out (#6045 defect A): a clean sync that moved
      // the tip's lines elsewhere in the PR's own file keeps it; configPushState still proves where each hunk sits.
      loose: JSON.stringify([f.filename, f.previous_filename || "", f.status || "", hunkBodies(patch), mode]),
      basePath: f.previous_filename || f.filename, status: f.status || "", patch });
  }
  return { rows: rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)), mb };
}

/** A unified-diff patch with every hunk header reduced to `@@`: the hunk bodies (context, removed and added lines)
 *  in order, without the line numbers or the section heading a tip edit elsewhere in the file shifts. Pure. */
export function hunkBodies(patch) {
  return String(patch || "").split("\n").map((l) => (l.startsWith("@@") ? "@@" : l)).join("\n");
}

/** Each hunk's old side (its context and removed lines, in order). Pure. */
export function hunkOldSides(patch) {
  const hunks = [];
  for (const l of String(patch || "").split("\n")) {
    if (l.startsWith("@@")) { hunks.push([]); continue; }
    if (!hunks.length || l.startsWith("\\")) continue;
    if (l[0] === " " || l[0] === "-") hunks[hunks.length - 1].push(l.slice(1));
  }
  return hunks;
}

/** Does each hunk's old side occur exactly once in `text` (the file at the merge base)? Then the hunk bodies alone
 *  pin the head's file: the base is the deploy tip, and every hunk has one place to go. An empty old side (a hunk
 *  into an empty file) is placed only in an empty file. Pure. */
export function hunksPlaced(patch, text) {
  const lines = String(text).split("\n");
  for (const old of hunkOldSides(patch)) {
    if (!old.length) { if (String(text).length) return false; continue; }
    let hits = 0;
    for (let i = 0; i + old.length <= lines.length && hits < 2; i++) {
      let k = 0;
      while (k < old.length && lines[i + k] === old[k]) k++;
      if (k === old.length) hits++;
    }
    if (hits !== 1) return false;
  }
  return true;
}

/**
 * When did the head get pushed relative to the owner's `config-ok` at `labelAt`? Reads ci.yml's pull_request runs of
 * this PR (server timestamps; a commit date can say anything). The head is covered when the label is newer than the
 * head's first run. Otherwise the head at label time (`from`) is the head of the newest run created before the label,
 * and the PR's OWN config-path changes (ownConfigDiff, three-dot against `base`) must be the same at `from` and at
 * the head: the same files, blob shas, patches and file modes, or (#6045) the same hunk bodies and modes when each
 * hunk's old side sits exactly once in the file at the head's merge base (a tip that also edited the PR's own config
 * file elsewhere). A merge of the deploy tip that leaves them alone keeps the label
 * (#5432: 24 of 40 re-clicks in 2026-11-09..11 were such syncs); a commit of the PR, or a conflict resolution, that
 * changes any of them voids it. An unreadable or possibly truncated compare is "unknown" (waits; a fresh click
 * covers it). `pkgGeneratedAt(ref)` → true when package.json's change at `ref` is only the generated test lists:
 * package.json is skipped on both sides only when that holds at the head AND at `from`.
 * → { state: "covered"|"after"|"unknown", evidence, from? } (`from`: the head at label time, once known; the
 * ratchet-raise row reads it). `touches` picks the paths compared (the raise row passes ratchetFiles) and `what`
 * names them. Side effects only through `request` and `pkgGeneratedAt`.
 */
export function configPushState({ pr, head, headRef, labelAt, request, base = DEPLOY, pkgGeneratedAt = null, touches = configFiles, what = "config path", credited = "", runnerPolicy = false }) {
  const t = (iso) => Date.parse(iso || "") || 0;
  const L = t(labelAt);
  if (!L) return { state: "unknown", evidence: "no config-ok label time" };
  const runs = listAll(`actions/workflows/${CI_WORKFLOW}/runs?event=pull_request&branch=${encodeURIComponent(headRef || "")}`, request, (j) => j?.workflow_runs, 10);
  if (runs.error) return { state: "unknown", evidence: `${CI_WORKFLOW} runs: ${runs.error}` };
  const mine = runs.rows.filter((w) => (w?.pull_requests || []).some((p) => Number(p?.number) === Number(pr)) && t(w.created_at));
  const onHead = mine.filter((w) => String(w.head_sha || "").toLowerCase() === head);
  // A credited head (D-045) may have no run of its own yet: its push time is unknown, so skip the "labelled after
  // the push" shortcut and compare the own config diff with the newest run before the label (never looser).
  if (!onHead.length && !credited) return { state: "unknown", evidence: `no ${CI_WORKFLOW} pull_request run of PR #${pr} on ${head.slice(0, 8)} yet` };
  const pushedAt = onHead.length ? Math.min(...onHead.map((w) => t(w.created_at))) : Infinity;
  if (L > pushedAt) return { state: "covered", evidence: `labelled after the head ${head.slice(0, 8)} was pushed` };
  const before = mine.filter((w) => t(w.created_at) < L).sort((a, b) => t(b.created_at) - t(a.created_at))[0];
  if (!before) return { state: "after", evidence: `no run of PR #${pr} predates the label, so the head ${head.slice(0, 8)} was pushed` };
  const from = String(before.head_sha || "").toLowerCase();
  const skipPkg = !!(pkgGeneratedAt && pkgGeneratedAt(head) && pkgGeneratedAt(from));
  const was = ownConfigDiff({ base, ref: from, request, skipPkg, touches, runnerPolicy });
  if (was.error) return { state: "unknown", evidence: was.error };
  const now = ownConfigDiff({ base, ref: head, request, skipPkg, touches, runnerPolicy });
  if (now.error) return { state: "unknown", evidence: now.error };
  const byPath = (d) => new Map(d.rows.map((r) => [r.path, r]));
  const a = byPath(was), b = byPath(now);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
  const changed = paths.filter((p) => a.get(p)?.key !== b.get(p)?.key);
  // #6045 defect A: a clean sync of a tip that ALSO edited one of the PR's own config files changes that file's
  // blob and patch line numbers, never its hunk bodies. Kept only when every hunk's old side sits exactly once in
  // the file at the head's merge base (the deploy tip): then the head's file is that tip file plus the same hunks.
  // A hand edit inside the merge, a dropped tip change, a later own commit or a tip edit inside a hunk's context
  // changes the hunk bodies and voids the label as before.
  const moved = [];
  for (const p of changed) {
    const x = a.get(p), y = b.get(p);
    if (!x || !y || x.loose == null || x.loose !== y.loose || !now.mb || y.status === "added" || y.status === "removed") continue;
    const r = request(`contents/${y.basePath.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(now.mb)}`);
    if (r.error || r.json?.encoding !== "base64" || typeof r.json?.content !== "string") continue;
    if (hunksPlaced(y.patch, Buffer.from(r.json.content, "base64").toString("utf8"))) moved.push(p);
  }
  const differ = changed.filter((p) => !moved.includes(p));
  const also = moved.length ? `; ${moved.length} moved by the tip only (${moved.slice(0, 3).join(", ")}${moved.length > 3 ? ", …" : ""}: same hunks, one place each on ${now.mb.slice(0, 8)})` : "";
  return differ.length
    ? { state: "after", from, evidence: `a push changing the PR's own ${what} diff (${differ.slice(0, 3).join(", ")}${differ.length > 3 ? ", …" : ""}; ${from.slice(0, 8)} → ${head.slice(0, 8)}) came` }
    : { state: "covered", from, evidence: `the PR's own ${what} diff is unchanged since ${from.slice(0, 8)} (${b.size} file(s), same ${moved.length ? "hunks" : "blobs, patches"} and modes${also})` };
}

const RATCHET_TABLE = "tests/data/ratchets.json";
const RATCHET_DIR = "tests/data/ratchets.d";

/** Full-depth gate checkouts normally already contain both compared commits.
 * Read only committed regular blobs, without a worktree checkout, attributes or
 * replacement refs. A fork or historical commit may be absent: use Contents at
 * that exact ref in that case. Errors reading a resident tree are gate errors. */
function localRatchetFiles(ref, root) {
  if (!root || !/^[0-9a-f]{40}$/.test(ref)) return null;
  const object = args => git(["--no-replace-objects", ...args], root);
  const type = object(["cat-file", "-t", ref]);
  if (type.status !== 0) return null;
  if (type.stdout.trim() !== "commit") return { error: `ratchet ref ${ref} is not a commit` };
  const listing = object(["ls-tree", "-r", "-t", "-z", ref, "--", RATCHET_TABLE, RATCHET_DIR]);
  if (listing.status !== 0) return { error: `ratchet tree at ${ref}: ${listing.error || listing.stderr}` };
  const files = new Map(), fragments = [];
  for (const entry of listing.stdout.split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t"), file = entry.slice(tab + 1);
    const [mode, kind, oid] = entry.slice(0, tab).split(" ");
    if (file === RATCHET_DIR && kind !== "tree") return { error: `${file} at ${ref} is not a directory` };
    const fragment = /^tests\/data\/ratchets\.d\/[^/]+\.json$/s.test(file);
    if (file !== RATCHET_TABLE && (!fragment || kind === "tree")) continue;
    if (!/^100(644|755)$/.test(mode) || kind !== "blob" || files.has(file)) return { error: `${file} at ${ref} is not a unique regular blob` };
    files.set(file, oid);
    if (fragment) fragments.push(file);
  }
  const read = file => {
    const oid = files.get(file);
    if (!oid) return { error: `${file} at ${ref} is missing` };
    const blob = object(["cat-file", "blob", oid]);
    if (blob.status !== 0) return { error: `${file} at ${ref}: ${blob.error || blob.stderr}` };
    try { return { json: JSON.parse(blob.stdout) }; } catch (e) { return { error: `${file} at ${ref}: ${e.message}` }; }
  };
  return { read, fragments };
}

/**
 * The effective tree-wide ceilings at `ref`: ratchets.json `tree` plus every ratchets.d delta's `tree` part, with
 * tools/check/ratchets.mjs applyFragments' rule (a delta for a metric the table does not carry moves nothing). Kept
 * here, not imported: the gate must not change when a non-config file does.
 * → { tree: { metric: ceiling } } | { error }.
 */
export function treeCeilingsAt(ref, request, root) {
  const local = localRatchetFiles(ref, root);
  if (local?.error) return local;
  const read = local?.read || ((file) => {
    const r = request(`contents/${file}?ref=${encodeURIComponent(ref)}`);
    if (r.error || r.json?.encoding !== "base64" || typeof r.json?.content !== "string") return { error: `${file} at ${String(ref).slice(0, 8)}: ${r.error || "unreadable"}` };
    try { return { json: JSON.parse(Buffer.from(r.json.content, "base64").toString("utf8")) }; } catch (e) { return { error: `${file} at ${String(ref).slice(0, 8)}: ${e.message}` }; }
  });
  const base = read(RATCHET_TABLE);
  if (base.error) return base;
  const tree = {}, absorb = {};
  for (const [m, v] of Object.entries(base.json?.tree || {})) {
    const c = typeof v === "number" ? v : v?.ceiling;
    if (typeof c === "number" && Number.isFinite(c)) tree[m] = c;
    // B+D (2026-11-20): an entry's `absorb` is growth a PR may add with no label (treeRaises below).
    if (v && typeof v === "object" && Number.isFinite(v.absorb) && v.absorb > 0) absorb[m] = v.absorb;
  }
  let frags = local?.fragments;
  if (!frags) {
    const dir = request(`contents/${RATCHET_DIR}?ref=${encodeURIComponent(ref)}`);
    if (dir.error && !/\b404\b|Not Found/i.test(String(dir.error))) return { error: `${RATCHET_DIR} at ${String(ref).slice(0, 8)}: ${dir.error}` };
    frags = dir.error ? [] : (Array.isArray(dir.json) ? dir.json : []).filter((e) => e?.type === "file" && /\.json$/.test(e.name || "")).map((e) => e.path);
  }
  for (const f of frags.sort()) {
    const r = read(f);
    if (r.error) return r;
    for (const [m, d] of Object.entries(r.json?.tree || {})) {
      if (!Object.hasOwn(tree, m)) continue;
      if (typeof d !== "number" || !Number.isFinite(d)) return { error: `${f}: tree delta ${m} is not a number` };
      tree[m] += d;
    }
  }
  return { tree, absorb };
}

/** The tree metrics whose ceiling is higher at `after` than at `before`, and those `before` carries that `after` does
 *  not: ratchets.mjs measures only the metrics ratchets.json names, so deleting one removes its ceiling, the widest
 *  raise there is (`to: null`, shown as "removed"). A metric only `after` carries is a new ceiling, no raise. Pure. */
export function treeRaises(before, after, absorbBefore = {}, absorbAfter = {}) {
  const b = before || {}, a = after || {}, ab = absorbBefore || {}, aa = absorbAfter || {};
  // B+D (2026-11-20): growth inside the absorb the BASE granted is no raise; a wider absorb is one (`<m> absorb`).
  const inside = (m) => Object.hasOwn(a, m) && ab[m] > 0 && a[m] - b[m] <= ab[m] && (aa[m] || 0) <= ab[m];
  const rows = Object.keys(b).filter((m) => (!Object.hasOwn(a, m) || a[m] > b[m]) && !inside(m))
    .map((m) => ({ metric: m, from: b[m], to: Object.hasOwn(a, m) ? a[m] : null }));
  for (const m of Object.keys(aa)) if (Object.hasOwn(b, m) && aa[m] > (ab[m] || 0)) rows.push({ metric: `${m} absorb`, from: ab[m] || 0, to: aa[m] });
  return rows.sort((x, y) => (x.metric < y.metric ? -1 : x.metric > y.metric ? 1 : 0));
}

/**
 * raise: no tree-wide ceiling rises, or the newest `ratchet-raise` covers the head (`push` from configPushState over
 * the ratchet files). Bryce's own click counts, and so does an agent's (configLabelKind "agent", D-042: Bryce
 * 2026-11-20 "Routine both"), except that his own `unlabeled` vetoes agent re-adds until his own `labeled`. Pure.
 */
export function raiseVerdict(raises, labels, events = null, owner = OWNER, push = null) {
  if (!raises?.length) return row(true, "no tree-wide ratchet ceiling rises or is removed in the diff (per-file ceilings are the commit hook's --auto-raise, not this row's)");
  const shown = raises.slice(0, 4).map((r) => `${r.metric} ${r.from}→${r.to === null ? "removed" : r.to}`).join(", ") + (raises.length > 4 ? ", …" : "");
  const names = (labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
  const last = newestLabelEvent(events, RAISE_LABEL);
  if (!names.includes(RAISE_LABEL)) return row(false, `needs ${RAISE_LABEL} from ${owner}: the diff raises a tree-wide ceiling (${shown}) — lower the count instead, or ask him`);
  const kind = configLabelKind(last, owner);
  if (!kind) {
    return row(false, `needs ${RAISE_LABEL} from ${owner}: the label was ${last ? `last added by ${describeActor(last)}` : "found but its label event was not"} — only his own click, or an agent's (${AGENT_APP_SLUG} app), counts (raises ${shown})`);
  }
  if (kind === "agent") {
    const veto = ownerVeto(events, RAISE_LABEL, owner);
    if (veto) return row(false, `needs ${RAISE_LABEL} from ${owner}: he removed it himself at ${veto.created_at || "?"}, so an agent's re-add does not count until his own (raises ${shown})`);
    const by = `agent (${describeActor(last)})`;
    if (push?.state === "after") return row(false, `needs a fresh ${RAISE_LABEL}: ${push.evidence} after the label by ${by} at ${last.created_at || "?"} (remove and re-add it)`);
    if (push?.state === "unknown") return { ...row(false, `${RAISE_LABEL} by ${by} found, head push not resolved yet: ${push.evidence}`), pending: true };
    return row(true, `${RAISE_LABEL} added by ${by} at ${last.created_at || "?"} covers ${shown}${push?.evidence ? ` (${push.evidence})` : ""}`);
  }
  if (push?.state === "after") return row(false, `needs a fresh ${RAISE_LABEL} from ${owner}: ${push.evidence} after his label at ${last.created_at || "?"} (remove and re-add it)`);
  if (push?.state === "unknown") return { ...row(false, `${RAISE_LABEL} from ${owner} found, head push not resolved yet: ${push.evidence}`), pending: true };
  return row(true, `${RAISE_LABEL} added by ${owner} at ${last.created_at || "?"} covers ${shown}${push?.evidence ? ` (${push.evidence})` : ""}`);
}

/** The PR's own tree raises at `sha`: its ceilings vs those at its merge base with `base` (so a sync, which moves the
 *  merge base, brings other PRs' fragments into both sides and they cancel). → { raises } | { error }. */
export function prRaisesAt(sha, base, request, root) {
  const cmp = request(`compare/${encodeURIComponent(base)}...${encodeURIComponent(sha)}`);
  const mb = cmp.json?.merge_base_commit?.sha;
  if (cmp.error || !mb) return { error: `merge base of ${String(sha).slice(0, 8)}: ${cmp.error || "unreadable"}` };
  const before = treeCeilingsAt(mb, request, root);
  if (before.error) return before;
  const after = treeCeilingsAt(sha, request, root);
  if (after.error) return after;
  return { raises: treeRaises(before.tree, after.tree, before.absorb, after.absorb) };
}

/** Does `now` raise nothing beyond `then` (the raises Bryce saw when he clicked)? Every metric raised now was raised
 *  then by at least as much; a removal is covered only by a removal. Pure. */
export function raisesCovered(now, then) {
  const amt = (r) => (r.to === null ? Infinity : r.to - r.from);
  const was = new Map((then || []).map((r) => [r.metric, amt(r)]));
  return (now || []).every((r) => was.has(r.metric) && amt(r) <= was.get(r.metric));
}

/** The raise row for PR `pr` (GitHub reads only: compare for the merge base, the ceilings at it and at the head).
 *  Bound to what Bryce labelled: a push after his click that touches a ratchet file still counts as covered when the
 *  PR's own raise at the head is no wider than its own raise at the head he labelled, so a sync that brings in other
 *  PRs' ratchets.d fragments does not need a fresh click, and any further raise does. */
export function raiseRow({ pr, head, headRef, base, changed, labels, events, owner = OWNER, request, credited = "", root }) {
  if (!ratchetFiles(changed).length) return row(true, "no ratchet ceiling file in the diff");
  const now = prRaisesAt(head, base, request, root);
  if (now.error) return { error: now.error };
  const raises = now.raises;
  const last = newestLabelEvent(events, RAISE_LABEL);
  let push = raises.length && configLabelKind(last, owner)
    ? configPushState({ pr, head, headRef, labelAt: last.created_at, request, base, touches: ratchetFiles, what: "ratchet file", credited }) : null;
  if (push?.state === "after" && push.from) {
    const then = prRaisesAt(push.from, base, request, root);
    if (then.error) return { error: then.error };
    if (raisesCovered(raises, then.raises)) push = { state: "covered", evidence: `the pushes since ${push.from.slice(0, 8)} touch a ratchet file but raise nothing beyond what he labelled there` };
  }
  return raiseVerdict(raises, labels, events, owner, push);
}

/** plan: the Plan checklist is closed (ready-gate.mjs planVerdict, `land:` items exempt). No Plan fails (skill steward
 *  §Open: every agent PR carries one), except on a fold bot's PR (`author` a `*[bot]` login). Pure. */
export function planRow(body, author = "") {
  const p = planVerdict(body);
  if (p.state === "none" && !/\[bot\]$/.test(String(author || ""))) return row(false, "no ## Plan checklist in the body (skill steward §Open) — add the template's Plan and close it");
  if (p.state === "open") {
    const shown = p.open.slice(0, 3).map((t) => `"${t}"`).join(", ");
    return row(false, `${p.open.length} of ${p.items} Plan item(s) open: ${shown}${p.open.length > 3 ? ", ..." : ""} — tick each with its evidence or strike it with why${nowHint(p.open)}`);
  }
  return row(true, p.state === "none" ? "no ## Plan checklist in the body (a fold bot's PR)" : `Plan closed (${p.items} items)`);
}

/** memory: `.claude/memory/` edits carry the `memory-change: <reason>` body marker or the `memory-change` label
 *  (ready-gate.mjs memoryVerdict, the one rule; docs/notes/AGENT-MEMORY.md), so a PR that edited the tracked memory
 *  after its ready flip, or flipped without ready-gate, is caught at land (#10709 H1-6). A trusted row: it reads the
 *  PR's file list, body and labels from GitHub, no PR code. Pure. */
export function memoryRow(files, body = "", labels = []) {
  const m = memoryVerdict(files, { body: body || "", labels: (labels || []).map((l) => (typeof l === "string" ? l : l?.name || "")) });
  return row(m.code === 0, m.evidence);
}

/**
 * ci: the required check-run on the head from `app` (CI_APP), newest attempt (highest id), success only. `suites`
 * (a Set of check-suite ids of the ci.yml workflow runs on the head) pins it to ci.yml: a check-run of
 * that name in another workflow's suite is ignored. `null` skips the pin (pure callers only). Pure.
 */
export function ciVerdict(checkRuns, name = REQUIRED_CHECK, app = CI_APP, suites = null) {
  let best = null;
  for (const c of checkRuns || []) {
    if (!c || c.name !== name || c.app?.slug !== app) continue;
    if (suites && !suites.has(c.check_suite?.id)) continue;
    if (!best || (c.id || 0) > (best.id || 0)) best = c;
  }
  // Not finished is "waiting", not "refused": a `land` label added while CI still runs must not paint `gate` red.
  if (!best) return { ...row(false, `no ${name} check-run${suites ? ` from ${CI_WORKFLOW}` : ""} on the head yet`), pending: true };
  if (best.status !== "completed") return { ...row(false, `${name} ${best.status}`), pending: true };
  return best.conclusion === "success" ? { ...row(true, `${name} success (check-run ${best.id})`), suite: best.check_suite?.id ?? null } : row(false, `${name} ${best.conclusion}`);
}

/** The one config path a generator owns in part: package.json's `test:*` scripts (tools/gen/gen-test-groups.mjs). */
export const GENERATED_PKG = "package.json";
const TEST_GROUPS = "tests/groups.json";
const GROUP_KINDS = new Set(["node", "browser"]);

/**
 * Is the package.json diff ONLY the generated `test:*` file lists? Inputs are the texts at the merge base and the
 * head. Holds when (1) the deploy branch's own generator (renderPkg) run on the head's tests/groups.json and the BASE
 * package.json reproduces the head package.json byte for byte, so nothing outside the `test:*` scripts changed, and
 * (2) every changed script belongs to a `node`/`browser` group whose kind and flags equal the base's, so only file
 * lists moved (a `command` group, a new group, or a flag change stays a config edit). Any parse or generator error
 * refuses. → { ok, evidence }. Pure.
 */
export function generatedPkgVerdict({ basePkg, headPkg, baseGroups, headGroups, render = renderPkg }) {
  let bp, hp, bg, hg, expected;
  try { bp = JSON.parse(basePkg); hp = JSON.parse(headPkg); bg = JSON.parse(baseGroups); hg = JSON.parse(headGroups); }
  catch (e) { return row(false, `package.json / tests/groups.json unreadable: ${e.message}`); }
  try { expected = render(hg, basePkg); } catch (e) { return row(false, `the test-groups generator refused the head's tests/groups.json: ${e.message}`); }
  if (expected !== headPkg) return row(false, "package.json carries edits the test-groups generator does not reproduce");
  const names = [...new Set([...Object.keys(bp.scripts || {}), ...Object.keys(hp.scripts || {})])].filter((k) => bp.scripts?.[k] !== hp.scripts?.[k]);
  for (const k of names) {
    const b = bg.groups?.[k], h = hg.groups?.[k];
    if (!b) return row(false, `script ${k} has no group at the base (a new group is a config edit)`);
    if (!GROUP_KINDS.has(b.kind) || (h && (h.kind !== b.kind || JSON.stringify(h.flags || []) !== JSON.stringify(b.flags || []))))
      return row(false, `script ${k}: its group's kind or flags changed (only file lists are generated data)`);
  }
  // A node group's script is `run-node-group.mjs <name> <files> --`, and the wrapper reads the group's flags from
  // tests/groups.json at run time: a flags-only change leaves the script text alone, so compare every group too.
  for (const k of Object.keys(hg.groups || {})) {
    const b = bg.groups?.[k], h = hg.groups[k];
    if (b && (h.kind !== b.kind || JSON.stringify(h.flags || []) !== JSON.stringify(b.flags || [])))
      return row(false, `group ${k}: its kind or flags changed (only file lists are generated data)`);
  }
  return row(true, `package.json changes only generated test file lists (${names.join(", ") || "none"})`);
}

/** Read one file at `ref` through the contents API → its text, or null. */
function fileAt(request, file, ref) {
  const r = request(`contents/${file}?ref=${encodeURIComponent(ref)}`);
  if (r.error || r.json?.encoding !== "base64" || typeof r.json?.content !== "string") return null;
  return Buffer.from(r.json.content, "base64").toString("utf8");
}

/** The Contents API can follow an in-repository symlink. Read the proved blob instead. */
function groupsBlobAt(request, ref) {
  if (!/^[0-9a-f]{40}$/.test(ref)) return { error: `no exact ref for ${TEST_GROUPS}` };
  const tree = gitTreeAt(request, ref);
  if (tree.error) return tree;
  const matches = tree.entries.filter((entry) => entry?.path === TEST_GROUPS);
  const [entry] = matches;
  if (matches.length !== 1 || entry.type !== "blob" || !/^100(644|755)$/.test(entry.mode) || !/^[0-9a-f]{40}$/.test(entry.sha))
    return { error: `${TEST_GROUPS} at ${ref.slice(0, 8)} is not a unique regular blob` };
  const blob = request(`git/blobs/${entry.sha}`);
  if (blob.error || blob.json?.sha !== entry.sha || blob.json.encoding !== "base64" || typeof blob.json.content !== "string")
    return { error: `could not read ${TEST_GROUPS} blob ${entry.sha.slice(0, 8)} at ${ref.slice(0, 8)}` };
  return { text: Buffer.from(blob.json.content, "base64").toString("utf8") };
}

/** Project runner inputs without file registration. Keep flags in invocation order. */
function runnerPolicy(text) {
  const doc = JSON.parse(text);
  const record = (value) => value && typeof value === "object" && !Array.isArray(value);
  const strings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
  const groupName = /^test(?::[\w-]+)?$/;
  const groupFields = new Set(["kind", "flags", "cmd", "union", "files"]);
  if (!record(doc?.groups) || (doc.isolatedFiles !== undefined && !strings(doc.isolatedFiles)))
    throw new Error("invalid groups or isolation roster");
  const entries = new Map();
  for (const [name, def] of Object.entries(doc.groups)) {
    if (!groupName.test(name) || !record(def) || Object.keys(def).some((key) => !groupFields.has(key)) ||
        (!GROUP_KINDS.has(def.kind) && def.kind !== "command") ||
        (def.flags !== undefined && !strings(def.flags)) ||
        (def.kind === "command" && typeof def.cmd !== "string") ||
        (def.union !== undefined && (!strings(def.union) || def.union.some((member) => !groupName.test(member)))))
      throw new Error(`invalid policy for ${JSON.stringify(name)}`);
    entries.set(`${name} kind`, def.kind);
    if (def.flags?.length) entries.set(`${name} flags`, def.flags);
    if (def.kind === "command") entries.set(`${name} command`, def.cmd);
    for (const member of def.union || []) entries.set(`${name} union member ${member}`, true);
  }
  for (const file of doc.isolatedFiles || []) entries.set(`isolation of ${file}`, true);
  return entries;
}

/** PR-owned policy changes at one head, independent of package wrapper changes and file membership. */
function runnerPolicyAt({ request, head, mb }) {
  if (!mb) return { error: `merge base of ${head.slice(0, 8)} unreadable for ${TEST_GROUPS}` };
  const baseBlob = groupsBlobAt(request, mb);
  if (baseBlob.error) return baseBlob;
  const headBlob = groupsBlobAt(request, head);
  if (headBlob.error) return headBlob;
  let before, after;
  try {
    before = runnerPolicy(baseBlob.text);
    after = runnerPolicy(headBlob.text);
  } catch (error) {
    return { error: `${TEST_GROUPS} runner policy unreadable: ${JSON.stringify(error.message)}` };
  }
  const fields = [...new Set([...before.keys(), ...after.keys()])].sort();
  const changes = fields.flatMap((field) => {
    const oldValue = before.get(field) ?? null;
    const newValue = after.get(field) ?? null;
    return JSON.stringify(oldValue) === JSON.stringify(newValue) ? [] : [[field, oldValue, newValue]];
  });
  return { changes };
}

/** The generated-lists check for PR head `head` (merge base from compare). → { ok, evidence }. */
export function generatedPkgCheck({ head, base, request }) {
  const cmp = request(`compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
  const mb = cmp.json?.merge_base_commit?.sha;
  if (cmp.error || !mb) return row(false, `merge base of ${head.slice(0, 8)} unreadable${cmp.error ? `: ${cmp.error}` : ""}`);
  const baseGroups = groupsBlobAt(request, mb);
  if (baseGroups.error) return row(false, baseGroups.error);
  const headGroups = groupsBlobAt(request, head);
  if (headGroups.error) return row(false, headGroups.error);
  const basePkg = fileAt(request, GENERATED_PKG, mb);
  const headPkg = fileAt(request, GENERATED_PKG, head);
  if (basePkg == null || headPkg == null) return row(false, "could not read package.json at the merge base or head");
  return generatedPkgVerdict({ basePkg, headPkg, baseGroups: baseGroups.text, headGroups: headGroups.text });
}

// A job that makes an earlier attempt red is land-ci-evidence.mjs isRedJob, the one shared rule (#10589): `failure`,
// `timed_out`, `startup_failure`, or a `cancelled` job whose started_at → completed_at reached its ci.yml
// `timeout-minutes` (GitHub reports a timeout kill as `cancelled`). A superseded cancel (#8501) or a skip is not red.

/**
 * ci.yml's DERIVED jobs: a `failure` of one only restates another job's result, so it is not a failure of its own
 * (#8501: run 46818231323 attempt 1 was one cancelled macOS job plus the `CI` aggregator, and #8177's re-run was
 * refused). Per ci.yml job id: `names` its check-run name(s), `step` the one step it fails in when it restates, `of`
 * the name prefixes of the jobs it restates (empty: every job). `earlyExitStep` is the name prefix of the step a
 * browser leg fails in when tools/ci/leg-early-exit.mjs stops it because another job is already red (#8385).
 * ci.yml lines at 1a51d399: guards :811-:822, sweeps-roll-up :1493-:1500, selected-verdict :3100-:3226, ci-verdict
 * :3430-:3472 (ci-verdict.mjs: a needed job `failure` or `cancelled` is bad), early exit :2890 and :2933.
 * tests/unit/merge-gate.test.mjs pins every name, step and prefix against ci.yml: a rename there fails the test.
 */
export const DERIVED_CI_JOBS = Object.freeze({
  jobs: Object.freeze({
    guards: Object.freeze({ names: ["Structural guards"], step: "Tooling halves must be green", of: ["Structural guards ("] }),
    "sweeps-roll-up": Object.freeze({ names: ["Per-circuit geometry sweeps"], step: "Every sweep shard succeeded or the planner proved no sweep applies", of: ["Per-circuit geometry sweeps ("] }),
    "selected-verdict": Object.freeze({ names: ["Selected specs (verdict)"], step: "One answer for the change-aware gate", of: ["Selected specs (change-aware gate)", "Structural guards"] }),
    "ci-verdict": Object.freeze({ names: [REQUIRED_CHECK, "CI (draft fast tier)"], step: "Aggregate job results", of: [] }),
  }),
  earlyExitStep: "Is this run already red?",
});

/**
 * D-061 (Bryce 2026-12-04 04:38Z "skip the full ready-stage CI run when the train will run the same tests anyway",
 * 04:48Z "Approve, one PR"): a ready PR run may defer its `selected` browser legs to the merge train, which runs
 * them on the fold. ci.yml's selected-verdict job then runs the step named here, and only then (its `if:` is the
 * select job's `selected_deferred` output). tests/unit/merge-gate.test.mjs pins both names against ci.yml.
 */
export const TRAIN_DEFER = Object.freeze({ job: "Selected specs (verdict)", step: "Selected legs deferred to the merge train" });

/** D-078 (#12247; Bryce adopted #7109 M2, 2026-12-15): a ready flip whose green draft run (attempt 1, same head, same
 *  base) proves the car skips ci.yml's ready-only jobs and marks the run with this step. Like TRAIN_DEFER it lands
 *  the PR only as a train car, and only after draftProofVerdict re-checks that draft run here. */
export const DRAFT_PROOF = Object.freeze({ job: "Selected specs (verdict)", step: "Ready tier stands on the green draft run" });

/**
 * Did this ci.yml run defer its selected legs to the train? `run` is the workflow run backing the ci row (the head's
 * own or the credited H0's). Reads the newest attempt's jobs: the deferral step concluded `success` in the verdict
 * job → deferred. → { deferred: boolean } | { error } (an unreadable list is an error, never a pass).
 */
export function trainDeferral(run, request) {
  if (!run?.id) return { error: `${CI_WORKFLOW}: no run behind the green ${REQUIRED_CHECK} to read a train deferral from` };
  const jobs = listAll(`actions/runs/${run.id}/jobs?filter=latest`, request, (j) => j?.jobs, 5);
  if (jobs.error) return { error: `jobs of ${CI_WORKFLOW} run ${run.id}: ${jobs.error}` };
  const marked = (m) => jobs.rows.some((j) => String(j?.name || "").replace(/^ci \/ /, "") === m.job
    && (Array.isArray(j?.steps) ? j.steps : []).some((s) => s?.name === m.step && s?.conclusion === "success"));
  return { deferred: marked(TRAIN_DEFER), draftProof: marked(DRAFT_PROOF) };
}

/** D-078: does the draft run behind a draft-proof ready `run` really prove `sha`? The newest PR-scoped ci.yml run on
 *  `sha` older than `run` must carry a green `CI (draft fast tier)` on attempt 1, and its guards record must name the
 *  same base as the ready run's (the 15-F5 guard). → row (ok or a refusal that asks for a fresh push) | { error }. */
export function draftProofVerdict({ pull, sha, run, request, record = ciRecord }) {
  const ev = draftRunEvidence(pull, sha, run?.id, request);
  if (ev.error) return { error: `draft proof on ${sha.slice(0, 8)}: ${ev.error}` };
  const redo = "push a fresh commit: its ready run runs the full ready tier";
  if (!ev.run) return row(false, `${REQUIRED_CHECK} run ${run?.id} claims a draft proof, but no draft run on ${sha.slice(0, 8)} precedes it — ${redo}`);
  if (ev.check?.conclusion !== "success") return row(false, `${REQUIRED_CHECK} run ${run.id} claims a draft proof, but draft run ${ev.run.id} on ${sha.slice(0, 8)} is ${ev.check ? ev.check.conclusion || ev.check.status || "pending" : "not a green draft fast tier"} — ${redo}`);
  if (ev.run.run_attempt !== 1) return row(false, `draft run ${ev.run.id} passed only on attempt ${ev.run.run_attempt}: a pass that needed a retry is a red — ${redo}`);
  const drafted = record(ev.run, request).base, ready = record(run, request).base;
  if (!drafted || drafted !== ready) return row(false, `draft run ${ev.run.id} tested base ${drafted.slice(0, 8) || "unknown"}, ready run ${run.id} base ${ready.slice(0, 8) || "unknown"}: the base moved — ${redo}`);
  return row(true, `draft run ${ev.run.id} green on attempt 1, same head ${sha.slice(0, 8)} and base ${ready.slice(0, 8)} (D-078)`);
}

/**
 * #15689: a run that starts while ci-freeze pauses CI (`dispatch:ci-pause`, or a draft under a red tip) skips every
 * heavy job, and its aggregator fails at `refusalStep` so the skips never read green; ci-resume.yml re-runs it when the
 * brake lifts. That attempt tested nothing, so it is no retry (rule 9 is about a test that failed). The names are
 * ci-freeze.mjs FREEZE_JOB / PAUSED_STEP and ci.yml's ci-verdict step, copied (an import would put ci-freeze.mjs in
 * the gate's protected closure); tests/unit/merge-gate.test.mjs pins all three.
 */
export const CI_PAUSE = Object.freeze({ freezeJob: "ci-freeze", pausedStep: "Paused: CI held (resumes automatically)", refusalStep: "Not paused by ci-freeze" });

const failedSteps = (j) => (Array.isArray(j?.steps) ? j.steps : []).filter((s) => s?.conclusion === "failure").map((s) => String(s?.name || ""));
/** A job that ran to a verdict of its own: neither red nor cancelled (a job with no conclusion yet counts as not ok). */
const OK_JOB = new Set(["success", "skipped", "neutral"]);

/**
 * One attempt's jobs (the jobs API rows: name, conclusion, steps[]) → { red: the jobs that failed on their own,
 * derived: how many failures were only restatements }. A red job is derived, and not counted, only when
 *  - it is a leg stopped by the early exit: `failure`, at least one failed step, every failed step the early-exit
 *    step (a leg whose spec failed has another failed step and stays red); or
 *  - it is a DERIVED_CI_JOBS job that concluded `failure`, any failed step it reports is its restating step, AND the
 *    attempt holds a job it restates (`of`) that did not pass: failed, cancelled or stopped, OR an infraTimeout job
 *    (#13780: a set-up kill in `ci-freeze` skips every job downstream, so `Structural guards` fails over skipped
 *    halves). With neither the aggregator failed for a reason of its own and stays red.
 * A red job is paused (#15689), and counted in `paused` (the key is present only then), only when ALL of: it is the
 * ci-verdict aggregator, it concluded `failure`, it reports failed steps and each is CI_PAUSE.refusalStep, the
 * attempt's `ci-freeze` job succeeded with CI_PAUSE.pausedStep a success, and every other job of the attempt is
 * success, skipped or neutral. Anything else beside it (a failed, cancelled or unfinished job, a second failed step,
 * no freeze mark) leaves the aggregator a red of its own.
 * `timed_out`, `startup_failure` and a cancel at its timeout are never derived. Rule 9 is unchanged: any other red job
 * refuses. `timeouts`: the ci.yml timeout table (land-ci-evidence ciJobTimeouts; default the checkout's ci.yml). Pure
 * given `timeouts`.
 */
export function rootFailures(jobs, timeouts) {
  const rows = (jobs || []).map((j) => ({ j, name: String(j?.name || "").replace(/^ci \/ /, "") }));
  const spec = (name) => Object.values(DERIVED_CI_JOBS.jobs).find((d) => d.names.includes(name));
  const red = [];
  let derived = 0, paused = 0;
  const frozen = rows.some((o) => o.name === CI_PAUSE.freezeJob && o.j?.conclusion === "success"
    && (Array.isArray(o.j.steps) ? o.j.steps : []).some((s) => s?.name === CI_PAUSE.pausedStep && s?.conclusion === "success"));
  for (const { j, name } of rows) {
    if (!isRedJob(j, timeouts)) continue;
    const steps = failedSteps(j);
    if (frozen && j.conclusion === "failure" && DERIVED_CI_JOBS.jobs["ci-verdict"].names.includes(name) && steps.length > 0
      && steps.every((s) => s === CI_PAUSE.refusalStep) && rows.every((o) => o.j === j || OK_JOB.has(o.j?.conclusion))) { paused++; continue; }
    const d = j.conclusion === "failure" ? spec(name) : undefined;
    const stopped = j.conclusion === "failure" && !d && steps.length > 0 && steps.every((s) => s.startsWith(DERIVED_CI_JOBS.earlyExitStep));
    const restates = !!d && steps.every((s) => s === d.step)
      && rows.some((o) => o.j !== j && ((!OK_JOB.has(o.j?.conclusion) && (!d.of.length || d.of.some((p) => o.name.startsWith(p)))) || infraTimeout(o.j, timeouts)));
    if (stopped || restates) derived++;
    else red.push({ name: j.name, conclusion: redLabel(j, timeouts) });
  }
  return { red, derived, ...(paused ? { paused } : {}) };
}

/**
 * ci, retry half: the ci.yml run that owns the green `CI` check-run passed only on a re-run (`run_attempt` > 1) and an
 * earlier attempt had a red job → the row fails (AGENTS.md rule 9: a pass that needed a retry is a red). `run` is the
 * workflow run ({ id, run_attempt }); reads actions/runs/<id>/attempts/<n>/jobs for each earlier attempt. An earlier
 * attempt that ci-freeze paused (rootFailures `paused`, #15689) ran no test and is named as paused, not as a red.
 * → { ok, evidence } | { error }. Side effects only through `request`.
 */
export function ciRetryVerdict(run, request) {
  const attempt = Number(run?.run_attempt) || 1;
  if (attempt <= 1) return row(true, "first attempt");
  const red = [], paused = [];
  let derived = 0;
  for (let n = 1; n < attempt; n++) {
    const jobs = listAll(`actions/runs/${run.id}/attempts/${n}/jobs`, request, (j) => j?.jobs, 5);
    if (jobs.error) return { error: `jobs of ${CI_WORKFLOW} run ${run.id} attempt ${n}: ${jobs.error}` };
    const roots = rootFailures(jobs.rows);
    derived += roots.derived;
    if (roots.paused) paused.push(n);
    for (const j of roots.red) red.push(`${j.name} (attempt ${n}: ${j.conclusion})`);
  }
  if (!red.length && paused.length && !derived) return row(true, `attempt ${attempt}; attempt ${paused.join(", ")} paused by ${CI_PAUSE.freezeJob} (it failed only at "${CI_PAUSE.refusalStep}", every other job skipped): no job failed, not a retry`);
  if (!red.length && derived) return row(true, `attempt ${attempt}; earlier attempts had no failed job of their own (${derived} derived: an aggregator or an early-exit leg restating a cancelled or stopped job)`);
  if (!red.length) return row(true, `attempt ${attempt}; earlier attempts had no failed job`);
  return row(false, `${REQUIRED_CHECK} passed only on re-run ${attempt} of ${CI_WORKFLOW} run ${run.id}: ${red.slice(0, 3).join(", ")}${red.length > 3 ? ", …" : ""} failed before — a pass that needed a retry is a red: push a fresh commit, or quarantine the test by name in tests/data/flaky-quarantine.json`);
}

// ---- ci credit across a clean tip-sync (D-045) ---------------------------------------------------------------

/** How many clean tip-sync merges the credit walks back through (H2 → H1 → H0). */
export const CREDIT_CHAIN_MAX = 5;

/**
 * Is `sha` a CLEAN tip-sync of its first parent? → { ok: true, parent, tip } | { ok: false, why }. All four hold:
 * exactly two parents; the second is a first-parent commit of the deploy branch (`firstParents`, a Set) and not
 * already in the first; and `git merge-tree --write-tree <parent> <tip>` merges without a conflict to the SAME tree
 * as `sha`, so the commit carries no conflict resolution and no hand edit. Git objects only, in `cwd`.
 */
export function cleanTipSync({ cwd, sha, firstParents, gitRun = git }) {
  const short = String(sha).slice(0, 8);
  const p = gitRun(["rev-list", "--parents", "-n", "1", sha], cwd);
  if (p.status !== 0) return { ok: false, kind: "unknown", why: `${short} is not in this clone` };
  const [, parent, tip, ...more] = String(p.stdout || "").trim().split(/\s+/);
  if (!parent || !tip || more.length) return { ok: false, kind: "not-merge", why: `${short} is not a two-parent merge` };
  if (!firstParents.has(tip)) return { ok: false, kind: "off-deploy", why: `${short}'s second parent ${tip.slice(0, 8)} is not a first-parent commit of the deploy branch` };
  if (gitRun(["merge-base", "--is-ancestor", tip, parent], cwd).status === 0) return { ok: false, kind: "noop", why: `${short} merges nothing new (${tip.slice(0, 8)} is already in ${parent.slice(0, 8)})` };
  const m = gitRun(["merge-tree", "--write-tree", "--no-messages", parent, tip], cwd);
  if (m.status !== 0) return { ok: false, kind: "conflict", why: `${short}: merging ${tip.slice(0, 8)} into ${parent.slice(0, 8)} conflicts (a resolved merge needs its own CI)` };
  const want = String(m.stdout || "").trim().split("\n")[0];
  const have = gitRun(["rev-parse", `${sha}^{tree}`], cwd);
  if (have.status !== 0 || String(have.stdout || "").trim() !== want) return { ok: false, kind: "edited", why: `${short}'s tree differs from the clean merge of ${parent.slice(0, 8)} and ${tip.slice(0, 8)}: a hand edit needs its own CI` };
  return { ok: true, parent, tip };
}

/**
 * The ci row's credit (D-045, Bryce 2026-11-21 ~03:47Z "Credit CI across sync"): when the head's own ci.yml `CI` is
 * missing or still running, walk back first parents through CLEAN tip-sync merges only (cleanTipSync), at most
 * CREDIT_CHAIN_MAX hops, and credit the first prior head whose CI is green under the SAME rules the row applies to a
 * head (ciVerdict on ci.yml's suites, ciRetryVerdict: attempt 1 or no earlier red job). A red CI on a hop, a hop that
 * is not a clean sync, or the cap ends the walk with no credit. The retest row must then run against the credited
 * head (evaluate passes `credited`). `ciOf(sha)` → { verdict, run } | { error }. → { credit } | { none } | { error }.
 */
export function creditPriorCi({ cwd, head, base, ciOf, gitRun = git, max = CREDIT_CHAIN_MAX }) {
  const fp = gitRun(["rev-list", "--first-parent", `refs/remotes/origin/${base}`], cwd);
  if (fp.status !== 0) return { error: `git rev-list --first-parent ${base}: ${(fp.stderr || "").trim().split("\n")[0]}` };
  const firstParents = new Set(String(fp.stdout || "").split("\n").map((l) => l.trim()).filter(Boolean));
  const hops = [];
  let cur = head;
  for (let i = 1; i <= max; i++) {
    const s = cleanTipSync({ cwd, sha: cur, firstParents, gitRun });
    if (!s.ok) return { none: s.why, kind: s.kind };
    hops.push(s);
    cur = s.parent;
    const c = ciOf(cur);
    if (c.error) return { error: c.error };
    if (c.verdict.ok) return { credit: { sha: cur, run: c.run, hops, evidence: c.verdict.evidence, proof: c.proof } };
    if (!c.verdict.pending) return { kind: "red", none: `prior head ${cur.slice(0, 8)}'s CI is not green (${c.verdict.evidence})` };
  }
  return { kind: "cap", none: `no green CI within ${max} clean tip-syncs of the head` };
}

// ---- git-backed rows --------------------------------------------------------------------------------------

/**
 * The shrink-only ratchets, run on the MERGE RESULT (cwd = the merged worktree): tools/check/ratchets.mjs (file and
 * tree-wide metrics, the pin counters among them; exit 1 on overage) and the whole-tree count tests (system audit
 * 2026-10-26: 63 of 86 named red-PR failures in three days). The PR's own CI tests the merge ref as of ITS last run;
 * a base that moved afterwards is not covered. Returns { ok, evidence }; a check that cannot run is a failure.
 */
/**
 * The environment for code from the merge result (gen:check, the ratchet tests): the PR's own scripts run there, so
 * no token and none of the runner's file-command paths (GITHUB_OUTPUT, GITHUB_ENV, …) a script could write a forged
 * verdict through. Defence in depth only: the parent's environment is readable by the same uid, so land.yml runs this
 * gate in a job whose token is read-only (`land-gate`), and a separate job with no repo code posts the check. Pure.
 */
export function untrustedEnv(env = process.env) {
  const out = { ...env };
  for (const k of Object.keys(out)) {
    if (/TOKEN|SECRET|^GH_|^ACTIONS_|^GITHUB_(OUTPUT|ENV|PATH|STATE|STEP_SUMMARY)$/.test(k)) delete out[k];
  }
  return out;
}

export function ratchetsOnMerge({ cwd = ROOT, run = spawnSync } = {}) {
  const tail = (r) => `${r.stdout || ""}\n${r.stderr || ""}`.split("\n").map((l) => l.trim()).filter(Boolean).slice(-2).join(" | ").slice(0, 220);
  const counted = [
    ["assert-match ceiling", "assert-match-ratchet"], ["source-pin ceiling", "source-pin-hygiene"],
    ["vm-filename ceiling", "vm-filename-lint"], ["test-groups", "test-groups"],
    ["docs-integrity", "docs-integrity"], ["output-surface", "output-surface"],
  ];
  const steps = [
    { name: "ratchets.mjs", argv: ["tools/check/ratchets.mjs"] },
    ...counted.map(([name, file]) => ({ name, argv: ["--test", `tests/unit/${file}.test.mjs`] })),
  ];
  // `node --test` started inside another node test inherits NODE_TEST_CONTEXT and then exits 0 on a failing test
  // (measured 2026-10-21). The worktree's HEAD is the base tip and its working tree the merge result, so the pin
  // counters judge the growth THIS merge adds (ratchets.mjs ratchetMode), not an overage the tip already carries.
  const env = { ...untrustedEnv(), APEX_RATCHET_BASE_REF: "HEAD" };
  delete env.NODE_TEST_CONTEXT;
  delete env.APEX_RATCHET_ABSOLUTE;
  const bad = [];
  for (const s of steps) {
    const r = run(process.execPath, s.argv, { cwd, env, encoding: "utf8", timeout: 180_000, maxBuffer: 16 << 20 });
    if (r.error || r.status !== 0) {
      const sites = `${r.stdout || ""}`.match(/\d+ [\w. -]+ \(ceiling \d+[^)]*\)/);
      bad.push(`${s.name}: ${sites ? sites[0] : r.error ? r.error.message : tail(r) || "exit " + r.status}`);
    }
  }
  return bad.length
    ? { ok: false, evidence: `over a ratchet on the merge result: ${bad.join("; ")} — convert the pins or extract, never raise the ceiling for someone else's overage` }
    : { ok: true, evidence: "ratchets.mjs and the whole-tree count tests hold on the merge result" };
}

// ---- retest: the merge's newer half -------------------------------------------------------------------------

/** How far before the CI run's creation a tip merge still counts as "maybe not in its merge ref": GitHub builds
 *  refs/pull/<n>/merge when the event fires, a little before the run is created, so a merge just before it may be
 *  missing. A wider window only re-tests more (stricter), never less. */
export const RETEST_MARGIN_MIN = 15;
/** Cap on one re-test (the land-gate job is 20 min with gen:check and the ratchets): a timeout refuses. */
export const RETEST_TIMEOUT_MS = 420_000;
/** The estimate line the retest row refuses at for breadth (80% of RETEST_TIMEOUT_MS: the measured timings are a
 *  median, a runner is slower); merge-train's screen caps a train's cars by the same line (retestBound). */
export const RETEST_REFUSE_MS = RETEST_TIMEOUT_MS * 0.8;
const UNIT_TEST = /^tests\/unit\/.+\.test\.mjs$/;
/** Workers for the re-test (a land-gate runner has 4 vCPU, gen:check and the ratchets already ran; the committed
 *  timings the estimate reads were recorded at 4 workers). 2 until #5597: the 56 files both sides of #5568 × #5566
 *  selected measured 339 s at 2 and 226 s at 3, against the 336 s refusal line. */
export const RETEST_JOBS = 3;
/** tooling-fast's per-file bound for the re-test, inside RETEST_TIMEOUT_MS: it only stops a hung file's grandchildren
 *  (ci.yml's own bound is tooling-fast's 600 s default). 180 until #5597: the files every js/ change selects run
 *  longer than that on a runner (apex-tools-mcp.test.mjs 226.8 s, select-specs.test.mjs 188.2 s in ci.yml run
 *  43939091964), so the bound would have failed a green file as a crossing. */
export const RETEST_FILE_TIMEOUT_S = 300;

/**
 * The first-parent commits on `tip` that are not in `head` and are newer than `ciAt` − RETEST_MARGIN_MIN, and the
 * paths each changed against its first parent, plus the PR's own paths (merge-base..head). Git only, in `cwd` (the
 * throw-away worktree). → { commits, newer, pr } | { error }.
 */
export function newerTipPaths({ cwd, tip, head, ciAt, ciBase = "", gitRun = git }) {
  const at = Date.parse(String(ciAt || ""));
  if (!Number.isFinite(at)) return { error: `the CI run's creation time is unreadable (${JSON.stringify(ciAt ?? null)})` };
  const since = new Date(at - RETEST_MARGIN_MIN * 60_000).toISOString();
  const lines = (r) => String(r.stdout || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const list = gitRun(["rev-list", "--first-parent", `--since=${since}`, tip, `^${head}`], cwd);
  if (list.status !== 0) return { error: `git rev-list on ${String(tip).slice(0, 8)}: ${(list.stderr || "").trim().split("\n")[0]}` };
  // A date is not a commit (reuse-draft-fast.sh, 2026-11-10): when the run recorded the base its merge ref sat on
  // (the `apex-guards` annotation), every first-parent tip commit after THAT base is re-tested too. Union only: the
  // record can widen the window, never narrow it; an unreadable or unknown base leaves the time window alone.
  const recorded = /^[0-9a-f]{40}$/.test(String(ciBase || "")) && gitRun(["cat-file", "-e", `${ciBase}^{commit}`], cwd).status === 0;
  let byBase = [];
  if (recorded) {
    const r = gitRun(["rev-list", "--first-parent", tip, `^${head}`, `^${ciBase}`], cwd);
    if (r.status !== 0) return { error: `git rev-list ${String(tip).slice(0, 8)} since base ${ciBase.slice(0, 8)}: ${(r.stderr || "").trim().split("\n")[0]}` };
    byBase = lines(r);
  }
  const diffPaths = (before, after) => treeDiffPaths((args) => gitRun(args, cwd), before, after);
  const commits = [...new Set([...lines(list), ...byBase])], newer = new Set();
  for (const c of commits) {
    const d = diffPaths(`${c}^1`, c);
    if (d.error) return { error: `git diff of tip commit ${c.slice(0, 8)}: ${d.error}` };
    for (const f of d.paths) newer.add(f);
  }
  let pr = [];
  if (commits.length) {
    const mb = gitRun(["merge-base", tip, head], cwd);
    const d = mb.status === 0 ? diffPaths(mb.stdout.trim(), head) : { error: gitReason(mb.stderr || mb.error?.message) };
    if (d.error) return { error: `the PR's own paths (merge-base..head): ${d.error}` };
    pr = d.paths;
  }
  return { commits, newer: [...newer].sort(), pr, base: recorded ? ciBase : "" };
}

/** The job whose `apex-guards` annotation is THE RECORD. */
const RECORD_JOB = "Structural guards (tooling A)";
const recordJob = (rows) => (rows || []).find((j) => String(j?.name || "").replace(/^ci \/ /, "") === RECORD_JOB);
/** One job's `apex-guards` annotation → { msg } ("" when the job carries none) | { error } (unread). */
function recordNote(job, request) {
  const ann = request(`check-runs/${job.id}/annotations?per_page=100`);
  if (ann?.error || !Array.isArray(ann?.json)) return { error: ann?.error || "no list" };
  return { msg: String(ann.json.find((x) => x?.title === "apex-guards")?.message || "") };
}

/** The base SHA the green CI run's merge ref sat on and the tree it checked out, from its tooling A `apex-guards`
 *  annotation (`mode=<m> base=<sha> tree=<sha>`, tools/ci/reuse-draft-fast.sh THE RECORD) → { base, tree }, each ""
 *  when unreadable. GitHub reads only.
 *  A RE-RUN KEEPS ITS RECORD (retro #15683 Q11): "re-run failed jobs" copies a passed job into the new attempt under a
 *  new id WITHOUT its annotations (job 162565628888 has the record, its attempt-2 copy 162585890018 has none), so
 *  the gate lost the base and re-tested. When the latest copy's annotations were read and hold no record, the record
 *  of the job it copies stands in: an earlier attempt of the SAME run, the same job name, the same head sha, concluded
 *  `success`, with the same started_at and completed_at (a copy keeps both; a job that really ran again has its own
 *  times and writes its own record). Never another run, head or job; an unread list falls back to nothing. */
export function ciRecord(run, request) {
  const none = { base: "", tree: "" };
  if (!run?.id) return none;
  const jobs = listAll(`actions/runs/${run.id}/jobs`, request, (j) => j?.jobs, 5);
  if (jobs.error) return none;
  const a = recordJob(jobs.rows);
  if (!a?.id) return none;
  const own = recordNote(a, request);
  let msg = own.msg || "";
  const copyOf = (o) => !!o?.id && o.id !== a.id && o.conclusion === "success" && a.conclusion === "success"
    && /^[0-9a-f]{40}$/.test(String(a.head_sha || "")) && o.head_sha === a.head_sha
    && !!a.started_at && o.started_at === a.started_at && !!a.completed_at && o.completed_at === a.completed_at;
  for (let n = (Number.isInteger(a.run_attempt) ? a.run_attempt : 1) - 1; !own.error && !msg && n >= 1; n--) {
    const earlier = listAll(`actions/runs/${run.id}/attempts/${n}/jobs`, request, (j) => j?.jobs, 5);
    if (earlier.error) return none;
    const o = recordJob(earlier.rows);
    if (!copyOf(o)) return none;
    const note = recordNote(o, request);
    if (note.error) return none;
    msg = note.msg;
  }
  return { base: /\bbase=([0-9a-f]{40})\b/.exec(msg)?.[1] || "", tree: /\btree=([0-9a-f]{40})\b/.exec(msg)?.[1] || "" };
}
/** The base half of ciRecord → sha, or "". */
export const ciRecordedBase = (run, request) => ciRecord(run, request).base;

/** The gate checkout's own tooling-fast `--changed` selection for `paths` (never the PR's copy: a PR must not choose
 *  what re-tests it). A child process, because tooling-fast needs node_modules, which only the land-gate leg has. */
export function gateSelection(paths, { root = ROOT, run = spawnSync } = {}) {
  const src = `import(${JSON.stringify(path.join(root, "tools/ci/tooling-fast.mjs"))}).then((m) => { const s = m.selectToolingFastChanged(JSON.parse(process.argv[1])); process.stdout.write(JSON.stringify({ files: s.files, reason: s.reason, widened: s.widened || "" })); })`;
  const r = run(process.execPath, ["--input-type=module", "-e", src, JSON.stringify(paths)], { cwd: root, encoding: "utf8", timeout: 60_000, maxBuffer: 16 << 20 });
  if (r.error || r.status !== 0) return { error: `tooling-fast selection failed: ${r.error?.message || String(r.stderr || "").trim().split("\n").slice(-1)[0] || "exit " + r.status}` };
  try { return JSON.parse(r.stdout); } catch (e) { return { error: `tooling-fast selection unreadable: ${e.message}` }; }
}

/** The longest per-test `timeout: <ms>` a unit file's source declares (node:test options) → ms, or 0. Pure. */
export function declaredTimeoutMs(text) {
  let max = 0;
  for (const m of String(text || "").matchAll(/\btimeout\s*:\s*(\d[\d_]*)\b/g)) max = Math.max(max, Number(m[1].replace(/_/g, "")) || 0);
  return max;
}

/** The gate checkout's measured wall time for `files` at RETEST_JOBS workers (tooling-fast's committed timings) → ms,
 *  or null when it cannot be read (the re-test then runs against its timeout, which refuses the same way).
 *  An UNMEASURED file (no committed timing: the gate-only suites, #8279's ai-field-spread-vm at 09:00Z 2026-12-03,
 *  SIGKILLed at the 300 s per-file cap) used to cost 0. When its source declares a test timeout past the row's per-file
 *  cap (RETEST_FILE_TIMEOUT_S), it cannot be shown to finish inside it, so it costs that declared timeout: no new
 *  number, the file's own. Shared by the retest row and the screen's bound (retestBound), so both refuse it alike. */
export function gateEstimate(files, { root = ROOT, run = spawnSync, read = (f) => fs.readFileSync(path.join(root, f), "utf8") } = {}) {
  const timingsTable = path.join(root, "tests/data/tooling-fast-timings.json");
  const src = `import(${JSON.stringify(path.join(root, "tools/ci/tooling-fast.mjs"))}).then((m) => { const e = m.estimateToolingFast(JSON.parse(process.argv[1]), m.loadTimings(${JSON.stringify([timingsTable])}), ${RETEST_JOBS}); process.stdout.write(JSON.stringify({ ms: e.criticalPathMs, unmeasured: e.unmeasured || [] })); })`;
  const r = run(process.execPath, ["--input-type=module", "-e", src, JSON.stringify(files)], { cwd: root, encoding: "utf8", timeout: 60_000, maxBuffer: 16 << 20 });
  if (r.error || r.status !== 0) return null;
  let out;
  try { out = JSON.parse(r.stdout); } catch { return null; }
  const ms = typeof out === "number" ? out : out?.ms;
  if (!Number.isFinite(ms)) return null;
  let slow = 0;
  for (const f of Array.isArray(out?.unmeasured) ? out.unmeasured : []) {
    let text = "";
    try { text = read(f); } catch { continue; }
    const t = declaredTimeoutMs(text);
    if (t > RETEST_FILE_TIMEOUT_S * 1000) slow = Math.max(slow, t);
  }
  return Math.max(ms, slow);
}

/**
 * Which unit files the re-test runs (#5597). `selection` is the gate's selection for (newer tip paths ∪ the PR's
 * paths): when it widens to the whole floor (an infra path), the touched tests/unit files, and the evidence says so.
 * Otherwise the files BOTH `sides` select — `sides.newer` for the tip paths alone, `sides.pr` for the PR's alone; a side
 * that widens on its own reaches everything, so the other side's files stand, and two widened sides leave
 * `selection`'s — plus the touched tests/unit files, kept to files that exist in the merge result. In both modes a
 * tests/unit file touched only on the TIP side counts only when the PR side selects it (#8389, #8297): the tip's own
 * train already ran it, so it can cross only where the PR reaches it (a 600 s gate-only suite the tip added must not
 * ride every older PR's re-test into the per-file SIGKILL). A missing side is read as the union selection (never fewer
 * files than it). Pure. → { files, how }.
 */
export function retestPlan({ newer = [], pr = [], selection, sides = {}, exists = () => true }) {
  const all = (side) => !side || !!side.widened;
  const n = sides.newer, p = sides.pr;
  const pSet = new Set(p?.files || []);
  const prTouched = new Set(pr);
  const touched = [...new Set([...newer, ...pr])].sort();
  const literal = touched.filter((f) => UNIT_TEST.test(f) && exists(f) && (prTouched.has(f) || all(p) || pSet.has(f)));
  if (!selection || selection.widened) {
    return { files: literal, how: `the touched tests/unit files${selection?.widened ? ` (the selection widened: ${selection.widened})` : ""}` };
  }
  const shared = all(n) && all(p) ? (selection.files || []) : all(n) ? p.files || [] : all(p) ? n.files || [] : (n.files || []).filter((f) => pSet.has(f));
  const files = [...new Set([...shared, ...literal])].filter((f) => exists(f)).sort();
  const count = (side) => (all(side) ? "every file" : `${(side.files || []).length}`);
  return { files, how: `the unit files both sides select (tooling-fast's --changed selection: newer tip ${count(n)}, the PR ${count(p)}) and the touched tests/unit files` };
}

/**
 * The retest row's selection for a tip side `newer` and a PR side `pr` (#5597), shared by retestOnMerge and
 * retestBound so the screen's bound and the gate's plan cannot drift: the union selection, then each side's own, then
 * retestPlan. `widened` true → the plan is only the touched tests/unit files (the PR side's own, and the tip side's the
 * PR side selects). → { files, how, widened } | { error }.
 */
export function retestSelect({ newer = [], pr = [], select = gateSelection, exists = () => true }) {
  const sel = select([...new Set([...newer, ...pr])].sort());
  if (sel?.error) return { error: sel.error };
  // Once per side (#5597): only a test both sides select can cross. A widened union still reads the PR side, so a
  // tip-only touched test the PR does not reach stays out (#8389).
  const sides = { newer: select(newer), pr: select(pr) };
  const sideError = sides.newer?.error || sides.pr?.error;
  if (sideError) return { error: sideError };
  return { ...retestPlan({ newer, pr, selection: sel, sides, exists }), widened: !!sel?.widened };
}

/**
 * The most a fold's own `paths` can make the retest row run (#6686 finding 5). With `newer` (the tip-side paths the
 * screen can read: merge-train's screenTipSide, nothing onto the deploy tip or running train N's diff when stacked) the bound
 * is retestSelect on exactly those inputs, so it equals the plan retestOnMerge makes for the same tip and PR paths (a
 * widened union: the touched tests/unit files the PR side reaches, estimated at the row too). Without `newer` (unreadable) the tip side is read
 * as reaching every file: the plan is the PR side's own selection, or only the touched tests/unit files when that
 * selection widens. The gate's own selection and timings (gateSelection, gateEstimate).
 * → { ms, files, how } (ms null when unreadable) | { error }.
 */
export function retestBound(paths, { newer = null, select = gateSelection, estimate = gateEstimate, exists = () => true } = {}) {
  const pr = [...new Set(paths || [])].sort();
  if (Array.isArray(newer)) {
    const plan = retestSelect({ newer: [...new Set(newer)].sort(), pr, select, exists });
    if (plan.error) return { error: plan.error };
    // A widened union's plan is estimated at the row as well (#8389), so the bound and the row refuse the same folds.
    return { ms: plan.files.length ? estimate(plan.files) : 0, files: plan.files, how: plan.how };
  }
  const sel = select(pr);
  if (sel?.error) return { error: sel.error };
  const plan = retestPlan({ pr: paths || [], selection: sel, sides: { newer: { widened: "the tip side, unknown at fold time" }, pr: sel }, exists });
  return { ms: plan.files.length ? estimate(plan.files) : 0, files: plan.files, how: plan.how };
}

/** A retest refused for breadth alone (#6667): merge-train closes a train `stale` on it, not red (rowLines' RETEST_BROAD). */
const broadRow = (evidence) => ({ ...row(false, evidence), broad: true });

/**
 * The SAME MERGE TREE credit (SPECULATIVE CI, merge-train.mjs): every tip merge past the CI run's RECORDED base is
 * already in the head (a two-parent merge, its second parent an ancestor of the head, its tree the clean merge-tree of
 * its parents: the merge of train N under a speculative N+1), AND the tree that run checked out (`apex-guards tree=`)
 * is byte for byte the gate's own merge of the head onto the live tip. Then the run tested exactly what would land,
 * and nothing the tip gained is new to the head: a re-test runs the same files on the same bytes. Any doubt (no
 * recorded base or tree, a commit not contained, a different tree) → "" and the re-test runs as before. Git only.
 */
export function sameMergeTree({ cwd, tip, head, ciBase = "", ciTree = "", commits = [], gitRun = git }) {
  if (!/^[0-9a-f]{40}$/.test(ciBase) || !/^[0-9a-f]{40}$/.test(ciTree) || !commits.length) return "";
  for (const c of commits) {
    if (gitRun(["merge-base", "--is-ancestor", c, ciBase], cwd).status === 0) continue; // in the merge the run tested
    const p = String(gitRun(["rev-list", "--parents", "-n", "1", c], cwd).stdout || "").trim().split(/\s+/);
    if (p.length !== 3 || gitRun(["merge-base", "--is-ancestor", p[2], head], cwd).status !== 0) return "";
    const m = gitRun(["merge-tree", "--write-tree", "--no-messages", p[1], p[2]], cwd);
    if (m.status !== 0 || String(m.stdout || "").split("\n")[0].trim() !== String(gitRun(["rev-parse", `${c}^{tree}`], cwd).stdout || "").trim()) return "";
  }
  const now = gitRun(["merge-tree", "--write-tree", "--no-messages", tip, head], cwd);
  if (now.status !== 0 || String(now.stdout || "").split("\n")[0].trim() !== ciTree) return "";
  return `${commits.length} tip merge(s) since the CI run's recorded base ${ciBase.slice(0, 8)} (${commits.slice(0, 3).map((c) => c.slice(0, 8)).join(", ")}) are already in the head, and the run's merge tree ${ciTree.slice(0, 8)} is this merge's own: CI tested exactly this combination`;
}

/** The retest excerpt's bounds (#13193): lines kept per failing file, and bytes in all. */
export const RETEST_EXCERPT_LINES = 40;
export const RETEST_EXCERPT_BYTES = 4096;

/**
 * The failing files' blocks from a retest log (#13193), so a refusal names the subtest and its assertion: per
 * tooling-fast `FAIL` line, it and the `  | ` detail lines under it (the `not ok` names, error, expected, actual), at
 * most RETEST_EXCERPT_LINES per file and RETEST_EXCERPT_BYTES in all; a raw TAP log with no FAIL line keeps its
 * `not ok` blocks instead. "" when nothing failed by name. Pure. The text is the PR's own test output: untrusted, so
 * it goes to a file (land.yml's land-verdict artifact), never into the `gate` status or a comment.
 */
export function retestExcerpt(text, { perFile = RETEST_EXCERPT_LINES, maxBytes = RETEST_EXCERPT_BYTES } = {}) {
  const lines = String(text || "").replace(/\r/g, "").split("\n").map((l) => l.replace(/^\[tooling-fast\] /, "").trimEnd());
  const blocks = [];
  let cur = null;
  const tf = lines.some((l) => /^FAIL\s/.test(l));
  for (const l of lines) {
    if (tf ? /^FAIL\s/.test(l) : /^not ok /.test(l)) { cur = [l]; blocks.push(cur); continue; }
    if (!cur) continue;
    const detail = tf ? /^ {2}\| /.test(l) : /^\s+\S/.test(l) && !/^\s*(ok|not ok) \d/.test(l);
    if (detail && cur.length < perFile) cur.push(l);
    else if (!detail) cur = null;
  }
  let out = "";
  for (const b of blocks) {
    for (const l of b) {
      const next = `${out}${l}\n`;
      if (Buffer.byteLength(next) > maxBytes) return `${out}… (cut at ${maxBytes} bytes)\n`;
      out = next;
    }
  }
  return out;
}

/**
 * retest row, on the merge result in `cwd`: no tip merge since the CI run (less the margin) → ok without running
 * anything; otherwise run the planned unit files (retestPlan) with the merge result's tooling-fast, stripped environment, once.
 * Every failure to read, select or run refuses (never a silent pass). → { ok, evidence }.
 */
export function retestOnMerge({ cwd, tip, head, ciAt, ciBase = "", ciTree = "", credited = "", run = spawnSync, gitRun = git, select = gateSelection, estimate = gateEstimate } = {}) {
  // A credited CI (D-045) tested the prior head, not this one: compare the tip against THAT head, and never skip. When
  // the run's window and base leave nothing, every tip commit not in the credited head is re-tested (stricter only).
  const tested = credited || head;
  let t = newerTipPaths({ cwd, tip, head: tested, ciAt, ciBase, gitRun });
  if (t.error) return row(false, `re-test not runnable: ${t.error}`);
  if (credited && !t.commits.length) {
    t = newerTipPaths({ cwd, tip, head: tested, ciAt: "2000-01-01T00:00:00Z", gitRun });
    if (t.error) return row(false, `re-test not runnable: ${t.error}`);
    if (!t.commits.length) return { ...row(false, `re-test not runnable: the credited head ${String(credited).slice(0, 8)} already holds the tip ${String(tip).slice(0, 8)}, so the credit has nothing to stand for`), kind: "nothing" };
  }
  if (!t.commits.length) return row(true, `no tip merge since the CI run's base (created ${ciAt}, margin ${RETEST_MARGIN_MIN} min${t.base ? `; recorded base ${t.base.slice(0, 8)}` : "; no recorded base"}): CI tested this combination`);
  const same = !credited && sameMergeTree({ cwd, tip, head, ciBase: t.base, ciTree, commits: t.commits, gitRun });
  if (same) return row(true, same);
  const plan = retestSelect({ newer: t.newer, pr: t.pr, select, exists: (f) => fs.existsSync(path.join(cwd, f)) });
  if (plan.error) return row(false, `re-test not runnable: ${plan.error}`);
  const since = `${t.commits.length} tip merge(s) since the CI run${credited ? ` of the credited head ${String(credited).slice(0, 8)}` : ""} (${t.commits.slice(0, 3).map((c) => c.slice(0, 8)).join(", ")}${t.commits.length > 3 ? ", …" : ""})`;
  if (!plan.files.length) return row(true, `${since}: ${plan.how} names no unit test — nothing to re-test`);
  // Too broad to finish inside the cap (tooling-fast's measured timings, and an unmeasured file's declared timeout past
  // the per-file cap): refuse now instead of burning the runner into the same refusal or a SIGKILL. A widened union is
  // estimated too (#8389: its touched files ran unestimated and a 600 s suite died at the per-file cap), the same
  // estimate retestBound makes for it. The cure is the one a timeout gets: sync, push, and a fresh CI run.
  const estMs = estimate(plan.files);
  if (Number.isFinite(estMs) && estMs > RETEST_REFUSE_MS) {
    return broadRow(`${since}; the re-test would run ${plan.files.length} unit file(s) (${plan.how}), measured ~${Math.round(estMs / 1000)} s at --jobs=${RETEST_JOBS}, over the ${RETEST_TIMEOUT_MS / 1000} s cap — too broad to re-test at merge: sync-pr.mjs and push, so a fresh CI run tests this combination`);
  }
  const env = untrustedEnv();
  delete env.NODE_TEST_CONTEXT;
  // Output to a file, not a pipe: spawnSync's timeout kills only the direct child, and a test grandchild still
  // holding the pipe would keep the gate waiting until the job cap. A per-file bound inside the cap as well.
  const log = path.join(cwd, "artifacts", "merge-gate-retest.log");
  let fd = null;
  try { fs.mkdirSync(path.dirname(log), { recursive: true }); fd = fs.openSync(log, "w"); } catch (e) { return row(false, `re-test not runnable: its log ${log}: ${e.message}`); }
  let r;
  try {
    r = run(process.execPath, ["tools/ci/tooling-fast.mjs", `--jobs=${RETEST_JOBS}`, "--quiet", `--file-timeout=${RETEST_FILE_TIMEOUT_S}`, ...plan.files], { cwd, env, stdio: ["ignore", fd, fd], timeout: RETEST_TIMEOUT_MS });
  } finally { try { fs.closeSync(fd); } catch { /* closed */ } }
  if (r && r.stdout == null) { let text = ""; try { text = fs.readFileSync(log, "utf8"); } catch { /* no log */ } r = { ...r, stdout: text, stderr: "" }; }
  const shown = plan.files.slice(0, 4).join(", ") + (plan.files.length > 4 ? ` (+${plan.files.length - 4})` : "");
  if (r.error || r.status !== 0) {
    // The log is read HERE, before localMergeGenCheck's cleanup removes the worktree with it (#13193); a timeout's
    // partial log is kept too (a stub `run` that returns its own stdout leaves the file empty, so read both).
    let logText = "";
    try { logText = fs.readFileSync(log, "utf8"); } catch { /* no log */ }
    const output = `${r.stdout || ""}\n${r.stderr || ""}`;
    const fails = output.split("\n").map((l) => l.trim()).filter((l) => /\bFAIL\b/.test(l)).slice(0, 3).join(" | ");
    const why = r.error ? (r.error.code === "ETIMEDOUT" ? `timed out after ${RETEST_TIMEOUT_MS / 1000} s` : r.error.message) : fails || `exit ${r.status}`;
    const excerpt = retestExcerpt(logText.includes(output.trim()) ? logText : `${logText}\n${output}`);
    return { ...row(false, `${since}; the re-test of ${plan.files.length} unit file(s) on the merge onto ${String(tip).slice(0, 8)} failed: ${why} — the PR and the newer tip cross; sync-pr.mjs, fix, and push (a fresh CI run)`), ...(excerpt ? { excerpt } : {}) };
  }
  return row(true, `${since}; ${plan.files.length} unit file(s) re-tested on the merge result (${plan.how}): ${shown} passed`);
}

/**
 * Fetch the base and the head branch, merge `head` onto the base tip in a throw-away worktree, run gen:check
 * and build the scenery catalog there, then the ratchets. Returns { ok, evidence, tip, ratchets?, error? }: `error` marks a git failure the gate
 * reports as exit 1 (not a row); `ratchets` is absent when the merge or gen:check already refused.
 */
/**
 * Fetch the base tip and the PR head's objects (nothing is checked out or run). Returns { tip } or { error }: the
 * first step of the throw-away merge; `--trusted` reads GitHub only and never calls it.
 */
export function fetchForGate({ pr, head, headRef, cwd = ROOT, base = DEPLOY } = {}) {
  const f1 = git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`], cwd);
  if (f1.status !== 0) return { error: `fetch ${base} failed: ${gitReason(f1.stderr)}` };
  if (headRef) git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${headRef}:refs/remotes/origin/${headRef}`], cwd);
  // A fork's branch is not under refs/heads here; GitHub mirrors every PR head as refs/pull/<n>/head.
  if (git(["cat-file", "-e", `${head}^{commit}`], cwd).status !== 0) git(["fetch", "--quiet", "--no-tags", "origin", `+refs/pull/${pr}/head:refs/remotes/origin/pr/${pr}`], cwd);
  if (git(["cat-file", "-e", `${head}^{commit}`], cwd).status !== 0) {
    return { error: `head ${head.slice(0, 8)} is not in this clone (fetch its branch${headRef ? " " + headRef : ""})` };
  }
  return { tip: git(["rev-parse", `refs/remotes/origin/${base}`], cwd).stdout.trim() };
}

/** Built on demand, never tracked (ON_DEMAND_PATHS): the gate builds it on the merge. */
const SCENERY_CATALOG = "tools/shot/scenery-locations.json";
/** The train local-rows cache record (`--cache-out`, #9340 row E) for an evaluate result, or null: only a train's
 *  passing gen and ratchets rows, measured live (never a reused record), keyed on (pr, head, tip, merge tree). Pure. */
export const LOCAL_CACHE_KIND = "merge-gate-local-rows";
export function localCacheRecord(v, at = new Date().toISOString()) {
  if (!v?.train || !v.local?.tree || v.local.cached || !v.tip || !v.head) return null;
  const gen = v.rows?.gen, rat = v.rows?.ratchets;
  if (!gen?.ok || !rat?.ok) return null;
  return { kind: LOCAL_CACHE_KIND, v: 1, pr: v.pr, head: v.head, tip: v.tip, tree: v.local.tree, gen: { ok: true, evidence: gen.evidence }, ratchets: { ok: true, evidence: rat.evidence }, at };
}

/** May this run reuse `rec` for the merge of `head` onto `tip` (tree `tree`)? → { ok, evidence }. Every key must match:
 *  a moved head or tip (or a different merge tree) runs the full local check. Pure. */
export function localCacheHit(rec, { pr, head, tip, tree }) {
  const s8 = (x) => String(x || "").slice(0, 8);
  if (!rec || rec.kind !== LOCAL_CACHE_KIND || rec.v !== 1) return row(false, "not a local-rows cache record");
  if (Number(rec.pr) !== Number(pr)) return row(false, `the cache is PR #${rec.pr}'s, not #${pr}'s`);
  if (!head || rec.head !== head) return row(false, `the head moved: cached ${s8(rec.head)}, now ${s8(head)}`);
  if (!tip || rec.tip !== tip) return row(false, `the tip moved: cached ${s8(rec.tip)}, now ${s8(tip)}`);
  if (!tree || rec.tree !== tree) return row(false, `the merge tree differs: cached ${s8(rec.tree)}, now ${s8(tree)}`);
  if (rec.gen?.ok !== true || rec.ratchets?.ok !== true) return row(false, "the cached gen or ratchets row did not pass");
  return row(true, `reused from this train's earlier land run (${rec.at || "?"}) on the same head ${s8(head)} and tip ${s8(tip)} (#9340 row E)`);
}

export function localMergeGenCheck({ pr, head, headRef, cwd = ROOT, base = DEPLOY, run = spawnSync, ratchets = ratchetsOnMerge, ciAt = null, ciBase = "", ciTree = "", credited = "", retest = retestOnMerge, runId, progress = () => {}, gitRun = git, cached = null } = {}) {
  // This run's own worktree (#6494): two gates on one PR no longer remove each other's tree.
  const wt = ownWorktreePath(path.join(cwd, "artifacts", "merge-gate"), `wt-${pr}`, ...(runId ? [runId] : []));
  const cleanup = () => { git(["worktree", "remove", "--force", wt], cwd); git(["worktree", "prune"], cwd); fs.rmSync(wt, { recursive: true, force: true }); };
  const fetched = fetchForGate({ pr, head, headRef, cwd, base });
  if (fetched.error) return { ok: false, evidence: fetched.error, tip: "", error: true };
  const tip = fetched.tip;
  // A refusal carries the fetched tip: land.yml compares it with the deploy tip at post time (2026-10-27 23:20Z, #3964).
  const fail = (why) => { cleanup(); return { ok: false, evidence: why, tip }; };
  progress(`fetched; merging ${String(head).slice(0, 8)} onto the tip ${tip.slice(0, 8)}`);
  const add = git(["worktree", "add", "--detach", wt, tip], cwd);
  if (add.status !== 0) { cleanup(); return { ok: false, evidence: `worktree add failed: ${gitReason(add.stderr)}`, tip, error: true }; }
  // The merge is computed on objects, then checked out (#8501, as merge-train's fold and screen do): `git merge` in
  // the land-gate's blob:none clone (land.yml `filter: blob:none`) asked the promisor for the merge's OWN result blobs
  // and GitHub answered `upload-pack: not our ref` (#8432, #8428, #8466, 2026-12-03). merge-tree WRITES the result
  // locally; read-tree then fetches only blobs a ref reaches. Exit 1 with files listed is a conflict (a refusal); any
  // other failure of either step is a git error the gate reports as exit 1 ("error, will retry"), never a red row.
  const gitError = (what, r) => { cleanup(); return { ok: false, evidence: `merge onto ${tip.slice(0, 8)} failed (${what}): ${gitReason(r.stderr || r.stdout || r.error?.message || `exit ${r.status}`)}`, tip, error: true }; };
  const m = gitRun(["merge-tree", "--write-tree", "--name-only", "--no-messages", tip, head], cwd, { timeout: 300_000 });
  const [tree = "", ...conflicted] = String(m.stdout || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (m.status === 1 && conflicted.length) return fail(`conflicts with the current tip ${tip.slice(0, 8)}: ${conflicted.slice(0, 6).join(", ")}${conflicted.length > 6 ? ", …" : ""} — sync-pr.mjs first`);
  if (m.status !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) return gitError("merge-tree", m);
  const co = gitRun(["read-tree", "-u", "--reset", tree], wt, { timeout: 300_000 });
  if (co.status !== 0) return gitError("read-tree", co);
  // MERGE_HEAD as `git merge --no-commit` left it: the checks on the merge result read it (ratchets.mjs mergeBase,
  // knowledge-gc noteGitDates: without it a note the PR adds has no commit under HEAD and reads as stale, #8151).
  // Written as the file `git merge` writes: newer git (2.56 on the runners) refuses `update-ref MERGE_HEAD`
  // ("refusing to update pseudoref"), which 2.43 allowed (#8513's first CI run).
  const sha = gitRun(["rev-parse", "--verify", "--quiet", `${head}^{commit}`], wt);
  const mhPath = gitRun(["rev-parse", "--git-path", "MERGE_HEAD"], wt);
  if (sha.status !== 0 || !String(sha.stdout || "").trim()) return gitError("rev-parse head", sha);
  if (mhPath.status !== 0 || !String(mhPath.stdout || "").trim()) return gitError("rev-parse --git-path MERGE_HEAD", mhPath);
  try { fs.writeFileSync(path.resolve(wt, String(mhPath.stdout).trim()), `${String(sha.stdout).trim()}\n`); }
  catch (e) { return gitError("write MERGE_HEAD", { stderr: String(e?.message || e) }); }
  try { fs.symlinkSync(path.join(cwd, "node_modules"), path.join(wt, "node_modules")); } catch { /* exists */ }
  // `ciAt` null: the ci row has no green run to compare against, so the re-test waits for it (evaluate says so).
  const retestRow = () => {
    if (ciAt === null) return null;
    progress("retest on the merge result");
    return retest({ cwd: wt, tip, head, ciAt, ciBase, run, ...(ciTree ? { ciTree } : {}), ...(credited ? { credited } : {}) });
  };
  // #9340 row E: the same (pr, head, tip, tree) already passed gen and ratchets in this train's earlier land run.
  const hit = cached ? localCacheHit(cached, { pr, head, tip, tree }) : null;
  if (hit?.ok) {
    progress(`gen, scenery catalog and ratchets ${hit.evidence}`);
    const re = retestRow();
    cleanup();
    return { ok: true, evidence: `${cached.gen.evidence}; ${hit.evidence}`, tip, tree, cached: true, ratchets: row(true, `${cached.ratchets.evidence}; ${hit.evidence}`), retest: re };
  }
  if (hit) progress(`local cache not used (${hit.evidence}): the full local check`);
  progress("gen:check on the merge result");
  const gen = run("npm", ["run", "-s", "gen:check"], { cwd: wt, env: untrustedEnv(), encoding: "utf8", timeout: 600_000, maxBuffer: 16 << 20 });
  if (gen.status !== 0) {
    const first = `${gen.stdout || ""}\n${gen.stderr || ""}`.split("\n").map((l) => l.trim()).filter((l) => l && !/^>|^npm /.test(l)).slice(-3).join(" | ");
    return fail(`gen:check fails on the merge onto ${tip.slice(0, 8)}: ${first || "see output"} — sync-pr.mjs (it runs npm run gen) and push`);
  }
  // The scenery catalog is BUILT ON DEMAND, not committed (ON_DEMAND_PATHS, issue #5427): two circuit PRs no longer
  // conflict in it. gen:check omits it (it builds every circuit, ~47 s), so the gate builds it on THIS merge: a
  // generator that throws (a viewpoint that no longer emits, a duplicate id) refuses, as a stale committed copy
  // used to (#4160). A merge that still TRACKS the file (an old branch re-added it) refuses too: it must stay out.
  // PR code runs in a child with the same stripped environment as gen:check.
  const tracked = git(["ls-files", "--", SCENERY_CATALOG], wt).stdout.trim();
  if (tracked) return fail(`scenery catalog fails on the merge onto ${tip.slice(0, 8)}: ${SCENERY_CATALOG} is tracked; it is built on demand — git rm --cached it on the synced branch and push`);
  progress(`scenery catalog (ensure-built --with ${SCENERY_CATALOG})`);
  const catalog = run(process.execPath, ["tools/gen/ensure-built.mjs", "--quiet", "--with", SCENERY_CATALOG], { cwd: wt, env: untrustedEnv(), encoding: "utf8", timeout: 600_000, maxBuffer: 16 << 20 });
  if (catalog.error || catalog.status !== 0) {
    const detail = catalog.error?.message || `${catalog.stdout || ""}\n${catalog.stderr || ""}`.split("\n")
      .map((line) => line.trim()).find((line) => /Error:|FAILED/.test(line)) || `exit ${catalog.status}`;
    return fail(`scenery catalog fails on the merge onto ${tip.slice(0, 8)}: ${detail} — node tools/gen/ensure-built.mjs --with ${SCENERY_CATALOG} on the synced branch names the circuit`);
  }
  progress("ratchets on the merge result");
  const rat = ratchets({ cwd: wt, run });
  const re = retestRow();
  cleanup();
  return { ok: true, evidence: `merges clean onto ${tip.slice(0, 8)}; gen:check and scenery catalog build 0`, tip, tree, ratchets: rat, retest: re };
}

// ---- evaluator and CLI --------------------------------------------------------------------------------------

function scopedCi(pull, sha, request) {
  const { run, check, error } = landCiEvidence(pull, sha, request);
  if (error) return { error: `${CI_WORKFLOW} evidence on ${sha.slice(0, 8)}: ${error}` };
  const verdict = ciVerdict([check], REQUIRED_CHECK, CI_APP, new Set([run?.check_suite_id]));
  if (!verdict.ok) return { verdict };
  const retry = ciRetryVerdict(run, request);
  if (retry.error) return { error: retry.error };
  return { verdict: retry.ok ? verdict : retry, run, proof: ciEvidenceKey(run, check) };
}

/** Every page of a list endpoint through `request` → { rows } | { error }. A full last allowed page is an error
 *  (fail closed): on an oldest-first list the rows past it are the newest ones. */
export function listAll(pathQs, request, pick = (j) => j, maxPages = 30) {
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = request(`${pathQs}${pathQs.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    if (r.error) return { error: r.error };
    const batch = pick(r.json);
    const rows = Array.isArray(batch) ? batch : [];
    out.push(...rows);
    if (rows.length < 100) return { rows: out };
  }
  return { error: `more than ${maxPages} pages of 100: truncated, refusing to judge a partial list` };
}

/**
 * Every row for PR `pr`. Side effects only through the injected `request` (GitHub) and `localMerge` (the throw-away
 * merge). The hold and config rows read the PR's label events (provenance) and the config row its changed files.
 * Returns { ok, rows, pr, head, base, tip } or { error } for an API/git failure.
 */
/** The train PR's car rows (merge-train.mjs trainRow): fetch the head (its ancestors are the cars and the base), prove
 *  the fold with git (objects only, no checkout, no PR code), then each car's own trusted rows through evaluate. */
export function trainGate({ pr, pull, head, base, request, root = ROOT, owner = OWNER }) {
  const fetched = fetchForGate({ pr, head, headRef: pull.head?.ref || "", cwd: root, base });
  if (fetched.error) return { error: `train #${pr}: ${fetched.error}` };
  return trainRow({
    manifest: trainManifest(pull.body), head, headRef: pull.head?.ref || "", tip: fetched.tip,
    verify: (a) => verifyTrain({ ...a, cwd: root }),
    carPull: (n) => request(`pulls/${n}`),
    carGate: (n, h) => evaluate({ pr: n, sha: h, request, root, trusted: true, owner, forTrainCar: true }),
  });
}

/** The ci row's credit with real GitHub and git (D-045): fetch the base and the head's objects, then creditPriorCi
 *  reading each prior head's ci.yml CI through the same ciVerdict and ciRetryVerdict as the head's own. */
export function ciCredit({ pr, pull, head, base, request, root = ROOT }) {
  const fetched = fetchForGate({ pr, head, headRef: pull.head?.ref || "", cwd: root, base });
  if (fetched.error) return { error: `ci credit: ${fetched.error}` };
  const ciOf = (sha) => {
    const ci = scopedCi(pull, sha, request);
    if (ci.verdict?.ok && ci.run.run_attempt > 1) return { verdict: row(false, `${REQUIRED_CHECK} green only on attempt ${ci.run.run_attempt}`) };
    return ci;
  };
  return creditPriorCi({ cwd: root, head, base, ciOf });
}

/** --quick (#12295, retro R14): the trusted rows from GitHub reads only. No git anywhere: no tip-gate worktree (the
 *  base row WAITs as `unverified` when Pages is not on the tip), no fetch for D-045 credit, no train fold proof (a
 *  train's car rows WAIT), the ratchet ceilings read through Contents (root null), and any non-GET request refused. */
export const QUICK_NO_GIT = "--quick reads GitHub only";
export function quickDeps({ request }) {
  return {
    request: (p, o) => (o?.method && String(o.method).toUpperCase() !== "GET" ? { error: `${QUICK_NO_GIT}: refused ${o.method} ${p}` } : request(p, o)),
    root: null,
    localMerge: () => { throw new Error(`${QUICK_NO_GIT}: no local merge`); },
    tipCheck: () => ({ error: `${QUICK_NO_GIT} (no tip-gate worktree)` }),
    credit: () => ({ none: `${QUICK_NO_GIT} (no git fetch for D-045 credit)` }),
    trainCheck: () => ({ ok: false, pending: true, evidence: `not evaluated: ${QUICK_NO_GIT} (no train fold proof or car rows)` }),
  };
}

export function evaluate({ pr, sha = "", request = api, root = ROOT, localMerge = localMergeGenCheck, trusted = false, queueCandidate = false, owner = OWNER, trainCheck = trainGate, tipCheck = runTipGate, credit = ciCredit, openPulls, forTrainCar = false, progress, localCache = null, quick = false } = {}) {
  // --quick (#12295): the trusted rows, every git- or worktree-touching dependency swapped for a GitHub-only stand-in.
  if (quick) ({ request, root, localMerge, tipCheck, credit, trainCheck } = quickDeps({ request }), trusted = true, queueCandidate = false, forTrainCar = false, localCache = null);
  const say = progress || (() => {});
  const order = trusted ? TRUSTED_ROWS : ROWS;
  const one = request(`pulls/${pr}`);
  if (one.error) return { error: `PR #${pr}: ${one.error}` };
  const pull = one.json || {};
  const head = String(pull.head?.sha || "").toLowerCase();
  const base = pull.base?.ref || DEPLOY;
  const rows = {};
  rows.open = openVerdict(pull);
  const want = String(sha || "").toLowerCase();
  if (rows.open.ok && want && !(head.startsWith(want) || want.startsWith(head))) rows.open = row(false, `PR head is ${head.slice(0, 8)}, not the --sha ${want.slice(0, 8)} this run gated: a newer push gets its own run`);
  // #6055: a car boarded on an open train must not pass (or arm) alone. Nested trainGate rows set forTrainCar.
  // No new open-PR listing here (quota): only when the caller injects `openPulls` (tests). land.yml resolve already
  // drops boarded cars from its landable list using the pulls it fetched for this run.
  if (rows.open.ok && !forTrainCar && !String(pull.head?.ref || "").startsWith(TRAIN_PREFIX) && openPulls !== undefined) {
    const train = boardedTrainOf(pr, head, openPulls);
    if (train != null) rows.open = row(false, `car of open train #${train}: lands with the train, not alone`);
  }
  // A Pages queue scan can reject this candidate as soon as a required row fails.
  // Direct events still collect all rows so their published verdict explains each refusal.
  const plan = planRow(pull.body, pull.user?.login || "");
  if (trusted && queueCandidate) {
    if (!rows.open.ok || pull.mergeable === false || pull.mergeable_state === "dirty") return { skip: "closed, draft, conflicting or superseded" };
    if (!(pull.labels || []).some(l => (l.name || l) === "land")) return { skip: "land removed" };
    if (!plan.ok) return { skip: plan.evidence };
  }
  // The label events: who added or removed `hold` / `config-ok`, and through which app (provenance).
  const ev = listAll(`issues/${pr}/events`, request, (j) => j, 10);
  if (ev.error) return { error: `events of PR #${pr}: ${ev.error}` };
  // Corroboration for owner-looking label events (provenance.mjs scriptedShadow): the PR's comments and its issue
  // row (created through an app?). An unreadable list shadows every owner-looking event (fail closed).
  const cm = listAll(`issues/${pr}/comments`, request, (j) => j, 10);
  const iss = request(`issues/${pr}`);
  const prov = { events: ev.rows, comments: cm.error ? null : cm.rows, issue: iss.error ? null : iss.json };
  // D-083 (3): a Codex connector's `config-ok` counts on routine paths while its orchestrator is live on the bus.
  // Read #8679 only then; unreadable (null) is no grant.
  if (byCodex(newestLabelEvent(ev.rows, CONFIG_LABEL), owner)) {
    const bus = listAll(`issues/${BUS_ISSUE}/comments`, request, (j) => j, 30);
    prov.bus = bus.error ? null : bus.rows;
  }
  rows.hold = holdVerdict(pull.labels, ev.rows, owner, prov);
  rows.plan = plan;
  if (trusted && queueCandidate && !rows.hold.ok) return { skip: rows.hold.evidence };
  if (!head) return { error: `PR #${pr}: no head sha` };
  const ci = scopedCi(pull, head, request);
  if (ci.error) return ci;
  rows.ci = ci.verdict.ok ? row(true, ci.verdict.evidence) : ci.verdict;
  let ciRun = ci.run;
  // D-045: the head's own CI missing or still running → a clean tip-sync chain may carry a prior head's green CI.
  let credited = null;
  if (!rows.ci.ok && rows.ci.pending && rows.open.ok && !String(pull.head?.ref || "").startsWith(TRAIN_PREFIX)) {
    const c = credit({ pr, pull, head, base, request, root });
    if (c.error) return { error: c.error };
    if (c.credit) {
      credited = c.credit;
      const n = c.credit.hops.length;
      rows.ci = { ...row(true, `credited H0 ${c.credit.sha} across clean tip-sync${n > 1 ? ` (a chain of ${n})` : ""}: ${c.credit.evidence}, first attempt, on ${c.credit.sha.slice(0, 8)}; the head's own: ${rows.ci.evidence}; the retest row runs against the credited head`), credited: c.credit.sha };
    } else rows.ci = { ...rows.ci, evidence: `${rows.ci.evidence} (no CI credit: ${c.none})` };
  }
  // D-061: legs deferred to the train prove nothing for a PR landing alone. A car (forTrainCar) and a train pass on.
  // D-078: a draft-proof run is re-checked for cars too (draftProofVerdict), then lands only as a train car.
  if (rows.ci.ok && !String(pull.head?.ref || "").startsWith(TRAIN_PREFIX)) {
    const backing = credited ? credited.run : ciRun;
    const d = trainDeferral(backing, request);
    if (d.error) return { error: d.error };
    const proof = d.draftProof ? draftProofVerdict({ pull, sha: credited ? credited.sha : head, run: backing, request }) : null;
    if (proof?.error) return { error: proof.error };
    if (proof && !proof.ok) {
      rows.ci = proof;
      ciRun = undefined;
    } else if (proof && !forTrainCar) {
      rows.ci = { ...row(false, `${REQUIRED_CHECK} run ${backing.id} stands on its green draft run (${proof.evidence}): the train runs the ready-only jobs, so it lands as a train car, not alone; to land alone (a \`deploy:red\` fixer, \`priority\`), add the label and push a fresh commit`), pending: true, deferred: true };
      ciRun = undefined;
    } else if (proof) {
      rows.ci = row(true, `${rows.ci.evidence}; ${proof.evidence}`);
    } else if (d.deferred && !forTrainCar) {
      rows.ci = { ...row(false, `${REQUIRED_CHECK} run ${backing.id} deferred its selected browser legs to the merge train (D-061): it lands as a train car, not alone; to land alone (a \`deploy:red\` fixer, \`priority\`), add the label and push a fresh commit, whose run then runs the legs`), pending: true, deferred: true };
      ciRun = undefined;
    }
  }
  if (trusted && queueCandidate && !rows.ci.ok) return { skip: rows.ci.evidence };
  say(`ci row: ${rows.ci.ok ? "ok" : rows.ci.pending ? "WAIT" : "FAIL"}; reading the deploy tip`);
  const pages = readDeployTip(base, request);
  if (pages.error) return { error: pages.error };
  // The tip itself (#5714 + #5634, 2026-11-19): Pages lags the tip by hours in a backlog, so when no completed run
  // covers the tip's sha its own cheap unit gate decides (tools/ci/lib/tip-gate.mjs). Read once: trusted's tip too.
  const br = request(`branches/${encodeURIComponent(base)}`);
  if (br.error) return { error: `branch ${base}: ${br.error}` };
  const baseTip = String(br.json?.commit?.sha || "").toLowerCase();
  if (!baseTip) return { error: `branch ${base}: no tip sha` };
  const deployTip = tipView(pages, { tipSha: baseTip, tipAt: br.json?.commit?.commit?.committer?.date || null, gate: () => tipCheck({ sha: baseTip, base, root }) });
  // The fixer's proof: one compare read, only on a code red and only for a PR that claims to be the fixer.
  let proof = null;
  if ((deployTip.state === "code-red" || deployTip.state === "unverified") && (pull.labels || []).some((l) => (typeof l === "string" ? l : l?.name) === FIXER_LABEL)) {
    proof = fixerProof({ redSha: deployTip.sha, head, request });
    if (proof.error) return { error: proof.error };
  }
  rows.base = baseVerdict(deployTip, pull.labels, ev.rows, owner, proof, prov);
  say(`base row: ${rows.base.ok ? "ok" : rows.base.pending ? "WAIT" : "FAIL"}`);
  // A merge train (tools/ci/merge-train.mjs; docs/notes/MERGE-TRAIN-2026-11-18.md): its config and raise rows are
  // its cars' own rows, read per car, after proving the head is exactly the clean fold of those car heads onto a deploy-branch commit.
  const isTrain = String(pull.head?.ref || "").startsWith(TRAIN_PREFIX);
  let t = null;
  if (isTrain) {
    t = trainCheck({ pr, pull, head, base, request, root, owner });
    if (t.error) return { error: t.error };
    rows.config = t.pending ? { ...row(false, t.evidence), pending: true } : row(t.ok, t.evidence);
    rows.raise = t.pending ? { ...row(false, t.evidence), pending: true } : row(t.ok, t.ok ? "read per car (each car's own raise row, config row above)" : "not evaluated: the train's car rows refused (config row)");
  }
  const files = isTrain ? { rows: [] } : listAll(`pulls/${pr}/files`, request);
  if (files.error) return { error: `files of PR #${pr}: ${files.error}` };
  let changed = filePaths(files.rows), generated = null;
  // Reuse the compare and committed blobs across policy classification and the approval check.
  const configReads = new Map();
  const configRequest = (key) => {
    if (!configReads.has(key)) configReads.set(key, request(key));
    return configReads.get(key);
  };
  let policy = null;
  if (changed.includes(TEST_GROUPS)) {
    const cmp = configRequest(`compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
    policy = cmp.error ? { error: `compare for ${TEST_GROUPS}: ${cmp.error}` }
      : runnerPolicyAt({ request: configRequest, head, mb: cmp.json?.merge_base_commit?.sha });
  }
  const policyChanged = !!policy?.changes?.length;
  // package.json whose only change is the generated test lists is not a config edit (adding a unit test touches it).
  const pkgRow = files.rows.find((f) => f?.filename === GENERATED_PKG);
  if (pkgRow && !pkgRow.previous_filename && configFiles(changed).includes(GENERATED_PKG)) {
    generated = generatedPkgCheck({ head, base, request: configRequest });
    if (generated.ok) changed = changed.filter((f) => f !== GENERATED_PKG);
  }
  const cfgLast = newestLabelEvent(ev.rows, CONFIG_LABEL);
  const needsPush = !policy?.error && (policyChanged || configFiles(changed).length) && !!configLabelKind(cfgLast, owner, prov.bus ? { bus: prov.bus } : undefined);
  const pkgGeneratedAt = generated?.ok ? (ref) => (ref === head ? true : generatedPkgCheck({ head: ref, base, request: configRequest }).ok) : null;
  const push = needsPush ? configPushState({ pr, head, headRef: pull.head?.ref || "", labelAt: cfgLast.created_at,
    request: configRequest, base, pkgGeneratedAt, runnerPolicy: true, ...(credited ? { credited: credited.sha } : {}) }) : null;
  if (!isTrain) {
    rows.config = policy?.error ? { ...row(false, policy.error), pending: true }
      : configVerdict(changed, pull.labels, ev.rows, owner, push, { ...prov, runnerPolicy: policyChanged });
    if (policyChanged) {
      const fields = policy.changes.slice(0, 4).map(([field]) => JSON.stringify(field).slice(1, -1));
      rows.config.evidence += `; runner policy changed (${fields.join(", ")}${policy.changes.length > fields.length ? ", …" : ""})`;
    }
    // The raise row reads the PR's own paths (not the generated-package filter's narrowed list).
    const raise = raiseRow({ pr, head, headRef: pull.head?.ref || "", base: baseTip, root, changed: filePaths(files.rows), labels: pull.labels, events: ev.rows, owner, request, credited: credited?.sha || "" });
    if (raise.error) return { error: raise.error };
    rows.raise = raise;
    rows.memory = memoryRow(filePaths(files.rows), pull.body, pull.labels);
  } else {
    rows.memory = t.pending ? { ...row(false, t.evidence), pending: true } : row(t.ok, t.ok ? "read per car (each car's own memory row, config row above)" : "not evaluated: the train's car rows refused (config row)");
  }
  if (generated) rows.config = { ...rows.config, evidence: `${rows.config.evidence}; ${generated.ok ? generated.evidence : `package.json counted as a config edit: ${generated.evidence}`}` };
  let tip = "", local = null;
  if (!rows.open.ok) {
    for (const k of order.filter((r) => LOCAL_ROWS.includes(r))) rows[k] = row(false, "not evaluated: the PR is not open and ready");
  } else if (trusted) {
    // GitHub only (no PR code): land.yml post requires this tip to equal the land-gate leg's (#4592). The base
    // row's tip gate ran deploy-branch code on this same sha, never the PR's.
    tip = baseTip;
  } else {
    // The re-test compares against the green CI run's creation (the merge ref it tested is that old or newer).
    if (credited) ciRun = credited.run;
    const ciAt = rows.ci.ok ? String(ciRun?.created_at || "") : null;
    const rec = rows.ci.ok ? ciRecord(ciRun, request) : { base: "", tree: "" };
    const ciBase = rec.base;
    say("API rows read; the local rows (gen, ratchets, retest) on a throw-away merge — about 2-3 min");
    const g = localMerge({ pr, head, headRef: pull.head?.ref || "", cwd: root, base, ciAt, ciBase, ...(rec.tree && !credited ? { ciTree: rec.tree } : {}), ...(credited ? { credited: credited.sha } : {}), ...(progress ? { progress } : {}), ...(isTrain && localCache ? { cached: localCache } : {}) });
    if (g.error) return { error: g.evidence };
    tip = g.tip || "";
    local = { tree: g.tree || "", cached: !!g.cached };
    rows.gen = row(g.ok, g.evidence);
    rows.ratchets = g.ratchets ? row(g.ratchets.ok, g.ratchets.evidence) : row(false, "not evaluated: the merge or gen:check refused first");
    rows.retest = !rows.ci.ok
      ? { ...row(false, "not evaluated: waits for a green ci row (the CI run's base is what it compares against)"), ...(rows.ci.pending ? { pending: true } : {}) }
      : g.retest ? { ...row(g.retest.ok, g.retest.evidence), ...(g.retest.broad ? { broad: true } : {}), ...(!g.retest.ok && g.retest.excerpt ? { excerpt: g.retest.excerpt } : {}) } : row(false, "not evaluated: the merge or gen:check refused first");
  }
  const ordered = {};
  for (const k of order) ordered[k] = rows[k];
  const ok = order.every((k) => ordered[k].ok);
  // Waiting: every row that is not ok is a pending one (`ci` running, `base` on a red tip), so the verdict is not known yet.
  const waiting = !ok && order.every((k) => ordered[k].ok || ordered[k].pending);
  const ciProof = rows.ci.ok ? (credited ? credited.proof : ci.proof) : "";
  if (quick) return { ok, waiting, rows: ordered, pr, head, base, tip, ciProof: "", trusted: false, quick: true, train: isTrain };
  return { ok, waiting, rows: ordered, pr, head, base, tip, ciProof, trusted: !!trusted, train: isTrain, ...(local ? { local } : {}) };
}

/** The printed rows: one `= gate <row>: ok|FAIL <reason>` line each, then the summary line. Pure. */
export function rowLines(v) {
  // `TRAIN` (D-061): a deferral is a wait that only a train ends; land.yml's late-WAIT re-gate keys on ` ci=WAIT `.
  const mark = (r) => (r.ok ? "ok" : r.deferred ? "TRAIN" : r.pending ? "WAIT" : "FAIL");
  const lines = ROWS.filter((k) => v.rows?.[k]).map((k) => `= gate ${k}: ${mark(v.rows[k])} ${v.rows[k].evidence}`);
  const credit = v.rows?.ci?.credited ? ` credited=${v.rows.ci.credited}` : "";
  const proof = v.trusted && v.ok && v.ciProof ? ` ci-proof=${v.ciProof}` : "";
  const broad = v.rows?.retest?.broad && !v.rows.retest.ok ? ` ${RETEST_BROAD}` : "";
  lines.push(`= merge-gate ${v.ok ? "passed" : v.waiting ? "waiting" : "refused"} — ${ROWS.filter((k) => v.rows?.[k]).map((k) => `${k}=${mark(v.rows[k])}`).join(" ")}${broad}${credit}${proof} pr=#${v.pr} sha=${v.head || ""} tip=${v.tip || ""}`);
  return lines;
}

/** The --quick print: rowLines, then a summary that never reads `= merge-gate passed` (land.yml's title grep): it
 *  names the local rows it skipped. Pure. */
export function quickLines(v) {
  const lines = rowLines(v);
  lines[lines.length - 1] = lines.at(-1).replace(/^= merge-gate (\S+) — /, "= merge-gate quick $1 — ") + ` skipped=${LOCAL_ROWS.join(",")}`;
  return lines;
}

const USAGE = `usage: node tools/ci/merge-gate.mjs --pr <n> [--sha <head>] [--check] [--trusted] [--quick] [--json <path>] [--cache-out <path>] [--local-cache <path>] [--retest-out <path> [--retest-artifact <name>]] [--queue-candidate]
  A bare <n> is --pr <n>; --k=v reads as --k v; an unknown flag or stray argument is a usage error (#13315).
  The landing gate: the CI check named \`gate\` (land.yml), also runnable locally with a GitHub token
  (GH_TOKEN / GITHUB_TOKEN or \`gh auth token\`). Rows, each printed as \`= gate <row>: ok|FAIL <reason>\`, then one
  final \`= merge-gate passed|refused …\` line (the check title):
    open (open, not a draft, head = --sha when given), hold (no \`hold\` label; a hold ${OWNER} set in person is lifted
    only by a later click of his own, an agent's hold by anyone), plan (Plan present and closed; \`land:\` items exempt), ci (\`CI\` success on
    the head, or on a prior head across clean tip-sync merges while the head's own CI is missing or running, D-045), base (the deploy tip's newest completed pages.yml run is not red on code; waits otherwise, unless
    the PR is the fixer: \`deploy:red\` on a head that contains the red commit, or \`deploy:red\` / \`priority\` added by ${OWNER} in person), config (a diff touching a config path — harness, CI tools, agent config; see CONFIG_PATH — needs
    \`${CONFIG_LABEL}\` added by ${OWNER} in person after the last push touching one), raise (a tree-wide ratchet ceiling
    rises only with \`${RAISE_LABEL}\` added by ${OWNER} in person after the last push touching a ratchet file), gen (clean merge onto the current base tip + gen:check), ratchets (on
    that merge result), retest (the unit tests both the tip merges since the CI run and the PR select, re-run on that merge result).
  --queue-candidate with --trusted: stop at an ineligible candidate (exit 5) before reading the remaining rows.
  --trusted: only the rows that run no PR code (open, hold, plan, ci, base, config, raise); land.yml's trusted-rows job.
  --quick: a read-only preview in seconds (#12295): the trusted rows from GitHub GET reads only — no local merge, no
    tip-gate worktree, no git fetch for CI credit, no train verify (base WAITs when Pages lags the tip; a train's car
    rows WAIT) — then \`= merge-gate quick passed|waiting|refused … skipped=gen,ratchets,retest\`. Never writes a label,
    comment or file; not a gate verdict. Refuses --trusted, --json, --cache-out, --local-cache, --queue-candidate.
  --cache-out <path>: a train only: write its passing gen and ratchets rows keyed on (pr, head, tip, merge tree).
  --local-cache <path>: a train only: reuse that record when every key matches (#9340 row E); else the full local check.
  --retest-out <path>: where a refused retest row keeps its failing files' blocks (subtest names, assertions; about 4 KB;
    default artifacts/merge-gate/retest-<n>.txt); the row's evidence names it, and --retest-artifact <name> the artifact.
  A row still waiting (CI, a red deploy tip) prints WAIT. Exit 0 all rows ok, 2 a row failed, 3 waiting (every other
  row ok, CI not finished or the tip red on code), 4 --trusted GitHub quota backoff, 5 --queue-candidate skipped, 1 usage
  or API/git error. Progress lines (\`· merge-gate +<s>s <step>\`) go to stderr while it runs. Writes nothing but an optional --json summary, --cache-out record and a refused retest's --retest-out excerpt.`;

/** A progress line (stderr, so stdout keeps only rows): `· merge-gate +<s>s <step>`. Never starts `= `, which land.yml greps. */
export const progressLine = (ms, msg) => `· merge-gate +${(ms / 1000).toFixed(1)}s ${msg}`;

export function main(argv, { request = api, root = ROOT, log = console.log, localMerge = localMergeGenCheck, write = fs.writeFileSync, read = (f) => fs.readFileSync(f, "utf8"), owner = OWNER, credit = ciCredit, note = (l) => process.stderr.write(l + "\n"), now = Date.now, mkdir = (d) => fs.mkdirSync(d, { recursive: true }) } = {}) {
  exitIfHelp(argv, USAGE);
  // The PR-argument contract (#13315): a bare <n> is --pr <n>, --k=v reads as --k v, and an unknown flag or stray
  // argument is a usage error (exit 1) before any read, never silently dropped.
  const parsed = prArg(argv, {
    values: ["--sha", "--json", "--cache-out", "--local-cache", "--max-behind", "--retest-out", "--retest-artifact"],
    bools: ["--check", "--trusted", "--quick", "--queue-candidate"],
  });
  if (parsed.error) { log(`= merge-gate error — ${parsed.error.replace(/\n\s*/g, "; ")}`); return 1; }
  argv = parsed.argv;
  const opt = (k) => { const i = argv.indexOf(k); return i < 0 ? null : argv[i + 1] && !argv[i + 1].startsWith("-") ? argv[i + 1] : null; };
  const pr = Number(opt("--pr"));
  if (!Number.isInteger(pr) || pr < 1) { log("= merge-gate error — --pr <n> is required"); return 1; }
  if (argv.includes("--max-behind")) {
    log("= merge-gate error — --max-behind is gone: the distance row was retired 2026-11-03; sync only when needs-sync.mjs says conflict|stale-red|retest-refused (node tools/ci/needs-sync.mjs <branch>)");
    return 1;
  }
  const trusted = argv.includes("--trusted");
  const quick = argv.includes("--quick");
  if (quick) {
    const clash = ["--trusted", "--json", "--cache-out", "--local-cache", "--queue-candidate", "--retest-out", "--retest-artifact"].filter((f) => argv.includes(f));
    if (clash.length) { log(`= merge-gate error — --quick is read-only GitHub reads: drop ${clash.join(", ")}`); return 1; }
  }
  let quota;
  const trustedRequest = (pathQs) => {
    if (quota) return quota;
    const result = request(pathQs, { deferRateLimit: true });
    if (result.rateLimited) quota = result;
    return result;
  };
  // #6494: a full run is ~163 s; it used to print nothing until the end, so a timeout left no evidence of where it was.
  const t0 = now();
  const progress = (msg) => note(progressLine(now() - t0, msg));
  progress(`PR #${pr}${trusted ? " --trusted" : quick ? " --quick" : ""}: reading GitHub`);
  let localCache = null;
  const cacheIn = trusted ? null : opt("--local-cache");
  if (cacheIn) {
    try { localCache = JSON.parse(read(path.resolve(root, cacheIn))); } catch (e) { progress(`local cache ${cacheIn} unreadable (${e.code || e.message}): the full local check`); }
  }
  if (quick) {
    const q = evaluate({ pr, sha: opt("--sha") || "", request: trustedRequest, owner, progress, quick: true });
    if (quota) { log(`= merge-gate deferred — GitHub API rate limit: ${quota.error}`); return 4; }
    if (q.error) { log(`= merge-gate error — ${q.error}`); return 1; }
    for (const l of quickLines(q)) log(l);
    progress("done (--quick: GitHub reads only)");
    return q.ok ? 0 : q.waiting ? 3 : 2;
  }
  const v = evaluate({ pr, sha: opt("--sha") || "", request: trusted ? trustedRequest : request, root, localMerge, trusted, queueCandidate: argv.includes("--queue-candidate"), owner, credit, progress, localCache });
  if (quota) { log(`= merge-gate deferred — GitHub API rate limit: ${quota.error}`); return 4; }
  if (v.skip) { log(`= merge-gate skipped — ${v.skip}`); return 5; }
  if (v.error) { log(`= merge-gate error — ${v.error}`); return 1; }
  // #13193: a refused retest row's failing blocks go to a file beside the verdict (land.yml uploads verdict/ as the
  // land-verdict-<n> artifact); the row's one-line evidence gains only the pointer, never the untrusted text.
  const retestOut = opt("--retest-out") || path.join("artifacts", "merge-gate", `retest-${pr}.txt`);
  const ex = v.rows?.retest?.excerpt;
  if (ex) {
    const where = `${retestOut}${opt("--retest-artifact") ? ` in artifact ${opt("--retest-artifact")}` : ""}`;
    let kept = `failing assertions: ${where}`;
    try { mkdir(path.dirname(path.resolve(root, retestOut))); write(path.resolve(root, retestOut), ex); }
    catch (e) { kept = `failing assertions not kept (${retestOut}: ${e.code || e.message})`; }
    v.rows.retest = { ...v.rows.retest, evidence: `${v.rows.retest.evidence}; ${kept}` };
    delete v.rows.retest.excerpt;
  }
  for (const l of rowLines(v)) log(l);
  const jsonPath = opt("--json");
  if (jsonPath) write(path.resolve(root, jsonPath), JSON.stringify({ ...v, at: new Date().toISOString() }, null, 2) + "\n");
  const cacheOut = trusted ? null : opt("--cache-out");
  const record = cacheOut ? localCacheRecord(v, new Date(now()).toISOString()) : null;
  if (record) { write(path.resolve(root, cacheOut), JSON.stringify(record, null, 2) + "\n"); progress(`local rows cached for (${v.head.slice(0, 8)}, ${v.tip.slice(0, 8)}) in ${cacheOut}`); }
  else if (cacheOut) progress("no local-rows cache written: not a train, or its gen or ratchets row did not pass live");
  return v.ok ? 0 : v.waiting ? 3 : 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
