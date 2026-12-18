#!/usr/bin/env bash
# @doc On ready_for_review, reuse a green draft fast-tier run for the same PR head SHA and base SHA.
# @section runner
#
# reuse-draft-fast.sh            # the reuse question (stdout: GITHUB_OUTPUT lines)
# reuse-draft-fast.sh --record   # tooling A only: record this run's guards scope (see THE RECORD)
#
# Prints GITHUB_OUTPUT `reuse=true|false`. True only when this run is
# `ready_for_review` AND GitHub holds a completed successful ci.yml
# pull_request run for the exact PR head SHA (the draft that just went green),
# on its FIRST attempt, tested against the SAME base SHA as this run.
# Callers skip the expensive fast-tier STEPS (names still report) and still
# run the browser jobs routed to the ready PR.
#
# THE BASE MUST NOT HAVE MOVED (15-F5, 2026-10-10; #13126 live tip). A pull_request
# run tests refs/pull/N/merge: the head merged into the base tip AT THAT TIME.
# Marking ready hours later puts the new run on a newer base, and the merge-dependent
# checks the reuse skips (tooling A/B, ratchet comparison, test:audit, the node
# slices) are exactly the ones that fail on a semantic merge. The base each run
# tested is the first parent of its merge commit; the draft run's is read from its
# record, this run's from its own checkout, and they must be the same SHA. This run's
# merge parent must also equal the deploy branch head right now (reuse-draft-selected.mjs
# tip guard): otherwise the merge ref is stale against the live tip.
# (This compared the base tip's committer date with the run's start until
# 2026-11-10; a re-run resets `run_started_at`, and a date is not a commit.)
#
# A RE-RUN IS NOT A FIRST-TIME PASS (2026-11-10). A run whose `run_attempt` is
# above 1 failed or was cancelled at least once on this head; it is never
# reused, so the ready run tests the head again.
#
# THE RECORD. Tooling A writes one annotation, title `apex-guards`, message
# `mode=<full|changed|unknown> base=<sha|none> tree=<sha|none>`: the guards scope it
# ran (or the scope of the draft it reused), the base SHA its merge commit sits on,
# and the tree that checkout tested (on a PR, the merge ref's; #6557 P1: the Pages
# merge-ref reuse compares it to the deploy commit's tree). Readers accept a record
# without `tree=` (written before 2026-11-25) as tree unknown.
# Annotations are readable through the check-runs API (a job's id is its check
# run id), so a later run can ask what an earlier one tested. `mode` is also a
# step output (`guards_mode`). tools/ci/pages-reuse-verdict.sh reads the same
# record and reuses only a `mode=full` run.
#
# Fail-safe: any lookup problem is reuse=false (run the fast tier again).
set -eu
REPO="${GITHUB_REPOSITORY:?}"
say() { echo "$*" >&2; }

# The base SHA this checkout's merge commit sits on: its first parent, read from
# the commit object so a shallow checkout answers too. Empty off a pull_request.
current_base() {
  [ "${GITHUB_EVENT_NAME:-pull_request}" = pull_request ] || return 0
  git cat-file -p HEAD 2>/dev/null | sed -n 's/^parent //p' | head -1
}

# The deploy branch's head commit (the live tip). Empty when the ref or lookup fails.
live_deploy_tip() {
  local ref="${PR_BASE_REF:-}" tip=""
  if [ -z "$ref" ] && [ -n "${GITHUB_EVENT_PATH:-}" ]; then
    ref="$(node -e "try{const j=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));process.stdout.write(j.pull_request?.base?.ref||'')}catch{}" "$GITHUB_EVENT_PATH" 2>/dev/null)" || ref=""
  fi
  [ -n "$ref" ] || return 1
  local json=""
  json="$(gh api "repos/$REPO/branches/$(node -e "process.stdout.write(encodeURIComponent(process.argv[1]))" "$ref")" 2>/dev/null)" || return 1
  tip="$(printf '%s' "$json" | node -e "let j='';process.stdin.on('data',d=>j+=d);process.stdin.on('end',()=>{try{process.stdout.write(JSON.parse(j).commit?.sha||'')}catch{}})")" || return 1
  [ -n "$tip" ] || return 1
  printf '%s' "$tip"
}

if [ "${1:-}" = "--record" ]; then
  mode="${SCOPE_MODE:-${REUSED_MODE:-}}"
  case "$mode" in full|changed) ;; *) mode=unknown ;; esac
  base="$(current_base)"
  tree="$(git rev-parse --verify -q 'HEAD^{tree}' 2>/dev/null)" || tree=""
  echo "::notice title=apex-guards::mode=$mode base=${base:-none} tree=${tree:-none}"
  [ -n "${GITHUB_OUTPUT:-}" ] && echo "guards_mode=$mode" >> "$GITHUB_OUTPUT"
  exit 0
fi

ACTION="${GITHUB_EVENT_ACTION:-}"
HEAD="${PR_HEAD_SHA:-}"
no() { say "reuse-draft-fast: $*"; echo "reuse=false"; exit 0; }

[ "$ACTION" = "ready_for_review" ] || no "action=$ACTION — not ready_for_review"
case "$HEAD" in ""|0000000000000000000000000000000000000000) no "no PR head sha" ;; esac
command -v gh >/dev/null 2>&1 || no "no gh"
BASE="${CURRENT_BASE:-$(current_base)}"
[ -n "$BASE" ] || no "this run's base SHA is unknown — run the fast tier"
TIP="$(live_deploy_tip)" || no "the deploy tip could not be read"
[ "$TIP" = "$BASE" ] || no "the deploy tip moved: this merge ref sits on ${BASE:0:12}, the tip is ${TIP:0:12} — merge-dependent checks must re-run"
# FIRST-ATTEMPT GREEN (#8268, one reader: tools/ci/lib/green.mjs). The NEWEST other ci.yml pull_request run on
# this head decides: it must have passed on run_attempt 1. An older green under a newer red, or a pass on a re-run,
# is not reused (AGENTS.md rule 9).
json="$(gh api "repos/$REPO/actions/runs?head_sha=$HEAD&per_page=30" 2>/dev/null)" || no "runs API failed"
verdict="$(printf '%s' "$json" | node "$(dirname "${BASH_SOURCE[0]}")/lib/green.mjs" --workflows ci.yml --event pull_request --exclude "${GITHUB_RUN_ID:-}" 2>/dev/null)" || verdict=unknown
rest="${verdict#* }"; hit="${rest%% *}"; why="${rest#* }"
case "$verdict" in
  green\ *) ;;
  pending\ *) no "$why, not a verdict yet — run the fast tier" ;;
  red\ *) no "$why — run the fast tier" ;;
  *) no "no green PR ci.yml run on $HEAD" ;;
esac

# A GREEN RUN IS NOT A RUN THAT TESTED ANYTHING (#2184, 2026-10-15). A skipped
# job reports success, so a run whose fast-tier jobs skipped (until 2026-11-03 a
# draft that had not opted in, or a label-noise run; still any run cancelled-then-green
# by a cancelled shard) concludes success while testing nothing. Reuse only a
# run whose tooling A shard really ran and passed, and whose record names a base.
# This record covers the tree-only fast tier. Ordinary drafts defer the selected
# browser legs. Any browser reuse needs separate evidence of executed jobs
# for the same plan and base (tools/ci/reuse-draft-selected.mjs).
jobs_json="$(gh api "repos/$REPO/actions/runs/$hit/jobs?per_page=100" 2>/dev/null)" || no "jobs API failed"
# The job name, the record line and its parser live in tools/ci/lib/guards-record.mjs (#7408 row 2). This reader
# matches the job name EXACTLY (no `ci / ` strip): a draft's own ci.yml run is never a called workflow.
GUARDS_RECORD="$(dirname "${BASH_SOURCE[0]}")/lib/guards-record.mjs"
job="$(printf '%s' "$jobs_json" | node "$GUARDS_RECORD" job)" || job=""
[ -n "$job" ] || no "ci.yml run $hit concluded success but its tooling A shard did not run and pass (a skip-only run) — run the fast tier"
annotations_json="$(gh api "repos/$REPO/check-runs/$job/annotations?per_page=100" 2>/dev/null)" || no "annotations API failed"
record="$(printf '%s' "$annotations_json" | node "$GUARDS_RECORD" record)" || record=""
[ -n "$record" ] || no "ci.yml run $hit has no readable guards record — run the fast tier"
read -r mode drafted _tree <<< "$record"
[ "$drafted" = "$BASE" ] || no "draft run $hit tested base $drafted, this run tests $BASE — merge-dependent checks must re-run"
say "reuse-draft-fast: reusing ci.yml run $hit for head $HEAD on base $BASE (guards $mode)"
echo "reuse=true"
echo "run=$hit"
echo "guards_mode=$mode"
