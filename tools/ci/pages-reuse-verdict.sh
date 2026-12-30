#!/usr/bin/env bash
# @doc Pages gate reuse: prints `reuse=true` (+source/run) when this tree passed CI as this commit, a parent or a merge ref.
# @section runner
#
# pages-reuse-verdict.sh <commit-sha>
#
# A merge made through GitHub is a NEW commit, so every PR merge used to pay
# the full ~15-minute gate a second time even when the PR run had tested the
# very same files. The tree is the proof: when the merge commit's tree equals
# a parent's tree, the same bytes were already gated — same workflow file,
# same tests, same result — and the gate can be reused instead of re-run.
#
# Landings are MERGE COMMITS (never squash/rebase; AGENTS.md §Coordination).
# Parent-tree reuse therefore fires when the PR head was already up to date
# with the deploy tip (merge tree == parent 2). A behind PR whose merge tree
# matches neither parent fails safe into a full gate — that is the common
# case when the tip moved under the PR, not a dead path. (A squash merge
# would leave a single parent whose tree almost never equals the result; the
# hooks refuse squash, so that shape is not how this repo lands.)
#
# Candidates, in order: the commit itself, then each parent whose tree hash
# equals this commit's. A candidate counts when GitHub holds a COMPLETED,
# SUCCESSFUL run for its exact head_sha of either ci.yml (a pull_request run,
# or a push run on any branch EXCEPT the deploy branch — a deploy-branch push
# is the FAST tier, guards and node suites only, and never a gate) or
# pages.yml (an earlier deploy of the same tree). Anything else — a failed
# run, a cancelled run, a run of another workflow, a fast-tier run, a run that
# never happened — means "run the gate". Run 2237 (2026-09-10) reused the
# merge commit's own fast-tier run before this exclusion existed.
# DEPLOY_BRANCH must be set (pages.yml's workflow env); without it no push run
# counts at all, which fails safe into the gate.
#
# A DRAFT PR's run is the fast tier too (2026-09-24, ci.yml decision 1c): it
# concludes success with smoke and the geometry sweeps SKIPPED. The runs
# listing does not say whether the PR was a draft, so a pull_request run
# counts only when its jobs show the sweeps job actually ran and passed; a
# jobs lookup that fails is, as everywhere here, "run the gate".
#
# A RUN THAT CONCLUDED SUCCESS IS NOT PROOF THE GATE RAN (2026-10-07). The
# `CI` aggregator passes a SKIPPED job, so a pages.yml run that reused an
# earlier pass (ci skipped) or ran smoke only still concludes success, and a
# later tree-equal merge would chain onto it. Every candidate, of every
# event, now counts only when its jobs show the gate itself ran and passed:
# `CI`, `Per-circuit geometry sweeps`, `Selected specs (verdict)` and every
# `Smoke` shard (at least one) all concluded success — not failure,
# cancelled or skipped. The exact attempt's selected verdict must also show
# the train-deferral step was skipped (#9712). The old exact-SHA "ship fast tier => smoke only"
# shortcut (#1075) is gone for the same reason: Pages run 3112
# (37689226760) deployed 61e0a6442 on a fast tier whose smoke, sweeps and
# full selection never ran, right after dispatch 3110 (37687308660) FAILED
# the full gate on that same tree (oversize-menu-baseline). Its always-false
# ship-only output line, and the ci.yml smoke-only input it fed, were removed
# on 2026-10-14; the fast-tier reuse (`fast_run`) went with the deploy-branch
# fast tier on 2026-10-16 (pages.yml runs on push, CI/CD review #2333).
#
# FULL GUARDS, FIRST ATTEMPT (2026-11-10). Two more things a green run must
# show. Its tooling A record (the `apex-guards` annotation, written by
# tools/ci/reuse-draft-fast.sh --record) must say `mode=full`: a PR whose diff
# touches no tooling runs the guards narrowed to `--changed`, which proves
# nothing about this tree as a whole. And its `run_attempt` must be 1: a run
# that passed only on a re-run failed on this tree at least once (commit
# e8082307 shipped that way: perf-hot-bench.test.mjs failed attempt 1 of run
# 42730286157). Such a run is not reused; the train runs the gate.
#
# A pull_request run tests GitHub's merge ref, not the PR head. That is still
# sound here: this only reuses such a run when merging the base into the head
# produced the head's own tree, so the earlier, older base merged into it the
# same way. A merge whose base moved has a different tree and no candidate.
#
# THE MERGE-REF CANDIDATE (#6557 P1, 2026-11-25). Most PRs land BEHIND the
# tip, so the merge commit's tree matches neither parent: 103 of 117 deploys in
# 3.5 days paid the whole gate again. A pull_request run does not test its head,
# though; it tests GitHub's merge of the head onto the base tip of that moment,
# and tooling A records that ref (`apex-guards` ... base=<sha> tree=<sha>: the
# merge ref's first parent and the tree it checked out). So when this commit is a
# merge whose second parent's green PR run recorded base == this commit's FIRST
# parent AND tree == this commit's tree, that run tested these bytes: the same
# tree, the same workflow, and a selection over the same one first-parent change
# pages.yml requires (it calls this script only when SHA^1 is the verified
# publication). The tree is read from the run's own record, never recomputed
# here: GitHub's merge is the one that ran. Only a ci.yml pull_request run counts,
# with every check above (first attempt, gate jobs ran, guards mode=full). Its
# history check is skipped on purpose: the run executed on this exact tree, not
# on an ancestor that might have had different gate inputs. A record naming any
# other base or tree, or none (every record before 2026-11-25), is no reuse.
#
# Every failure of the lookup (no `gh`, an API error) is a `reuse=false`: the
# cost of being wrong that way is one gate run, which is what happens today.
#
# stdout is GITHUB_OUTPUT lines — reuse=, source=, run= — so the workflow
# appends it directly; the reasoning goes to stderr. Needs a checkout deep
# enough to see the parents (fetch-depth: 0) and an authenticated `gh` (GH_TOKEN with actions:read, or a `gh auth login` session; no token is read here).
set -eu
SHA="${1:?commit sha}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}"

say() { echo "$*" >&2; }
verdict() { printf 'reuse=%s\nsource=%s\nrun=%s\n' "$1" "$2" "$3"; }
tree_of() { git rev-parse --verify -q "$1^{tree}" 2>/dev/null; }
# A matching tree is not enough when the candidate is a parent of a merge.
# A side branch may have changed and then reverted the workflow, staging, or
# test-selection inputs before the merge.  The final bytes are equal, but the
# parent's successful run did not prove the merge's path through those rules.
# Reuse is only a time-saving optimization, so conservatively run the gate
# whenever this history contains one of those inputs.  The exact-SHA candidate
# is exempt: its own run necessarily used the workflow at that SHA.
reuse_invalidated() {
  local candidate="$1" target="$2" paths path
  [ "$candidate" = "$target" ] && return 1
  paths="$(git log --format= --name-only "$candidate..$target" 2>/dev/null)" || return 0
  while IFS= read -r path; do
    case "$path" in
      .github/workflows/*|.github/actions/*|tools/ci/*|tools/desktop/stage.mjs|tools/desktop/stage-files.mjs|tests/groups.json|package.json|package-lock.json)
        say "parent $candidate cannot be reused: history touched gate input $path"
        return 0
        ;;
    esac
  done <<< "$paths"
  return 1
}
# gate_ran <run-id> <attempt>: prints `yes <tooling-A job id>` only when the attempt's jobs
# show the full gate ran and passed (see the header). Paginated: a full gate's
# selected matrix can push the job list past one page. Any lookup failure
# prints nothing on stdout; a failed read says so on stderr. Pages of 20, as in pages-verified-base.mjs:
# a 100-job page of an 83-job re-run is a 502 at GitHub's 10 s limit (#15330). Buffer only
# successful API responses: a failed later page may leave valid JSON on stdout, which is not complete evidence.
gate_ran() {
  local json
  json="$(gh api "repos/$REPO/actions/runs/$1/attempts/$2/jobs?per_page=20" --paginate 2>/dev/null)" \
    || { say "::warning::could not read the jobs of run $1; it cannot be reused"; return 0; }
  printf '%s' "$json" | node -e '
    let s = ""; process.stdin.on("data", (d) => s += d).on("end", () => {
      let jobs = [];
      try {
        for (const page of s.split(/(?=\{"total_count")/)) {
          if (!page.trim()) continue;
          const { jobs: pageJobs } = JSON.parse(page);
          if (!Array.isArray(pageJobs)) return;
          jobs.push(...pageJobs);
        }
      } catch (_) { return; }
      const rows = jobs.map((j) => ({ ...j, name: String(j?.name || "").replace(/^ci \/ /, "") }));
      const ok = (name) => rows.some((r) => r.name === name && r.conclusion === "success")
        && !rows.some((r) => r.name === name && r.conclusion !== "success");
      const selected = rows.filter((r) => r.name === "Selected specs (verdict)");
      const steps = selected.length === 1 ? selected[0].steps : null;
      if (!Array.isArray(steps)) return;
      const deferral = steps.filter((step) => step?.name === "Selected legs deferred to the merge train");
      if (deferral.length !== 1 || deferral[0].conclusion !== "skipped") return;
      const smoke = rows.filter((r) => r.name.startsWith("Smoke ("));
      if (ok("CI") && ok("Per-circuit geometry sweeps") && ok("Selected specs (verdict)")
          && smoke.length > 0 && smoke.every((r) => r.conclusion === "success")) {
        const a = rows.filter((j) => j.name === "Structural guards (tooling A)");
        if (a.length === 1 && a[0].conclusion === "success" && a[0].id) process.stdout.write(`yes ${a[0].id}`);
      }
    });' || true
}
# guards_full <job-id> [base tree]: prints `yes` when that tooling A job's record says
# it ran the whole guards floor (`mode=full`) and, when a base and tree are given, that
# its merge ref sat on exactly that base and checked out exactly that tree. A missing
# or unreadable record is not full.
# The record's parser is tools/ci/lib/guards-record.mjs (#7408 row 2); the full-only and base/tree rules are this
# reader's own. A record with no tree= reads as tree "none", which never equals a real tree.
guards_full() {
  local json rec mode base tree
  json="$(gh api "repos/$REPO/check-runs/$1/annotations?per_page=100" 2>/dev/null)" || return 0
  rec="$(printf '%s' "$json" | node "$(dirname "${BASH_SOURCE[0]}")/lib/guards-record.mjs" record)" || return 0
  read -r mode base tree <<< "$rec"
  [ "$mode" = full ] || return 0
  if [ -z "${2:-}" ] || { [ "$base" = "$2" ] && [ "$tree" = "${3:-}" ]; }; then printf yes; fi
  return 0
}

TREE="$(tree_of "$SHA")" || { say "::warning::$SHA is not in this checkout; running the full gate"; verdict false "" ""; exit 0; }

candidates="$SHA"
for parent in "$SHA^1" "$SHA^2"; do
  p="$(git rev-parse --verify -q "$parent" 2>/dev/null)" || continue
  if [ "$(tree_of "$p")" = "$TREE" ]; then
    say "parent $p has the same tree as $SHA"
    candidates="$candidates $p"
  else
    say "parent $p has a different tree"
  fi
done

# The merge-ref candidate (see the header): this commit's second parent, whose
# PR run may have tested merge(SHA^1, SHA^2), the very tree of this commit. Its
# guards record must name base SHA^1 and tree TREE.
P1="$(git rev-parse --verify -q "$SHA^1" 2>/dev/null)" || P1=""
P2="$(git rev-parse --verify -q "$SHA^2" 2>/dev/null)" || P2=""
if [ -n "$P1" ] && [ -n "$P2" ] && [ "$(tree_of "$P2")" != "$TREE" ]; then
  say "merge-ref candidate: $P2's PR run, if its record names base $P1 and tree $TREE"
  candidates="$candidates mergeref:$P2"
fi

for cand in $candidates; do
  c="${cand#mergeref:}"; want_base=""
  if [ "$c" != "$cand" ]; then
    want_base="$P1"   # the run must have merged onto exactly SHA^1, and be a PR run
  elif reuse_invalidated "$c" "$SHA"; then
    say "not reusing $c; a workflow, staging, or test-selection input changed after it"
    continue
  fi
  # Every run on the sha, not only status=success: a red gate run AFTER a green one is the newer verdict on this
  # tree, and a success-only list could not see it (#12435 M3).
  json="$(gh api "repos/$REPO/actions/runs?head_sha=$c&per_page=100" 2>/dev/null)" \
    || { say "::warning::could not list workflow runs for $c; running the full gate"; continue; }
  hit="$(printf '%s' "$json" | PR_ONLY="${want_base:+1}" node -e '
    let s = ""; process.stdin.on("data", (d) => s += d).on("end", () => {
      let runs = []; try { runs = JSON.parse(s).workflow_runs || []; } catch (_) {}
      const self = process.env.GITHUB_RUN_ID || "";
      const deployBranch = process.env.DEPLOY_BRANCH || "";
      // A push run is a full gate only OFF the deploy branch (there it was the
      // fast tier until 2026-10-16, and never a gate). (No merge_group: ci.yml
      // dropped that trigger on 2026-10-14 — merge queues need an
      // organisation-owned repo.)
      const fullPush = (r) => r.event === "push" && deployBranch !== "" && r.head_branch !== deployBranch;
      // A merge-ref candidate: only a PR run tested a merge ref (PR_ONLY).
      const prOnly = process.env.PR_ONLY === "1";
      const gate = (r) => r.status === "completed" && r.conclusion === "success" && String(r.id) !== self && (
        (r.path === ".github/workflows/ci.yml" && (r.event === "pull_request" || (!prOnly && fullPush(r)))) ||
        (!prOnly && r.path === ".github/workflows/pages.yml" && (r.event === "push" || r.event === "workflow_dispatch" || r.event === "schedule")));
      // A gate-workflow run on this sha that went red after the green one supersedes it: print a refusal row.
      const gateFile = (r) => r.path === ".github/workflows/ci.yml" || r.path === ".github/workflows/pages.yml";
      const red = (r) => r.status === "completed" && ["failure", "timed_out", "startup_failure"].includes(r.conclusion);
      const later = (a, b) => (a.created_at && b.created_at && a.created_at !== b.created_at) ? a.created_at > b.created_at : Number(a.id) > Number(b.id);
      const reds = runs.filter((r) => gateFile(r) && red(r) && String(r.id) !== self);
      for (const r of runs.filter(gate)) {
        const newer = reds.find((f) => later(f, r));
        if (newer) { console.log(`newer-red ${r.id} ${newer.id} ${newer.path} ${newer.html_url || newer.id}`); continue; }
        console.log(`${r.id} ${Number.isInteger(r.run_attempt) && r.run_attempt > 0 ? r.run_attempt : "unknown"} ${r.path} ${r.event} ${r.html_url || r.id}`);
      }
    });')"
  while read -r id attempt path event url; do
    [ -n "$id" ] || continue
    if [ "$id" = newer-red ]; then   # fields: newer-red <green id> <red id> <red path> <red url>
      say "run $attempt passed, but run $path ($event, $url) failed on the same sha after it — not a gate"
      continue
    fi
    if [ "$attempt" != 1 ]; then
      say "run $id ($path $event) passed on attempt $attempt, not its first — not a gate"
      continue
    fi
    # Concluded success is not enough: the gate jobs must have RUN and passed
    # (a draft PR's fast tier, a smoke-only or reused Pages run all skip them).
    ran="$(gate_ran "$id" "$attempt")"
    if [ "${ran%% *}" != yes ]; then
      say "run $id ($path $event) did not prove a complete gate (CI, sweeps, selected without train deferral, smoke) — not a gate"
      continue
    fi
    if [ "$(guards_full "${ran#yes }" "$want_base" "${want_base:+$TREE}")" != yes ]; then
      if [ -n "$want_base" ]; then
        say "run $id ($path $event): its guards record is not mode=full on base $want_base and tree $TREE (another base or tree, narrowed or unrecorded) — not this tree"
      else
        say "run $id ($path $event): its guards record is not mode=full (narrowed, reused or unrecorded) — not a gate"
      fi
      continue
    fi
    say "REUSING the gate: $c already passed $path $event"
    verdict true "$c" "$url"
    exit 0
  done <<EOF_HITS
$hit
EOF_HITS
  say "no successful gate run recorded for $c"
done

# No completed gate on this tree: run it.
say "no reusable gate for $SHA; running the full gate"
verdict false "" ""
